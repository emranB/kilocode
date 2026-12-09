import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


HELPER = Path(__file__).resolve().parents[1] / "src" / "unittest_trace.py"
SOURCE = """\
import os
private = 'private-local-sentinel'
def decide(mode):
    if mode == 'throw':
        raise ValueError(private)
    if mode == 'early':
        return
    return 'late'
def unrelated():
    return private
"""


@unittest.skipUnless(os.name == "posix", "requires the Unix workspace worker")
class PublicTrace(unittest.TestCase):
    def run_case(self, body, source=SOURCE, target="subject.py", expected_status=0, assertion=None):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "subject.py").write_text(source)
            (root / "public.py").write_text(
                "import os,unittest\nclass Public(unittest.TestCase):\n    def test_result(self):\n" +
                "".join("        " + line + "\n" for line in body.splitlines()))
            result = subprocess.run([sys.executable, "-I", "-B", str(HELPER), "public", target,
                                     *([str(assertion)] if assertion else [])], cwd=root,
                                    capture_output=True, text=True, timeout=7)
            self.assertEqual(result.returncode, expected_status, result.stderr)
            self.assertEqual(result.stderr, "")
            self.assertEqual(len(result.stdout.splitlines()), 1)
            self.assertEqual(sorted(p.name for p in root.iterdir()), ["public.py", "subject.py"])
            payload = json.loads(result.stdout)
            self.assertEqual(set(payload), {"file", "lines"})
            self.assertEqual(payload["file"], target)
            return payload["lines"]

    def test_wrong_value_reports_only_the_distinct_executed_return(self):
        subject = "def classify(value):\n    if value < 0:\n        return 1\n    return 2\n"
        for value, observed in [(-1, 3), (0, 4)]:
            body = "from subject import classify\nself.assertEqual(classify(" + str(value) + "), 7)"
            self.assertEqual(self.run_case(body, subject, assertion=5), [observed])

    def test_nested_helper_returns_are_distinct_from_the_compared_function(self):
        source = ("def classify(value):\n    def helper():\n        return 42\n"
                  "    if value:\n        return helper()\n    return 7\n")
        self.assertEqual(self.run_case("from subject import classify\nself.assertEqual(classify(1), 0)",
                                       source, assertion=5), [5])

    def test_value_trace_omits_ambiguous_unreached_and_caught_assertions(self):
        source = "def choose(value):\n    if value:\n        return 3\n    return 8\n"
        cases = [
            ("self.assertEqual(choose(0), choose(1))", 5),
            ("actual = choose(0)\nself.assertEqual(actual, 0)", 6),
            ("self.skipTest('skip')\nself.assertEqual(choose(0), 0)", 6),
            ("with self.assertRaises(AssertionError):\n    self.assertEqual(choose(0), 0)", 6),
            ("for key in (0, 1):\n    with self.subTest(key=key):\n        self.assertEqual(choose(key), 0)", 7),
        ]
        for body, line in cases:
            with self.subTest(body=body):
                self.assertEqual(self.run_case("from subject import choose\n" + body, source,
                                               expected_status=1, assertion=line), [])

    def test_missing_assertion_reports_its_branch_and_early_return_only(self):
        lines = self.run_case("""\
import subject
os.write(1, b'private-direct-output\\n')
os.write(2, b'private-test-error\\n')
subject.unrelated()
self.assertRaises(ValueError, subject.decide, 'throw')
with self.subTest(secret='private-subtest'):
    with self.assertRaises(ValueError):
        subject.decide('early')
subject.unrelated()""")
        self.assertEqual(lines, [4, 6, 7])

    def test_callable_assert_raises_regex_has_the_same_scope(self):
        lines = self.run_case("import subject\nself.assertRaisesRegex(ValueError, 'private-pattern', subject.decide, 'late')")
        self.assertEqual(lines, [4, 6, 8])

    def test_swallowed_assertion_and_unrelated_failures_give_no_locations(self):
        self.assertEqual(self.run_case("""\
import subject
with self.assertRaises(AssertionError):
    self.assertRaises(ValueError, subject.decide, 'early')
self.assertEqual(subject.unrelated(), 'other')""", expected_status=1), [])
        self.assertEqual(self.run_case("""\
import subject
with self.assertRaises(TypeError):
    subject.decide('throw')""", expected_status=1), [])

    def test_success_and_lazy_module_initialization_are_inconclusive(self):
        self.assertEqual(self.run_case("import subject\nself.assertRaises(ValueError, subject.decide, 'throw')", expected_status=1), [])
        self.assertEqual(self.run_case("with self.assertRaises(ValueError):\n    import subject",
                                       SOURCE + "\nunrelated()\n", expected_status=1), [])

    def test_retains_only_bounded_unique_line_events(self):
        source = "def work():\n" + "    pass\n" * 400 + "    return\n"
        lines = self.run_case("import subject\nself.assertRaises(ValueError, subject.work)", source)
        self.assertEqual(len(lines), 256)
        self.assertEqual(lines, sorted(set(lines)))
        self.assertEqual(lines[-1], 402)

    def test_refuses_an_outside_or_public_test_target(self):
        for target in ("../subject.py", "public.py"):
            self.assertEqual(self.run_case("self.fail('not executed')", target=target, expected_status=1), [])


if __name__ == "__main__":
    unittest.main()
