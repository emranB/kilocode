"""Publish verified package outputs, using a pinned workspace directory descriptor."""

import ctypes
import hashlib
import json
import os
from pathlib import Path
import shutil
import stat
import sys
from uuid import uuid4

DIR = os.O_DIRECTORY | os.O_NOFOLLOW
libc = ctypes.CDLL(None, use_errno=True)
libc.renameat2.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def exclusive_move(src, name, dst):
    raw = os.fsencode(name)
    if libc.renameat2(src, raw, dst, raw, 1) != 0:
        raise OSError(ctypes.get_errno(), "Package output name changed: " + name)


def mount(fd):
    return next(
        row for row in Path(f"/proc/self/fdinfo/{fd}").read_text().splitlines() if row.startswith("mnt_id:")
    )


def digest(source):
    result = hashlib.sha256()
    while data := source.read(262144):
        result.update(data)
    return result.digest()


def transfer_output(source, destination, name, expected_mount, allow_dependencies):
    protected = {
        ".git",
        ".kilo",
        ".kilocode",
        ".opencode",
        ".vscode",
        "kilo.json",
        "kilo.jsonc",
        "opencode.json",
        "opencode.jsonc",
    }
    require(
        not name.startswith(".sovereign-")
        and name not in protected
        and (allow_dependencies or name != "node_modules"),
        "Protected package path",
    )
    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=source)
    try:
        current = os.fstat(fd)
        require(mount(fd) == expected_mount, "Unexpected output mount")
        if stat.S_ISDIR(current.st_mode):
            os.mkdir(name, 0o700, dir_fd=destination)
            child = os.open(name, DIR, dir_fd=destination)
            try:
                for item in os.listdir(fd):
                    transfer_output(fd, child, item, expected_mount, allow_dependencies)
            finally:
                os.close(child)
        else:
            require(stat.S_ISREG(current.st_mode) and current.st_nlink == 1, "Invalid package output type")
            new = os.open(
                name,
                os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW,
                0o700 if current.st_mode & 0o111 else 0o600,
                dir_fd=destination,
            )
            with os.fdopen(os.dup(fd), "rb") as src, os.fdopen(new, "wb") as dst:
                shutil.copyfileobj(src, dst, length=262144)
    finally:
        os.close(fd)


def verify_inputs(stage, live, root_mount):
    for entry in os.scandir(stage):
        # Dependency bundles added by the backend have independent provenance.
        if entry.name == "node_modules":
            continue
        if entry.is_dir(follow_symlinks=False):
            child = os.open(entry.name, DIR, dir_fd=live)
            try:
                require(mount(child) == root_mount, "Package input mount changed")
                verify_inputs(Path(entry.path), child, root_mount)
            finally:
                os.close(child)
        else:
            fd = os.open(entry.name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=live)
            with os.fdopen(fd, "rb") as actual, open(entry.path, "rb") as before:
                info = os.fstat(fd)
                require(
                    stat.S_ISREG(info.st_mode)
                    and info.st_nlink == 1
                    and mount(fd) == root_mount
                    and digest(actual) == digest(before),
                    "Package input changed during execution",
                )


def state(stage, live, omit=()):
    """Bind identities and names without reading the contents of excluded entries."""
    result = {}
    for name in os.listdir(live):
        if name in omit:
            continue
        info = os.stat(name, dir_fd=live, follow_symlinks=False)
        record = [
            info.st_dev,
            info.st_ino,
            info.st_mode,
            info.st_nlink,
            info.st_size,
            info.st_mtime_ns,
            info.st_ctime_ns,
        ]
        if name != "node_modules" and stat.S_ISDIR(info.st_mode) and (stage / name).is_dir():
            child = os.open(name, DIR, dir_fd=live)
            try:
                record.append(state(stage / name, child))
            finally:
                os.close(child)
        result[name] = record
    return result


def grant(phase, action, expected, omit=()):
    live, baseline = 4, Path("/proc/self/fd/5")
    require(os.path.realpath("/proc/self/fd/4") == expected, "Approved package directory moved")
    manifest = Path("/proc/self/fd/6/grant.json")
    tree = state(baseline, live, omit)
    directory = os.fstat(live)
    current = [action, expected, directory.st_dev, directory.st_ino, tree]
    if phase == "capture":
        if action == "create":
            require(not tree, "Initializer requires an empty directory")
        if action in ("ci", "install"):
            require("node_modules" not in tree, "Dependency output already exists")
        if action == "build":
            require("dist" not in tree, "Build output already exists")
        verify_inputs(baseline, live, mount(live))
        with manifest.open("x") as file:
            json.dump(current, file)
    else:
        require(
            json.loads(manifest.read_bytes()) == current, "Approved package inputs or output names changed"
        )
        verify_inputs(baseline, live, mount(live))


def cache_modules(output, held, action):
    # The key is reachable only through the published directory's identity and
    # its lockfile. Complete the private copy before making any output visible.
    info = os.stat("node_modules", dir_fd=held, follow_symlinks=False)
    lock = Path("/proc/self/fd/5/package-lock.json") if action == "ci" else output / "package-lock.json"
    with lock.open("rb") as source:
        key = f"{info.st_dev}-{info.st_ino}-{digest(source).hex()}"
    cache = Path("/proc/self/fd/7")
    dest = cache / key
    # An old directory inode can eventually be reused. The active lockfile is
    # part of the key, and the store contains only previously validated bundles.
    if dest.is_dir():
        require((dest / "node_modules").is_dir(), "Incomplete dependency cache")
        return
    temp = cache / ("pending-" + uuid4().hex)
    temp.mkdir(mode=0o700)
    fd = os.open(temp, DIR)
    try:
        transfer_output(3, fd, "node_modules", mount(3), True)
        temp.rename(dest)
    finally:
        os.close(fd)
        if temp.exists():
            shutil.rmtree(temp)


def publish(action, expected):
    out, live, baseline = Path("/proc/self/fd/3"), 4, Path("/proc/self/fd/5")
    names = sorted(os.listdir(out))
    if action in ("install", "ci"):
        require(set(names) <= {"package-lock.json", "node_modules"}, "Unexpected installation output")
        if action == "ci" and "package-lock.json" in names:
            names.remove("package-lock.json")
    elif action == "build":
        require(set(names) <= {"dist"}, "Unexpected build output")
    else:
        require(action == "create" and names, "Initializer produced no files")
        require("AGENTS.md" not in names, "Protected package configuration")
    grant("check", action, expected)
    require(action != "create" or not os.listdir(live), "Initializer target is no longer empty")
    staging = ".sovereign-" + uuid4().hex
    os.mkdir(staging, mode=0o700, dir_fd=live)
    held = os.open(staging, DIR, dir_fd=live)
    published = []
    prepared = {}
    try:
        for name in names:
            source = out / name
            try:
                current = os.stat(name, dir_fd=live, follow_symlinks=False)
            except FileNotFoundError:
                current = None
            if current is not None:
                # Existing user data is never recursively overwritten. Identical
                # lockfiles can be retained without modifying their inode.
                if name == "package-lock.json" and (baseline / name).is_file():
                    with source.open("rb") as a, (baseline / name).open("rb") as b:
                        if digest(a) == digest(b):
                            continue
                raise ValueError("Package output already exists: " + name)
            transfer_output(3, held, name, mount(3), name == "node_modules" and action in ("install", "ci"))
            prepared[name] = os.stat(name, dir_fd=held, follow_symlinks=False)
        if "node_modules" in prepared:
            cache_modules(out, held, action)
        grant("check", action, expected, {staging})
        require(set(os.listdir(held)) == set(prepared), "Package staging changed")
        for name, identity in prepared.items():
            require(os.path.realpath("/proc/self/fd/4") == expected, "Approved package directory moved")
            require(
                os.path.samestat(identity, os.stat(name, dir_fd=held, follow_symlinks=False)),
                "Package staging changed",
            )
            exclusive_move(held, name, live)
            published.append((name, identity))
        grant("check", action, expected, {staging, *prepared})
        for name, identity in published:
            require(
                os.path.samestat(identity, os.stat(name, dir_fd=live, follow_symlinks=False)),
                "Published output changed",
            )
    except BaseException:
        for name, identity in reversed(published):
            try:
                now = os.stat(name, dir_fd=live, follow_symlinks=False)
                if os.path.samestat(now, identity):
                    exclusive_move(live, name, held)
            except FileNotFoundError:
                pass
        if os.listdir(held):
            print(
                "Uncommitted package files preserved in " + os.path.join(expected, staging), file=sys.stderr
            )
        raise
    finally:
        try:
            if not os.listdir(held) and os.path.samestat(
                os.fstat(held), os.stat(staging, dir_fd=live, follow_symlinks=False)
            ):
                os.rmdir(staging, dir_fd=live)
        finally:
            os.close(held)


if __name__ == "__main__":
    phase, action, expected = sys.argv[1:]
    if phase == "publish":
        publish(action, expected)
    else:
        require(phase in ("capture", "check"), "Invalid package grant phase")
        grant(phase, action, expected)
