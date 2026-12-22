#!/usr/bin/env python3
# Tests for ftl-mode-gate.py, run as the hook: JSON in, a decision out, with
# the session's mode recorded by the real ftl-mode.sh in a throwaway HOME.
#
#   python3 claude/.claude/hooks/scripts/test_ftl_mode_gate.py
import json
import os
import re
import subprocess
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
GATE = os.path.join(HERE, "ftl-mode-gate.py")
MODE = os.path.join(HERE, "ftl-mode.sh")
SKILL = os.path.join(HERE, "..", "..", "skills", "ftl")


def last_line(name):
    with open(os.path.join(SKILL, name)) as f:
        return f.read().rstrip("\n").rsplit("\n", 1)[-1]


def read_result(name):
    """A transcript line holding a Read of the mode file, as Claude Code writes it."""
    return json.dumps({"type": "user", "message": {"role": "user", "content": [
        {"type": "tool_result", "content": "1\t# ...\n2\t\n3\t" + last_line(name)}]}})


COMPACT = json.dumps({"type": "system", "subtype": "compact_boundary", "content": "Conversation compacted"})


class Gate(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.home = self.tmp.name
        os.makedirs(os.path.join(self.home, ".claude", "hooks"))
        os.symlink(HERE, os.path.join(self.home, ".claude", "hooks", "scripts"))
        self.transcript = os.path.join(self.home, "t.jsonl")
        self.write_transcript([])

    def tearDown(self):
        self.tmp.cleanup()

    def env(self):
        return dict(os.environ, HOME=self.home)

    def start(self, args, session="s1"):
        payload = {"hook_event_name": "PreToolUse", "session_id": session,
                   "tool_input": {"skill": "ftl", "args": args}, "prompt_id": "p1"}
        p = subprocess.run([MODE], input=json.dumps(payload), capture_output=True, text=True, env=self.env())
        self.assertEqual(p.returncode, 0, p.stderr)

    def write_transcript(self, lines):
        with open(self.transcript, "w") as f:
            f.write("".join(line + "\n" for line in lines))

    def decision(self, cmd, session="s1"):
        payload = {"session_id": session, "transcript_path": self.transcript, "tool_input": {"command": cmd}}
        p = subprocess.run([GATE], input=json.dumps(payload), capture_output=True, text=True, env=self.env())
        self.assertEqual(p.returncode, 0, p.stderr)
        return json.loads(p.stdout)["hookSpecificOutput"] if p.stdout else {"permissionDecision": "defer"}

    def check(self, cmds, want, session="s1"):
        for cmd in cmds:
            with self.subTest(cmd=cmd):
                self.assertEqual(self.decision(cmd, session)["permissionDecision"], want)

    def test_mode_files_carry_the_marker_the_gate_looks_for(self):
        for name in ("check.md", "ship.md", "help.md"):
            self.assertEqual(last_line(name), f"<!-- ftl-mode-file: {name} -->")

    def test_a_session_without_ftl_is_never_judged(self):
        self.check(["git commit -m x", "git push -u origin b", "claude-review -C /w --yes"], "defer")

    def test_orient_commit_waits_for_check_md(self):
        self.start('"fix the thing"')
        self.check(["git commit -m x", "git -C /w commit -m x", "git add a && git commit -m x",
                    "GIT_EDITOR=true git -c core.editor=true commit"], "deny")
        self.assertIn("skills/ftl/check.md", self.decision("git commit -m x")["permissionDecisionReason"])
        self.check(["git status", "git -C /w log --oneline", "claude-review -C /w --yes", "git push"], "defer")
        self.write_transcript([read_result("check.md")])
        self.check(["git commit -m x"], "defer")

    def test_ship_review_push_and_pr_wait_for_both_files(self):
        self.start("ship")
        self.write_transcript([read_result("check.md")])
        self.check(["git commit -m x"], "defer")
        self.check(["claude-review -C /w --yes --engine claude", "git -C /w push -u origin b",
                    "cd /w && gh pr create --title t --body-file f"], "deny")
        self.assertIn("skills/ftl/ship.md", self.decision("git push")["permissionDecisionReason"])
        self.write_transcript([read_result("ship.md")])
        self.check(["git commit -m x", "git push"], "deny")
        self.write_transcript([read_result("check.md"), read_result("ship.md")])
        self.check(["claude-review -C /w --yes", "git push -u origin b", "gh pr create --title t"], "defer")

    def test_every_ship_spelling_is_a_ship_mode(self):
        for i, args in enumerate(["ship", '"task" --ship', "--row plan-a T3 --ship", "--row plan-a T3 ship", "ship --walk",
                                  '"task" --ship --walk', "--row plan-a T3 --ship --walk", "--row plan-a T3 ship --walk"]):
            with self.subTest(args=args):
                session = f"s{i}"
                self.start(args, session)
                self.write_transcript([read_result("check.md")])
                self.check(["git push"], "deny", session)

    def test_a_compaction_drops_what_was_read_before_it(self):
        self.start("ship")
        self.write_transcript([read_result("check.md"), read_result("ship.md"), COMPACT])
        self.check(["git commit -m x", "claude-review -C /w"], "deny")
        self.write_transcript([read_result("check.md"), COMPACT, read_result("check.md"), read_result("ship.md")])
        self.check(["claude-review -C /w"], "defer")

    def test_text_that_only_names_a_command_is_not_judged(self):
        self.start("ship")
        self.check(["echo 'git commit -m x'", "claude-review-stats --json", "grep -n 'git push' f",
                    "cat > f <<'EOF'\ngit push\nEOF"], "defer")

    def load_each(self, session):
        """The output of each load.py command SKILL.md inlines."""
        with open(os.path.join(SKILL, "SKILL.md")) as f:
            names = re.findall(r'^!`"\$\{CLAUDE_SKILL_DIR\}/load\.py" \$\{CLAUDE_SESSION_ID\} (\S+)`$', f.read(), re.M)
        outs = []
        for name in names:
            p = subprocess.run([os.path.join(SKILL, "load.py"), session, name], capture_output=True, text=True, env=self.env())
            self.assertEqual(p.returncode, 0, p.stderr)
            outs.append(p.stdout)
        return outs

    def load(self, session):
        return "".join(self.load_each(session))

    def test_each_inlined_command_fits_the_harness_output_limit(self):
        for i, args in enumerate(["ship", "", "--help"]):
            self.start(args, f"z{i}")
            for out in self.load_each(f"z{i}"):
                # Past 30,000 characters Claude Code inlines a 2 KB preview instead.
                self.assertLess(len(out), 28000, out[:40])

    def test_a_preview_of_a_mode_file_does_not_satisfy_the_gate(self):
        self.start("ship")
        previews = "".join("<persisted-output>\nOutput too large (32.3KB).\n" + out[:2000] + "\n...\n</persisted-output>\n"
                           for out in self.load_each("s1") if out)
        self.write_transcript([json.dumps({"type": "user", "message": {"role": "user", "content": previews}})])
        self.check(["git commit -m x", "claude-review -C /w", "git push"], "deny")

    def test_loader_prints_the_files_the_recorded_mode_runs(self):
        for i, (args, want) in enumerate([("ship", ["check.md", "ship.md"]), ('"task" --ship', ["check.md", "ship.md"]),
                                          ("", ["check.md"]), ('"task"', []), ("--row plan-a T3", []),
                                          ("ship --walk", ["check.md", "ship.md"]), ('"task" --ship --walk', ["check.md", "ship.md"])]):
            with self.subTest(args=args):
                session = f"l{i}"
                self.start(args, session)
                out = self.load(session)
                self.assertEqual([n for n in ("check.md", "ship.md", "help.md") if last_line(n) in out], want)

    def test_help_inlines_help_md_alone_and_leaves_the_session_mode(self):
        self.start("ship")
        for args in ("--help", "help", "-h"):
            with self.subTest(args=args):
                self.start(args)
                out = self.load("s1")
                self.assertIn(last_line("help.md"), out)
                self.assertNotIn(last_line("check.md"), out)
                self.assertNotIn(last_line("ship.md"), out)
        self.write_transcript([read_result("check.md")])
        self.check(["git push"], "deny")

    def test_loader_prints_nothing_without_a_mode_or_for_a_path_like_session(self):
        self.start("ship", "real")
        self.assertEqual(self.load("unknown"), "")
        self.assertEqual(self.load("../state/ftl-mode-real"), "")
        self.assertEqual(self.load("$(touch x)"), "")

    def test_the_skill_expansion_with_inlined_files_satisfies_the_gate(self):
        self.start("ship")
        expansion = json.dumps({"type": "user", "isMeta": True, "message": {"role": "user", "content": [
            {"type": "text", "text": "Base directory for this skill: ...\n\n# Mode files\n\n" + self.load("s1")}]}})
        self.write_transcript([expansion])
        self.check(["git commit -m x", "claude-review -C /w", "git push"], "defer")

    def test_from_the_plugin_layout_the_denial_names_the_plugins_skill_dir(self):
        plugin = os.path.join(self.home, "plugin")
        scripts = os.path.join(plugin, "hooks", "scripts")
        os.makedirs(scripts)
        os.makedirs(os.path.join(plugin, "skills"))
        for name in ("ftl-mode-gate.py", "suite-gate.py"):
            os.symlink(os.path.join(HERE, name), os.path.join(scripts, name))
        os.symlink(SKILL, os.path.join(plugin, "skills", "ftl"))
        self.start("ship")
        payload = {"session_id": "s1", "transcript_path": self.transcript, "tool_input": {"command": "git push"}}
        p = subprocess.run([os.path.join(scripts, "ftl-mode-gate.py")], input=json.dumps(payload),
                           capture_output=True, text=True, env=self.env())
        reason = json.loads(p.stdout)["hookSpecificOutput"]["permissionDecisionReason"]
        self.assertIn(os.path.join(plugin, "skills", "ftl", "check.md"), reason)

    def test_kill_switch_and_missing_transcript_let_it_run(self):
        self.start("ship")
        os.remove(self.transcript)
        self.check(["git push"], "defer")
        self.write_transcript([])
        open(os.path.join(self.home, ".claude", "hooks", ".no-ftl-mode-gate"), "w").close()
        self.check(["git push"], "defer")


if __name__ == "__main__":
    unittest.main()
