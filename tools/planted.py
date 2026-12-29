#!/usr/bin/env -S python3 -I
"""Do the Health page and the daily report name a fault that was planted on purpose?
  unshare -rpf --mount-proc tools/planted.py WEB GOOD BAD OUT [GOOD_SECONDS BAD_SECONDS]
WEB is svan.web.main, GOOD and BAD are two builds of svan.main, BAD with the fault; each must be a file called svan in a
folder of its own. GOOD plays at the pretend venue, then BAD takes its place as an update would, and the website's keeper
looks every 20 seconds instead of every ten minutes, so its hour is two minutes. OUT gets what the daily report reads:
the logs, with GOOD's decisions two days older, and what Health holds open (web/incidents.json). unshare gives a /proc
with our programs only, or the keeper could weigh somebody else's bots."""
import asyncio, glob, importlib.util, json, os, shutil, subprocess, sys, tempfile, time

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('venue', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'pretend_venue.py'))
venue = importlib.util.module_from_spec(spec); spec.loader.exec_module(venue)
STEP = 20

async def main(web, good, bad, out, first, then):
    v = venue.Venue(good, 'soak', first + then); os.makedirs(out + '/web', exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='planted-') as folder:
        data = folder + '/data'; os.mkdir(data); v.folder = folder
        with open(folder + '/keys', 'w') as f: f.writelines(f'{t.name} {t.key}\n' for t in v.tables)
        server = await asyncio.start_server(v.serve, '127.0.0.1', 0, limit=1 << 22); port = server.sockets[0].getsockname()[1]; v.until = time.monotonic() + 1e9
        env = dict(PATH='/usr/bin:/bin', SVAN_KEYS=folder + '/keys', SVAN_DATA=data, SVAN_LOCAL='1', SVAN_WORKERS=os.environ.get('WORKERS', '1'),
            SVAN_URL=f'ws://127.0.0.1:{port}/ws', SVAN_API=f'http://127.0.0.1:{port}/api')
        page = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'src', 'web', 'page')
        said = open(folder + '/said', 'ab')
        site = subprocess.Popen([os.path.abspath(web)], env=dict(PATH='/usr/bin:/bin', SVAN_DATA=data, SVAN_PAGE=page, SVAN_WEB_PORT=str(18100 + os.getpid() % 500),
            SVAN_API='http://127.0.0.1:9', SVAN_STEP_S=str(STEP)), stdout=said, stderr=said)
        tables = [asyncio.create_task(t.play()) for t in v.tables]; changed = 0
        for program, seconds in ((good, first), (bad, then)):
            p = await asyncio.create_subprocess_exec(os.path.abspath(program), cwd=folder, env=env, stdout=said, stderr=said)
            await asyncio.sleep(seconds)
            if p.returncode is not None: print(f'{program} ended by itself with {p.returncode}'); break
            p.terminate(); await asyncio.wait_for(p.wait(), 30); changed = changed or time.time() * 1000
        v.ending = True; site.terminate(); site.wait()
        for j in tables: j.cancel()
        server.close()
        for path in glob.glob(data + '/hands-*.jsonl'): shutil.copy(path, out)
        for path in glob.glob(data + '/decisions-*.jsonl'):
            with open(f'{out}/{os.path.basename(path)}', 'w') as f:
                for line in open(path):
                    d = json.loads(line)
                    if d['at'] < changed: d['at'] -= 2 * 86400000
                    f.write(json.dumps(d, separators=(',', ':')) + '\n')
        shutil.copy(data + '/web/incidents.json', out + '/web')
        print('point  turns  usual ms  deals a second  memory MB  run')
        trend = json.load(open(data + '/web/trend.json'))['points']; runs = sorted({p['since'] for p in trend})
        for i, p in enumerate(trend): print(f'{i + 1:5} {p["turns"]:6} {p["usual"]:9} {p["speed"]:15} {p["used"]:10} {runs.index(p["since"]) + 1:4}')
        for x in reversed(json.load(open(out + '/web/incidents.json'))['list']):
            print(f'incident after {(x["from"] - changed) / 1000:.0f} s of the fault: {x["kind"]}: {x["what"]}' + (f' (over after {(x["until"] - x["from"]) / 1000:.0f} s)' if x['until'] else ' (open)'))
        print(f'{v.hands} hands played')

if __name__ == '__main__':
    web, good, bad, out = sys.argv[1:5]
    asyncio.run(main(web, good, bad, out, *(int(x) for x in sys.argv[5:7] or (360, 480))))
