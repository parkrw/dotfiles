# AGENTS.md

Personal macOS dotfiles. There is no build and no application code — these are configuration files deployed into `$HOME` via GNU Stow. The scripts and hooks that have tests keep them beside themselves, each run directly: older bash ones as `test-*.sh` pipe tests (`bash <file>`), Python ones as `test_*.py` unittest files (`python3 <file>`); there is no CI.

New scripts are Python 3, standard library only, written to run on 3.9 (macOS's `/usr/bin/python3`). Ubuntu server and minimal images ship `python3` with `sqlite3` and macOS has it once the Command Line Tools are in, so they run with nothing to install.

## Git

- The gates allow feature-branch pushes and `gh pr create`; run them only when asked. Invoking `/ftl ship` or `/fan` is asking.
- Never push to `main`, never merge, never tag. PRs are opened, never merged.

## Architecture: Stow package layout

Each top-level directory (`nvim/`, `tmux/`, `zsh/`, `omz/`, `git/`, `scripts/`, `markdownlint/`, `claude/`, `codex/`, `karabiner/`) is a **GNU Stow package** whose internal path mirrors where it lands under `$HOME`. For example `nvim/.config/nvim/init.lua` is deployed to `~/.config/nvim/init.lua`. `docs/` is documentation and `plugins/` holds the Claude Code plugins that `.claude-plugin/marketplace.json` lists; neither is a package.

`stow <pkg>` deploys a package from the repo root and `stow -D <pkg>` removes it. The deployed files are symlinks back into this repo, so editing a file here edits the live config.

## Area rules

Claude Code loads each rule when it reads or edits a matching file. Codex never loads them, so read an area's rule before editing it.

- `nvim/` — `.claude/rules/nvim.md`
- `scripts/` — `.claude/rules/scripts.md`
- `claude/`, `codex/` — `.claude/rules/agent-config.md`
- `karabiner/` — `.claude/rules/karabiner.md`
