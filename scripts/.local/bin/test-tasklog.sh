#!/usr/bin/env bash
# Pipe-test suite for tasklog and its worklog/vanlog names.
# Builds throwaway repos whose origins are fake Acme, vanillin and
# personal URLs; nothing is fetched. TASKLOG_DIR keeps the DBs in a temp dir.
set -u
BIN="${BIN:-$(cd "$(dirname "$0")" && pwd)}"
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
export TASKLOG_DIR="$T/db"
unset CLAUDE_CODE_SESSION_ID

mkrepo() { # $1=dir $2=origin url
  git init -q -b main "$1"
  git -C "$1" remote add origin "$2"
}
mkrepo "$T/core" https://github.com/Acme-io/core.git
mkrepo "$T/core-ssh" git@github.com:acme-co/core
mkrepo "$T/web" https://github.com/Acme-io/web
mkrepo "$T/core-sshurl" ssh://git@github.com/Acme-io/core.git
mkrepo "$T/core-token" https://x-access-token:t0k@github.com/Acme-io/core/
mkrepo "$T/van" https://github.com/parkrw/vanillin.git
mkrepo "$T/other" https://github.com/parkrw/gorag.git
git init -q -b main "$T/noorigin"

pass=0; fail=0
ok() { pass=$((pass+1)); echo "PASS: $1"; }
ko() { fail=$((fail+1)); echo "FAIL: $1 — $2"; }
# $1=desc $2=cwd $3=expected exit, then the command; stdout lands in $out
run() {
  local desc=$1 cwd=$2 want=$3; shift 3
  out=$(cd "$cwd" && "$@" 2>"$T/err"); local got=$?
  if [[ $got == "$want" ]]; then ok "$desc"; else ko "$desc" "exit $got, want $want: $(cat "$T/err")"; fi
}
sql() { # $1=db file $2=query — prints the first column of the first row
  node -e 'const { DatabaseSync } = require("node:sqlite");
    const row = new DatabaseSync(process.argv[1]).prepare(process.argv[2]).get();
    process.stdout.write(String(row && Object.values(row)[0]))' "$1" "$2"
}
has() { # $1=desc $2=needle — in the last run's stdout
  if [[ "$out" == *"$2"* ]]; then ok "$1"; else ko "$1" "missing [$2] in: $out"; fi
}

# The name guard, both ways
run "vanlog refuses in core"                 "$T/core"     2 "$BIN/vanlog" plan list
run "worklog refuses in vanillin"              "$T/van"      2 "$BIN/worklog" plan list
run "worklog refuses in a personal repo"       "$T/other"    2 "$BIN/worklog" plan list
run "tasklog refuses a repo no name owns"    "$T/other"    2 "$BIN/tasklog" plan list
run "tasklog refuses a repo with no origin"  "$T/noorigin" 2 "$BIN/tasklog" plan list
run "tasklog picks work from a core origin"    "$T/core"     0 "$BIN/tasklog" plan list
[[ -f "$TASKLOG_DIR/work.db" && ! -f "$TASKLOG_DIR/van.db" ]] && ok "tasklog in core opens work.db" || ko "tasklog in core opens work.db" "$(ls "$TASKLOG_DIR")"
ln -s "$BIN/tasklog" "$T/constructorlog"
run "an inherited Object key is not a name"  "$T/core"     0 "$T/constructorlog" plan list
run "worklog runs in core"                     "$T/core"     0 "$BIN/worklog" plan list
run "vanlog runs in vanillin"                "$T/van"      0 "$BIN/vanlog" plan list
[[ -f "$TASKLOG_DIR/work.db" && -f "$TASKLOG_DIR/van.db" ]] && ok "the names keep separate DBs" || ko "the names keep separate DBs" "$(ls "$TASKLOG_DIR")"

# Migration from an empty DB
got=$(sql "$TASKLOG_DIR/work.db" "SELECT (SELECT user_version FROM pragma_user_version) || ' ' || (SELECT journal_mode FROM pragma_journal_mode) || ' ' || (SELECT group_concat(name) FROM (SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name))")
[[ $got == "1 wal decisions,events,flakes,plans,prs,suite_runs" ]] && ok "migrates a fresh DB to the current version" || ko "migrates a fresh DB to the current version" "$got"

# State round trip
run "plan add"                                "$T/core" 0 "$BIN/worklog" plan add platform-overview --path PLAN.md --title "Platform overview"
run "a second plan with the same slug fails"  "$T/core" 1 "$BIN/worklog" plan add platform-overview
run "state on an unknown plan fails"          "$T/core" 1 "$BIN/worklog" state nope P1 building
run "plan add rejects a blank slug"           "$T/core" 1 "$BIN/worklog" plan add ""
run "event rejects a blank code"              "$T/core" 1 "$BIN/worklog" event platform-overview " " note
run "state rejects an unknown state"          "$T/core" 1 "$BIN/worklog" state platform-overview P1 done
run "state rejects a non-numeric --pr"        "$T/core" 1 "$BIN/worklog" state platform-overview P5 ready --pr abc
run "state sets a row"                       "$T/core" 0 "$BIN/worklog" state platform-overview P5 building --branch overview-p5 --head abc123def456789 --subject "web: glance row" --worktree /wt/core-p5
run "state changes only what it names"        "$T/core" 0 "$BIN/worklog" state platform-overview P5 ready --pr 412
run "show reads the row back"                 "$T/core" 0 "$BIN/worklog" show --json platform-overview
row=$(jq -c '.[0] | [.code, .state, .pr, .branch, .head, .subject]' <<<"$out")
[[ $row == '["P5","ready",412,"overview-p5","abc123def456789","web: glance row"]' ]] && ok "the row keeps earlier fields" || ko "the row keeps earlier fields" "$row"
run "show prints a table"                     "$T/core" 0 "$BIN/worklog" show platform-overview
grep -qE '^plan +code +state +pr +branch +head +updated +subject$' <<<"$out" && ok "the table heads every column" || ko "the table heads every column" "$out"
grep -qE '^platform-overview +P5 +ready +412 +overview-p5 +abc123def456 +[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2} +web: glance row$' <<<"$out" && ok "the table cuts head to 12 and updated to the minute" || ko "the table cuts head to 12 and updated to the minute" "$out"
run "a worktree of core sees the same plan"   "$T/core-ssh" 0 "$BIN/worklog" show platform-overview
has "a worktree of core sees the same plan (row)" "overview-p5"
run "an ssh:// clone of core sees the same plan" "$T/core-sshurl" 0 "$BIN/worklog" show platform-overview
has "an ssh:// clone of core sees the same plan (row)" "overview-p5"
run "a token https clone of core sees the same plan" "$T/core-token" 0 "$BIN/worklog" show platform-overview
has "a token https clone of core sees the same plan (row)" "overview-p5"
run "state writes state events"               "$T/core" 0 "$BIN/worklog" log platform-overview P5
has "the first state event names its fields"  "state  building branch=overview-p5 worktree=/wt/core-p5 head=abc123def456789 subject=web: glance row"
has "the second state event names the PR"     "state  ready pr=412"
run "state merged"                            "$T/core" 0 "$BIN/worklog" state platform-overview P4 merged
run "state dropped"                           "$T/core" 0 "$BIN/worklog" state platform-overview P3 dropped
run "state blocked"                           "$T/core" 0 "$BIN/worklog" state platform-overview P2 blocked
run "show hides merged and dropped rows"      "$T/core" 0 "$BIN/worklog" show
[[ "$out" != *P4* && "$out" != *P3* && "$out" == *P5* && "$out" == *P2* ]] && ok "show hides merged and dropped rows (rows)" || ko "show hides merged and dropped rows (rows)" "$out"
run "show --all lists closed rows"            "$T/core" 0 "$BIN/worklog" show --all
[[ "$out" == *P4* && "$out" == *P3* ]] && ok "show --all lists closed rows (rows)" || ko "show --all lists closed rows (rows)" "$out"
run "plan list counts open rows"              "$T/core" 0 "$BIN/worklog" plan list
has "plan list counts open rows (count)"      "platform-overview  2     Platform overview"
run "log --since rejects a non-date"          "$T/core" 1 "$BIN/worklog" log platform-overview --since soon
run "log --since a future date is empty"      "$T/core" 0 "$BIN/worklog" log platform-overview --since 2999-01-01
[[ -z "$out" ]] && ok "log --since filters" || ko "log --since filters" "$out"

# Text from stdin passes through untouched
text=$'it\'s "done" — ran `git push origin main` && $(rm -rf /)\nsecond line'
out=$(cd "$T/core" && printf '%s' "$text" | "$BIN/worklog" event platform-overview P5 note - 2>&1) && ok "event reads stdin" || ko "event reads stdin" "$out"
got=$(sql "$TASKLOG_DIR/work.db" "SELECT text FROM events WHERE kind = 'note'")
[[ "$got" == "$text" ]] && ok "stdin text lands byte for byte" || ko "stdin text lands byte for byte" "$got"
out=$(cd "$T/core" && printf 'keep "hide" off\n' | "$BIN/worklog" decide platform-overview - --by human --quote "don't hide it" 2>&1) && ok "decide reads stdin" || ko "decide reads stdin" "$out"
run "event takes no text"                     "$T/core" 0 "$BIN/worklog" event platform-overview P6 started
run "a text-less event logs its kind alone"   "$T/core" 0 "$BIN/worklog" log platform-overview P6
[[ "$out" == *"  P6  started" && $(wc -l <<<"$out") -eq 1 ]] && ok "log of one code holds only that code" || ko "log of one code holds only that code" "$out"
run "log --since a past date keeps rows"      "$T/core" 0 "$BIN/worklog" log platform-overview P6 --since 2000-01-01
[[ "$out" == *"  P6  started" ]] && ok "log --since keeps rows on or after it" || ko "log --since keeps rows on or after it" "$out"
CLAUDE_CODE_SESSION_ID=sess-1 run "event records the session" "$T/core" 0 "$BIN/worklog" event platform-overview P5 review "round 1: 2 findings"
got=$(sql "$TASKLOG_DIR/work.db" "SELECT session FROM events WHERE kind = 'review'")
[[ "$got" == sess-1 ]] && ok "the session id is stored" || ko "the session id is stored" "$got"

# 20 concurrent writers all land, against a DB none of them has opened yet
export TASKLOG_DIR="$T/db-race"
pids=()
for i in $(seq 1 20); do
  (cd "$T/core" && "$BIN/worklog" plan add "race-$i" >/dev/null 2>>"$T/race.err") & pids+=($!)
done
for p in "${pids[@]}"; do wait "$p"; done
pids=()
for i in $(seq 1 20); do
  (cd "$T/core" && "$BIN/worklog" event race-1 R1 tick "writer $i" 2>>"$T/race.err") & pids+=($!)
done
for p in "${pids[@]}"; do wait "$p"; done
run "concurrent writers" "$T/core" 0 "$BIN/worklog" plan list
n=$(grep -c '^race-' <<<"$out")
[[ $n == 20 ]] && ok "20 concurrent first runs all add their plan" || ko "20 concurrent first runs all add their plan" "$n plans; $(cat "$T/race.err")"
got="$(sql "$TASKLOG_DIR/work.db" "SELECT journal_mode FROM pragma_journal_mode") $(ls "$TASKLOG_DIR" | grep -c '\.tmp$')"
[[ "$got" == "wal 0" ]] && ok "concurrent first runs leave one WAL DB and no temp files" || ko "concurrent first runs leave one WAL DB and no temp files" "$got; $(ls "$TASKLOG_DIR")"
run "concurrent events" "$T/core" 0 "$BIN/worklog" log race-1
n=$(grep -c 'tick  writer' <<<"$out")
[[ $n == 20 ]] && ok "20 concurrent events all land" || ko "20 concurrent events all land" "$n events; $(cat "$T/race.err")"
export TASKLOG_DIR="$T/db"

# Flakes
run "flake add"                               "$T/core" 0 "$BIN/worklog" flake add "chart-math > pointGrid" "load-sensitive"
run "flake add a second"                      "$T/core" 0 "$BIN/worklog" flake add "panel-table padding" "first note"
run "flake add of a known id replaces its note" "$T/core" 0 "$BIN/worklog" flake add "panel-table padding"
run "flake match" "$T/core" 0 sh -c "printf '%s\n' 'packages/ui/test/chart-math.test.js > chart-math > pointGrid spreads points' 'apps/web/test/glance-row.test.jsx > renders' '' | '$BIN/worklog' flake match"
[[ "$out" == $'KNOWN packages/ui/test/chart-math.test.js > chart-math > pointGrid spreads points\nNEW apps/web/test/glance-row.test.jsx > renders' ]] && ok "flake match sorts KNOWN and NEW" || ko "flake match sorts KNOWN and NEW" "$out"
run "flake add rejects an empty id"           "$T/core" 1 "$BIN/worklog" flake add ""
run "flake add rejects a blank id"            "$T/core" 1 "$BIN/worklog" flake add " "
run "flake match after an empty add"          "$T/core" 0 sh -c "printf '%s\n' 'apps/web/test/new.test.jsx > breaks' | '$BIN/worklog' flake match"
[[ "$out" == "NEW apps/web/test/new.test.jsx > breaks" ]] && ok "an empty flake id covers no test" || ko "an empty flake id covers no test" "$out"
run "flake list"                              "$T/core" 0 "$BIN/worklog" flake list
has "a matched flake counts its sighting"     "chart-math > pointGrid  1     $(date -u +%Y-%m-%d)"
has "an unmatched flake stays unseen"         "panel-table padding     0"
[[ "$out" != *"first note"* ]] && ok "a re-added flake drops its old note" || ko "a re-added flake drops its old note" "$out"
run "flakes belong to their repo"             "$T/van"  0 "$BIN/vanlog" flake list
[[ -z "$out" ]] && ok "flakes belong to their repo (empty)" || ko "flakes belong to their repo (empty)" "$out"
run "another Acme repo lists no core flakes" "$T/web" 0 "$BIN/worklog" flake list
[[ -z "$out" ]] && ok "another Acme repo lists no core flakes (empty)" || ko "another Acme repo lists no core flakes (empty)" "$out"
run "another Acme repo matches no core flakes" "$T/web" 0 sh -c "printf '%s\n' 'chart-math > pointGrid spreads points' | '$BIN/worklog' flake match"
[[ "$out" == "NEW chart-math > pointGrid spreads points" ]] && ok "a core flake does not cover another repo's red" || ko "a core flake does not cover another repo's red" "$out"
run "another Acme repo has none of core's plans" "$T/web" 0 "$BIN/worklog" plan list
[[ -z "$out" ]] && ok "plans belong to their repo" || ko "plans belong to their repo" "$out"
run "show in another Acme repo"           "$T/web"  1 "$BIN/worklog" show platform-overview
run "flake rm"                                "$T/core" 0 "$BIN/worklog" flake rm "panel-table padding"
run "flake add of a padded id"                "$T/core" 0 "$BIN/worklog" flake add " padded id "
run "flake rm takes the id flake add took"    "$T/core" 0 "$BIN/worklog" flake rm " padded id "
run "flake rm of an unknown id fails"        "$T/core" 1 "$BIN/worklog" flake rm "panel-table padding"

# Brief
run "brief renders" "$T/core" 0 "$BIN/worklog" brief platform-overview P5
has "brief heads with the plan title"         "# platform-overview P5 — Platform overview"
has "brief names the plan file"               "Plan: $(cd "$T/core" && pwd -P)/PLAN.md"
has "brief carries the worktree"              "- worktree: /wt/core-p5"
has "brief carries the PR row"                "- pr: 412"
has "brief carries the decision and quote"    $'keep "hide" off (human)\n  > don\'t hide it'
has "brief carries recent events"             "review: round 1: 2 findings"
has "brief carries the flakes"                '- `chart-math > pointGrid` — load-sensitive'
for i in $(seq -w 1 12); do (cd "$T/core" && "$BIN/worklog" event platform-overview P7 tick "e$i"); done
(cd "$T/core" && "$BIN/worklog" event platform-overview P8 tick "other code")
run "brief of a long log"                     "$T/core" 0 "$BIN/worklog" brief platform-overview P7
ticks=$(grep -o 'tick: e[0-9]*' <<<"$out" | tr '\n' ' ')
[[ "$ticks" == "tick: e03 tick: e04 tick: e05 tick: e06 tick: e07 tick: e08 tick: e09 tick: e10 tick: e11 tick: e12 " ]] && ok "brief keeps the last 10 events, oldest first" || ko "brief keeps the last 10 events, oldest first" "$ticks"
events=$(sed -n '/^## Last 10 events/,/^## Known flakes/p' <<<"$out" | grep -c '^- ')
[[ $events == 10 ]] && ok "brief holds only its own code's events" || ko "brief holds only its own code's events" "$events lines"
run "brief of a code with no row"             "$T/core" 0 "$BIN/worklog" brief platform-overview P9
has "brief says the row is missing"           "No row yet."
has "brief says a code has no events"         $'## Last 10 events\n\nNone recorded.'
run "plan add with no path or title"          "$T/core" 0 "$BIN/worklog" plan add bare
run "brief of a bare plan"                    "$T/core" 0 "$BIN/worklog" brief bare B1
[[ "$out" == $'# bare B1\n\nPlan: none recorded\n'* ]] && ok "brief heads a bare plan without title or path" || ko "brief heads a bare plan without title or path" "$out"
has "brief says the plan has no decisions"    $'## Decisions\n\nNone recorded.'
out=$(cd "$T/core" && printf 'ship it\n' | "$BIN/worklog" decide bare - --quote $'line one\nline two' 2>&1) && ok "decide with a multi-line quote" || ko "decide with a multi-line quote" "$out"
run "brief of a multi-line quote"             "$T/core" 0 "$BIN/worklog" brief bare B1
has "a decision with no --by names no one"    $'- '"$(date -u +%Y-%m-%d)"$' ship it\n'
has "every quote line stays in the blockquote" $'  > line one\n  > line two'
run "brief in a repo with no flakes"          "$T/web" 0 "$BIN/worklog" plan add web-plan
run "brief in a repo with no flakes (brief)"  "$T/web" 0 "$BIN/worklog" brief web-plan W1
has "brief says the repo has no flakes"       $'## Known flakes\n\nNone recorded.'

run "an unknown command fails"                "$T/core" 1 "$BIN/worklog" frob
# A failed write inside state or flake match leaves nothing half-written
export TASKLOG_DIR="$T/db-tx"
(cd "$T/core" && "$BIN/worklog" plan add tx && "$BIN/worklog" state tx T1 building && "$BIN/worklog" flake add one && "$BIN/worklog" flake add two) >/dev/null
sql "$TASKLOG_DIR/work.db" "CREATE TRIGGER no_state BEFORE INSERT ON events WHEN NEW.kind = 'state' AND NEW.text LIKE 'ready%' BEGIN SELECT RAISE(ABORT, 'injected'); END" >/dev/null
run "state fails when its event cannot be written" "$T/core" 1 "$BIN/worklog" state tx T1 ready
got=$(sql "$TASKLOG_DIR/work.db" "SELECT state FROM prs WHERE code = 'T1'")
[[ $got == building ]] && ok "the row keeps its state when its event fails" || ko "the row keeps its state when its event fails" "$got"
sql "$TASKLOG_DIR/work.db" "CREATE TRIGGER no_two BEFORE UPDATE ON flakes WHEN NEW.test_id = 'two' BEGIN SELECT RAISE(ABORT, 'injected'); END" >/dev/null
run "flake match fails when a sighting cannot be written" "$T/core" 1 sh -c "printf '%s\n' 'x one' 'x two' | '$BIN/worklog' flake match"
got=$(sql "$TASKLOG_DIR/work.db" "SELECT sum(seen) FROM flakes")
[[ $got == 0 ]] && ok "a failed match records no sighting" || ko "a failed match records no sighting" "$got"
export TASKLOG_DIR="$T/db"

# With TASKLOG_DIR unset or empty, the DB lands in ~/.local/state/claude/tasks
mkdir -p "$T/home"
(cd "$T/core" && HOME="$T/home" TASKLOG_DIR= "$BIN/worklog" plan list >/dev/null)
[[ -f "$T/home/.local/state/claude/tasks/work.db" ]] && ok "an empty TASKLOG_DIR uses the default dir" || ko "an empty TASKLOG_DIR uses the default dir" "$(find "$T/home" -name '*.db')"

run "an unknown plan subcommand fails"       "$T/core" 1 "$BIN/worklog" plan frob
grep -q 'plan add <slug> | plan list' "$T/err" && ok "plan frob prints plan usage" || ko "plan frob prints plan usage" "$(cat "$T/err")"
run "an unknown flake subcommand fails"       "$T/core" 1 "$BIN/worklog" flake frob
grep -q 'flake add <test_id> \[note\] | list | rm <test_id> | match' "$T/err" && ok "flake frob prints flake usage" || ko "flake frob prints flake usage" "$(cat "$T/err")"
run "too many arguments fail, not truncate"   "$T/core" 1 "$BIN/worklog" event platform-overview P5 note hello world
run "too few arguments fail"                  "$T/core" 1 "$BIN/worklog" state platform-overview P5
run "an inherited Object method is not a command" "$T/core" 1 "$BIN/worklog" toString
[[ "$out" != "[object Object]" ]] && ok "toString prints no garbage" || ko "toString prints no garbage" "$out"
run "an unknown option fails"                 "$T/core" 1 "$BIN/worklog" show --frob

echo "---"
echo "$pass passed, $fail failed"
exit $((fail > 0))
