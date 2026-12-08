"""Read-only public npm registry for the isolated package resolution process."""

import contextlib
import http.client
from http.server import BaseHTTPRequestHandler
import ipaddress
import re
import socket
import ssl
import sys
from urllib.parse import unquote

HOST = "registry.npmjs.org"
NAME = r"[a-zA-Z0-9][a-zA-Z0-9._~-]{0,213}"
RESOURCE = re.compile(rf"/(?:@{NAME}/)?{NAME}(?:/-/{NAME}\.tgz)?\Z")
LIMIT = 64 * 1024 * 1024


def resource(raw):
    if len(raw) > 1024 or "?" in raw or "#" in raw:
        raise ValueError("Unsupported registry resource")
    decoded = unquote(raw)
    if not RESOURCE.fullmatch(decoded):
        raise ValueError("Unsupported registry resource")
    return raw


def upstream():
    # Select and pin a public address before TLS. Never use ambient proxies,
    # credentials, caller-provided hosts, redirects, or a second DNS lookup.
    for family, kind, proto, _, addr in socket.getaddrinfo(HOST, 443, type=socket.SOCK_STREAM):
        if not ipaddress.ip_address(addr[0]).is_global:
            continue
        sock = socket.socket(family, kind, proto)
        try:
            sock.settimeout(15)
            sock.connect(addr)
            conn = http.client.HTTPSConnection(HOST, timeout=30)
            conn.sock = ssl.create_default_context().wrap_socket(sock, server_hostname=HOST)
            return conn
        except OSError:
            sock.close()
    raise OSError("No public npm registry endpoint available")


class Registry(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        try:
            target = resource(self.path)
        except ValueError:
            self.send_error(403)
            return
        with contextlib.closing(upstream()) as conn:
            conn.request(
                "GET", target, headers={"Accept": "application/vnd.npm.install-v1+json, application/json"}
            )
            with conn.getresponse() as response:
                if response.status != 200:
                    self.send_error(404 if response.status == 404 else 502)
                    return
                length = response.headers.get("Content-Length")
                if length is not None and int(length) > LIMIT:
                    self.send_error(413)
                    return
                self.send_response(200)
                self.send_header(
                    "Content-Type", response.headers.get("Content-Type", "application/octet-stream")
                )
                if length is not None:
                    self.send_header("Content-Length", length)
                self.end_headers()
                count = 0
                while data := response.read(65536):
                    count += len(data)
                    if count > LIMIT:
                        raise ValueError("Registry response exceeded limit")
                    self.wfile.write(data)


if __name__ == "__main__":
    with socket.socket(fileno=0) as client:
        client.settimeout(35)
        Registry(client, ("localhost", 0), None)
