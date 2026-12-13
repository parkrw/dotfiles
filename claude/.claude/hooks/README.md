# Claude Code hooks

Reference for the git gates. Claude Code does not load this file.

## What the gates allow, ask and deny

- **Integrating from a remote is local.** `git merge origin/…`, `git rebase origin/…`, `git pull`, `git pull --rebase` and `git tag` write only my local history, so they run without a prompt unless the repo opts out of merge (`.claude-merge-off`). Force-push and tag push stay denied, so nothing rewritten locally reaches the remote.
- Allowed without a prompt: `add`, `commit` (`--amend` too), `branch`, `switch`, `checkout`, `stash`, `worktree`, `cherry-pick`, `revert`, `reset`, `mv`, and a local `merge`/`rebase`. The hook asks only for what is dangerous: what discards uncommitted work (`restore`, a path `checkout`, `rm`, a forced `switch`/`worktree remove`, `stash drop|clear`), `reflog expire`, `update-ref`, `gc --prune`, `filter-branch`, `config` and `remote` writes, `--no-verify`, a switch that carries a dirty tree, and a write into `.git`, the Claude hooks or settings, or a gate marker. Denied: committing on `main`/`master`, bulk staging, `reset --hard`, `clean -f`.
- Read-only git and gh commands (log, diff, status, show, blame, pr view, issue list, etc.) run without a prompt.
- `gh` writes run without a prompt. A `gh` write asks only when it writes to an issue (`gh issue create`, `edit`, `comment`, `close` and the rest, or `gh api` on `/issues` or an Issue graphql mutation), deletes, archives, transfers or renames, changes repo settings or access, publishes a repo, gist, release or workflow run, approves a PR, or touches secrets, credentials or extensions. A push to `main`/`master` or the default branch, a force-push, a tag push and a remote branch deletion are denied. Never run `gh pr merge`; the gate denies it. A green PR ends with `gh pr merge <url> --squash --match-head-commit <full head sha>` printed for me to run. `git pull --ff-only` is allowed even under `.claude-merge-off`: it advances a branch pointer or fails, so it can neither write a merge commit nor rewrite a sha.

## Per-repo toggles

`claude-gate` shows a repo's toggles; `claude-gate <toggle> on|off` flips one and then offers the others, so a stale setting surfaces instead of lingering unnoticed.

| Toggle | Default | On | Off |
| --- | --- | --- | --- |
| `remote` | on | feature-branch `git push` and `gh` writes allowed; dangerous `gh` writes ask | all denied |
| `merge` | on | **local** merge/rebase allowed | both denied |
| `review` | off | push denied until the branch diff passes a fresh-context review | no review required |
| `ftl` | off | every prompt that is not a slash command is told to run through `/ftl` | prompts run as typed |

`remote` and `merge` are on unless the repo root carries an opt-out marker — `.claude-remote-off` or `.claude-merge-off` — so turning one off writes a file and turning it back on removes it. `review` is the reverse: off unless the repo is listed in `~/.claude/hooks/review-gate-repos`. `ftl` is `.claude-ftl`, read by `ftl-every-prompt.sh`; it is a working method, not a permission, so `all off` and the offers skip it.

The markers are per checkout, so a worktree tightens separately from its parent; the review toggle and `.claude-ftl` key off the main checkout instead and are shared with its worktrees. `~/.config/git/ignore` covers the markers, so they never reach a repo's tracked tree or show up in `git status`.

## The enforcement layers

- `hooks/scripts/bash-write-gate.sh` — inspects command text before the tool runs. Fails closed: a crash denies the command.
- `~/.config/git/hooks/{pre-push,pre-rebase,pre-merge-commit}` — run inside git, so they also catch operations buried in Makefiles, npm scripts, and `git pull`, which command-text inspection cannot see. They act only when `CLAUDECODE` is set, so my own terminal is unaffected.
- `~/.config/git/hooks/pre-push` — the human-side review gate, now pre-PR rather than pre-commit. Runs for ALL pushes (no `CLAUDECODE` guard) in repos opted into `review`, so both Claude and terminal pushes meet the same turnstile. The reviewed unit is the branch diff a PR would show, and the approval is keyed by that diff's own sha256, so a new commit or a rebase expires it and each worktree carries its own. `~/.claude/hooks/scripts/review-branch.sh` is the only writer of an approval. A terminal push runs `claude-review` inline — diff summary, then a choice of reviewer (`claude -p`, `codex exec`, or no) — and proceeds if the review passes; under `CLAUDECODE` the hook only names the command, because an agent has no terminal to answer on. Kill switches: `~/.claude/hooks/.disabled`, `~/.claude/hooks/.no-review-gate`. `pre-commit` rejects staged lines that add a `<<<<<<<` or `>>>>>>>` conflict marker, for everyone, then chains to a repo's own hook.

Whatever the toggles say, `pre-push` denies pushes to `main`/`master`, tags, branch deletions, and non-fast-forward pushes, deciding from the ref list on stdin rather than the current branch — so `git push origin HEAD:master` is caught from a feature branch. Known gaps, accepted: `--no-verify` skips all git hooks (the write gate denies that flag), a repo-local `core.hooksPath` such as husky overrides the global one, and a fast-forward merge writes no commit so `pre-merge-commit` never sees it.

## Kill switches

Hooks that source `common.sh`, and those whose header names a kill switch, stand down while `~/.claude/hooks/.disabled` (every hook) or `~/.claude/hooks/.no-<script name, no extension>` (that hook) exists. `bash-write-gate.sh` has none and fails closed.

## Uncommitted work and worktrees

Switching or creating a branch with a dirty tree drags the uncommitted changes onto the branch you arrive at. When that happens the gate asks first and suggests a `git worktree add` command — take the worktree unless the changes are genuinely meant to move.
