---
paths: ["scripts/**"]
---

# Scripts (`scripts/.local/bin/`)

`~/.local/bin` is a folded Stow symlink to this directory. Each script's header comment documents it.

- `cht.sh` — vendored cheat.sh client; upstream, never hand-edit.
- `pr-wait` — waits until a PR can squash-merge or first goes red; `/ftl ship` runs it.
- `suite` — runs a test command in one of N machine-wide slots; `--shuffled` reruns a green vitest command shuffled on two workers. Tests: `python3 scripts/.local/bin/test_suite.py`, `python3 claude/.claude/hooks/scripts/test_suite_gate.py`.
- `risk-paths` — prints the `slow read:` line for changed paths that touch money or credentials, or that `~/.claude/risk-paths/<repo>` lists; `/ftl` hand-offs and Ship's outside-diff pass read it. Tests: `python3 scripts/.local/bin/test_risk_paths.py`.
- `lead-overlap` — ranks a lead's commits by the lines of yours they rewrote; `/review-insights --lead` reads it. Tests: `python3 scripts/.local/bin/test_lead_overlap.py`.
- `tasklog` — a sqlite log of plans, rows, events, decisions and flakes per work context, and `/fan`'s task table. Its logs are named in `~/.config/tasklog/logs.json`, the user's own untracked file; with none, one `tasks` log owns every repo with an origin. `vanlog` is a tracked symlink to it. Tests: `python3 scripts/.local/bin/test_tasklog.py`.
- `reqd` — a gitignored symlink putting `~/Developments/progrums/reqd/reqd` on PATH.

Installers writing to `~/.local/bin` land here, ignored and never committed: Claude Code's `claude` symlink and Postman CLI's `lib/`.
