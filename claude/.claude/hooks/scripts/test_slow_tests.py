#!/usr/bin/env python3
# Tests for slow-tests.py, run as the hook: JSON in, advice out. Builds a
# throwaway repo whose branch changes one vitest and one node test file.
#
#   python3 claude/.claude/hooks/scripts/test_slow_tests.py
import json
import os
import subprocess
import tempfile
import unittest

HOOK = os.path.join(os.path.dirname(os.path.abspath(__file__)), "slow-tests.py")
VITEST = """ ✓ test/page.test.jsx (3 tests) 3400ms
     ✓ the page opens  3210ms
     ✓ the page closes 150ms
 ✓ test/old.test.jsx (1 test) 5100ms
     ✓ the old page opens  5001ms

 Test Files  2 passed (2)
"""
NODE = """✔ a refused body closes at once (3006.61ms)
✔ a good body is read (12.5ms)
✔ an old route answers (4000.1ms)
ℹ tests 3
"""


class SlowTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = os.path.join(tmp.name, "home")
        self.repo = os.path.join(os.path.realpath(tmp.name), "repo")
        os.makedirs(os.path.join(self.home, ".claude/hooks"))
        self.git("init", "-q", "-b", "main", self.repo, cwd=tmp.name)
        self.put("apps/web/test/old.test.jsx", "test('the old page opens')")
        self.put("apps/api/test/old.test.js", "test('an old route answers')")
        self.commit()
        self.git("update-ref", "refs/remotes/origin/HEAD", "HEAD")
        self.put("apps/web/test/page.test.jsx", "test('the page opens')")
        self.commit()
        self.put("apps/api/test/body.test.js", "test('a refused body closes at once')")

    def git(self, *argv, cwd=None):
        subprocess.run(["git", "-c", "user.email=t@t", "-c", "user.name=t", *argv], check=True, capture_output=True,
                       cwd=cwd or self.repo)

    def put(self, name, text):
        path = os.path.join(self.repo, name)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as f:
            f.write(text)
        return path

    def commit(self):
        self.git("add", "apps")
        self.git("commit", "-q", "-m", "x")

    def slow(self, stdout):
        p = subprocess.run([HOOK], input=json.dumps({"tool_response": {"stdout": stdout}, "cwd": self.repo}),
                           capture_output=True, text=True, env=dict(os.environ, HOME=self.home))
        self.assertEqual((p.returncode, p.stderr), (0, ""))
        text = json.loads(p.stdout)["hookSpecificOutput"]["additionalContext"] if p.stdout else ""
        return [line for line in text.split("\n") if line.startswith("SLOW ")]

    def test_a_vitest_run_names_the_slow_test_in_a_changed_file_alone(self):
        self.assertEqual(self.slow(VITEST), ["SLOW 3.2s apps/web/test/page.test.jsx: the page opens"])

    def test_a_node_run_names_the_slow_test_in_an_uncommitted_file_alone(self):
        self.assertEqual(self.slow(NODE), ["SLOW 3.0s apps/api/test/body.test.js: a refused body closes at once"])

    def test_a_cut_suite_run_is_read_from_its_log(self):
        log = self.put("run.log", "\x1b[32m" + NODE)
        self.assertEqual(self.slow(f"suite: log {log}\nsuite: exit 0, 0 new, 0 known, waited 0s\n"),
                         ["SLOW 3.0s apps/api/test/body.test.js: a refused body closes at once"])

    def test_output_that_is_no_finished_run_says_nothing(self):
        for text in (NODE.replace("ℹ tests 3\n", ""), "suite: log /nowhere/run.log", "ok", ""):
            with self.subTest(text=text):
                self.assertEqual(self.slow(text), [])

    def test_the_kill_switch_silences_it(self):
        with open(os.path.join(self.home, ".claude/hooks/.no-slow-tests"), "w"):
            pass
        self.assertEqual(self.slow(VITEST), [])


if __name__ == "__main__":
    unittest.main()
