#!/usr/bin/env python3
# Prints the /ftl mode files this invocation's mode runs, for SKILL.md to
# inline as it expands. The mode comes from the ftl-last file ftl-mode.sh
# writes just before the expansion, never from the
# skill's arguments: those are pasted into the shell line as raw text, so a
# quote or `$(...)` in a task would run as a command.
#
#   load.py <session-id>
import os
import re
import sys

FILES = {"help": ["help.md"], "check": ["check.md"], "ship": ["check.md", "ship.md"], "task-ship": ["check.md", "ship.md"]}


def main():
    session = sys.argv[1] if len(sys.argv) > 1 else ""
    if not re.fullmatch(r"[A-Za-z0-9_-]+", session):
        return
    state = os.path.join(os.path.expanduser("~/.claude/hooks/state"), "ftl-last-" + session)
    try:
        with open(state) as f:
            mode = f.readline().strip()
    except OSError:
        return
    here = os.path.dirname(os.path.abspath(__file__))
    for name in FILES.get(mode, []):
        with open(os.path.join(here, name)) as f:
            sys.stdout.write(f.read().rstrip("\n") + "\n\n")


if __name__ == "__main__":
    main()
