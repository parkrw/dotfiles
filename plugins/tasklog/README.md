# tasklog

The agent workflow of these dotfiles as a Claude Code plugin: `/draft` turns a prompt into a plan of tasklog rows, `/fan` runs each row as `/ftl --row <plan> <code> --ship` in its own worktree and tmux pane, and `/ftl` takes one task to a reviewed, green PR.

## Install

```
claude plugin marketplace add parkrw/dotfiles
claude plugin install tasklog@parkrw
```

Skills: `/draft`, `/fan`, `/ftl`, `/walk`, `/newchat`, `/spawn`, `/review-insights`. Commands on the Bash tool's PATH: `tasklog`, `suite`, `claude-review`, `claude-review-stats`, `pr-wait`, `claude-gate`, `diff-uncovered`, `risk-paths`, `lead-overlap`. A command of the same name earlier on your PATH wins.

Install it on a machine without the stowed `claude` package: with both, every hook runs twice.

## Prerequisites

macOS or Linux, or Windows through WSL; native Windows is not supported. bash, jq, python3 3.9 or later, node, git, gh and `shasum` (perl). `/fan` and `/spawn` also need tmux.

## Hooks

The hooks deny and ask the way [`claude/.claude/hooks/README.md`](../../claude/.claude/hooks/README.md) describes:

- `bash-write-gate.sh` asks before git and gh commands that discard work or touch settings, and denies a commit on the default branch, bulk staging, `reset --hard`, `clean -f`, `gh pr merge`, a force push and a push to the default branch.
- `ftl-mode-gate.py` denies `git commit`, `git push`, `gh pr create` and `claude-review` in an `/ftl` session until the mode file that governs the step has been read.
- `suite-gate.py` denies a whole-suite `npm test` at a repo root that does not run through `suite`.
- `outcome-assert-gate.sh` denies call-shape assertions, mock frameworks and skipped tests in lines added to a test file.
- `pr-size-gate.sh` and `branch-size-warn.sh` suggest a split for a large diff; `git-state-inject.sh` adds the measured git state before a git write.
- `ftl-mode.sh` records the mode of an `/ftl` session and `ftl-stop-gate.sh` warns when a ship turn ends without a hand-off. `ftl-every-prompt.sh` tells Claude to run each prompt through `/ftl` in a repo where `claude-gate ftl on` was run.
- `rename-plans.sh` renames a new plan file after its first heading.

Kill switches: `~/.claude/hooks/.disabled` stops every hook but the write gate, and `~/.claude/hooks/.no-<script name without extension>` stops one. `bash-write-gate.sh` has no kill switch and fails closed. State and logs live under `~/.claude/hooks`.

The git-side hooks in `git/` (`pre-push`, `pre-rebase`, `pre-merge-commit`, `pre-commit`) are not part of the plugin; they come from stowing the `git` package.
