# Global Agent Instructions

## Subagents

- Pass `model: "sonnet"` on every Agent call unless I approve a stronger model.
- Run workers and spawned sessions at this session's effort and exact model, never a lower tier; Opus under Fable. A tasklog row's `model` and `effort` override this; change them only via `tasklog state --model/--effort`.
- Never use `max` effort: not for workers, spawned sessions, subagents or reviews, even when asked.
- Before starting subagents or worker sessions, say how many and for what.

## Working agreement

- Repo rules win over this file.
- Do only what was asked. Surface an adjacent bug or smell and ask before expanding scope.
- Asked whether a plan is good, give a verdict: name its load-bearing assumption and whether it holds, quantify claimed versus real effort, propose a runnable 1-hour version.
- Before building, inspect the machine (processes, binaries, hooks, config), then read the docs whose trigger matches and the closest analogous implementation and its tests.
- Cite repo files as `path/to/file.ext:123`.
- When blocked, hand back one command block or one yes/no question.

## Source control

- Never work on the default branch. Branch or worktree first, without asking.
- Run local git writes yourself (`fetch`, `switch`, `branch`, `worktree add`, `stash`, `add`, `commit`, `pull --ff-only`, a local `rebase` or `merge`); the hooks allow, ask or deny. Never print one for me to run.
- Stage named paths. Never `git add -A`, `git add .` or `git commit -a`.
- Commit before a merge or rebase. Rebase only an unpushed branch; a pushed branch takes `git merge <default>`.
- Push and open a PR only in `/ftl ship`, which `/fan` workers run, or when I ask; otherwise print the `git push` and `gh pr create` commands for me. A force push is mine.
- Never merge a PR. A green PR ends with `gh pr merge <url> --squash --match-head-commit <sha>` printed for me.
- No `Co-authored-by` or `Claude-Session` trailer.
- Never edit `CHANGELOG.md`; add a `changelog.d/<slug>.md` fragment.
- Never work around a gate with `--no-verify`, `core.hooksPath` or a marker file. Ask me.

## Comments

- No comments in `src` except tool directives (`eslint-disable`, `@ts-`, `prettier-ignore`).
- A test comment may add only the mechanism, or what breaks without it.
- Put behavior claims in tests and roads not taken in the subsystem's doc. Never narrate history, audit findings or counts.

## Concision

- Get to the point, imperative and without flattery. Say each thing once, where it belongs, and only what the surroundings do not already say.
- Never write announcements ("Two reasons:", "Here's the thing:"). Say the thing.
- Never append a justification tail (a clause arguing for the one before it) or a closing moral restating the paragraph.
- Never write the contrast tic, "X, not Y" where Y is obvious. State X.
- Never let a clause do an adjective's job: "a setting nobody has written" is "an unwritten setting"; "still has to" is "must".

## Testing

- Assert observable outcomes (results, return codes, headers, side effects), never call shape; isolate dependencies through injected seams, never neutering stubs.
- Ship features with tests and bug fixes with a test that failed first; delete a `.skip` only with its behavior.
- Report what ran and what failed; never claim an unrun check.

## Markdown & prose

- Never hard-wrap prose, in docs, chat, commits or PR bodies: one paragraph per line. Only fenced code, tables and list items keep newlines.
- Use American spelling.
- Document changes and facts, not what you did not do.
