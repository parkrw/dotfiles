# Approach panel

Shared by `/draft`, `/fan`, `/ftl` and `/walk`. Two voices each say how they would solve the task, a table sets their suggestions against the plan or the branch, and one approach is picked.

Write every voice from the task as asked - the issue, the plan section, the brief - and the code before the change, ahead of reading the diff (`/walk`) or making the first edit (`/draft`, `/fan`, `/ftl`). A voice written after the implementation describes the implementation.

## Voices

**Leads.** The top two names of `git shortlog -sn --no-merges HEAD | head -3`, the human (`git config user.name`) included when among them. One line each: `<lead> would <approach> - <sha, or inferred>`.

- A lead's way is what their commits show on the paths the task touches: `git log --author='<lead>' --no-merges --format='%h %s' -S'<identifier>' -- <paths>`, or `-G'<pattern>'`, and their nearest analogous change - the sibling route, the same component elsewhere. Cite the sha.
- Whether their tests, docs and changelog entry land with the code: `git log --author='<lead>' --no-merges --format= --shortstat -30`, or a profile of the lead in memory.
- The human's way also follows their rules files and memory.
- A habit no commit shows is marked `inferred`.

**Senior team.** Engineers who run this service in production and rank data integrity, security, reliability and maintainability, in that order. One line per question that applies, each with `file:line` evidence:

- Data integrity: which record does the change write or expose, and what state does a failure, a retry or a concurrent actor leave it in? Is the rule enforced where the data is written, or only where it is shown?
- Security: who can now do or see what they could not? Does every door to the same write carry the check? Does a forced or destructive action confirm first, naming what it overrides?
- Reliability: what happens on a lost reply, a timeout, a second run? Does the fix hold past the first page of a list?
- Maintainability: does the fix land where the defect lives, or at one consumer of it? Which doc, test or contract still states the old behavior?

## Table

One row per suggestion, at most eight: gaps first, highest risk first, and voices that agree share a row. The middle column is named for what the calling skill compares: the prompt, the brief or the branch.

| Suggestion | Branch state | Gap |
| --- | --- | --- |
| `<voices>`: what they would do | `Done (<file:line>)`, or `Not done.` and what stands instead, with its `file:line` | `None`, or its size (lines, files, the test and the command it needs) and its risk, High, Med or Low as `/walk` rates a flag (`../walk/SKILL.md` from this file, § Each step); then whether it predates the change, leaves the row's `owns` or reverses a settled decision |

## Pick

`Best: <approach> - <why>`: the approach that leaves no High gap; among those, the leads' way; among those, the smallest diff. Where the voices disagree, one line each: `<voice> would <X>, <voice> <Y> - taking <Y>: <the risk X leaves>`.
