<!-- ftl-mode-file: ship.md -->

# Ship - `/ftl ship`

Fetch, check, commit, integrate, review, fix, repeat, until the reviewer passes the diff; then push, open the PR and wait for green. Ship runs every local git write itself, in the worktree resolved in step 1; the write gate allows them without a prompt.

The order is fixed: the diff's related tests pass, run through `suite` as Check step 2 says, then `claude-review`, then, with `--walk`, the walk gate (step 4a), then the push, then the PR. Ship never runs the full suite: an integration, a review fix and a CI fix each run the tests related to what they changed, as steps 3a, 4 and 6 say, and CI runs the full suite on the push. A push that skips the review meets it anyway: where the review gate is live, pre-push denies a branch diff without a passing review.

Ship integrates the default branch itself (step 3a), once, before the review, resolves conflicts, then pushes and opens a PR ready for review, since CI may skip a draft. Step 6 then waits for CI and fixes what it reports, then prints the squash-merge command; the human merges.

## 1. Worktree

Run the Worktree section of `SKILL.md`, naming the worktree from the diff.

## 2. Fetch

Before any edit:

```
git -C "$worktree" fetch origin
git -C "$worktree" log --oneline HEAD..origin/HEAD
```

If `origin/HEAD` is unset, apply Orient step 4's `set-head` line first. No output from the log: up to date, go on. Output: the branch is behind; say by how many commits. Step 3a integrates before the first review, so the review judges the integrated code.

## 3. Check and commit

Run Check sections 1 to 6 against the working tree and fix what fails. Then:

```
git -C "$worktree" add <path>... && git -C "$worktree" commit -m '<subject>'
```

`<path>...` is every path `git -C "$worktree" status --short` lists that belongs to this change, named one by one. The review reads `<base>...HEAD`, so an uncommitted fix is invisible to it. Every round commits before it reviews.

## 3a. Integrate

Resolve `<default>` and `<default-checkout>` as `SKILL.md` defines them.

The review judges integrated code. When `<default-checkout>` is absent from `git worktree list`, run the one command that unblocks it, then go on. When `pull --ff-only` fails - uncommitted paths in `<default-checkout>` overlap the incoming commits, or its `<default>` has diverged from origin - do not stop: back in the worktree, integrate against local `<default>` as it stands, and keep `integrated against local <default>, <N> behind origin/<default>: <git's error line>` for step 5, `<N>` from `git -C "$worktree" rev-list --count <default>..origin/<default>`. Never review first and hand the human a rebase after.

Run both lines below from the worktree.

```
git -C <default-checkout> pull --ff-only
git -C "$worktree" rebase <default>
```

Type both paths and `<default>` as literals, unquoted: the write gate cannot expand a variable, so its branch checks would read the wrong checkout. `rebase` when the branch is unpushed (`git -C "$worktree" rev-parse --abbrev-ref @{u}` fails and `git -C "$worktree" ls-remote --exit-code --heads origin <branch>` exits 2); `git -C "$worktree" merge <default>` otherwise, so review comments keep their shas.

A conflict: resolve it. For each file in `git -C <worktree> diff --name-only --diff-filter=U`:

- Read base, ours and theirs (`git -C <worktree> show :1:<file>`, `:2:`, `:3:`) and the default-branch commits that touched it (`git -C <worktree> log -p <merge-base>..<default> -- <file>`). In a rebase `:2:` is the default side and `:3:` this branch's commit; in a merge, the reverse.
- Write a result that keeps both sides' behavior. Adapt this branch's change to the default side's; never drop the default side's change to make this one apply.
- `git -C <worktree> add <file>`, then `git -C <worktree> -c core.editor=true rebase --continue` (or `merge --continue`). A rebase can stop again on a later commit: repeat.

Abort instead (`rebase --abort` or `merge --abort`) and stop, naming the conflicted files, when a conflicted file is binary, generated or a lockfile, or when the two sides change the same behavior in different directions - that choice is the lead's.

Once the rebase or merge has moved HEAD, conflicts or not: `git -C <worktree> diff <default> | grep -nE '^\+(<{7}|>{7})( |$)'` prints nothing (a rebase runs no pre-commit hook), then rerun Check step 2's commands, with the integration's related tests in place of the diff's. Start from the test files covering each file both `git -C <worktree> diff --name-only ORIG_HEAD...<default>` and `git -C <worktree> diff --name-only <default>...ORIG_HEAD` list - `ORIG_HEAD` is the branch tip before the integration, and every conflicted file is among them - then add the tests this branch adds or changes, and those of code the default side changed that this branch calls or is called by. Print `integration tests: <files> - <why>`, then fix and commit what fails.

Then `git -C "$worktree" diff --name-only <default> -- CHANGELOG.md` prints nothing: the change's entry is its fragment.

## 4. Review loop

Before round 1, a pre-review: one Sonnet subagent (`model: "sonnet"`, `description: "ftl pre-review"`, no `subagent_type` - in every ship mode the agent gate allows exactly that spawn without a prompt) reads `git -C "$worktree" diff <base>...HEAD` and Orient 2a's past findings for every path the diff touches. It writes one line per past finding, `does not recur: <why>` or `RECURS at <path:line>: <what>`, then at most 15 edge cases the diff meets, one line each, `- <function/component/route>: <input or state> -> <expected behaviour>`, drawn from the Edge cases, Invariants and Consumers bullets of Orient 2a, which its prompt quotes whole. Last, for each doc line the diff edits it greps the code for every concrete thing the line claims, and for each name the diff adds, renames or removes it greps the docs, writing `doc agrees: <path:line>` or `DOC STALE at <path:line>: <what>`. Save its output, unedited, to `~/.claude/review-ledger/prereview/<repo>-<branch>-<sha>.md` - `<repo>` the basename of Orient 2a's `<main-checkout>`, `<branch>` with each `/` as `-`, `<sha>` from `git -C "$worktree" rev-parse --short=12 HEAD` - so it can be graded later against the round-1 findings the ledger records for that branch. An Agent call that returns an async launch has no output yet: wait for the agent to finish and save its final message, never the launch notice. Then, for each edge-case line, append `tested: <test file>:<test name>` (an existing test that asserts that outcome, or a new one) or `cannot occur: <why>` to the saved file. Fix each RECURS, each DOC STALE and each line whose new test fails, and commit.

When the session lists the `ponytail:ponytail-review` skill, a ponytail subagent (`model: "sonnet"`, `description: "ponytail review"`, no `subagent_type`) runs in the same message as the pre-review, so neither sees the other's output. Its prompt is only this, the paths filled in, and carries nothing else from this skill: `Load the ponytail:ponytail-review skill with your Skill tool and apply it to the output of git -C <worktree> diff <base>...HEAD. Edit nothing. Write the skill's report, unedited, to <path> with the Write tool, then reply with only: saved <path>`. `<path>` is the pre-review's file with `-ponytail.md` in place of `.md`. Never read that file or act on the report: it is graded later against the same round-1 findings.

When `risk-paths -C "$worktree"` prints a `slow read:` line, a second Sonnet subagent (`model: "sonnet"`, `description: "ftl outside-diff"`, no `subagent_type`) reads the code this diff does not touch, which the review leaves out. Its prompt quotes the `slow read:` line and Orient 2a's Invariants bullet whole. For each function, route, stored field and error message the diff changes, it `git grep`s the callers, the sibling routes of the same kind, every other reader and writer of the same record, background loops included, and every sink of the same text, and writes one line each: `holds: <path:line> - <question> - <why>` or `BREAKS: <path:line> - <question> - <what>`. Save its output, unedited, beside the pre-review's, as `<repo>-<branch>-<sha>-outside.md`. Fix each `BREAKS` this diff caused, with a test, and commit; one that predates the diff becomes a `Your calls` line, `outside: <path:line> - <what>`.

Then Check step 2's commands, its related tests among them with no `NEW RED`, have passed on HEAD, and so have the tests step 3a or step 6 chose. Round 1 of at most 10:

```
claude-review -C "$worktree" --yes --engine claude --model opus --effort xhigh
```

Every round, and every review Ship runs after a CI fix, uses exactly this command: opus at xhigh, never another model or effort, never codex.

Run it in the background and wait for it; a review takes minutes and a foreground timeout would kill it mid-run. It prints the report, then a `review-branch: PASS` or `FAIL` line naming the report file.

- `review-branch: PASS`: `## Findings` lists no blocker or major and the loop is done. The approval the push needs is keyed to this diff's hash, so a minor it lists ships unfixed and goes in the PR body's `Minor findings` section; a FAIL round's minors get fixed with its majors. `## Adjacent smells` never counts: it is advisory, outside the diff, and not this PR's to fix.
- `already approved`: this exact diff passed earlier. Read the report file (`~/.claude/hooks/state/review-branch-<key>.md`); its `diff sha256` matches the one printed: treat it as this round's `VERDICT: PASS`.
- Anything else: print `round N: <count> findings`. The reviewer writes a runtime finding's test but never runs it, so run it before fixing anything. For each `Proof: runtime` finding, paste its test into the test file its neighbors use and run that file at HEAD. Adapt only the harness - imports, fixtures, render helpers - never the input or the expected value. Print `proof <path:line>: confirmed|disputed|unrun`:
  - The assertion on the proof's expected value fails: confirmed. Keep the test; it is the finding's regression test.
  - The test passes: disputed. Remove the test and treat the finding as wrong, with the reason `proof test passes`.
  - The test errors before that assertion and the harness cannot be fixed, or the repo has no runner for that file: unrun. Judge the finding by reading, as one without a runtime proof.

  Then fix each finding that is not disputed in `"$worktree"`, most severe first, as a class, not an instance - most later-round findings land in a file an earlier round flagged:
  - Grep `git -C "$worktree" diff origin/<default>...HEAD`, the diff the reviewer reads, for the same pattern and fix every occurrence, not only the line cited.
  - A finding with more than one layer to fix it in - the caller or the source, the view or the route - is fixed in the layer Orient step 6's `Best:` names, and at the source when it names none.
  - Add the test that fails without the fix, if the repo has tests; for a confirmed finding, that is its proof test. A doc or prose finding needs none.
  - A finding that is wrong gets no code change. Log it at once as a `call` event, `disputed: path:line - defect - reason`, or keep it in the session when the task has no tasklog row, for the PR body's `Disputed findings` section: the human sees every finding the author dismissed.

  Then `git -C "$worktree" add <path>...` and rerun Check step 2's commands on what is staged: a fix is new code the checkers have not seen. Its related tests are the test files the fix touched and those covering the source it touched. Fix what fails and add those paths again, or name it as left out and why, as Check allows. Then `git -C "$worktree" commit -m '<fix subject>'` and start round N+1.

After round 10 with findings still open, or a round where every finding is wrong - nothing to commit, so the next round would judge the same diff - stop: print each open finding as `path:line - defect`, with the reason for each one judged wrong, then hand off anyway. The human decides.

However the loop ends, when a fix was committed since round 1, rerun on HEAD Check step 2's related tests for the whole branch diff, as `suite <runner> <files>`, in the background - never the full suite. They pass: hand off. An id listed as `KNOWN RED` that fails again is the flake: report it and do not chase it. A failure this diff did not cause: hand off with it, as Check step 2 says. Otherwise fix each failure as a finding, commit, and start round N+1, since the commit changed the diff the last round approved. Past round 10, print the failures with the open findings and hand off anyway.

## 4a. Walk gate

Only when the arguments end in `--walk`, and only once step 4's loop has ended on a `review-branch: PASS` with its last related tests passing; step 4's other endings go to step 5 unwalked. Step 6's reruns of step 4 skip it: the PR exists. Walk 1 of at most 3:

Invoke the `walk` skill with the Skill tool, args `--gate <branch>`. It ends with `walk: PASS`, `walk: FAIL <n>` or `walk: error`, then its `gap:` and `note:` lines. Under `--row`, log the verdict line and its `gap:` lines as `tasklog event <plan> <code> note -`, prefixed `walk N/3`, so a resumed session knows the count.

- `walk: PASS`: each `note:` line becomes a `Your calls` line, `walk: <note>`. Go to step 5.
- `walk: FAIL` on walk 1 or 2: print `walk reloop N/2: <n> gaps`. Fix each `gap:` line in `"$worktree"` as step 4 fixes a finding - as a class, in the layer `Best:` names, with the test that fails without it - commit, and run step 4's review loop again from round 1 with a fresh 10-round cap, without the pre-review, ponytail and outside-diff subagents, which grade round 1 alone. When it passes, walk again.
- `walk: FAIL` on walk 3, or `walk: error`: stop. Each open `gap:` line, or the error, is a `Your calls` line, `walk: <line>`, and step 5 does not push.

## 5. Hand off

Before Ship pushes or prints the block below, write the PR body with the Write tool to Check step 7's `<body-file>`. The body ends with `Minor findings` when the passing review listed any - each `path:line - defect` as the report gives it - then `Disputed findings` when step 4 judged any wrong - every `disputed:` line of the row's `tasklog brief`, earlier sessions' among them - and `Closes #N` when it finishes an issue. It never mentions conflicts, their resolution, or the rebase or merge: integration is plumbing, not the change. Every `gh pr create` reads it with `--body-file`: finding text carries apostrophes and backticks that a quoted `--body` breaks on.

No fetch, no second rebase or merge and no re-review: push the branch as reviewed, even when `<default>` has moved since step 3a.

- `git -C <worktree> push -u origin <branch>`, then `cd <worktree> && gh pr create --title '<title>' --body-file <body-file>`. Literal paths. Single-quote the title; one with an apostrophe goes in double quotes and carries no `$` or backtick. No `--draft`: a draft is the human's call, and CI may run nothing on one.
- Go on to step 6 with the URL `gh pr create` printed.

Do not push when the loop stopped with findings open (round 10, or every finding judged wrong), a `NEW RED` stands, step 3a or step 4a stopped, or the gate or pre-push refuses. Print Check step 7's `Your calls` block, then the block below for the human, placeholders filled, and nothing else - no smell line, no summary. The human pastes it into a shell that sits in some other directory and has no `$worktree`, so every path is a literal absolute path and the block opens with `cd`.

```
cd <worktree>
git push -u origin <branch>
gh pr create --title '<title>' --body-file <body-file>
```

When Orient step 2b printed a plan, or the caller named a tasklog plan and code, record this task's status as the last write before printing: `tasklog state <plan> <code> <state> --branch <branch> --head <sha>`, plus `--pr <N>` when Ship opened one. `<state>` is `ready` after its `0`, `merged` or `dropped` after its `4` as GitHub says, `blocked` when the work stopped, and `review` otherwise. Then `tasklog event <plan> <code> handoff -` with the PR URL, step 6's verdict or why it stopped, and the `Your calls` block on stdin.

`<default>` and `<default-checkout>` are as `SKILL.md` defines them, and `<title>` as Check step 7 does. When step 1 carried uncommitted work over, the block's second line is the Worktree section's restore and clean line. A PR that finishes an issue ends its body with `Closes #N`.

## 6. Wait for green

The PR is green when every check has passed or skipped and GitHub would let it squash-merge. Claude never runs `gh pr merge`: the human merges, from the command the `0 ready` bullet prints.

Round 1 of at most 5. Run `pr-wait <url>` in the background and wait for it; CI takes minutes to an hour, and the background run re-invokes the session when it exits. End the waiting turn with `waiting for CI: <url>`, the URL mid-line: a URL alone on its line is the hand-off. `pr-wait` prints a line each time the check counts change, then one verdict line, and exits - on the first red, a conflict or a failed check, without waiting for the other checks:

- `0 ready`, on a PR whose `gh pr view <url> --json author -q .author.login` equals `gh api user -q .login`: read the head with `gh pr view <url> --json headRefOid -q .headRefOid`, then hand off. Print the PR URL alone on its line, then `ready`, then Check step 7's `Your calls` block, then the merge command for the human, the full sha typed literally:

  ```
  gh pr merge <url> --squash --match-head-commit <sha>
  ```

  Then step 3a's `integrated against local` line when its pull failed, and, when step 1 carried work over, the restore and clean line from step 5. Once the human says it merged, `tasklog state <plan> <code> merged --pr <N>`.
- `0 ready` on anyone else's PR, or `ready, awaiting approval`: hand off as the bullet above does, without the merge command.
- `1 failed`: it lists each failed check with its link. Read why before touching code: `gh run view --job <job-id> --log-failed`, the job id being the number after `/job/` in the link. A review bot's check carries its findings in that log or in `gh pr view <url> --comments`. Then:
  - A failure this diff did not cause - a runner, network or registry error, or a test the default branch's latest run of that workflow also fails (`gh run list --branch <default> --workflow '<workflow>' --limit 3`): no code change. A run still in progress cannot be rerun: `gh run watch <run-id>` in the background first. Then `gh run rerun <run-id> --failed`, and the next round. The same check failing again in the next round is treated as this diff's.
  - Otherwise each failure is a finding: fix it in `"$worktree"` as a class, with its test, as step 4 does. Then rerun Check step 2's commands, with the fix's related tests in place of the diff's: the tests the failed check reported, the test files the fix touched and those covering the source it touched; print `ci-fix tests: <files> - <why>`. Commit, and rerun step 4's review loop on the new diff.
- `2 conflict` or `2 behind`: the default branch moved. `git -C <default-checkout> pull --ff-only`, then `git -C <worktree> merge <default>` - the branch is pushed, so never a rebase - then resolve conflicts and test as step 3a does, and run step 4's review loop. `gh pr update-branch` is denied; the merge is local.
- `3 blocked`: GitHub refuses the merge for a reason CI cannot fix - a required check that never reported, a ruleset condition, squash merge disabled. Hand off: the PR URL alone on its line, then the verdict and the output of `gh pr checks <url> --required`.
- `4 closed`: someone merged or closed it. Print the URL and the verdict; nothing else runs.
- `5 timeout`: it lists the pending checks. Start the next round without a push; a second timeout hands off as `3` does.

After a fix, conflict or merge: `git -C <worktree> push`, a fast-forward of the branch the PR tracks, then the next round. Do not push when step 4 stopped with findings open or a `NEW RED` stands; hand off as `3` does, with the open findings. When a later round judged a finding wrong, rewrite `<body-file>` with it and `gh pr edit <url> --body-file <body-file>`.

After round 5 without a `0`, hand off as `3` does, listing each check still failing as `check - cause`.
