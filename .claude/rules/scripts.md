---
paths: ["scripts/**"]
---

# Scripts (`scripts/.local/bin/`)

`~/.local/bin` is a folded Stow symlink to this directory. Each script's header comment documents it.

- `cht.sh` — vendored cheat.sh client; upstream, never hand-edit.
- `tmux-cht.sh`, `tmux-seshs.sh`, `tmux-scrollback.sh` — tmux helpers: cheat.sh, directory sessions, scrollback in `nvim`.
- `pr-wait` — waits until a PR can squash-merge or first goes red; `/ftl ship` runs it.
- `claude-gate` — the per-repo Claude permission toggles.
- `claude-review` — the cost-gated front end to `review-branch.sh`.
- `claude-review-stats` — reports on `~/.claude/review-ledger/`; `review-insights` renders its `--json`.
- `brief-outcomes` — review outcomes of tasklog rows, briefed or not.
- `diff-uncovered` — changed lines no test ran, per istanbul reports.
- `wt-sweep` — removes merged worktrees and branches.
- `suite` — runs a full test suite in one of N machine-wide slots. Tests: `python3 scripts/.local/bin/test_suite.py`, `python3 claude/.claude/hooks/scripts/test_suite_gate.py`.
- `tasklog` — a sqlite log of plans, rows, events, decisions and flakes per work context, and `/fan`'s task table. `worklog` and `vanlog` are tracked symlinks to it. Tests: `python3 scripts/.local/bin/test_tasklog.py`.
- `reqd` — a gitignored symlink putting `~/Developments/progrums/reqd/reqd` on PATH.

Installers writing to `~/.local/bin` land here, ignored and never committed: Claude Code's `claude` symlink and Postman CLI's `lib/`.
