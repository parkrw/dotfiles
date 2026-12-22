#!/usr/bin/env python3
# Prints one /ftl mode file when this invocation's mode runs it, for SKILL.md to
# inline as it expands. One file per call: Claude Code swaps an inlined
# command's output past 30,000 characters for a 2 KB preview. The mode comes
# from the ftl-last file ftl-mode.sh writes just before the expansion, never
# from the skill's arguments: those are pasted into the shell line as raw text,
# so a quote or `$(...)` in a task would run as a command.
#
#   load.py <session-id> <file>
import os
import re
import sys

FILES = {"help": ["help.md"], "check": ["check.md"], "ship": ["check.md", "ship.md"], "task-ship": ["check.md", "ship.md"]}


def main():
    if len(sys.argv) != 3:
        return
    session, name = sys.argv[1:]
    if not re.fullmatch(r"[A-Za-z0-9_-]+", session):
        return
    state = os.path.join(os.path.expanduser("~/.claude/hooks/state"), "ftl-last-" + session)
    try:
        with open(state) as f:
            mode = f.readline().strip()
    except OSError:
        return
    if name in FILES.get(mode, []):
        with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), name)) as f:
            sys.stdout.write(f.read())


if __name__ == "__main__":
    main()
