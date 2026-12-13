#!/usr/bin/env python3
import json
import os
import shutil
import subprocess
import tempfile
import unittest

HOOK = os.path.join(os.path.dirname(os.path.abspath(__file__)), "tmux-claude-state.py")


class TmuxClaudeStateTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.tmp)
        self.socket = os.path.join(self.tmp, "sock")
        self.sets = os.path.join(self.tmp, "sets")
        self.tmux("-f", "/dev/null", "new", "-d", "-x", "80", "-y", "24")
        self.addCleanup(self.tmux, "kill-server")
        # Each set-option the hook runs appends a line, so the file counts writes.
        self.tmux("set-hook", "-g", "after-set-option", f"run-shell 'echo x >> {self.sets}'")
        self.pane = self.tmux("display", "-p", "#{pane_id}")

    def tmux(self, *args):
        return subprocess.run(["tmux", "-S", self.socket, *args], capture_output=True,
                              text=True, check=True).stdout.strip()

    def fire(self, event):
        env = dict(os.environ, TMUX=f"{self.socket},1,0", TMUX_PANE=self.pane,
                   CLAUDE_CODE_SESSION_ATTENDED="1")
        subprocess.run(["python3", HOOK], input=json.dumps(event), text=True, env=env,
                       check=True)

    def state(self):
        return self.tmux("show", "-pqv", "-t", self.pane, "@claude_state")

    def writes(self):
        if not os.path.exists(self.sets):
            return 0
        with open(self.sets) as f:
            return len(f.readlines())

    def test_repeated_state_writes_once(self):
        for _ in range(3):
            self.fire({"hook_event_name": "PostToolUse"})
        self.assertEqual(self.state(), "working")
        self.assertEqual(self.writes(), 1)

    def test_changed_state_writes_each_time(self):
        self.fire({"hook_event_name": "UserPromptSubmit"})
        self.fire({"hook_event_name": "Notification", "notification_type": "permission_prompt"})
        self.assertEqual(self.state(), "waiting")
        self.fire({"hook_event_name": "Stop"})
        self.assertEqual(self.state(), "idle")
        self.assertEqual(self.writes(), 3)

    def test_session_end_unsets_state(self):
        self.fire({"hook_event_name": "SessionStart"})
        self.fire({"hook_event_name": "SessionEnd"})
        self.assertEqual(self.state(), "")
        self.assertEqual(self.writes(), 2)


if __name__ == "__main__":
    unittest.main()
