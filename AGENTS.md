# AGENTS.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Personal macOS dotfiles. There is no build and no application code — these are configuration files deployed into `$HOME` via GNU Stow. The scripts and hooks that have tests keep them beside themselves, each run directly: older bash ones as `test-*.sh` pipe tests (`bash <file>`), Python ones as `test_*.py` unittest files (`python3 <file>`); there is no CI.

New scripts are Python 3, standard library only, written to run on 3.9 (macOS's `/usr/bin/python3`). Ubuntu server and minimal images ship `python3` with `sqlite3` and macOS has it once the Command Line Tools are in, so they run with nothing to install.

## Git

- Push feature branches and open PRs with `gh pr create` without asking.
- Never push to `main`, never merge, never tag. PRs are opened, never merged.

## Architecture: Stow package layout

Each top-level directory (`nvim/`, `tmux/`, `zsh/`, `omz/`, `git/`, `scripts/`, `markdownlint/`, `claude/`, `codex/`, `karabiner/`) is a **GNU Stow package** whose internal path mirrors where it lands under `$HOME`. For example `nvim/.config/nvim/init.lua` is deployed to `~/.config/nvim/init.lua`. `docs/` is documentation, not a package.

Deploy by symlinking a package into `$HOME` from the repo root:

```bash
stow nvim         # symlinks nvim/.config/nvim       -> ~/.config/nvim
stow tmux         # symlinks tmux/.config/tmux       -> ~/.config/tmux
stow zsh          # symlinks zsh/.zshrc, .p10k.zsh, .zprofile -> ~/
stow omz          # symlinks omz/.oh-my-zsh/custom/*.zsh -> ~/.oh-my-zsh/custom/
stow git          # symlinks git/.config/git/hooks/* -> ~/.config/git/hooks/
stow scripts      # symlinks scripts/.local/bin/*    -> ~/.local/bin/
stow markdownlint # symlinks markdownlint/.markdownlint.json -> ~/.markdownlint.json
stow claude       # symlinks claude/.claude/*        -> ~/.claude/
stow codex        # symlinks codex/.codex/*         -> ~/.codex/
stow karabiner    # symlinks karabiner/.config/karabiner -> ~/.config/karabiner
stow -D nvim      # un-deploy (remove symlinks)
```

The deployed files in `$HOME` are symlinks back into this repo, so editing a file here edits the live config.

## Neovim (`nvim/.config/nvim/`)

Built on **LazyVim**; `lua/config/lazy.lua` is the entry point. Config in `lua/config/` layers on top of LazyVim defaults rather than replacing them; specs in `lua/plugins/*.lua` are **merged** with LazyVim's. To extend a list option (e.g. `ensure_installed`), use the `opts = function(_, opts)` form and `vim.list_extend`; see `lsp.lua` and `proto.lua` for the pattern.

Notable: custom keymaps use `s`-prefixed window commands and `t`-prefixed Telescope pickers (`editor.lua`, `keymaps.lua`); `pwilliams/discipline.lua` rate-limits repeated `hjkl`. Prettier only runs in repos that have their own Prettier config (`vim.g.lazyvim_prettier_needs_config = true` in `options.lua`).

`lazy-lock.json` is gitignored — the plugin lockfile is intentionally not tracked.

`selene` and `luacheck` are available for linting Lua, but only inside Neovim — they're installed via Mason, not on PATH.

## Scripts (`scripts/.local/bin/`)

`~/.local/bin` is a folded Stow symlink to this directory. Each script's header comment documents it.

- `cht.sh` — vendored cheat.sh client; upstream, never hand-edit.
- `tmux-cht.sh`, `tmux-seshs.sh`, `tmux-scrollback.sh` — tmux helpers: cheat.sh, directory sessions, scrollback in `nvim`.
- `pr-wait` — waits until a PR can squash-merge or first goes red; `/ftl ship` runs it.
- `claude-gate` — shows and flips the per-repo Claude permission toggles.
- `claude-review` — runs `review-branch.sh` on the worktree's PR diff after showing the cost.
- `claude-review-stats` — reports on `~/.claude/review-ledger/`; `review-insights` renders its `--json`.
- `brief-outcomes` — compares review outcomes of tasklog rows with and without a brief.
- `diff-uncovered` — lists changed lines no test ran, from istanbul coverage reports.
- `wt-sweep` — removes worktrees and local branches whose PR merged.
- `suite` — runs a full test suite in one of N machine-wide slots. Tests: `python3 scripts/.local/bin/test_suite.py`, `python3 claude/.claude/hooks/scripts/test_suite_gate.py`.
- `tasklog` — a sqlite log of plans, rows, events, decisions and flakes per work context; `/fan`'s task table, adopting the repo's open plan by default. `cklog` and `vanlog` are tracked symlinks to it. DBs live in `${TASKLOG_DIR:-~/.local/state/claude/tasks}`. `help` or no arguments print usage before any repo check or DB open. `--ref` matches headings as whole words outside fenced code. `newchat` writes the `progress` events `brief` prints. `rename-plans.sh` carries a renamed plan file's path in every log. As core's `apps/api/src/db.js`: writes open a writer that sets WAL and migrates, reads a read-only reader that first migrates an older DB. Tests: `python3 scripts/.local/bin/test_tasklog.py`.
- `reqd` — an untracked, gitignored symlink putting `~/Developments/work/ck/programmin/reqd` on PATH.

The Claude Code installer's `claude` symlink lands here: untracked, machine-specific, never committed.

## Claude Code (`claude/.claude/`)

`~/.claude/` is a real directory full of machine state, so Stow **folds**: only `CLAUDE.md`, `settings.json`, `keybindings.json`, `statusline-command.sh`, `extra-system-prompt.txt`, `rules/`, `skills/`, `hooks/README.md` and `hooks/scripts/` become symlinks. Everything else there (`projects/`, `sessions/`, `history.jsonl`, caches, `plugins/`, `review-ledger/`, `hooks/logs/`, `hooks/.rename-plans-since`) stays real and untracked. `settings.local.json` is machine-local and deliberately **not** stowed.

- `CLAUDE.md` holds the global instructions; `codex/.codex/AGENTS.md` is a symlink to it.
- `skills/shared/` holds reference docs that skills read by path; without a `SKILL.md` it is **not** a skill.
- `hooks/scripts/` is **vendored** from the archived `review-hooks` repo and wired via the `hooks` block in `settings.json`; edit here = live. Hooks on `common.sh`, or naming a kill switch in their header, stand down while `~/.claude/hooks/.disabled` or `.no-<script name, no extension>` exists; `bash-write-gate.sh` has none and fails closed.

## Codex (`codex/.codex/`)

`~/.codex/` folds the same way: only `config.toml`, `AGENTS.md` and `rules/default.rules` become symlinks. Everything else there (`auth.json`, `installation_id`, sqlite DBs, logs, `sessions/`, `history.jsonl`, caches, plugin caches, memories, worktrees, shell snapshots, temporary files, and automation reports) stays real and untracked.

## Karabiner-Elements (`karabiner/.config/karabiner/`)

The only package Stow deploys as a whole-directory symlink rather than folding. Its pitfalls are in `.claude/rules/karabiner.md`, which Claude Code loads on touching `karabiner/` and Codex never loads.
