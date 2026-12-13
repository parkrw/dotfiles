#!/usr/bin/env bash
# Pipe test for ftl-stop-gate.sh: a ship hand-off with no "Your calls:" line is
# named as not done. Runs the copy beside this file under a scratch HOME, so
# it judges this checkout and writes no real state.
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
export HOME="$T/home"
mkdir -p "$HOME/.claude/hooks/state"
ln -s "$HERE" "$HOME/.claude/hooks/scripts"

R="$T/repo"
git init -q -b main "$R"
git -C "$R" -c user.email=t@t -c user.name=t commit -q --allow-empty -m init
git -C "$R" switch -q -c feat/x

pass=0; fail=0
check() { # $1=desc $2=last message $3=expected (named|quiet)
  printf 'ship\np1\n\n' > "$HOME/.claude/hooks/state/ftl-mode-s1"
  out=$(jq -n --arg m "$2" --arg w "$R" '{session_id:"s1",prompt_id:"p1",last_assistant_message:$m,cwd:$w}' |
    "$HERE/ftl-stop-gate.sh")
  got=quiet
  grep -q 'no Your calls: line' <<<"$out" && got=named
  if [[ "$got" == "$3" ]]; then pass=$((pass+1)); echo "PASS: $1"
  else fail=$((fail+1)); echo "FAIL: $1 — expected $3, got $got"; fi
}

URL='https://github.com/acme/shop/pull/12'
check "a hand-off without the block is named"   "$URL"$'\nready'                              named
check "Your calls: none satisfies it"           "$URL"$'\nready\nYour calls: none'            quiet
check "a listed call satisfies it"              $'Your calls:\n- took: x - y\n'"$URL"         quiet
check "a mention mid-sentence does not"         "See Your calls: above."$'\n'"$URL"           named
check "a question is not judged as a hand-off"  'Which one?'                                  quiet

echo "---"
echo "$pass passed, $fail failed"
exit $((fail > 0))
