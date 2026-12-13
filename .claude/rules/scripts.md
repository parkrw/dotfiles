---
paths: ["scripts/**"]
---

# Scripts (`scripts/.local/bin/`)

`~/.local/bin` is a folded Stow symlink to this directory. Each script's header comment documents it.

- `cht.sh` — vendored cheat.sh client; upstream, never hand-edit.
- `pr-wait` — waits until a PR can squash-merge or first goes red; `/ftl ship` runs it.
- `suite` — runs a full test suite in one of N machine-wide slots. Tests: `python3 scripts/.local/bin/test_suite.py`, `python3 claude/.claude/hooks/scripts/test_suite_gate.py`.
- `tasklog` — a sqlite log of plans, rows, events, decisions and flakes per work context, and `/fan`'s task table. `worklog` and `vanlog` are tracked symlinks to it. Tests: `python3 scripts/.local/bin/test_tasklog.py`.
- `reqd` — a gitignored symlink putting `~/Developments/progrums/reqd/reqd` on PATH.

Installers writing to `~/.local/bin` land here, ignored and never committed: Claude Code's `claude` symlink and Postman CLI's `lib/`.
