#!/usr/bin/env -S python3 -I
"""The daily report formatter, kept as the independent twin of the Blood port (TKT-0231).

This is the Python heredoc that used to live in tools/daily.sh, verbatim except for the
header and one test hook: an optional third argument pins `now` (epoch milliseconds) so
tools/dailyreport_equiv_test.py can compare byte for byte. tools/daily.sh runs the Blood
formatter; this script is only the test oracle, as tools/ops_panel.py is for svan.sim.ops.
Usage: daily_report.py TMPDIR [INCIDENTS_JSON] [NOW_MS]
"""
import json, re, sys, time
d = sys.argv[1]; read = lambda n: open(f'{d}/{n}').read()
results, truth, times = read('results'), read('truth'), read('times')
now = float(sys.argv[3]) if len(sys.argv) > 3 else time.time() * 1000; day = blind = 0; slow = []; last = 0
for l in open(f'{d}/decisions'):
    try: v = json.loads(l)
    except ValueError: continue
    if not isinstance(v, dict): continue
    at = v.get('at', 0)
    if not isinstance(at, (int, float)) or isinstance(at, bool): at = 0
    last = max(last, at)
    if now - at > 86400e3: continue
    day += 1; blind += not isinstance(v.get('think'), dict)
    if isinstance(v.get('ms'), (int, float)) and not isinstance(v.get('ms'), bool): slow.append(v['ms'])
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
    if not isinstance(v, dict): continue
    at, ms = v.get('at', 0), v.get('ms', 0)
    if not (isinstance(at, (int, float)) and not isinstance(at, bool)) or not (isinstance(ms, (int, float)) and not isinstance(ms, bool)): continue
    if isinstance(v.get('think'), dict) and ms > 0:
        samples = v['think'].get('samples', 0)
        # A present null/string/bool must not reach sum(): null makes .get() return None
        # and crashes the report once each window has 200 rows; bool is an int subclass.
        if not isinstance(samples, (int, float)) or isinstance(samples, bool):
            samples = 0
        bucket = recent if now - at <= 86400e3 else old
        bucket.append((ms, samples))
if len(recent) >= 200 and len(old) >= 200:
    speed, was = (sum(s for m, s in x) / sum(m for m, s in x) for x in (recent, old))
    if speed * 2 < was: alarms.append(f'thinking is slower than it was: {speed * 1000:.0f} deals looked at in a second, before the last day {was * 1000:.0f}')
    ms, before = (sorted(m for m, s in x)[len(x) // 2] for x in (recent, old))
    if ms > 2 * before and ms - before >= 150: alarms.append(f'answers take longer than they did: usually {ms} ms in the last day, before that {before} ms')
# What the Health page holds open, a leak among it, when the copies have it.
if len(sys.argv) > 2 and sys.argv[2]:
    try:
        raw = json.load(open(sys.argv[2]))
        if not isinstance(raw, dict):
            raise ValueError('incidents file is not an object')
        incidents = raw.get('list', [])
        if not isinstance(incidents, list):
            raise ValueError('incidents list is not a list')
    except (OSError, ValueError):
        incidents = []
        alarms.append('incidents.json could not be read')
    for x in incidents:
        if not isinstance(x, dict): continue
        if not x.get('until'): alarms.append(str(x.get('what') or 'an incident is open'))
if now - last > 3600e3: alarms.append(f'no decision for {(now - last) / 3600e3:.1f} hours')
clear = [l for l in truth.splitlines() if '<-- clear' in l]
print('# The bots about themselves,', time.strftime('%Y-%m-%d %H:%M UTC', time.gmtime(now / 1000)), '\n')
print('\n'.join('ALARM: ' + a for a in alarms) or 'No alarm.')
print(f'\nLast 24 hours: {day} decisions, {blind} without thought, longest {max(slow or [0])} ms.\n\n## Results\n')
print('\n'.join(results.splitlines()[:1] + results.splitlines()[-9:]))
print('\n## Where what we promise and what comes differ clearly\n'); print('\n'.join(clear) or 'Nowhere.')
season, recent = read('knowledge').split('\nThe last ', 1)
marked = lambda text: '\n'.join(l for l in text.splitlines() if l.startswith('LEAK') or l.startswith('No kind')) or 'Nothing counted.'
print('\n## Kinds of spots that bring less than they should\n\nThe season:\n' + marked(season) + '\n\nThe last ' + recent.split(' alone')[0] + ':\n' + marked(recent))
print('\n## Time per decision\n'); print(times)
