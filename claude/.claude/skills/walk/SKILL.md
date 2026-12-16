---
name: walk
description: Walk through a branch's diff one step per turn in plain English for a competent junior dev, checking every change against its intent from tasklog, the PR, commits and review findings. Opens with how the repo's leads and a senior team would solve the task, set against the branch in a table. Flags security, data integrity, reliability and maintainability risks (low, med, high) and optimization chances, waits for your OK after every step, and takes questions. Read-only. e.g. /walk, /walk <branch>, /walk <PR#>, /walk --base <ref>.
---

## Help

If `$ARGUMENTS` is exactly `--help`, `help`, or `-h`, print the block below verbatim and **stop - do not execute the skill**.

```
/walk - a guided read of a branch's diff

  One step per turn, at most a screen, then it waits. Each step says what
  the change does and why, from the tasklog row, PR, commits and review
  findings, and flags what could be better. A change no source explains
  stops the walk until you settle it. It opens with how the repo's leads
  and a senior team would solve the task, set against the branch in a
  table.

  /walk                 this checkout's branch against origin/HEAD
  /walk <branch>        that branch
  /walk <PR#>           that PR
  /walk --base <ref>    against <ref>
  /walk --gate <branch> no steps and no human: the panel and table, then
                        walk: PASS or FAIL; /ftl ship --walk runs it
  /walk --help          show this help

  At each step: ok · ? <question> · back · skip · stop
```

---

# Walk (`/walk`)

Read-only: no edits, commits or GitHub writes. The only writes are tasklog `decide` and `finding` entries, each after the user says yes.

## Gate - `/walk --gate <branch>`

`/ftl ship --walk` runs it with no human at the pane: no steps, no prompt line, no questions and no tasklog writes.

1. Gather steps 1 and 2 for `<branch>`. No branch, the default branch or a detached HEAD: print `walk: error - no branch to judge` and stop.
2. When `~/.claude/review-ledger/prereview/<repo>-<branch>-panel.md` exists, `/ftl` Orient step 6 saved it before the first edit: take its voices, print `panel: reused <path>`, and spawn no subagent, so every gate on the branch judges against the same voices. Otherwise run Gather step 3. Fill the table, middle column `Branch state`, from `git diff <base>...<head>`, and the `Best:` line. Print the voices, the table and `Best:`.
3. A gap fails the gate when it is Med or High, this branch introduced it, it lies inside the row's `owns` (every path, without a row), and closing it reverses no settled decision: the brief or the plan's decisions. Print `walk: PASS` or `walk: FAIL <n>`, then `gap: <suggestion> - <risk> - <the change that closes it, file:line>` for each failing gap, then `note: <suggestion> - <gap>` for every other gap. Stop.

## Gather

Before step 0, without printing it:

1. **Diff.** No argument → the session's working directory: checkout `git rev-parse --show-toplevel`, branch `git branch --show-current`. On the default branch (`git rev-parse --abbrev-ref origin/HEAD` names it) or a detached HEAD, list the branches from `git worktree list` and ask which to walk. A branch → its checkout from `git worktree list`, else diff by ref. A PR number → `gh pr view N --json headRefName,baseRefName,title,body,url,closingIssuesReferences`. Base: `--base`, else the PR's base, else `origin/HEAD`. Read `git diff --stat <base>...<head>` (`gh pr diff N --name-only`); the diff's body waits for step 3.
2. **Intent**, most authoritative first:
   - tasklog: the row whose `branch` is the target in `tasklog show --all --json`, then `tasklog brief <plan> <code>`: plan section, brief, decisions, progress, `finding`, `review`, `proof` and `handoff` events. Exit 2 means no log owns the repo; go on without it.
   - The PR title and body, its linked issue (`gh issue view N`), and the commits: `git log --format='%h %s%n%b' <base>..<head>`.
   - Review findings: runs on this branch in `claude-review-stats --json --repo <checkout>`.
   - The surrounding code: callers, the tests, the rules file.
3. **Panel.** Read `${CLAUDE_SKILL_DIR}/../shared/panel.md`. One subagent writes its voices, so no voice has seen the diff. Print `panel: 1 subagent on <model>, writes the voices without the diff`, then spawn it: `model: "opus"`, which the user has approved for this spawn, `description: "walk panel"`, no `subagent_type`. Its prompt carries only:
   - the path of `panel.md`, to read;
   - the issue, the plan section, the row brief and the plan's decisions, verbatim - never the handoff, the calls, the commits or the PR body, which describe the implementation;
   - the checkout, `<base>` and the paths the stat lists;
   - its rules: read code only at the base, every git command naming `<base>` as its rev (`git -C <checkout> show <base>:<path>`, `git -C <checkout> grep -n <pattern> <base>`, `git -C <checkout> log <base>`); never a file on disk, the branch, the PR or `git diff`; edit nothing; reply with the Voices lines alone.

   While it runs, read `git diff <base>...<head>` (`gh pr diff N`). Then print its voices unedited and fill the table, its middle column `Branch state`, and the `Best:` line from them.
4. **Steps.** Group hunks by concern in dependency order: data and schema, then logic, then callers, then UI, each with the tests that prove it. A step prints at most about 35 lines; a large hunk splits across steps.

## Step 0 - Orient

Print the `Your calls` lines of the row's latest `handoff` event first, when it has any. Then print the intent in two or three lines, citing where each part comes from; the panel's voices, table and `Best:` line; the step list (number, title, files); and any mismatch already visible: a change no source names, or a stated goal with no change. End the turn with the prompt line.

## Each step

```
Step 3/9 - Retry after a token refresh (src/api/client.js:40-72)

<the hunk, trimmed to the lines that matter>

What it does: <plain English; define a term once where a junior might not know it>
Why: <tied to the intent, citing the brief, a decision, a commit or the PR>
Flags:
  [Security · High] <evidence at file:line> → <the fix in one line>
  [Optimization] <evidence> → <the change>
Doesn't add up: <the change no source explains, or that contradicts one>

ok · ? <question> · back · skip · stop
```

- One step per turn, then end the turn. Start the next step only on `ok` or `skip`. Anything else is a question or a comment: answer it inside the current step, then reprint only the prompt line.
- Explain the mechanism and its consequence, never the syntax. Do not restate the hunk in prose.
- Flags: Security, Data integrity, Reliability and Maintainability carry a risk; Optimization does not. High: exploitable, loses or corrupts data, or fails in production on a normal path. Med: bites only on an unusual input or state, or after a likely later change. Low: hardening or clarity. Every flag cites `file:line` and names a fix; without evidence there is no flag. Omit `Flags:` when there are none.
- **Doesn't add up** stops the walk. Say what you expected and why, and discuss until the user settles it; `ok` alone does not settle it. Then ask once whether to record the outcome with `tasklog decide <plan> - --by user` (text on stdin). Omit the line when every change is explained.
- `back` reprints the previous step. `skip` moves on and marks the step skipped. `stop` goes to Wrap-up, listing the steps left.

## Wrap-up

After the last step: every flag sorted by risk, then category, one line each with its step and `file:line`; then each open gap of Step 0's table, each unsettled "doesn't add up" and each skipped step. With a tasklog row, ask once whether to log the flags and the open gaps as `finding` events, one each: `tasklog event <plan> <code> finding -`.
