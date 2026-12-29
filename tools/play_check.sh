#!/usr/bin/env bash
# May a change of play go live? tools/play_check.sh NAME NEW OLD [PARTS]
#   NEW and OLD are folders of nets with switches, as svan.sim.compare takes them: models,reach=250 models
# Plays both on the same fresh tables at live thinking time, 6,000 to a part, in two runs on different
# tables, against every field in FIELDS (default: models/rival.net). The rule, for every change alike:
#   PASS when both runs over all fields lie above 0 with their whole 95% interval,
#   and no field lies below 0 with its whole interval. Anything else is FAIL.
# Where a NAME starts depends on the NAME, so no two changes are judged on tables picked for them.
# TABLES makes parts of another size, for trying the script. Parts are kept in target/play/NAME: started again, it goes on where it stopped.
set -euo pipefail
cd "$(dirname "$0")/.."
name=$1 new=$2 old=$3 parts=${4:-6} hands=${HANDS:-data/hands.jsonl}
tables=${TABLES:-6000}
fields=${FIELDS:-models/rival.net}
dir=target/play/$name; mkdir -p "$dir"
[ -x target/play/compare ] || { mkdir -p target/play; blood build --release svan.sim.compare.main -o target/play/compare; }
said="$new against $old, $parts parts, fields: $fields, $(sha256sum target/play/compare | cut -c1-12)"
[ -f "$dir/what" ] || echo "$said" >"$dir/what"
[ "$(cat "$dir/what")" = "$said" ] || { echo "$dir holds another test: $(cat "$dir/what")"; exit 2; }
from=$((1000000 + $(printf %s "$name" | cksum | cut -d' ' -f1) % 4000 * 1000000))
cores=$(command -v cores || true); [ -n "$cores" ] || [ ! -x ~/bin/cores ] || cores=~/bin/cores
part() { # RUN FIELDNUMBER FIELD PART
    local f="$dir/$1-$2-$4.log"
    grep -q '^A minus B' "$f" 2>/dev/null && return 0
    ${cores:+$cores 4-8} target/play/compare "$hands" "$new,atlas" "$old,atlas" "$3,atlas" "$tables" live $((from + ($1 - 1) * 500000 + $4 * tables)) >"$f.tmp" 2>&1 && mv "$f.tmp" "$f"
}
for run in 1 2; do
    k=0
    for field in $fields; do
        for ((i = 0; i < parts; i += 2)); do
            p1= p2=
            part $run $k "$field" $i & p1=$!
            if [ $((i + 1)) -lt "$parts" ]; then part $run $k "$field" $((i + 1)) & p2=$!; fi
            bad=0
            wait "$p1" || bad=1
            [ -z "$p2" ] || wait "$p2" || bad=1
            [ "$bad" = 0 ] || { echo "FAIL: a compare part failed"; exit 1; }
        done
        k=$((k + 1))
    done
    python3 -I - "$dir" "$run" "$parts" $fields <<'P' || { echo FAIL; exit 1; }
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
done
echo PASS
