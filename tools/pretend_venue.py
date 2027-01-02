#!/usr/bin/env -S python3 -I
"""Plays the real bot program against a venue of our own on this computer, five bots at five tables.
  tools/pretend_venue.py PROGRAM soak|cut|kill|rubbish|... [SECONDS]    PROGRAM is svan.main, built
soak     only plays, as fast as the bots answer, and holds memory against hands
cut      drops the line at the moment an answer arrives: half the answers are lost, half were taken
kill     the same, but the whole program is killed and started again, and must still know the hand it was in
rubbish  the first table gets broken and senseless messages in between; the other four must not notice
late     one message in ten comes a second time up to a second later, and after a lost line the last ones come again
full     the bots' disk is a small one that is full half of the time
busy     as many programs that only burn time as there are cores, on the same cores
damage   with kill: files of the bots are cut short or filled with zeros before the next start
together the hands at all tables end at the same moment, so all bots write at once
Several at once are joined with +, as in kill+rubbish+full+busy. SEED picks other cards and other moments.
BOTS is how many play (5), PAUSE how many seconds the venue waits after each player's move (0; the real one 3), WORKERS
how many cores think about one decision (1). soak says in six parts how memory, open files, threads, logs and answers grew.
Every turn must get one legal answer in time, and every hand the bot saw whole must be in its log, once and right. Cards, turns and payouts come from the rule book in
referee.py, not from our code. Keys are made up and nothing leaves this computer. Exit 1 on any fault."""
import asyncio, atexit, base64, collections, hashlib, importlib.util, json, logging, os, random, shutil, signal, struct, subprocess, sys, tempfile, time

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('referee', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'referee.py'))
rules = importlib.util.module_from_spec(spec); spec.loader.exec_module(rules)

logging.getLogger('asyncio').setLevel(logging.CRITICAL)
KNOWN = ('soak', 'cut', 'kill', 'rubbish', 'late', 'full', 'busy', 'damage', 'together')
BOTS, DEADLINE, PAUSE, STREETS = int(os.environ.get('BOTS', 5)), int(os.environ.get('DEADLINE', 45)), float(os.environ.get('PAUSE', 0)), ('preflop', 'flop', 'turn', 'river')
# A folder for every message and every decision, to look into a fault.
KEEP = os.environ.get('KEEP', '')
RUBBISH = ['', '{', 'null', '[]', '7', '"x"', '{"type":null}', '{"type":7}', '{"type":"your_turn"}', '\x00\x01', '[' * 3000,
    '{"type":"your_turn","hand_id":"HAND","turn_token":"bad","valid_actions":"none"}',
    '{"type":"player_action","table_id":"TABLE","hand_id":"HAND","seat":99,"action":"raise","stack_before":-5,"stack_after":9e99}',
    '{"type":"player_action","table_id":"TABLE","hand_id":"HAND","seat":"two","action":["fold"],"stack_before":"x"}',
    '{"type":"community_cards","table_id":"TABLE","hand_id":"HAND","cards":["Zz","1h",null]}',
    '{"type":"community_cards","table_id":"TABLE","hand_id":"HAND","cards":["Ah"]}',
    '{"type":"hole_cards","hand_id":"HAND","cards":["Ah","Ah"]}', '{"type":"hole_cards","hand_id":"HAND","cards":[]}',
    '{"type":"table_state","table_id":"TABLE","hand_id":"HAND","street":"flop","dealer_seat":-1,"pot":99999999999999999999,"seats":[{"seat":300,"name":null,"stack":-1}]}',
    '{"type":"table_state","table_id":"TABLE","seats":{}}', '{"type":"hand_result","hand_id":"HAND","final_stacks":[1,2],"winners":{}}',
    '{"type":"resync_response","table_id":"TABLE","replayed_events":[null,3,{"type":"player_action"}],"snapshot":[]}',
    '{"type":"error","code":7,"message":{}}', '{"type":"action_rejected","code":"stale_turn_token"}', '{"type":"' + 'x' * 200000 + '"}']

class Line:
    """One web socket, server side."""
    def __init__(s, r, w): s.r, s.w, s.open = r, w, True
    def send(s, text):
        if not s.open: return
        b = text.encode(); n = len(b)
        head = b'\x81' + (bytes([n]) if n < 126 else b'\x7e' + struct.pack('>H', n) if n < 65536 else b'\x7f' + struct.pack('>Q', n))
        s.w.write(head + b)
    async def read(s):
        """The next text, or None when the line ends."""
        try:
            while True:
                a, b = await s.r.readexactly(2); n = b & 127
                if n == 126: n = struct.unpack('>H', await s.r.readexactly(2))[0]
                elif n == 127: n = struct.unpack('>Q', await s.r.readexactly(8))[0]
                mask = await s.r.readexactly(4) if b & 128 else bytes(4)
                body = bytes(c ^ mask[i & 3] for i, c in enumerate(await s.r.readexactly(n)))
                if a & 15 == 8: break
                if a & 15 == 9: s.w.write(bytes([0x8a, len(body)]) + body)
                if a & 15 == 1: return body.decode()
        except (asyncio.IncompleteReadError, ConnectionError, OSError): pass
        s.cut(); return None
    def cut(s):
        if s.open: s.open = False; s.w.transport.abort()

class Table:
    def __init__(s, venue, i):
        s.v, s.i, s.id, s.key, s.name = venue, i, f'table-{i}', f'made-up-key-{i}', f'Bot{i}'
        s.rng, s.line, s.seated, s.seq, s.told = random.Random(venue.seed * 10 + i), None, False, 0, []
        s.hand, s.hand_id, s.token, s.used, s.answer, s.here = None, '', '', set(), None, asyncio.Event()
        s.last, s.spoilt, s.took = [], 0, []
        s.n = collections.Counter(); s.slowest = 0.0; s.asked = 0.0; s.faults = []; s.dealt = {}; s.acts = []; s.trace = []
    def fault(s, what):
        s.faults.append(f'{s.name}, hand {s.hand_id}: {what}' + ('' if s.faults else ''.join(f'\n   {x}' for x in s.trace)))
    def note(s, way, text):
        if KEEP: open(f'{KEEP}/{s.v.mode}-{s.name}.txt', 'a').write(f'{time.monotonic():.3f} {way} {text}\n')
        s.trace = s.trace[-23:] + [f'{time.monotonic() % 1000:.2f} {way} {text[:230]}']
    def say(s, m, public=False):
        if public:
            s.seq += 1; m = dict(m, table_id=s.id, hand_id=s.hand_id, table_seq=s.seq); s.told.append(m)
        if s.line:
            if 'rubbish' in s.v.has and s.i == 0 and s.rng.random() < .3:
                s.n['rubbish'] += 1; bad = s.rng.choice(RUBBISH).replace('HAND', s.hand_id).replace('TABLE', s.id); s.line.send(bad); s.note('rubbish', bad)
            text = json.dumps(m); s.line.send(text); s.note('->', text); s.last = s.last[-4:] + [text]
            if 'late' in s.v.has and s.rng.random() < .1: asyncio.get_running_loop().call_later(s.rng.random(), s.again, s.line, [text])
    def again(s, line, texts):
        """Old news once more, on the line it belongs to or a newer one."""
        for text in texts:
            if line.open: s.n['came twice'] += 1; line.send(text); s.note('again', text)
    def chairs(s):
        h = s.hand
        return [dict(seat=i, name=s.names[i], stack=h.stack[i], bet=h.bet[i], status='active', in_hand=True, folded=i in h.folded) for i in range(h.n)]
    def state(s, street):
        return dict(type='table_state', table_id=s.id, hand_id=s.hand_id, street=street, dealer_seat=s.dealer, small_blind=10, big_blind=20,
            pot=sum(s.hand.total), board=s.board, seats=s.chairs())
    def offer(s):
        h, i = s.hand, s.me; owed = h.owed(i); most = h.bet[i] + h.stack[i]
        out = [dict(action='fold'), dict(action='call', amount=owed) if owed else dict(action='check')]
        if h.may_raise(i): out += [dict(action='raise', min=min(h.level + h.step, most), max=most), dict(action='all_in', amount=most)]
        return out
    def resync(s, since):
        if not s.hand: return dict(type='resync_response', table_id=s.id, to_table_seq=s.seq, replayed_events=[], snapshot=dict(street='idle', waiting_reason='between_hands_delay', seats=[]))
        snap = dict(s.state(STREETS[s.street]), hero=dict(seat=s.me)); turn = s.hand.turn()
        if turn is not None: snap['actor_seat'] = turn
        if s.token: snap['hero'].update(hole_cards=s.hole[s.me], turn_token=s.token, valid_actions=s.offer())
        return dict(type='resync_response', role='player', table_id=s.id, from_table_seq=since + 1, to_table_seq=s.seq,
            # A bot that knows nothing gets only the latest events, as at the real venue.
            replayed_events=[m for m in s.told if m['table_seq'] > (since or s.seq - 2)], snapshot=snap)
    def hear(s, line, m):
        kind = m.get('type'); s.note('<-', json.dumps(m))
        if kind == 'join_lobby':
            if s.seated: line.send(json.dumps(dict(type='error', code='already_seated', message='seated', table_id=s.id))); return
            s.seated = True; s.here.set(); line.send(json.dumps(dict(type='table_joined', table_id=s.id, seat=0, players=[])))
        elif kind == 'resync_request':
            s.n['resyncs'] += 1; old = s.last if 'late' in s.v.has else []; early = s.rng.random() < .5
            if early: s.again(line, old)
            line.send(json.dumps(s.resync(m.get('last_table_seq') or 0)))
            if not early: s.again(line, old)
        elif kind == 'leave_table' and s.seated:
            # The venue folds for a player who leaves, and gives the seat back after the hand.
            s.n['left'] += 1; s.seated = False; s.here.clear(); s.gone = s.hand is not None
            # The turn and the leave crossed: the bot answers it the safe way, at a table it has given up.
            if s.token: s.n['left in a turn'] += 1; s.token = ''; s.answer.set_result(dict(action='fold'))
        elif kind == 'action': s.act(line, m)
    def act(s, line, m):
        t = m.get('turn_token')
        if t != s.token or not t:
            s.n['late'] += 1
            # Between made-up turns it may answer a real one twice, and the venue refuses that. Nowhere else.
            if t in s.used and not ('rubbish' in s.v.has and s.i == 0): s.fault(f'answered turn {t} again after it was taken')
            line.send(json.dumps(dict(type='action_rejected', code='stale_turn_token'))); return
        may = {a['action']: a for a in s.offer()}; what = m.get('action')
        good = what in may and (what != 'raise' or isinstance(m.get('amount'), int) and may['raise']['min'] <= m['amount'] <= may['raise']['max'])
        if not good: s.fault(f'illegal {m} on {list(may.values())}'); line.send(json.dumps(dict(type='action_rejected', code='invalid_action'))); return
        chance = .06 if 'cut' in s.v.has else .2 if 'kill' in s.v.has else 0; hit = s.rng.random() < chance and s.v.may_break()
        if hit and s.rng.random() < .5:
            s.n['answers lost'] += 1; s.lost = t; s.v.break_line(s); return
        if s.lost == t: s.n['answered again'] += 1
        s.used.add(t); s.token = ''; s.answer.set_result(m)
        if hit: s.n['taken, then cut'] += 1; s.v.break_line(s)
    lost, gone, trace = None, False, []
    def books(s, path):
        """The bot's own log of finished hands against ours: every hand it saw whole is there once, and none is wrong."""
        got = collections.Counter(); lines = []
        for l in open(path) if os.path.exists(path) else []:
            try: lines.append(json.loads(l))
            except ValueError:
                s.spoilt -= 1
                if s.spoilt < 0: s.fault(f'a broken line in its hands: {l[:80]!r}')
        for d in lines:
            got[d.get('id')] += 1; true = s.dealt.get(d.get('id'))
            if not true: s.fault(f'logged hand {d.get("id")}, which never ended'); continue
            if [[a[0], a[2]] for a in d['a']] != true['acts'] or d['b'] != ''.join(true['board']): s.fault(f'logged hand {d["id"]} wrong: {d["a"]} {d["b"]}, not {true["acts"]} {true["board"]}')
        for k, n in got.items():
            if n > 1: s.fault(f'logged hand {k} {n} times')
        for k, x in s.dealt.items():
            if k in got: s.n['hands logged'] += 1
            elif x['whole'] and not x['full']: s.fault(f'hand {k} is missing from its log')
            else: s.n['broken hands not logged'] += 1
    async def play(s):
        while True:
            await s.here.wait(); s.gone = False; await s.one(); s.v.hands += 1; s.n['hands'] += 1
    async def one(s):
        r = s.rng; n = r.randint(2, 6); s.names = [s.name] + r.sample(s.v.people, n - 1); s.me = 0
        seat = r.randrange(n); s.names[0], s.names[seat] = s.names[seat], s.names[0]; s.me = seat
        stacks = [r.randint(300, 9000) for _ in range(n)]; stacks[seat] = 5000
        s.button = r.randrange(n); s.dealer = 1 - s.button if n == 2 else s.button  # heads-up the venue names the big blind
        s.hand = h = rules.Hand(n, s.button, stacks)
        deck = [a + b for a in rules.RANKS for b in rules.SUITS]; r.shuffle(deck)
        s.hole = [[deck.pop(), deck.pop()] for _ in range(n)]; s.board = []; s.street = 0; s.told = []
        s.hand_id = f'h{s.i}-{s.v.start}-{s.n["hands"]}'; before = h.stack[:]
        idle = rules.Hand(n, s.button, stacks); idle.stack, idle.bet, idle.total = list(stacks), [0] * n, [0] * n
        s.hand = idle; s.say(s.state('idle')); s.hand = h
        s.acts = []; line = s.line
        s.say(dict(type='hand_start', seat=s.me, dealer_seat=s.dealer, blinds=dict(small_blind=10, big_blind=20)), True)
        s.say(s.state('preflop'))
        s.say(dict(type='hole_cards', hand_id=s.hand_id, cards=s.hole[s.me]))
        while True:
            while (i := h.turn()) is not None:
                await (s.ours() if i == s.me else s.other(i))
                if PAUSE: await asyncio.sleep(PAUSE)
            if h.n - len(h.folded) == 1 or s.street == 3: break
            s.street += 1; h.street(); new = [deck.pop() for _ in range(3 if s.street == 1 else 1)]; s.board += new
            s.say(dict(type='community_cards', cards=new, street=STREETS[s.street]), True)
        live = [i for i in range(n) if i not in h.folded]
        if len(live) == 1: paid = [sum(h.total) if i == live[0] else 0 for i in range(n)]
        else: paid = rules.pay(n, s.button, h.total, h.folded, [rules.best(s.board + x) for x in s.hole])
        shown = {str(i): s.hole[i] for i in live} if len(live) > 1 else {}
        if 'together' in s.v.has: await s.v.all_here()
        s.say(dict(type='hand_result', winners=[dict(seat=i, name=s.names[i], amount=p) for i, p in enumerate(paid) if p], pot=sum(h.total),
            final_stacks={str(i): h.stack[i] + paid[i] for i in range(n)}, shown_cards=shown), True)
        # Whole: on one line from the deal on, and that line lived long enough for the bot to write it down.
        # Read now: a bot that left in this hand may be back, and the next one dealt, before `later` looks.
        s.hand = None; left = s.gone; x = s.dealt[s.hand_id] = dict(acts=s.acts, board=s.board, whole=False, full=s.v.full)
        def later(): x['full'] |= s.v.full; x['whole'] = line is not None and s.line is line and not left and not s.v.ending
        asyncio.get_running_loop().call_later(3, later)
        # As at the real venue, whoever leaves after a hand is gone before the next one is dealt.
        await asyncio.sleep(.1)
    def done(s, i, what, to):
        h = s.hand; was, bet, level = h.stack[i], h.bet[i], h.level; owed = h.owed(i)
        if what == 'all_in': what, to = ('raise', bet + was) if h.may_raise(i) else ('call', 0)
        if what == 'raise': h.act(i, 'r', to)
        elif what == 'fold': h.act(i, 'f', 0)
        else: h.act(i, 'c', 0)
        s.acts.append([i, was - h.stack[i]])
        word = 'fold' if what == 'fold' else 'check' if h.stack[i] == was else 'all_in' if h.stack[i] == 0 else 'raise' if h.level > level else 'call'
        s.say(dict(type='player_action', seat=i, name=s.names[i], action=word, amount=(was - h.stack[i]) or None, street=STREETS[s.street],
            stack_before=was, stack_after=h.stack[i], pot=sum(h.total)), True)
    async def other(s, i):
        h, x = s.hand, s.rng.random()
        if x < .3 and h.owed(i): return s.done(i, 'fold', 0)
        if x > .75 and h.may_raise(i):
            most = h.bet[i] + h.stack[i]; low = min(h.level + h.step, most)
            return s.done(i, 'raise', most if x > .97 else min(most, low + s.rng.randrange(1 + sum(h.total))))
        s.done(i, 'call', 0)
    async def ours(s):
        if s.gone: return s.done(s.me, 'fold', 0)
        s.n['turns'] += 1; s.token = f'{s.hand_id}-{s.n["turns"]}'; s.answer = asyncio.get_running_loop().create_future(); start = time.monotonic()
        s.say(dict(type='your_turn', table_id=s.id, hand_id=s.hand_id, turn_token=s.token, valid_actions=s.offer(), pot=sum(s.hand.total), community_cards=s.board))
        try: m = await asyncio.wait_for(s.answer, DEADLINE)
        except asyncio.TimeoutError: s.fault('no answer in time'); s.token = ''; m = dict(action='fold')
        s.slowest = max(s.slowest, time.monotonic() - start); s.took.append((time.monotonic(), time.monotonic() - start))
        s.done(s.me, m['action'], m.get('amount') or 0)

class Venue:
    def __init__(s, program, mode, seconds):
        s.program, s.mode, s.seconds, s.seed, s.hands, s.start = os.path.abspath(program), mode, seconds, int(os.environ.get('SEED', 7)), 0, 0
        s.people = [f'player{i}' for i in range(80)]; s.memory = []; s.process = None; s.broken = 0.0; s.kills = 0; s.ending = False
        s.has = set(mode.split('+')); s.full = False; s.fills = 0; s.waiting = []; s.burners = []; s.rng = random.Random(s.seed)
        s.tables = [Table(s, i) for i in range(BOTS)]
    def may_break(s):
        """Not again before everyone is back, and not at the very end."""
        now = time.monotonic()
        return now < s.until - 20 and ('cut' in s.has or now - s.broken > 14) and all(t.line for t in s.tables)
    def break_line(s, t):
        s.broken = time.monotonic()
        if 'cut' in s.has: t.line.cut(); t.line = None
        else: s.kills += 1; s.process.kill()
    async def all_here(s):
        """Lets nobody go on until every table is here, or five seconds have passed."""
        here = asyncio.get_running_loop().create_future(); s.waiting.append(here)
        if len(s.waiting) == BOTS:
            s.n_together = s.n_together + 1
            for w in s.waiting: w.done() or w.set_result(None)
            s.waiting = []
        await asyncio.wait([here], timeout=5); s.waiting = [w for w in s.waiting if w is not here]
    n_together = 0
    async def fill(s):
        """Fills the bots' disk to the last byte, waits, and makes room again."""
        path = f'{s.folder}/data/ballast'
        while True:
            await asyncio.sleep(8)
            with open(path, 'wb', buffering=0) as f:
                size = 1 << 16
                while size:
                    try: f.write(bytes(size))
                    except OSError: size //= 2
            s.full = True; s.fills += 1; await asyncio.sleep(8); os.remove(path); s.full = False
    def spoil(s):
        """What a power cut can do to files: cut short, or a tail of zeros. A log only loses its newest line."""
        for t in s.tables:
            for name in (f'players-{t.name}.book', f'running-{t.name}.json', f'live/{t.name}.json'):
                path = f'{s.folder}/data/{name}'; how = s.rng.randrange(4)
                if how == 0 or not os.path.exists(path): continue
                size = os.path.getsize(path); keep = s.rng.randrange(size + 1); s.spoils += 1
                with open(path, 'r+b') as f:
                    f.truncate(0 if how == 1 else keep)
                    if how == 3: f.truncate(size)
            for name in ('hands', 'decisions'):
                path = f'{s.folder}/data/{name}-{t.name}.jsonl'
                if s.rng.random() < .5 and os.path.exists(path):
                    s.spoils += 1; open(path, 'ab').write(b'{"deal":{"btn":0,"se'); t.spoilt += name == 'hands'; t.n['half lines'] += 1
    spoils = 0
    async def serve(s, r, w):
        try: head = (await r.readuntil(b'\r\n\r\n')).decode()
        except (asyncio.IncompleteReadError, ConnectionError): return
        field = {k.lower(): v.strip() for k, _, v in (l.partition(':') for l in head.split('\r\n')[1:])}
        if 'sec-websocket-key' not in field:
            body = b'{"chip_balance":50000,"chips_at_table":5000,"pro_tier":true}'
            w.write(b'HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: %d\r\n\r\n' % len(body) + body); await w.drain(); w.close(); return
        t = next((t for t in s.tables if field.get('authorization') == 'Bearer ' + t.key), None)
        if not t: w.close(); return
        seal = base64.b64encode(hashlib.sha1((field['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').encode()).digest())
        w.write(b'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + seal + b'\r\n\r\n')
        line = Line(r, w); t.n['connections'] += 1; t.line = line; line.send(json.dumps(dict(type='connected', agent_id=str(t.i), name=t.name)))
        while (text := await line.read()) is not None: t.hear(line, json.loads(text))
        if t.line is line: t.line = None
    async def run_program(s, folder, port):
        env = dict(PATH='/usr/bin:/bin', SVAN_KEYS=f'{folder}/keys', SVAN_DATA=f'{folder}/data', SVAN_LOCAL='1', SVAN_WORKERS=os.environ.get('WORKERS', '1'),
            SVAN_URL=f'ws://127.0.0.1:{port}/ws', SVAN_API=f'http://127.0.0.1:{port}/api')
        while not s.ending:
            with open(f'{folder}/said', 'ab') as f: s.process = await asyncio.create_subprocess_exec(s.program, cwd=folder, env=env, stdout=f, stderr=f)
            code = await s.process.wait()
            if 'damage' in s.has and not s.ending: s.spoil()
            if not s.ending and code != -signal.SIGKILL: s.tables[0].fault(f'the program ended by itself with {code}'); return
    async def weigh(s):
        page = os.sysconf('SC_PAGE_SIZE') / 1e6
        while True:
            await asyncio.sleep(2)
            try:
                own = f'/proc/{s.process.pid}'; field = open(f'{own}/stat').read().rsplit(') ', 1)[1].split()
                logs = sum(e.stat().st_size for e in os.scandir(f'{s.folder}/data') if e.name.endswith(('.jsonl', '.log')))
                s.memory.append((s.hands, int(open(f'{own}/statm').read().split()[1]) * page, len(os.listdir(f'{own}/fd')), int(field[17]), logs, int(field[11]) + int(field[12]), time.monotonic()))
            except (OSError, IndexError, AttributeError): pass
    def parts(s):
        """The run in six equal parts: did anything grow with time?"""
        n = len(s.memory) // 6; took = [x for t in s.tables for x in t.took]
        print('part   hands   memory MB   open files   threads   logs MB   cores used   answers: usual s, 95 of 100, slowest')
        for i in range(6):
            p = s.memory[i * n:(i + 1) * n]; a, b = p[0], p[-1]; w = sorted(x for at, x in took if a[6] <= at <= b[6]) or [0]
            print(f'{i + 1:4} {b[0]:7} {sum(x[1] for x in p) / n:11.0f} {max(x[2] for x in p):12} {max(x[3] for x in p):9} {b[4] / 1e6:9.1f} {(b[5] - a[5]) / 100 / max(b[6] - a[6], 1):12.2f} {w[len(w) // 2]:22.2f} {w[len(w) * 95 // 100]:12.2f} {w[-1]:8.2f}')
    async def main(s):
        with tempfile.TemporaryDirectory(prefix='pretend-venue-') as folder:
            os.mkdir(f'{folder}/data'); s.folder = folder
            if 'full' in s.has: subprocess.run(['mount', '-t', 'tmpfs', '-o', 'size=6m', 'tmpfs', f'{folder}/data'], check=True)
            if 'busy' in s.has: s.burners = [subprocess.Popen([sys.executable, '-I', '-c', 'while True: pass']) for _ in os.sched_getaffinity(0)]; [atexit.register(b.kill) for b in s.burners]
            with open(f'{folder}/keys', 'w') as f: f.writelines(f'{t.name} {t.key}\n' for t in s.tables)
            server = await asyncio.start_server(s.serve, '127.0.0.1', 0, limit=1 << 22); s.until = time.monotonic() + s.seconds
            jobs = [asyncio.create_task(x) for x in [s.run_program(folder, server.sockets[0].getsockname()[1]), s.weigh()] + [t.play() for t in s.tables] + ([s.fill()] if 'full' in s.has else [])]
            # On a busy computer the same time holds fewer hands: then it goes on until every table has enough, four times as long at most.
            end = s.until
            while time.monotonic() < end or time.monotonic() < end + 3 * s.seconds and min(t.n['hands'] for t in s.tables) < s.enough():
                s.until = max(s.until, time.monotonic() + 6)
                if (await asyncio.wait(jobs, timeout=min(5, max(.1, end - time.monotonic())) if time.monotonic() < end else 5, return_when=asyncio.FIRST_COMPLETED))[0]: break
            s.ending = True
            for j in jobs:
                if j.done() and j.exception(): s.tables[0].fault(f'this script failed: {j.exception()!r}')
            if s.process is not None:
                if s.process.returncode is None: s.process.terminate()
                try: await asyncio.wait_for(s.process.wait(), 20)
                except asyncio.TimeoutError: s.tables[0].fault('the program did not stop when asked'); s.process.kill()
            for j in jobs: j.cancel()
            for b in s.burners: b.kill(); b.wait()
            server.close(); bad = s.report(folder)
            if 'full' in s.has: subprocess.run(['umount', f'{folder}/data'], check=True)
            return bad
    # Hands every table must have seen for the run to say something. After every kill the program needs some seconds to start.
    def enough(s): return 2 if 'kill' in s.has else 5
    def report(s, folder):
        for t in s.tables:
            if 'rubbish' not in s.has or t.i: t.books(f'{folder}/data/hands-{t.name}.jsonl')
        faults = [f for t in s.tables for f in t.faults]
        for t in s.tables:
            path, blind, why = f'{folder}/data/decisions-{t.name}.jsonl', 0, collections.Counter()
            for l in open(path) if os.path.exists(path) else []:
                try: d = json.loads(l)
                except ValueError:
                    if 'damage' not in s.has: faults.append(f'{t.name}: a broken line in its decisions')
                    continue
                if 'think' not in d: blind += 1; why[d.get('safe', '?')] += 1
            t.n['blind'] = blind
            print(f'{t.name}: {t.n["hands"]} hands, {t.n["turns"]} turns, {blind} played safe, slowest answer {t.slowest:.1f} s;', ', '.join(f'{v} {k}' for k, v in sorted(t.n.items()) if v and k not in ('hands', 'turns', 'blind')))
            if KEEP and os.path.exists(path): shutil.copy(path, f'{KEEP}/{s.mode}-{t.name}-decisions.jsonl')
            for w, k in why.items(): print(f'    played safe {k} times: {w}')
            if t.n['hands'] < s.enough(): faults.append(f'{t.name} played only {t.n["hands"]} hands')
            if blind > t.n['left in a turn'] and not s.has & {'cut', 'kill', 'late'} and not ('rubbish' in s.has and not t.i): faults.append(f'{t.name} played {blind} turns safe with nothing wrong at its table')
            if 'kill' in s.has and why['history incomplete']: faults.append(f'{t.name} forgot the hand it was in {why["history incomplete"]} times')
            if t.n['answers lost'] > t.n['answered again'] + 1: faults.append(f'{t.name} left lost answers alone')
        said = open(f'{folder}/said').read()
        for w, k in collections.Counter(l.split(': ', 1)[1] for l in said.splitlines() if 'leaving' in l or 'warning' in l or 'short stack' in l).items(): print(f'said {k} times: {w}')
        print('kills:', s.kills, ' hands in all:', s.hands, *(f' {n}: {v}' for n, v in (('disk full', s.fills), ('files damaged', s.spoils), ('ended together', s.n_together)) if v))
        if 'panic' in said.lower() or 'trap' in said.lower(): faults.append('the program crashed: ' + said[-300:])
        if 'kill' in s.has and not s.kills: faults.append('nothing was killed: play longer')
        if 'soak' in s.has and len(s.memory) > 20:
            m = s.memory[len(s.memory) // 3:]; half = len(m) // 2
            a, b = (sum(x[1] for x in p) / len(p) for p in (m[:half], m[half:])); more = (sum(x[0] for x in m[half:]) - sum(x[0] for x in m[:half])) / half
            s.parts()
            print(f'memory: {s.memory[0][1]:.0f} MB at the start, then {a:.1f} and {b:.1f} MB, {(b - a) / max(more, 1) * 1000:.1f} MB for 1,000 hands; most {max(x[1] for x in s.memory):.0f} MB')
            if (b - a) / max(more, 1) * 1000 > 5: faults.append('memory grows by more than 5 MB for 1,000 hands')
        print('\n'.join('FAULT ' + f for f in faults[:20]) or 'no faults'); print('FAIL' if faults else 'PASS'); return bool(faults)

if __name__ == '__main__':
    if len(sys.argv) < 3: sys.exit(__doc__)
    mode = sys.argv[2]; assert set(mode.split('+')) <= set(KNOWN), KNOWN
    # A disk of our own needs a room of our own; other programs don't see it.
    if 'full' in mode and not os.environ.get('ROOM'): os.environ['ROOM'] = '1'; os.execvp('unshare', ['unshare', '-rm', sys.executable, '-I', *sys.argv])
    sys.exit(asyncio.run(Venue(sys.argv[1], mode, float(sys.argv[3]) if len(sys.argv) > 3 else 60).main()))
