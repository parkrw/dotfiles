#!/usr/bin/env python3
# Tests for risk-paths. RISK_PATHS_DIR keeps the per-repo list in a temp dir.
#
#   python3 scripts/.local/bin/test_risk_paths.py
import os
import subprocess
import sys
import tempfile
import unittest

BIN = os.path.dirname(os.path.abspath(__file__))
RISK = os.path.join(BIN, "risk-paths")


class Case(unittest.TestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.repo = os.path.realpath(os.path.join(d.name, "shop"))
        self.lists = os.path.join(d.name, "lists")
        os.makedirs(self.lists)
        self.env = dict(os.environ, RISK_PATHS_DIR=self.lists)
        self.git("init", "-q", "-b", "main", self.repo, cwd=d.name)
        self.git("commit", "-q", "--allow-empty", "-m", "init")
        self.git("switch", "-q", "-c", "feat/x")

    def git(self, *argv, cwd=None):
        subprocess.run(["git", "-c", "user.email=t@t", "-c", "user.name=t", *argv], cwd=cwd or self.repo,
                       check=True, capture_output=True)

    def touch(self, *paths, commit=True):
        for path in paths:
            full = os.path.join(self.repo, path)
            os.makedirs(os.path.dirname(full), exist_ok=True)
            with open(full, "a") as f:
                f.write("x\n")
        if commit:
            self.git("add", *paths)
            self.git("commit", "-q", "-m", "change")

    def rules(self, text):
        with open(os.path.join(self.lists, "shop"), "w") as f:
            f.write(text)

    def run_cli(self, *argv, stdin=None):
        p = subprocess.run([RISK, "-C", self.repo, "--base", "main", *argv], input=stdin, capture_output=True,
                           text=True, env=self.env)
        self.assertEqual(p.returncode, 0, p.stderr)
        return p.stdout

    def test_a_billing_path_and_a_password_route_are_named_with_their_classes_and_the_branch(self):
        self.touch("src/integrations/billing/money-ops.js", "src/routes/changePassword.js", "src/views/Chart.jsx")
        self.assertEqual(self.run_cli(), "slow read: src/integrations/billing/money-ops.js, "
                         "src/routes/changePassword.js - money, credentials - /walk feat/x\n")

    def test_a_diff_of_ordinary_paths_prints_nothing(self):
        self.touch("src/views/Chart.jsx", "src/keyboard/hotkeys.js", "src/payload.js")
        self.assertEqual(self.run_cli(), "")

    def test_tests_docs_and_lockfiles_never_count(self):
        self.touch("test/billing.test.js", "docs/BILLING.md", "src/billing/__tests__/invoice.js",
                   "package-lock.json", "src/auth/test_login.py")
        self.assertEqual(self.run_cli(), "")

    def test_an_uncommitted_and_an_untracked_file_count(self):
        self.touch("src/invoices.js", commit=False)
        self.assertIn("src/invoices.js - money", self.run_cli())

    def test_the_repo_list_adds_a_class_and_leaves_a_path_out(self):
        self.rules("# ours\ncustomer data: src/routes/account*.js\n-: src/billing/legacy/*\n")
        self.touch("src/routes/account-export.js", "src/billing/legacy/old.js")
        self.assertEqual(self.run_cli(), "slow read: src/routes/account-export.js - customer data - /walk feat/x\n")

    def test_a_linked_worktree_reads_its_main_checkouts_list(self):
        self.rules("customer data: src/export.js\n")
        wt = os.path.join(os.path.dirname(self.repo), "shop-wt")
        self.git("worktree", "add", "-q", "-b", "wt", wt)
        os.makedirs(os.path.join(wt, "src"))
        with open(os.path.join(wt, "src", "export.js"), "w"):
            pass
        p = subprocess.run([RISK, "-C", wt, "--base", "main"], capture_output=True, text=True, env=self.env)
        self.assertEqual(p.stdout, "slow read: src/export.js - customer data - /walk wt\n")

    def test_more_than_six_paths_are_counted_past_the_sixth(self):
        self.touch(*[f"src/billing/f{i}.js" for i in range(8)])
        self.assertIn("src/billing/f5.js, +2 more - money", self.run_cli())

    def test_stdin_replaces_the_diff(self):
        self.touch("src/billing/a.js")
        self.assertEqual(self.run_cli("--stdin", stdin="src/session/tokens.js\nREADME.md\n"),
                         "slow read: src/session/tokens.js - credentials - /walk feat/x\n")


if __name__ == "__main__":
    unittest.main(verbosity=1 if "-q" in sys.argv else 2)
