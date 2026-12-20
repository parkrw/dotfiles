<!-- ftl-mode-file: help.md -->

```
/ftl - follow the leader: work the way the repo's lead does

  Derives the conventions from the repo you are in: rules file, docs index,
  CI, the lead's commits. Runs local git writes itself, as the write
  gate allows. Push and gh pr create run only in ship.
  Claude never merges: a green PR ends with the merge command
  printed for you.

  Workflows
    simple task:   /ftl "<task>" --ship          -> PR, CI green, merge command
    steered task:  /ftl "<task>", build together,
                   then /ftl ship                 -> PR, CI green, merge command

  /ftl <task>     orient: worktree for a change (created on
                   main/detached, then entered), index docs/ by
                   heading, read the sections the task touches, list
                   past review findings, edge cases and invariants,
                   read the plan the task or a memory names, measure
                   the lead's conventions, print state, then set
                   how the leads and a senior team would solve
                   it against the task in a table and pick
  /ftl            pre-handoff checklist on the staged diff (falls back to
                   the working tree), commit, then push and gh pr create
                   for the human
  /ftl ship       worktree (created on main/detached), fetch, check,
                   commit, integrate the default branch (pull
                   --ff-only, then rebase if unpushed or merge if
                   pushed), resolve conflicts, run the tests the
                   integration could break, a Sonnet pre-review of
                   the diff (past findings, edge cases, invariants)
                   beside a separate ponytail-review subagent whose
                   report is saved for grading, then
                   claude-review (opus, xhigh)
                   in a loop - run each runtime proof's test,
                   fix each finding it does not refute as a class,
                   rerun the checks and the fix's related tests,
                   commit, re-review - until a PASS, which minors
                   alone allow and the PR body lists; only tests
                   related to the diff run, never the full
                   suite, which CI runs on the push;
                   then push and open a PR ready for review, even
                   if the default branch moved during the review;
                   then wait for CI and the merge state, fixing
                   failures, conflicts and a stale branch, then
                   print the squash-merge command for you to run
  /ftl <task> --ship
                  orient, build, then ship; stops only
                   for a decision the build cannot make alone
  ... --walk      on any ship form: once the review loop passes,
                   /walk --gate sets the branch against the
                   approach panel's Best; a Med or High gap the
                   branch caused is fixed and the review loop
                   reruns; at most 3 walks before the PR opens
  /ftl --row <plan> <code> [--ship | ship]
                  the task is that tasklog row: its plan section
                   and brief; writes stay inside its owns; every
                   stop is logged to the row
  /ftl --help     show this help
```
