#!/usr/bin/env bash
# May a change of play go live? tools/play_check.sh NAME NEW OLD [PARTS]
#   NEW and OLD are folders of nets with switches, as svan.sim.compare takes them: models,reach=250 models
# Plays both on the same fresh tables at live thinking time, 6,000 to a part, in two runs on different
# tables, against every field in FIELDS (default: models/rival.net). The rule, for every change alike:
#   PASS when both runs over all fields lie above 0 with their whole 95% interval,
#   and no field lies below 0 with its whole interval. Anything else is FAIL.
# Before any work it requires a verified immutable manifest: EXPERIMENT defaults to NAME and must exist
# under docs/experiments/manifests/ID.json (tools/experiment.py open ...). Its tables must equal TABLES,
# and a stage that already has a verdict is refused. The pass or fail verdict is appended to
# docs/experiments/ledger.jsonl automatically (stage challenger).
# Where a NAME starts depends on the NAME, so no two changes are judged on tables picked for them.
# TABLES makes parts of another size only when the manifest pre-registered that size. Parts are kept in target/play/NAME: started again, it goes on where it stopped.
# GAUNTLET=1 runs the fast 5-field 6-max AIVAT Gauntlet (svan.sim.gauntlet.main) on two deterministic seeds derived from NAME.
set -euo pipefail

# Log every run, including failures, for the workspace review. Skipped when the
# workspace log directory is not writable, so the script stays portable.
RUN_LOG=${RUN_LOG:-${SVAN_WORK:-$HOME/work}/runs.tsv}
START_MS=$(date +%s%3N)
LOGGED=0
ARGS="$*"
PLAY_NAME=${1:-}
log_run() {
    local rc=$1
    [ "$LOGGED" = 1 ] && return 0
    [ -d "$(dirname "$RUN_LOG")" ] || return 0
    LOGGED=1
    printf '%s\t%s\t%s\t%s\t%s\n' \
        "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "play_check${PLAY_NAME:+:$PLAY_NAME}" "$rc" \
        "$(( $(date +%s%3N) - START_MS ))" "play_check $ARGS" >>"$RUN_LOG"
}
trap 'log_run $?' EXIT

cd "$(dirname "$0")/.."
export PATH="$HOME/.blood/bin:$PATH"
export BLOOD_JOBS="${SVAN_BLOOD_JOBS:-${BLOOD_JOBS:-4}}"
export BLOOD_THREADS="${SVAN_BLOOD_THREADS:-${BLOOD_THREADS:-4}}"
if [ "${SVAN_SERIAL_HELD:-0}" != "1" ] && [ -x tools/serial.sh ]; then
    exec tools/serial.sh "$0" "$@"
fi
usage() { echo "Usage: tools/play_check.sh NAME NEW OLD [PARTS]"; }
case "${1:-}" in
    -h|--help) usage; exit 0 ;;
esac
[ "$#" -ge 3 ] || { usage >&2; exit 2; }
name=$1 new=$2 old=$3 parts=${4:-6} hands=${HANDS:-data/hands.jsonl}
tables=${TABLES:-6000}
fields=${FIELDS:-models/rival.net}
experiment=${EXPERIMENT:-$name}
gate_args=(gate-check "$experiment" --stage challenger)
if [ "${GAUNTLET:-0}" != 1 ]; then gate_args+=(--tables "$tables"); fi
exp_line=$(python3 -I tools/experiment.py "${gate_args[@]}") || { echo "experiment manifest refused for $experiment: open docs/experiments/manifests/$experiment.json first" >&2; exit 2; }
exp_hash=${exp_line##*hash=}
dir=target/play/$name; mkdir -p "$dir"
record_gate() { # VERDICT RESULT
    python3 -I tools/experiment.py record "$experiment" --stage challenger --verdict "$1" --result "$2" --evidence "$dir" || echo "warning: gate result was not recorded in the ledger" >&2
}
if [ "${GAUNTLET:-0}" = 1 ]; then
    [ -x target/play/gauntlet ] || { mkdir -p target/play; blood build --release svan.sim.gauntlet.main -o target/play/gauntlet; }
    rival=$(printf '%s\n' $fields | head -n1)
    scale=${SCALE:-100}
    live_flags=()
    [ -z "${GAUNTLET_LIVE:-}" ] || read -r -a live_flags <<<"$GAUNTLET_LIVE"
    base=$((1 + $(printf %s "$name" | cksum | cut -d' ' -f1) % 10000))
    overall=0
    for run in 1 2; do
        seed=$((base + (run - 1) * 7919))
        log="$dir/gauntlet-$run.log"
        if ! target/play/gauntlet "$hands" "$new,atlas" "$old,atlas" "$rival,atlas" "$seed" "$scale" "${live_flags[@]}" >"$log" 2>&1; then
            cat "$log"
            overall=1
            break
        fi
        cat "$log"
        grep -q '^GAUNTLET: PASS$' "$log" || { overall=1; break; }
    done
    if [ "$overall" = 0 ]; then
        record_gate pass "gauntlet scale=$scale seeds=$base,$((base + 7919)) experiment=$experiment"
        echo PASS
        exit 0
    fi
    record_gate fail "gauntlet scale=$scale seeds=$base,$((base + 7919)) experiment=$experiment"
    echo FAIL
    exit 1
fi
[ -x target/play/compare ] || { mkdir -p target/play; blood build --release svan.sim.compare.main -o target/play/compare; }
said="$new against $old, $parts parts, $tables tables, fields: $fields, experiment: $experiment@$exp_hash, $(sha256sum target/play/compare | cut -c1-12)"
[ -f "$dir/what" ] || echo "$said" >"$dir/what"
[ "$(cat "$dir/what")" = "$said" ] || { echo "$dir holds another test: $(cat "$dir/what")"; exit 2; }
from=$((1000000 + $(printf %s "$name" | cksum | cut -d' ' -f1) % 4000 * 1000000))
read -r -a field_list <<<"$fields"
field_count=${#field_list[@]}
field_stride=$(( parts * tables > 100000 ? parts * tables : 100000 ))
run_stride=$(( field_count * field_stride > 500000 ? field_count * field_stride : 500000 ))
cores=$(command -v cores || true); [ -n "$cores" ] || [ ! -x ~/bin/cores ] || cores=~/bin/cores
core_range=${SVAN_CORES:-1-4}
part_seed() { # RUN FIELDNUMBER PART -> disjoint deal-stream offset per (run, field, part)
    echo $((from + ($1 - 1) * run_stride + $2 * field_stride + $3 * tables))
}
part() { # RUN FIELDNUMBER FIELD PART
    local f="$dir/$1-$2-$4.log"
    grep -q '^A minus B' "$f" 2>/dev/null && return 0
    local seed
    seed=$(part_seed "$1" "$2" "$4")
    ${cores:+$cores "$core_range"} target/play/compare "$hands" "$new,atlas" "$old,atlas" "$3,atlas" "$tables" live "$seed" >"$f.tmp" 2>&1 && mv "$f.tmp" "$f"
}
overall=0
for run in 1 2; do
    k=0
    for field in $fields; do
        for ((i = 0; i < parts; i += 1)); do
            part "$run" "$k" "$field" "$i" || { echo "FAIL: a compare part failed"; exit 1; }
        done
        k=$((k + 1))
    done
    if ! python3 -I - "$dir" "$run" "$parts" $fields <<'P' | tee "$dir/summary-$run.txt"
import glob, re, sys
dir, run, parts, fields = sys.argv[1], sys.argv[2], int(sys.argv[3]), sys.argv[4:]
def total(pattern, want):
    r = [tuple(map(float, re.search(r'over (\d+) tables: (\S+) .*error ([\d.e-]+)\)', open(f).read()).groups())) for f in sorted(glob.glob(pattern))]
    assert len(r) == want, f'expected {want} logs for {pattern}, got {len(r)}'
    n = sum(a for a, _, _ in r); m = sum(a * b for a, b, _ in r) / n; e = 1.96 * sum((a / n * c) ** 2 for a, _, c in r) ** .5
    return n, m, m - e, m + e
good = True
for k, name in enumerate(fields):
    n, m, low, high = total(f'{dir}/{run}-{k}-*.log', parts); good &= high >= 0
    print(f'run {run}, {name}: {m:.1f} chips a table, {low:.1f} to {high:.1f}, {n:.0f} tables')
n, m, low, high = total(f'{dir}/{run}-*.log', parts * len(fields)); good &= low > 0
print(f'run {run}, all: {m:.1f} chips a table, {low:.1f} to {high:.1f}, {n:.0f} tables')
sys.exit(not good)
P
    then
        overall=1
        break
    fi
done
result_text=$(grep -h '^run .*, all:' "$dir"/summary-*.txt 2>/dev/null | tr '\n' ';' | sed 's/;$//')
[ -n "$result_text" ] || result_text="gate did not finish"
if [ "$overall" = 0 ]; then
    record_gate pass "$result_text"
    echo PASS
else
    record_gate fail "$result_text"
    echo FAIL
    exit 1
fi
