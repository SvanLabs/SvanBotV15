#!/usr/bin/env python3
"""Read-only decision report: what each decision was worth, and what it gave up.

Reads decisions-<bot>.jsonl (and hands-<bot>.jsonl for seat position) and prints,
per group, how many decisions were made, the mean chips of the chosen option, and
the margin to the next-best option (with a 95% interval), plus the share of
decisions whose margin is inside the estimate's error. The engine picks its best
option, so 'best minus chosen' would always be zero and is not reported. Nothing
is written and no engine code is touched.

Usage: python3 tools/decision_ev.py <data-dir> [bot ...]

Native Blood equivalent: `blood run --release svan.sim.ev.main -- <data-dir> [bot ...]`.

Limits (stated in the output too):
- The venue takes no rake (2,355 hands checked), so gross and rake-adjusted are the same.
- Option values are the engine's own estimates, not outcomes.
- Position needs the hands log; decisions with no matching hand are "unknown".
- Opponent type is not logged per decision, so it is not reported.
"""
import glob
import json
import math
import os
import sys
from collections import defaultdict

RANKS = "23456789TJQKA"


def load_hands(data_dir):
    """Map hand id -> (button seat, [(seat, name), ...]) over every bot's hands log. A bot's
    decisions can sit in a hand that another bot at the same table logged."""
    out = {}
    for path in glob.glob(os.path.join(data_dir, "hands-*.jsonl")):
        with open(path) as f:
            for line in f:
                try:
                    rec = json.loads(line)
                except ValueError:    # the last line of a copy may be cut
                    continue
                if not isinstance(rec, dict):
                    continue
                hid = rec.get("id")
                deal = rec.get("deal")
                if hid is None or not isinstance(deal, dict) or "btn" not in deal:
                    continue
                seats = deal.get("seats")
                rows = [(s[0], s[1]) for s in seats if isinstance(s, (list, tuple)) and len(s) >= 2] if isinstance(seats, list) else []
                out[hid] = (deal["btn"], rows)
    return out


OLD_NAMES = {"svanbotv14": "svanbotv15"}    # the key is older than the name it plays under


def position(btn, seats, bot):
    """The bot's place after the button among those dealt in: an empty seat is no place."""
    names = {bot.lower(), OLD_NAMES.get(bot.lower(), bot.lower())}
    order = sorted(seat for seat, _ in seats)
    hero = [seat for seat, name in seats if name.lower() in names]
    if not hero or len(seats) < 2 or btn not in order:
        return "unknown"
    n = len(order)
    rel = (order.index(hero[0]) - order.index(btn)) % n
    if n == 2:
        return ("BTN", "BB")[rel]
    late = ("CO", "HJ", "UTG")
    idx = n - 1 - rel
    return ("BTN", "SB", "BB")[rel] if rel < 3 else (late[idx] if 0 <= idx < len(late) else f"UTG+{idx}")


def hand_class(hole):
    """Preflop shape of two cards like 'Qs8h': pair, suited or offsuit."""
    if not hole or len(hole) < 4:
        return "unknown"
    a, b = hole[0], hole[2]
    if a == b:
        return "pair"
    suited = hole[1] == hole[3]
    return "suited" if suited else "offsuit"


def move_kind(label):
    """'raise 85' -> 'raise', 'call' -> 'call'."""
    return label.split()[0] if label else "unknown"


def size_bucket(label):
    """Coarse size of a raise by its label's chips: small, medium, large or huge (1,000 chips and more). The pot is not
    logged, so this is a rough proxy only; the buckets are not pot-relative."""
    parts = label.split()
    if len(parts) < 2:
        return "-"
    try:
        size = int(parts[1])
    except ValueError:
        return "unknown"
    if size >= 1000:
        return "huge"
    return "small" if size < 60 else ("medium" if size < 150 else "large")


def decisions(paths):
    for path in paths:
        with open(path) as f:
            for line in f:
                try:
                    rec = json.loads(line)
                except ValueError:    # the last line of a copy may be cut
                    continue
                if isinstance(rec, dict) and isinstance(rec.get("think"), dict) and rec["think"]:
                    yield rec


def interval(values):
    n = len(values)
    if n == 0:
        return 0.0, 0.0, 0.0
    mean = sum(values) / n
    if n < 2:
        return mean, mean, mean
    var = sum((v - mean) ** 2 for v in values) / (n - 1)
    half = 1.96 * math.sqrt(var / n)
    return mean, mean - half, mean + half


def summarize(rows):
    """rows: list of (chosen_chips, margin, within_error). margin = chosen minus the best other
    option; within_error = the margin is smaller than the chosen option's estimate error."""
    chosen = [c for c, _, _ in rows]
    margin = [m for _, m, _ in rows]
    close = sum(1 for _, _, w in rows if w)
    cm, clo, chi = interval(chosen)
    mm, mlo, mhi = interval(margin)
    return {"n": len(rows), "chosen": (cm, clo, chi), "margin": (mm, mlo, mhi),
            "close": close / len(rows)}


def option_values(think):
    """{label: (chips, error)} for the options of one decision."""
    values = {}
    opts = think.get("options")
    if not isinstance(opts, list):
        return values
    for o in opts:
        if isinstance(o, (list, tuple)) and len(o) >= 3 and isinstance(o[0], str):
            try:
                values[o[0]] = (float(o[1]), float(o[2]))
            except (TypeError, ValueError):
                continue
    return values


def margin_of(values, move):
    """Chosen chips, its margin over the best other option, and whether that margin is inside the
    chosen option's estimate error. Returns None when the move is not among the options."""
    if move not in values:
        return None
    chosen, err = values[move]
    others = [v for label, (v, _) in values.items() if label != move]
    if not others:
        return None
    margin = chosen - max(others)
    return chosen, margin, margin < err


def group_rows(args):
    data_dir, bots = args
    groups = defaultdict(list)
    hands = load_hands(data_dir)
    for bot in bots:
        paths = [os.path.join(data_dir, f"decisions-{bot}.jsonl")]
        for rec in decisions(paths):
            values = option_values(rec["think"])
            found = margin_of(values, rec["think"].get("move", ""))
            if found is None:
                continue
            move = rec["think"].get("move", "")
            hole = rec.get("hole", "")
            pos = "unknown"
            if rec.get("hand") in hands:
                btn, seats = hands[rec["hand"]]
                pos = position(btn, seats, bot)
            keys = {
                "street": str(rec.get("street", "?")),
                "action": move_kind(move),
                "size": size_bucket(move),
                "hand": hand_class(hole) if rec.get("street", 0) == 0 else "postflop",
                "position": pos,
            }
            for dim, val in keys.items():
                groups[(dim, val)].append(found)
    return groups


def main(argv):
    if len(argv) < 2:
        print(__doc__)
        return 2
    data_dir = argv[1]
    bots = argv[2:] or sorted(
        os.path.basename(p)[len("decisions-"):-len(".jsonl")]
        for p in glob.glob(os.path.join(data_dir, "decisions-*.jsonl"))
    )
    groups = group_rows((data_dir, bots))
    print("Decision report (gross chips, no rake; engine estimates, not outcomes)")
    print("margin = chosen minus the best other option; 'inside error' = share of decisions whose margin is smaller than the chosen option's estimate error")
    print(f"bots: {', '.join(bots)}")
    for (dim, val), rows in sorted(groups.items()):
        s = summarize(rows)
        c = s["chosen"]
        m = s["margin"]
        print(f"{dim:9} {val:10} n={s['n']:6}  chosen {c[0]:8.1f} [{c[1]:.1f}, {c[2]:.1f}]  "
              f"margin {m[0]:7.1f} [{m[1]:.1f}, {m[2]:.1f}]  inside error {s['close']:.0%}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
