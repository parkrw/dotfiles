#!/usr/bin/env bash
# review-branch.sh <checkout-path> — adversarial fresh-context review of a
# branch's PR diff (<base>...HEAD) via a headless agent CLI: `claude -p` by
# default, `codex exec` with --engine codex. The sole writer of a review
# approval, consumed by pre-push's review_gate().
#
# Why the branch diff and not the staged diff: a squash-merged PR lands as one
# commit, so the branch diff IS the artifact that ships. Reviewing per commit
# charges N reviews for a change that merges as one, and never sees the final
# shape — a bug introduced in an early commit and fixed in a later one still
# fails a per-commit review, and a bug that only emerges from two commits
# together passes every one of them.
#
# The sentinel is named for the sha256 of the diff itself, with no repo or
# worktree path in the key. Three consequences, all deliberate:
#   - Two worktrees of one repo hold independent approvals, so concurrent
#     `/cycle --spawn` workers each carry their own review, and an approval
#     earned in a linked worktree is found from anywhere.
#   - A new commit, a rebase, or an amend changes the diff and therefore the
#     hash, so the approval expires on its own with nothing to invalidate.
#   - Re-reviewing an unchanged branch is free: the sentinel is already there.
#
# On VERDICT: PASS it writes the sentinel pre-push checks, so the authoring
# session never writes its own approval. Fail-closed: a missing or garbled
# verdict counts as FAIL.
#
# Reviewer model, claude engine: opus by default. The alias tracks the newest
# Opus, so a sonnet, opus-4.6, or opus-4.8 author all draw the same top-tier
# reviewer instead of one weaker than themselves. --model <name> or
# CLAUDE_REVIEW_MODEL overrides.
# Reviewer model, codex engine: gpt-5.5, pinned for the same reason as opus —
# a review must not weaken because a config was retuned for other work. Not
# gpt-5.5-codex: a ChatGPT-account login is refused that model outright.
# --model <name> or CODEX_REVIEW_MODEL overrides.
# Reviewer effort: one level above the author's (low→medium→high→xhigh),
# capped at xhigh — never max. --bump doubles the step (+2 instead of +1), and
# --effort <level> sets it outright; max is refused either way. Both CLIs take
# the same ladder, so the level crosses engines unchanged.
#
# A second engine is worth the branching because the two fail differently: a
# reviewer sharing the author's model and training shares its blind spots, and
# the whole point of this gate is a reader that is not the author.
set -euo pipefail

# ---- pure helpers (unit-tested via REVIEW_BRANCH_LIB_ONLY) ----
auto_effort() {  # author effort -> one level above, capped at xhigh ("" if unknown)
  case "$1" in
    low)    echo medium ;;
    medium) echo high ;;
    high)   echo xhigh ;;
    xhigh)  echo xhigh ;;
    max)    echo xhigh ;;
    *)      echo "" ;;
  esac
}
# branch_diff <worktree> <base> <tip> — the exact diff pre-push hashes. Both
# sides MUST build the string byte-for-byte identically or no sentinel is ever
# found and every push blocks, so this is the single definition and the hook
# mirrors it flag-for-flag.
#
# Every rendering knob is pinned because the hash is over rendered diff text,
# not over tree content. Unpinned, a user's own git config decides the bytes:
# core.abbrev alone rewrites the `index abc..def` line, so a review run under
# one config and a push under another disagree and the approval evaporates
# with nothing on screen to explain it.
branch_diff() {
  git -C "$1" \
    -c core.abbrev=40 \
    -c diff.algorithm=myers \
    -c diff.renames=true \
    -c diff.noprefix=false \
    -c diff.mnemonicPrefix=false \
    diff --no-color --no-ext-diff --no-textconv --unified=3 "$2...$3"
}
[[ -n "${REVIEW_BRANCH_LIB_ONLY:-}" ]] && return 0

# Everything below runs inside main so bash parses the whole file before the
# minutes-long review pipeline starts. Bash otherwise reads a script by byte
# offset as it goes, and an edit landing mid-run gets executed as shell.
main() {
repo=""
cli_model=""   # --model <m>: explicit reviewer model (highest precedence)
cli_base=""    # --base <ref>: override the resolved default branch
bump=""        # --bump: double the effort step (+2 instead of +1)
cli_effort=""  # --effort <level>: explicit reviewer effort (highest precedence)
dry_run=""     # --dry-run: print base/tip/hash/sentinel and stop
engine="${CLAUDE_REVIEW_ENGINE:-claude}"  # --engine: which CLI reviews
while [[ $# -gt 0 ]]; do
  case "$1" in
    --engine)  engine="${2:?--engine needs a value}"; shift 2 ;;
    --engine=*) engine="${1#--engine=}"; shift ;;
    --model)   cli_model="${2:?--model needs a value}"; shift 2 ;;
    --model=*) cli_model="${1#--model=}"; shift ;;
    --base)    cli_base="${2:?--base needs a value}"; shift 2 ;;
    --base=*)  cli_base="${1#--base=}"; shift ;;
    --effort)  cli_effort="${2:?--effort needs a value}"; shift 2 ;;
    --effort=*) cli_effort="${1#--effort=}"; shift ;;
    --bump)    bump=1; shift ;;
    --dry-run) dry_run=1; shift ;;
    --)        shift; break ;;
    -*)        echo "review-branch: unknown flag $1" >&2; exit 1 ;;
    *)         [[ -z "$repo" ]] || { echo "review-branch: unexpected arg $1" >&2; exit 1; }
               repo="$1"; shift ;;
  esac
done
[[ -n "$repo" ]] || { echo "usage: review-branch.sh <checkout-path> [--engine claude|codex] [--base <ref>] [--model <model>] [--effort low|medium|high|xhigh] [--bump] [--dry-run]" >&2; exit 1; }

case "$engine" in
  claude|codex) ;;
  *) echo "review-branch: unknown engine '$engine' — claude or codex" >&2; exit 1 ;;
esac
command -v "$engine" >/dev/null 2>&1 ||
  { echo "review-branch: '$engine' is not installed or not on PATH" >&2; exit 1; }
case "$cli_effort" in
  ""|low|medium|high|xhigh) ;;
  max) echo "review-branch: --effort max is never used — xhigh is the ceiling" >&2; exit 1 ;;
  *)   echo "review-branch: unknown effort '$cli_effort' — low, medium, high or xhigh" >&2; exit 1 ;;
esac

worktree=$(git -C "$repo" rev-parse --show-toplevel)
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
source "$SCRIPT_DIR/pr-size-lib.sh"

base=$(resolve_base "$worktree" "$cli_base")
[[ -n "$base" ]] || { echo "review-branch: cannot resolve a default branch in $worktree — pass --base <ref>" >&2; exit 1; }
git -C "$worktree" rev-parse --verify --quiet "$base" >/dev/null 2>&1 ||
  { echo "review-branch: base '$base' does not exist in $worktree" >&2; exit 1; }

tip=$(git -C "$worktree" rev-parse HEAD)
hash=$(branch_diff "$worktree" "$base" "$tip" | shasum -a 256 | awk '{print $1}')
empty=$(printf '' | shasum -a 256 | awk '{print $1}')
[[ "$hash" == "$empty" ]] && { echo "review-branch: $base...HEAD is empty in $worktree — nothing to review" >&2; exit 1; }

# Reported in the status line and --dry-run so the size of what is being
# reviewed is visible. Neither value routes the model: the reviewer is opus for
# every diff, because a small diff is not a shallow one.
branch_lines=$(net_changed_lines "$worktree" "$base")
docs_only=1
while IFS= read -r f; do
  [[ -z "$f" ]] && continue
  case "$f" in
    *.md|*.txt|*.rst|*.adoc|docs/*|README*|CHANGELOG*|LICENSE*|CONTRIBUTING*) ;;
    *) docs_only=0; break ;;
  esac
done < <(git -C "$worktree" diff --name-only "$base...$tip")

state="$HOME/.claude/hooks/state"; mkdir -p "$state"
# Content-keyed: the approval belongs to the diff, not to a checkout path.
sentinel="$state/review-ok-branch-$hash"
# Report and live log stay path-keyed so a repo has one readable latest report.
repokey=$(printf '%s' "$worktree" | shasum -a 256 | awk '{print $1}')
report="$state/review-branch-$repokey.md"
live="/tmp/claude-review-branch-$repokey.log"

if [[ -n "$dry_run" ]]; then
  printf 'worktree=%s\nbase=%s\ntip=%s\ndiff=%s\nsentinel=%s\nlines=%s\ndocs_only=%s\nengine=%s\n' \
    "$worktree" "$base" "$tip" "$hash" "$sentinel" "$branch_lines" "$docs_only" "$engine"
  exit 0
fi

# The verdict is read back from these, so they are per run, never per path:
# two reviews of one worktree do overlap (a background review and a terminal
# push), and a shared file hands the slower one a stream the other truncated
# mid-write (jq exits 5) or the other's final message as its own verdict.
scratch=$(mktemp -d "${TMPDIR:-/tmp}/review-branch.XXXXXX")
trap 'rm -rf "$scratch"' EXIT
stream="$scratch/stream.jsonl"
codex_last="$scratch/last.md"

: > "$live"
echo "review-branch: live log: $live" >&2

# claude-review-stats recognizes a reviewer transcript by the first words of
# this prompt, "You are a senior reviewer. Review the branch diff" — change
# both together, or imported reviews silently stop counting.
#
# The goal is approval and an unproven finding is dropped, because every
# finding costs the author a fix-and-rereview round (/ftl ship loops until zero
# findings) whether it is real or not. A runtime defect proves itself with a
# failing test the author runs, so the reviewer stays read-only; any other
# defect proves itself by quoting both sides. The search is still told to
# assume a defect: the verdict follows mechanically from Findings, so the only
# place a pull toward approval can act is a search that stops looking early.
prompt='You are a senior reviewer. Review the branch diff that a pull request
would show: `git diff '"$base"'...HEAD`. Your goal is to approve this pull
request, but only if it is fit for release. Search the whole scope below as
if a defect is there; approve only when none survives the proof rule. Work
through this scope in order — a reviewer who just "reviews the code" returns
style notes and misses the contract breaks.

Scope: a finding is a defect this diff introduces or changes — in its added
and edited lines, or in behaviour that changes because of them (a caller a
changed signature breaks, a test the change invalidates). Code the diff does
not touch is out of scope for Findings even when it is wrong: it is not this
PR'\''s to fix, and a FAIL on it blocks a change that did not cause it.
Every bullet below is judged against the diff, not the repo.

Proof: a finding without proof is an opinion. Drop it, and do not move it to
Unverified either.
- A runtime defect (a wrong result, crash, hang, exploitable input, lost or
  double-applied write, race) needs a failing test case: the exact input or
  state, the expected and the actual result, and a test the author can paste
  and run. Write the test; never run it — you read, the author runs.
- Any other defect needs quoted proof: the diff line, and the rule, test, CI
  step, or second statement it breaks, each quoted with its path:line.

- Correctness. A wrong result, a crash, or a hang on some input or state.
- Security, data integrity, reliability. Injection; secrets or tokens in the
  diff; widened permissions; a bypassed gate (--no-verify, a repo-local
  core.hooksPath, a hand-written marker). A write route the diff adds or
  loosens that lets a caller change what that caller cannot read, or that
  changes a credential, an email or a second factor on a token alone. Vendor
  or internal error text that reaches a customer-visible field or response.
  Lost or double-applied writes, and partial failure that leaves inconsistent
  state; a retry after a lost vendor reply that cannot recognize its own
  earlier write. A uniqueness or limit check made outside the write it guards;
  a record users create with no cap; an edit that overwrites a newer save.
  Races, unbounded retries, missing timeouts.
- Repo rules. Read this repo'\''s CLAUDE.md/AGENTS.md and the docs whose trigger
  matches the diff, then judge the diff against those — not against generic
  best practice. Naming, error handling, comments, and style are findings only
  when one of those written rules states them.
- Tests. Changed behaviour with no test is a finding; its proof is the changed
  line and the test files you read that do not cover it. Judge by READING the
  test files. Each assertion must check an observable outcome: a result, return
  code, emitted header or output, or side effect. Asserting call shape
  (calledWith, arity, call counts, a query'\''s field list) is a finding. So is a
  stub that neuters the path under test, because it turns a green suite into no
  coverage, and so is any skipped test. For a bug fix, the test must precede or
  accompany the fix and fail without it; say so when the diff cannot show that.
- CI. READ the workflows, Makefile, or hook config and judge whether the diff
  clears each job. NEVER run CI, a test suite, a linter, or a formatter — you
  read, the author runs. Say so plainly when the repo has no CI.
- Docs. A limit, flag, or behaviour stated in two places where only one moved
  is a finding. So is a doc line this diff edits that the code or another doc
  contradicts, and a doc that still describes behaviour this diff changed.
  Proof quotes the doc line and the code or doc line it disagrees with. For
  each doc line the diff edits, Grep the code for every concrete thing it
  claims (a UI string, an order, a field or flag name, a number) and compare,
  including in files the diff does not touch.
DOCS_PLACEHOLDER
Budget: at most 25 tool calls, plus one Read for each doc under "Docs this
diff edits" and "Docs that describe the changed code" above. At 20 plus that
count, stop and report. Over-budget is worse than incomplete.

ACCEPTED_RISKS_PLACEHOLDER

Adjacent smells: advisory, for code the diff did not touch. Emergency grade
only — a live secret, data loss or a security hole reachable on the normal
path, today. Nothing less: no style, naming, dead code, or missing tests in
untouched files. "none" is the expected content.

VERDICT is decided by Findings alone, and fit for release means Findings is
"none": one proven finding of any severity is FAIL. Adjacent smells and
Unverified never move it.

Output exactly this shape:
## Findings
path:line — blocker|major|minor — defect (most severe first; "none" if none)
  Proof: runtime — input <exact input or state>; expected <x>; actual <y>
    <the failing test, every line indented four spaces>
  Proof: otherwise — path:line <quoted text>, one Proof line per side
  Effect: the concrete failure
## Adjacent smells
path:line — defect in code the diff did not touch (emergency only; "none" otherwise)
  Evidence: quoted text or command output
  Effect: the concrete failure
## Unverified
(plain statements, or "none")
VERDICT: PASS
(or VERDICT: FAIL — the verdict is the last line, nothing after it)'

# Accepted risks: the author can list known design decisions that the reviewer
# should note in Unverified but not count toward FAIL.
accept_file="${CLAUDE_REVIEW_ACCEPT:-}"
accept_section=""
if [[ -f "$accept_file" ]]; then
  accept_section="Accepted risks (the author has acknowledged these — note them in Unverified,
do NOT count them toward the verdict):
$(cat "$accept_file")"
  echo "review-branch: loaded accepted risks from $accept_file" >&2
fi
prompt="${prompt/ACCEPTED_RISKS_PLACEHOLDER/$accept_section}"

# The docs to check are picked here, not by the reviewer, because finding them
# spends the capped tool calls and a lower-effort reviewer skips that step.
# Best-effort: a helper failure reviews without the list rather than blocking.
docs_section=$(python3 "$SCRIPT_DIR/review-docs.py" "$worktree" "$base" "$tip" 2>/dev/null) ||
  { echo "review-branch: docs list not built — reviewing without it" >&2; docs_section=""; }
[[ -n "$docs_section" ]] && echo "review-branch: docs to check:"$'\n'"$docs_section" >&2
prompt="${prompt/DOCS_PLACEHOLDER/"$docs_section"}"

# Detect the author's model and effort from the session transcript (best-effort).
caller_model=""
caller_effort=""
if [[ -n "${CLAUDE_CODE_SESSION_ID:-}" ]] && command -v jq >/dev/null 2>&1; then
  # || true: under pipefail a missing projects dir makes find exit 1, which
  # set -e turns into a silent death with no verdict and no report. Author
  # detection is best-effort — not finding a transcript must not end the review.
  tp=$(find "$HOME/.claude/projects" -name "${CLAUDE_CODE_SESSION_ID}.jsonl" 2>/dev/null | head -1 || true)
  if [[ -n "$tp" ]]; then
    caller_model=$(jq -r 'select(.type=="assistant") | .message.model // empty' "$tp" 2>/dev/null | tail -1)
    caller_effort=$(jq -r 'select(.type=="system" and .subtype=="init") | .cliEffort // .effort // empty' "$tp" 2>/dev/null | tail -1)
  fi
fi

# Precedence, claude: --model > CLAUDE_REVIEW_MODEL > opus (default).
# Precedence, codex:  --model > CODEX_REVIEW_MODEL > gpt-5.5 (default).
# The two engines do not share a model namespace, so each carries its own env
# override; CLAUDE_REVIEW_MODEL=opus would be meaningless to codex.
if [[ -n "$cli_model" ]]; then
  review_model="$cli_model"
elif [[ "$engine" == codex ]]; then
  review_model="${CODEX_REVIEW_MODEL:-gpt-5.5}"
elif [[ -n "${CLAUDE_REVIEW_MODEL:-}" ]]; then
  review_model="$CLAUDE_REVIEW_MODEL"
else
  review_model=opus
fi

base_effort="${caller_effort:-medium}"
if [[ -n "$cli_effort" ]]; then
  review_effort="$cli_effort"
elif [[ -n "$bump" ]]; then
  review_effort=$(auto_effort "$(auto_effort "$base_effort")")
else
  review_effort=$(auto_effort "$base_effort")
fi

echo "review-branch: author='${caller_model:-?}' effort='${caller_effort:-? (defaulting to medium)}' engine='$engine' reviewer='${review_model:-<codex config default>}' review_effort='$review_effort' base=$base ${branch_lines}L docs_only=$docs_only" >&2

# fable falls back to opus when unavailable rather than erroring out (which
# under set -e would kill the review and block the push).
review_fallback=""
[[ "$review_model" == "fable" ]] && review_fallback="opus"

# </dev/null on both: the prompt is passed as an arg, so neither CLI needs
# stdin. Left open (as under Claude's Bash tool, where fd0 is a non-EOF pipe)
# the child blocks on a stdin read forever — codex even announces "Reading
# additional input from stdin..." and then hangs with no further output.
#
# CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS drops the git status snapshot from the
# system prompt. Each fix round adds a commit, which changes the snapshot and
# invalidates the prompt cache behind it, so every re-review re-wrote ~16k
# tokens; without it a re-review within the cache TTL reuses the whole prefix.
# The reviewer runs git diff/log/status itself and needs neither.
run_review_claude() {
  cd "$worktree" && CLAUDE_REVIEWER=1 CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS=1 claude -p "$prompt" \
    ${review_model:+--model "$review_model"} \
    ${review_effort:+--effort "$review_effort"} \
    ${review_fallback:+--fallback-model "$review_fallback"} \
    "$@" \
    --allowedTools "Read" "Grep" "Glob" "Bash(git diff:*)" "Bash(git log:*)" "Bash(git show:*)" "Bash(git status:*)" \
    </dev/null
}

# -s read-only is the analogue of the claude side's tool allowlist, and the two
# are strict in opposite directions: codex may run any command, but the OS
# sandbox denies every write, so the reviewer cannot edit the tree it judges.
# -o is codex's documented final-message file. The JSONL stream carries the
# same text, but only -o is a contract, so the verdict is read from there.
run_review_codex() {
  : > "$codex_last"
  codex exec "$prompt" \
    -C "$worktree" \
    -s read-only \
    ${review_model:+-m "$review_model"} \
    ${review_effort:+-c model_reasoning_effort="$review_effort"} \
    -o "$codex_last" \
    "$@" \
    </dev/null
}

# The streaming output is the SAME generation as the default — rendering each
# event as a terse step line costs no extra tokens, it just unbuffers what the
# CLIs otherwise withhold until the end. No jq -> blocking capture, no live
# steps. An empty or garbled capture needs no special case: it carries no
# VERDICT line, and the verdict check below fails closed on that.
if command -v jq >/dev/null 2>&1; then
  set +e
  if [[ "$engine" == codex ]]; then
    run_review_codex --json \
      | tee "$stream" \
      | jq -rj --unbuffered '
          if .type=="thread.started" then "▶ reviewing branch (codex)\n"
          elif .type=="item.started" and .item.type=="command_execution" then
            "  → \(.item.command | gsub("\\s+";" ") | .[0:100])\n"
          elif .type=="item.completed" and .item.type=="agent_message" then
            "  ✎ \(.item.text | gsub("\\s+";" ") | .[0:100])\n"
          elif .type=="turn.completed" then "◀ review complete\n"
          else empty end' \
      | tee -a "$live" >&2
    cstat=${PIPESTATUS[0]}
  else
    run_review_claude --output-format stream-json --verbose \
      | tee "$stream" \
      | jq -rj --unbuffered '
          if .type=="system" and .subtype=="init" then
            "▶ reviewing branch (model=\(.model // "?"))\n"
          elif .type=="assistant" then
            (.message.content[]? |
              if .type=="tool_use" then
                "  → \(.name) \(.input.file_path // .input.pattern // .input.command // .input.path // "")\n"
              elif .type=="text" and ((.text|length)>0) then
                "  ✎ \(.text | gsub("\\s+";" ") | .[0:100])\n"
              else empty end)
          elif .type=="result" then "◀ review complete\n"
          else empty end' \
      | tee -a "$live" >&2
    cstat=${PIPESTATUS[0]}
  fi
  set -e
  [[ $cstat -eq 0 ]] || { echo "review-branch: $engine exited $cstat" >&2; exit "$cstat"; }
  if [[ "$engine" == codex ]]; then
    out=$(cat "$codex_last")
  else
    out=$(jq -r 'select(.type=="result") | .result // empty' "$stream")
  fi
elif [[ "$engine" == codex ]]; then
  run_review_codex >&2
  out=$(cat "$codex_last")
else
  out=$(run_review_claude)
fi

{ echo "# Branch review — $worktree"
  echo "- reviewed: $(date '+%Y-%m-%d %H:%M:%S')"
  echo "- engine: $engine${review_model:+ ($review_model)}"
  echo "- base: $base"
  echo "- tip: $tip"
  echo "- diff sha256: $hash"
  [[ -n "$accept_section" ]] && printf '\n## Accepted risks (loaded from %s)\n%s\n' "$accept_file" "$accept_section"
  echo
  echo "$out"
} > "$report"

# The ledger keeps every run, which the path-keyed report above overwrites, so
# claude-review-stats can follow a finding from one round to the next. One
# file pair per run, renamed into place, so concurrent reviews never interleave
# a write and a reader never sees half a record. Best-effort: it touches
# neither the sentinel nor the verdict, so a failed write loses history, not a
# push. The verdict recorded is the gate's own decision: PASS only on the exact
# line the sentinel check below accepts.
record_run() {
  command -v jq >/dev/null 2>&1 || return 1
  local dir="$HOME/.claude/review-ledger/runs" id run='{}' r common
  id="$(date -u +%Y%m%dT%H%M%SZ)-${hash:0:12}-$$"
  mkdir -p "$dir" || return 1
  if [[ -s "$stream" ]]; then
    if [[ "$engine" == codex ]]; then
      r=$(jq -sc '{session_id: (map(select(.type=="thread.started") | .thread_id) | last),
                   usage: (map(select(.type=="turn.completed") | .usage) | last)}' "$stream") && run=$r
    else
      r=$(jq -sc 'map(select(.type=="result")) | (last // {})
                  | {session_id, total_cost_usd, duration_ms, num_turns, usage,
                     models: (.modelUsage // {} | to_entries
                              | sort_by(-(.value.costUSD // 0)) | map(.key))}' "$stream") && run=$r
    fi
  fi
  common=$(git -C "$worktree" rev-parse --path-format=absolute --git-common-dir) || return 1
  printf '%s\n' "$out" > "$dir/$id.md.tmp" || return 1
  jq -nc \
    --arg id "$id" --arg ts "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
    --arg repo "${common%/.git}" --arg worktree "$worktree" \
    --arg branch "$(git -C "$worktree" rev-parse --abbrev-ref HEAD)" \
    --arg base "$base" --arg base_sha "$(git -C "$worktree" rev-parse --verify --quiet "$base^{commit}")" \
    --arg tip "$tip" --arg diff "$hash" --arg lines "$branch_lines" --arg docs_only "$docs_only" \
    --arg engine "$engine" --arg model "$review_model" --arg effort "$review_effort" \
    --arg author_model "$caller_model" --arg author_effort "$caller_effort" \
    --arg author_session "${CLAUDE_CODE_SESSION_ID:-}" \
    --arg accept_file "${accept_section:+$accept_file}" \
    --arg verdict "$verdict" --argjson run "$run" \
    '{$id, source: "gate", $ts, $repo, $worktree, $branch, $base, $base_sha, $tip, $diff,
      lines: ($lines | tonumber? // null), docs_only: ($docs_only == "1"),
      $engine, $model, $effort, $author_model, $author_effort, $author_session, $accept_file,
      verdict: (if $verdict == "VERDICT: PASS" then "PASS" elif $verdict == "" then "none" else "FAIL" end),
      $run}' \
    > "$dir/$id.json.tmp" || { rm -f "$dir/$id.md.tmp" "$dir/$id.json.tmp"; return 1; }
  mv "$dir/$id.md.tmp" "$dir/$id.md" && mv "$dir/$id.json.tmp" "$dir/$id.json"
}

echo "$out"
echo
verdict=$(echo "$out" | grep -E '^VERDICT: (PASS|FAIL)[[:space:]]*$' | tail -1 || true)
# The prompt makes any finding a FAIL, but the reviewer still writes PASS over
# listed minors; PASS counts only when Findings is exactly "none".
if [[ "$verdict" == "VERDICT: PASS" ]] &&
   [[ "$(echo "$out" | awk '/^## Findings/{f=1;next} /^(## |VERDICT:)/{f=0} f && NF' | tr -d '[:space:]')" != none ]]; then
  echo "review-branch: VERDICT: PASS with findings listed — counted as FAIL" >&2
  verdict="VERDICT: FAIL"
fi
record_run || echo "review-branch: ledger not written — the review and its verdict stand" >&2
failcount="$state/review-branch-fails-$repokey"
if [[ "$verdict" == "VERDICT: PASS" ]]; then
  printf '%s\n' "$hash" > "$sentinel"
  rm -f "$failcount"
  echo "review-branch: PASS — sentinel written; report: $report"
else
  cur_fails=0
  if [[ -f "$failcount" ]]; then
    saved_hash=$(sed -n '1p' "$failcount" 2>/dev/null)
    saved_count=$(sed -n '2p' "$failcount" 2>/dev/null)
    [[ "$saved_hash" == "$hash" ]] && cur_fails="${saved_count:-0}"
  fi
  printf '%s\n%s\n' "$hash" "$(( cur_fails + 1 ))" > "$failcount"
  echo "review-branch: FAIL ($(( cur_fails + 1 )) consecutive on this diff) — fix findings, commit, rerun. report: $report"
  exit 2
fi
}

main "$@"
