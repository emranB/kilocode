"""Commit verified regular file proposals against a pinned parent checkpoint."""

from contextlib import ExitStack
import ctypes
import hashlib
import json
import os
from pathlib import Path
import re
import select
import stat
import sys
from uuid import uuid4

libc = ctypes.CDLL(None, use_errno=True)
libc.renameat2.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
DIR = os.O_DIRECTORY | os.O_NOFOLLOW


def require(ok, message):
    if not ok:
        raise ValueError(message)


def move(fd, a, b, flag):
    if libc.renameat2(fd, os.fsencode(a), fd, os.fsencode(b), flag):
        raise OSError(ctypes.get_errno(), "Worker merge name changed")


def mount(fd):
    return next(
        x for x in Path(f"/proc/self/fdinfo/{fd}").read_text().splitlines() if x.startswith("mnt_id:")
    )


def identity(fd, leaf):
    try:
        child = os.open(leaf, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW, dir_fd=fd)
    except FileNotFoundError:
        return None
    with os.fdopen(child, "rb") as stream:
        s = os.fstat(child)
        require(
            stat.S_ISREG(s.st_mode)
            and s.st_nlink == 1
            and mount(child) == mount(fd)
            and s.st_size <= 1024 * 1024,
            "Invalid merge input",
        )
        return dict(
            dev=str(s.st_dev),
            ino=str(s.st_ino),
            ctime=str(s.st_ctime_ns),
            sha=hashlib.sha256(stream.read()).hexdigest(),
            mode=s.st_mode & 0o777,
        )


def same_content(a, b):
    return (
        a is None
        and b is None
        or a is not None
        and b is not None
        and all(a[k] == b[k] for k in ("dev", "ino", "sha", "mode"))
    )


def merge(root, data, check=False, cancel_fd=None):
    def check_active():
        if cancel_fd is not None:
            require(not select.select([cancel_fd], [], [], 0)[0], "Worker merge cancelled")

    require(os.path.realpath("/proc/self/fd/3") == root, "Parent workspace moved")
    base = data["base"]
    outputs = data["outputs"]
    require(len(base) <= 110 and set(outputs) <= set(base), "Invalid worker checkpoint")
    with ExitStack() as stack:
        parents = {}
        for file, record in base.items():
            parts = file.split("/")
            require(
                all(re.fullmatch(r"[\w-][\w.-]*", part, flags=re.ASCII) for part in parts),
                "Invalid worker file",
            )
            parent = 3
            for part in parts[:-1]:
                parent = os.open(part, DIR, dir_fd=parent)
                stack.callback(os.close, parent)
                require(mount(parent) == mount(3), "Nested workspace mount")
            leaf = parts[-1]
            parents[file] = (parent, leaf)
            st = os.fstat(parent)
            require([str(st.st_dev), str(st.st_ino)] == record["parent"], "Parent directory was replaced")

        def inspect(file):
            parent, leaf = parents[file]
            require(
                os.path.realpath(f"/proc/self/fd/{parent}") == os.path.dirname(os.path.join(root, file)),
                "Worker target moved: " + file,
            )
            return identity(parent, leaf)

        for file, record in base.items():
            check_active()
            require(inspect(file) == record["file"], "Parent checkpoint changed: " + file)
        if check:
            return
        pending = {}
        committed = []
        safe_cleanup = True
        try:
            for file, content in outputs.items():
                check_active()
                parent, leaf = parents[file]
                prior = base[file]["file"]
                value = content.encode("utf-8")
                require(len(value) <= 32768 and b"\0" not in value, "Invalid worker content")
                temp = ".sovereign-worker-" + uuid4().hex
                fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=parent)
                with os.fdopen(fd, "wb") as stream:
                    stream.write(value)
                    stream.flush()
                    if prior is not None:
                        os.fchmod(fd, prior["mode"])
                    st = os.fstat(fd)
                    staged = dict(
                        dev=str(st.st_dev),
                        ino=str(st.st_ino),
                        sha=hashlib.sha256(value).hexdigest(),
                        mode=st.st_mode & 0o777,
                        ctime=str(st.st_ctime_ns),
                    )
                pending[file] = (temp, staged)
            for file, (temp, staged) in pending.items():
                check_active()
                parent, leaf = parents[file]
                prior = base[file]["file"]
                require(inspect(file) == prior, "Stale worker write target: " + file)
                require(identity(parent, temp) == staged, "Staged proposal changed: " + file)
                move(parent, temp, leaf, 2 if prior is not None else 1)
                committed.append(file)
                require(
                    same_content(identity(parent, temp), prior) and same_content(inspect(file), staged),
                    "Concurrent worker merge conflict: " + file,
                )
            for file, record in base.items():
                if file in pending:
                    require(
                        same_content(inspect(file), pending[file][1]), "Concurrent edit during merge: " + file
                    )
                else:
                    require(inspect(file) == record["file"], "Worker context changed: " + file)
            # The checked batch commits here. A stop before this point rolls back
            # exchanged names, including when the caller disconnected.
            check_active()
        except BaseException as cause:
            safe_cleanup = False
            conflicts = []
            for file in reversed(committed):
                parent, leaf = parents[file]
                temp, staged = pending[file]
                prior = base[file]["file"]
                try:
                    # Preserve a concurrently edited entry and the original backup,
                    # and continue rolling back every independent unaffected entry.
                    require(
                        same_content(inspect(file), staged) and same_content(identity(parent, temp), prior),
                        "Concurrent change during rollback",
                    )
                    move(parent, leaf, temp, 2 if prior is not None else 1)
                    require(
                        same_content(identity(parent, temp), staged) and same_content(inspect(file), prior),
                        "Concurrent change during rollback",
                    )
                except (ValueError, OSError):
                    conflicts.append(os.path.join(os.path.dirname(file), temp))
            if conflicts:
                raise ValueError(
                    "Worker merge conflict; preserved recovery files: " + ", ".join(conflicts)
                ) from cause
            safe_cleanup = True
            raise
        finally:
            if safe_cleanup:
                for file, (temp, staged) in pending.items():
                    parent = parents[file][0]
                    remaining = identity(parent, temp)
                    if remaining is not None:
                        require(
                            same_content(remaining, staged) or same_content(remaining, base[file]["file"]),
                            "Concurrent change to preserved worker backup " + temp,
                        )
                        os.unlink(temp, dir_fd=parent)


if __name__ == "__main__":
    merge(
        sys.argv[1],
        json.load(sys.stdin),
        "--check" in sys.argv[2:],
        4 if "--cancel-fd" in sys.argv[2:] else None,
    )
