"""Exercise the confined resolver with an offline npm lock and a small registry."""
import base64
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import shutil
import sys
import tarfile
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler
from unittest.mock import patch


if not sys.platform.startswith("linux"):
    raise unittest.SkipTest("the confined package resolver requires Linux")

SCRIPT = Path(__file__).resolve().parents[1] / "src" / "workspace.py"
spec = importlib.util.spec_from_file_location("workspace", SCRIPT)
workspace = importlib.util.module_from_spec(spec)
spec.loader.exec_module(workspace)


def package(name):
    body = json.dumps({"name": name, "version": "1.0.0"}).encode()
    archive = io.BytesIO()
    with tarfile.open(mode="w:gz", fileobj=archive) as tar:
        item = tarfile.TarInfo("package/package.json")
        item.size = len(body)
        tar.addfile(item, io.BytesIO(body))
    return archive.getvalue()


@unittest.skipUnless(shutil.which("npm"), "npm is required")
class ResolverTest(unittest.TestCase):
    def test_locked_install_queues_downloads(self):
        self.install_locked_packages(corrupt=False)

    def test_locked_install_rejects_changed_package(self):
        self.install_locked_packages(corrupt=True)

    def install_locked_packages(self, corrupt):
        names = [f"neutral-fixture-{i}" for i in range(1 if corrupt else 12)]
        deps = dict.fromkeys(names, "1.0.0")
        manifest = {"name": "neutral-fixture", "version": "1.0.0", "dependencies": deps}
        packages = {"": manifest}
        blobs = {}
        for name in names:
            path = f"/{name}/-/{name}-1.0.0.tgz"
            blob = blobs[path] = package(name)
            digest = base64.b64encode(hashlib.sha512(blob).digest()).decode()
            packages[f"node_modules/{name}"] = {
                "version": "1.0.0", "resolved": "https://registry.npmjs.org" + path,
                "integrity": "sha512-" + digest,
            }

        if corrupt:
            blobs[path] += b"changed"

        active = 0
        peak = 0
        seen = set()
        lock = threading.Lock()

        class Registry(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                nonlocal active, peak
                with lock:
                    active += 1
                    peak = max(peak, active)
                    seen.add(self.path)
                try:
                    blob = blobs[self.path]
                    time.sleep(0.03)
                    self.send_response(200)
                    self.send_header("Content-Length", str(len(blob)))
                    self.end_headers()
                    self.wfile.write(blob)
                finally:
                    with lock:
                        active -= 1

        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "package.json").write_text(json.dumps(manifest))
            frozen = json.dumps({"name": "neutral-fixture", "lockfileVersion": 3, "packages": packages})
            (root / "package-lock.json").write_text(frozen)
            saved = Path.cwd()
            try:
                os.chdir(root)
                with patch.object(workspace, "RegistryRelay", Registry), patch.object(
                    workspace.sys, "argv", ["workspace.py", "resolve", "ci"]
                ), patch.dict(os.environ, {"HOME": temp, "npm_config_cache": str(root / "cache")}):
                    exit_code = workspace.resolve_packages()
                    if corrupt:
                        self.assertNotEqual(exit_code, 0)
                    else:
                        self.assertEqual(exit_code, 0)
            finally:
                os.chdir(saved)
            self.assertEqual((root / "package-lock.json").read_text(), frozen)
            if corrupt:
                return
            self.assertEqual(sorted(p.name for p in (root / "node_modules").iterdir() if p.is_dir()), sorted(names))
        self.assertEqual(seen, set(blobs))
        self.assertEqual(peak, 2)


if __name__ == "__main__":
    unittest.main()
