"""Capture public unittest databases, then check their schema in a separate sandbox."""

import ast
import importlib
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import stat
import subprocess
import sys
import tempfile
import time
import unittest
import warnings


SIZE = 8 * 1024 * 1024
COUNT = 8
IDENTIFIER = re.compile(r"[A-Za-z_][A-Za-z0-9_]{0,63}\Z")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def unique_keys(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, "Duplicate JSON field")
        result[key] = value
    return result


def plan(path):
    with open(path, "rb") as stream:
        data = stream.read(16 * 1024 + 1)
    require(len(data) <= 16 * 1024, "Oversized SQLite plan")
    obj = json.loads(data, object_pairs_hook=unique_keys)
    require(type(obj) is dict and set(obj) == {"version", "constraints"}, "Invalid SQLite plan")
    require(type(obj["version"]) is int and 0 <= obj["version"] <= 2147483647, "Invalid database version")
    items = obj["constraints"]
    require(type(items) is list and 1 <= len(items) <= 32, "Invalid constraint count")
    seen = set()
    for item in items:
        require(type(item) is dict, "Invalid constraint")
        kind = item.get("kind")
        require(kind in ("unique", "not_null", "nonnegative", "foreign_key"), "Unknown constraint")
        keys = {"table", "column", "refTable", "refColumn"} if kind == "foreign_key" else {"table", "column"}
        require(set(item) == keys | {"kind"}, "Unexpected constraint fields")
        require(all(type(item[k]) is str and IDENTIFIER.fullmatch(item[k]) for k in keys), "Invalid SQL identifier")
        signature = tuple((k, v.lower()) for k, v in sorted(item.items()))
        require(signature not in seen, "Duplicate constraint")
        seen.add(signature)
    return obj


def slots(directory):
    expected = {f"{i}.sqlite" for i in range(COUNT)}
    entries = []
    for path in directory.iterdir():
        require(path.name in expected, "Unexpected SQLite receipt slot")
        expected.remove(path.name)
        info = path.lstat()
        require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and info.st_size <= SIZE, "Invalid SQLite receipt slot")
        entries.append(path)
    require(not expected, "Missing SQLite receipt slot")
    return sorted(entries)


def capture(module, spec, directory):
    root = Path.cwd().resolve()
    parts = module.split(".")
    require(all(IDENTIFIER.fullmatch(p) for p in parts), "Invalid public unittest module")
    source = root.joinpath(*parts).with_suffix(".py")
    require(source.resolve() == source and source.is_file(), "Public unittest module missing from projection")
    receipts = slots(directory)
    require(all(path.stat().st_size == 0 for path in receipts), "Receipt slots must start empty")
    connect = sqlite3.connect
    count = 0

    class Observed(sqlite3.Connection):
        def __exit__(self, typ, value, trace):
            nonlocal count
            result = super().__exit__(typ, value, trace)
            if typ is not None:
                return result
            cursor = self.cursor()
            cursor.row_factory = None
            if cursor.execute("PRAGMA main.user_version").fetchone()[0] != spec["version"]:
                return result
            require(count < COUNT, "Too many public database snapshots")
            pages = cursor.execute("PRAGMA main.page_count").fetchone()[0]
            size = cursor.execute("PRAGMA main.page_size").fetchone()[0]
            require(0 < pages * size <= SIZE, "Public database exceeds snapshot limit")
            with tempfile.TemporaryDirectory() as tmp:
                path = Path(tmp) / "database.sqlite"
                snapshot = connect(path)
                try:
                    self.backup(snapshot, name="main")
                finally:
                    snapshot.close()
                require(0 < path.stat().st_size <= SIZE, "Public database exceeds snapshot limit")
                with receipts[count].open("r+b") as dest, path.open("rb") as src:
                    require(dest.seek(0, 2) == 0, "Public snapshot slot was already written")
                    shutil.copyfileobj(src, dest)
            count += 1
            return result

    def observe(*args, **kwargs):
        if len(args) >= 6:
            if args[5] is sqlite3.Connection:
                args = (*args[:5], Observed, *args[6:])
        elif kwargs.get("factory", sqlite3.Connection) is sqlite3.Connection:
            kwargs["factory"] = Observed
        return connect(*args, **kwargs)

    sys.dont_write_bytecode = True
    sys.path.append(str(root))
    sqlite3.connect = observe
    try:
        public = importlib.import_module(module)
        require(Path(public.__file__).resolve() == source, "Loaded a different unittest module")
        suite = unittest.defaultTestLoader.loadTestsFromModule(public)
        result = unittest.TextTestRunner().run(suite)
        require(result.wasSuccessful() and result.testsRun > 0, "Public unittest did not pass")
        require(count > 0, "No matching public database observed")
    finally:
        sqlite3.connect = connect
        sys.path.remove(str(root))
    print(f"Captured {count} public database snapshot(s)")


def quoted(name):
    return '"' + name.replace('"', '""') + '"'


def rows(db, pragma, name):
    return db.execute(f"PRAGMA main.{pragma}({quoted(name)})").fetchall()


def primary(columns):
    return [row[1].lower() for row in sorted(columns, key=lambda row: row[5]) if row[5]]


def nonnegative(db, table, column, columns, without_rowid):
    names = {row[1].lower() for row in columns}
    alias = next((key for key in ("rowid", "_rowid_", "oid") if key not in names), None)
    keys = [alias] if alias and not without_rowid else primary(columns)
    require(keys, f"No unambiguous row selector for {table}")
    target = "main." + quoted(table)
    field = quoted(column)
    projection = ", ".join(quoted(k) for k in keys)
    where = " AND ".join(quoted(k) + " IS ?" for k in keys)
    row = db.execute(
        f"SELECT {projection}, {field} FROM {target} WHERE typeof({field}) IN ('integer','real') AND {field} >= 0 LIMIT 1"
    ).fetchone()
    require(row is not None, f"No public numeric row for {table}.{column}")
    args = row[:-1]
    matches = db.execute(f"SELECT count(*) FROM {target} WHERE {where}", args).fetchone()[0]
    require(matches == 1, f"Ambiguous public row in {table}")
    update = f"UPDATE {target} SET {field} = ? WHERE {where}"
    db.execute("SAVEPOINT contract_probe")
    try:
        require(db.execute(update, (row[-1], *args)).rowcount == 1, "Positive control update failed")
        try:
            db.execute(update, (-1, *args))
        except sqlite3.IntegrityError as exc:
            # Python < 3.11 has no sqlite_errorname. A native CHECK failure
            # still carries SQLite's CHECK diagnostic on those runtimes.
            kind = getattr(exc, "sqlite_errorname", "")
            return kind in ("SQLITE_CONSTRAINT_CHECK", "SQLITE_CONSTRAINT_TRIGGER") or str(exc).startswith("CHECK constraint failed")
        return False
    finally:
        if db.in_transaction:
            db.execute("ROLLBACK TO contract_probe")
            db.execute("RELEASE contract_probe")


def check(db, item):
    table, name, kind = item["table"], item["column"].lower(), item["kind"]
    schema = next((r for r in rows(db, "table_list", table) if r[0] == "main" and r[1].lower() == table.lower() and r[2] == "table"), None)
    require(schema is not None, f"Missing ordinary table {table}")
    columns = rows(db, "table_xinfo", table)
    column = next((r for r in columns if r[1].lower() == name), None)
    require(column is not None, f"Missing column {table}.{name}")
    if kind == "not_null":
        if column[3]:
            return True
        # A true rowid alias always stores a non-null integer. A separate
        # primary-key index (including INTEGER PRIMARY KEY DESC) is different.
        return (primary(columns) == [name] and column[2].upper() == "INTEGER"
                and not any(i[3] == "pk" for i in rows(db, "index_list", table)))
    if kind == "unique":
        if primary(columns) == [name]:
            return True
        for index in rows(db, "index_list", table):
            if not index[2] or index[4]:
                continue
            fields = rows(db, "index_info", index[1])
            if len(fields) == 1 and fields[0][2] and fields[0][2].lower() == name:
                return True
        return False
    if kind == "foreign_key":
        foreign = rows(db, "foreign_key_list", table)
        parent, key = item["refTable"].lower(), item["refColumn"].lower()
        for row in foreign:
            if row[2].lower() != parent or row[3].lower() != name or sum(other[0] == row[0] for other in foreign) != 1:
                continue
            parent_columns = rows(db, "table_xinfo", parent)
            if not any(r[1].lower() == key for r in parent_columns):
                continue
            matches = (row[4] is None and primary(parent_columns) == [key]
                       or row[4] is not None and row[4].lower() == key)
            if matches:
                return not any(violation[3] == row[0] for violation in rows(db, "foreign_key_check", table))
        return False
    return nonnegative(db, table, name, columns, schema[4])


def verify(spec, directory):
    files = [path for path in slots(directory) if path.stat().st_size]
    require(files, "Missing public database snapshots")
    for path in sorted(files):
        src = sqlite3.connect(path.absolute().as_uri() + "?mode=ro&immutable=1", uri=True)
        db = sqlite3.connect(":memory:")
        try:
            src.backup(db)
            db.execute("PRAGMA trusted_schema=OFF")
            db.execute("PRAGMA foreign_keys=ON")
            deadline = time.monotonic() + 3
            db.set_progress_handler(lambda: int(time.monotonic() > deadline), 1000)
            require(db.execute("PRAGMA main.user_version").fetchone()[0] == spec["version"], "Snapshot version mismatch")
            for item in spec["constraints"]:
                label = f"{item['table']}.{item['column']} {item['kind']}"
                try:
                    passed = check(db, item)
                except (sqlite3.Error, ValueError) as exc:
                    raise ValueError(f"Could not verify {label}: {exc}") from exc
                require(passed, f"Missing schema constraint: {label}")
        finally:
            src.close()
            db.close()
    print(f"Verified {len(spec['constraints'])} SQLite constraints in {len(files)} public snapshot(s)")


# The uninstrumented CLI decides the result. Replays discard stdout/stderr
# and collect locations in the public entry point without reading frame locals.
TRACE = """\
import json, os, runpy, sys
from collections import deque
script, database, fd, branches = sys.argv[1:]
branches = {tuple(pair) for pair in json.loads(branches)}
sys.argv = [script, database]
sys.path.append(os.path.dirname(script))
tail = deque(maxlen=16)
visited = {}
def trace(frame, event, unused):
    if frame.f_code.co_filename != script:
        return None
    previous = None
    def local(frame, event, unused):
        nonlocal previous
        line = frame.f_lineno
        if event in ('line', 'return'):
            tail.append((frame.f_code.co_name[:48], line, event))
        if event == 'line':
            if (previous, line) in branches:
                visited[previous, line] = None
            previous = line
        elif event == 'exception':
            previous = None
        return local
    return local
sys.settrace(trace)
try:
    runpy.run_path(script, run_name='__main__')
finally:
    sys.settrace(None)
    lines = [f'{name} {line} {event}\\n' for name, line, event in tail]
    lines.extend(f'branch {start} {end}\\n' for start, end in visited)
    os.write(int(fd), ''.join(lines).encode('ascii', 'replace'))
"""


def return_branches(entry):
    # Same-line clauses have no distinct line event. Only compare branches
    # where the condition and its immediate return can be observed separately.
    try:
        with entry.open("rb") as source:
            data = source.read(65537)
        if len(data) > 65536:
            return set()
        # Parser warnings can echo source text into the diagnostic.
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            tree = ast.parse(data)
    except (OSError, ValueError, SyntaxError, RecursionError):
        return set()
    branches = {(node.lineno, body[0].lineno)
                for node in ast.walk(tree) if isinstance(node, ast.If)
                for body in (node.body, node.orelse)
                if body and isinstance(body[0], ast.Return) and body[0].lineno > node.test.end_lineno}
    return branches if len(branches) <= 64 else set()


def replay(invoke, entry, seed, branches):
    try:
        with tempfile.TemporaryDirectory() as tmp, tempfile.TemporaryFile() as events:
            database = Path(tmp) / "public.sqlite"
            database.write_bytes(seed)
            fd = events.fileno()
            args = [str(entry), str(database), str(fd), json.dumps(sorted(branches))]
            status = invoke(TRACE, args, subprocess.DEVNULL, (fd,), timeout=2)
            events.seek(0)
            data = events.read(4097)
            if len(data) > 4096:
                return "", []
            tail = []
            visited = []
            for line in data.decode("ascii").splitlines():
                branch = re.fullmatch(r"branch ([1-9][0-9]{0,6}) ([1-9][0-9]{0,6})", line)
                if branch:
                    pair = tuple(map(int, branch.groups()))
                    if status == 0 and pair in branches and pair not in visited:
                        visited.append(pair)
                    continue
                event = re.fullmatch(r"(<module>|<lambda>|[A-Za-z_][A-Za-z0-9_]{0,47}) ([1-9][0-9]{0,6}) (line|return)", line)
                if event:
                    name, number, kind = event.groups()
                    tail.append(f"{name}:{number}" + (" (return)" if kind == "return" else ""))
            detail = f". Diagnostic replay of {entry.name}: " + " -> ".join(tail[-16:]) if tail else ""
            return detail, visited
    except (OSError, ValueError, subprocess.SubprocessError):
        return "", []


def failure_trace(invoke, entry, seed, version=None, control=None):
    branches = return_branches(entry) if control else set()
    detail, visited = replay(invoke, entry, seed, branches)
    if visited and control:
        target, original = control
        _, passing = replay(invoke, entry, original, set(visited))
        for start, end in visited:
            if (start, end) in passing:
                return (detail + f". Both version {target} (expected no-op) and version {version} "
                        f"(expected rejection) exited 0. In both replays, the condition at "
                        f"{entry.name}:{start} led to the return at line {end}.")
    return detail


def dbstate(path, expected=None):
    for suffix in ("", "-wal", "-shm", "-journal"):
        item = Path(str(path) + suffix)
        if suffix and not item.exists() and not item.is_symlink():
            continue
        info = item.lstat()
        require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and info.st_size <= SIZE, "Invalid CLI database file")
    # Read through SQLite so committed WAL changes count. Never query a new
    # schema supplied by the CLI until its catalog matches the original.
    db = sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=1)
    try:
        db.execute("PRAGMA trusted_schema=OFF")
        deadline = time.monotonic() + 3
        db.set_progress_handler(lambda: int(time.monotonic() > deadline), 1000)
        version = db.execute("PRAGMA main.user_version").fetchone()[0]
        if expected is not None:
            require(expected[0] == version, "CLI changed the database version")
        schema = db.execute("SELECT type,name,tbl_name,sql FROM main.sqlite_schema ORDER BY type,name").fetchall()
        if expected is not None:
            require(expected[1] == schema, "CLI changed the database schema")
        tables = db.execute("PRAGMA main.table_list").fetchall()
        require(not any(r[0] == "main" and r[2] in ("virtual", "shadow") for r in tables),
                "Cannot attest rows of a virtual table")
        contents = {}
        count = 0
        for kind, table, _, _ in schema:
            if kind != "table":
                continue
            rows = []
            for row in db.execute("SELECT * FROM main." + quoted(table)):
                count += 1
                require(count <= 100000, "Too many public rows for CLI comparison")
                # repr of SQLite's built-in scalar types distinguishes text,
                # bytes, numbers and NULL. Sort row hashes to retain duplicates
                # without depending on scan order or physical page layout.
                rows.append(hashlib.sha256(repr(row).encode("utf-8")).digest())
            contents[table] = sorted(rows)
        if expected is not None:
            require(expected[2] == contents, "CLI changed the database rows")
        return version, schema, contents
    finally:
        db.close()


def check_cli(script, version, snapshot=None, noop=False, control=None):
    import resource
    import signal

    require(re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,63}\.py", script), "Invalid public Python CLI filename")
    require(re.fullmatch(r"(?:0|[1-9][0-9]{0,9})", version) and int(version) <= 2147483647, "Invalid database version")
    entry = Path.cwd() / script
    require(entry.is_file() and not entry.is_symlink(), "Public Python CLI missing from projection")

    # Isolated Python drops the script's directory. Restore that one directory
    # behind the standard library so ordinary project sibling imports still work.
    bootstrap = (
        "import os,runpy,sys; sys.argv=sys.argv[1:]; sys.path.append(os.path.dirname(sys.argv[0])); "
        "runpy.run_path(sys.argv[0], run_name='__main__')"
    )
    limit = 64 * 1024

    def limits():
        soft, hard = resource.getrlimit(resource.RLIMIT_FSIZE)
        cap = min(x for x in (soft, hard, SIZE if snapshot is not None else limit) if x != resource.RLIM_INFINITY)
        resource.setrlimit(resource.RLIMIT_FSIZE, (cap, cap))

    def invoke(code, args, output, fds=(), timeout=5):
        with subprocess.Popen(
            [sys.executable, "-I", "-B", "-c", code, *args],
            stdin=subprocess.DEVNULL, stdout=output, stderr=subprocess.STDOUT,
            start_new_session=True, preexec_fn=limits, pass_fds=fds,
        ) as child:
            try:
                return child.wait(timeout=timeout)
            except subprocess.TimeoutExpired as exc:
                raise ValueError("Public Python CLI timed out") from exc
            finally:
                try:
                    os.killpg(child.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass

    with tempfile.TemporaryDirectory() as tmp:
        dbfile = Path(tmp) / "public.sqlite"
        if snapshot is not None:
            dbfile.write_bytes(snapshot)
        connection = sqlite3.connect(dbfile)
        try:
            if snapshot is None:
                connection.executescript(
                    "CREATE TABLE contract_sample(id INTEGER PRIMARY KEY,value TEXT);"
                    "CREATE INDEX contract_value ON contract_sample(value);"
                    "INSERT INTO contract_sample VALUES(3,'retained'),(11,NULL);"
                )
            if not noop:
                connection.execute(f"PRAGMA user_version={int(version)}")
        finally:
            connection.close()
        state = dbstate(dbfile)
        require(state[0] == int(version), "Captured database does not have the requested version")
        seed = dbfile.read_bytes()
        with tempfile.TemporaryFile() as log:
            status = invoke(bootstrap, [str(entry), str(dbfile)], log)
            if not noop and status == 0:
                detail = failure_trace(invoke, entry, seed, version, control)
                raise ValueError(f"Expected rejection of database version {version}, CLI status was 0" + detail)
            require(log.seek(0, 2) < limit, "Public Python CLI diagnostic exceeded the output limit")
            log.seek(0)
            diagnostic = log.read(limit).decode("utf-8", "replace").strip()
            fault = re.search(r"(?:^|\n)(ModuleNotFoundError|ImportError|SyntaxError|IndentationError|TabError|NameError|UnboundLocalError):", diagnostic)
            missing = re.search(r"(?:^|\n)NameError: name '([A-Za-z_][A-Za-z0-9_]{0,63})' is not defined", diagnostic)
            detail = f" ({fault.group(1)})" if fault else ""
            if missing:
                detail = f" (NameError: undefined {missing.group(1)})"
            if noop and status != 0:
                raise ValueError(f"Expected CLI no-op for database version {version}, CLI status was {status}{detail}" + failure_trace(invoke, entry, seed))
            if not noop:
                require(status > 0, f"Expected rejection of database version {version}, CLI status was {status}")
                require(diagnostic, "Public Python CLI rejected the database without a diagnostic")
                if fault:
                    raise ValueError("Public Python CLI could not load or run its entry point" + detail + failure_trace(invoke, entry, seed))
                require(not re.search(r"\bno such (?:table|column):", diagnostic, re.IGNORECASE),
                        "Public Python CLI failed on an absent schema object before rejecting the version")
        dbstate(dbfile, state)
    if noop:
        print(f"Public Python CLI preserved the target-version {version} database on a second run")
    else:
        print(f"Public Python CLI rejected database version {version} with a diagnostic and preserved its contents")


def cli(script, version, directory):
    require(re.fullmatch(r"(?:0|[1-9][0-9]{0,9})", version) and int(version) <= 2147483647, "Invalid database version")
    for path in slots(directory):
        if not path.stat().st_size:
            continue
        db = sqlite3.connect(path.absolute().as_uri() + "?mode=ro&immutable=1", uri=True)
        try:
            matches = db.execute("PRAGMA main.user_version").fetchone()[0] == int(version)
        finally:
            db.close()
        if matches:
            seed = path.read_bytes()
            check_cli(script, version, seed, noop=True)
            for offset in (1, 2):
                future = int(version) + offset
                if future <= 2147483647:
                    check_cli(script, str(future), seed, control=(version, seed))
            return
    raise ValueError("No captured public database at the target version")


if __name__ == "__main__":
    try:
        require(sys.flags.isolated, "Run the SQLite checker using python3 -I")
        args = sys.argv[1:]
        if len(args) == 4 and args[0] == "capture":
            capture(args[1], plan(args[2]), Path(args[3]))
        elif len(args) == 3 and args[0] == "verify":
            verify(plan(args[1]), Path(args[2]))
        elif len(args) == 3 and args[0] == "unsupported":
            check_cli(args[1], args[2])
        elif len(args) == 4 and args[0] == "cli":
            cli(args[1], args[2], Path(args[3]))
        else:
            raise ValueError("Expected capture MODULE PLAN DIRECTORY, verify PLAN DIRECTORY, cli SCRIPT VERSION DIRECTORY, or unsupported SCRIPT VERSION")
    except (ValueError, OSError, ImportError, sqlite3.Error) as exc:
        sys.exit(f"SQLite contract check failed: {exc}")
