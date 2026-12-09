import hashlib
import json
import os
import sqlite3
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


@unittest.skipUnless(os.name == "posix", "CLI probe uses the Unix workspace worker")
class PublicCLI(unittest.TestCase):
    def suite(self, code, target=12, captured=12, passed=False):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "inventory.py").write_text(
                "import sqlite3,sys\n"
                "with sqlite3.connect(sys.argv[1]) as db:\n"
                "    version = db.execute('PRAGMA user_version').fetchone()[0]\n" + code)
            slots = root / "receipts"
            slots.mkdir()
            for n in range(8):
                (slots / f"{n}.sqlite").touch()
            path = slots / "3.sqlite"
            db = sqlite3.connect(path)
            try:
                db.executescript(f"PRAGMA user_version={captured}; CREATE TABLE cycles(code,amount);"
                                 "INSERT INTO cycles VALUES('A',0),('A',0),(NULL,X'00');")
            finally:
                db.close()
            seed = path.read_bytes()
            result = subprocess.run([sys.executable, "-I", "-B", str(HELPER), "cli", "inventory.py", str(target), str(slots)],
                                    cwd=root, capture_output=True, text=True, timeout=12)
            self.assertEqual(result.returncode == 0, passed, result.stderr)
            self.assertEqual(seed, path.read_bytes())
            return result.stdout + result.stderr

    def test_target_and_two_unsupported_versions_use_private_public_db_copies(self):
        output = self.suite(
            "    assert db.execute('SELECT count(*) FROM cycles').fetchone() == (3,)\n"
            "    if version != 12: sys.exit('Unsupported database version')\n", passed=True)
        self.assertIn("second run", output)
        self.assertIn("rejected database version 13", output)
        self.assertIn("rejected database version 14", output)
        self.assertIn("CLI status was 0", self.suite("    if version == 13: sys.exit('unsupported')\n"))

    def test_positive_control_catches_name_error_or_changes_to_existing_rows(self):
        self.assertIn("NameError", self.suite("    sys.exit(unknown_status)\n"))
        self.assertIn("changed the database rows", self.suite("    db.execute('DELETE FROM cycles WHERE code IS NULL')\n"))
        self.assertIn("changed the database rows", self.suite("    db.execute('UPDATE cycles SET amount=CAST(amount AS TEXT)')\n"))
        self.assertIn("changed the database schema", self.suite("    db.execute('CREATE INDEX by_code ON cycles(code)')\n"))
        self.assertIn("changed the database version", self.suite("    db.execute('PRAGMA user_version=0')\n"))
        self.assertIn("NameError", self.suite("    if version != 12: sys.exit(unknown_status)\n"))

    def test_first_shared_return_branch_uses_both_observed_calls(self):
        output = self.suite(
            "    def choose(value):\n"
            "        marker = 'private-local-sentinel'\n"
            "        if value < 10:\n"
            "            sys.exit(marker)\n"
            "        elif value >= 10:\n"
            "            return\n"
            "    choose(version)\n"
            "    def finish(value):\n"
            "        if value:\n"
            "            return\n"
            "    for n in range(50):\n"
            "        finish(n)\n")
        self.assertIn("version 12 (expected no-op) and version 13 (expected rejection) exited 0", output)
        self.assertIn("condition at inventory.py:8 led to the return at line 9", output)
        self.assertNotIn("private-local-sentinel", output)

    def test_oversized_entry_keeps_the_original_failure(self):
        output = self.suite(
            "    def choose(value):\n"
            "        if value >= 12:\n"
            "            return\n"
            "    choose(version)\n#" + "x" * 65536)
        self.assertIn("Diagnostic replay", output)
        self.assertNotIn("In both replays", output)

    def test_distinct_or_same_line_branches_have_no_shared_return_receipt(self):
        for body in [
            "        if value == 12:\n            return\n        else:\n            return\n",
            "        if value >= 12: return\n",
        ]:
            with self.subTest(body=body):
                output = self.suite("    def choose(value):\n" + body + "    choose(version)\n")
                self.assertIn("Diagnostic replay", output)
                self.assertNotIn("In both replays", output)

    def test_comparison_requires_replays_to_reproduce_both_exit_statuses(self):
        for version in (12, 13):
            with self.subTest(version=version):
                output = self.suite(
                    "    def choose(value):\n"
                    "        if value >= 10:\n"
                    "            return\n"
                    "    choose(version)\n"
                    f"    if sys.gettrace() and version == {version}: sys.exit(1)\n")
                self.assertIn("Expected rejection of database version 13, CLI status was 0", output)
                self.assertNotIn("In both replays", output)

    def test_second_failed_version_uses_its_own_observed_branch(self):
        output = self.suite(
            "    def choose(value):\n"
            "        if value == 13: sys.exit('unsupported')\n"
            "        if value >= 12:\n"
            "            return\n"
            "    choose(version)\n")
        self.assertIn("rejected database version 13 with a diagnostic", output)
        self.assertIn("version 12 (expected no-op) and version 14 (expected rejection) exited 0", output)
        self.assertIn("inventory.py:6 led to the return at line 7", output)

    def test_version_selection_and_upper_bound(self):
        self.assertIn("No captured", self.suite("    pass\n", target=11))
        output = self.suite("    if version != 2147483646: sys.exit('unsupported')\n", target=2147483646, captured=2147483646, passed=True)
        self.assertIn("rejected database version 2147483647", output)
        self.assertNotIn("2147483648", output)

    def check(self, body, passed=False, script="inventory.py", version="47"):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "inventory.py").write_text("import sqlite3,sys\n" + body)
            (root / "version_message.py").write_text("def error(v): return f'Unsupported version {v}'\n")
            result = subprocess.run([sys.executable, "-I", "-B", str(HELPER), "unsupported", script, version],
                                    cwd=root, capture_output=True, text=True, timeout=9)
            self.assertEqual(result.returncode == 0, passed, result.stderr)
            self.assertEqual(sorted(p.name for p in root.iterdir()), ["inventory.py", "version_message.py"])
            return result.stdout + result.stderr

    def test_rejection_uses_real_entry_arguments_and_allows_sibling_imports(self):
        self.assertIn("preserved", self.check(
            "from version_message import error\n"
            "assert sys.flags.isolated and sys.dont_write_bytecode and len(sys.argv)==2\n"
            "with sqlite3.connect(sys.argv[1]) as db:\n"
            "    version = db.execute('pragma user_version').fetchone()[0]\n"
            "print(error(version))\nsys.exit(1)\n", passed=True))

    def test_rejection_requires_nonzero_status_and_a_diagnostic(self):
        self.assertIn("status was 0", self.check("print('Unsupported')"))
        self.assertIn("without a diagnostic", self.check("sys.exit(1)"))
        self.assertIn("could not load", self.check("import nonexistent_cli_dependency"))
        self.assertIn("absent schema object", self.check("sqlite3.connect(sys.argv[1]).execute('select * from missing')"))

    def test_unexpected_success_reports_only_executed_script_locations(self):
        output = self.check(
            "from version_message import error\n"
            "def run():\n"
            "    local = 'private-message-sentinel'\n"
            "    error(47)\n"
            "    if True:\n"
            "        return\n"
            "    sys.exit(local)\n"
            "run()")
        self.assertIn("status was 0", output)
        self.assertIn("Diagnostic replay of inventory.py", output)
        self.assertIn("run:7 (return)", output)
        self.assertNotIn("In both replays", output)
        self.assertNotIn("run:8", output)
        self.assertNotIn("version_message", output)
        self.assertNotIn("private-message-sentinel", output)

    def test_traced_behavior_cannot_turn_a_failed_probe_into_a_pass(self):
        output = self.check(
            "if sys.gettrace():\n"
            "    print('private-replay-diagnostic')\n"
            "    sys.exit(1)\n")
        self.assertIn("status was 0", output)
        self.assertIn("Diagnostic replay", output)
        self.assertNotIn("private-replay-diagnostic", output)

    def test_state_is_checked_after_nonzero_exit_including_wal(self):
        for sql, expected in [("pragma user_version=1", "version"), ("DROP INDEX contract_value", "schema"),
                              ("UPDATE contract_sample SET value='changed' WHERE id=11", "rows")]:
            with self.subTest(sql=sql):
                self.assertIn("changed the database " + expected, self.check(
                    "with sqlite3.connect(sys.argv[1]) as db:\n"
                    "    db.execute('pragma journal_mode=wal')\n"
                    f"    db.execute({sql!r})\n"
                    "sys.exit('Unsupported')\n"))

    def test_bounds_timeout_output_and_entry_selection(self):
        self.assertIn("output limit", self.check("sys.stderr.write('x' * 80000); sys.exit(1)"))
        self.assertIn("timed out", self.check("import time; time.sleep(15)"))
        self.assertIn("Invalid public Python CLI filename", self.check("", script="../inventory.py"))
        self.assertIn("Invalid database version", self.check("", version="5 + 7"))


if __name__ == "__main__":
    unittest.main()
