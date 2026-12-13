---
paths: ["claude/**", "codex/**"]
---

# Claude Code (`claude/.claude/`)

`~/.claude/` and `~/.claude/hooks/` are real directories of machine state, so Stow **folds**: what `claude/.claude/` and `claude/.claude/hooks/` hold becomes symlinks inside them, and everything else there stays real and untracked. `settings.local.json` is never stowed.

- `CLAUDE.md` holds the global instructions; `codex/.codex/AGENTS.md` is a symlink to it.
- `skills/shared/` holds reference docs that skills read by path; without a `SKILL.md` it is **not** a skill.
- `hooks/scripts/` is **vendored** from the archived `review-hooks` repo and wired via the `hooks` block in `settings.json`; edit here = live. Kill switches and the git gates are in `hooks/README.md`.

# Codex (`codex/.codex/`)

`~/.codex/` and `~/.codex/rules/` fold the same way.
