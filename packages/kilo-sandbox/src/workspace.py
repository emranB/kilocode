"""Sovereign workspace launcher. The socket accepts data, never host mount sources or mount options."""

import contextlib
import ast
import hashlib
import array
import ctypes
import errno
import json
import os
import re
import resource
import shlex
import shutil
from pathlib import Path
import selectors
import socket
import socketserver
import stat
import struct
import subprocess
import sys
import tempfile
import threading
import time

HERE = Path(__file__).resolve().parent
HEADER = 65536
MAX_BYTES = 512 * 1024 * 1024
MAX_ENTRIES = 50000
BLOCK = 65536
WORD = struct.Struct("!I")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def header(stream):
    line = stream.readline(HEADER + 1)
    require(line.endswith(b"\n") and len(line) <= HEADER, "Invalid workspace request header")
    return json.loads(line)


def send_header(stream, value):
    data = json.dumps(value, separators=(",", ":")).encode() + b"\n"
    require(len(data) <= HEADER, "Workspace request header too large")
    stream.write(data)


def transfer(source, target, size):
    while size:
        data = source.read(min(size, BLOCK))
        require(data, "Incomplete workspace transfer")
        target.write(data)
        size -= len(data)


def projected_cwd(req):
    # This names a destination inside the new namespace. The only source is
    # the staged projection fd. Reject noncanonical paths and runtime mounts.
    value = req.get("projectedCwd", "/workspace")
    require(
        isinstance(value, str)
        and value.startswith("/")
        and len(os.fsencode(value)) < 4096
        and all(c.isprintable() for c in value),
        "Invalid projected cwd",
    )
    parts = value[1:].split("/")
    require(
        all(p not in ("", ".", "..") for p in parts)
        and parts[0] not in ("usr", "bin", "lib", "lib64", "sbin", "proc", "sys", "dev", "run", "etc")
        and value != "/tmp",
        "Invalid projected cwd",
    )
    return value


def arguments(req):
    require(isinstance(req, dict), "Invalid workspace request")
    if (
        req.keys() in ({"op", "command"}, {"op", "command", "projectedCwd"})
        and req["op"] == "bash"
        and isinstance(req["command"], str)
    ):
        projected_cwd(req)
        return ["/bin/bash", "--noprofile", "--norc", "-c", req["command"]]
    require(
        req.keys() == {"op", "base", "pattern", "include", "context", "literal", "ignoreCase"}
        and req["op"] in ("grep", "glob"),
        "Unknown workspace operation or options",
    )
    base, pattern = req["base"], req["pattern"]
    require(
        isinstance(base, str)
        and not base.startswith("/")
        and ".." not in base.split("/")
        and isinstance(pattern, str)
        and isinstance(req["include"], str)
        and type(req["context"]) is int
        and 0 <= req["context"] <= 2**31 - 1
        and type(req["literal"]) is bool
        and type(req["ignoreCase"]) is bool,
        "Invalid search fields",
    )
    if req["op"] == "glob":
        args = ["--files", "--glob", pattern]
    else:
        args = ["--line-number", "--with-filename", "--context", str(req["context"])]
        if req["include"]:
            args += ["--glob", req["include"]]
        if req["literal"]:
            args += ["--fixed-strings"]
        if req["ignoreCase"]:
            args += ["--ignore-case"]
        args += ["-e", pattern]
    # Only ripgrep's own status 1 means an empty successful search. Bubblewrap
    # and seccomp initialization errors must propagate, including status 1.
    return [
        "/bin/sh",
        "-c",
        '"$@"; rc=$?; [ "$rc" = 1 ] && exit 0; exit "$rc"',
        "search",
        "/run/search",
        "--no-config",
        *args,
        "--",
        "./" + base,
    ]


def filter_fd(network=False):
    # Export native-ABI BPF through libseccomp. Unknown ABIs use its default
    # kill action. Bubblewrap installs this before executing any payload.
    lib = ctypes.CDLL("libseccomp.so.2")
    ctx_t = ctypes.c_void_p
    lib.seccomp_init.argtypes = [ctypes.c_uint32]
    lib.seccomp_init.restype = ctx_t
    lib.seccomp_release.argtypes = [ctx_t]
    lib.seccomp_syscall_resolve_name.argtypes = [ctypes.c_char_p]
    lib.seccomp_rule_add.argtypes = [ctx_t, ctypes.c_uint32, ctypes.c_int, ctypes.c_uint]
    lib.seccomp_export_bpf.argtypes = [ctx_t, ctypes.c_int]
    ctx = lib.seccomp_init(0x7FFF0000)  # SCMP_ACT_ALLOW
    require(ctx, "Cannot create seccomp filter")
    try:
        denied = (
            ("" if network else "socket socketpair ")
            + "io_uring_setup io_uring_enter io_uring_register ptrace process_vm_readv "
            "process_vm_writev pidfd_getfd setns unshare mount umount2 pivot_root move_mount open_tree "
            "fsopen fsconfig fsmount fspick mount_setattr bpf userfaultfd perf_event_open keyctl add_key "
            "request_key open_by_handle_at clone3"
        )
        for name in denied.split():
            number = lib.seccomp_syscall_resolve_name(name.encode())
            error = errno.ENOSYS if name == "clone3" else errno.EPERM
            require(
                number != -1 and lib.seccomp_rule_add(ctx, 0x50000 | error, number, 0) == 0,
                "Cannot restrict syscall " + name,
            )
        if network:

            class Comparison(ctypes.Structure):
                _fields_ = [
                    ("arg", ctypes.c_uint),
                    ("op", ctypes.c_uint),
                    ("a", ctypes.c_uint64),
                    ("b", ctypes.c_uint64),
                ]

            lib.seccomp_rule_add_array.argtypes = [
                ctx_t,
                ctypes.c_uint32,
                ctypes.c_int,
                ctypes.c_uint,
                ctypes.POINTER(Comparison),
            ]
            for name in ("socket", "socketpair"):
                number = lib.seccomp_syscall_resolve_name(name.encode())
                allowed = (
                    {socket.AF_UNIX, socket.AF_INET, socket.AF_INET6}
                    if name == "socket"
                    else {socket.AF_UNIX}
                )
                for value in range(max(allowed) + 2):
                    if value in allowed:
                        continue
                    # SCMP_CMP_EQ (4) or GE (5). Block every other domain.
                    condition = Comparison(0, 5 if value == max(allowed) + 1 else 4, value, 0)
                    require(
                        lib.seccomp_rule_add_array(
                            ctx, 0x50000 | errno.EPERM, number, 1, ctypes.byref(condition)
                        )
                        == 0,
                        "Cannot restrict socket domain",
                    )
        fd = os.memfd_create("sovereign-seccomp")
        require(lib.seccomp_export_bpf(ctx, fd) == 0, "Cannot export seccomp filter")
        os.lseek(fd, 0, os.SEEK_SET)
        return fd
    finally:
        lib.seccomp_release(ctx)


def launch(req, fd, bwrap, rg, policy, *, argv=None, writable=False, runtime=()):
    command = arguments(req) if argv is None else argv
    args = [
        bwrap,
        "--unshare-all",
        "--unshare-user",
        "--disable-userns",
        "--assert-userns-disabled",
        "--cap-drop",
        "ALL",
        "--die-with-parent",
        "--new-session",
        "--clearenv",
        "--setenv",
        "PATH",
        "/usr/bin:/bin",
        "--setenv",
        "HOME",
        "/tmp",
        "--proc",
        "/proc",
        "--dev",
        "/dev",
        "--tmpfs",
        "/tmp",
    ]
    for item in ("/usr/bin", "/usr/lib", "/usr/lib64", "/bin", "/lib", "/lib64"):
        if os.path.isdir(item):
            args += ["--ro-bind", item, item]
    # The installer copies Node and npm from the same agent image. Expose
    # only those runtime files, never the surrounding host installation.
    if (HERE / "node").is_file() and (HERE / "npm/bin/npm-cli.js").is_file():
        args += [
            "--ro-bind",
            HERE / "node",
            "/run/toolchain/bin/node",
            "--ro-bind",
            HERE / "npm",
            "/run/toolchain/npm",
            "--symlink",
            "../npm/bin/npm-cli.js",
            "/run/toolchain/bin/npm",
            "--symlink",
            "../npm/bin/npx-cli.js",
            "/run/toolchain/bin/npx",
            "--setenv",
            "PATH",
            "/run/toolchain/bin:/usr/bin:/bin",
        ]
    if req["op"] in ("grep", "glob"):
        args += ["--ro-bind", rg, "/run/search"]
    cwd = projected_cwd(req)
    return [
        *args,
        *runtime,
        "--seccomp",
        str(policy),
        "--bind-fd" if writable else "--ro-bind-fd",
        str(fd),
        cwd,
        "--chdir",
        cwd,
        "--remount-ro",
        "/",
        "--",
        *command,
    ]


def upload(stream, root="/proc/self/fd/3", package=False):
    total = count = 0
    for parent, dirs, files in os.walk(root):
        for name in dirs + files:
            file = os.path.join(parent, name)
            info = os.lstat(file)
            if package:
                require(
                    name not in (".git", ".kilo", ".kilocode", ".opencode", ".vscode")
                    and not name.startswith(".sovereign-"),
                    "Protected package output",
                )
            directory = stat.S_ISDIR(info.st_mode)
            require(
                directory or stat.S_ISREG(info.st_mode) and info.st_nlink == 1, "Invalid projection entry"
            )
            size = -1 if directory else info.st_size
            total += max(size, 0)
            count += 1
            require(total <= MAX_BYTES and count <= MAX_ENTRIES, "Workspace projection limit exceeded")
            send_header(stream, [os.path.relpath(file, root), size, bool(info.st_mode & 0o111)])
            if not directory:
                with open(file, "rb") as source:
                    transfer(source, stream, size)
    send_header(stream, [])
    stream.flush()


def receive(stream, root):
    total = 0
    for _ in range(MAX_ENTRIES + 1):
        entry = header(stream)
        if entry == []:
            return
        require(isinstance(entry, list) and len(entry) == 3, "Invalid projection entry")
        name, size, executable = entry
        require(
            isinstance(name, str)
            and len(os.fsencode(name)) < 4096
            and all(part not in ("", ".", "..") for part in name.split("/"))
            and "\\" not in name
            and type(size) is int
            and size >= -1
            and type(executable) is bool,
            "Invalid projection entry",
        )
        total += max(size, 0)
        require(total <= MAX_BYTES and _ < MAX_ENTRIES, "Workspace projection limit exceeded")
        # Fresh private directory. Only mkdir and exclusive regular-file creation
        # are possible; the client cannot introduce links, devices, modes or mounts.
        target = root / name
        if size == -1:
            target.mkdir(mode=0o700)
        else:
            with target.open("xb") as out:
                transfer(stream, out, size)
                os.fchmod(out.fileno(), 0o700 if executable else 0o600)


def peer(sock):
    _, uid, _ = struct.unpack("3i", sock.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12))
    require(uid == os.getuid() != 0, "Workspace peer uid mismatch")


def forward(left, right):
    with left, right, selectors.DefaultSelector() as watch, contextlib.suppress(OSError):
        for source, dest in ((left, right), (right, left)):
            watch.register(source, selectors.EVENT_READ, dest)
        while events := watch.select(120):
            for key, _ in events:
                data = key.fileobj.recv(BLOCK)
                if not data:
                    return
                key.data.sendall(data)


def descriptor(control, marker):
    message, ancillary, flags, _ = control.recvmsg(1, socket.CMSG_SPACE(4))
    require(message == marker and not flags and len(ancillary) == 1, "Invalid service descriptor")
    level, typ, raw = ancillary[0]
    require(
        (level, typ, len(raw)) == (socket.SOL_SOCKET, socket.SCM_RIGHTS, 4), "Unexpected service descriptor"
    )
    return socket.socket(fileno=struct.unpack("i", raw)[0])


def host_listener(port):
    require(type(port) is int and 1024 <= port <= 65535, "Invalid service port")
    with socket.socket(socket.AF_UNIX) as control:
        control.settimeout(10)
        control.connect(str(Path.home() / ".local/share/sovereign-workspace/registry/listener.sock"))
        control.sendall(("%d\n" % port).encode())
        return descriptor(control, b"L")


def service_inside(port, command):
    with socket.socket(socket.AF_UNIX) as channel:
        channel.connect("/run/service-control.sock")
        proc = subprocess.Popen(command, stdin=subprocess.DEVNULL)
        try:
            deadline = time.monotonic() + 60
            while proc.poll() is None:
                try:
                    socket.create_connection(("127.0.0.1", port), timeout=0.25).close()
                    break
                except OSError:
                    require(time.monotonic() < deadline, "Service readiness timed out")
                    time.sleep(0.1)
            if proc.poll() is not None:
                return proc.returncode
            channel.sendall(b"R")
            with selectors.DefaultSelector() as watch:
                watch.register(channel, selectors.EVENT_READ)
                while proc.poll() is None:
                    if watch.select(0.25):
                        stream = descriptor(channel, b"C")
                        try:
                            backend = socket.create_connection(("127.0.0.1", port), timeout=2)
                        except OSError:
                            stream.close()
                            continue
                        threading.Thread(target=forward, args=(stream, backend), daemon=True).start()
            return proc.returncode
        finally:
            if proc.poll() is None:
                proc.kill()
            proc.wait()


def relay_host(listener, supervisor, client, write_lock):
    # The approved host TCP sockets stay outside the payload namespace.
    # The payload-side supervisor receives only anonymous connected Unix pairs.
    limit = threading.BoundedSemaphore(16)

    def pump(a, b):
        try:
            forward(a, b)
        finally:
            limit.release()

    with supervisor.accept()[0] as channel:
        require(channel.recv(1) == b"R", "Service did not become ready")
        with write_lock:
            client.sendall(WORD.pack(0xFFFFFFFE))
        while True:
            incoming, _ = listener.accept()
            if not limit.acquire(False):
                incoming.close()
                continue
            owned, passed = socket.socketpair()
            with passed:
                channel.sendmsg(
                    [b"C"], [(socket.SOL_SOCKET, socket.SCM_RIGHTS, array.array("i", [passed.fileno()]))]
                )
            threading.Thread(target=pump, args=(incoming, owned), daemon=True).start()


class RegistryRelay(socketserver.BaseRequestHandler):
    def handle(self):
        # Both endpoints belong to this private fetch namespace. Only the
        # fixed registry broker socket crosses its boundary.
        with socket.socket(socket.AF_UNIX) as upstream, contextlib.suppress(OSError):
            upstream.connect("/run/package-registry.sock")
            with selectors.DefaultSelector() as watch:
                for source, dest in ((upstream, self.request), (self.request, upstream)):
                    watch.register(source, selectors.EVENT_READ, dest)
                while events := watch.select(30):
                    for key, _ in events:
                        data = key.fileobj.recv(BLOCK)
                        if not data:
                            return
                        key.data.sendall(data)


def resolve_packages():
    # Eight workspace workers share sixteen registry service slots.
    connections = 2

    class Server(socketserver.ThreadingTCPServer):
        daemon_threads = True
        slots = threading.BoundedSemaphore(connections)

        def process_request_thread(self, request, client_address):
            with self.slots:
                super().process_request_thread(request, client_address)

    with Server(("127.0.0.1", 0), RegistryRelay) as relay:
        threading.Thread(target=relay.serve_forever, daemon=True).start()
        return subprocess.call(
            [
                "npm",
                sys.argv[2],
                "--ignore-scripts",
                "--no-audit",
                "--no-update-notifier",
                "--no-fund",
                "--registry",
                "http://127.0.0.1:%d/" % relay.server_address[1],
                "--replace-registry-host=always",
                "--omit-lockfile-registry-resolved",
                "--fetch-retries=0",
                f"--maxsockets={connections}",
            ]
        )


PACKAGE = re.compile(r"(?:@[a-z0-9][a-z0-9._-]*/)?[a-z0-9][a-z0-9._-]{0,213}\Z")
VERSION = re.compile(r"[a-zA-Z0-9*^~<>=.| +_-]{1,128}\Z")


def checked_dependencies(manifest):
    require(
        isinstance(manifest, dict) and not any(k in manifest for k in ("workspaces", "overrides")),
        "Workspace and overridden packages need a separate install grant",
    )
    clean = {}
    for field in ("name", "version"):
        if field in manifest:
            require(
                isinstance(manifest[field], str)
                and (PACKAGE if field == "name" else VERSION).fullmatch(manifest[field]),
                "Invalid package identity",
            )
            clean[field] = manifest[field]
    for field in ("dependencies", "devDependencies", "optionalDependencies", "peerDependencies"):
        deps = manifest.get(field, {})
        require(
            isinstance(deps, dict)
            and len(deps) <= 1000
            and all(
                PACKAGE.fullmatch(name) and isinstance(version, str) and VERSION.fullmatch(version)
                for name, version in deps.items()
            ),
            "Only named public registry dependencies are authorized",
        )
        if deps:
            clean[field] = deps
    return clean


def package_request(req):
    require(
        isinstance(req, dict)
        and req.get("op") == "package"
        and req.get("action") in ("create", "install", "ci", "build"),
        "Invalid package operation",
    )
    keys = {"op", "action", "projectedCwd"}
    projected_cwd(req)
    if req["action"] == "create":
        require(
            req.keys() == keys | {"name", "version", "args"}
            and isinstance(req["name"], str)
            and PACKAGE.fullmatch(req["name"])
            and isinstance(req["version"], str)
            and VERSION.fullmatch(req["version"])
            and isinstance(req["args"], list)
            and len(req["args"]) <= 32
            and all(isinstance(x, str) and len(x) < 256 and x.isprintable() for x in req["args"]),
            "Invalid initializer arguments",
        )
    else:
        require(req.keys() == keys, "Unknown package request fields")


def run_confined(req, root, argv, sock, *, runtime=(), network=False, lock=None, writable=True, file_limit=None):
    fd = os.open(root, os.O_DIRECTORY | os.O_NOFOLLOW)
    policy = filter_fd(network)
    try:
        args = launch(req, fd, HERE / "bwrap", HERE / "rg", policy, argv=argv, writable=writable, runtime=runtime)
        proc = subprocess.Popen(
            args,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            env={},
            cwd="/",
            pass_fds=(fd, policy),
            preexec_fn=(lambda: resource.setrlimit(resource.RLIMIT_FSIZE, (file_limit, file_limit))) if file_limit else None,
        )
    finally:
        os.close(fd)
        os.close(policy)
    try:
        with selectors.DefaultSelector() as watch:
            watch.register(sock, selectors.EVENT_READ)
            watch.register(proc.stdout, selectors.EVENT_READ)
            while True:
                for key, _ in watch.select():
                    if key.fileobj is sock:
                        raise ConnectionError("Workspace client disconnected or sent trailing data")
                    data = os.read(proc.stdout.fileno(), BLOCK)
                    if not data:
                        return proc.wait() & 255
                    with lock or contextlib.nullcontext():
                        sock.sendall(WORD.pack(len(data)) + data)
    finally:
        proc.kill()
        proc.wait()
        proc.stdout.close()


def materialize_bins(modules):
    # Only npm-generated executable links may be represented as regular
    # wrappers. All other links, hardlinks, and special entries fail export.
    for parent, dirs, files in os.walk(modules, followlinks=False):
        for name in dirs + files:
            file = Path(parent) / name
            if not file.is_symlink():
                continue
            target = file.resolve(strict=True)
            require(
                file.parent.name == ".bin"
                and not os.path.isabs(os.readlink(file))
                and target.is_relative_to(modules)
                and target.is_file()
                and target.stat().st_nlink == 1
                and os.access(target, os.X_OK),
                "Unsafe package executable link",
            )
            relative = shlex.quote(os.path.relpath(target, file.parent))
            file.unlink()
            with file.open("x") as wrapper:
                wrapper.write('#!/bin/sh\nexec "$(dirname -- "$0")"/' + relative + ' "$@"\n')
            file.chmod(0o755)


def package_task(req, root, result, sock):
    action = req["action"]
    if action == "build":
        code = run_confined(req, root, ["npm", "run", "build"], sock)
        if code == 0 and (root / "dist").is_dir():
            (root / "dist").rename(result / "dist")
        return code
    with tempfile.TemporaryDirectory(prefix="sovereign-public-package-") as work:
        prep = Path(work)
        if action == "create":
            require(not any(root.iterdir()), "Initializer requires an empty approved directory")
            name = req["name"].split("/")
            name[-1] = "create-" + name[-1]
            package = "/".join(name)
            manifest = {"dependencies": {package: req["version"]}}
        else:
            source = root / "package.json"
            require(source.is_file() and source.stat().st_size <= 1024 * 1024, "A package.json is required")
            manifest = checked_dependencies(json.loads(source.read_bytes()))
            lock = root / "package-lock.json"
            if lock.is_file():
                require(lock.stat().st_size <= 16 * 1024 * 1024, "Package lock exceeds size limit")
                shutil.copyfile(lock, prep / lock.name)
        (prep / "package.json").write_text(json.dumps(manifest))
        registry = Path.home() / ".local/share/sovereign-workspace/registry/fetch.sock"
        code = run_confined(
            req,
            prep,
            [
                "/usr/bin/python3",
                "-I",
                "/run/package-worker.py",
                "resolve",
                "ci" if action == "ci" else "install",
            ],
            sock,
            network=True,
            runtime=[
                "--ro-bind",
                HERE / "workspace.py",
                "/run/package-worker.py",
                "--ro-bind",
                registry,
                "/run/package-registry.sock",
            ],
        )
        if code:
            return code
        modules = prep / "node_modules"
        if action == "create":
            entry = modules / package
            info = json.loads((entry / "package.json").read_bytes())
            binary = info.get("bin")
            if isinstance(binary, dict):
                binary = binary.get(package.split("/")[-1]) or (
                    next(iter(binary.values())) if len(binary) == 1 else None
                )
            require(isinstance(binary, str), "Package initializer has no executable")
            exe = (entry / binary).resolve(strict=True)
            require(exe.is_relative_to(entry) and exe.is_file(), "Invalid initializer executable")
            code = run_confined(
                req,
                root,
                ["/run/initializer/" + str(exe.relative_to(modules)), ".", *req["args"]],
                sock,
                runtime=["--ro-bind", modules, "/run/initializer", "--setenv", "CI", "1"],
            )
            if code == 0:
                for item in root.iterdir():
                    item.rename(result / item.name)
        else:
            if modules.is_dir():
                materialize_bins(modules)
                modules.rename(result / "node_modules")
            (prep / "package-lock.json").rename(result / "package-lock.json")
        return code


def sqlite_verification(req, source, sock, tmp):
    require(req.keys() == {"op", "args", "projectedCwd", "sqliteSchema"}, "Invalid SQLite verification request")
    args = req["args"]
    require(isinstance(args, list) and len(args) == 1 and isinstance(args[0], str) and len(args[0]) <= 160
            and re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*", args[0]), "Invalid public unittest module")
    plan = req["sqliteSchema"]
    encoded = json.dumps(plan, allow_nan=False)
    require(isinstance(plan, dict) and plan.keys() in ({"version", "constraints"}, {"version", "constraints", "unsupportedCli"}) and len(encoded) <= 16384 and
            type(plan["version"]) is int and 0 <= plan["version"] <= 2147483647 and isinstance(plan["constraints"], list)
            and 1 <= len(plan["constraints"]) <= 32, "Invalid SQLite schema plan")
    for item in plan["constraints"]:
        require(isinstance(item, dict) and item.get("kind") in ("not_null", "unique", "nonnegative", "foreign_key"), "Invalid SQLite constraint")
        keys = {"table", "column", "kind"} | ({"refTable", "refColumn"} if item["kind"] == "foreign_key" else set())
        require(item.keys() == keys and all(isinstance(item[key], str) and re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,63}", item[key]) for key in keys - {"kind"}), "Invalid SQLite identifier")
    projected_cwd(req)
    root = tmp / "project"
    root.mkdir()
    receive(source, root)
    require((root / (args[0].replace(".", "/") + ".py")).is_file(), "Public unittest missing or excluded")
    unsupported = plan.get("unsupportedCli")
    if "unsupportedCli" in plan:
        require(isinstance(unsupported, dict) and unsupported.keys() in ({"file", "version"}, {"file", "version", "repeatNoop"})
                and ("repeatNoop" not in unsupported or unsupported["repeatNoop"] is True)
                and isinstance(unsupported["file"], str) and re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,63}\.py", unsupported["file"])
                and type(unsupported["version"]) is int and unsupported["version"] == plan["version"] + 1
                and unsupported["version"] <= 2147483647, "Invalid public CLI version check")
        script = root / unsupported["file"]
        public = root / (args[0].replace(".", "/") + ".py")
        require(script.is_file() and script != public and public.stat().st_size <= 65536, "Missing public CLI or unittest")
        imports = ast.parse(public.read_bytes()).body
        name = script.stem
        require(any(isinstance(node, ast.ImportFrom) and node.level == 0 and node.module == name or
                    isinstance(node, ast.Import) and any(alias.name == name for alias in node.names)
                    for node in imports), "The public unittest does not import this CLI module")
    plan_file = tmp / "plan.json"
    plan_file.write_text(json.dumps({"version": plan["version"], "constraints": plan["constraints"]}))
    receipts = tmp / "sqlite-receipts"
    receipts.mkdir()
    static = ["--ro-bind", HERE / "sqlite_contract.py", "/run/sqlite-contract.py",
              "--ro-bind", plan_file, "/run/sqlite-plan.json", "--ro-bind", receipts, "/run/sqlite-receipts"]
    writable_slots = []
    for i in range(8):
        slot = receipts / f"{i}.sqlite"
        slot.touch()
        writable_slots.extend(["--bind", slot, f"/run/sqlite-receipts/{i}.sqlite"])
    limit = 8 * 1024 * 1024
    helper = ["/usr/bin/python3", "-I", "-B", "/run/sqlite-contract.py"]
    names = ["/run/sqlite-plan.json", "/run/sqlite-receipts"]
    code = run_confined(req, root, [*helper, "capture", args[0], *names], sock,
                        runtime=[*static, *writable_slots], writable=False, file_limit=limit)
    if code:
        return code
    # Capture has exited. The independent verifier mounts the snapshots
    # read-only inside a fresh namespace containing no candidate source.
    for i in range(8):
        info = (receipts / f"{i}.sqlite").lstat()
        require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and info.st_size <= limit, "Invalid SQLite capture slot")
    empty = tmp / "clean"
    empty.mkdir()
    code = run_confined(req, empty, [*helper, "verify", *names], sock, runtime=static, writable=False, file_limit=limit)
    if code or not unsupported:
        return code
    if unsupported.get("repeatNoop"):
        return run_confined(req, root, [*helper, "cli", unsupported["file"], str(plan["version"]), "/run/sqlite-receipts"],
                            sock, runtime=static, writable=False, file_limit=limit)
    return run_confined(req, root, [*helper, "unsupported", unsupported["file"], str(unsupported["version"])], sock,
                        runtime=["--ro-bind", HERE / "sqlite_contract.py", "/run/sqlite-contract.py"],
                        writable=False, file_limit=limit)


def trace_unittest(req, source, sock, tmp):
    value_trace = "traceReturn" in req
    key = "traceReturn" if value_trace else "traceMissingException"
    require(req.keys() == {"op", "args", "projectedCwd", key}, "Invalid unittest trace")
    scope = req[key]
    if value_trace:
        require(isinstance(scope, dict) and scope.keys() == {"file", "callerHash", "sourceHash", "line"}
                and type(scope["line"]) is int and 0 < scope["line"] <= 16384
                and all(isinstance(scope[k], str) and re.fullmatch("[a-f0-9]{64}", scope[k])
                        for k in ("callerHash", "sourceHash")), "Invalid public return trace")
    args, file = req["args"], scope["file"] if value_trace else scope
    require(isinstance(args, list) and len(args) == 1 and isinstance(args[0], str) and len(args[0]) <= 160
            and re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*", args[0]), "Invalid unittest module")
    require(isinstance(file, str) and re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,63}\.py", file), "Invalid trace target")
    projected_cwd(req)
    root = tmp / "project"
    root.mkdir()
    receive(source, root)
    public = root / (args[0].replace(".", "/") + ".py")
    script = root / file
    require(public.is_file() and public.stat().st_size <= 65536 and script.is_file() and script != public,
            "Missing original unittest or implementation")
    if value_trace:
        require(script.stat().st_size <= 65536 and hashlib.sha256(script.read_bytes()).hexdigest() == scope["sourceHash"]
                and hashlib.sha256(public.read_bytes()).hexdigest() == scope["callerHash"], "Unittest trace revisions changed")
    imports = ast.parse(public.read_bytes()).body
    require(any(isinstance(node, ast.ImportFrom) and node.level == 0 and node.module == script.stem or
                isinstance(node, ast.Import) and any(alias.name == script.stem for alias in node.names)
                for node in imports), "Original unittest must import the diagnosed implementation")
    return run_confined(req, root, ["/usr/bin/python3", "-I", "-B", "/run/unittest-trace.py", args[0], file,
                                   *([str(scope["line"])] if value_trace else [])],
                        sock, runtime=["--ro-bind", HERE / "unittest_trace.py", "/run/unittest-trace.py"],
                        writable=False, file_limit=8 * 1024 * 1024)


def serve(sock, verify_only=False):
    peer(sock)
    sock.settimeout(120)
    with sock.makefile("rb") as source, tempfile.TemporaryDirectory(prefix="sovereign-worker-") as tmp:
        req = header(source)
        require(
            isinstance(req, dict) and (req.get("op") == "verify") == verify_only,
            "Wrong workspace operation endpoint",
        )
        if req.get("op") == "verify" and ("traceMissingException" in req or "traceReturn" in req):
            code = trace_unittest(req, source, sock, Path(tmp))
            sock.sendall(WORD.pack(0) + WORD.pack(code))
            return
        if req.get("op") == "verify" and "sqliteSchema" in req:
            code = sqlite_verification(req, source, sock, Path(tmp))
            sock.sendall(WORD.pack(0) + WORD.pack(code))
            return
        if isinstance(req, dict) and req.get("op") == "verify":
            args = req.get("args")
            require(
                req.keys() in ({"op", "args", "projectedCwd"}, {"op", "args", "projectedCwd", "instrumentation"})
                and ("instrumentation" not in req or req["instrumentation"] == "undefined-behavior")
                and isinstance(args, list)
                and 1 <= len(args) <= 32
                and all(isinstance(x, str) and re.fullmatch(r"[a-zA-Z0-9@._/=+-]{1,240}", x) for x in args),
                "Invalid Node verification operation",
            )
            candidate = args[1:] if args[0] in ("--test", "--check") else args
            require(
                candidate
                and not candidate[0].startswith(("-", "/"))
                and ".." not in candidate[0].split("/")
                and candidate[0].endswith((".cjs", ".mjs", ".js")),
                "A workspace JavaScript file is required",
            )
            projected_cwd(req)
            root = Path(tmp) / "source"
            root.mkdir()
            receive(source, root)
            require((root / candidate[0]).is_file(), "Verification script excluded or missing")
            # Browser and JS thread pools size themselves from available CPUs.
            # Restrict verification concurrency within the worker's task cap.
            os.sched_setaffinity(0, sorted(os.sched_getaffinity(0))[:2])
            # Browser runtime directories must be installed by the system, never
            # selected from request data or the user's personal browser profile.
            # The installer verifies root ownership before systemd maps UIDs
            # into its PrivateUsers namespace.
            installed = (HERE / "browser-path").read_text() if (HERE / "browser-path").is_file() else ""
            chrome = (
                Path(installed)
                if installed in ("/opt/google/chrome/chrome", "/usr/lib/chromium/chromium")
                else None
            )
            runtime = []
            preload = []
            # A JavaScript public check may compile workspace C sources. On Debian
            # cc resolves through /etc/alternatives, outside the tool projection.
            # Preserve this single system compiler name and its read-only headers.
            cc = Path("/usr/bin/cc").resolve()
            compiler_ready = cc.parent == Path("/usr/bin") and cc.is_file() and Path("/usr/include").is_dir()
            instrument = req.get("instrumentation") == "undefined-behavior"
            require(not instrument or compiler_ready, "The system C compiler is unavailable for undefined-behavior verification")
            if compiler_ready:
                runtime.extend(["--ro-bind", "/usr/include", "/usr/include"])
                if instrument:
                    # The wrapper is created outside the projected source, names a
                    # trusted compiler, and forwards its arguments without parsing them.
                    wrapper = Path(tmp) / "checked-cc"
                    wrapper.write_text("#!/bin/sh\nexec " + shlex.quote(str(cc)) + ' -fsanitize=undefined -fno-sanitize-recover=undefined "$@"\n')
                    wrapper.chmod(0o555)
                    runtime.extend(["--ro-bind", wrapper, "/run/compiler/cc"])
                else:
                    runtime.extend(["--symlink", str(cc), "/run/compiler/cc"])
                runtime.extend(["--setenv", "PATH", "/run/compiler:/run/toolchain/bin:/usr/bin:/bin"])
            if chrome and (HERE / "playwright").is_dir():
                runtime.extend([
                    "--ro-bind",
                    chrome.parent,
                    "/run/browser",
                    "--ro-bind",
                    HERE / "playwright",
                    "/run/playwright",
                    "--setenv",
                    "SOVEREIGN_BROWSER_EXECUTABLE",
                    "/run/browser/" + chrome.name,
                    "--setenv",
                    "SOVEREIGN_PLAYWRIGHT_PATH",
                    "/run/playwright",
                ])
                # Observe a timeout only in a public check that imports this
                # verifier's browser runtime. The original script still runs.
                with open(root / candidate[0], "rb") as script:
                    uses_browser = b"SOVEREIGN_PLAYWRIGHT_PATH" in script.read(262144)
                if args[0] != "--check" and uses_browser:
                    runtime.extend(["--ro-bind", HERE / "browser-check.cjs", "/run/browser-check.cjs"])
                    preload = ["--require", "/run/browser-check.cjs"]
                for fonts in ("/usr/share/fonts", "/etc/fonts"):
                    if os.path.isdir(fonts):
                        runtime.extend(["--ro-bind", fonts, fonts])
            if args[0] == "--test":
                runtime.extend(["--ro-bind", HERE / "http-check.cjs", "/run/http-check.cjs"])
                preload.extend(["--require", "/run/http-check.cjs"])
            code = run_confined(req, root, ["node", *preload, *args], sock, network=True, runtime=runtime)
            sock.sendall(WORD.pack(0) + WORD.pack(code))
            return
        if isinstance(req, dict) and req.get("op") == "port-released":
            require(req.keys() == {"op", "port"}, "Invalid port request")
            with host_listener(req["port"]):
                sock.sendall(WORD.pack(0) + WORD.pack(0))
            return
        if isinstance(req, dict) and req.get("op") == "service":
            require(
                req.keys() == {"op", "port", "args", "projectedCwd"}
                and isinstance(req["args"], list)
                and 2 <= len(req["args"]) <= 32
                and req["args"][0] == "run"
                and all(
                    isinstance(arg, str) and re.fullmatch(r"[a-zA-Z0-9@._:/=+-]{1,240}", arg)
                    for arg in req["args"]
                ),
                "Invalid service request",
            )
            projected_cwd(req)
            root = Path(tmp) / "source"
            root.mkdir()
            receive(source, root)
            endpoint = Path(tmp) / "service.sock"
            with host_listener(req["port"]) as listener, socket.socket(socket.AF_UNIX) as supervisor:
                supervisor.bind(str(endpoint))
                supervisor.listen(1)
                lock = threading.Lock()
                threading.Thread(
                    target=relay_host, args=(listener, supervisor, sock, lock), daemon=True
                ).start()
                code = run_confined(
                    req,
                    root,
                    [
                        "/usr/bin/python3",
                        "-I",
                        "/run/service.py",
                        "service",
                        str(req["port"]),
                        "npm",
                        *req["args"],
                    ],
                    sock,
                    lock=lock,
                    network=True,
                    runtime=[
                        "--ro-bind",
                        HERE / "workspace.py",
                        "/run/service.py",
                        "--ro-bind",
                        endpoint,
                        "/run/service-control.sock",
                    ],
                )
                with lock:
                    sock.sendall(WORD.pack(0) + WORD.pack(code))
            return
        if isinstance(req, dict) and req.get("op") == "package":
            package_request(req)
            root = Path(tmp) / "input"
            result = Path(tmp) / "result"
            root.mkdir()
            result.mkdir()
            receive(source, root)
            code = package_task(req, root, result, sock)
            if not code:
                sock.sendall(WORD.pack(0xFFFFFFFF))
                with sock.makefile("wb") as stream:
                    upload(stream, result, package=True)
            sock.sendall(WORD.pack(0) + WORD.pack(code))
            return
        arguments(req)
        receive(source, Path(tmp))
        fd = os.open(tmp, os.O_DIRECTORY | os.O_NOFOLLOW)
        policy = filter_fd()
        try:
            args = launch(req, fd, HERE / "bwrap", HERE / "rg", policy)
            proc = subprocess.Popen(
                args,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                env={},
                cwd="/",
                pass_fds=(fd, policy),
            )
        finally:
            os.close(fd)
            os.close(policy)
        try:
            with selectors.DefaultSelector() as watch:
                watch.register(sock, selectors.EVENT_READ)
                watch.register(proc.stdout, selectors.EVENT_READ)
                while True:
                    for key, _ in watch.select():
                        if key.fileobj is sock:
                            raise ConnectionError("Workspace client disconnected or sent trailing data")
                        data = os.read(proc.stdout.fileno(), BLOCK)
                        if not data:
                            sock.sendall(WORD.pack(0) + WORD.pack(proc.wait() & 255))
                            return
                        sock.sendall(WORD.pack(len(data)) + data)
        finally:
            proc.kill()
            proc.wait()
            proc.stdout.close()


def client(address, req):
    if req.get("op") == "verify":
        address = os.path.join(os.path.dirname(address), "verify.sock")
    info = os.lstat(address)
    require(
        stat.S_ISSOCK(info.st_mode) and info.st_uid == os.getuid() and info.st_mode & 0o077 == 0,
        "Unsafe workspace socket",
    )
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as sock:
        sock.connect(address)
        peer(sock)
        with sock.makefile("wb") as target, sock.makefile("rb") as source:
            send_header(target, req)
            if req.get("op") == "port-released":
                target.flush()
            else:
                upload(target)
            while True:
                (size,) = WORD.unpack(source.read(4))
                if size == 0xFFFFFFFF and req.get("op") == "package":
                    receive(source, Path("/proc/self/fd/4"))
                    continue
                if size == 0xFFFFFFFE and req.get("op") == "service":
                    os.write(4, b"R")
                    continue
                if not size:
                    return WORD.unpack(source.read(4))[0]
                require(size <= BLOCK, "Invalid worker output frame")
                transfer(source, sys.stdout.buffer, size)
                sys.stdout.buffer.flush()


if __name__ == "__main__":
    try:
        mode = sys.argv[1]
        if mode in ("serve", "verify-worker"):
            with socket.socket(fileno=0) as conn:
                try:
                    serve(conn, mode == "verify-worker")
                except Exception as err:
                    msg = ("Workspace confinement failed: " + str(err)).encode()[:4096]
                    with contextlib.suppress(OSError):
                        conn.sendall(WORD.pack(len(msg)) + msg + WORD.pack(0) + WORD.pack(125))
                    raise
        elif mode == "client":
            sys.exit(client(sys.argv[2], json.loads(sys.argv[3])))
        elif mode == "resolve":
            sys.exit(resolve_packages())
        elif mode == "service":
            sys.exit(service_inside(int(sys.argv[2]), sys.argv[3:]))
        elif mode == "local":
            policy = filter_fd()
            args = launch(json.loads(sys.argv[4]), 3, *sys.argv[2:4], policy)
            with subprocess.Popen(
                args,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                pass_fds=(3, policy),
                cwd="/",
                env={},
            ) as child:
                while chunk := os.read(child.stdout.fileno(), BLOCK):
                    sys.stdout.buffer.write(chunk)
                sys.exit(child.wait() & 255)
        else:
            raise ValueError("Unknown workspace mode")
    except Exception as err:
        print("Workspace confinement failed:", err, file=sys.stderr)
        sys.exit(125)
