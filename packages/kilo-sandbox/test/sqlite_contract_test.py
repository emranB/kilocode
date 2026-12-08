import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


HELPER = Path(__file__).resolve().parents[1] / "src" / "sqlite_contract.py"
SCHEMA = """
PRAGMA user_version = 12;
CREATE TABLE bins(id INTEGER PRIMARY KEY, code TEXT NOT NULL, balance INTEGER CHECK(balance>=0));
CREATE UNIQUE INDEX "odd""index" ON bins(code);
CREATE TABLE audit(parent_id INTEGER NOT NULL REFERENCES bins, delta INTEGER NOT NULL);
INSERT INTO bins VALUES(4,'A',8);
INSERT INTO audit VALUES(4,8);
"""


class Contract(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.project = self.root / "public"
        self.project.mkdir()
        self.work = self.root / "verify"
        self.work.mkdir()
        self.slots = self.root / "slots"
        self.slots.mkdir()
        for i in range(8):
            (self.slots / f"{i}.sqlite").touch()
        self.plan = self.root / "plan.json"
        self.spec = {
            "version": 12, "constraints": [
                {"table": "bins", "column": "code", "kind": "unique"},
                {"table": "bins", "column": "code", "kind": "not_null"},
                {"table": "bins", "column": "balance", "kind": "nonnegative"},
                {"table": "audit", "column": "parent_id", "kind": "foreign_key", "refTable": "bins", "refColumn": "id"},
            ],
        }
        self.plan.write_text(json.dumps(self.spec))

    def call(self, *args, passed=True):
        cmd = [sys.executable, "-I", str(HELPER), *args, str(self.plan), str(self.slots)]
        cwd = self.project if args[0] == "capture" else self.work
        result = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, timeout=10)
        self.assertEqual(result.returncode == 0, passed, result.stderr)
        return result.stdout + result.stderr

    def capture(self, schema=SCHEMA, passed=True):
        (self.project / "sample_data.py").write_text("SCHEMA = " + repr(schema))
        (self.project / "public_case.py").write_text(
            "import sqlite3, unittest\nfrom sample_data import SCHEMA\n"
            "class Public(unittest.TestCase):\n"
            "    def test_db(self):\n"
            "        with sqlite3.connect(':memory:') as db:\n"
            "            db.executescript(SCHEMA)\n"
        )
        return self.call("capture", "public_case", passed=passed)

    def test_snapshot_roundtrip_preserves_receipt_and_imports_only_during_capture(self):
        self.capture()
        first = self.slots / "0.sqlite"
        digest = hashlib.sha256(first.read_bytes()).digest()
        (self.work / "sqlite3.py").write_text("raise RuntimeError('Unexpected local import')")
        (self.project / "public_case.py").write_text("raise RuntimeError('Unexpected public test import')")
        self.assertIn("Verified 4", self.call("verify"))
        self.assertEqual(hashlib.sha256(first.read_bytes()).digest(), digest)
        self.assertEqual(sum(path.stat().st_size > 0 for path in self.slots.iterdir()), 1)

    def test_partial_and_composite_unique_indexes_are_insufficient(self):
        self.capture(SCHEMA.replace("ON bins(code);", "ON bins(code) WHERE balance>0; CREATE UNIQUE INDEX pair ON bins(code,id);"))
        self.assertIn("bins.code unique", self.call("verify", passed=False))

    def test_missing_nonnegative_check_is_detected_after_public_test_passes(self):
        self.capture(SCHEMA.replace(" CHECK(balance>=0)", ""))
        self.assertIn("bins.balance nonnegative", self.call("verify", passed=False))

    def test_foreign_key_must_match_single_column_target(self):
        self.capture(SCHEMA.replace("NOT NULL REFERENCES bins", "NOT NULL REFERENCES bins(code)"))
        self.assertIn("audit.parent_id foreign_key", self.call("verify", passed=False))

    def test_nullable_text_primary_key_does_not_satisfy_not_null(self):
        self.capture(SCHEMA.replace("id INTEGER PRIMARY KEY, code TEXT NOT NULL", "id INTEGER UNIQUE, code TEXT PRIMARY KEY"))
        self.assertIn("bins.code not_null", self.call("verify", passed=False))

    def test_an_unrelated_negative_foreign_key_failure_does_not_prove_nonnegative(self):
        schema = SCHEMA.replace("CREATE TABLE bins", "CREATE TABLE counts(n INTEGER PRIMARY KEY); INSERT INTO counts VALUES(8); CREATE TABLE bins")
        self.capture(schema.replace("CHECK(balance>=0)", "REFERENCES counts(n)"))
        self.assertIn("bins.balance nonnegative", self.call("verify", passed=False))

    def test_without_rowid_and_composite_primary_key(self):
        self.spec["constraints"] = [self.spec["constraints"][2]]
        self.plan.write_text(json.dumps(self.spec))
        self.capture("""
          PRAGMA user_version=12;
          CREATE TABLE bins(zone TEXT, slot INTEGER, balance INTEGER CHECK(balance>=0),
                            PRIMARY KEY(zone,slot)) WITHOUT ROWID;
          INSERT INTO bins VALUES('a',1,0),('a',2,2);
        """)
        self.assertIn("Verified 1", self.call("verify"))

    def test_empty_table_does_not_attest_nonnegative(self):
        self.capture(SCHEMA.replace("INSERT INTO bins VALUES(4,'A',8);", ""))
        self.assertIn("No public numeric row", self.call("verify", passed=False))

    def test_refuses_insufficient_observations_and_invalid_plans(self):
        self.assertIn("No matching public database", self.capture(SCHEMA.replace("= 12", "= 2"), passed=False))
        self.assertIn("Missing public database", self.call("verify", passed=False))
        self.spec["constraints"][0]["column"] = "code;SELECT 1"
        self.plan.write_text(json.dumps(self.spec))
        self.assertIn("Invalid SQL identifier", self.call("verify", passed=False))
        (self.slots / "extra.sqlite").touch()
        self.plan.write_text(json.dumps({"version": 12, "constraints": [self.spec["constraints"][1]]}))
        self.assertIn("Unexpected SQLite receipt slot", self.call("verify", passed=False))


if __name__ == "__main__":
    unittest.main()
