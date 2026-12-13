#!/usr/bin/env python3
# Tests for lead-overlap, on a temp repo with two authors.
#
#   python3 scripts/.local/bin/test_lead_overlap.py
import json
import os
import subprocess
import sys
import tempfile
import unittest

BIN = os.path.dirname(os.path.abspath(__file__))
OVERLAP = os.path.join(BIN, "lead-overlap")


class Case(unittest.TestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.repo = os.path.join(d.name, "repo")
        subprocess.run(["git", "init", "-q", "-b", "main", self.repo], check=True)
        self.commit("Pat Worker", "pat: routes and their test", {
            "src/routes.js": "one\ntwo\nthree\nfour\nfive\n",
            "test/routes.test.js": "a\nb\nc\n",
            "docs/API.md": "intro\nrule\n",
            "CHANGELOG.md": "first\n",
        })
        self.commit("Lee Lead", "lead: own module", {"src/lead.js": "x\ny\n"})

    def commit(self, author, subject, files):
        for path, text in files.items():
            full = os.path.join(self.repo, path)
            os.makedirs(os.path.dirname(full), exist_ok=True)
            with open(full, "w") as f:
                f.write(text)
        mail = author.split()[0].lower() + "@example.test"
        git = ["git", "-C", self.repo, "-c", f"user.name={author}", "-c", f"user.email={mail}"]
        subprocess.run(git + ["add", "-A"], check=True)
        subprocess.run(git + ["commit", "-q", "-m", subject], check=True)

    def run_cli(self, *argv):
        return subprocess.run([OVERLAP, "-C", self.repo, "--ref", "main", "--lead", "lee lead", "--me", "Pat Worker",
                               *argv], capture_output=True, text=True)

    def measured(self):
        p = self.run_cli("--json")
        self.assertEqual(p.returncode, 0, p.stderr)
        return {c["subject"]: c for c in json.loads(p.stdout)}

    def test_rewritten_lines_count_by_kind_and_name_the_commit_they_came_from(self):
        self.commit("Lee Lead", "lead: fix routes", {
            "src/routes.js": "one\nTWO\nTHREE\nfour\nfive\n",
            "test/routes.test.js": "a\nB\nc\n",
            "docs/API.md": "intro\nRULE\n",
            "CHANGELOG.md": "FIRST\n",
        })
        c = self.measured()["lead: fix routes"]
        self.assertEqual((c["src"], c["test"], c["doc"], c["mine"]), (2, 1, 1, 4))
        self.assertEqual(sorted(f["path"] for f in c["files"]), ["docs/API.md", "src/routes.js", "test/routes.test.js"])
        [source] = c["sources"]
        subject = subprocess.run(["git", "-C", self.repo, "show", "-s", "--format=%s", source], capture_output=True,
                                 text=True).stdout.strip()
        self.assertEqual(subject, "pat: routes and their test")

    def test_a_pure_insertion_and_a_rewrite_of_the_leads_own_lines_count_nothing(self):
        self.commit("Lee Lead", "lead: append and tidy", {
            "src/routes.js": "one\ntwo\nthree\nfour\nfive\nsix\n",
            "src/lead.js": "X\ny\n",
        })
        c = self.measured()["lead: append and tidy"]
        self.assertEqual((c["mine"], c["old"]), (0, 1))

    def test_the_digest_ranks_by_source_lines_and_names_files_and_sources(self):
        self.commit("Lee Lead", "lead: docs only", {"docs/API.md": "INTRO\nRULE\n"})
        self.commit("Lee Lead", "lead: one source line", {"src/routes.js": "ONE\ntwo\nthree\nfour\nfive\n"})
        out = self.run_cli().stdout.splitlines()
        self.assertRegex(out[0], r"^lead-overlap: 3 commits by lee lead since 30 days ago; 2 rewrote lines of "
                                 r"Pat Worker \(3 of 3 lines\)$")
        self.assertRegex(out[1], r"^[0-9a-f]{12} \d{4}-\d\d-\d\d src=1 test=0 doc=0 \| lead: one source line$")
        self.assertEqual(out[2], "    src/routes.js: 1 of 1")
        self.assertRegex(out[3], r"^    from [0-9a-f]+ \d{4}-\d\d-\d\d pat: routes and their test \(1\)$")
        self.assertIn("src=0 test=0 doc=2 | lead: docs only", out[4])

    def test_without_me_the_lines_are_those_of_gits_user_name_printed_as_written(self):
        subprocess.run(["git", "-C", self.repo, "config", "user.name", "Pat Worker"], check=True)
        self.commit("Lee Lead", "lead: one source line", {"src/routes.js": "ONE\ntwo\nthree\nfour\nfive\n"})
        p = subprocess.run([OVERLAP, "-C", self.repo, "--ref", "main", "--lead", "lee lead"], capture_output=True,
                           text=True)
        self.assertIn("1 rewrote lines of Pat Worker (1 of 1 lines)", p.stdout.splitlines()[0])

    def test_a_missing_ref_fails_and_says_so(self):
        p = subprocess.run([OVERLAP, "-C", self.repo, "--lead", "lee"], capture_output=True, text=True)
        self.assertEqual(p.returncode, 1)
        self.assertIn("no ref origin/HEAD", p.stderr)


if __name__ == "__main__":
    unittest.main(verbosity=1 if "-q" in sys.argv else 2)
