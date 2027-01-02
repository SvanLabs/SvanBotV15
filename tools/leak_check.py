#!/usr/bin/env -S python3 -I
"""Did any decision see what could only be known later? Exit 1 if one did.
  tools/leak_check.py log HANDS DECISIONS                       the live logs, every decision against its hand
  tools/leak_check.py tools PROGRAM HANDS DECISIONS MODELS [CUTS] [peek]   PROGRAM is svan.sim.future.main, built
  tools/leak_check.py plant HANDS DECISIONS                     plants one leak of each kind; each must be found

log: the board is what lay there on that street and no more, the price is what the actions before it made it, the
time is before the hand's end and in order, the cards are ours alone, the move is one the options hold and the one
that was played, and there is no field this file doesn't know: a new one has to be looked at first.
tools: what our own programs know when they go over old hands (setups for the simulator, leaks, and the engine's
own front door with its memory of players). A hand is changed from one decision on (later actions, cards, winners)
and all hands after it as well; whatever comes before must read the same to the last digit."""
import itertools, json, os, random, subprocess, sys, tempfile
from collections import Counter, defaultdict

OURS = {'svanbotv15', 'svanbotv14', 'sursvan', 'suragunnar', 'svanar', 'svanism'}
KNOWN = {'at', 'v', 'hand', 'street', 'hole', 'board', 'call', 'players', 'ms', 'think', 'pot', 'hero', 'button', 'bb'}
THINK = {'move', 'win', 'samples', 'options', 'others'}
def _is_num(val):
    return isinstance(val, (int, float)) and not isinstance(val, bool)

def rows(p):
    try:
        out = []
        with open(p) as f:
            for l in f:
                if not l.strip(): continue
                try:
                    rec = json.loads(l)
                except json.JSONDecodeError:
                    continue
                if isinstance(rec, dict): out.append(rec)
        return out
    except FileNotFoundError:
        sys.exit(f'leak_check: missing file: {p}')
pairs = lambda t: [t[i:i + 2] for i in range(0, len(t), 2)]

def replay(h):
    """Before each action: the street, who acts, what it costs them, and whether anyone could answer a raise.
    The file has stacks after the blinds."""
    stack = {s[0]: s[2] for s in h['deal']['seats']}; put = {s[0]: s[3] for s in h['deal']['seats']}
    # The big blind is owed in full, also when who posted it had less.
    street, high, out, gone = 0, max(max(put.values()), h['bb']), [], set()
    for n, (seat, what, chips) in enumerate(h['a']):
        for _ in range(h['cuts'].count(n)): street += 1; put = dict.fromkeys(put, 0); high = 0
        answer = any(j != seat and j not in gone and stack[j] > 0 and put[j] + stack[j] > high for j in put)
        out.append((street, seat, min(high - put[seat], stack[seat]), what, answer))
        if what == 'f': gone.add(seat)
        else: put[seat] += chips; stack[seat] -= chips; high = max(high, put[seat])
    return out

def faults(h, ds):
    """What is wrong with the decisions of one hand, in words."""
    seat = [s[0] for s in h['deal']['seats'] if s[1].lower() in OURS]
    if len(seat) != 1: return ['more than one of us, or none']
    turns = [(n, t) for n, t in enumerate(replay(h)) if t[1] == seat[0] and n not in h.get('forced', [])]
    if len(ds) > len(turns): return [f'{len(ds)} decisions for {len(turns)} turns']
    if not ds: return []
    # A lost connection leaves turns nobody decided, so decisions fit some
    # increasing run of turns. Pick the alignment with the fewest faults.
    n, m = len(turns), len(ds)
    cost = [[len(against(h, seat[0], [d], [turns[j]])) for j in range(n)] for d in ds]
    inf = 10 ** 9
    dp = [[inf] * n for _ in range(m)]
    par = [[-1] * n for _ in range(m)]
    dp[0] = cost[0][:]
    for i in range(1, m):
        best, best_j = inf, -1
        for j in range(n):
            if j > 0 and dp[i - 1][j - 1] < best:
                best, best_j = dp[i - 1][j - 1], j - 1
            if best_j >= 0:
                dp[i][j] = best + cost[i][j]
                par[i][j] = best_j
    j = min(range(n), key=lambda k: dp[m - 1][k])
    chosen = []
    for i in range(m - 1, -1, -1):
        chosen.append(turns[j])
        j = par[i][j]
    chosen.reverse()
    return against(h, seat[0], ds, chosen)

def against(h, seat, ds, turns):
    bad, before = [], 0
    hand_t = h.get('t')
    for d, (n, (street, _, call, what, answer)) in zip(ds, turns):
        def wrong(x): bad.append(f'{x} at action {n}')
        at = d.get('at')
        if not _is_num(at): wrong('missing or non-numeric time')
        else:
            if _is_num(hand_t) and at > hand_t: wrong('made after the hand was over')
            if at < before: wrong('out of order')
            before = at
        if 'safe' in d: continue
        think = d.get('think')
        if not isinstance(think, dict):
            wrong('missing or non-object think')
            continue
        if set(d) - KNOWN or set(think) - THINK: wrong(f'unknown field {sorted(set(d) - KNOWN | set(think) - THINK)}')
        if d.get('street') != street: wrong(f'thinks it is street {d.get("street")}, it was {street}')
        lay = h['b'][:[0, 6, 8, 10][street]]
        if d.get('board') != lay: wrong(f'saw the board {d.get("board")}, there lay {lay}')
        if d.get('call') != call: wrong(f'saw a price of {d.get("call")}, it was {call}')
        seats = [s[0] for s in h['deal']['seats']]
        players = d.get('players')
        if not (_is_num(players) and 2 <= players <= 6):
            wrong('another number of players')
            extra = 0
        else:
            # The table's roster can hold someone who was guessed dealt and dropped later, so a decision
            # may count more players than the finished hand. Never fewer than two or more than six.
            extra = max(players - len(seats), 0)
        if 'hero' in d and d['hero'] != seat: wrong('another seat as us')
        if 'button' in d and d['button'] != h['deal'].get('btn'): wrong('another button')
        if 'bb' in d and d['bb'] != h.get('bb'): wrong('another big blind')
        if 'pot' in d and players == len(seats):
            pot = sum(s[3] for s in h['deal']['seats']) + sum(a[2] for a in h['a'][:n])
            if d['pot'] != pot: wrong(f'saw a pot of {d["pot"]}, it was {pot}')
        # What we thought the others held: an estimate for players in the hand, never for us.
        unknown = 0
        others = think.get('others', [])
        if not isinstance(others, list):
            wrong('a guess at the others that is not one')
        else:
            for item in others:
                if not isinstance(item, (list, tuple)) or len(item) != 3:
                    wrong('a guess at the others that is not one')
                    continue
                who, *rest = item
                if who == seat or not isinstance(rest[1], str) or len(rest[1]) != 57:
                    wrong('a guess at the others that is not one')
                elif who not in seats:
                    unknown += 1
                    if unknown > extra or not (_is_num(who) and 0 <= who <= 15): wrong('a guess at the others that is not one')
        hole = d.get('hole')
        if not isinstance(hole, str):
            wrong('holds more than two cards, or one of the board')
            cards = []
        else:
            cards = pairs(hole)
            if len(cards) != 2 or len(set(cards) | set(pairs(h['b']))) != 2 + len(h['b']) // 2: wrong('holds more than two cards, or one of the board')
        shown = h['sd'].get(str(seat))
        if shown and set(pairs(shown)) != set(cards): wrong('cards that are not ours')
        opts = think.get('options', [])
        if not isinstance(opts, list):
            wrong('an option of an unknown kind')
            opts = []
        names = [o[0] for o in opts if isinstance(o, (list, tuple)) and len(o) == 3 and isinstance(o[0], str)]
        move = think.get('move')
        if not isinstance(move, str) or not move.split():
            wrong('a move that was no option')
            continue
        if move not in names: wrong('a move that was no option')
        if any(not isinstance(o, (list, tuple)) or len(o) != 3 or not isinstance(o[0], str) or not o[0].split() or o[0].split()[0] not in ('fold', 'check', 'call', 'raise') for o in opts): wrong('an option of an unknown kind')
        played, chose = {'f': 'fold', 'x': 'check', 'c': 'call', 'r': 'raise'}[what], move.split()[0]
        # A raise nobody can answer is a call: the venue takes it as one.
        if played != chose and not (chose == 'raise' and played == 'call' and not answer): wrong(f'chose {move}, but played {what}')
    return bad

def look(hands, decisions):
    byid, of = {h['id']: h for h in hands if h.get('id')}, defaultdict(list)
    for d in decisions:
        hid = d.get('hand')
        if hid: of[hid].append(d)
    found = {i: faults(byid[i], ds) for i, ds in of.items() if i in byid}
    return {i: f for i, f in found.items() if f}, sum(len(of[i]) for i in found), len(decisions)

def log(hands, decisions):
    bad, seen, total = look(rows(hands), rows(decisions))
    kinds = Counter(f.split(' at action')[0].split(' {')[0][:32] for v in bad.values() for f in v)
    print(f'{seen} of {total} decisions have their hand in the log and were checked: {len(bad)} hands with a fault')
    for k, n in kinds.most_common(): print(f'  {n} times: {k}')
    for i, v in list(bad.items())[:8]: print(f'  {i}: {v[0]}')
    return not bad and seen > 0

def plant(hands, decisions):
    """One fault of each kind in one decision of an otherwise good log."""
    hands, decisions = rows(hands), rows(decisions); byid = {h['id']: h for h in hands if h.get('id')}
    clean = set(byid) - set(look(hands, decisions)[0]); rng = random.Random(3); missed = []
    def other(h):
        names = {str(row[0]): row[1].lower() for row in h['deal']['seats']}
        return next(c for s, c in h['sd'].items() if names.get(str(s), '') not in OURS)
    def later(h, d):
        r = replay(h); mine = [n for n, t in enumerate(r) if t[0] == d['street'] and t[2] == d['call']]
        return max(t[2] for n, t in enumerate(r) if t[0] == d['street'] and n > min(mine))
    plants = {
        'the next street\'s card': lambda h, d: d.update(board=h['b'][:[6, 8, 10][d['street']]]) if d['street'] < 3 and len(h['b']) > [0, 6, 8][d['street']] else 1 / 0,
        'another player\'s cards as a field': lambda h, d: d.update(theirs=other(h)),
        'another player\'s cards in our hand': lambda h, d: d.update(hole=d['hole'] + other(h)),
        'the winners': lambda h, d: d['think'].update(won=h['won']),
        'a price made by a later raise': lambda h, d: d.update(call=later(h, d)) if later(h, d) != d['call'] else 1 / 0,
        'thought after the end': lambda h, d: d.update(at=h['t'] + 1),
    }
    for name, do in plants.items():
        order = [i for i, d in enumerate(decisions) if d['hand'] in clean and 'think' in d]; rng.shuffle(order); hit = tried = 0
        for i in order:
            d = json.loads(json.dumps(decisions[i])); h = byid[d['hand']]
            try: do(h, d)
            except (ZeroDivisionError, StopIteration, KeyError, IndexError, ValueError): continue
            tried += 1; hit += bool(faults(h, [d if j == i else decisions[j] for j in range(max(0, i - 400), min(len(decisions), i + 400)) if decisions[j]['hand'] == d['hand']]))
            if tried == 50: break
        print(f'  planted {name}: found {hit} of {tried}')
        if not tried or hit < tried: missed.append(name)
    return not missed

def changed(h, n):
    """The hand as it was up to and with action `n`, and another one from there on."""
    h = json.loads(json.dumps(h)); street = sum(c <= n for c in h['cuts'])
    h['a'] = h['a'][:n + 1]; h['cuts'] = [c for c in h['cuts'] if c <= n]; h['b'] = h['b'][:[0, 6, 8, 10][street]]; h['sd'] = {}
    seats = [s[0] for s in h['deal']['seats']]; h['won'] = [next(s for s in seats if s not in h['won'])] if set(seats) - set(h['won']) else h['won']
    return h

def tools(program, hands, decisions, models, cuts, peek):
    lines, wise = rows(hands), {d['hand'] for d in rows(decisions) if 'think' in d}; rng = random.Random(11); ok = True
    for h in lines: h.pop('v', None)
    known = [i for i, h in enumerate(lines) if h.get('id') in wise and len(h['b']) >= 6 and sum(s[1].lower() in OURS for s in h['deal']['seats']) == 1]
    for _ in range(cuts):
        while True:
            c = rng.choice(known); h = lines[c]; me = next(s for s in h['deal']['seats'] if s[1].lower() in OURS)
            turns = [n for n, t in enumerate(replay(h)) if t[1] == me[0] and n not in h.get('forced', [])]
            if len(turns) > 1 and turns[-1] < len(h['a']) - 1 and turns[0] < turns[-1]: break
        n = rng.choice(turns[:-1]); end = min(len(lines), c + 15); out = []
        for later in (lines[c:end], [changed(h, n)] + [changed(x, 0) for x in lines[c + 1:end]]):
            with tempfile.NamedTemporaryFile('w', suffix='.jsonl') as f:
                f.writelines(json.dumps(x, separators=(',', ':')) + '\n' for x in lines[:c] + later); f.flush()
                got = subprocess.run([program, f.name, decisions, me[1], models, str(end - c + 25)] + (['peek'] if peek else []), capture_output=True, text=True, check=True).stdout
            out.append({tuple(l.split(' ', 3)[:3]): l for l in got.splitlines()})
        then = lambda k: (int(k[1]), int(k[2])) <= (c, n)
        a, b = ({k: v for k, v in o.items() if then(k)} for o in out)
        off = sorted(k for k in a.keys() | b.keys() if a.get(k) != b.get(k)); after = sum(out[0].get(k) != out[1].get(k) for k in out[0].keys() | out[1].keys() if not then(k))
        print(f'  hand {c} changed after action {n}: {dict(Counter(k[0] for k in a))} read before it, {len(off)} differ' + (f', first {" ".join(off[0])}' if off else '') + f'; {after} differ after it')
        ok &= not off and bool(a) and after > 0      # A change nobody notices afterwards would prove nothing.
    return ok

def main():
    a = sys.argv[1:]
    if a[:1] == ['log'] and len(a) == 3: ok = log(*a[1:])
    elif a[:1] == ['plant'] and len(a) == 3: ok = plant(*a[1:])
    elif a[:1] == ['tools'] and len(a) >= 5:
        peek = a[-1] == 'peek'; a = a[:-1] if peek else a
        ok = tools(os.path.abspath(a[1]), *a[2:5], int(a[5]) if len(a) > 5 else 6, peek)
    else: sys.exit(__doc__)
    print('PASS: nothing saw the future' if ok else 'FAIL'); sys.exit(not ok)
if __name__ == '__main__': main()
