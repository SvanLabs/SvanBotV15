#!/usr/bin/env bash
# The bots look at themselves: tools/daily.sh FOLDER OUT NAME [NAME...]
#   FOLDER holds copies of hands-*.jsonl and decisions-*.jsonl, OUT is the report, NAMEs are what the bots are called.
# Result, promise against result, turns without thought, time per decision; ALARM lines on top when a mark is missed.
set -euo pipefail
cd "$(dirname "$0")/.."
from=$(realpath "$1") out=$(realpath -m "$2"); shift 2
export PATH=$HOME/.blood/bin:$PATH
bin=target/daily-$(git rev-parse --short HEAD); mkdir -p "$bin" "$(dirname "$out")"
for m in results truth times knowledge; do [ -x "$bin/$m" ] || blood build --release "svan.sim.$m.main" -o "$bin/$m" >/dev/null; done
tmp=$(mktemp -d); trap 'rm -r "$tmp"' EXIT
cat "$from"/hands-*.jsonl >"$tmp/hands"; cat "$from"/decisions-*.jsonl >"$tmp/decisions"
"$bin/results" "$tmp/hands" "$tmp/decisions" "$@" >"$tmp/results"
"$bin/truth" "$tmp/hands" "$tmp/decisions" "$@" >"$tmp/truth"
"$bin/times" "$tmp/decisions" >"$tmp/times"
# The table of all decisions stays beside the report, as known.json and known.jsonl.
"$bin/knowledge" "$from" "$(dirname "$out")/known" "$@" >"$tmp/knowledge"
open=$([ -f "$from/web/incidents.json" ] && echo "$from/web/incidents.json" || true)
python3 -I - "$tmp" "$open" >"$out.new" <<'P'
import json, re, sys, time
d = sys.argv[1]; read = lambda n: open(f'{d}/{n}').read()
results, truth, times = read('results'), read('truth'), read('times')
now = time.time() * 1000; day = blind = 0; slow = []; last = 0
for l in open(f'{d}/decisions'):
    try: v = json.loads(l)
    except ValueError: continue
    last = max(last, v.get('at', 0))
    if now - v.get('at', 0) > 86400e3: continue
    day += 1; blind += not isinstance(v.get('think'), dict)
    if 'ms' in v: slow.append(v['ms'])
alarms = []
fair = re.search(r'all-ins \S+ chips, (-?[\d.]+) ± ([\d.]+) bb/100', results)
if fair and float(fair[1]) + float(fair[2]) < 0: alarms.append(f'the bots lose: {fair[1]} ± {fair[2]} bb/100 without the luck of all-ins')
if day and blind / day > .01: alarms.append(f'{blind} of {day} turns in the last 24 hours were played without thought')
if slow and max(slow) > 10000: alarms.append(f'a decision took {max(slow)} ms')
# The last day against the days before: deals looked at in a millisecond of thinking, and the usual answer.
recent, old = [], []
for l in open(f'{d}/decisions'):
    try: v = json.loads(l)
    except ValueError: continue
    if isinstance(v.get('think'), dict) and v.get('ms', 0) > 0: (recent if now - v.get('at', 0) <= 86400e3 else old).append((v['ms'], v['think'].get('samples', 0)))
if len(recent) >= 200 and len(old) >= 200:
    speed, was = (sum(s for m, s in x) / sum(m for m, s in x) for x in (recent, old))
    if speed * 2 < was: alarms.append(f'thinking is slower than it was: {speed * 1000:.0f} deals looked at in a second, before the last day {was * 1000:.0f}')
    ms, before = (sorted(m for m, s in x)[len(x) // 2] for x in (recent, old))
    if ms > 2 * before and ms - before >= 150: alarms.append(f'answers take longer than they did: usually {ms} ms in the last day, before that {before} ms')
# What the Health page holds open, a leak among it, when the copies have it.
if sys.argv[2]:
    try:
        incidents = json.load(open(sys.argv[2])).get('list', [])
    except (OSError, ValueError):
        incidents = []
        alarms.append('incidents.json could not be read')
    for x in incidents:
        if not x.get('until'): alarms.append(x['what'])
if now - last > 3600e3: alarms.append(f'no decision for {(now - last) / 3600e3:.1f} hours')
clear = [l for l in truth.splitlines() if '<-- clear' in l]
print('# The bots about themselves,', time.strftime('%Y-%m-%d %H:%M UTC', time.gmtime()), '\n')
print('\n'.join('ALARM: ' + a for a in alarms) or 'No alarm.')
print(f'\nLast 24 hours: {day} decisions, {blind} without thought, longest {max(slow or [0])} ms.\n\n## Results\n')
print('\n'.join(results.splitlines()[:1] + results.splitlines()[-9:]))
print('\n## Where what we promise and what comes differ clearly\n'); print('\n'.join(clear) or 'Nowhere.')
season, recent = read('knowledge').split('\nThe last ', 1)
marked = lambda text: '\n'.join(l for l in text.splitlines() if l.startswith('LEAK') or l.startswith('No kind')) or 'Nothing counted.'
print('\n## Kinds of spots that bring less than they should\n\nThe season:\n' + marked(season) + '\n\nThe last ' + recent.split(' alone')[0] + ':\n' + marked(recent))
print('\n## Time per decision\n'); print(times)
P
mv "$out.new" "$out"
grep -E '^ALARM|^No alarm' "$out"
work=${SVAN_WORK:-$HOME/work}
if [ -x "$work/queue/review.py" ]; then
    {
        echo
        echo "## Workspace"
        python3 -I "$work/queue/review.py" | head -80
    } >>"$out"
fi
