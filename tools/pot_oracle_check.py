#!/usr/bin/env -S python3 -I
"""Exact payout differential over adversarial commitment profiles (TKT-0340).

`tools/referee.py` proves `Table.payout` on 200,000 *legal* hands, and the Blood
seeded fuzz in `src/poker/table_tests.blood` checks chip conservation on arbitrary
commitments. Neither compares the exact winner amounts on profiles a dealt hand
never reaches. This driver closes that gap:

  * generates thousands of commitment profiles (unequal all-ins, folded biggest
    contributors, zero live stakes, ties, odd chips, uncalled top layers);
  * asks `svan.sim.potcheck` what the Blood payout does;
  * compares it to the same independent level model `referee.pay` uses.

A profile is *reachable* when the largest total contribution is held by a live
(not folded) player: then every chip level has a live contributor and the strict
oracle has an answer. If only folded players reach the top level, the state is
impossible in a real hand; Blood's last-layer sweep still conserves every chip,
so for those we check conservation / folded-never-paid / non-negative only.

Usage: pot_oracle_check.py BINARY [PROFILES] [SEED]
       BINARY is target/v-potcheck (built by tools/validate.sh).
Exit 1 on any mismatch.
"""
import os
import random
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
import referee  # noqa: E402  (the independent rule-book oracle)

MAX_SMALL = 60      # keep referee.pay's per-level loop cheap for the bulk
MAX_LARGE = 400


def reachable(n, totals, folded):
    """Every chip level has at least one non-folded contributor."""
    live_max = max((totals[i] for i in range(n) if i not in folded), default=0)
    return live_max >= max(totals)


def gen_profile(rng):
    n = rng.randint(2, 6)
    button = rng.randrange(n)
    shape = rng.randrange(5)
    totals = [0] * n

    if shape == 0:  # clean contribution levels (all-in stacks)
        levels = sorted({rng.randint(1, MAX_SMALL) for _ in range(rng.randint(1, 4))})
        for i in range(n):
            totals[i] = rng.choice([0] + levels)
    elif shape == 1:  # fully arbitrary small commitments
        for i in range(n):
            totals[i] = rng.randrange(0, MAX_SMALL + 1)
    elif shape == 2:  # unequal all-in ladder
        ladder = sorted(rng.sample(range(1, MAX_SMALL), min(n, rng.randint(2, n))))
        for i in range(n):
            totals[i] = ladder[i] if i < len(ladder) else rng.choice(ladder)
    elif shape == 3:  # realistic-ish: blinds plus raises
        totals[button] = rng.choice([0, 10, 20])
        sb = button if n == 2 else (button + 1) % n
        bb = (sb + 1) % n
        totals[sb] = max(totals[sb], 10)
        totals[bb] = max(totals[bb], 20)
        for i in range(n):
            if i in (sb, bb) and rng.random() < 0.5:
                totals[i] = rng.choice([20, 40, 60, 100, 200])
            elif rng.random() < 0.45:
                totals[i] = rng.choice([0, 20, 40, 80, 160, 320])
    else:  # occasional large amounts for the level loop's upper edge
        for i in range(n):
            totals[i] = rng.randrange(0, MAX_LARGE + 1)

    # Folding: usually keep >=2 live; sometimes one live (everyone else folds);
    # sometimes make the biggest contributor folded (an impossible top level).
    folded = set()
    roll = rng.random()
    if roll < 0.12:
        live = rng.randrange(n)
        folded = {i for i in range(n) if i != live}
    elif roll < 0.30:
        for i in range(2, n):
            if rng.random() < 0.4:
                folded.add(i)
        if len(folded) >= n - 1:  # leave at least one live for this branch
            folded.discard(rng.randrange(n))
    else:
        for i in range(n):
            if i >= 2 and rng.random() < 0.25:
                folded.add(i)

    # Guarantee at least one live seat.
    if len(folded) >= n:
        folded.remove(rng.randrange(n))

    # Values: many ties on purpose, plus occasional unique rankings.
    if rng.random() < 0.55:
        values = [rng.randrange(4) for _ in range(n)]
    else:
        order = list(range(n))
        rng.shuffle(order)
        values = [0] * n
        for rank, seat in enumerate(order):
            values[seat] = rank + 1

    return n, button, totals, folded, values


def explicit_profiles():
    """Hand-computed anchors: (n, button, totals, folded, values, expected-or-None)."""
    out = []
    # Three unequal all-ins A100/B300/C500, seat 0 wins main, seat 1 side, 200 returned.
    out.append((3, 0, [100, 300, 500], set(), [3, 2, 1], [300, 400, 200, 0, 0, 0]))
    # Folded D20 inside A40/B100/C150; seat 2 wins every layer (310 total).
    out.append((4, 0, [40, 100, 150, 20], {3}, [1, 2, 3, 0], [0, 0, 310, 0, 0, 0]))
    # Odd chip in a tied two-winner pot: 101 total, button 0 -> first left (seat 1) gets 51.
    out.append((3, 0, [50, 50, 1], {2}, [5, 5, 0], [50, 51, 0, 0, 0, 0]))
    # Clean three-way split of 300.
    out.append((3, 0, [100, 100, 100], set(), [7, 7, 7], [100, 100, 100, 0, 0, 0]))
    # Uncalled top layer: seat 2 puts in 150, everyone else 50; seat 1 best at 50 layer,
    # seat 2 gets its uncalled 100 back plus the 50 layer if it wins... here seat 1 wins.
    # Layer 1..50: seats 0,1,2 -> 150, best seat1 -> 150 to seat1. Layer 51..150: seat2
    # alone -> 100 back to seat2.
    out.append((3, 0, [50, 50, 150], set(), [1, 9, 2], [0, 150, 100, 0, 0, 0]))
    return out


def encode(profiles):
    lines = []
    for n, button, totals, folded, values in profiles:
        fmask = sum(1 << i for i in folded)
        v = values + [0] * (6 - len(values))
        t = totals + [0] * (6 - len(totals))
        lines.append("P %d %d %d %s %s" % (
            n, button, fmask,
            " ".join(str(x) for x in v[:6]),
            " ".join(str(x) for x in t[:6])))
    return "\n".join(lines) + "\n"


def main():
    binary = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "target", "v-potcheck")
    count = int(sys.argv[2]) if len(sys.argv) > 2 else 100000
    seed = int(sys.argv[3]) if len(sys.argv) > 3 else 20270102
    if not os.path.exists(binary):
        print(f"pot_oracle_check: binary not found: {binary}", file=sys.stderr)
        print("build it with: blood build --release svan.sim.potcheck.main -o target/v-potcheck",
              file=sys.stderr)
        return 2

    rng = random.Random(seed)
    anchors = explicit_profiles()
    profiles = [(n, b, t, f, v) for (n, b, t, f, v, _exp) in anchors]
    profiles += [gen_profile(rng) for _ in range(count)]

    with tempfile.NamedTemporaryFile("w", suffix=".pots", delete=False) as fh:
        fh.write(encode(profiles))
        path = fh.name
    try:
        run = subprocess.run([binary, "pots", path], capture_output=True, text=True)
    finally:
        os.unlink(path)
    if run.returncode != 0:
        print("potcheck failed:", run.stderr.strip()[:2000], file=sys.stderr)
        return 1

    got_rows = []
    for line in run.stdout.splitlines():
        w = line.split()
        if w and w[0] == "O":
            got_rows.append([int(x) for x in w[1:7]])
    if len(got_rows) != len(profiles):
        print(f"pot_oracle_check: binary gave {len(got_rows)} rows for {len(profiles)} profiles",
              file=sys.stderr)
        return 1

    wrong = []
    counts = {"anchor": 0, "exact": 0, "impossible": 0, "sole_live": 0, "no_layer": 0}
    kind_wrong = {}
    for idx, ((n, button, totals, folded, values), got) in enumerate(zip(profiles, got_rows)):
        committed = sum(totals)
        is_anchor = idx < len(anchors)

        live = [i for i in range(n) if i not in folded]
        live_stake = any(totals[i] > 0 for i in live)
        if len(live) == 1:
            # Everyone else folded: Table.payout's early return awards the whole pot to
            # the sole remaining seat, folded contributions included.
            counts["sole_live"] += 1
            only = live[0]
            if sum(got) != committed or got[only] != committed or any(
                    got[i] != 0 for i in range(n) if i != only):
                wrong.append((idx, "sole-live", committed, got, n, button, totals, folded, values))
            continue
        if not live_stake:
            # >=2 live seats but none committed: the documented no-layer impossible state
            # (blinds plus the preflop action make it unreachable). Current payout returns
            # all zero; characterize the behaviour instead of inventing a settlement.
            counts["no_layer"] += 1
            if any(x != 0 for x in got):
                wrong.append((idx, "no-layer behavior changed", [0] * 6, got,
                              n, button, totals, folded, values))
            continue

        # Universal conservation / eligibility properties on every in-contract profile.
        if sum(got) != committed:
            wrong.append((idx, "conservation", committed, got, n, button, totals, folded, values))
            continue
        if any(x < 0 for x in got) or any(got[i] != 0 for i in range(n, 6)):
            wrong.append((idx, "range", committed, got, n, button, totals, folded, values))
            continue
        if any(i in folded and got[i] != 0 for i in range(n)):
            wrong.append((idx, "folded paid", committed, got, n, button, totals, folded, values))
            continue

        if is_anchor:
            expected = anchors[idx][5]
            counts["anchor"] += 1
            if got != expected:
                wrong.append((idx, "anchor", expected, got, n, button, totals, folded, values))
            continue

        if not reachable(n, totals, folded):
            # Folded money above the largest live stake: an impossible top level. Blood's
            # last-layer sweep still conserves (checked above); the strict oracle refuses.
            counts["impossible"] += 1
            continue

        try:
            expected = referee.pay(n, button, totals, folded, values)
        except ValueError as exc:
            wrong.append((idx, f"oracle raised {exc}", None, got, n, button, totals, folded, values))
            continue
        expected += [0] * (6 - len(expected))
        counts["exact"] += 1
        if got != expected:
            wrong.append((idx, "amount", expected, got, n, button, totals, folded, values))

    for w in wrong:
        kind_wrong[w[1]] = kind_wrong.get(w[1], 0) + 1
    print(f"pot profiles: {len(profiles)} | anchors={counts['anchor']} exact={counts['exact']} "
          f"impossible(top-folded, conservation-only)={counts['impossible']} "
          f"sole-live={counts['sole_live']} no-layer(characterized)={counts['no_layer']} "
          f"| wrong={len(wrong)} {kind_wrong}")
    for w in wrong[:20]:
        idx, kind, expected, got, n, button, totals, folded, values = w
        print(f"  #{idx} {kind}: n={n} btn={button} totals={totals} folded={sorted(folded)} "
              f"values={values} expected={expected} blood={got}")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
