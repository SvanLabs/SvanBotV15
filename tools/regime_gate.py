#!/usr/bin/env python3 -I
"""Offline ranking gate for the table regime detector (TKT-0235, default-off `regime=1`).

Reads logged hands (svan hand-log JSONL with `deal`, `a`, `pot`, `net`, `t`), rebuilds each
hero's recent-hand window (newest first, up to REGIME_WINDOW = 20 hands) and runs the same
bounded regime formula as src/engine/regime.blood. Compares the hero net of hands whose prior
window gave a positive regime adjustment against those with a negative adjustment.

Usage: tools/regime_gate.py [HANDS] [--min-prior 8]
Prints the group means, difference (positive minus negative), 95% CI, worst hero and verdict.
"""
import json
import math
import os
import sys

WINDOW = 20
COLD = 8
BOOK = 0.0


def clamp(v, lo, hi):
    if not math.isfinite(v):
        return 0.0
    return max(lo, min(hi, v))


def detect(hands):
    """hands: newest first list of dicts {pot, net, raises, players, at_ms}."""
    count = min(len(hands), WINDOW)
    if count < COLD:
        return 0.0
    c = float(count)
    sum_pot = sum_net = sum_net2 = sum_raises = sum_active = multi = 0.0
    recent_r = recent_n = older_r = older_n = 0.0
    newest = 0
    oldest = 0
    for i in range(count):
        h = hands[i]
        pot = clamp(float(max(1, min(int(h["pot"]), 10_000_000))), 1.0, 10_000_000.0)
        net = clamp(float(max(-10_000_000, min(int(h["net"]), 10_000_000))), -10_000_000.0, 10_000_000.0)
        raises = clamp(float(max(0, min(int(h["raises"]), 200))), 0.0, 200.0)
        players = clamp(float(max(2, min(int(h["players"]), 10))), 2.0, 10.0)
        sum_pot += pot
        sum_net += net
        sum_net2 += net * net
        sum_raises += raises
        sum_active += players
        if players >= 3.0:
            multi += 1.0
        at = int(h["at_ms"])
        if at > newest:
            newest = at
        if oldest == 0 or (at > 0 and at < oldest):
            oldest = at
        if i < count // 2:
            recent_r += raises
            recent_n += 1.0
        else:
            older_r += raises
            older_n += 1.0
    avg_pot = sum_pot / c
    mean_net = sum_net / c
    sd = math.sqrt(max(sum_net2 / c - mean_net * mean_net, 0.0))
    vol = clamp(sd / max(avg_pot, 1.0), 0.0, 8.0)
    hand_aggro = clamp(sum_raises / c, 0.0, 60.0)
    aggro = clamp(hand_aggro + 0.75 * clamp(BOOK, -2.0, 2.0), 0.0, 80.0)
    multiway = clamp(multi / c, 0.0, 1.0)
    older_mean = older_r / max(older_n, 1.0)
    drift = clamp((recent_r / max(recent_n, 1.0) - older_mean) / max(older_mean + 1.0, 1.0), -1.0, 1.0)
    hph = 0.0
    if count >= 2 and newest > oldest and oldest > 0:
        span = float(newest - oldest)
        if span > 0.0:
            hph = clamp((count - 1) * 3_600_000.0 / span, 0.0, 600.0)
    aggressive = "passive" if aggro <= 1.5 else "mixed" if aggro <= 3.0 else "aggressive" if aggro <= 5.5 else "maniac"
    volatile = vol >= 0.50
    if hph <= 0.0:
        pace = "steady"
    elif hph < 45.0:
        pace = "slow"
    elif hph > 75.0:
        pace = "fast"
    else:
        pace = "steady"
    liq_score = clamp(multiway * 0.6 + clamp(avg_pot / 300.0, 0.0, 1.0) * 0.4, 0.0, 1.0)
    liquidity = "low" if liq_score < 0.35 else "high" if liq_score > 0.65 else "normal"
    adj = 0.0
    if pace == "fast":
        adj += 12.0
    elif pace == "slow":
        adj -= 10.0
    if liquidity == "high":
        adj += 10.0
    elif liquidity == "low":
        adj -= 8.0
    if volatile:
        adj -= 15.0
    if aggressive == "passive":
        adj += 4.0
    elif aggressive == "aggressive":
        adj += 4.0
    elif aggressive == "maniac":
        adj -= 14.0
    if drift > 0.25:
        adj -= 8.0
    elif drift < -0.25:
        adj += 4.0
    return clamp(adj, -30.0, 30.0)


OURS = {"svanbotv15", "svanbotv14", "sursvan", "suragunnar", "svanar", "svanism"}
# Same boundary as src/sim/train.blood: a unix-ms timestamp is above 1e11, seconds below.
MS_CUTOFF = 100_000_000_000


def time_ms(t):
    """Logged `t` is Unix milliseconds today; the older/private transformed corpus used seconds."""
    t = int(t or 0)
    return t if t > MS_CUTOFF else t * 1000


def pot_of(d):
    """Final pot = blind posts (deal.seats[3]) + every chip added by the action log.
    The writer (src/client/history.blood) emits no top-level `pot`."""
    pot = int(d.get("pot") or 0)
    if pot > 0:
        return pot
    try:
        pot = sum(int(s[3] or 0) for s in d["deal"]["seats"])
    except (KeyError, IndexError, TypeError, ValueError):
        pot = 0
    for a in d.get("a") or []:
        try:
            pot += int(a[2] or 0)
        except (IndexError, TypeError, ValueError):
            continue
    return pot


def hero_seat(d, ours):
    """Seat index of the logging bot: an explicit deal.hero (transformed corpora), else the
    unique seat whose name is one of ours (the tools/leak_check.py convention)."""
    hero = d.get("deal", {}).get("hero")
    if hero is not None:
        return hero
    matches = [s[0] for s in d.get("deal", {}).get("seats", [])
               if len(s) > 1 and str(s[1]).lower() in ours]
    return matches[0] if len(matches) == 1 else None


def hand_record(d):
    acts = d.get("a") or []
    raises = sum(1 for a in acts if len(a) >= 2 and a[1] == "r")
    players = len(d["deal"]["seats"])
    return {
        "pot": pot_of(d),
        "net": int(d.get("net") or 0),
        "raises": raises,
        "players": players,
        "at_ms": time_ms(d.get("t")),
    }


def mean_ci(xs):
    n = len(xs)
    if n < 2:
        return (sum(xs) / n if n else 0.0, 0.0, 0.0, 0.0)
    m = sum(xs) / n
    var = sum((x - m) ** 2 for x in xs) / (n - 1)
    se = math.sqrt(var / n)
    return m, se, m - 1.96 * se, m + 1.96 * se


def load(path, ours=OURS):
    rows = []
    skipped_hero = 0
    with open(path, "r", encoding="utf-8", errors="replace") as f:
        for line in f:
            try:
                d = json.loads(line)
            except ValueError:
                continue
            if not isinstance(d, dict):
                continue
            if "deal" not in d or "net" not in d or "t" not in d or "a" not in d:
                continue
            seat = hero_seat(d, ours)
            if seat is None:
                skipped_hero += 1
                continue
            name = ""
            for s in d["deal"]["seats"]:
                if s[0] == seat:
                    name = s[1]
            rows.append((time_ms(d["t"]), name, d))
    rows.sort(key=lambda r: (r[0], r[1]))
    if not rows and skipped_hero:
        print(f"regime_gate: skipped {skipped_hero} hand(s): no deal.hero and no unique seat "
              f"named one of {sorted(ours)}; pass --ours=NAME or set REGIME_OURS", file=sys.stderr)
    return rows


def main():
    ours = set(OURS)
    ours.update(x.strip().lower()
                for x in os.environ.get("REGIME_OURS", "").split(",") if x.strip())
    for a in sys.argv[1:]:
        if a.startswith("--ours="):
            ours.update(x.strip().lower() for x in a.split("=", 1)[1].split(",") if x.strip())
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    path = args[0] if args else os.environ.get("SVAN_HANDS", "data/hands.jsonl")
    rows = load(path, ours)
    if not rows:
        print("regime_gate: no usable hands (need deal/a/net/t and an identifiable hero)",
              file=sys.stderr)
        return 2
    prior = {}
    pos, neg = [], []
    by_hero = {}
    for _, name, d in rows:
        hist = prior.setdefault(name, [])
        rec = hand_record(d)
        adj = detect(hist)
        net = rec["net"]
        if adj > 0.0:
            pos.append(net)
            by_hero.setdefault(name, ([], []))[0].append(net)
        elif adj < 0.0:
            neg.append(net)
            by_hero.setdefault(name, ([], []))[1].append(net)
        hist.insert(0, rec)
        del hist[WINDOW:]
    mp, sep, lop, hip = mean_ci(pos)
    mn, sen, lon, hin = mean_ci(neg)
    diff = mp - mn
    sed = math.sqrt(sep * sep + sen * sen)
    lo, hi = diff - 1.96 * sed, diff + 1.96 * sed
    worst = 0.0
    worst_name = ""
    for hname, (hp, hn) in sorted(by_hero.items()):
        if len(hp) < 100 or len(hn) < 100:
            continue
        a, sa, _, _ = mean_ci(hp)
        b, sb, _, _ = mean_ci(hn)
        hd = a - b
        hse = math.sqrt(sa * sa + sb * sb)
        if hd - 1.96 * hse < worst:
            worst = hd - 1.96 * hse
            worst_name = hname
    passed = lo > 0.0 and worst >= 0.0
    print(f"hands {len(rows)}; positive-adjust n={len(pos)} mean={mp:.3f} chips/hand; negative-adjust n={len(neg)} mean={mn:.3f} chips/hand")
    print(f"difference positive-minus-negative: {diff:.3f} chips/hand, 95% CI {lo:.3f} to {hi:.3f} (SE {sed:.3f})")
    print(f"worst hero lower bound: {worst:.3f} ({worst_name or 'none'})")
    print(f"{'PASS' if passed else 'FAIL'}: regime adjustment {'ranks logged hands well' if passed else 'did not prove a chips/hand gain with no hero worse'}")
    return 0 if passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
