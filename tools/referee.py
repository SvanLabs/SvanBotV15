#!/usr/bin/env -S python3 -I
"""Holds our cards, betting rules and payouts against a second opinion that shares no code with them.
  tools/referee.py PROGRAM [HANDS]      PROGRAM is svan.sim.referee.main, built
Written from the rule book, slow and plain on purpose. Says what differs; exit 1 if anything does."""
import itertools, os, random, subprocess, sys, tempfile
from collections import Counter
from concurrent.futures import ProcessPoolExecutor

RANKS, SUITS = '23456789TJQKA', 'cdhs'

def five(cards):
    """What five cards are worth, as something Python can compare."""
    rs = sorted((RANKS.index(c[0]) for c in cards), reverse=True)
    by = sorted(Counter(rs).items(), key=lambda x: (-x[1], -x[0]))
    shape, order = [n for _, n in by], [r for r, _ in by]
    flush = len({c[1] for c in cards}) == 1
    wheel = rs == [12, 3, 2, 1, 0]
    if len(by) == 5 and (rs[0] - rs[4] == 4 or wheel): return (8 if flush else 4, 3 if wheel else rs[0])
    if flush: return (5, *rs)
    kind = {(4, 1): 7, (3, 2): 6, (3, 1, 1): 3, (2, 2, 1): 2, (2, 1, 1, 1): 1}.get(tuple(shape), 0)
    return (kind, *order)

def best(cards): return max(five(c) for c in itertools.combinations(cards, 5))

def patterns(rng):
    """Seven cards of every pattern there is: each way to spread seven over the ranks without a flush,
    and each set of five to seven ranks in one suit with others beside it."""
    def spread(rank, left):
        if rank == 13:
            if left == 0: yield []
            return
        for n in range(min(4, left) + 1):
            for rest in spread(rank + 1, left - n): yield [n] + rest
    for counts in spread(0, 7):
        while True:
            hand = [RANKS[r] + s for r, n in enumerate(counts) for s in rng.sample(SUITS, n)]
            if max(Counter(c[1] for c in hand).values()) < 5: break
            if max(counts) == 1 and rng.random() < .5: continue
        yield hand
    for n in (5, 6, 7):
        for rs in itertools.combinations(RANKS, n):
            for s in SUITS:
                rest = [r + x for r in RANKS for x in SUITS if x != s]
                yield [r + s for r in rs] + rng.sample(rest, 7 - n)

def both(cards): return best(cards), five(cards[:5])

def check_values(program, pool):
    hands = list(patterns(random.Random(1)))
    # Seven cards, and their first five alone: both ways the program is used.
    with tempfile.NamedTemporaryFile('w', suffix='.txt') as f:
        f.writelines(''.join(h) + '\n' + ''.join(h[:5]) + '\n' for h in hands); f.flush()
        ours = list(map(int, subprocess.run([program, 'value', f.name], capture_output=True, text=True, check=True).stdout.split()))
    truth = [v for pair in pool.map(both, hands, chunksize=500) for v in pair]
    if len(ours) != len(truth): return [f'{len(ours)} values for {len(truth)} hands']
    bad, seen = [], {}
    for t, v in zip(truth, ours):
        if seen.setdefault(t, v) != v: bad.append(f'{t} is worth both {seen[t]} and {v}')
    order = sorted(seen)
    bad += [f'{a} is not below {b}' for a, b in zip(order, order[1:]) if seen[a] >= seen[b]]
    bad += [f'{t} is called kind {v >> 26}' for t, v in seen.items() if t[0] != v >> 26]
    print(f'values: {len(truth)} sets of cards, {len(seen)} different worths, {len(bad)} wrong')
    return bad

def pay(n, button, total, folded, worth):
    """Chip level by chip level: who paid for it and who can win it. Levels with the same winners in
    reach are one pot; its odd chips go one by one from the button's left."""
    pots = {}
    for level in range(1, max(total) + 1):
        reach = tuple(i for i in range(n) if total[i] >= level and i not in folded)
        pots[reach] = pots.get(reach, 0) + sum(t >= level for t in total)
    out = [0] * n
    for reach, chips in pots.items():
        if not reach: raise ValueError('chips nobody can win')
        top = max(worth[i] for i in reach)
        win = [(button + k) % n for k in range(1, n + 1) if (button + k) % n in reach and worth[(button + k) % n] == top]
        for k, i in enumerate(win): out[i] += chips // len(win) + (k < chips % len(win))
    return out

class Hand:
    """One hand by the rule book. `turn` is who must act now, or None."""
    def __init__(s, n, button, stacks):
        s.n, s.button, s.stack = n, button, list(stacks)
        s.total, s.bet, s.folded = [0] * n, [0] * n, set()
        small = button if n == 2 else (button + 1) % n
        for i, c in ((small, 10), ((small + 1) % n, 20)): s.put(i, min(c, s.stack[i]))
        s.level, s.step, s.faced = 20, 20, {}
        s.last = (small + 1) % n
    def put(s, i, c): s.stack[i] -= c; s.bet[i] += c; s.total[i] += c
    def rich(s): return [i for i in range(s.n) if i not in s.folded and s.stack[i] > 0]
    def owed(s, i):
        rivals = [j for j in range(s.n) if j != i and j not in s.folded]
        level = s.level if any(s.stack[j] > 0 for j in rivals) else max(s.bet[j] for j in rivals)
        return min(max(level - s.bet[i], 0), s.stack[i])
    def turn(s):
        if s.n - len(s.folded) == 1: return None
        for k in range(1, s.n + 1):
            i = (s.last + k) % s.n
            if i in s.rich() and (s.owed(i) or (i not in s.faced and len(s.rich()) > 1)): return i
        return None
    def may_raise(s, i):
        """Not after a raise that was no full one, until several short ones add up to one."""
        if s.bet[i] + s.stack[i] <= s.level or len(s.rich()) < 2: return False
        return i not in s.faced or s.level - s.faced[i] >= s.step
    def act(s, i, what, to):
        s.last = i
        if what == 'f': s.folded.add(i); return
        if what == 'c': s.put(i, s.owed(i)); s.faced[i] = s.level; return
        more = to - s.level
        s.put(i, to - s.bet[i])
        if more >= s.step: s.step = more; s.faced = {}
        s.level = to; s.faced[i] = to
    def street(s): s.bet = [0] * s.n; s.level, s.step, s.faced, s.last = 0, 20, {}, s.button

def check_hands(program, seed, hands):
    out = subprocess.run([program, 'play', str(seed), str(hands)], capture_output=True, text=True, check=True).stdout
    bad, again, turns, split, side, done, h = [], 0, 0, 0, 0, 0, None
    for line in out.splitlines():
        w = line.split()
        def wrong(what): bad.append(f'seed {seed}, hand {start}: {what} at {line}')
        if w[0] == 'H':
            n, button = int(w[1]), int(w[2]); h = Hand(n, button, map(int, w[3:])); start = line; dead = False
        elif dead: continue
        elif w[0] == 'S':
            if h.turn() is not None: wrong(f'the street ends, but {h.turn()} still has to act'); dead = True
            h.street()
        elif w[0] == 'T':
            turns += 1; i, call, can, low, high, pot = map(int, w[1:7])
            if h.turn() != i: wrong(f'the turn is {h.turn()}\'s'); dead = True; continue
            if h.owed(i) != call: wrong(f'a call costs {h.owed(i)}')
            if h.may_raise(i) != bool(can): wrong(f'raising allowed: {h.may_raise(i)}')
            elif can and i in h.faced: again += 1
            most = h.bet[i] + h.stack[i]
            if can and (low, high) != (min(h.level + h.step, most), most): wrong(f'raises go from {min(h.level + h.step, most)} to {most}')
            if sum(h.total) != pot: wrong(f'the pot is {sum(h.total)}')
            h.act(i, w[7], int(w[8]))
        else:
            done += 1
            if h.turn() is not None: wrong(f'the hand ends, but {h.turn()} still has to act')
            cards = lambda t: [t[k:k + 2] for k in range(0, len(t), 2)]
            worth = [best(cards(w[1]) + cards(x)) for x in w[2:2 + n]]
            paid, left = list(map(int, w[2 + n:2 + 2 * n])), list(map(int, w[2 + 2 * n:]))
            right = pay(n, button, h.total, h.folded, worth)
            live = [i for i in range(n) if i not in h.folded]
            split += sum(p > 0 for p in right) > 1; side += len({h.total[i] for i in live}) > 1
            if paid != right: wrong(f'the payout is {right}')
            if left != h.stack: wrong(f'the stacks are {h.stack}')
    if done != hands: bad.append(f'seed {seed}: {done} hands came to an end, not {hands}')
    return bad, again, turns, split, side

def main():
    program = os.path.abspath(sys.argv[1]); hands = max(1, int(sys.argv[2])) if len(sys.argv) > 2 else 200000
    shards = min(40, hands)
    base, rem = divmod(hands, shards)
    counts = [base + (1 if k < rem else 0) for k in range(shards)]
    with ProcessPoolExecutor(max_workers=max(1, min(8, (os.cpu_count() or 2) // 2))) as pool:
        parts = [pool.submit(check_hands, program, 100 + k, counts[k]) for k in range(shards)]
        bad = check_values(program, pool)
        got = [p.result() for p in parts]
    wrong = [b for g in got for b in g[0]]
    print(f'hands: {hands} with {sum(g[2] for g in got)} turns, {sum(g[3] for g in got)} with several paid, {sum(g[4] for g in got)} with side pots: {len(wrong)} wrong')
    print(f'{sum(g[1] for g in got)} turns where short all-ins add up to a full raise and a player may raise again')
    for b in (bad + wrong)[:12]: print('  ' + b)
    sys.exit(bool(bad + wrong))

if __name__ == '__main__': main()
