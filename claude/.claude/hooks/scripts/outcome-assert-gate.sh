#!/usr/bin/env bash
# outcome-assert-gate.sh — PreToolUse(Edit|Write|MultiEdit). Denies call-shape
# assertions, mock frameworks, and skipped tests in lines being added to a test
# file. Syntactic only: hand-rolled fakes and Bash-written files pass through
# to the review gate (review-branch.sh), which judges meaning. A JS test file
# that defines a helper a shared test module already exports gets advice
# naming that module, never a denial.
#
# Fails OPEN: a lint, not a permission gate.
# Kill switch: touch ~/.claude/hooks/.no-outcome-assert-gate
# Per repo, where the repo's own test conventions win: list its main checkout
# in ~/.claude/hooks/outcome-assert-off-repos, one absolute path per line;
# symlinked paths resolve.
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"

OFF_REPOS="$HOOKS_DIR/outcome-assert-off-repos"

check_disabled
require_jq
read_input

path=$(jq -r '.tool_input.file_path // ""' <<<"$INPUT")
# Basename, because a case glob's * also matches /: test_harness/app/retry.py
# would otherwise match test_*.py.
lang=
case "$(basename "$path")" in
  *_test.go) lang=go ;;
  *.test.[jt]s|*.test.[jt]sx|*.test.[cm][jt]s|*.spec.[jt]s|*.spec.[jt]sx|*.spec.[cm][jt]s) lang=js ;;
  test_*.py|*_test.py) lang=py ;;
  *_spec.rb|*_test.rb) lang=rb ;;
esac
# Jest runs every script under __tests__, whatever its name.
case "$path" in */__tests__/*.[jt]s|*/__tests__/*.[jt]sx|*/__tests__/*.[cm][jt]s) lang=js ;; esac
[[ -n "$lang" ]] || exit 0

dir=$(dirname "$path")
while [[ ! -d "$dir" ]]; do dir=$(dirname "$dir"); done

# Keyed on the main checkout of the file's repo, so linked worktrees share the
# opt-out and the session's cwd does not decide it. Both sides are resolved
# physically: on macOS /var and /tmp are symlinks into /private.
if [[ -f "$OFF_REPOS" ]] && common=$(git -C "$dir" rev-parse --path-format=absolute --git-common-dir 2>/dev/null); then
  root=$(cd "$(dirname "$common")" && pwd -P)
  while IFS= read -r listed || [[ -n "$listed" ]]; do
    [[ -d "$listed" && "$(cd "$listed" && pwd -P)" == "$root" ]] && exit 0
  done < "$OFF_REPOS"
fi

# Edit's new_string repeats its old_string anchor and Write resends the whole
# file, so judge the file the call would leave, by line count: a line is added
# when it occurs more often than in the file now or in HEAD, whichever is more.
# Re-anchoring nets zero, a move across edits is covered by HEAD, and a copied
# assert line still counts. Lines are compared with whitespace normalized, so
# re-indenting into a new block or gofmt realignment does not make one new.
normalize() { sed -E 's/^[[:space:]]+//; s/[[:space:]]+$//; s/[[:space:]]+/ /g'; }
current() { [[ -f "$path" ]] && normalize < "$path" || true; }
head_copy() { git -C "$(dirname "$path")" show "HEAD:./$(basename "$path")" 2>/dev/null | normalize || true; }
replaced() { jq -r '(.tool_input.edits // [.tool_input | select(.old_string)])[] | .old_string' <<<"$INPUT" | normalize; }
is_write=$(jq -r 'if .tool_input | has("content") then 1 else 0 end' <<<"$INPUT")
inserted=$(jq -r '.tool_input.content // empty, ((.tool_input.edits // [.tool_input | select(.new_string)])[] | .new_string)' <<<"$INPUT" | normalize)
# FILENAME, not NR==FNR: an empty stream would shift every later file. Counting
# in a hash keeps it linear; grep -f is quadratic and overran the hook timeout.
added=$(awk -v write="$is_write" '
  FILENAME == ARGV[1] { now[$0]++; next }
  FILENAME == ARGV[2] { head[$0]++; next }
  FILENAME == ARGV[3] { old[$0]++; next }
  { new[$0]++; if (!($0 in seen)) { seen[$0]; order[++n] = $0 } }
  END {
    for (i = 1; i <= n; i++) {
      l = order[i]
      after = write ? new[l] : now[l] - old[l] + new[l]
      if (after > (now[l] > head[l] ? now[l] : head[l])) print l
    }
  }' <(current) <(head_copy) <(replaced) - <<<"$inserted")

shared=""
if [[ "$lang" == js ]] && root=$(git -C "$dir" rev-parse --show-toplevel 2>/dev/null); then
  names=$({ grep -oE '^(export )?(async )?(function\*? +[A-Za-z_][A-Za-z0-9_]*|(const|let) +[A-Za-z_][A-Za-z0-9_]* *= *(async *)?(\(|function|[A-Za-z_][A-Za-z0-9_]* *=>))' <<<"$added" || true; } |
    sed -E 's/^(export )?(async )?(function\*?|const|let) +//; s/[^A-Za-z0-9_].*//' | sort -u | head -12 | paste -sd '|' -)
  if [[ -n "$names" ]]; then
    shared=$(git -C "$root" grep -n -E "^export (async )?(function\*?|const|let) +($names)([^A-Za-z0-9_]|\$)" -- \
      ':(glob)**/test/**' ':(glob)**/tests/**' ':(exclude,glob)**/*.test.*' ':(exclude,glob)**/*.spec.*' 2>/dev/null | head -5 || true)
  fi
fi

# Call-shape and mock names that are distinctive in any language go here. The
# rest are matched only in the language where they mean a mock or a skip: a Go
# `pending []string` field, a JS `{ pending: true }` state, and a test client's
# client.patch("/api") are ordinary code. ^ works: lines are trimmed.
# No bare callCount: a hand-rolled fake's counter goes to review, not here.
pats=(
  'toHaveBeenCalled|toBeCalled|calledWith|calledOnce'
  'AssertCalled|AssertNumberOfCalls|AssertExpectations|\.EXPECT\(\)|\.Times\('
  '(jest|vi)\.(fn|mock|spyOn)|sinon\.'
)
# A skip: option counts only with true or a string reason; skip: (page - 1) is
# pagination. Go's bare Skip( is a common method name (readers, scanners), so it
# counts only on a testing receiver; Skipf and SkipNow are testing's alone.
quote=$'[\'"`]'
case "$lang" in
  go) pats+=('\.Skip(f|Now)\(|((^|[^[:alnum:]_])(t|b|f|tb)|\.T\(\))\.Skip\(') ;;
  js) pats+=(
        '\.mock\.(calls|lastCall|results)'
        '(^|[^[:alnum:]_])(it|test|describe)(\.concurrent)?\.skip(If)?(\(|\.each)|(^|[^[:alnum:]_])x(it|describe|test)\('
        '(^|[^[:alnum:]_])(this|t|ctx|context)\.skip\('
        ',[[:space:]]*\{([^}]*[,[:space:]])?skip:[[:space:]]*(true|'"$quote"')'
      ) ;;
  py) pats+=(
        'assert_called|assert_has_calls|assert_not_called|assert_awaited'
        '(^|[^[:alnum:]_.])(patch(\.object|\.dict|\.multiple)?|Mock|AsyncMock|MagicMock|create_autospec)\('
        'mock\.(patch|Mock|MagicMock|AsyncMock)|mocker\.|@patch'
        'pytest\.(mark\.)?skip|unittest\.skip|skipTest\('
      ) ;;
  rb) pats+=(
        '(to|not_to|to_not) receive([[:space:](]|$)|have_received'
        '(^|[^[:alnum:]_])x(it|describe|context|specify)([[:space:]]|\()'
        '^(skip|pending)([[:space:]]+('"$quote"'|(if|unless)[[:space:]])|\(|$)'
        ',[[:space:]]*(skip|pending):[[:space:]]*(true|'"$quote"')'
      ) ;;
esac
pat=$(IFS='|'; echo "${pats[*]}")
hits=$(grep -E "$pat" <<<"$added" || true)
if [[ -z "$hits" ]]; then
  [[ -z "$shared" ]] && exit 0
  jq -n --arg r "A shared test module already exports a helper this edit defines. Import it, or keep the local one only where it differs:
$shared" '{hookSpecificOutput:{hookEventName:"PreToolUse",additionalContext:$r}}'
  exit 0
fi

{
  echo "Test standard: assert observable outcomes (results, return codes, emitted output, side effects), not call shape. No mock that neuters the path under test; inject a seam and assert the result. No skip: fix or delete."
  echo "$hits"
} >&2
exit 2
