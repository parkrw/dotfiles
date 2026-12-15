---
name: newchat
description: Write a prompt file for starting a task in a fresh Claude session, centered on a "Context a fresh read won't give you" section, and print only its path as `@<path>`. Use when asked to "prompt a new chat", "draft a prompt for a new session", or hand a task to another session. `--spawn` also opens it via /spawn in a new tmux window started in the work's checkout; `--spawn --replace` opens it in a new pane of this window instead and then ends this session, for a context handoff.
---

The prompt lives in a file, never on screen: write it, print its path, and nothing else. The next session reads the file, so printing the prompt only doubles the output, at the point context is fullest.

Structure, in order:

1. **The task** — one line, imperative, with issue/PR numbers and where to read them (`gh issue view N`). Name the parent epic if there is one.
2. **Where** — when the task continues work this session did on a branch, one line: `Branch <branch> in <absolute checkout path>; work there.` The checkout is where this session edited and committed, which can differ from `$PWD`. Resolve it with `git -C "$(dirname <a file you edited>)" rev-parse --show-toplevel`, and `branch --show-current` the same way. Omit the line when that branch is the default branch or HEAD is detached, when nothing was edited, and outside a repo: the global branch-first rule applies instead.
3. **"Context a fresh read won't give you:"** — the payload. Only facts the new session cannot derive from the repo, the issues, or the docs. When the task is a plan's task and `tasklog plan list all` has a row for that plan, the row carries this section: Write step 2 logs each bullet below to it, and the section is one line naming `tasklog brief <plan> <code>`, so whichever session resumes the row reads the same context. The bullets, logged to the row or written here:
   - decisions settled in conversation, stated as settled (with the why in one clause, e.g. "no palette value changes — values are #261's, blocked on the brand owner")
   - exact values, measurements, or names established during the session
   - traps discovered: things that look like X but are Y ("the two token blocks share names but are deliberately different themes")
   - file:line anchors for the places the work starts
   - invariants to preserve that aren't written down anywhere
4. **Gates** — the tests/lint/checks that define done.
5. **Standing rules** — exactly these, nothing added; commit and PR body conventions come from the repo and /ftl, never the brief: keep output as concise as possible: lead with the result, no preamble, no recaps, shortest response that fully answers.
6. **After-merge reminders** — comments to post, people to ping, follow-up issues.

Rules:
- Every bullet must earn its place: if a fresh session would find it within 30 seconds of reading the issue, cut it.
- No restating the issue body, no filler, no open questions the user already answered — state the answer.
- Write values inline (hex codes, px, paths); never "see above" or "as discussed".
- No branch history: rebases, merges and resolved conflicts are already in the branch, and a session told about them repeats them in the PR body.

## Write

Drop `--spawn` and a following `--replace` from `$ARGUMENTS`; the rest is the task. Compose the prompt as above, then:

1. Write it with the Write tool, plain markdown, to `$HOME/.local/state/claude/newchat/<repo>-<YYYYMMDD-HHMMSS>.md` (`mkdir -p` the directory). `<repo>` is `basename "$(git rev-parse --show-toplevel)"`, or `basename "$PWD"` outside a repo. The file lives outside the repo so nothing lands in the tracked tree, and it survives a `/clear`.
2. When the prompt names `tasklog brief <plan> <code>`, the row gets the context, so it survives whatever happens to the prompt file. Read `tasklog brief <plan> <code>`, then log what it lacks, one event each, text on stdin: `tasklog event <plan> <code> call -` per `Your calls` line this session produced (`took:`, `pinned:`, `outside:` and the rest of /ftl's list) and per review finding it judged wrong (`disputed: <path:line> - <defect> - <reason>`); `tasklog event <plan> <code> note -` per section-3 bullet, an answer or ruling from the user as `<who>: <what they said> - <what it settles or rules out>`. Then the state of play: `tasklog event <plan> <code> progress -`, on stdin four labelled lines, which tasklog refuses without all four, `done:` (commits by subject and what they proved), `next:` (the first concrete step), `stopped at:` (`file:line`, the command mid-run, or the gate that is red, with its output's one telling line) and `open:` (questions only the user can settle, or `none`). `tasklog brief` prints only the latest, so it never points at an earlier one. Then record the move: `printf '%s\n' '<absolute file path>' | tasklog event <plan> <code> newchat -`. Its row carries this session's id and the successor's rows carry its own, so a `newchat` event with no later row from another session marks a task whose successor never started. An exit 2 means no log owns this repo: skip it. A refused `progress` names the label it lacks: add it and write again. Any other failure: say so and go on.
3. Without `--spawn`, or without `$TMUX`: print `@<absolute file path>` alone on its line, for the user to send in the new session, and stop.

## `--spawn`

4. Invoke the `spawn` skill with the argument `--cwd "<Where's checkout path>" Read <absolute file path> and do the task in it.` `--cwd` starts the new `claude` in that checkout, so the tmux status line, which names each window by its `pane_current_path`, shows it; a `cd` in this session cannot move it. Drop `--cwd` when the prompt has no Where line. Under `--replace`, add `--pane` so the successor opens beside this pane, in the same window, and takes it over once this pane closes, and `--same` so it runs this session's exact model and effort.
5. Print the file path, then spawn's report: its window target, or its failure.

## `--replace`

With `--spawn --replace`, this session is being replaced, usually by the context hook. After step 5, end it:

- Only when spawn's step 4 confirmed the new pane alive. A failed spawn keeps this session; say so and stop.
- Never while a background task (a review, a build, a test run) is still running, or a rebase or merge is in progress (`git rev-parse --git-path rebase-merge`, `rebase-apply`, `MERGE_HEAD` exist): finish or abort it first.
- Then run `tmux run-shell -b "sleep 3; tmux kill-pane -t $TMUX_PANE"`. tmux runs it after this turn has printed, so the transcript keeps the report; the pane and its `claude` close together.
