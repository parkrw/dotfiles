---
name: draft
description: Turn a prompt into a tasklog plan in plan mode - rewrite the prompt into a spec, settle every open question with the user, write the plan file with a section and a brief per row, then after approval import it with tasklog plan import, ready for /fan --plan <slug>. e.g. /draft "move billing to a new provider", /draft --plan <slug> (re-draft a plan's planned rows), /draft --help.
---

## Help

If `$ARGUMENTS` is exactly `--help`, `help`, or `-h`, print the block below verbatim and **stop - do not execute the skill**.

```
/draft - prompt to tasklog plan, in plan mode

  Rewrites your prompt into a spec and settles every open question with
  you, then plans in plan mode: one section and one brief per row in the
  plan file. Once you approve, tasklog plan import checks the whole file
  and writes the plan, rows, briefs and decisions in one transaction.

  /draft "prompt"       draft a new plan
  /draft --plan <slug>  re-draft a plan; only its planned rows change
  /draft --help         show this help

  Next: /fan --plan <slug>, or /ftl --row <slug> <code> --ship
```

---

# Draft (`/draft`)

Plan mode keeps the session read-only until the user approves, and `tasklog plan import` is the only writer: it refuses the whole file, writing nothing, on any gap. A question goes to the user when it comes up; nothing unclear is assumed.

## 0. Start

- `tasklog plan list all --path`. Exit 2 → stop: no log owns this repo.
- Not in plan mode → call `EnterPlanMode`. The plan file plan mode names is the tasklog plan file; `rename-plans.sh` renames it from its `# ` title at Stop and repaths tasklog.
- `--plan <slug>`: copy that plan's file (the `path` column) into the plan mode file, and keep its codes. Rows past `planned` are another session's; change them only with `/fan --adjust`.

## 1. Spec

Read the rules file (`AGENTS.md`, `CLAUDE.md`), the code the prompt names, and `tasklog show --json`: in-flight rows whose `owns` could overlap this work. Rewrite the prompt as a spec of at most one screen, its Approach table aside:

- **Goal** and **Why**, one line each
- **In scope** and **Out of scope**
- **Constraints**: the repo rules and behavior that must not change
- **Done when**: observable outcomes
- **Approach**: the approach panel (`${CLAUDE_SKILL_DIR}/../shared/panel.md`), its table's middle column `Prompt as asked`: the voices, the table and the `Best:` line. A disagreement between voices is an Open question with the pick as its recommended answer.
- **Open questions**, each with your recommended answer and its reason. Work that adds or changes a route, a stored record or a vendor call also asks each question that applies under Invariants in `/ftl` Orient 2a (`${CLAUDE_SKILL_DIR}/../ftl/SKILL.md`): who may write, what text a customer sees, what a retry does after a lost reply.

Print it and end the turn. Loop until no question is open and the user says the spec is right. Each answer becomes a `## Decisions` bullet, stated as settled; so does the approach, with the road not taken in one clause.

## 2. Plan

Read what the rows will touch; grep-verify every `file:line`. Split as `/fan` Plan step 2 does: seams, disjoint `owns`, a file every row touches stays in every `owns`. A row's `owns` covers every path the settled approach writes: the layer where the defect lives, the doc that states the behavior, the tests. A question that comes up here goes to the user the same way.

## 3. Write the plan file

In exactly this shape, the one `tasklog plan import` reads. The first line under a row's heading is its goal, the line `tasklog show` prints for the row: keep it short. Codes are `T1`, `T2`, … (the plan's own under `--plan`). `est`: S ≤100 lines, M 100-300, L 300+. `owns`: space-separated globs. `deps`: codes, or `-`. `effort`: `xhigh` for a row `/fan` § Model tiers names (`${CLAUDE_SKILL_DIR}/../fan/SKILL.md`), `high` otherwise.

```markdown
# <Title>

Goal: <one line>
Why: <one line>
Out of scope: <one line>

## Decisions

- <settled answer, with its why in one clause>

## Rows

### T1 <slug>

<the row's goal and why, a line each>

- est: S
- owns: src/api/** test/api/**
- effort: high
- deps: -

## Briefs

### T1 brief

<the brief>

Done when: <the exact gate commands and the outcomes they prove>
```

Write each brief as `/fan` § State specifies a row brief (`${CLAUDE_SKILL_DIR}/../fan/SKILL.md`, the paragraph starting "Every row also gets a row brief"): for a zero-context reader, only what a fresh read of the repo will not give.

## 4. Check

Slug: the title in kebab case, at most 40 characters, not in `tasklog plan list all` (except under `--plan`). Run `tasklog plan import <slug> --path <plan file> --check`. Fix every line it prints after `refused` and re-run until it prints `would import`.

## 5. Approve

Call `ExitPlanMode`. Changes the user asks for → back to 3, then 4.

## 6. Import

Approved: run `tasklog plan import <slug> --path <plan file>`, print its table, and print the next command: `/fan --plan <slug>`, or `/ftl --row <slug> T1 --ship` for a single row. Then stop. Approval of the plan is approval to import it, never to start building.
