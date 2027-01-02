#!/usr/bin/env bash
# One command that says whether this checkout is fit to ship, and how it compares with the last time
# we were sure. tools/validate.sh [HANDS]   the checks of every day, a few minutes
#           tools/validate.sh --keep    the same, and stores the numbers in tools/validate.baseline
# Facts (tests, rules, answers) must be as they were or better: a difference fails. Times depend on what
# else the computer does, so a slow one is only pointed out. Whether a change plays better is another
# question: svan.sim.compare and svan.sim.rivals answer it.
set -uo pipefail

# Log every run, including failures, for the workspace review. Skipped when the
# workspace log directory is not writable, so the script stays portable.
RUN_LOG=${RUN_LOG:-${SVAN_WORK:-$HOME/work}/runs.tsv}
START_MS=$(date +%s%3N)
LOGGED=0
ARGS="$*"
log_run() {
    local rc=$1
    [ "$LOGGED" = 1 ] && return 0
    [ -d "$(dirname "$RUN_LOG")" ] || return 0
    LOGGED=1
    printf '%s\t%s\t%s\t%s\t%s\n' \
        "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "validate" "$rc" \
        "$(( $(date +%s%3N) - START_MS ))" "validate $ARGS" >>"$RUN_LOG"
}
cut= kill_pid=
cleanup_venue() {
    [ -z "${cut:-}" ] || kill "$cut" 2>/dev/null || true
    [ -z "${kill_pid:-}" ] || kill "$kill_pid" 2>/dev/null || true
}
finish() {
    local rc=$?
    cleanup_venue
    log_run "$rc"
}
trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

cd "$(dirname "$0")/.."
export PATH="$HOME/.blood/bin:$PATH"
BLOOD_TOOLCHAIN=$(sed -n 's/.*toolchain: "\(.*\)".*/\1/p' package.blood); export BLOOD_TOOLCHAIN
export BLOOD_JOBS="${SVAN_BLOOD_JOBS:-${BLOOD_JOBS:-4}}"
export BLOOD_THREADS="${SVAN_BLOOD_THREADS:-${BLOOD_THREADS:-4}}"
if [ "${SVAN_SERIAL_HELD:-0}" != "1" ] && [ -x tools/serial.sh ]; then
    exec tools/serial.sh "$0" "$@"
fi
keep=0; [ "${1:-}" = --keep ] && { keep=1; shift; }
hands=${1:-data/hands.jsonl}
base=tools/validate.baseline
log=target/validate; mkdir -p "$log"; : >"$log/now"
bad=0
ok()   { printf 'ok    %s\n' "$*"; }
fail() { printf 'FAIL  %s\n' "$*"; bad=1; }
warn() { printf 'look  %s\n' "$*"; }
was()  { sed -n "s/^$1 //p" "$base" 2>/dev/null; }
# run NAME COMMAND...: output goes to a file, shown when it fails.
run() { local n=$1; shift; "$@" >"$log/$n.log" 2>&1 || { fail "$n"; tail -15 "$log/$n.log"; return 1; }; }
# number NAME VALUE same|least|most|time|size|play: holds it against the stored one.
number() {
    local n=$1 v=$2 rule=$3 old; old=$(was "$n"); echo "$n $v" >>"$log/now"
    if [ -z "$v" ]; then fail "$n: no number came out"; return; fi
    if [ -z "$old" ]; then ok "$n $v (nothing to compare with)"; return; fi
    case $rule in
        same)  [ "$v" = "$old" ] && ok "$n $v" || fail "$n is $v, was $old" ;;
        least) [ "$v" -ge "$old" ] && ok "$n $v" || fail "$n is $v, was $old" ;;
        most)  [ "$v" -le "$old" ] && ok "$n $v" || fail "$n is $v, was $old" ;;
        time)  [ "$v" -le $((old * 2)) ] && ok "$n $v ms (was $old)" || warn "$n took $v ms, was $old: slower, or a busy computer" ;;
        play)  [ "$v" = "$old" ] && ok "$n as before" || warn "$n changed: this version plays differently. Meant? Then it needs compare and rivals" ;;
        size)  [ "$v" -le $((old * 3 / 2)) ] && ok "$n $v (was $old)" || warn "$n is $v, was $old" ;;
    esac
}

echo "== build: Blood $BLOOD_TOOLCHAIN"
run packages blood pkg fetch && run check blood check && ok "checks" || exit 1
lint_rc=0
blood lint >"$log/lint.log" 2>&1 || lint_rc=$?
if [ "$lint_rc" -gt 1 ] || grep -q '^error' "$log/lint.log"; then
    fail "blood lint failed (exit $lint_rc)"
    tail -n 20 "$log/lint.log" >&2
    exit 1
fi
number lint_warnings "$(grep -c ': warning lint' "$log/lint.log" || true)" most
for p in "svan.main svan" "svan.web.main svan-web" "svan.update.main svan-update" "svan.sim.replaycheck.main v-replay" \
         "svan.sim.checks.main v-checks" "svan.sim.compare.main v-compare" "svan.sim.pace.main v-pace" "svan.solve.speed.main v-solve" \
         "svan.sim.referee.main v-referee" "svan.sim.fulldisk.main v-full" "svan.sim.equitycheck.main v-equitycheck" \
         "svan.sim.nets.main v-nets" "svan.sim.ops.main v-ops" "svan.sim.dailyreport.main v-dailyreport" \
         "svan.sim.lab.main v-lab" "svan.sim.potcheck.main v-potcheck"; do
    set -- $p; run "build-$2" blood build --release "$1" -o "target/$2" || exit 1
done
ok "all programs build"

echo "== right"
# Building the atlas alone can take the whole default minute on a busy computer.
run tests blood test --release --guard --timeout "svan.engine.the atlas agrees with ranking a board by hand=600"
number tests_passed "$(sed -n 's/.* passed=\([0-9]*\).*/\1/p' "$log/tests.log" | tail -1)" least
number tests_not_passed "$(sed -n 's/.* failed=\([0-9]*\) skipped=\([0-9]*\) refused=\([0-9]*\).*/\1 \2 \3/p' "$log/tests.log" | tail -1 | awk '{print $1+$2+$3}')" same
run bot-check target/svan --check && ok "the bot plays a spot by itself"
run web-check env SVAN_PAGE=src/web/page target/svan-web --check && ok "the page is whole"
run web-assets python3 -I tools/web_assets_check.py && ok "every web asset is served and linked"
if command -v node >/dev/null; then
    run page-check node tools/page_check.mjs && ok "the page lets no stranger's text become HTML"
    said=$(node tools/browser_check.mjs 2>&1) && ok "every page in a browser: $said" || fail "the pages in a browser: $(echo "$said" | head -5)"
else
    warn "node is missing: page checks were skipped"
fi
# The nets built into the program are the ones in models/, which are the ones that were measured.
run nets tools/build_nets.py check && ok "$(tail -1 "$log/nets.log")"
run nets-blood target/v-nets check && ok "nets (Blood): $(tail -1 "$log/nets-blood.log")"
run leak-check python3 -I tools/leak_check_test.py && ok "leak_check schema tests: $(tail -1 "$log/leak-check.log")"
run experiment-test python3 -I tools/experiment_test.py && ok "experiment manifest/ledger tests: $(tail -1 "$log/experiment-test.log" | tr -d '\n')"
run lab-build python3 -I tools/lab_build_test.py && ok "lab_build fixture tests: $(tail -1 "$log/lab-build.log")"
run lab-equiv python3 -I tools/lab_equiv_test.py target/v-lab && ok "lab builder Blood/Python equivalence: $(tail -1 "$log/lab-equiv.log")"
run ops-equiv python3 -I tools/ops_equiv_test.py target/v-ops && ok "ops panel Blood/Python equivalence: $(tail -1 "$log/ops-equiv.log")"
run daily-equiv python3 -I tools/dailyreport_equiv_test.py target/v-dailyreport && ok "daily report Blood/Python equivalence: $(tail -1 "$log/daily-equiv.log")"

# Cards, betting rules and side pots against a second opinion that shares no code with ours.
run referee tools/referee.py target/v-referee 100000 && ok "the referee agrees: $(grep -c " 0 wrong" "$log/referee.log") of 2 parts"
run pot-oracle python3 -I tools/pot_oracle_check.py target/v-potcheck 100000 && ok "the payout oracle agrees on adversarial profiles"
run equitycheck tools/equity_referee.py target/v-equitycheck && ok "the equity differential verifier agrees"
# The players of the field tests stand on the same referee.
run field tools/independent_field.py check && ok "the field tests' own players keep the rules"
# Not random orders of what can happen to a bot and to the updater but all of them, in rows of four. Without the
# guard, which makes these a hundred times slower.
run orders env ORDERS=4 blood test --release --show-output -k "every order of" && sed -n 's/^\(.*rows of .*\)$/ok    every order: \1/p' "$log/orders.log" | sort -u
# A full disk may cost lines, never damage one.
tools/full_disk.sh target/v-full >"$log/full.log" 2>&1; case $? in 0) ok "a full disk: $(tail -1 "$log/full.log")" ;; 3) warn "a full disk was not tried: $(tail -1 "$log/full.log")" ;; *) fail "a full disk: $(tail -1 "$log/full.log")" ;; esac

# The real program at five tables of a venue of our own, run strictly one at a time.
run rubbish tools/pretend_venue.py target/svan rubbish 40 && ok "rubbish at one table, the others play on: $(sed -n 's/.*hands in all: //p' "$log/rubbish.log") hands"
tools/pretend_venue.py target/svan cut 75 >"$log/cut.log" 2>&1 && ok "lines cut in the middle of an answer: every turn answered once" || fail "lines cut in the middle of an answer: $(grep FAULT "$log/cut.log" | head -1)"
tools/pretend_venue.py target/svan kill 90 >"$log/kill.log" 2>&1 && ok "killed in the middle of a hand: every turn answered once, every whole hand logged once" || fail "killed in the middle of a hand: $(grep FAULT "$log/kill.log" | head -1)"

if [ -s "$hands" ]; then
    echo "== the same answers as before, on $hands"
    run replay target/v-replay "$hands"
    number replay_"$(wc -l <"$hands")" "$(tr -d ' ' <"$log/replay.log")" same
    # A build against itself must differ by nothing at all: same cards, same dice, same moves.
    run itself target/v-compare "$hands" models models models/rival.net 200
    grep -q '^A minus B over 200 tables: 0\.0 chips' "$log/itself.log" && ok "a build against itself: 0 chips" || fail "a build against itself: $(head -1 "$log/itself.log")"
    # Every seven-card hand there is, seven cards against the best five of them, and two million random hands of betting.
    run rules target/v-checks "$hands" models
    for w in "0 of 9 kinds counted wrong" "0 of 2000000 differ" "0 of 2000000 hands broke a rule"; do
        grep -q "$w" "$log/rules.log" && ok "$w" || fail "not: $w"
    done
else
    warn "no hands at $hands: tools/setup.sh fetches them. Replaying and comparing were left out"
fi

# With the table of boards, as the bots play, and without a time limit: one core is cut off before four are.
run pace target/v-pace 3 60000 atlas 1 4
prints() { sed -n "s/^$1 workers.*print //p" "$log/pace.log" | tr '\n' ' '; }
[ -n "$(prints 1)" ] && [ "$(prints 1)" = "$(prints 4)" ] && ok "one core or four: the same answers" || fail "the number of cores changes the answers"
number answers "$(prints 1 | tr -d ' ')" play

echo "== speed"
for c in 0 3 4 5; do number think_${c}_cards_ms "$(sed -n "s/^4 workers, $c cards.*p50 \([0-9]*\) ms.*/\1/p" "$log/pace.log")" time; done
# Play-strength latency budget (TKT-0328): median of the street p50s < 150 ms, max p50 < 2000 ms.
lat_vals=$(for c in 0 3 4 5; do sed -n "s/^4 workers, $c cards.*p50 \([0-9]*\) ms.*/\1/p" "$log/pace.log"; done)
lat_median=$(printf '%s\n' $lat_vals | sort -n | awk '{a[NR]=$1} END{if (NR>=4) print int((a[2]+a[3])/2)}')
lat_max=$(printf '%s\n' $lat_vals | sort -n | tail -1)
if [ -n "$lat_median" ] && [ "$lat_median" -lt 150 ]; then ok "latency median $lat_median ms (budget 150 ms)"; else fail "latency median ${lat_median:-missing} ms is not below 150 ms budget"; fi
if [ -n "$lat_max" ] && [ "$lat_max" -lt 2000 ]; then ok "latency max $lat_max ms (budget 2000 ms)"; else fail "latency max ${lat_max:-missing} ms is not below 2000 ms budget"; fi
number latency_median_ms "$lat_median" most
number latency_max_ms "$lat_max" most
run solve target/v-solve 100
number solve_river_ms "$(sed -n 's/.*: \([0-9]*\) ms.*/\1/p' "$log/solve.log")" time
number bot_kb "$(($(stat -c %s target/svan) / 1024))" size

echo "== perf-guard (deterministic Blood profile)"
# Rejects regressions in static instructions, traps, buf-guards, hot spills,
# and runtime heap allocations/bytes/buffer-copies. Hardware counters are
# unavailable on this host (perf_event_paranoid=3), so all signals are Blood-native.
# Revert this section and the perf-guard keys in tools/validate.baseline to roll back.
perf_json_val() {
    python3 - "$1" "$2" "$3" <<'PY'
import json, sys
path, kind, key = sys.argv[1], sys.argv[2], sys.argv[3]
with open(path, encoding="utf-8") as f:
    d = json.load(f)
if not d.get("ok"):
    sys.exit(1)
if kind == "alloc":
    v = (d.get("alloc") or {}).get(key)
elif kind == "census":
    v = (d.get("static_census") or {}).get(key)
elif kind == "spill":
    hits = [h.get("spills") for h in (d.get("hot") or []) if h.get("fn_name") == key]
    v = hits[0] if hits else None
else:
    v = None
if v is None:
    sys.exit(1)
print(int(v))
PY
}
if run perf-solve-alloc blood profile --alloc --no-checksum --runs 1 --warmup 0 --format=json --bin target/v-solve -- 50; then
    number solve_heap_allocs "$(perf_json_val "$log/perf-solve-alloc.log" alloc heap_allocs)" most
    number solve_heap_bytes  "$(perf_json_val "$log/perf-solve-alloc.log" alloc heap_bytes)" most
    number solve_buf_copies  "$(perf_json_val "$log/perf-solve-alloc.log" alloc buffer_copies)" most
fi
if run perf-pace-alloc blood profile --alloc --no-checksum --runs 1 --warmup 0 --format=json --bin target/v-pace -- 1 60000 1; then
    number pace_heap_allocs "$(perf_json_val "$log/perf-pace-alloc.log" alloc heap_allocs)" most
    number pace_heap_bytes  "$(perf_json_val "$log/perf-pace-alloc.log" alloc heap_bytes)" most
    number pace_buf_copies  "$(perf_json_val "$log/perf-pace-alloc.log" alloc buffer_copies)" most
fi
if run perf-solve-static blood profile --release --static --limit 100 --format=json svan.solve.speed.main; then
    number solve_static_insns      "$(perf_json_val "$log/perf-solve-static.log" census total_insns)" most
    number solve_static_traps      "$(perf_json_val "$log/perf-solve-static.log" census trap_calls)" most
    number solve_static_buf_guards "$(perf_json_val "$log/perf-solve-static.log" census buf_guard_calls)" most
    number solve_walk_into_spills  "$(perf_json_val "$log/perf-solve-static.log" spill svan.solve.walk_into)" most
    number solve_side_spills       "$(perf_json_val "$log/perf-solve-static.log" spill svan.solve.side)" most
fi
if run perf-pace-static blood profile --release --static --limit 100 --format=json svan.sim.pace.main; then
    number pace_static_insns         "$(perf_json_val "$log/perf-pace-static.log" census total_insns)" most
    number pace_static_traps         "$(perf_json_val "$log/perf-pace-static.log" census trap_calls)" most
    number pace_static_buf_guards    "$(perf_json_val "$log/perf-pace-static.log" census buf_guard_calls)" most
    number pace_eval_thought_spills  "$(perf_json_val "$log/perf-pace-static.log" spill svan.engine.Brain.eval_thought)" most
    number pace_finish_with_spills   "$(perf_json_val "$log/perf-pace-static.log" spill svan.engine.Scene.finish_with)" most
fi

echo "== documents and services"
missing=$(find docs -name '*.md' -print0 | xargs -0 grep -rhoE 'svan(\.[a-z]+)+\.main\b' README.md | sort -u | while read -r m; do
    f=src/$(echo "${m#svan.}" | sed 's/\.main$//; s,\.,/,g'); [ "$m" = svan.main ] || [ -f "$f.blood" ] || [ -f "$f/main.blood" ] || echo "$m"; done)
[ -z "$missing" ] && ok "every program the documents name exists" || fail "named in the documents but gone: $missing"
said=$(tools/api_check.py) && ok "$said" || fail "$said"
for d in src/*/; do d=$(basename "$d"); grep -q "\`src/$d\`" docs/layout.md || fail "src/$d is not in docs/layout.md"; done
if command -v systemd-analyze >/dev/null; then
    wrong=$(systemd-analyze verify deploy/*.service deploy/*.timer 2>&1 | grep 'deploy/svan-' || true)
    [ -z "$wrong" ] && ok "the service files are sound" || fail "$wrong"
fi

[ "$keep" = 1 ] && [ "$bad" = 0 ] && { cp "$log/now" "$base"; echo "stored in $base"; }
[ "$bad" = 0 ] && echo "PASS" || { echo "FAIL: details in $log/"; exit 1; }
