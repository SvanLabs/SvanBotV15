#!/usr/bin/env -S python3 -I
"""V15 against players built apart from it, at a table dealt apart from it.
  tools/independent_field.py play PROGRAM KIND SETS SEED LOG [JOBS] [REACH]   PROGRAM is svan.sim.seat.main, built
  tools/independent_field.py report LOG...                                    pools logs, bb/100 with 95% intervals
  tools/independent_field.py cost LOG...                                      what a change of style cost us, against the same style all along
  tools/independent_field.py check                                            holds this file against the rule book
KIND: solid, caller, maniac, trapper, folder, balanced, mixed (one of each of these), and three whose players change:
switcher (solid, then a maniac halfway), sleeper (gives up easily for 240 hands to be remembered so, then traps for
120), wobbler (a folder and a maniac by turns, 40 hands each). `sleeper/trapper` plays the sleeper's sitting as a trapper
from the first hand on, so that `cost` can tell what being fooled costs from what a trapper costs. PROGRAM may be `=KIND`: that rule player sits in our seat instead, which must bring 0 in
its own field. REACH is the seat's second argument, to hold a version known to be weaker against the same field.

The rules, turns and payouts are those of referee.py. The players use no net, no range and no line of the engine:
hand charts for the first round, and after it either a count of boards dealt out against the hands an action
stands for, or where their hand ranks among those they could hold. What they do is in this file alone.

A set is one sitting of 240 hands played six times on the same cards, with us in each of the six seats, and a new
memory each time. Chance deals everyone the same, so a set is one sample. Once nobody can bet any more, the chips
are shared out over many boards instead of one. Play again with the same LOG and it goes on where it stopped."""
import itertools, json, math, os, random, subprocess, sys
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import referee
from referee import Hand

HANDS, BB, BOARDS, DEALS = 240, 20, 120, 110
SPEED = os.environ.get('SPEED', 'quick')    # `live`: a whole round of thinking, as at the table, some five times slower
TABLE = os.environ.get('TABLE')              # a file for the ranking of every board: faster, 450 MB of memory a job. The program makes it if it is missing
KINDS = ('solid', 'caller', 'maniac', 'trapper', 'folder', 'balanced')
# Kinds whose players change: hands in a sitting, hands before each change, and the styles by turns.
TURNS = {'switcher': (240, 120, ('solid', 'maniac')), 'sleeper': (360, 240, ('folder', 'trapper')), 'wobbler': (240, 40, ('folder', 'maniac'))}
DEPTHS = (100, 100, 250, 400)       # big blinds in front of everyone, one a set in turn

# ---- Worth of a hand: the rule book's five cards, spread to six and seven by leaving one out.
RANK = [c >> 2 for c in range(52)]
SUIT = [1 << (4 * (c & 3)) for c in range(52)]
KEY = [1, 5, 24, 106, 472, 2058, 8768, 37048, 156043, 655182, 2747838, 11520378, 48300000]
PLAIN, FLUSH = {}, {}
def tables():
    if PLAIN: return
    worth, order = {}, {}
    for rs in itertools.combinations_with_replacement(range(13), 5):
        if max(Counter(rs).values()) == 5: continue
        worth[rs] = referee.five([referee.RANKS[r] + 'cdhs'[i % 4 if i else 1] for i, r in enumerate(rs)])
    for rs in itertools.combinations(range(13), 5):
        worth['f', *rs] = referee.five([referee.RANKS[r] + 'c' for r in rs])
    for i, v in enumerate(sorted(set(worth.values()))): order[v] = i + 1
    level = {k: order[v] for k, v in worth.items() if k[0] != 'f'}
    for n in (5, 6, 7):
        if n > 5:
            up = {}
            for rs in itertools.combinations_with_replacement(range(13), n):
                if max(Counter(rs).values()) <= 4: up[rs] = max(level.get(rs[:i] + rs[i + 1:], 0) for i in range(n))
            level = up
        for rs, v in level.items():
            k = sum(KEY[r] for r in rs)
            if (n, k) in PLAIN: raise ValueError('two hands with one key')
            PLAIN[n, k] = v
    for n in (5, 6, 7):
        for rs in itertools.combinations(range(13), n):
            FLUSH[sum(1 << r for r in rs)] = max(order[worth['f', *c]] for c in itertools.combinations(rs, 5))
CRANK = [KEY[c >> 2] for c in range(52)]
def worth(cards):
    s = 0
    for c in cards: s += SUIT[c]
    s += 0x3333
    if s & 0x8888:
        suit = next(i for i in range(4) if s >> (4 * i) & 8)
        return FLUSH[sum(1 << (c >> 2) for c in cards if c & 3 == suit)]
    k = 0
    for c in cards: k += CRANK[c]
    return PLAIN[len(cards), k]

# ---- Hands before the flop, in the order of Bill Chen's points.
def chen(a, b):
    hi, lo = max(a >> 2, b >> 2), min(a >> 2, b >> 2)
    pts = {12: 10, 11: 8, 10: 7, 9: 6}.get(hi, (hi + 2) / 2)
    if hi == lo: return max(5, 2 * pts) + hi / 100
    gap = hi - lo - 1
    pts += 2 * (a & 3 == b & 3) - {0: 0, 1: 1, 2: 2, 3: 4}.get(gap, 5) + (gap < 2 and hi < 10)
    return pts + hi / 100 + lo / 1000
COMBOS = sorted(itertools.combinations(range(52), 2), key=lambda c: -chen(*c))
PLACE = {c: (i + 1) / 1326 for i, c in enumerate(COMBOS)}
def place(hole): return PLACE[min(hole), max(hole)]     # 0.01: among the best hundredth

# ---- What a player can see, and the sums he does.
class View:
    def __init__(s, h, i, hole, board, story, rng):
        s.h, s.i, s.hole, s.board, s.rng, s.story = h, i, hole, board, rng, story
        s.owed, s.pot = h.owed(i), sum(h.total)
        s.price = s.owed / (s.pot + s.owed) if s.owed else 0
        s.can = h.may_raise(i)
        s.most = h.bet[i] + h.stack[i]
        s.low = min(h.level + h.step, s.most)
        s.others = [j for j in range(h.n) if j != i and j not in h.folded]
        s.top = place(hole)
        s.late = (h.button - i) % h.n                    # 0 on the button, then 1 before it, and so on
        s.wide = [story['width'][j] for j in s.others]
    def raise_to(s, share):
        """A raise by a share of the pot after calling; all-in if little would be left behind."""
        if not s.can: return ('c', 0)
        to = max(s.low, int(s.h.level + share * (s.pot + s.owed)))
        return ('r', s.most if to > s.most * .7 else to)
    def odds(s):
        """How often we win when the cards still to come are dealt out, others holding what they play."""
        used0, need, won, rnd = {*s.hole, *s.board}, 5 - len(s.board), 0., s.rng.random
        for _ in range(DEALS):
            used, theirs = set(used0), []
            for w in s.wide:
                n = max(20, int(w * 1326))
                while True:
                    c = COMBOS[int(rnd() * n)]
                    if c[0] not in used and c[1] not in used: break
                used.update(c); theirs.append(c)
            board = list(s.board)
            while len(board) < 5:
                c = int(rnd() * 52)
                if c not in used: used.add(c); board.append(c)
            mine, best, same = worth(board + s.hole), 0, 1
            for c in theirs:
                v = worth(board + [*c])
                if v > best: best = v
                if v == mine: same += 1
            if mine > best: won += 1
            elif mine == best: won += 1 / same
        return won / DEALS
    def rank(s, width):
        """Where our hand stands now among the hands we would come here with: 1 is the best."""
        mine, below, n = worth(s.board + s.hole), 0., 0
        for a, b in COMBOS[:int(width * 1326)]:
            if a in s.board or b in s.board: continue
            v = worth(s.board + [a, b]); n += 1; below += (v < mine) + .5 * (v == mine)
        return below / n
    def draw(s):
        """Four to a flush with one of ours in it, or four in a row: 9 and 8 cards help."""
        if len(s.board) == 5: return False
        cards = s.board + s.hole
        for q in range(4):
            if sum(c & 3 == q for c in cards) == 4 and any(c & 3 == q for c in s.hole): return True
        rs, own = {c >> 2 for c in cards}, {c >> 2 for c in s.hole}
        return any({r, r + 1, r + 2, r + 3} <= rs and own & {r, r + 1, r + 2, r + 3} for r in range(9))

# ---- The players. Each gives fold ('f'), check or call ('c'), or raise ('r') to a total for the street.
SEAT_OPENS = [.44, .30, .22, .16, .42, .30]            # button, then back to the seat after the big blind; blinds last
def solid_first(v):
    st = v.story; size = 2.2 + .5 * (v.late > 1)
    if st['raises'] == 0:
        blind = {(v.h.button + 1) % 6: 4, (v.h.button + 2) % 6: 5}.get(v.i)
        open_ = SEAT_OPENS[blind if blind else min(v.late, 3)] * .8 ** st['limps']
        if v.top <= open_: return ('r', min(int((size + st['limps']) * BB), v.most)) if v.can else ('c', 0)
        return ('c', 0) if not v.owed or (st['limps'] and v.top < .4 and v.owed <= BB / 2) else ('f', 0)
    if st['raises'] == 1:
        if v.top <= .045 or (v.late < 2 and .16 < v.top <= .18): return v.raise_to(1.1)
        return ('c', 0) if v.top <= (.17 if v.late > 1 else .24) * (1 if v.owed <= 5 * BB else .5) else ('f', 0)
    if v.top <= .018: return v.raise_to(1.0)
    return ('c', 0) if v.top <= .05 and v.owed < 40 * BB or v.top <= .025 else ('f', 0)
def solid(v):
    """Tight, raises good hands, bets when ahead of what the others play, calls at the right price."""
    if not v.board: return solid_first(v)
    eq, n, st = v.odds(), len(v.others), v.story
    even = 1 / (n + 1); led = st['leader'] == v.i; last = len(v.board) == 5
    if not v.owed:
        if eq > even + .50 * (1 - even) * (.75 if n > 1 else .65): return v.raise_to(.66)
        if led and n == 1 and len(v.board) == 3 and v.rng.random() < .65: return v.raise_to(.45)
        if v.draw() and n < 3 and v.rng.random() < .4: return v.raise_to(.6)
        return ('c', 0)
    # Whoever bets has more than the hands he came with, and the more he bets the more of it.
    scare = (.05 + .07 * min(v.owed / max(v.pot - v.owed, 1), 1.5)) * (1 + .6 * (st['bets'] - 1)) * (1.3 if last else 1)
    if eq - scare > .78 and st['bets'] < 3: return v.raise_to(.9)
    return ('c', 0) if eq - scare > v.price or (v.draw() and v.price < .27) else ('f', 0)

def caller(v):
    """In with two hands of three, calls with any pair or draw, raises only with two pair or better."""
    if not v.board:
        if v.top <= .02: return v.raise_to(1.0)
        return ('c', 0) if not v.owed or v.top <= (.68 if v.story['raises'] == 0 else .48 if v.story['raises'] == 1 else .15) else ('f', 0)
    r = v.rank(1.0)
    if r > .95 and v.rng.random() < .6: return v.raise_to(.5)
    if not v.owed: return ('c', 0)
    big = v.owed > 60 * BB
    return ('c', 0) if r > (.55 if len(v.board) < 5 else .62) + .2 * big or v.draw() and not big or v.price < .12 else ('f', 0)

def maniac(v):
    """Raises more than half of all hands, bets on nearly always, and puts everything in far too often."""
    x = v.rng.random()
    if not v.board:
        r = v.story['raises']
        if v.top <= (.60 if r == 0 else .25 if r == 1 else .08) or x < .06: return v.raise_to(1.0 if r else 1.6)
        return ('c', 0) if not v.owed or v.top <= (.8 if r == 0 else .55 if r == 1 else .22) else ('f', 0)
    r = v.rank(.7)
    if x < .05 and v.can: return ('r', v.most)
    if not v.owed: return v.raise_to(1.1) if r > .6 or x < .55 else ('c', 0)
    if r > .88 or x < .16 and v.story['bets'] < 3: return v.raise_to(1.2)
    return ('c', 0) if r > .5 + .15 * (v.price > .4) or v.draw() else ('f', 0)

def trapper(v):
    """Solid, but checks and calls with his best hands until the river, and then wants everything."""
    if not v.board:
        if v.top <= .045 and v.story['raises'] and v.owed < v.h.stack[v.i] * .25: return ('c', 0)
        return solid_first(v)
    r = v.rank(.5)
    if r > .90:
        if len(v.board) == 5: return v.raise_to(1.3)
        return v.raise_to(1.0) if v.story['bets'] > 1 and len(v.board) == 4 else ('c', 0)
    return solid(v)

def folder(v):
    """As season 20's leaders and field play: in cheaply with nearly everything, seldom bets, then about the
    pot, and gives up the more often the more it costs: 9 times in 10 above 250 big blinds."""
    if not v.board:
        r = v.story['raises']
        if v.top <= .05 and r < 2: return v.raise_to(.9)
        return ('c', 0) if not v.owed or v.top <= (.83 if r == 0 else .55 if v.owed <= 6 * BB else .22 if v.owed <= 30 * BB else .07) else ('f', 0)
    r = v.rank(.8)
    if not v.owed: return v.raise_to(.95) if r > .84 or v.rng.random() < .07 else ('c', 0)
    cost, share = v.owed / BB, v.owed / max(v.pot - v.owed, 1)
    quits = .90 if cost > 250 else .72 if cost > 120 else min(.62, .34 + .22 * share)
    if r > .97 and cost < 120: return v.raise_to(1.0)
    return ('c', 0) if r > quits or v.draw() and cost < 40 and v.price < .3 else ('f', 0)

def balanced(v):
    """Goes by where his hand ranks among his own: bets the top and, in the right measure for the size, the
    bottom; gives up no more than a bet of that size may win outright."""
    if not v.board:
        r = v.story['raises']
        if r == 1 and v.top <= .06 or r == 1 and .20 < v.top <= .23 or r >= 2 and v.top <= .02: return v.raise_to(1.05)
        if r == 1: return ('c', 0) if v.top <= (.30 if v.i == (v.h.button + 2) % 6 else .20) else ('f', 0)
        if r >= 2: return ('c', 0) if v.top <= (.07 if v.owed < 30 * BB else .035) else ('f', 0)
        return solid_first(v)
    n = len(v.others); r = v.rank(.24 if v.story['raises'] else .45); last = len(v.board) == 5
    size = .5 if len(v.board) == 3 else .8 if not last else 1.0
    if not v.owed:
        value = 1 - .30 / n
        # A bet of s pots wants s / (1 + 2s) of its hands to be bluffs on the river, more before it.
        bluffs = .30 / n * size / (1 + size) * (1 if last else 1.6)
        if r > value or r < bluffs or v.draw() and v.rng.random() < .5: return v.raise_to(size)
        return ('c', 0)
    keep = (1 - v.owed / v.pot) ** (1 if n == 1 else 1.6)   # what he must go on with, so that a bluff wins nothing
    if v.can and v.story['bets'] < 3 and (r > 1 - .10 * keep or v.draw() and v.rng.random() < .12): return v.raise_to(.9)
    return ('c', 0) if r > 1 - keep * (.92 if v.story['bets'] == 1 else .75) or v.draw() and v.price < .3 else ('f', 0)

PLAYER = {'solid': solid, 'caller': caller, 'maniac': maniac, 'trapper': trapper, 'folder': folder, 'balanced': balanced}
# How many of his hands a first action leaves a player with, in the eyes of the others. By the action, not by who he is.
WIDTH = {'raise0': .30, 'raise1': .08, 'raise2': .03, 'call0': .70, 'call1': .30, 'call2': .10}

# ---- The table.
def pots(n, total, folded):
    """Who can win which chips, level by level as `referee.pay` does it, but a whole level at a time."""
    out, below = [], 0
    for level in sorted(set(total) - {0}):
        reach = tuple(i for i in range(n) if total[i] >= level and i not in folded)
        out.append((reach, (level - below) * sum(t >= level for t in total))); below = level
    return out
def shares(n, button, pot, value):
    merged, out = {}, [0] * n
    for reach, chips in pot: merged[reach] = merged.get(reach, 0) + chips
    for reach, chips in merged.items():
        top = max(value[i] for i in reach)
        win = [i for i in ((button + k) % n for k in range(1, n + 1)) if i in reach and value[i] == top]
        for k, i in enumerate(win): out[i] += chips // len(win) + (k < chips % len(win))
    return out

class Seat:
    """Our program at the table, a line at a time."""
    def __init__(s, program, reach): s.p = subprocess.Popen([program, '0', str(reach), SPEED] + ([TABLE] if TABLE else []), stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, bufsize=1)
    def tell(s, line): s.p.stdin.write(line + '\n')
    def ask(s, line):
        s.tell(line); s.p.stdin.flush(); out = s.p.stdout.readline().split()
        if not out: raise RuntimeError('the program stopped answering')
        return out
    def close(s): s.p.stdin.close(); s.p.wait(20)

def one_hand(us, seat, kinds, deck, button, stacks, seed, tally):
    """One hand from these stacks. `kinds[us]` is None if the program plays. Returns everybody's chips and how many cards
    lay there in the end, and tells the program all it may see."""
    n = 6; h = Hand(n, button, stacks); holes = [[deck[2 * i], deck[2 * i + 1]] for i in range(n)]; river = deck[12:17]
    rng = [random.Random(f'{seed}/{i}') for i in range(n)]
    story = {'raises': 0, 'limps': 0, 'bets': 0, 'leader': None, 'width': [1.0] * n}
    names = lambda i: 'us' if i == us else f'player{i}'
    if seat: seat.tell(f'new {us} {button} {BB} {holes[us][0]} {holes[us][1]} ' + ' '.join(f'{i}:{stacks[i]}:{h.total[i]}:{names(i)}' for i in range(n)))
    seen, board = 0, []
    while True:
        i = h.turn()
        if i is None:
            if n - len(h.folded) == 1 or seen == 5: break
            seen = 3 if seen == 0 else seen + 1; board = river[:seen]; h.street(); story['bets'] = 0
            if seat: seat.tell('board ' + ' '.join(map(str, board)))
            continue
        if i == us and seat:
            can, owed = h.may_raise(i), h.owed(i); most = h.bet[i] + h.stack[i]; low = min(h.level + h.step, most)
            got = seat.ask(f'turn {owed} {low if can else 0} {most if can else 0}'); tally['turns'] += 1
            if got[-1] == 'blind': tally['blind'] += 1; got.pop()
            what, to = {'fold': 'f', 'check': 'c', 'call': 'c', 'raise': 'r'}[got[0]], int(got[1]) if len(got) > 1 else 0
            if (what == 'r' and not (can and low <= to <= most)) or (got[0] == 'check' and owed): tally['illegal'] += 1; what, to = 'f', 0
        else: what, to = PLAYER[kinds[i]](View(h, i, holes[i], board, story, rng[i]))
        if what == 'r' and not h.may_raise(i): what = 'c'
        if what == 'f' and not h.owed(i): what = 'c'
        if what == 'r': to = max(min(h.level + h.step, h.bet[i] + h.stack[i]), min(to, h.bet[i] + h.stack[i]))
        owed, before = h.owed(i), h.stack[i]
        h.act(i, what, to)
        if seat:
            word = {'f': 'fold', 'c': 'call' if owed else 'check', 'r': 'raise'}[what]
            seat.tell(f'act {i} {word} {before - h.stack[i]}')
        if not board:
            if what == 'r': story['width'][i] = WIDTH[f'raise{min(story["raises"], 2)}']; story['raises'] += 1; story['leader'] = i
            elif what == 'c' and owed: story['width'][i] = WIDTH[f'call{min(story["raises"], 2)}']; story['limps'] += story['raises'] == 0
        elif what == 'r': story['bets'] += 1; story['leader'] = i
    live = [i for i in range(n) if i not in h.folded]; pot = pots(n, h.total, h.folded)
    if len(live) == 1:
        if seat: seat.tell(f'end {live[0]}')
        return [(sum(c for _, c in pot) if i == live[0] else 0) - h.total[i] for i in range(n)], len(board)
    def paid(cards): return shares(n, button, pot, {i: worth(cards + holes[i]) for i in live})
    real = paid(river)
    if seat: seat.tell('end ' + ','.join(str(i) for i in range(n) if real[i] > 0) + ' ' + ' '.join(f'{i}:{holes[i][0]}:{holes[i][1]}' for i in live))
    known = len(board) if h.shut is None else h.shut
    if known == 5: return [real[i] - h.total[i] for i in range(n)], 5
    rest, dice, got = [c for c in range(52) if c not in river[:known] and all(c not in holes[i] for i in live)], random.Random(f'{seed}/boards'), [0] * n
    for _ in range(BOARDS): got = [a + b for a, b in zip(got, paid(river[:known] + dice.sample(rest, 5 - known)))]
    return [got[i] / BOARDS - h.total[i] for i in range(n)], known

class Watched(Hand):
    """The rule book's hand, which also remembers how many cards lay there when the last one acted."""
    def __init__(s, *a): s.shut, s.cards = None, 0; super().__init__(*a)
    def act(s, *a): super().act(*a); s.shut = s.cards
    def street(s): super().street(); s.cards = 3 if s.cards == 0 else s.cards + 1
Hand = Watched

def styles(kind):
    """Hands in a sitting, hands before each change, and what the others play in each part."""
    name, _, only = kind.partition('/')
    hands, every, turn = TURNS.get(name, (HANDS, HANDS // 2, (name,)))
    return hands, every, [only or turn[k % len(turn)] for k in range(-(-hands // every))]

def one_seat(job):
    """One sitting with us in one seat: our chips hand by hand."""
    program, kind, seed, number, reach, us = job; tables()
    hands, every, turn = styles(kind); depth = DEPTHS[number % len(DEPTHS)]; tally = Counter(turns=0, blind=0, illegal=0); won = []
    plain = program.startswith('='); seat = None if plain else Seat(program, reach)
    for n in range(hands):
        deck = list(range(52)); random.Random(f'{seed}/{number}/{n}').shuffle(deck)
        kinds = [KINDS[(k - us - 1) % 6] for k in range(6)] if kind == 'mixed' else [turn[n // every]] * 6
        kinds[us] = program[1:] if plain else None
        won.append(one_hand(us, seat, kinds, deck, n % 6, [depth * BB] * 6, f'{seed}/{number}/{n}', tally)[0][us])
    if seat: seat.close()
    return won, tally

def one_set(job, seats):
    """The same cards six times, with us in every seat. bb/100 before the first change and after it (or halfway), over all, and in each part."""
    program, kind, seed, number, reach = job; every = styles(kind)[1]
    won = [sum(x) for x in zip(*(w for w, _ in seats))]; tally = sum((c for _, c in seats), Counter())
    rate = lambda x: sum(x) * 100 / BB / 6 / len(x)
    return dict(kind=kind, player=os.path.basename(program), reach=reach, speed=SPEED, seed=seed, set=number, depth=DEPTHS[number % len(DEPTHS)], first=rate(won[:every]), second=rate(won[every:]),
                all=rate(won), parts=[rate(won[k:k + every]) for k in range(0, len(won), every)], **{k: tally[k] for k in ('turns', 'blind', 'illegal')})

def play(program, kind, sets, seed, log, jobs, reach):
    name, _, only = kind.partition('/')
    if name not in (*KINDS, *TURNS, 'mixed') or only and (name not in TURNS or only not in KINDS): sys.exit(__doc__)
    if not program.startswith('='): program = os.path.abspath(program)
    done = {(d['kind'], d['seed'], d['set'], d['reach'], d['player'], d['speed']) for d in map(json.loads, open(log))} if os.path.exists(log) else set()
    todo = [(program, kind, seed, k, reach) for k in range(sets) if (kind, seed, k, reach, os.path.basename(program), SPEED) not in done]
    with ProcessPoolExecutor(max_workers=jobs) as pool, open(log, 'a') as f:
        # Seat by seat, so that several cores finish one sitting sooner.
        seats = pool.map(one_seat, [(*job, us) for job in todo for us in range(6)])
        for job in todo: f.write(json.dumps(one_set(job, [next(seats) for _ in range(6)])) + '\n'); f.flush()

T95 = [12.71, 4.30, 3.18, 2.78, 2.57, 2.45, 2.36, 2.31, 2.26, 2.23, 2.20, 2.18, 2.16, 2.14, 2.13, 2.12, 2.11, 2.10, 2.09, 2.09, 2.08, 2.07, 2.07, 2.06, 2.06, 2.06, 2.05, 2.05, 2.05]
def interval(x):
    n = len(x); m = sum(x) / n
    if n < 2: return m, math.inf
    return m, (T95[n - 2] if n <= 30 else 1.96 + 2.5 / n) * (sum((a - m) ** 2 for a in x) / (n - 1) / n) ** .5

def load(logs):
    rows = {}
    for p in logs:
        for d in map(json.loads, open(p)): rows[d['kind'], d['player'], d['reach'], d['speed'], d['seed'], d['set']] = d
    return rows

def cost(logs):
    """Every part after the first change, against the same cards and the same style with players who never changed."""
    rows = load(logs)
    for kind, player in sorted({(k[0], k[1]) for k in rows if '/' not in k[0] and k[0] in TURNS}):
        _, every, turn = styles(kind); mine = {k[2:]: d for k, d in rows.items() if k[:2] == (kind, player)}
        for style in dict.fromkeys(turn[1:]):
            at = [n for n in range(1, len(turn)) if turn[n] == style]; mean = lambda d: sum(d['parts'][n] for n in at) / len(at)
            same = {k[2:]: d for k, d in rows.items() if k[:2] == (f'{kind}/{style}', player)}; both = sorted(set(mine) & set(same))
            if not both: continue
            said = lambda x: '{:.0f} ± {:.0f}'.format(*interval(x))
            print(f'{kind} {player}, {len(both)} sittings, {len(at) * every * 6 * len(both)} hands as {style} after a change: {said([mean(mine[k]) for k in both])} bb/100; '
                  f'{style} all along {said([mean(same[k]) for k in both])}; the change cost {said([mean(same[k]) - mean(mine[k]) for k in both])}')

def whole(d): return d.get('all', (d['first'] + d['second']) / 2)    # older logs have halves only

def report(logs):
    rows = load(logs)
    for key in sorted({k[:4] for k in rows}):
        part = [d for k, d in sorted(rows.items()) if k[:4] == key]
        said = lambda x: '{:6.0f} ± {:3.0f}'.format(*interval(x))
        line = f'{key[0]:9} {key[1]}{f" reach {key[2]}" if key[2] else ""} {key[3]}: {len(part) * 6 * styles(key[0])[0]} hands, {said([whole(d) for d in part])} bb/100'
        if key[0].partition('/')[0] in TURNS: line += f'; before the first change {said([d["first"] for d in part])}, after it {said([d["second"] for d in part])}'
        line += '; by depth ' + ', '.join(f'{b}: {said([whole(d) for d in part if d["depth"] == b])}' for b in sorted({d['depth'] for d in part}))
        print(line + f'; {sum(d["turns"] for d in part)} turns, {sum(d["blind"] for d in part)} blind, {sum(d["illegal"] for d in part)} illegal')

def check():
    """Our quick worth and payouts against the rule book's slow ones, and players against themselves."""
    tables(); rng = random.Random(7); text = lambda c: referee.RANKS[c >> 2] + referee.SUITS[c & 3]; bad = 0; seen = {}
    for _ in range(6000):
        c = rng.sample(range(52), rng.choice((5, 6, 7))); slow, quick = referee.best([text(x) for x in c]), worth(c)
        if seen.setdefault(slow, quick) != quick: bad += 1
    order = sorted(seen); bad += sum(seen[a] >= seen[b] for a, b in zip(order, order[1:]))
    print(f'worth: 6000 hands, {len(seen)} different, {bad} wrong')
    wrong = 0
    for _ in range(4000):
        n, total = 6, [rng.choice((0, 10, 20, 45, 45, 130, 131, 300)) for _ in range(6)]
        folded = {i for i in range(6) if rng.random() < .4}; top = max(total)
        if all(i in folded for i in range(6) if total[i] == top): continue
        value = [rng.randrange(4) for _ in range(6)]; b = rng.randrange(6)
        wrong += shares(n, b, pots(n, total, folded), value) != referee.pay(n, b, total, folded, value)
    print(f'payouts: 4000 pots, {wrong} wrong')
    sys.exit(bool(bad or wrong))

def main():
    a = sys.argv[1:]
    if a[:1] == ['check']: check()
    elif a[:1] == ['report'] and len(a) > 1: report(a[1:])
    elif a[:1] == ['cost'] and len(a) > 1: cost(a[1:])
    elif a[:1] == ['play'] and len(a) >= 6: play(a[1], a[2], int(a[3]), int(a[4]), a[5], int(a[6]) if len(a) > 6 else int(os.environ.get('CORES', 3)), int(a[7]) if len(a) > 7 else 0)
    else: sys.exit(__doc__)
if __name__ == '__main__': main()
