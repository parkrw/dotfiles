# AGENTS.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Personal macOS dotfiles. There is no build and no application code — these are configuration files deployed into `$HOME` via GNU Stow. The scripts and hooks that have tests keep them beside themselves, each run directly: older bash ones as `test-*.sh` pipe tests (`bash <file>`), Python ones as `test_*.py` unittest files (`python3 <file>`); there is no CI.

New scripts are Python 3, standard library only, written to run on 3.9 (macOS's `/usr/bin/python3`). Ubuntu server and minimal images ship `python3` with `sqlite3` and macOS has it once the Command Line Tools are in, so they run with nothing to install.

## Git

- Push feature branches and open PRs with `gh pr create` without asking.
- Never push to `main`, never merge, never tag. PRs are opened, never merged.

## Architecture: Stow package layout

Each top-level directory (`nvim/`, `tmux/`, `zsh/`, `omz/`, `git/`, `scripts/`, `markdownlint/`, `claude/`, `codex/`, `karabiner/`) is a **GNU Stow package** whose internal path mirrors where it lands under `$HOME`. For example `nvim/.config/nvim/init.lua` is deployed to `~/.config/nvim/init.lua`. `docs/` is documentation, not a package. `bin/` holds a `gh` shim, installed by hand per its header, that blocks `gh` writes other than `gh pr create` in Claude Code sessions.

`stow <pkg>` deploys a package from the repo root and `stow -D <pkg>` removes it. The deployed files are symlinks back into this repo, so editing a file here edits the live config.

## Neovim (`nvim/.config/nvim/`)

Built on **LazyVim**: specs in `lua/plugins/*.lua` are **merged** with LazyVim's, so extend a list option (e.g. `ensure_installed`) with the `opts = function(_, opts)` form and `vim.list_extend`, as `lsp.lua` and `proto.lua` do. Prettier runs only in repos with their own Prettier config. `selene` and `luacheck` come from Mason and run only inside Neovim, not on PATH.

## Scripts (`scripts/.local/bin/`)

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

## Claude Code (`claude/.claude/`)

`~/.claude/` and `~/.claude/hooks/` are real directories of machine state, so Stow **folds**: what `claude/.claude/` and `claude/.claude/hooks/` hold becomes symlinks inside them, and everything else there stays real and untracked. `settings.local.json` is never stowed.

- `CLAUDE.md` holds the global instructions; `codex/.codex/AGENTS.md` is a symlink to it.
- `skills/shared/` holds reference docs that skills read by path; without a `SKILL.md` it is **not** a skill.
- `hooks/scripts/` is **vendored** from the archived `review-hooks` repo and wired via the `hooks` block in `settings.json`; edit here = live. Hooks on `common.sh`, or naming a kill switch in their header, stand down while `~/.claude/hooks/.disabled` or `.no-<script name, no extension>` exists; `bash-write-gate.sh` has none and fails closed.

## Codex (`codex/.codex/`)

`~/.codex/` and `~/.codex/rules/` fold the same way.

## Karabiner-Elements (`karabiner/.config/karabiner/`)

The only package Stow deploys as a whole-directory symlink. Its pitfalls are in `.claude/rules/karabiner.md`, loaded by Claude Code on touching `karabiner/`, never by Codex.
