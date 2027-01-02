#!/usr/bin/env bash
# The bots look at themselves: tools/daily.sh FOLDER OUT NAME [NAME...]
#   FOLDER holds copies of hands-*.jsonl and decisions-*.jsonl, OUT is the report, NAMEs are what the bots are called.
# Result, promise against result, turns without thought, time per decision; ALARM lines on top when a mark is missed.
set -euo pipefail
cd "$(dirname "$0")/.."
from=$(realpath "$1") out=$(realpath -m "$2"); shift 2
export PATH=$HOME/.blood/bin:$PATH
bin=target/daily-$(git rev-parse --short HEAD); mkdir -p "$bin" "$(dirname "$out")"
for m in results truth times knowledge dailyreport; do [ -x "$bin/$m" ] || blood build --release "svan.sim.$m.main" -o "$bin/$m" >/dev/null; done
tmp=$(mktemp -d); trap 'rm -r "$tmp"' EXIT
: >"$tmp/hands"
for f in "$from"/hands-*.jsonl; do
    [ -e "$f" ] && cat "$f" >>"$tmp/hands"
done
: >"$tmp/decisions"
for f in "$from"/decisions-*.jsonl; do
    [ -e "$f" ] && cat "$f" >>"$tmp/decisions"
done
"$bin/results" "$tmp/hands" "$tmp/decisions" "$@" >"$tmp/results"
"$bin/truth" "$tmp/hands" "$tmp/decisions" "$@" >"$tmp/truth"
"$bin/times" "$tmp/decisions" >"$tmp/times"
# The table of all decisions stays beside the report, as known.json and known.jsonl.
"$bin/knowledge" "$from" "$(dirname "$out")/known" "$@" >"$tmp/knowledge"
open=$([ -f "$from/web/incidents.json" ] && echo "$from/web/incidents.json" || true)
"$bin/dailyreport" "$tmp" "$open" >"$out.new"
mv "$out.new" "$out"
# Latest pre-registered experiments for the website's Experiments table (atomic replace inside the tool).
mkdir -p "$from/web"
python3 -I tools/experiment.py lab --out "$from/web/experiments.json" >/dev/null || echo "ALARM: experiment.py lab failed to refresh web/experiments.json" >>"$out"
grep -E '^ALARM|^No alarm' "$out" || true
work=${SVAN_WORK:-$HOME/work}
if [ -x "$work/queue/review.py" ]; then
    {
        echo
        echo "## Workspace"
        python3 -I "$work/queue/review.py" | head -80
    } >>"$out"
fi
