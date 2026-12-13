#!/usr/bin/env bash
# Pipe test for outcome-assert-gate.sh: the advice on a local copy of a shared
# test helper, beside the denial it must not replace. Runs the copy beside
# this file under a scratch HOME.
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
export HOME="$T/home"
mkdir -p "$HOME/.claude/hooks"
ln -s "$HERE" "$HOME/.claude/hooks/scripts"

R="$T/repo"
git init -q -b main "$R"
mkdir -p "$R/pkg/test" "$R/app/test" "$R/app/src"
printf 'export const json = (body) => new Response(JSON.stringify(body))\nexport function pick(el) { return el }\n' > "$R/pkg/test/fetch.js"
printf 'export const reply = () => 1\n' > "$R/app/test/other.test.js"
git -C "$R" add -A
git -C "$R" -c user.email=t@t -c user.name=t commit -q -m init

pass=0; fail=0
check() { # $1=desc $2=path $3=content $4=expected (advice|silent|deny)
  out=$(jq -n --arg p "$R/$2" --arg c "$3" '{tool_input:{file_path:$p,content:$c}}' |
    "$HERE/outcome-assert-gate.sh" 2>/dev/null)
  code=$?
  got=silent
  [[ "$(jq -r '.hookSpecificOutput.additionalContext // ""' <<<"$out" 2>/dev/null)" == *pkg/test/fetch.js* ]] && got=advice
  [[ $code -eq 2 ]] && got=deny
  if [[ "$got" == "$4" ]]; then pass=$((pass+1)); echo "PASS: $1"
  else fail=$((fail+1)); echo "FAIL: $1 — expected $4, got $got (exit $code)"; fi
}

check "a local copy of a shared helper gets advice naming its module" app/test/a.test.js \
  $'const json = (body) => new Response(body)\ntest("x", () => {})'                     advice
check "a function declaration counts too"            app/test/b.test.js 'function pick(el) { return el.firstChild }' advice
check "a helper no shared module exports is silent"  app/test/c.test.js 'const unrelated = () => 1'                  silent
check "a longer name sharing a prefix is silent"     app/test/d.test.js 'const jsonBody = () => 1'                   silent
check "an export in another test file is no module"  app/test/e.test.js 'const reply = () => 2'                      silent
check "a plain value of that name is silent"         app/test/f.test.js 'const json = 5'                             silent
check "a call-shape assertion is still denied"       app/test/g.test.js 'expect(spy).toHaveBeenCalled()'             deny
check "a source file is not judged"                  app/src/h.js       'const json = () => 1'                       silent

echo "---"
echo "$pass passed, $fail failed"
exit $((fail > 0))
