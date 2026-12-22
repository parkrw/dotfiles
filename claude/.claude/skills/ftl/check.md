# Check - `/ftl`

Every item is pass or fail with the output line that shows it. Do not hand off with an open item: fix it, or name it as left out and why.

## 1. Shape

- `git status --short` and `git diff --cached --stat`. The diff is one behavior. A second behavior is a second PR.
- If the repo keeps a CHANGELOG, write its fragment first (section 5). If the line cannot say what a customer or staffer now gets, the change is not shaped yet.
- An adjacent smell becomes one line at the end of the handoff.
- `git fetch origin`, then `git log --oneline HEAD..origin/HEAD`. Output means the branch is behind: apply Orient step 4.

## 2. Definition of done

Run the commands from Orient step 3, from the repo root, each with its pass line, except any that runs a whole test suite - a root `npm test`, a workspace's whole `test` script, the whole e2e project. No session runs the full suite; CI runs it on the push. Then:

- Run only the tests directly related to the diff: the test files it adds or changes, plus the test files that import or name each changed source file (grep the test tree for its module path and basename). Add the repo's gate tests: test files that read source by path instead of importing it (`git grep -l -E "readFileSync|readdirSync|from '\./repo\.js'" -- '*.test.*'`), kept when the directory they scan holds a path the diff touches; the import grep never selects them. Print `related tests: <files> - <why>` and `gate tests: <files>`, or `related tests: none - <why>` when no test touches the change. Run them with the repo's runner for those files, passing the files, as `suite <runner> <files>`, in the background, and wait for it. `suite` holds one of a few machine-wide slots, so parallel sessions take turns instead of loading the machine into timeouts. It ends with `suite: exit X, N new, M known, waited Ws`, after one `NEW RED` or `KNOWN RED` line per failing test id:
  - `KNOWN RED`: a registered flake, seen again. Its line ends with the sighting count. Report it with the summary line, as `flake again (seen N): <test id>`, and do not chase it: a repeat is a suspected ordering or timing bug in the test or the code under it, for the human to file.
  - `NEW RED`: rerun that test id alone, at once. It passes alone, and the diff touches neither the test file nor a file it imports: record it, `tasklog flake add '<test id>' '<test file>; passes alone; <date>'`, carry on, and the hand-off says `flake recorded: <test id>`. Otherwise the work stops - no review, no push - and the hand-off reports its test id and the summary line. A red this diff caused is fixed as a finding, and the related tests run again; one it did not cause waits for the human.
  - The run passes on exit 0, or on a non-zero exit whose output shows no failure but its `KNOWN RED` ids. A failure `suite` did not list - a coverage threshold, an unhandled error, a runner whose failures it cannot parse - counts as a `NEW RED`.
- `git diff --cached | grep -nE '^\+.*\.(skip|only)\('` prints nothing.
- `git diff --cached -U0 | grep -nE '^-\s*(test|it|describe)\('` and `git diff --cached --diff-filter=D --name-only -- '*test*'`. Each hit gets a hand-off line, `test removed: <name> - replaced by <test>` or `test removed: <name> - behavior removed: <what>`; a hit with neither is restored. A deleted test file that ran a script (a bench, a CLI) counts the same.
- A bug fix carries a test that failed before the fix. Name the test.
- A new or edited test whose expected outcome is a failure a customer or operator would report - a job left stuck, vendor or internal text in a customer field, a write allowed to a caller who cannot read the record, a retry that never finishes - gets a hand-off line, `pinned: <test name> - <what it accepts>`, for the human to confirm or overturn.
- Give that `suite` run `--shuffled`: after a green pass it reruns a vitest command once more with `--sequence.shuffle --maxWorkers=2`. A red there is a test that passes only in file order or only on an idle machine, fixed as a finding.
- Before a test file defines a helper - a fake response, a picker, a press, a store builder - `git grep` the test tree and the shared test package for one that does the same, and import it. A local copy a second file needs moves to the shared package.
- A query inside an awaited container is awaited too: after `await findBy*` for a table or a dialog, its rows and controls are read with `findBy*`.
- A helper the diff extracts, exports or starts calling replaces every hand-rolled copy: `git grep` the expression it replaces - the literal list, the inline ternary, the repeated call - and convert each hit, or give it a hand-off line saying why it differs.
- A fix to one member of a class - one route of a kind, one switch, one caller of a check - lists the class first: `git grep` the siblings and print `class: <members>`. Each sibling gets the fix, or a line saying why it needs none.
- Where a touched workspace has a `test:coverage` script, run it on the related test files only, with a JSON report - vitest: `--coverage.reporter=json --coverage.reportsDirectory=<scratch>/cov-<workspace>`; c8: `--reporter=json --reports-dir=<scratch>/cov-<workspace>`; nyc: `--reporter=json --report-dir=<scratch>/cov-<workspace>` - and `diff-uncovered origin/<default> <scratch>/cov-*/coverage-final.json` prints only its count line. It judges committed, staged and unstaged lines alike, so run it before the commit. Each `path:line` it prints is an added line no test executed: it gets a test, or a hand-off line saying why it cannot execute. Each `path:line branch` is an added line holding a branch arm no test took: it gets a test that takes that arm, or a hand-off line saying why the arm cannot be taken. A `no report covers:` line names changed source no report saw: take a report for its workspace, or write a hand-off line naming the file and why it has none.
- Where the repo commits generated output - a manifest, a hash file, a built sheet - rerun its generator after the last edit. `git status --short` then lists nothing new, or the file it rewrote joins this commit.
- If the rules file demands a spelling, `git diff --cached | grep -nE '^\+.*\b(licence|colour|behaviour|organis|initialis|centre|cancelled|catalogue|analyse|favour|honour)'` prints nothing for US spelling. A mechanical checker rarely covers spelling; this grep is the spot check.
- If the rules file names a running stack you may restart, restart it and read its log. Paste anything that is not a clean boot.
- If the repo has end-to-end tests (the directory the e2e command from Orient step 3 runs), grep them for every class, role name, label text, test id and option the diff renames, removes or restyles. Each hit is a spec to update on this branch, though it sits outside the diff. Grep them too for each accessible name, label and role name the diff adds: a spec that already locates that name now matches two elements. Then, when the diff touches UI source or an API route, run the e2e specs the grep hit and those that drive the touched pages or routes - never the whole e2e project - in the project CI runs without live vendors, as `suite <command> <specs>`, before review round 1; a failure is a `NEW RED`. A grep finds a renamed selector, not a changed status code or a hidden list.

## 3. Docs

`git diff --cached --name-only`. Where the docs index maps code to its owning doc (a table with a column like `Code it owns`), find the owning row for each touched source path, read the sections of that doc and of the docs its row says to also read that describe the changed behavior, and quote each sentence the diff falsifies, a negative one ("X reports no Y") included, though it names no identifier. Each quoted sentence changes in the same commit. Print `owning docs: <doc> for <path>`.

Then grep the docs index (Orient step 2) for each touched module's name and for the behavior's nouns. A doc that describes the changed behavior and does not reflect the change fails. An endpoint change updates the API reference if the repo has one.

Then grep the body of every doc, `git grep -n -w -e '<name>' -- '*.md'`, for each prop, class, component, flag and function name the diff adds, renames or removes. A doc line that names one is a second statement of the fact and moves in the same commit.

A doc line this diff adds states the rule, not the list of callers or cases that follow it: a list goes stale the next time a caller changes. An existing list that has to change is rebuilt from a grep of the callers, not from memory.

A line this diff adds to a doc that says every, each, all, always, never, only, no or none claims every case the code meets: `git diff --cached -U0 -- '*.md' | grep -inE '^\+.*\b(every|each|all|always|never|only|no|none)\b'`. Each hit prints `doc claim: <path:line> - <file:line>`, the code line that holds the claim in every case. Code that holds it only under a condition - one item listed, a platform that cannot mount, a reader without the right - gets the condition named in the sentence instead.

## 4. Code and prose spot check

- No comment in source except a tool directive (`eslint-disable`, `@ts-`, `prettier-ignore`) and what the repo's rules file requires. A test comment adds only the mechanism, or what breaks without it. A behavior claim becomes a test; a road not taken goes in the owning doc.
- Match the surrounding code's construction style: how classes hide state, how collaborators are injected, where wired objects come from.
- No new dependency. Adding a package is a design decision to raise with the lead before the PR.
- Tests match the neighboring files' runner and fixtures. A test name is a behavior sentence. Assert outcomes; asserting call shape tests the test.
- If the repo has a prose checker, run it. Fix its notes in touched lines even when they do not fail.

## 5. Changelog

Never edit `CHANGELOG.md`. The entry is one new fragment file in `changelog.d/`, named and shaped the way `changelog.d/README.md` says; its line follows the shape measured in Orient step 3: prefix, scope, issue reference. The line says what the reader can now do or rely on. A scope that is not in the count needs a reason.

A repo with `CHANGELOG.md` and no fragment tooling gets it set up first, as its own commit ahead of the change: a README spec, an assemble script that folds the fragments into a dated section at release and deletes them, a guard that fails a PR whose `CHANGELOG.md` differs from what assemble writes, and tests for both, in the repo's own language and runner with no new dependency. The hand-off names that commit so the lead can split it out.

## 6. Commit subject

- Subject: the case, length and prefix of `git log --no-merges --format=%s -10 origin/HEAD`. It states what the reader can now rely on. The PR body closes the issue.
- No commit body.
- If CI judges the PR description, write the PR body under the repo's prose rules.
- No `Co-authored-by`, no `Claude-Session`.

## 7. Hand off

Run the local half yourself: `git switch -c <branch>` when on the default branch, `<branch>` a 2-4 word kebab-case slug of the change, then `git add <path>... && git commit -m '<subject>'`. A subject with an apostrophe goes in double quotes and carries no `$` or backtick. Write the PR body to `<body-file>` and take `<title>`, both defined below, then print the remote half for the human, placeholders filled in:

```
git push -u origin <branch>
gh pr create --title '<title>' --body-file <body-file>
```

When Orient step 2b printed a plan, record this task's status before printing: `tasklog state <plan> <code> <state> --branch <branch> --head <sha>`, `<state>` being `blocked` when a `NEW RED` stopped the work and `building` otherwise.

`<body-file>` is `ftl-pr-body-<repo>-<branch-slug>.md` in the session's scratchpad directory, or in `$TMPDIR` when the session has none. It sits outside the tree and outside `.git`; `<branch-slug>` is `<branch>` with each `/` as `-`, so no two branches share one.

`<title>` is the line of the `changelog.d` fragment this branch adds, read from the file, never written: `head -n1 <worktree>/changelog.d/<fragment>.md`. A squash merge lands it, so a commit subject is never the title. With no fragment, the subject follows step 6. The write gate denies a title that differs from the fragment line or runs past 50 characters.

Above the remote half, print `Your calls:` and under it every line this run produced that records a decision made for the human - `took:`, `approach:`, `pinned:`, `test changed:`, `test removed:`, `diverged from lead:`, `flake recorded:`, `flake again`, `outside:`, `disputed:`, and a `class:` with a sibling left unfixed - or `Your calls: none`. With a tasklog row, log each such line the row lacks, then print the `## Your calls` section of `tasklog brief <plan> <code>`, which holds earlier sessions' lines too. Two more lines join it when they apply:

- The line `risk-paths -C <worktree>` prints, when it prints one: `slow read: <paths> - <classes> - /walk <branch>`. It names changed code that moves money or that sets or checks a credential, by the words in its path, and what `~/.claude/risk-paths/<repo>` lists for this repo.
- `reverses: <sha> <subject> - why: <reason>` when the diff deletes or undoes what another author committed in the last 30 days: `git log --since='30 days ago' --no-merges --format='%h %an %s' origin/HEAD -- <each file the diff deletes lines from>`, then compare. `<reason>` is the one the task or its issue states, or `none stated`.

Then one line per adjacent smell found, and nothing else.

<!-- ftl-mode-file: check.md -->
