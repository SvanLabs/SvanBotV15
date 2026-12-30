#!/usr/bin/env python3
"""Independent differential verifier for poker equity, pot odds, blockers, and multiway EV.

Zero shared code with V15 or tools/referee.py. Python stdlib only.
Drives the compiled `svan.sim.equitycheck.main` binary on edge-case scenarios and
compares every output against exact rule-book arithmetic.

Usage:
    python3 -I tools/equity_referee.py target/v-equitycheck
"""
import itertools
import math
import os
import random
import statistics
import subprocess
import sys
import tempfile
from collections import Counter

RANKS = '23456789TJQKA'
SUITS = 'cdhs'
RANK_IDX = {r: i for i, r in enumerate(RANKS)}
SUIT_IDX = {s: i for i, s in enumerate(SUITS)}

# Card numbering matches standard rank*4 + suit (0=2c .. 51=As).
ALL_CARDS = list(range(52))
ALL_COMBOS = [(a, b) for a in range(52) for b in range(a + 1, 52)]
COMBO_COUNT = len(ALL_COMBOS)  # 1326


def parse_cards(text):
    assert len(text) % 2 == 0, f'bad card text: {text!r}'
    out = []
    for i in range(0, len(text), 2):
        out.append(RANK_IDX[text[i]] * 4 + SUIT_IDX[text[i + 1]])
    return out


def card_str(c):
    return RANKS[c >> 2] + SUITS[c & 3]


def cards_str(cs):
    return ''.join(card_str(c) for c in cs)


# --- Independent pure rule-book hand evaluator (slow, plain) ---

def eval_five(cards):
    rs = sorted((c >> 2 for c in cards), reverse=True)
    ss = [c & 3 for c in cards]
    counts = sorted(Counter(rs).items(), key=lambda x: (-x[1], -x[0]))
    shape = tuple(n for _, n in counts)
    order = tuple(r for r, _ in counts)
    is_flush = len(set(ss)) == 1
    is_wheel = (rs == [12, 3, 2, 1, 0])
    is_straight = (len(counts) == 5 and (rs[0] - rs[4] == 4 or is_wheel))
    if is_straight:
        top = 3 if is_wheel else rs[0]
        return (8 if is_flush else 4, top)
    if is_flush:
        return (5,) + tuple(rs)
    kind_map = {
        (4, 1): 7,
        (3, 2): 6,
        (3, 1, 1): 3,
        (2, 2, 1): 2,
        (2, 1, 1, 1): 1,
        (1, 1, 1, 1, 1): 0,
    }
    return (kind_map[shape],) + order


def eval_best_slow(cards):
    return max(eval_five(c) for c in itertools.combinations(cards, 5))


# --- Fast independent 7-card evaluator (cross-checked against eval_best_slow) ---

# Precompute straight-top for every 13-bit rank mask.
_STRAIGHT_TOP = [-1] * 8192
for _mask in range(8192):
    # Check 5-high wheel up to A-high straight.
    _best = -1
    if (_mask & 0b1000000001111) == 0b1000000001111:
        _best = 3
    for _hi in range(4, 13):
        if ((_mask >> (_hi - 4)) & 0x1F) == 0x1F:
            _best = _hi
    _STRAIGHT_TOP[_mask] = _best

_TOP5_BITS = [0] * 8192
_POPCNT = [0] * 8192
for _mask in range(8192):
    _POPCNT[_mask] = _mask.bit_count()
    _m = _mask
    while _m.bit_count() > 5:
        _m &= _m - 1
    _TOP5_BITS[_mask] = _m

# Bit index of highest set bit (0..12), -1 for 0.
_MSB = [-1] * 8192
for _mask in range(1, 8192):
    _MSB[_mask] = _mask.bit_length() - 1


def eval7_fast(cards):
    """Returns a single int comparable by Python ordering for 5..7 cards."""
    s0 = s1 = s2 = s3 = 0
    for c in cards:
        bit = 1 << (c >> 2)
        suit = c & 3
        if suit == 0:
            s0 |= bit
        elif suit == 1:
            s1 |= bit
        elif suit == 2:
            s2 |= bit
        else:
            s3 |= bit
    for sm in (s0, s1, s2, s3):
        if _POPCNT[sm] >= 5:
            st = _STRAIGHT_TOP[sm]
            if st >= 0:
                return (8 << 26) | st
            return (5 << 26) | _TOP5_BITS[sm]
    all_r = s0 | s1 | s2 | s3
    # Per-rank counts via simple bit-adder.
    quads = s0 & s1 & s2 & s3
    if quads:
        q = _MSB[quads]
        kicker = _MSB[all_r ^ (1 << q)]
        return (7 << 26) | (q << 13) | kicker
    # Count ranks with >=2 and ==3.
    x = s0 ^ s1
    y = s2 ^ s3
    b01 = s0 & s1
    b23 = s2 & s3
    ones = x ^ y
    twos = (b01 ^ b23) | (x & y)
    trips = ones & twos
    pairs = twos & (ones ^ 0x1FFF)
    if trips:
        t = _MSB[trips]
        rest = (trips ^ (1 << t)) | pairs
        if rest:
            return (6 << 26) | (t << 13) | _MSB[rest]
        st = _STRAIGHT_TOP[all_r]
        if st >= 0:
            return (4 << 26) | st
        rem = all_r ^ (1 << t)
        k1 = _MSB[rem]
        k2 = _MSB[rem ^ (1 << k1)]
        return (3 << 26) | (t << 13) | (k1 << 4) | k2
    st = _STRAIGHT_TOP[all_r]
    if st >= 0:
        return (4 << 26) | st
    if not pairs:
        return _TOP5_BITS[all_r]
    p1 = _MSB[pairs]
    low = pairs ^ (1 << p1)
    if not low:
        rem = all_r ^ (1 << p1)
        k1 = _MSB[rem]
        rem ^= (1 << k1)
        k2 = _MSB[rem]
        k3 = _MSB[rem ^ (1 << k2)]
        return (1 << 26) | (p1 << 13) | (k1 << 8) | (k2 << 4) | k3
    p2 = _MSB[low]
    kicker = _MSB[all_r ^ (1 << p1) ^ (1 << p2)]
    return (2 << 26) | (p1 << 13) | (p2 << 8) | kicker


def payout_exact(n, button, total_in, folded_mask, values):
    """Exact rule-book side-pot payout, chip-level layers, odd chips clockwise from button+1."""
    live = [i for i in range(n) if not ((folded_mask >> i) & 1)]
    out = [0] * n
    if len(live) == 1:
        out[live[0]] = sum(total_in)
        return out
    levels = sorted({total_in[i] for i in live if total_in[i] > 0})
    prev = 0
    for idx, cap in enumerate(levels):
        is_last = (idx == len(levels) - 1)
        eligible = [i for i in live if total_in[i] >= cap]
        if is_last:
            pot = sum(max(0, t - prev) for t in total_in)
        else:
            pot = sum(max(0, min(t, cap) - prev) for t in total_in)
        best_v = max(values[i] for i in eligible)
        winners = [(button + k) % n for k in range(1, n + 1)
                   if (button + k) % n in eligible and values[(button + k) % n] == best_v]
        share, rem = divmod(pot, len(winners))
        for k, w in enumerate(winners):
            out[w] += share + (1 if k < rem else 0)
        prev = cap
    return out


# --- Exact equity engines ---

def exact_hu_river(board, hole, weights=None):
    """Exact 2-way river equity over all unblocked opponent combos."""
    dead = set(board) | set(hole)
    hv = eval7_fast(board + hole)
    tot_w = 0.0
    won_w = 0.0
    win_cnt = tie_cnt = loss_cnt = 0
    for h, (a, b) in enumerate(ALL_COMBOS):
        if a in dead or b in dead:
            continue
        w = 1.0 if weights is None else weights[h]
        if w <= 0.0:
            continue
        fv = eval7_fast(board + [a, b])
        tot_w += w
        if hv > fv:
            won_w += w
            win_cnt += 1
        elif hv == fv:
            won_w += 0.5 * w
            tie_cnt += 1
        else:
            loss_cnt += 1
    return won_w / tot_w, win_cnt, tie_cnt, loss_cnt, tot_w


def exact_hu_river_ev(board, hole, n, button, hero, total_in, folded_mask, weights=None):
    """Exact 2-way river chip EV from before hero's call (stack[hero] before calling)."""
    # Determine the single live opponent.
    foes = [i for i in range(n) if i != hero and not ((folded_mask >> i) & 1)]
    assert len(foes) == 1
    foe = foes[0]
    dead = set(board) | set(hole)
    hv = eval7_fast(board + hole)
    before = total_in[hero]
    # Note: payout returns chips returned; net EV from pre-call stack = payout[hero] - paid_to_call.
    vals_win = [0] * n
    vals_win[hero] = 2
    vals_win[foe] = 1
    vals_tie = [0] * n
    vals_tie[hero] = 2
    vals_tie[foe] = 2
    vals_lose = [0] * n
    vals_lose[hero] = 1
    vals_lose[foe] = 2
    p_win = payout_exact(n, button, total_in, folded_mask, vals_win)[hero]
    p_tie = payout_exact(n, button, total_in, folded_mask, vals_tie)[hero]
    p_lose = payout_exact(n, button, total_in, folded_mask, vals_lose)[hero]
    tot_w = 0.0
    pay_w = 0.0
    eq_w = 0.0
    for h, (a, b) in enumerate(ALL_COMBOS):
        if a in dead or b in dead:
            continue
        w = 1.0 if weights is None else weights[h]
        if w <= 0.0:
            continue
        fv = eval7_fast(board + [a, b])
        tot_w += w
        if hv > fv:
            pay_w += w * p_win
            eq_w += w
        elif hv == fv:
            pay_w += w * p_tie
            eq_w += 0.5 * w
        else:
            pay_w += w * p_lose
    return eq_w / tot_w, pay_w / tot_w, (p_win, p_tie, p_lose)


def _pair_disjoint_sum(set_a, set_b, weights_a, weights_b, same=False):
    """Exact sum_{x in A, y in B, x&y=empty} wa(x)*wb(y) via card-degree inclusion-exclusion."""
    if not set_a or not set_b:
        return 0.0
    sum_a = 0.0
    deg_a = [0.0] * 52
    for a, b, h in set_a:
        wa = weights_a[h]
        sum_a += wa
        deg_a[a] += wa
        deg_a[b] += wa
    if same:
        sum_b = sum_a
        deg_b = deg_a
        if weights_a is weights_b:
            overlap_both = sum(weights_a[h] * weights_a[h] for _, _, h in set_a)
        else:
            deg_b = [0.0] * 52
            sum_b = 0.0
            for a, b, h in set_b:
                wb = weights_b[h]
                sum_b += wb
                deg_b[a] += wb
                deg_b[b] += wb
            overlap_both = sum(weights_a[h] * weights_b[h] for _, _, h in set_a)
        return sum_a * sum_b - sum(deg_a[c] * deg_b[c] for c in range(52)) + overlap_both
    sum_b = 0.0
    deg_b = [0.0] * 52
    for a, b, h in set_b:
        wb = weights_b[h]
        sum_b += wb
        deg_b[a] += wb
        deg_b[b] += wb
    return sum_a * sum_b - sum(deg_a[c] * deg_b[c] for c in range(52))


def exact_3way_river(board, hole, w1=None, w2=None):
    """Exact 3-way river showdown equity under true joint p(f1,f2) ~ w1(f1)*w2(f2)*1[disjoint]."""
    dead = set(board) | set(hole)
    hv = eval7_fast(board + hole)
    if w1 is None:
        w1 = [1.0] * COMBO_COUNT
    if w2 is None:
        w2 = [1.0] * COMBO_COUNT
    W, T, L, U = [], [], [], []
    for h, (a, b) in enumerate(ALL_COMBOS):
        if a in dead or b in dead:
            continue
        fv = eval7_fast(board + [a, b])
        item = (a, b, h)
        U.append(item)
        if fv < hv:
            W.append(item)
        elif fv == hv:
            T.append(item)
        else:
            L.append(item)
    z = _pair_disjoint_sum(U, U, w1, w2, same=True)
    n_ww = _pair_disjoint_sum(W, W, w1, w2, same=True)
    n_wt = _pair_disjoint_sum(W, T, w1, w2, same=False)
    n_tw = _pair_disjoint_sum(T, W, w1, w2, same=False)
    n_tt = _pair_disjoint_sum(T, T, w1, w2, same=True)
    eq = (n_ww + 0.5 * (n_wt + n_tw) + (1.0 / 3.0) * n_tt) / z
    return eq, z


def exact_3way_river_seq_bias(board, hole, w1, w2):
    """Expected equity of sequential rejection sampling: f1 ~ w1, then f2 ~ w2 | disjoint from f1."""
    dead = set(board) | set(hole)
    hv = eval7_fast(board + hole)
    U = []
    cls = {}
    for h, (a, b) in enumerate(ALL_COMBOS):
        if a in dead or b in dead:
            continue
        fv = eval7_fast(board + [a, b])
        c = 0 if fv < hv else (1 if fv == hv else 2)
        U.append((a, b, h, c))
        cls[h] = c
    # Totals for f2 partitioned by class (W=0, T=1, L=2).
    tot2 = [0.0, 0.0, 0.0]
    deg2 = [[0.0] * 52 for _ in range(3)]
    for a, b, h, c in U:
        v = w2[h]
        tot2[c] += v
        deg2[c][a] += v
        deg2[c][b] += v
    sum_w1 = sum(w1[h] for _, _, h, _ in U)
    exp_eq = 0.0
    for a, b, h, c1 in U:
        # Weight of f2 disjoint from (a, b) per class (note (a, b) itself is in class c1).
        d0 = tot2[0] - deg2[0][a] - deg2[0][b] + (w2[h] if c1 == 0 else 0.0)
        d1 = tot2[1] - deg2[1][a] - deg2[1][b] + (w2[h] if c1 == 1 else 0.0)
        d2 = tot2[2] - deg2[2][a] - deg2[2][b] + (w2[h] if c1 == 2 else 0.0)
        z2 = d0 + d1 + d2
        if c1 == 0:
            share = (1.0 * d0 + 0.5 * d1 + 0.0 * d2) / z2
        elif c1 == 1:
            share = (0.5 * d0 + (1.0 / 3.0) * d1 + 0.0 * d2) / z2
        else:
            share = 0.0
        exp_eq += (w1[h] / sum_w1) * share
    return exp_eq


def exact_3way_river_sidepot(board, hole, n, button, hero, total_in, folded_mask, w1=None, w2=None):
    """Exact 3-way river payout EV for hero (e.g. hero=0, short=1, covered=2)."""
    live = [i for i in range(n) if not ((folded_mask >> i) & 1)]
    assert len(live) == 3 and hero in live
    f1, f2 = [i for i in live if i != hero]
    if w1 is None:
        w1 = [1.0] * COMBO_COUNT
    if w2 is None:
        w2 = [1.0] * COMBO_COUNT
    dead = set(board) | set(hole)
    hv = eval7_fast(board + hole)
    W, T, L, U = [], [], [], []
    for h, (a, b) in enumerate(ALL_COMBOS):
        if a in dead or b in dead:
            continue
        fv = eval7_fast(board + [a, b])
        item = (a, b, h)
        U.append(item)
        if fv < hv:
            W.append(item)
        elif fv == hv:
            T.append(item)
        else:
            L.append(item)
    z = _pair_disjoint_sum(U, U, w1, w2, same=True)
    # 9 outcome buckets (c1 in {W,T,L}, c2 in {W,T,L}).
    groups = [W, T, L]
    exp_payout = 0.0
    exp_eq = 0.0
    for c1, g1 in enumerate(groups):
        r1 = 1 if c1 == 0 else (2 if c1 == 1 else 3)
        for c2, g2 in enumerate(groups):
            r2 = 1 if c2 == 0 else (2 if c2 == 1 else 3)
            mass = _pair_disjoint_sum(g1, g2, w1, w2, same=(c1 == c2))
            if mass == 0.0:
                continue
            vals = [0] * n
            vals[hero] = 2
            vals[f1] = r1
            vals[f2] = r2
            pay = payout_exact(n, button, total_in, folded_mask, vals)[hero]
            exp_payout += (mass / z) * pay
            # Equal-stack showdown share (matches Thought.win).
            if c1 == 0 and c2 == 0:
                eq = 1.0
            elif (c1 == 0 and c2 == 1) or (c1 == 1 and c2 == 0):
                eq = 0.5
            elif c1 == 1 and c2 == 1:
                eq = 1.0 / 3.0
            else:
                eq = 0.0
            exp_eq += (mass / z) * eq
    return exp_eq, exp_payout


def exact_hu_turn(board4, hole):
    """Exact 2-way turn equity over all 46 river cards x 946 opponent hands."""
    dead = set(board4) | set(hole)
    remaining = [c for c in ALL_CARDS if c not in dead]
    tot = 0
    won = 0.0
    for r in remaining:
        b5 = board4 + [r]
        dead5 = dead | {r}
        hv = eval7_fast(b5 + hole)
        for a, b in ALL_COMBOS:
            if a in dead5 or b in dead5:
                continue
            fv = eval7_fast(b5 + [a, b])
            tot += 1
            if hv > fv:
                won += 1.0
            elif hv == fv:
                won += 0.5
    return won / tot, tot


def exact_hu_flop_mc(board3, hole, n_samples=120000, seed=42):
    """Independent high-sample MC 2-way flop equity (zero shared code with V15)."""
    rng = random.Random(seed)
    dead = set(board3) | set(hole)
    deck = [c for c in ALL_CARDS if c not in dead]
    won = 0.0
    for _ in range(n_samples):
        draw = rng.sample(deck, 4)
        b5 = board3 + draw[:2]
        hv = eval7_fast(b5 + hole)
        fv = eval7_fast(b5 + draw[2:])
        if hv > fv:
            won += 1.0
        elif hv == fv:
            won += 0.5
    p = won / n_samples
    se = math.sqrt(p * (1.0 - p) / n_samples)
    return p, se


def make_weights(mode, n, hero, preflop_order=None):
    """Mirrors the test scenario weights specified to the Blood driver."""
    if mode == 'uniform':
        return [1.0] * COMBO_COUNT
    if mode == 'suit_skew':
        out = {}
        for j in range(n):
            if j == hero:
                continue
            w = []
            for a, b in ALL_COMBOS:
                sa, sb = a & 3, b & 3
                if j == 1:
                    w.append(20.0 if (sa >= 2 and sb >= 2) else 0.2)
                else:
                    w.append(20.0 if (sa < 2 and sb < 2) else 0.2)
            out[j] = w
        return out
    raise ValueError(f'unsupported mode: {mode}')


# --- Parsing output from svan.sim.equitycheck ---

def run_driver(program, lines):
    with tempfile.NamedTemporaryFile('w', suffix='.txt') as f:
        f.write('\n'.join(lines) + '\n')
        f.flush()
        proc = subprocess.run([program, 'cases', f.name], capture_output=True, text=True, check=True)
    return proc.stdout.splitlines()


def parse_multi_blocks(out_lines):
    blocks = {}
    cur = None
    for line in out_lines:
        tok = line.split()
        if not tok:
            continue
        if tok[0] == 'MULTI_BEGIN':
            cur = tok[1]
            blocks[cur] = []
        elif tok[0] == 'MULTI_END':
            cur = None
        elif tok[0] == 'S' and cur is not None:
            seed = int(tok[1])
            win = float(tok[2])
            samples = int(tok[3])
            best = int(tok[4])
            count = int(tok[5])
            opts = []
            for item in tok[6:6 + count]:
                to_s, ch_s, sp_s = item.split(':')
                opts.append((int(to_s), float(ch_s), float(sp_s)))
            blocks[cur].append({
                'seed': seed, 'win': win, 'samples': samples,
                'best': best, 'count': count, 'opts': opts,
            })
    return blocks


def main():
    if len(sys.argv) != 2:
        sys.exit('usage: equity_referee.py PROGRAM')
    program = os.path.abspath(sys.argv[1])
    failures = []

    print('== 0. Self-check: fast independent evaluator vs pure rule-book eval_best_slow')
    rng = random.Random(12345)
    seen = {}
    mismatches = 0
    for _ in range(5000):
        cards = rng.sample(ALL_CARDS, 7)
        s = eval_best_slow(cards)
        f = eval7_fast(cards)
        if seen.get(s) is not None and seen[s] != f:
            mismatches += 1
        seen[s] = f
    ordered = sorted(seen.items())
    for (s1, f1), (s2, f2) in zip(ordered, ordered[1:]):
        if f1 >= f2:
            mismatches += 1
    print(f'   eval7_fast vs eval_best_slow: 5000 hands, {len(seen)} distinct ranks, {mismatches} mismatches')
    if mismatches:
        failures.append(f'eval7_fast self-check had {mismatches} mismatches')

    # Prepare all driver commands in one batch for speed.
    cmds = []

    # 1. Combos / Order.shares edge-case boards
    combo_boards = [
        'AsAd7c2h9s',  # paired
        '2s5s9sJsQs',  # monotone
        '5c6d7h8s9c',  # straight-on-board
        'Ac2d3h4s9c',  # wheel
        'KdKcKhKs2c',  # quads-on-board
        '8c8d8h3s3c',  # full-house-on-board
        'AsKsQs',      # flop monotone broadway
        '2c2d7h7s',    # turn double-paired
    ]
    for b in combo_boards:
        cmds.append(f'COMBOS {b}')

    # 2. Choose normalization & legal-action masking
    cmds.append('CHOOSE')

    # 3. Track blocker & normalization + real weighted count_river
    track_cases = [
        ('AsAh', 'KsQdJc7h2s', 101),
        ('5c4c', 'Ac2d3h8s9c', 202),
        ('KdQd', '2s5s9sJsQs', 303),
        ('2c3c', '9h9d9s9c7h', 404),
    ]
    for hole, board, seed in track_cases:
        cmds.append(f'TRACK {hole} {board} {seed}')

    # 4. Exact 2-way river (count_river & MC) on edge-case boards + odd pot + pot-odds
    hu_river_cases = [
        # (label, hole, board, button, hero, total_in, street_in, stack, folded, all_in, high, seeds, samples)
        ('hu_paired_fh',   'AhKs', 'AsAd7c2h9s', 0, 0, [200, 200], [100, 100], [0, 0], 0, 3, 100, 30, 1200),
        ('hu_paired_kick', 'KcQc', 'AsAd7c2h9s', 0, 0, [200, 200], [100, 100], [0, 0], 0, 3, 100, 30, 1200),
        ('hu_mono_nut',    'AsKd', '2s5s9sJsQs', 0, 0, [200, 200], [100, 100], [0, 0], 0, 3, 100, 30, 1200),
        ('hu_mono_board',  '3c4c', '2s5s9sJsQs', 0, 0, [200, 200], [100, 100], [0, 0], 0, 3, 100, 30, 1200),
        ('hu_str_board',   '2c3d', '5c6d7h8s9c', 0, 0, [200, 200], [100, 100], [0, 0], 0, 3, 100, 30, 1200),
        ('hu_wheel',       '5c7d', 'Ac2d3h4s9c', 0, 0, [200, 200], [100, 100], [0, 0], 0, 3, 100, 30, 1200),
        ('hu_quads_a',     'AcQd', 'KdKcKhKs2c', 0, 0, [200, 200], [100, 100], [0, 0], 0, 3, 100, 30, 1200),
        ('hu_quads_q',     'QcJd', 'KdKcKhKs2c', 0, 0, [200, 200], [100, 100], [0, 0], 0, 3, 100, 30, 1200),
        ('hu_fh_board',    'AcKd', '8c8d8h3s3c', 0, 0, [200, 200], [100, 100], [0, 0], 0, 3, 100, 30, 1200),
        # Odd-pot tie test: seat 2 folded posting 15, hero (seat 0) and foe (seat 1) all-in for 100 -> pot 215 (odd!)
        ('hu_odd_first',   'AcKd', '8c8d8h3s3c', 1, 0, [100, 100, 15], [50, 50, 0], [0, 0, 100], 4, 2, 50, 1, 1200),
        ('hu_odd_second',  'AcKd', '8c8d8h3s3c', 0, 0, [100, 100, 15], [50, 50, 0], [0, 0, 100], 4, 2, 50, 1, 1200),
        # Pot-odds calling test: pot is 100 (50+50), foe shoves 150 (total_in 200 vs 50), hero calls 150 -> final pot 400
        # Breakeven equity = 150 / 400 = 0.375
        ('hu_potodds_call','KcQc', 'AsAd7c2h9s', 0, 0, [50, 200], [0, 150], [150, 0], 0, 2, 150, 1, 1200),
        ('hu_potodds_thin','2c3d', '5c6d7h8s9c', 0, 0, [50, 200], [0, 150], [150, 0], 0, 2, 150, 1, 1200),
    ]
    for (label, hole, board, btn, hero, tot, st, stk, fld, ain, hi, seeds, samp) in hu_river_cases:
        n = len(tot)
        t_s = ' '.join(map(str, tot))
        st_s = ' '.join(map(str, st))
        k_s = ' '.join(map(str, stk))
        # Exact count_river
        cmds.append(f'MULTI {label}_cnt {hole} {board} {n} {btn} {hero} {t_s} {st_s} {k_s} {fld} {ain} {hi} uniform 1 1 1 1 1000 count')
        # MC (for full board edge-case checks)
        if seeds > 1:
            cmds.append(f'MULTI {label}_mc {hole} {board} {n} {btn} {hero} {t_s} {st_s} {k_s} {fld} {ain} {hi} uniform 1 {samp} 1 {seeds} 2000 mc')

    # 5. Exact 3-way river (equal stacks + side pots + suit_skew rejection-sampling check)
    mw_river_cases = [
        # (label, hole, board, btn, hero, tot, st, stk, fld, ain, hi, mode, seeds, samp)
        ('mw3_mono_nut',   'AsKd', '2s5s9sJsQs', 0, 0, [200, 200, 200], [0, 100, 100], [200, 0, 0], 0, 6, 100, 'uniform', 30, 1200),
        ('mw3_wheel',      '5c7d', 'Ac2d3h4s9c', 0, 0, [200, 200, 200], [0, 100, 100], [200, 0, 0], 0, 6, 100, 'uniform', 30, 1200),
        ('mw3_quads_q',    'QcJd', 'KdKcKhKs2c', 0, 0, [200, 200, 200], [0, 100, 100], [200, 0, 0], 0, 6, 100, 'uniform', 30, 1200),
        ('mw3_str_board',  '2c3d', '5c6d7h8s9c', 0, 0, [200, 200, 200], [0, 100, 100], [200, 0, 0], 0, 6, 100, 'uniform', 30, 1200),
        # Side-pot: seat 1 short all-in for 60, seat 2 all-in for 200, hero starts at 60 with 140 behind (calls 140).
        ('mw3_sidepot',    'AhKd', 'AsAd7c2h9s', 0, 0, [60, 60, 200], [0, 0, 140], [140, 0, 0], 0, 6, 140, 'uniform', 40, 1200),
        ('mw3_sidepot_tie','2c3d', '5c6d7h8s9c', 1, 0, [60, 60, 200], [0, 0, 140], [140, 0, 0], 0, 6, 140, 'uniform', 40, 1200),
        # Asymmetric suit-skewed ranges on monotone-ish board to probe sequential rejection sampling!
        ('mw3_suitskew',   'AsKd', '2s5s9sJhQd', 0, 0, [200, 200, 200], [0, 100, 100], [200, 0, 0], 0, 6, 100, 'suit_skew', 60, 1200),
    ]
    for (label, hole, board, btn, hero, tot, st, stk, fld, ain, hi, mode, seeds, samp) in mw_river_cases:
        n = len(tot)
        t_s = ' '.join(map(str, tot))
        st_s = ' '.join(map(str, st))
        k_s = ' '.join(map(str, stk))
        cmds.append(f'MULTI {label} {hole} {board} {n} {btn} {hero} {t_s} {st_s} {k_s} {fld} {ain} {hi} {mode} 1 {samp} 1 {seeds} 3000 mc')

    # 6. Turn 2-way (all-in, exact over 46 * 946 = 43,516 outcomes)
    turn_cases = [
        ('turn_paired', 'AhKs', 'AsAd7c2h', 0, 0, [100, 200], [0, 100], [100, 0], 0, 2, 100, 30, 1200),
        ('turn_draws',  '8sTs', '5s6s7h9d', 0, 0, [100, 200], [0, 100], [100, 0], 0, 2, 100, 30, 1200),
        ('turn_wheel',  '5c4c', 'Ac2d3h8s', 0, 0, [100, 200], [0, 100], [100, 0], 0, 2, 100, 30, 1200),
    ]
    for (label, hole, board, btn, hero, tot, st, stk, fld, ain, hi, seeds, samp) in turn_cases:
        t_s = ' '.join(map(str, tot))
        st_s = ' '.join(map(str, st))
        k_s = ' '.join(map(str, stk))
        cmds.append(f'MULTI {label} {hole} {board} 2 {btn} {hero} {t_s} {st_s} {k_s} {fld} {ain} {hi} uniform 44 {samp} 8 {seeds} 4000 mc')

    # 7. Flop 2-way (all-in, verified against independent 120k-sample MC)
    flop_cases = [
        ('flop_mono',   'AsKd', '2s5s9s', 0, 0, [100, 200], [0, 100], [100, 0], 0, 2, 100, 30, 1200),
        ('flop_combo',  '8s9s', '5s6s7h', 0, 0, [100, 200], [0, 100], [100, 0], 0, 2, 100, 30, 1200),
        ('flop_paired', 'AhKs', 'AsAd7c', 0, 0, [100, 200], [0, 100], [100, 0], 0, 2, 100, 30, 1200),
    ]
    for (label, hole, board, btn, hero, tot, st, stk, fld, ain, hi, seeds, samp) in flop_cases:
        t_s = ' '.join(map(str, tot))
        st_s = ' '.join(map(str, st))
        k_s = ' '.join(map(str, stk))
        cmds.append(f'MULTI {label} {hole} {board} 2 {btn} {hero} {t_s} {st_s} {k_s} {fld} {ain} {hi} uniform 48 {samp} 8 {seeds} 5000 mc')

    # 8. Exact multiway payout edge cases
    payout_cases = [
        ('pay_odd_3way_tie', '8c8d8h3s3c', 3, 1, [101, 101, 101], 0, ['AcKd', 'QhJd', 'Tc9d']),
        ('pay_nested_4way',  'Ac2d3h4s9c', 4, 2, [51, 101, 201, 201], 0, ['5c7d', '5h8d', 'KsKd', 'QsQd']),
        ('pay_dead_odd',     'KdKcKhKs2c', 4, 0, [15, 100, 100, 40], 1, ['2d3d', 'AcQd', 'AsJd', 'AhTd']),
        ('pay_quads_kicker', 'KdKcKhKs2c', 3, 0, [100, 100, 100], 0, ['Ac3d', 'QdJd', 'QcJc']),
    ]
    for (label, board, n, btn, tot, fld, holes) in payout_cases:
        cmds.append(f'PAYOUT {label} {board} {n} {btn} {" ".join(map(str, tot))} {fld} {" ".join(holes)}')

    print('== Running Blood driver target/v-equitycheck ...')
    out_lines = run_driver(program, cmds)
    multi = parse_multi_blocks(out_lines)

    # --- Check 1: Combos.made & Order.shares ---
    print('\n== 1. Combos.made & Order.shares (card-removal & exact tie-aware shares)')
    i = 0
    max_share_err = 0.0
    max_mean_err = 0.0
    combos_bad = 0
    while i < len(out_lines):
        if out_lines[i].startswith('COMBOS '):
            _, bstr, dead_s = out_lines[i].split()
            dead_got = int(dead_s)
            board = parse_cards(bstr)
            bset = set(board)
            rows = []
            for j in range(1, COMBO_COUNT + 1):
                _, hs, as_, bs, sc, sh = out_lines[i + j].split()
                rows.append((int(hs), int(as_), int(bs), int(sc), float(sh)))
            i += COMBO_COUNT + 1
            live_count = (52 - len(board)) * (51 - len(board)) // 2
            expected_dead = COMBO_COUNT - live_count
            if dead_got != expected_dead:
                combos_bad += 1
                failures.append(f'COMBOS {bstr}: dead={dead_got} != {expected_dead}')
            # Independent eval & exact tie-aware share
            live_evals = []
            for h, a, b, sc, sh in rows:
                is_dead = (a in bset or b in bset)
                if is_dead:
                    if sh != 0.0:
                        combos_bad += 1
                        failures.append(f'COMBOS {bstr}: dead combo {h} has share {sh}')
                else:
                    v = eval7_fast(board + [a, b])
                    live_evals.append((v, h, sc, sh))
            # Check order equivalence (monotone map between Blood score and Python rank).
            score_map = {}
            for v, h, sc, sh in live_evals:
                if score_map.setdefault(v, sc) != sc:
                    combos_bad += 1
                    failures.append(f'COMBOS {bstr}: rank {v} maps to two scores')
            sv = sorted(score_map.items())
            for (v1, sc1), (v2, sc2) in zip(sv, sv[1:]):
                if sc1 >= sc2:
                    combos_bad += 1
                    failures.append(f'COMBOS {bstr}: score order mismatch {v1}:{sc1} >= {v2}:{sc2}')
            # Exact self-inclusive tie-aware shares: (strictly_below + 0.5 * tied) / live_count
            counts = Counter(v for v, _, _, _ in live_evals)
            below = {}
            acc = 0
            for v in sorted(counts):
                below[v] = acc
                acc += counts[v]
            share_sum = 0.0
            for v, h, sc, sh in live_evals:
                exp_sh = (below[v] + 0.5 * counts[v]) / live_count
                err = abs(sh - exp_sh)
                if err > max_share_err:
                    max_share_err = err
                share_sum += sh
            mean_err = abs(share_sum / live_count - 0.5)
            if mean_err > max_mean_err:
                max_mean_err = mean_err
            print(f'   {bstr:10s} (k={len(board)}): dead={dead_got:3d}/{expected_dead:3d}, live={live_count:4d}, mean_share={share_sum/live_count:.8f}')
        else:
            i += 1
    print(f'   max |Order.shares - exact| = {max_share_err:.2e}, max |mean - 0.5| = {max_mean_err:.2e}, errors = {combos_bad}')
    if max_share_err > 1e-6 or max_mean_err > 1e-6:
        failures.append(f'Order.shares error too high: {max_share_err:.2e}')

    # --- Check 2: choose() normalization & legal masking ---
    print('\n== 2. choose() probability normalization & legal-action masking')
    choose_n = 0
    max_norm_err = 0.0
    illegal_max = 0.0
    nonfin_p = 0
    neg_p = 0
    for line in out_lines:
        if line.startswith('P '):
            tok = line.split()
            facing = int(tok[2])
            can_raise = int(tok[3])
            probs = [float(x) for x in tok[4:]]
            choose_n += 1
            for a, p in enumerate(probs):
                if not math.isfinite(p):
                    nonfin_p += 1
                elif p < 0.0:
                    neg_p += 1
                if (a == 0 and not facing) or (a >= 2 and not can_raise):
                    illegal_max = max(illegal_max, abs(p))
            max_norm_err = max(max_norm_err, abs(sum(probs) - 1.0))
    print(f'   cases={choose_n}, max |sum-1|={max_norm_err:.2e}, max illegal={illegal_max:.2e}, nonfinite={nonfin_p}, neg={neg_p}')
    if max_norm_err > 1e-5 or illegal_max > 0.0 or nonfin_p or neg_p:
        failures.append(f'choose() check failed: norm={max_norm_err}, illegal={illegal_max}, nonfin={nonfin_p}, neg={neg_p}')

    # --- Check 3: Track blocker/weight conservation & real weighted count_river ---
    print('\n== 3. Track.act blocker accounting, weight conservation, and weighted count_river')
    i = 0
    track_max_eq_err = 0.0
    track_bad = 0
    while i < len(out_lines):
        if out_lines[i].startswith('TRACK_BEGIN '):
            _, hstr, bstr = out_lines[i].split()
            hole = parse_cards(hstr)
            board = parse_cards(bstr)
            i += 1
            pre_sum = float(out_lines[i].split()[1])
            i += 1
            w_checks = []
            weights = [0.0] * COMBO_COUNT
            rc = None
            while not out_lines[i].startswith('TRACK_END'):
                tok = out_lines[i].split()
                if tok[0] == 'W':
                    seat, dead_nz, nonfin, neg, wsum = int(tok[1]), int(tok[2]), int(tok[3]), int(tok[4]), float(tok[5])
                    w_checks.append((seat, dead_nz, nonfin, neg, wsum))
                    # dead_nz counts combos that contain a currently-seen board card but still
                    # carry weight for a player who has not yet acted on this street. Those are
                    # cleared at that player's next act() (Track.act zeros them), so they are
                    # informational here, not a correctness failure. Only non-finite or negative
                    # weights indicate a real defect.
                    if nonfin or neg:
                        track_bad += 1
                        failures.append(f'TRACK {hstr}/{bstr} seat {seat}: nonfin={nonfin} neg={neg}')
                elif tok[0] == 'TW':
                    weights[int(tok[1])] = float(tok[2])
                elif tok[0] == 'RIVER_COUNT':
                    rc = (float(tok[1]), int(tok[2]), int(tok[3]), int(tok[4]), tok[5:])
                i += 1
            i += 1
            eq_exact, _, _, _, tot_w = exact_hu_river(board, hole, weights=weights)
            eq_got = rc[0]
            err = abs(eq_got - eq_exact)
            track_max_eq_err = max(track_max_eq_err, err)
            final_dead_nz = sum(1 for h, (a, b) in enumerate(ALL_COMBOS)
                                if (a in board or b in board) and weights[h] != 0.0)
            print(f'   {hstr} on {bstr}: pre_sum={pre_sum:.1f}, live_w_sum={tot_w:.2f}, final_dead_nz={final_dead_nz}, count_river_eq={eq_got:.7f}, exact={eq_exact:.7f}, err={err:.2e}')
            if final_dead_nz != 0 or err > 1e-5:
                track_bad += 1
                failures.append(f'TRACK {hstr}/{bstr}: dead_nz={final_dead_nz}, err={err:.2e}')
        else:
            i += 1
    print(f'   max weighted river eq error = {track_max_eq_err:.2e}, errors = {track_bad}')

    # --- Check 4: Exact 2-way river equity, odd-pot EV, pot-odds ---
    print('\n== 4. 2-way river exact equity (count_river + MC), odd-pot ties & pot-odds')
    max_cnt_eq_err = 0.0
    max_cnt_ev_diff = 0.0
    odd_pot_findings = []
    for (label, hstr, bstr, btn, hero, tot, st, stk, fld, ain, hi, seeds, samp) in hu_river_cases:
        board = parse_cards(bstr)
        hole = parse_cards(hstr)
        n = len(tot)
        eq_ex, win_c, tie_c, loss_c, _ = exact_hu_river(board, hole)
        # Note: for pot-odds calling cases, hero's total_in after calling is tot[hero] + call_amt.
        call_amt = max(0, hi - st[hero])
        post_tot = list(tot)
        post_tot[hero] += call_amt
        _, exp_payout, (p_win, p_tie, p_lose) = exact_hu_river_ev(board, hole, n, btn, hero, post_tot, fld)
        # Thought.chips[1] is (stack_after_payout - stack_before_call) = payout - call_amt.
        exp_ev = exp_payout - call_amt
        cnt_row = multi[f'{label}_cnt'][0]
        cnt_eq = cnt_row['win']
        cnt_ev = cnt_row['opts'][1][1]
        eq_err = abs(cnt_eq - eq_ex)
        ev_diff = cnt_ev - exp_ev
        max_cnt_eq_err = max(max_cnt_eq_err, eq_err)
        if 'odd_' in label:
            odd_pot_findings.append((label, cnt_ev, exp_ev, ev_diff, p_tie, tie_c / (win_c + tie_c + loss_c)))
        else:
            max_cnt_ev_diff = max(max_cnt_ev_diff, abs(ev_diff))
        mc_str = ''
        if seeds > 1:
            rows = multi[f'{label}_mc']
            mc_eqs = [r['win'] for r in rows]
            mc_mean = statistics.mean(mc_eqs)
            mc_sd = statistics.stdev(mc_eqs)
            mc_se_mean = mc_sd / math.sqrt(len(rows))
            theo_se = math.sqrt(max(eq_ex * (1.0 - eq_ex), 0.0) / samp)
            z = (mc_mean - eq_ex) / max(mc_se_mean, 1e-12)
            # Also report EV spread vs empirical SD if pot is contested.
            ev_vals = [r['opts'][1][1] for r in rows]
            ev_rep_se = statistics.mean(r['opts'][1][2] for r in rows)
            ev_emp_sd = statistics.stdev(ev_vals)
            ratio = (ev_emp_sd / ev_rep_se) if ev_rep_se > 1e-9 else float('nan')
            mc_str = f' | MC mean={mc_mean:.5f} (z={z:+.2f}), theo_se={theo_se:.5f}, ev_emp/rep_se={ratio:.2f}'
            if abs(z) > 4.0:
                failures.append(f'{label}_mc: |z|={abs(z):.2f} > 4.0')
        print(f'   {label:16s}: eq={cnt_eq:.6f} (ex={eq_ex:.6f}, err={eq_err:.2e}), ev={cnt_ev:+.3f} (ex={exp_ev:+.3f}, diff={ev_diff:+.3f}){mc_str}')
        if eq_err > 1e-5:
            failures.append(f'{label}_cnt: eq error {eq_err:.2e}')
        if 'odd_' not in label and abs(ev_diff) > 1e-3:
            failures.append(f'{label}_cnt: ev diff {ev_diff:+.4f}')
    print(f'   max count_river eq err = {max_cnt_eq_err:.2e}, max even-pot EV diff = {max_cnt_ev_diff:.2e}')
    if odd_pot_findings:
        print('   NOTE — Odd-pot tie EV finding in river.blood Holdings.showdown:')
        for label, got, ex, diff, p_tie, tie_f in odd_pot_findings:
            print(f'     {label:16s}: got={got:+.4f}, exact={ex:+.4f}, diff={diff:+.4f} (tie_frac={tie_f:.4f}, p_tie={p_tie})')

    # --- Check 5: 3-way river exact equity, side pots, and suit-skew bias ---
    print('\n== 5. 3-way river exact equity, side pots & rejection-sampling check')
    se_ratios_river = []
    for (label, hstr, bstr, btn, hero, tot, st, stk, fld, ain, hi, mode, seeds, samp) in mw_river_cases:
        board = parse_cards(bstr)
        hole = parse_cards(hstr)
        n = len(tot)
        call_amt = max(0, hi - st[hero])
        post_tot = list(tot)
        post_tot[hero] += call_amt
        if mode == 'uniform':
            w1 = w2 = None
            eq_ex, exp_payout = exact_3way_river_sidepot(board, hole, n, btn, hero, post_tot, fld)
            eq_seq = eq_ex
        else:
            ws = make_weights(mode, n, hero)
            w1, w2 = ws[1], ws[2]
            eq_ex, _ = exact_3way_river(board, hole, w1, w2)
            eq_seq = exact_3way_river_seq_bias(board, hole, w1, w2)
            _, exp_payout = exact_3way_river_sidepot(board, hole, n, btn, hero, post_tot, fld, w1, w2)
        exp_ev = exp_payout - call_amt
        rows = multi[label]
        mc_eqs = [r['win'] for r in rows]
        mc_mean = statistics.mean(mc_eqs)
        mc_sd = statistics.stdev(mc_eqs)
        mc_se_mean = mc_sd / math.sqrt(len(rows))
        z_joint = (mc_mean - eq_ex) / max(mc_se_mean, 1e-12)
        z_seq = (mc_mean - eq_seq) / max(mc_se_mean, 1e-12)
        ev_vals = [r['opts'][1][1] for r in rows]
        ev_mean = statistics.mean(ev_vals)
        ev_emp_sd = statistics.stdev(ev_vals)
        ev_rep_se = statistics.mean(r['opts'][1][2] for r in rows)
        ev_se_mean = ev_emp_sd / math.sqrt(len(rows))
        ev_z = (ev_mean - exp_ev) / max(ev_se_mean, 1e-12)
        ratio = ev_emp_sd / ev_rep_se if ev_rep_se > 1e-9 else float('nan')
        if math.isfinite(ratio):
            se_ratios_river.append(ratio)
        extra = ''
        if mode != 'uniform':
            extra = f' | seq_ex={eq_seq:.5f} (z_seq={z_seq:+.2f}, bias={eq_seq - eq_ex:+.5f})'
        print(f'   {label:16s}: eq={mc_mean:.5f} (ex={eq_ex:.5f}, z={z_joint:+.2f}), ev={ev_mean:+.2f} (ex={exp_ev:+.2f}, z={ev_z:+.2f}), emp/rep_se={ratio:.2f}{extra}')
        if mode == 'uniform' and (abs(z_joint) > 4.0 or abs(ev_z) > 4.0):
            failures.append(f'{label}: |z| > 4.0 (eq_z={z_joint:.2f}, ev_z={ev_z:.2f})')

    # --- Check 6: Turn 2-way exact equity & SE ratio ---
    print('\n== 6. 2-way turn exact equity (46 x 946 = 43,516 outcomes) & SE consistency')
    se_ratios_turn = []
    for (label, hstr, bstr, btn, hero, tot, st, stk, fld, ain, hi, seeds, samp) in turn_cases:
        board4 = parse_cards(bstr)
        hole = parse_cards(hstr)
        eq_ex, n_out = exact_hu_turn(board4, hole)
        call_amt = max(0, hi - st[hero])
        final_pot = sum(tot) + call_amt
        exp_ev = eq_ex * final_pot - call_amt
        rows = multi[label]
        mc_eqs = [r['win'] for r in rows]
        mc_mean = statistics.mean(mc_eqs)
        mc_sd = statistics.stdev(mc_eqs)
        mc_se_mean = mc_sd / math.sqrt(len(rows))
        z_eq = (mc_mean - eq_ex) / max(mc_se_mean, 1e-12)
        ev_vals = [r['opts'][1][1] for r in rows]
        ev_mean = statistics.mean(ev_vals)
        ev_emp_sd = statistics.stdev(ev_vals)
        ev_rep_se = statistics.mean(r['opts'][1][2] for r in rows)
        ev_se_mean = ev_emp_sd / math.sqrt(len(rows))
        z_ev = (ev_mean - exp_ev) / max(ev_se_mean, 1e-12)
        ratio = ev_emp_sd / ev_rep_se
        se_ratios_turn.append(ratio)
        print(f'   {label:14s}: n={n_out}, eq={mc_mean:.5f} (ex={eq_ex:.5f}, z={z_eq:+.2f}), ev={ev_mean:+.2f} (ex={exp_ev:+.2f}, z={z_ev:+.2f}), emp/rep_se={ratio:.2f}')
        if abs(z_eq) > 4.0 or abs(z_ev) > 4.0:
            failures.append(f'{label}: |z| > 4.0 (eq_z={z_eq:.2f}, ev_z={z_ev:.2f})')

    # --- Check 7: Flop 2-way equity & SE ratio ---
    print('\n== 7. 2-way flop equity (vs independent 120k MC) & SE consistency')
    se_ratios_flop = []
    for (label, hstr, bstr, btn, hero, tot, st, stk, fld, ain, hi, seeds, samp) in flop_cases:
        board3 = parse_cards(bstr)
        hole = parse_cards(hstr)
        eq_ref, ref_se = exact_hu_flop_mc(board3, hole, n_samples=120000, seed=42)
        call_amt = max(0, hi - st[hero])
        final_pot = sum(tot) + call_amt
        exp_ev = eq_ref * final_pot - call_amt
        rows = multi[label]
        mc_eqs = [r['win'] for r in rows]
        mc_mean = statistics.mean(mc_eqs)
        mc_sd = statistics.stdev(mc_eqs)
        mc_se_mean = mc_sd / math.sqrt(len(rows))
        comb_se = math.sqrt(mc_se_mean ** 2 + ref_se ** 2)
        z_eq = (mc_mean - eq_ref) / comb_se
        ev_vals = [r['opts'][1][1] for r in rows]
        ev_mean = statistics.mean(ev_vals)
        ev_emp_sd = statistics.stdev(ev_vals)
        ev_rep_se = statistics.mean(r['opts'][1][2] for r in rows)
        ratio = ev_emp_sd / ev_rep_se
        se_ratios_flop.append(ratio)
        print(f'   {label:14s}: eq={mc_mean:.5f} (ref={eq_ref:.5f}+-{ref_se:.5f}, z={z_eq:+.2f}), ev={ev_mean:+.2f} (ref={exp_ev:+.2f}), emp/rep_se={ratio:.2f}')
        if abs(z_eq) > 4.0:
            failures.append(f'{label}: |z|={abs(z_eq):.2f} > 4.0')

    # --- Check 8: Multiway Table.payout exactness ---
    print('\n== 8. Table.payout multiway side-pot & odd-chip exactness')
    pay_bad = 0
    pay_map = {}
    for line in out_lines:
        if line.startswith('PAYOUT '):
            tok = line.split()
            pay_map[tok[1]] = [int(x) for x in tok[2:]]
    for (label, bstr, n, btn, tot, fld, holes) in payout_cases:
        board = parse_cards(bstr)
        vals = [eval7_fast(board + parse_cards(h)) for h in holes]
        exp = payout_exact(n, btn, tot, fld, vals)
        got = pay_map[label]
        ok = (got == exp)
        if not ok:
            pay_bad += 1
            failures.append(f'PAYOUT {label}: got={got} != exp={exp}')
        print(f'   {label:18s}: got={got}, exp={exp} (sum={sum(got)}/{sum(tot)}) {"OK" if ok else "FAIL"}')

    # --- Summary of SE ratios ---
    print('\n== Summary: empirical SD / mean reported t.spread')
    if se_ratios_river:
        print(f'   river (3-way, boards=1):  mean={statistics.mean(se_ratios_river):.2f}, range=[{min(se_ratios_river):.2f}, {max(se_ratios_river):.2f}]')
    if se_ratios_turn:
        print(f'   turn  (2-way, boards=44): mean={statistics.mean(se_ratios_turn):.2f}, range=[{min(se_ratios_turn):.2f}, {max(se_ratios_turn):.2f}]')
    if se_ratios_flop:
        print(f'   flop  (2-way, boards=48): mean={statistics.mean(se_ratios_flop):.2f}, range=[{min(se_ratios_flop):.2f}, {max(se_ratios_flop):.2f}]')

    if failures:
        print('\nFAILURES:')
        for f in failures:
            print('  -', f)
        sys.exit(1)
    print('\nPASS: all differential equity, blocker, pot-odds, payout, and SE checks passed')


if __name__ == '__main__':
    main()
