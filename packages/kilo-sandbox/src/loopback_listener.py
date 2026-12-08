"""Lend a host-loopback listening socket to the confined workspace supervisor."""

import array
import os
import socket
import struct

with socket.socket(fileno=0) as control:
    control.settimeout(5)
    _, uid, _ = struct.unpack("3i", control.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12))
    if uid != os.getuid() or uid == 0:
        raise ValueError("Unexpected listener peer")
    with control.makefile("rb") as data:
        line = data.readline(8)
    if not line.endswith(b"\n") or not line[:-1].isdigit() or not 1024 <= int(line) <= 65535:
        raise ValueError("Invalid unprivileged loopback port")
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        listener.bind(("127.0.0.1", int(line)))
        listener.listen(16)
        control.sendmsg(
            [b"L"], [(socket.SOL_SOCKET, socket.SCM_RIGHTS, array.array("i", [listener.fileno()]))]
        )
