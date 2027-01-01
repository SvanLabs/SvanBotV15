#!/usr/bin/env -S python3 -I
"""Teaches the opponents' nets the newest hands, and examines them on hands still newer.
  tools/teach_nets.py LIVE OLD OUT    LIVE: a folder with copies of the bots' hands-*.jsonl. OLD: the hands of
                                      seasons before (data/hands.jsonl), to know players from. OUT: a new folder
  tools/teach_nets.py take OUT        puts the taught nets of OUT into models/, the program and docs/nets.md
The hands since the nets last learned are cut by time: the newest quarter is the exam, the rest is learned. Each of the
six goes on from itself. OUT gets the nets with their .from, and report.md with the verdict. One exam says who foresees
players better. Whether that wins chips is for tools/play_check.sh, and shipping stays a pull request.

Optional large-raise weighting: set LARGE_RAISE_WEIGHT (default 1) and/or LARGE_RAISE_X8 (default 1, >=3x pot)
to add extra weight to teaching lines that contain a shove or such a raise. Defaults leave the math unchanged."""
import calendar, glob, hashlib, json, os, re, subprocess, sys, time
HOME = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
DOC = 'docs/nets.md'
PASSES, RATE, SHARE, LEAST = 6, '0.0003', 4, 2000     # chosen on early hands of season 20; the newest 1/SHARE is the exam
KNOWN = 6                                             # hands before the exam for each hand in it: what forecast expects
UNTIL = re.compile(r'(have learned from hands up to )(\d{4}-\d\d-\d\d \d\d:\d\d)( UTC)')
stamp = lambda s: time.strftime('%Y-%m-%d %H:%M', time.gmtime(s))
digest = lambda p: hashlib.sha256(open(p, 'rb').read()).hexdigest()
nets = lambda folder: sorted(os.path.basename(p) for p in glob.glob(f'{folder}/policy*.net'))

def read(paths):
    """(time in seconds, line) of every whole hand, oldest first, each once. The first ones of the season have no time:
    they get that of the next one in their file, which is later."""
    out, seen, bad = [], set(), 0
    for p in paths:
        hands = []
        for line in open(p, errors='replace'):
            if not line.strip(): continue
            try:
                d = json.loads(line); t = d.get('t', 0); key = d.get('id') or hashlib.sha256(line.encode()).digest()
                if not (d['deal'] and d['a'] and isinstance(t, (int, float))): raise ValueError
            except (ValueError, KeyError, TypeError, AttributeError): bad += 1; continue
            if key in seen: continue
            seen.add(key); hands.append([t / 1000 if t > 1e11 else t, d])
        later = None
        for h in reversed(hands):
            if not h[0]: h[0] = later
            later = h[0]
        bad += sum(h[0] is None for h in hands)
        out += [h for h in hands if h[0] is not None]
    out.sort(key=lambda h: h[0])
    return out, bad

def write(path, hands):
    with open(path, 'w') as f:
        for i, (t, d) in enumerate(hands): f.write(json.dumps({**d, 't': int(t)}, separators=(',', ':')) + '\n')

def cut(live, until):
    """The hands to learn from and the exam: every one of the exam is later than every one learned from."""
    new = [h for h in live if h[0] > until]
    at = len(new) - len(new) // SHARE
    while 0 < at < len(new) and int(new[at][0]) <= int(new[at - 1][0]): at += 1
    return new[:at], new[at:]

def tool(name):
    path = f'target/nets-{name}'
    subprocess.run(['blood', 'build', '--release', f'svan.sim.{name}.main', '-o', path], check=True, stdout=subprocess.DEVNULL)
    return path

def hand_key(d):
    return d.get('id') or hashlib.sha256(json.dumps(d, sort_keys=True, separators=(',', ':')).encode()).digest()

def dedup_sort(hands):
    out, seen = [], set()
    for t, d in sorted(hands, key=lambda h: h[0]):
        k = hand_key(d)
        if k in seen: continue
        seen.add(k)
        out.append([t, d])
    return out

def teach(live_dir, old_path, out):
    began = time.time()
    if os.path.exists(out): sys.exit(f'{out} is there already')
    until = calendar.timegm(time.strptime(UNTIL.search(open(DOC).read())[2], '%Y-%m-%d %H:%M'))
    live, bad = read(sorted(glob.glob(f'{live_dir}/hands-*.jsonl')))
    learn, exam = cut(live, until)
    if len(learn) + len(exam) < LEAST: sys.exit(f'only {len(learn) + len(exam)} new hands since {stamp(until)}, {LEAST} are needed')
    before = dedup_sort(read([old_path])[0] + [h for h in live if h[0] <= until])
    seen_before = {hand_key(d) for _, d in before}
    learn = [h for h in learn if hand_key(h[1]) not in seen_before]
    if not learn or not exam: sys.exit(f'empty learn ({len(learn)}) or exam ({len(exam)}) split after deduplication')
    seen_train = seen_before | {hand_key(d) for _, d in learn}
    exam_overlap = sum(1 for _, d in exam if hand_key(d) in seen_train)
    if exam_overlap: sys.exit(f'{exam_overlap} exam hands overlap training or warmup history')
    os.makedirs(out)
    write(f'{out}/learn.jsonl', before[-10000:] + learn)
    write(f'{out}/exam.jsonl', (before + learn)[-KNOWN * len(exam):] + exam)
    teacher, examiner = tool('teach'), tool('forecast')
    names = nets('models')
    extra = []
    if os.environ.get('LARGE_RAISE_WEIGHT'): extra.append(f"large={os.environ['LARGE_RAISE_WEIGHT']}")
    if os.environ.get('LARGE_RAISE_X8'): extra.append(f"x8={os.environ['LARGE_RAISE_X8']}")
    if os.environ.get('ROBUST_SCALE'): extra.append(f"robust={os.environ['ROBUST_SCALE']}")
    if os.environ.get('HARD_WEIGHT'): extra.append(f"hard={os.environ['HARD_WEIGHT']}")
    if os.environ.get('REPLAY_SHARE'): extra.append(f"replay={os.environ['REPLAY_SHARE']}")
    if os.environ.get('TEMP_SCALE'): extra.append(f"temp={os.environ['TEMP_SCALE']}")
    def start(name):
        n = names.index(name) + 1
        return subprocess.Popen([teacher, f'{out}/learn.jsonl', f'{out}/{name}', str(PASSES), str(int(began) % 100000 * 10 + n), 'on', f'models/{name}', RATE, str(len(learn)), *extra],
                                stdout=open(f'{out}/{name}.log', 'w'), stderr=subprocess.STDOUT)
    # The first one leaves the table of boards for the others.
    for group in names[:1], names[1:]:
        if any([p.wait() for p in [start(n) for n in group]]): sys.exit(f'teaching failed: {out}/*.log')
    for n in names:
        with open(f'{out}/{n}.from', 'a') as f: f.write(f'went on from {digest(f"models/{n}")}\nrate {RATE}\nlearned until {stamp(learn[-1][0])}\n')
    with open(f'{out}/own.net', 'w') as f: f.write(open('models/own.net').read())
    said = subprocess.run([examiner, f'{out}/exam.jsonl', out, 'models'], check=True, capture_output=True, text=True).stdout
    mean, wide, n = re.search(r'knowing the person: .* by (\S+) ± (\S+) nats a hand, (\d+) hands', said).groups()
    mean, wide = float(mean), float(wide)
    verdict = 'BETTER: worth a play_check' if mean > wide else 'WORSE: drop them' if mean < -wide else 'NOT PROVEN: keep the ones in use'
    row = f'| {stamp(began)[:10]} | {len(learn)}, {stamp(learn[0][0])} to {stamp(learn[-1][0])} | {n}, to {stamp(exam[-1][0])} | {mean:+.3f} ± {wide:.3f} | {verdict.split(":")[0].lower()} |'
    with open(f'{out}/report.md', 'w') as f:
        f.write(f'# Nets taught {stamp(began)} UTC\n\n{verdict}. {mean:+.3f} ± {wide:.3f} nats a hand against the nets in use, 95%, on {n} hands.\n\n'
                f'- Learned from {len(learn)} hands, {stamp(learn[0][0])} to {stamp(learn[-1][0])}. {bad} broken or undated lines left out.\n'
                f'- Exam: {n} hands, {stamp(exam[0][0])} to {stamp(exam[-1][0])}, all later.\n- {time.time() - began:.0f} seconds.\n\n```\n{said}```\n')
    text = open(DOC).read()
    head = '| Taught | Learned from | Exam | Nats a hand against the ones in use | Verdict |\n|---|---|---|---|---|\n'
    if head not in text: text = text.rstrip() + f'\n\n## Taught on by `tools/teach_nets.py`\n\n{head}'
    with open(DOC, 'w') as f: f.write(text.replace(head, head + row + '\n'))
    print(open(f'{out}/report.md').read())

def take(out):
    if not nets(out) or nets(out) != nets('models'): sys.exit(f'{out} does not hold the nets models/ has')
    facts = {n: dict(l.split(' ', 1) for l in open(f'{out}/{n}.from').read().splitlines() if ' ' in l) for n in nets(out)}
    wrong = [n for n in facts if facts[n]['net'] != digest(f'{out}/{n}')]
    if wrong: sys.exit(f'not the nets their .from tells of: {", ".join(wrong)}')
    old = [n for n in facts if f'went on from {digest(f"models/{n}")}' not in open(f'{out}/{n}.from').read()]
    if old: sys.exit(f'taught from other nets than those in models/: {", ".join(old)}')
    text = open(DOC).read(); day = time.strftime('%Y-%m-%d', time.gmtime())
    until = re.search(r'learned until (.*)', open(f'{out}/policy.net.from').read())[1]
    for n, f in facts.items():
        with open(f'models/{n}', 'w') as g: g.write(open(f'{out}/{n}').read())
        def row(m):
            c = [x.strip() for x in m[0].strip('|').split('|')]
            c[1], c[3] = f'`{f["net"][:12]}`', day
            c[4] = c[4].split(', then ')[0] + f', then season 20 up to {until}'
            c[5], c[6] = c[5].split(' + ')[0] + f' + {f["passes"]}', f['seed']
            return '| ' + ' | '.join(c) + ' |'
        text, k = re.subn(rf'^\| `{re.escape(n)}` \|.*\|$', row, text, flags=re.M)
        if k != 1: sys.exit(f'{DOC} has {k} rows for {n}')
    with open(DOC, 'w') as f: f.write(UNTIL.sub(rf'\g<1>{until}\g<3>', text))
    subprocess.run([sys.executable, '-I', 'tools/build_nets.py'], check=True)
    subprocess.run([sys.executable, '-I', 'tools/build_nets.py', 'check'], check=True)

def main():
    a = sys.argv[1:]
    if len(a) == 2 and a[0] == 'take': out = os.path.abspath(a[1]); os.chdir(HOME); take(out)
    elif len(a) == 3: a = [os.path.abspath(x) for x in a]; os.chdir(HOME); teach(*a)
    else: sys.exit(__doc__)
if __name__ == '__main__': main()
