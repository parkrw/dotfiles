---
name: review-insights
description: The claude-review ledger as one HTML artifact — verdicts, spend, rounds per branch, findings by area and cause, what is still listed, hotspots, and every finding searchable — led by 3-5 recommendations written from that evidence on what to change so the findings stop recurring. Republishes to the same artifact each run. e.g. /review-insights, /review-insights --since 2026-10-01, /review-insights --repo ~/Developments/work/ck/programmin/core, /review-insights --lead 'Lead Name' --since 2026-12-01.
allowed-tools: Bash(claude-review-stats --categorize --yes:*), Bash(claude-review-stats --json:*), Bash(lead-overlap:*), Bash(node ~/.claude/skills/review-insights/render.mjs:*)
---

# review-insights

`--since <YYYY-MM-DD>` and `--repo <path>` pass through to `claude-review-stats` as `<ledger args>`. `--lead <author>` adds step 1a and never reaches `claude-review-stats`. Anything else: print the usage examples from the description and stop.

`<dir>` is the session scratchpad.

## 1. Data

```
claude-review-stats --categorize --yes > /dev/null
claude-review-stats --json <ledger args> > <dir>/review-ledger.json
```

Like every run of `claude-review-stats`, the first imports new reviewer transcripts into `~/.claude/review-ledger/`; it then files every uncategorized finding under an area and cause with haiku, which costs cents. When it fails, carry on: the digest's `categorized through` line says how far the causes reach. `no reviews match`: say so and stop.

## 1a. Lead overlap

Only with `--lead <author>`, in the repo `--repo` names, else the session's:

```
lead-overlap --lead '<author>' --since <the --since date, else '30 days ago'> -C <repo> > <dir>/lead-overlap.txt
```

Each entry is a commit by the lead that rewrote lines `git blame` gives to the user, most source lines first, with the files and the user's commits those lines came from. For the ten at the top, read `git show <sha> -- <path>` and the commit it came from, then write one line each to `<dir>/lead-overlap-notes.md`: `<sha> - cause|incidental - <what was wrong> - covered: <the Invariants question in ~/.claude/skills/ftl/SKILL.md or the check.md bullet that asks for it>|uncovered`. `cause` means the user's lines were the defect; `incidental` means they stood beside it.

## 2. Render and read the digest

```
node ~/.claude/skills/review-insights/render.mjs <dir>/review-ledger.json --out <dir>/review-insights.html
```

stdout is the digest: the page's numbers as text, with the most severe findings under each cause. Read all of it. It is the only evidence step 3 may cite.

## 3. Recommendations

Write `<dir>/review-insights-notes.json`:

```json
{
  "summary": "Two sentences: where the findings come from, and the one change with the most leverage.",
  "recommendations": [
    {
      "cause": "<a cause key from the digest>",
      "title": "<the change, imperative, under 70 characters>",
      "change": "<what to edit and how, specific enough to act on>",
      "where": "<the file, hook, skill or CLAUDE.md section it lands in>",
      "why": "<digest numbers and one or two of its findings that justify it>"
    }
  ]
}
```

- 3 to 5, ordered by leverage: a cause's share, weighted up when the fix is mechanical. A cause under 5% earns one only for its blockers.
- Each names one concrete change: a hook, a gate test, a rule moved up or rewritten in a named CLAUDE.md or AGENTS.md, a step added to a named skill, a CI check. Read the file a change names before naming it, so the change fits what is there. "Be more careful" is not a change.
- Start from the cause's remedy in the digest, then make it specific with its findings: which repo, which kind of file, which rule.
- `why` cites only numbers the digest prints.
- With `--lead`, each `uncovered` cause in `<dir>/lead-overlap-notes.md` earns a recommendation ahead of the ledger's. Its `where` is the Invariants bullet of `~/.claude/skills/ftl/SKILL.md` or a step of `check.md`, its `why` cites the lead's sha and the user's, and its `cause` is the digest cause nearest the defect.
- When the digest's `categorized through` date is older than the newest change the ledger reflects, the summary says so: the cause shares describe the period before that change, and `WEEKS` is the only evidence for what came after.
- Plain prose: no hedging, no first person.

## 4. Final render

Rerun step 2's command with `--notes <dir>/review-insights-notes.json`. The digest is unchanged; skip it.

Then archive the notes: write the same JSON, with `"args"` set to `$ARGUMENTS` (empty string when none) and, with `--lead`, `"lead"` set to the lines of `<dir>/lead-overlap-notes.md`, to `~/.claude/review-ledger/insights/<YYYY-MM-DD>.json`, today's date. The scratchpad copy does not outlive the session and the artifact keeps only the latest run; this is the history. A second run the same day overwrites that day's file.

## 5. Publish

`render.mjs` wrote the page from this skill's `page.html` and step 1's ledger; the digest is its content as text.

`~/.claude/review-ledger/insights-url` holds the artifact's URL once it has been published.

- The file exists: `Artifact` with `action: "read"` on that URL, then publish `<dir>/review-insights.html` with `url` set to it.
- No file, or the read says the artifact is gone: publish `<dir>/review-insights.html` with `icon: "chart"` and the description `Where claude-review findings come from, and what to change so they stop recurring.` Then write the returned URL to that file.

## 6. Reply

The link, then each recommendation's title, one per line. With `--lead`, one line more: how many of the ten were causes, and how many of those uncovered. When the digest still counts uncategorized findings, one more line naming how many and why step 1 left them.
