#!/usr/bin/env python3
"""Mirror this Claude Code session's state onto its tmux pane as @claude_state.

claude.conf counts panes by state for the status line: working, waiting (a
permission or elicitation prompt) and done (finished, not yet looked at).
"""
import json
import os
import subprocess
import sys

WAITING_NOTIFICATIONS = {"permission_prompt", "elicitation_dialog"}


def state_for(event):
    name = event.get("hook_event_name")
    if name in ("UserPromptSubmit", "PostToolUse", "PostToolUseFailure"):
        return "working"
    if name == "Notification":
        return "waiting" if event.get("notification_type") in WAITING_NOTIFICATIONS else None
    if name == "Stop":
        return "done"
    if name == "SessionStart":
        return "idle"
    if name == "SessionEnd":
        return ""
    return None


def tmux_command(pane, state):
    if state == "":
        set_state = ["set", "-pu", "-t", pane, "@claude_state"]
    elif state == "done":
        # A pane already in front of an attached client has been seen.
        set_state = [
            "if", "-F", "-t", pane,
            "#{&&:#{pane_active},#{&&:#{window_active},#{session_attached}}}",
            f"set -p -t {pane} @claude_state idle",
            f"set -p -t {pane} @claude_state done",
        ]
    else:
        set_state = ["set", "-p", "-t", pane, "@claude_state", state]
    return ["tmux", *set_state, ";", "refresh-client", "-S"]


def main():
    pane = os.environ.get("TMUX_PANE")
    # A headless `claude -p` started from a session's Bash shares its pane.
    if not pane or os.environ.get("CLAUDE_CODE_SESSION_ATTENDED") != "1":
        return
    try:
        event = json.load(sys.stdin)
    except ValueError:
        return
    state = state_for(event)
    if state is None:
        return
    subprocess.run(tmux_command(pane, state), stdout=subprocess.DEVNULL,
                   stderr=subprocess.DEVNULL, timeout=3, check=False)


if __name__ == "__main__":
    main()
