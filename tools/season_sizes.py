#!/usr/bin/env -S python3 -I
"""How long do the start and the pages take with a whole season of hands?
  tools/season_sizes.py make FROM SEASON [HANDS]   SEASON from copies of real logs in FROM, 100000 hands unless told
  tools/season_sizes.py web WEB SEASON             WEB is svan.web.main, built: the start and every page
  tools/season_sizes.py bots SVAN SEASON           SVAN is svan.main, built: from the launch to every bot at a table, twice:
                                                   first with the logs alone, then with what the first run saved
The hands are copied over and over, each copy with ids of its own and a time further back, so they lie in a season of
two weeks. SEASON holds names of players: keep it under target/. web and bots work on a copy of it. Exit 1 if a page fails."""
import asyncio, glob, http.client, importlib.util, json, os, shutil, subprocess, sys, tempfile, time

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
SEASON_MS = 14 * 86400000

def _num(val, default=0):
    return val if isinstance(val, (int, float)) and not isinstance(val, bool) else default

def _read_jsonl(path):
    if not os.path.exists(path): return []
    out = []
    with open(path) as f:
        for l in f:
            if not l.strip(): continue
            try:
                rec = json.loads(l)
            except json.JSONDecodeError:
                continue
            if isinstance(rec, dict): out.append(rec)
    return out

def make(src, out, hands):
    os.makedirs(f'{out}/live', exist_ok=True)
    logs = {os.path.basename(p)[6:-6]: _read_jsonl(p) for p in sorted(glob.glob(f'{src}/hands-*.jsonl'))}
    logs = {k: v for k, v in logs.items() if v}
    have = sum(map(len, logs.values()))
    if not have:
        print(f'season_sizes: no valid hands in {src}')
        return
    times = hands / have; now = int(time.time() * 1000)
    newest = max(_num(d.get('t'), 0) for ls in logs.values() for d in ls)
    for bot, read in logs.items():
        thought = _read_jsonl(f'{src}/decisions-{bot}.jsonl')
        want, copies = round(len(read) * times), max(1, int(times) + 1)
        oldest = min(_num(d.get('t'), newest) for d in read)
        step = min(max(newest - oldest, 0), SEASON_MS // copies)
        for name, rows, stamp, key, most in (('hands', read, 't', 'id', want), ('decisions', thought, 'at', 'hand', round(len(thought) * times))):
            with open(f'{out}/{name}-{bot}.jsonl', 'w') as f:
                done = 0
                # Oldest copy first, as a log grows.
                for k in range(copies - 1, -1, -1):
                    skip = max(0, len(rows) * copies - most - (copies - 1 - k) * len(rows))
                    for d in rows[min(skip, len(rows)):]:
                        e = dict(d)
                        st = e.get(stamp)
                        if isinstance(st, (int, float)) and not isinstance(st, bool) and st:
                            e[stamp] = st + now - newest - k * step
                        if e.get(key): e[key] = f'{e[key]}-{k}'
                        f.write(json.dumps(e, separators=(',', ':')) + '\n'); done += 1
            print(f'{name}-{bot}: {done} lines, {os.path.getsize(f"{out}/{name}-{bot}.jsonl") / 1e6:.0f} MB')
        with open(f'{out}/live/{bot}.json', 'w') as f: json.dump(dict(bot=bot, at=now, state='waiting'), f)

def proc(pid):
    """Memory in MB and processor seconds of a running program."""
    field = open(f'/proc/{pid}/stat').read().rsplit(') ', 1)[1].split()
    return int(open(f'/proc/{pid}/statm').read().split()[1]) * os.sysconf('SC_PAGE_SIZE') / 1e6, (int(field[11]) + int(field[12])) / os.sysconf('SC_CLK_TCK')

def web(program, season, folder):
    data, port = f'{folder}/data', 18000 + os.getpid() % 2000
    shutil.copytree(season, data)
    env = dict(PATH='/usr/bin:/bin', SVAN_DATA=data, SVAN_PAGE=os.path.join(HERE, '..', 'src', 'web', 'page'), SVAN_WEB_PORT=str(port), SVAN_API='http://127.0.0.1:9')
    start = time.monotonic()
    p = subprocess.Popen([os.path.abspath(program)], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    def ask(path, method='GET', body=None, cookie=''):
        c = http.client.HTTPConnection('127.0.0.1', port, timeout=120)
        head = {'Cookie': cookie} if cookie else {}
        if body: head['Content-Type'] = 'application/x-www-form-urlencoded'
        c.request(method, path, body, head); r = c.getresponse(); b = r.read(); c.close(); return r, b
    bad = False
    try:
        while True:
            try: ask('/'); break
            except OSError: time.sleep(.05)
        print(f'start: first page after {time.monotonic() - start:.2f} s')
        # What the keeper's first round leaves; it writes players.json last.
        while not os.path.exists(f'{data}/web/players.json'): time.sleep(.1)
        mb, cpu = proc(p.pid); print(f'start: everything counted after {time.monotonic() - start:.2f} s, {mb:.0f} MB, {cpu:.1f} s of processor')
        key = open(f'{data}/web-key').read().strip()
        r, _ = ask('/login', 'POST', f'key={key}'); cookie = r.getheader('Set-Cookie', '').split(';')[0]
        last = json.loads(open(glob.glob(f'{data}/hands-*.jsonl')[0]).readline())
        log = os.path.basename(glob.glob(f'{data}/hands-*.jsonl')[0])[6:-6]
        name = last['deal']['seats'][0][1]
        pages = ['/', '/page.css', '/page.js', '/api/state', '/api/hands', '/api/hands?most=1', '/api/hands?player=nobody-at-all', f'/api/hands?player={name}',
            '/api/hands?cards=AA', f'/api/hand?bot={log}&id={last["id"]}', f'/api/player?name={name}', '/api/stats', '/api/health', '/api/trend', '/api/doors', '/api/lab']
        print('seconds   kilobytes  page (worst of 3)')
        for path in pages:
            worst, size, status = 0, 0, 0
            for _ in range(3):
                t = time.monotonic(); r, b = ask(path, cookie=cookie); worst = max(worst, time.monotonic() - t); size, status = len(b), r.status
            if status != 200: bad = True
            shown = path.replace(name, 'NAME')
            print(f'{worst:7.2f} {size / 1000:11.0f}  {shown}' + ('' if status == 200 else f'  FAILED {status}'))
        mb, cpu = proc(p.pid); print(f'after the pages: {mb:.0f} MB, {cpu:.1f} s of processor')
    finally: p.terminate(); p.wait()
    return bad

def bots(program, season, folder):
    spec = importlib.util.spec_from_file_location('venue', os.path.join(HERE, 'pretend_venue.py'))
    venue = importlib.util.module_from_spec(spec); spec.loader.exec_module(venue)
    keep = f'{folder}/saved'
    class Start(venue.Venue):
        async def run_program(s, at, port):
            shutil.copytree(s.season, f'{at}/data', dirs_exist_ok=True)
            with open(f'{at}/keys', 'w') as f: f.writelines(f'{t.name} {t.key}\n' for t in s.tables)
            began = time.monotonic()
            job = asyncio.create_task(super().run_program(at, port))
            while not all(t.n['turns'] for t in s.tables): await asyncio.sleep(.05)
            mb, cpu = proc(s.process.pid)
            print(f'{s.what}: every bot has had a turn after {time.monotonic() - began:.2f} s, {mb:.0f} MB, {cpu:.1f} s of processor', flush=True)
            # Each bot says how many players it knows once it has learned every log.
            while open(f'{at}/said').read().count(' knows ') < len(s.tables): await asyncio.sleep(.5)
            mb, cpu = proc(s.process.pid)
            print(f'{s.what}: every log learned after {time.monotonic() - began:.0f} s, {mb:.0f} MB, {cpu:.0f} s of processor; slowest answer so far {max(t.slowest for t in s.tables):.1f} s', flush=True)
            s.ready.set(); await job
        async def once(s):
            with tempfile.TemporaryDirectory(prefix='season-') as at:
                os.mkdir(f'{at}/data'); s.folder = at; s.ready = asyncio.Event()
                server = await asyncio.start_server(s.serve, '127.0.0.1', 0, limit=1 << 22); s.until = time.monotonic() + 1e9
                jobs = [asyncio.create_task(x) for x in [s.run_program(at, server.sockets[0].getsockname()[1])] + [t.play() for t in s.tables]]
                await asyncio.wait_for(s.ready.wait(), 1100); s.ending = True
                t = time.monotonic(); s.process.terminate(); await asyncio.wait_for(s.process.wait(), 120)
                print(f'{s.what}: stopped after {time.monotonic() - t:.2f} s', flush=True)
                for j in jobs: j.cancel()
                server.close(); shutil.copytree(f'{at}/data', keep)
    for what, given in (('cold start, logs alone', season), ('start with what was saved', keep)):
        v = Start(program, 'soak', 0); v.what, v.season = what, given
        if given == keep: os.rename(keep, f'{keep}-before'); v.season = f'{keep}-before'
        asyncio.run(v.once())

if __name__ == '__main__':
    if len(sys.argv) < 4 or sys.argv[1] not in ('make', 'web', 'bots'):
        sys.exit(__doc__)
    what = sys.argv[1]
    if what == 'make': make(sys.argv[2], sys.argv[3], int(sys.argv[4]) if len(sys.argv) > 4 else 100000); sys.exit()
    with tempfile.TemporaryDirectory(prefix='season-') as folder:
        sys.exit({'web': web, 'bots': bots}[what](sys.argv[2], sys.argv[3], folder))
