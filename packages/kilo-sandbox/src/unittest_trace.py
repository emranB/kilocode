"""Observe bounded source locations for an uncaught assertion in a pinned public unittest."""

import ast
import dis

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


def called_name(expr):
    if isinstance(expr, ast.Call):
        if isinstance(expr.func, ast.Name):
            return expr.func.id
        if isinstance(expr.func, ast.Attribute):
            return expr.func.attr


def direct_operand(statement):
    expr = statement.value
    if (not isinstance(expr, ast.Call) or called_name(expr) != "assertEqual" or
        len(expr.args) != 2 or expr.keywords or expr.lineno != expr.end_lineno or
        sum(isinstance(n, ast.Call) for n in ast.walk(expr)) != 2):
        return None
    for actual, expected in (expr.args, expr.args[::-1]):
        if isinstance(actual, ast.Call) and isinstance(expected, (ast.Constant, ast.Name, ast.Dict, ast.List, ast.Tuple)):
            return called_name(actual)


def function_return_lines(function):
    pending = list(function.body)
    lines = set()
    while pending:
        node = pending.pop()
        if isinstance(node, ast.Return):
            lines.add(node.lineno)
        elif not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda, ast.ClassDef)):
            pending.extend(ast.iter_child_nodes(node))
    return lines


def capture_return(public_path, source_path, suite, point):
    public, source = str(public_path), str(source_path)
    public_tree = ast.parse(public_path.read_bytes())
    source_tree = ast.parse(source_path.read_bytes())
    expected = [direct_operand(n) for n in ast.walk(public_tree)
                if isinstance(n, ast.Expr) and n.lineno == point]
    if len(expected) != 1 or not expected[0]:
        return []
    target = expected[0]
    forwarders = {}
    for n in ast.walk(public_tree):
        if isinstance(n, ast.FunctionDef) and not n.decorator_list and len(n.body) == 1 and isinstance(n.body[0], ast.Return):
            ret = n.body[0].value
            if called_name(ret) and sum(isinstance(v, ast.Call) for v in ast.walk(ret)) == 1:
                forwarders[n.lineno] = (n.name, called_name(ret))

    sites = {}
    for n in ast.walk(source_tree):
        if isinstance(n, ast.FunctionDef) and not n.decorator_list:
            returns = function_return_lines(n)
            if len(returns) > 1:
                sites[n.lineno] = returns

    active = {}
    marker = object()
    observations = set()

    # Argument evaluation finishes before assertEqual is entered. Attach the observed
    # return to that assertion's exception, then publish it only if unittest reports it.
    def test_frame(frame, event, arg):
        key = id(frame)
        if event == "line":
            active.pop(key, None)
            if frame.f_lineno == point:
                active[key] = []
        elif event == "exception" and type(arg[1]) is AssertionError:
            matches = active.pop(key, ())
            if len(matches) == 1 and matches[0] is not None:
                arg[1].__dict__[marker] = matches[0]
        elif event == "return":
            active.pop(key, None)
        return test_frame

    def trace(frame, event, unused):
        if event != "call":
            return
        if frame.f_code.co_filename == public and frame.f_code.co_name.startswith("test"):
            return test_frame
        if (frame.f_code.co_filename != source or not frame.f_code.co_flags & inspect.CO_OPTIMIZED
                or frame.f_code.co_flags & (inspect.CO_GENERATOR | inspect.CO_COROUTINE | inspect.CO_ASYNC_GENERATOR)):
            return
        caller = frame.f_back
        if caller is None or caller.f_code.co_filename != public:
            return
        selected = target
        if id(caller) not in active:
            forwarded = forwarders.get(caller.f_code.co_firstlineno)
            if not forwarded or forwarded[0] != target or caller.f_back is None:
                return
            selected = forwarded[1]
            caller = caller.f_back
        slot = active.get(id(caller))
        if slot is None or len(slot) >= 2:
            return
        slot.append(None)
        if frame.f_code.co_name != selected or frame.f_code.co_firstlineno not in sites:
            return
        index = len(slot) - 1

        def returned(f, ev, unused):
            if (ev == "return" and f.f_lineno in sites[f.f_code.co_firstlineno] and
                f.f_lasti >= 0 and dis.opname[f.f_code.co_code[f.f_lasti]] in ("RETURN_VALUE", "RETURN_CONST")):
                slot[index] = f.f_lineno
            return returned
        return returned

    class Report(unittest.TestResult):
        def addFailure(self, test, err):
            tb = err[2]
            while tb and not (tb.tb_frame.f_code.co_filename == public and tb.tb_lineno == point):
                tb = tb.tb_next
            if tb is None:
                return
            rest = []
            tb = tb.tb_next
            while tb:
                rest.append(tb.tb_frame.f_code)
                tb = tb.tb_next
            if rest and rest[0] is unittest.TestCase.assertEqual.__code__ and all(c.co_filename == unittest.case.__file__ for c in rest):
                if len(observations) < 2:
                    observations.add(err[1].__dict__.get(marker))

        def addSubTest(self, test, subtest, err):
            if err:
                self.addFailure(test, err)

        def addError(self, test, err):
            pass

    sys.settrace(trace)
    try:
        suite.run(Report())
    finally:
        sys.settrace(None)
    if len(observations) == 1 and None not in observations:
        return [observations.pop()]
    return []


def capture(module, name, point=0):
    root, public, source = targets(module, name)
    sys.path.append(str(root))
    tests = importlib.import_module(module)
    if Path(tests.__file__).resolve() != public:
        raise ValueError("Unexpected public module")
    suite = unittest.defaultTestLoader.loadTestsFromModule(tests)
    if point:
        return capture_return(public, source, suite, point)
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


def replay(module, name, point=0):
    targets(module, name)
    # Only the supervising process owns stdout. Prints, tracebacks, native FD
    # writes and test identifiers from the project never enter that channel.
    with tempfile.TemporaryFile() as receipt:
        fd = receipt.fileno()
        with subprocess.Popen(
            [sys.executable, "-I", "-B", __file__, "--capture", module, name, str(fd), str(point)],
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
    if len(args) == 5 and args[0] == "--capture" and args[4].isdigit() and 0 <= int(args[4]) <= LAST:
        os.write(int(args[3]), json.dumps(capture(args[1], args[2], int(args[4])), separators=(",", ":")).encode("ascii"))
    elif len(args) == 2 or (len(args) == 3 and args[2].isdigit() and 0 < int(args[2]) <= LAST):
        try:
            numbers = replay(args[0], args[1], int(args[2]) if len(args) == 3 else 0)
        except (ValueError, OSError, subprocess.SubprocessError):
            numbers = []
        print(json.dumps({"file": args[1], "lines": numbers}, separators=(",", ":")))
        sys.exit(0 if numbers else 1)
    else:
        sys.exit(2)
