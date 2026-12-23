---
name: ftl
description: "Follow the leader: work in a repo someone else owns by its rules file, docs, CI and the lead's own commits, read at run time. `/ftl <task>` orients - enters a worktree when on the default branch or a detached HEAD, reads only the docs sections the task touches, and finds the changelog format and the commands CI runs. `/ftl` alone is the pre-handoff checklist and prints the push and gh commands for the human. `/ftl ship` commits, rebases or merges the default branch resolving conflicts, loops `claude-review` until it passes, pushes, opens a PR, fixes CI until GitHub allows the squash merge, then prints the merge command. `/ftl <task> --ship` does all of it in one go. Push and gh run only in ship. e.g. /ftl \"fix the logout redirect #301\", /ftl, /ftl ship, /ftl \"task\" --ship, /ftl --row fan-a1b2 T3 --ship, /ftl ship --walk, /ftl --help."
allowed-tools: Bash(${CLAUDE_SKILL_DIR}/load.py:*)
---

## Help

If `$ARGUMENTS` is exactly `--help`, `help`, or `-h`, print the block of `help.md` verbatim - under Mode files at the end of this skill, or read from `${CLAUDE_SKILL_DIR}/help.md` when it is not there - and **stop - do not execute the skill**.

---

Run from the repo root. Every step prints the line that shows its result, so the next step can rely on what is on screen. `$ARGUMENTS` starting `--row <plan> <code>` names a tasklog row as the task (§ 2b Row), and what follows is read as below: `--ship` runs Task to PR, `ship` runs Ship, nothing runs Orient. Otherwise, `$ARGUMENTS` of exactly `ship`, or the retired `ship --integrate`, runs Ship; empty runs Check; anything else ending in ` --ship` runs Task to PR with the rest as the task; anything else is the task for Orient. A trailing ` --walk` on a ship mode is read off first and turns on Ship step 4a, the walk gate.

The modes past Orient live in files beside this one, in `${CLAUDE_SKILL_DIR}`. `load.py` prints the files the session's mode needs under Mode files at the end of this skill, from the mode `ftl-mode.sh` recorded, never from the arguments. A file the mode needs that is not printed there - the hook was off, or the mode changed - is read whole, from line 1, with the Read tool, one file per call, before the mode's first step. So is one printed there only as a preview (`Output too large`). Then print `ftl files: <files>`:

- Help: `help.md`.
- Orient: none.
- Check: `check.md`.
- Ship and Task to PR: `check.md` and `ship.md`.

A hook denies `git commit` in an `/ftl` session until `check.md` is read, and `claude-review`, `git push` and `gh pr create` in a ship mode until `ship.md` is too.

`<default>` is `git symbolic-ref --short refs/remotes/origin/HEAD` with the `origin/` dropped; `<default-checkout>` is the path `git worktree list` shows for it.

# Worktree

Orient step 0 and Ship step 1 run this.

- `worktree=$(git rev-parse --show-toplevel)` and `branch=$(git branch --show-current)`. Print both.
- Empty `branch` (detached HEAD) or `main`/`master`: create the worktree.
  - `name`: a 2-4 word kebab-case slug of the change in the diff, with no tasklog code in it (§ 5). Print it. `<parent>` is the repo's parent directory when it lies inside the session's working directories - the launch directory plus `permissions.additionalDirectories`, as the environment lists them - and `~/Developments/worktrees`, spelled as an absolute path, otherwise. `name` already a branch or `<parent>/<repo>-<name>` already exists: stop and ask.
  - `git worktree add -b <name> <parent>/<repo>-<name> HEAD`. `worktree` is that absolute path; `branch` is `name`.
  - Uncommitted work in the original checkout: carry it over, tracked then untracked - `git diff --binary HEAD | git -C "$worktree" apply --index`, then `git ls-files -z -o --exclude-standard | rsync -a --from0 --files-from=- ./ "$worktree"/`. Either fails: stop, and leave both checkouts as they are.
  - Never clean the original checkout. Its copy of the changes stays; the hand-off tells the human to discard it once the worktree is verified, with the restore and clean line: `git -C <original-checkout> restore --staged --worktree . && git -C <original-checkout> clean -fd`. It discards work, so it stays the human's.
- `git worktree list`: if `branch` is checked out at another path, that path is `worktree`. One checkout holds the files, the commits and the review.
- `worktree` differs from the session cwd: `cd <worktree>`, literal path, without asking the human; entering is part of Ship, not a decision. Then run `pwd` in a separate call and print it. The harness keeps a `cd` only inside the session's working directories - the launch directory plus `permissions.additionalDirectories` - and resets it after the call otherwise; inside them, Edit and Write on `worktree` run without a prompt too. `pwd` is not `worktree`: the `cd` was reset, because an existing worktree sits outside them; carry on without it, every command below names `worktree` by `-C` or an absolute path. Never call `EnterWorktree` or `ExitWorktree`: settings deny both.
- From here every command is still `git -C "$worktree" …` and `claude-review -C "$worktree" …`. No bare `git`: if the cwd drifts, `-C` keeps each command on the right checkout.

# Orient - `/ftl <task>`

## 0. Worktree

A task that changes files - a fix, a feature, a refactor, a doc edit - runs the Worktree section above before anything else, naming the worktree from the task, since there is no diff yet. The rest of Orient, and the build, run in `worktree`. When it carries uncommitted work over, print its restore and clean line for the human now: the worktree holds the work, and a later hand-off may not know it was carried.

A question, an investigation or a review that edits nothing stays in the current checkout. One that turns into an edit runs this step before its first edit.

## 1. Rules

Read `AGENTS.md`, `CLAUDE.md`, and `CONTRIBUTING.md`, whichever exist. A repo rule beats this skill, with one exception the human has accepted: a rule that says to read every doc is met by the index in step 2 plus the sections it selects.

## 2. Docs index

```
grep -rIn -E '^#{1,3} ' README.md docs/ 2>/dev/null
grep -rIL -E '^#{1,3} ' docs/ 2>/dev/null
```

The first walks every file in docs/ and its subdirectories, skipping binaries. The second lists the text files there with no `#` heading (`.rst`, `.txt`, specs); judge those by path. The index is a few percent of the docs' size. Then:

- If a doc opens with a table mapping docs to subsystems, read the table.
- Select the docs whose headings or table rows name the task's nouns or the paths it will touch. Read a selected section from its heading line to the line before the next heading of the same or higher level, with `sed -n '<from>,<to>p'`. Read a whole doc only when most of its headings match.
- Print the sections read, `file:from-to`, one per line. The checklist reuses the index against the touched files.

## 2a. Traps

What the reviewer will find, found first. Each list is printed:

- Past findings on the paths the task will touch, the latest six per file. `<main-checkout>` is `common=$(git rev-parse --path-format=absolute --git-common-dir)` then `${common%/.git}`, the path the ledger files a worktree's reviews under. `no reviews match`, or no lines: none recorded.

  ```
  claude-review-stats --json --repo <main-checkout> | jq -r '(.runs | map({(.id): .ts}) | add) as $ts | [.findings[] | select(.path | IN($ARGS.positional[]))] | group_by(.path)[] | sort_by($ts[.run]) | .[-6:][] | "\(.path):\(.line // "?") \(.severity) - \(.text)"' --args <path>...
  ```

- Edge cases: the inputs and states the change meets - empty, one, many, equal values, the boundary, the error path, records written before the change (imported, legacy, missing the new field), what the change leaves for its own next run (a hash, cache or marker the second invocation reads back), and for UI both color schemes, RTL, phone width (a control the phone hides, a layout that folds), a prop the owner holds and does not update on the callback, no columns or no items shown, keyboard focus that starts on a container no Tab stop names (a dialog pane, a menu root), and a record in a pending vendor state (held, scheduled for deletion). Each one gets a test, or a line saying why it cannot occur; in a repo with no tests, a line saying how the change handles it. The build repeats none of the past findings.
- Invariants: a change to a route, a stored record, a vendor call or a test answers each question that applies with a test, or with a line saying why it does not apply.
  - A write route: can the caller write what they cannot read? The write applies the read path's own predicate, and a route that changes a credential, an email or a second factor names what a copied token can do there.
  - An error message: which sinks show this text? Trace each one. Vendor and internal text reaches staff alone, and a test asserts the customer's copy lacks it.
  - A vendor write: how does a retry recognize its own write? A test loses the reply, retries, and the retry finishes.
  - A hold, lock or pending state: which background loops ignore it? `git grep` every actor that writes the record, and release only the hold that was taken.
  - A check on one door: does every door to the same write carry it - customer and staff route, API and CLI, create and edit?
  - A deleted or rewritten test, or a check replaced by another: what did it guard, and which test guards that now?
  - A list, count or filter option: is it computed from the visible page? What describes the whole set comes from the server.
  - A rule that admits - a firewall or security-group rule, an allowlist, a CORS origin, a role grant: what else does it admit? A test names one source outside the intended set and asserts it is refused.
- Consumers: `git grep -n -w` each fixture, class, prop, route and option the change adds, renames or removes, and each exported name whose caller it removes, across specs, CI sweeps and workflows as well as source. Each hit is a case on the list: the spec that still clicks the old control, the sweep that fails on a new console warning, the caller that passes the removed variant. An export left with no caller is deleted in the same commit.
- Platform values: a computed style, a DOM readback or a tool's output that the change or its test relies on is printed from the runner's own engine first - one test line or `node -e` - and the assertion copies what was printed. jsdom, Chrome and a CLI each disagree with memory.

## 2b. Plan

A plan of record lives outside the repo, and the task or a loaded memory names its path. Read that file's section for this task and nothing else; never list or glob `~/.claude/plans/`, which holds every repo's plans. Print `plan: <path>`, or `plan: none` when nothing names one.

The task's status lives in `tasklog`, not in the plan file, so concurrent sessions append rows instead of rewriting one file. `<plan>` is the plan's slug and `<code>` the task's code in it, such as `P5`. When `tasklog plan list all` has no row for the plan, `tasklog plan add <plan> --path <path>`; a plan listed with no path gets `tasklog plan set <plan> --path <path>`. Then `tasklog brief <plan> <code>` prints the task's plan section, state, row brief, latest progress, every call and note, the plan's decisions, its last events and the repo's flakes. `tasklog state` refuses (exit 1) a row with no plan file, no `ref` matching one heading, or no row brief. A new row gets its brief first (`tasklog event <plan> <code> brief -`, as `/fan`'s § State words one) and `--ref '<the section's heading>'` on the first `state`. An existing row that `tasklog gaps <plan>` lists is never filled in after the fact: say what it lacks and stop; it can still close as `merged` or `dropped`. A change records `tasklog state <plan> <code> building --branch <branch> --worktree <worktree>` once step 0 has made the worktree, and the hand-offs record the rest with `tasklog state` and `tasklog event <plan> <code> <kind> -`. A text argument is always `-`, the text on stdin, so quotes never pass through the shell. When `tasklog` exits 2, no log owns this repo's origin: the hand-offs update the plan file's Status section instead.

The row is the run's memory: a session can end at any tool call, and the next one reads `tasklog brief <plan> <code>` and none of this chat. Log each of these the moment it exists, one event each, before the next step:

- `tasklog event <plan> <code> call -`: a `Your calls` line (Check step 7 lists them), and a review finding judged wrong, as `disputed: <path:line> - <defect> - <reason>`.
- `tasklog event <plan> <code> note -`: an answer or ruling from the human, as `<who>: <what they said> - <what it settles or rules out>`, and a fact that cost a failed attempt - an unreachable host, the source a value came from, a trap. A ruling that binds the plan's other rows is `tasklog decide <plan> - --by <who>` instead.

A `progress` event is the state of play alone, four labelled lines (`done:`, `next:`, `stopped at:`, `open:`); tasklog refuses one missing a label. `brief` prints only the latest, so each is whole without the one before.

A memory holds the pointer to the plan and the human's decisions, and changes only on a new decision; status never goes in a memory, since two copies drift.

**Row** - `--row <plan> <code>`. The row already exists, planned and briefed; this run never writes its ref or brief.

- `tasklog gaps <plan>` lists the code, or `tasklog brief <plan> <code>` prints `No row yet.`: stop, naming what is missing.
- Otherwise print `tasklog brief <plan> <code>` in a call that prints nothing else; if its output is cut, read the saved file with the Read tool. Its plan section and brief are the task, with the latest progress as the resume point; `plan:` is the file it names.
- `owns` is the write scope: write only inside its globs. A change needed outside them is a stop, not an edit. Before Ship's push, `git -C "$worktree" diff --name-only origin/HEAD...HEAD`; a file outside `owns` stops the push.
- The branch is the row's `branch` when it has one; a worktree already on it is `worktree`. The row's `issue`, when set, is the issue the PR finishes; with none, the PR names no issue.
- No human may be at this pane. Every stop - a question, a decision the build cannot make, a scope breach, a `NEW RED`, a refused `tasklog state` - writes `tasklog state <plan> <code> blocked`, then `tasklog event <plan> <code> blocked -` with the question or the reason on stdin, then waits; the answer arrives here and is logged as a `note`, and the work resumes with `tasklog state <plan> <code> building`.
- At 25% of the context window, wind down; at 30%, read `tasklog brief <plan> <code>`, log every call, answer and fact of this session it lacks, write `tasklog event <plan> <code> progress -` (`done:`, `next:`, `stopped at:`, `open:`) and stop as above with `context ceiling`. A fresh `/ftl --row <plan> <code> --ship` resumes from it.

## 3. Lead, changelog and commands

Find the lead: `git shortlog -sn --no-merges HEAD | head -3`, the first name that is not `git config user.name` - the lead is never the human. Then:

| Measure | Command | Record |
| --- | --- | --- |
| changelog | `ls changelog.d`; `cat changelog.d/README.md`; `sed -n '1,30p' CHANGELOG.md`; `grep -oE '^- (fix\()?[a-z]+' CHANGELOG.md \| sort \| uniq -c \| sort -rn` | fragment directory and its spec, or its absence; line shape, scopes in use |
| done | the rules file's commands, plus every command a pull-request job in `.github/workflows/*.yml` runs - read the files, since one `run: \|` block holds several - minus installs, deploys and publishes; with neither, `package.json` scripts or `Makefile` targets | the commands the checklist will run: a CI job the rules file leaves out still runs before the first review |

## 4. State

`git status --short`, `git branch --show-current`, `git fetch origin`, then `git log --oneline HEAD..origin/HEAD`. If `origin/HEAD` is unset, run `git remote set-head origin -a` first.

If the log prints anything the branch is behind. Say by how many commits, and name the files both sides touch (`git diff --name-only HEAD...origin/HEAD` against `git diff --name-only origin/HEAD...HEAD`): those are where a rebase will conflict. Then recommend one, with its consequence:

- Behind only in files this branch does not touch: nothing now; rebase before the PR.
- Unpushed branch: `git pull --ff-only` in the checkout holding the default branch, then `git rebase <default>` here. New shas, nothing else changes. Re-run the checkers after, because the rules move.
- Pushed, not yet reviewed: the same, then a `--force-with-lease` push from the human's own terminal. The pre-push hook denies a non-fast-forward push from Claude.
- Pushed and under review: `git merge <default>` instead, so review comments stay anchored to their shas. The squash merge drops the merge commit.

Run the chosen local commands. A force push is the human's: print it and wait.

## 5. The human's rules

These win over the lead's habits.

- Run local git writes yourself - `fetch`, `switch`, `branch`, `worktree add`, `stash`, `add`, `commit`, `pull --ff-only`, a local `rebase` or `merge` - and let the write gate allow, ask or deny. Never print one for the human to run. `push` and `gh` run only in Ship (`git push -u origin <branch>`, `gh pr create`, and Ship step 6's pushes); everywhere else, and for any force push, print the command for the human.
- A question you hold a recommendation for is not asked: take the recommendation, carry on, and name it in the hand-off as `took: <choice> - <why>`, so the human can reverse it. Ask only when no option is clearly better, when the choice is an amount the Visual work rules (`~/.claude/rules/visual.md`, when that file exists) leave to the human, or when the next rule says to.
- Before editing an existing test, `git blame` its lines. Each edit is a hand-off line, `test changed: <path:line> - <why>`. Adding a test never asks.
  - A test that gates accessibility, security or data integrity, whoever wrote it: stop before the edit, name the test, what it pins and why the change breaks it, and ask, even with a recommendation.
  - The lead's: presume the test is right and the change is wrong. Change the code first. Edit, loosen or delete the test only after printing all four, each with its evidence; one that is missing or in doubt is a stop, as above.
    1. What it pins and why the lead wrote it: `git show` the commit that added the lines, and read its issue or PR and the owning doc. A reason you cannot find is in doubt.
    2. The sentence of the task, brief or ruling that asks for behavior the test forbids. A test that is red, flaky or in the way is no such sentence, and neither is a review finding.
    3. The code changes tried or ruled out that would satisfy both, and why each fails.
    4. What the edited test still catches: the smallest edit, as strict as before on everything the task does not change. Whatever it stops catching is named, and a deletion needs the behavior itself gone.

    Its hand-off line is `test changed: <path:line> - lead's, <sha> - pinned <what> - <why> - no longer catches <what, or nothing>`.
  - Any other test the change contradicts is edited without asking.
- Stage named paths, from `git status --short`. Never `git add -A`, `git add .` or `commit -a`.
- No `Co-authored-by` and no `Claude-Session` trailer.
- A tasklog code (`T1`, `L4`) or plan slug is private: never in a branch, worktree, commit, changelog fragment or its file name, or PR. A branch that already carries one keeps its name.
- API work, and ops on the hosts that run the repo's service, goes the way the lead would take it. Before choosing a solution, find how the lead handled the nearest case - `git log --author='<lead>' -S`/`-G` on the touched paths, their scripts and runbooks - and lean toward that over one of your own, as long as it adds no bug. Where the lead's way would produce a bug, take the correct fix and name it in the hand-off as `diverged from lead: <what> - <the bug>`.
- Repo-tracked Claude config (`.claude/`, `CLAUDE.md`, skills) is the lead's decision. Tooling lives in `~/.claude/` and the untracked `.claude/settings.local.json`.
- An expected value for a computed style, DOM default or runtime-specific output comes from a run in the runtime the test uses - jsdom through `node -e`, a browser through a Playwright `evaluate` - never from memory. The hand-off names the run.
- A runbook is unverified until you have run it. Run a procedure against dev before extending it, and frame the change as "run against dev on <date>, here is what changed".
- Work lands as a PR. An issue writeup gets absorbed into the lead's commits; a PR gets reviewed and stays attributable.

## 6. Approach

A task that changes behavior runs the approach panel (`${CLAUDE_SKILL_DIR}/../shared/panel.md`) before its first edit; any other prints `approach: skipped - <why>`. The table's middle column is `Brief` under `--row` and `Task as asked` otherwise. Print the voices, the table and the `Best:` line, and save them, unedited, to `~/.claude/review-ledger/prereview/<repo>-<branch>-panel.md` - `<repo>` the basename of step 2a's `<main-checkout>`, `<branch>` with each `/` as `-` - to be graded later against the round-1 findings the ledger records for the branch and the gaps a `/walk` of it lists. Then:

- No row, or a row whose brief takes `Best`: build `Best`.
- A row whose brief differs: the brief is settled. A High gap stops as § 2b Row's stops do, the table as the question; any other is built the brief's way.
- Each suggestion left unbuilt is a `Your calls` line, `approach: <voices> would <what> - not taken: <why>`.

# Task to PR - `/ftl <task> --ship`

For a task that needs no steer. One command from task to a PR whose CI is green.

1. Orient steps 0, 1, 2, 2a, 2b, 3, 5 and 6 for the task. Skip step 4: Ship fetches and integrates, so nothing is printed for the human and nothing waits. Step 0's restore and clean line waits for Ship step 5, which prints it.
2. Build the task in `worktree` against Orient step 2a's traps. When the task leaves a decision open - scope it does not settle, an amount under the Visual work rules (variants or a slider page), a choice between two behaviors - take the recommendation when you hold one, as Orient step 5 says; otherwise stop with one question or the variants. After the answer, carry on from here; no second command.
3. Ship from step 2.

# Mode files

!`"${CLAUDE_SKILL_DIR}/load.py" ${CLAUDE_SESSION_ID} help.md`

!`"${CLAUDE_SKILL_DIR}/load.py" ${CLAUDE_SESSION_ID} check.md`

!`"${CLAUDE_SKILL_DIR}/load.py" ${CLAUDE_SESSION_ID} ship.md`
