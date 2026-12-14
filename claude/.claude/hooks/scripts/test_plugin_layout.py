#!/usr/bin/env python3
# Tests for plugins/tasklog: the hooks and claude-review run from the plugin's
# tree with HOME holding no ~/.claude/hooks/scripts, as on a machine that
# installed the plugin and never stowed.
#
#   python3 claude/.claude/hooks/scripts/test_plugin_layout.py
import json
import os
import shutil
import subprocess
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.normpath(os.path.join(HERE, "..", "..", "..", ".."))
PLUGIN = os.path.join(REPO, "plugins", "tasklog")


def marketplace_plugins():
    with open(os.path.join(REPO, ".claude-plugin", "marketplace.json")) as f:
        return [os.path.normpath(os.path.join(REPO, p["source"])) for p in json.load(f)["plugins"]]


def git(repo, *args):
    subprocess.run(["git", "-C", repo, "-c", "user.email=t@t", "-c", "user.name=t", *args],
                   check=True, capture_output=True)


class PluginLayout(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.home = os.path.join(self.tmp.name, "home")
        os.makedirs(self.home)
        self.repo = os.path.join(self.tmp.name, "repo")
        subprocess.run(["git", "init", "-q", "-b", "main", self.repo], check=True)
        git(self.repo, "commit", "-q", "--allow-empty", "-m", "init")
        git(self.repo, "switch", "-q", "-c", "feat/x")

    def tearDown(self):
        self.tmp.cleanup()

    def run_hook(self, scripts, name, payload):
        p = subprocess.run([os.path.join(scripts, name)], input=json.dumps(payload), capture_output=True,
                           text=True, env=dict(os.environ, HOME=self.home))
        self.assertEqual(p.returncode, 0, p.stderr)
        return p.stdout

    def sourcing_hooks_work_from(self, scripts):
        out = self.run_hook(scripts, "git-state-inject.sh",
                            {"tool_input": {"command": "git commit -m x"}, "cwd": self.repo})
        self.assertIn("feat/x", json.loads(out)["hookSpecificOutput"]["additionalContext"])
        self.run_hook(scripts, "ftl-mode.sh", {"hook_event_name": "PreToolUse", "session_id": "s1",
                                               "tool_input": {"skill": "tasklog:ftl", "args": "ship"},
                                               "prompt_id": "p1"})
        with open(os.path.join(self.home, ".claude", "hooks", "state", "ftl-mode-s1")) as f:
            self.assertEqual(f.readline().strip(), "ship")

    def test_a_sourcing_hook_runs_through_a_symlinked_scripts_directory(self):
        scripts = os.path.join(self.tmp.name, "elsewhere", "scripts")
        os.makedirs(os.path.dirname(scripts))
        os.symlink(HERE, scripts)
        self.sourcing_hooks_work_from(scripts)

    def test_a_sourcing_hook_runs_from_the_plugins_scripts_directory(self):
        self.sourcing_hooks_work_from(os.path.join(PLUGIN, "hooks", "scripts"))

    def test_a_sourcing_hook_runs_from_a_copy_of_the_plugin(self):
        copy = os.path.join(self.tmp.name, "cache", "tasklog")
        shutil.copytree(PLUGIN, copy, symlinks=False)
        self.sourcing_hooks_work_from(os.path.join(copy, "hooks", "scripts"))

    def test_every_hook_command_names_an_executable_in_the_plugin(self):
        with open(os.path.join(PLUGIN, "hooks", "hooks.json")) as f:
            hooks = json.load(f)["hooks"]
        commands = [h["command"] for groups in hooks.values() for g in groups for h in g["hooks"]]
        self.assertEqual(len(commands), 12)
        for cmd in commands:
            with self.subTest(cmd=cmd):
                path = cmd.replace('"', "").replace("${CLAUDE_PLUGIN_ROOT}", PLUGIN)
                self.assertTrue(os.access(path, os.X_OK), path)

    def test_every_link_in_every_marketplace_plugin_resolves(self):
        for plugin in marketplace_plugins():
            for root, dirs, files in os.walk(plugin):
                for name in dirs + files:
                    path = os.path.join(root, name)
                    with self.subTest(path=path):
                        self.assertTrue(os.path.exists(path), path)

    def test_every_marketplace_plugin_has_a_manifest_naming_it_and_a_skill(self):
        with open(os.path.join(REPO, ".claude-plugin", "marketplace.json")) as f:
            entries = json.load(f)["plugins"]
        self.assertGreaterEqual(len(entries), 2)
        for entry in entries:
            plugin = os.path.normpath(os.path.join(REPO, entry["source"]))
            with self.subTest(plugin=entry["name"]):
                with open(os.path.join(plugin, ".claude-plugin", "plugin.json")) as f:
                    self.assertEqual(json.load(f)["name"], entry["name"])
                skills = os.path.join(plugin, "skills")
                self.assertTrue(any(os.path.isfile(os.path.join(skills, s, "SKILL.md")) for s in os.listdir(skills)))

    def test_claude_review_finds_review_branch_beside_it_in_the_plugin(self):
        with open(os.path.join(self.repo, "f.txt"), "w") as f:
            f.write("x\n")
        git(self.repo, "add", "f.txt")
        git(self.repo, "commit", "-q", "-m", "f")
        p = subprocess.run([os.path.join(PLUGIN, "bin", "claude-review"), "-C", self.repo, "--status", "--base", "main"],
                           capture_output=True, text=True, env=dict(os.environ, HOME=self.home))
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertIn("branch:   feat/x (base main", p.stdout)

    def test_the_stop_gate_finds_a_passing_review_from_the_plugin(self):
        git(self.repo, "update-ref", "refs/remotes/origin/main", "main")
        git(self.repo, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main")
        with open(os.path.join(self.repo, "f.txt"), "w") as f:
            f.write("x\n")
        git(self.repo, "add", "f.txt")
        git(self.repo, "commit", "-q", "-m", "f")
        scripts = os.path.join(PLUGIN, "hooks", "scripts")
        env = dict(os.environ, HOME=self.home)
        dry = subprocess.run([os.path.join(scripts, "review-branch.sh"), self.repo, "--dry-run"],
                             capture_output=True, text=True, env=env, check=True).stdout
        sentinel = [l.split("=", 1)[1] for l in dry.splitlines() if l.startswith("sentinel=")][0]
        open(sentinel, "w").close()
        state = os.path.join(self.home, ".claude", "hooks", "state")
        os.makedirs(state, exist_ok=True)
        with open(os.path.join(state, "ftl-mode-s1"), "w") as f:
            f.write("ship\np1\n\n")
        out = self.run_hook(scripts, "ftl-stop-gate.sh", {
            "session_id": "s1", "prompt_id": "p1", "cwd": self.repo,
            "last_assistant_message": "https://github.com/acme/shop/pull/12\nYour calls: none"})
        self.assertNotIn("no passing claude-review", out)


if __name__ == "__main__":
    unittest.main()
