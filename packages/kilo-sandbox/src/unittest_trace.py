"""Diagnostic replay of missing-exception assertions in a pinned public unittest."""

from collections import OrderedDict
from contextvars import ContextVar
import importlib
import inspect
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import sys
import tempfile
import unittest


LIMIT = 256
LAST = 16384


def targets(module, name):
    root = Path.cwd().resolve()
    if (len(module) > 256 or not re.fullmatch(r"[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*", module, re.ASCII)
            or len(name) > 512 or not re.fullmatch(r"(?:[\w-][\w.-]*/)*[\w-][\w.-]*\.py", name, re.ASCII)):
        raise ValueError("Invalid replay target")
    public = root.joinpath(*module.split(".")).with_suffix(".py")
    source = root / name
    for target in (public, source):
        if target.resolve() != target or not target.is_file() or target.stat().st_nlink != 1:
            raise ValueError("Missing regular project input")
    if public == source:
        raise ValueError("Select an implementation file")
    return root, public, source


def remember(lines, number):
    lines[number] = None
    lines.move_to_end(number)
    if len(lines) > LIMIT:
        lines.popitem(last=False)


def capture(module, name):
    root, public, source = targets(module, name)
    sys.path.append(str(root))
    tests = importlib.import_module(module)
    if Path(tests.__file__).resolve() != public:
        raise ValueError("Unexpected public module")
    suite = unittest.defaultTestLoader.loadTestsFromModule(tests)
    filename = str(source)
    active = ContextVar("assertion_windows", default=())
    marker = object()
    observed = OrderedDict()
    context = unittest.case._AssertRaisesContext
    enter, leave = context.__enter__, context.__exit__

    def begin(self):
        result = enter(self)
        active.set((*active.get(), (self, OrderedDict())))
        return result

    def finish(self, kind, value, tb):
        stack = active.get()
        if not stack or stack[-1][0] is not self:
            return leave(self, kind, value, tb)
        active.set(stack[:-1])
        try:
            return leave(self, kind, value, tb)
        except Exception as failure:
            if kind is None:
                # Only admit these lines if unittest actually reports this
                # failure. A caught or expected assertion must not supply evidence.
                failure.__dict__[marker] = tuple(stack[-1][1])
            raise

    def line(frame, event, unused):
        if event == "line" and 0 < frame.f_lineno <= LAST:
            for _, lines in active.get()[-16:]:
                remember(lines, frame.f_lineno)
        return line

    def trace(frame, event, unused):
        if (event != "call" or not active.get() or frame.f_code.co_filename != filename
                or not frame.f_code.co_flags & inspect.CO_OPTIMIZED):
            return None
        caller = frame.f_back
        while caller is not None:
            if caller.f_code.co_filename == filename and caller.f_code.co_name == "<module>":
                return None
            caller = caller.f_back
        return line

    class Report(unittest.TestResult):
        def addFailure(self, test, err):
            for number in err[1].__dict__.get(marker, ()):
                remember(observed, number)

        def addSubTest(self, test, subtest, err):
            if err is not None:
                self.addFailure(test, err)

        def addError(self, test, err):
            # An unrelated error has no missing-exception trace. Do not format
            # its traceback, source, arguments or subtest parameters.
            return

    context.__enter__, context.__exit__ = begin, finish
    try:
        sys.settrace(trace)
        suite.run(Report())
    finally:
        sys.settrace(None)
        context.__enter__, context.__exit__ = enter, leave
    return sorted(observed)


def replay(module, name):
    targets(module, name)
    # Only the supervising process owns stdout. Prints, tracebacks, native FD
    # writes and test identifiers from the project never enter that channel.
    with tempfile.TemporaryFile() as receipt:
        fd = receipt.fileno()
        with subprocess.Popen(
            [sys.executable, "-I", "-B", __file__, "--capture", module, name, str(fd)],
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            pass_fds=(fd,), start_new_session=True,
        ) as child:
            try:
                code = child.wait(timeout=4)
            finally:
                try:
                    os.killpg(child.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
        if code or receipt.seek(0, 2) > 2048:
            return []
        receipt.seek(0)
        data = json.loads(receipt.read(2048))
        if type(data) is not list or len(data) > LIMIT or not all(type(n) is int and 0 < n <= LAST for n in data):
            return []
        return sorted(set(data))


if __name__ == "__main__":
    args = sys.argv[1:]
    if not sys.flags.isolated or not sys.dont_write_bytecode:
        sys.exit(2)
    if len(args) == 4 and args[0] == "--capture":
        os.write(int(args[3]), json.dumps(capture(args[1], args[2]), separators=(",", ":")).encode("ascii"))
    elif len(args) == 2:
        try:
            numbers = replay(*args)
        except (ValueError, OSError, subprocess.SubprocessError):
            numbers = []
        print(json.dumps({"file": args[1], "lines": numbers}, separators=(",", ":")))
        sys.exit(0 if numbers else 1)
    else:
        sys.exit(2)
