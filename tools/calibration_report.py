#!/usr/bin/env python3
"""Real-field calibration report for SvanBot V15 (TKT-0150).

Stdlib-only. Reads V15 JSONL hand logs (`deal.seats`, `a`, `cuts`, `sd`, `forced`, `bb`, `b`)
and computes real VPIP, PFR, 3-bet, c-bet, and showdown% (with Wilson 95% CIs) across
observed live hands and/or baseline/simulated hands, optionally incorporating `svan.sim.fit`
output so observed vs simulated gaps are reported side by side.

Usage:
  tools/calibration_report.py --live-glob 'PATH/to/hands-*.jsonl' \
      --baseline data/hands.jsonl [--sim-hands SIM.jsonl] [--fit-output FIT.txt] \
      [--out docs/engineering/evidence/reproducibility/calibration-report.md]
"""

from __future__ import annotations

import argparse
import glob
import json
import math
import re
import sys
from dataclasses import dataclass, field as dc_field
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterable


OUR_EXACT = {"svanar", "svanism", "sursvan", "suragunnar"}


def is_ours(name: str) -> bool:
    """Matches svan.sim.train.ours in src/sim/train.blood."""
    low = name.lower()
    if low.startswith("v14") or low.startswith("svanbot"):
        return True
    return low in OUR_EXACT


def wilson_ci95(hits: int, n: int) -> tuple[float, float]:
    if n <= 0:
        return (0.0, 0.0)
    z = 1.959963984540054
    p = hits / n
    denom = 1.0 + z * z / n
    center = (p + z * z / (2.0 * n)) / denom
    half = z * math.sqrt((p * (1.0 - p) + z * z / (4.0 * n)) / n) / denom
    return (max(0.0, center - half), min(1.0, center + half))


def fmt_rate(hits: int, n: int) -> str:
    if n <= 0:
        return "n/a (0/0)"
    lo, hi = wilson_ci95(hits, n)
    return f"{100.0 * hits / n:.1f}% ({hits}/{n}, 95% CI {100.0 * lo:.1f}–{100.0 * hi:.1f}%)"


def fmt_pct(hits: int, n: int) -> str:
    if n <= 0:
        return "n/a"
    return f"{100.0 * hits / n:.1f}%"


@dataclass
class Counter:
    hands: int = 0
    saw_flop: int = 0
    showdowns: int = 0
    vpip_hands: int = 0
    pfr_hands: int = 0
    vpip_dec_n: int = 0
    vpip_dec_hit: int = 0
    pfr_dec_n: int = 0
    pfr_dec_hit: int = 0
    three_bet_n: int = 0
    three_bet_hit: int = 0
    cbet_n: int = 0
    cbet_hit: int = 0
    fold_to_raise_n: int = 0
    fold_to_raise_hit: int = 0
    fold_to_flop_bet_n: int = 0
    fold_to_flop_bet_hit: int = 0
    fold_to_turn_bet_n: int = 0
    fold_to_turn_bet_hit: int = 0
    fold_to_river_bet_n: int = 0
    fold_to_river_bet_hit: int = 0
    post_raise_n: int = 0
    post_raise_hit: int = 0
    bets_raises: int = 0
    calls: int = 0
    action_counts: dict[str, int] = dc_field(default_factory=dict)


@dataclass
class DatasetStats:
    label: str
    files: list[str]
    raw_lines: int = 0
    parsed_hands: int = 0
    dedup_skipped: int = 0
    no_deal_skipped: int = 0
    hands_with_flop: int = 0
    hands_with_showdown: int = 0
    all_players: Counter = dc_field(default_factory=Counter)
    field: Counter = dc_field(default_factory=Counter)
    ours: Counter = dc_field(default_factory=Counter)
    unique_field_players: set[str] = dc_field(default_factory=set)
    unique_our_players: set[str] = dc_field(default_factory=set)
    street_actions: dict[int, dict[str, int]] = dc_field(
        default_factory=lambda: {0: {}, 1: {}, 2: {}, 3: {}}
    )


def street_of(idx: int, cuts: list[int]) -> int:
    street = 0
    for c in cuts:
        if idx >= c:
            street += 1
        else:
            break
    return min(street, 3)


def normalize_act(kind: str) -> str:
    if kind == "a":
        return "r"
    return kind


def process_hand(d: dict, stats: DatasetStats) -> None:
    deal = d.get("deal")
    if not isinstance(deal, dict):
        stats.no_deal_skipped += 1
        return
    seats_raw = deal.get("seats")
    acts = d.get("a")
    if not isinstance(seats_raw, list) or not isinstance(acts, list):
        stats.no_deal_skipped += 1
        return

    cuts_raw = d.get("cuts")
    forced_raw = d.get("forced")
    sd_raw = d.get("sd")
    try:
        cuts = [int(x) for x in cuts_raw] if isinstance(cuts_raw, list) else []
        forced = set(int(x) for x in forced_raw) if isinstance(forced_raw, list) else set()
        sd_seats = set(str(k) for k in sd_raw.keys()) if isinstance(sd_raw, dict) else set()
        board_str = d.get("b") if isinstance(d.get("b"), str) else ""
        bb = int(d.get("bb") or 20)
    except (ValueError, TypeError):
        stats.no_deal_skipped += 1
        return

    seat_name: dict[int, str] = {}
    seat_stack: dict[int, int] = {}
    seat_post: dict[int, int] = {}
    for row in seats_raw:
        if not isinstance(row, list) or len(row) < 4:
            continue
        try:
            seat = int(row[0])
            name = str(row[1])
            stack = int(row[2])
            post = int(row[3])
        except (ValueError, TypeError):
            continue
        seat_name[seat] = name
        seat_stack[seat] = stack
        seat_post[seat] = post
    if len(seat_name) < 2:
        stats.no_deal_skipped += 1
        return

    if len(board_str) >= 6:
        stats.hands_with_flop += 1
    if len(sd_seats) >= 2:
        stats.hands_with_showdown += 1

    # Track per-hand player flags.
    folded: set[int] = set()
    vol_in_pre: set[int] = set()
    raised_pre: set[int] = set()
    reached_flop: set[int] = set()
    street_in: dict[int, int] = dict(seat_post)
    high = max(seat_post.values(), default=0)
    raises_on_street = 0
    cur_street = 0
    last_preflop_raiser: int | None = None

    # Per-player decision tallies for this hand, flushed at end of hand.
    dec_events: dict[int, list[tuple[str, int]]] = {s: [] for s in seat_name}

    for idx, a in enumerate(acts):
        if not isinstance(a, list) or len(a) < 3:
            continue
        try:
            seat = int(a[0])
            raw_kind = str(a[1])
            kind = normalize_act(raw_kind)
            added = int(a[2])
        except (ValueError, TypeError):
            continue
        if seat not in seat_name:
            continue

        st = street_of(idx, cuts)
        if st != cur_street:
            if cur_street == 0:
                for s in seat_name:
                    if s not in folded:
                        reached_flop.add(s)
            cur_street = st
            street_in = {s: 0 for s in seat_name}
            high = 0
            raises_on_street = 0

        stats.street_actions[st][kind] = stats.street_actions[st].get(kind, 0) + 1

        if idx in forced:
            street_in[seat] = street_in.get(seat, 0) + added
            if street_in[seat] > high:
                high = street_in[seat]
            if kind == "f":
                folded.add(seat)
            continue

        to_call = max(0, high - street_in.get(seat, 0))
        facing = to_call > 0
        is_raise = kind == "r" or (street_in.get(seat, 0) + added > high and kind != "f")

        if kind in ("r", "a") or is_raise:
            dec_events[seat].append(("bets_raises", 1))
        elif kind == "c":
            dec_events[seat].append(("calls", 1))

        if st == 0:
            if kind in ("c", "r") and added > 0:
                vol_in_pre.add(seat)
            if is_raise:
                raised_pre.add(seat)
            if raises_on_street == 0:
                if facing:
                    dec_events[seat].append(("vpip_dec", 0 if kind == "f" else 1))
                dec_events[seat].append(("pfr_dec", 1 if is_raise else 0))
            elif raises_on_street == 1:
                dec_events[seat].append(("three_bet", 1 if is_raise else 0))
                dec_events[seat].append(("fold_to_raise", 1 if kind == "f" else 0))
        else:
            if not facing:
                if st == 1 and seat == last_preflop_raiser:
                    dec_events[seat].append(("cbet", 1 if is_raise else 0))
            elif raises_on_street == 1:
                if st == 1:
                    dec_events[seat].append(("fold_to_flop_bet", 1 if kind == "f" else 0))
                elif st == 2:
                    dec_events[seat].append(("fold_to_turn_bet", 1 if kind == "f" else 0))
                elif st == 3:
                    dec_events[seat].append(("fold_to_river_bet", 1 if kind == "f" else 0))
                dec_events[seat].append(("post_raise", 1 if is_raise else 0))

        # Advance state.
        street_in[seat] = street_in.get(seat, 0) + added
        if kind == "f":
            folded.add(seat)
        elif is_raise:
            raises_on_street += 1
            if street_in[seat] > high:
                high = street_in[seat]
            if st == 0:
                last_preflop_raiser = seat

    # If hand ended on flop/turn/river without another cut, mark non-folded if board >= 3 cards.
    if cur_street == 0 and len(board_str) >= 6:
        for s in seat_name:
            if s not in folded:
                reached_flop.add(s)

    for seat, name in seat_name.items():
        targets = [stats.all_players]
        if is_ours(name):
            targets.append(stats.ours)
            stats.unique_our_players.add(name.lower())
        else:
            targets.append(stats.field)
            stats.unique_field_players.add(name.lower())

        in_sd = str(seat) in sd_seats and seat not in folded and len(sd_seats) >= 2
        for c in targets:
            c.hands += 1
            if seat in reached_flop:
                c.saw_flop += 1
            if in_sd:
                c.showdowns += 1
            if seat in vol_in_pre:
                c.vpip_hands += 1
            if seat in raised_pre:
                c.pfr_hands += 1
            for ev, val in dec_events[seat]:
                if ev == "bets_raises":
                    c.bets_raises += val
                elif ev == "calls":
                    c.calls += val
                elif ev == "vpip_dec":
                    c.vpip_dec_n += 1
                    c.vpip_dec_hit += val
                elif ev == "pfr_dec":
                    c.pfr_dec_n += 1
                    c.pfr_dec_hit += val
                elif ev == "three_bet":
                    c.three_bet_n += 1
                    c.three_bet_hit += val
                elif ev == "fold_to_raise":
                    c.fold_to_raise_n += 1
                    c.fold_to_raise_hit += val
                elif ev == "cbet":
                    c.cbet_n += 1
                    c.cbet_hit += val
                elif ev == "fold_to_flop_bet":
                    c.fold_to_flop_bet_n += 1
                    c.fold_to_flop_bet_hit += val
                elif ev == "fold_to_turn_bet":
                    c.fold_to_turn_bet_n += 1
                    c.fold_to_turn_bet_hit += val
                elif ev == "fold_to_river_bet":
                    c.fold_to_river_bet_n += 1
                    c.fold_to_river_bet_hit += val
                elif ev == "post_raise":
                    c.post_raise_n += 1
                    c.post_raise_hit += val

    # Unused variable silenced for clarity (bb kept for schema validation).
    _ = bb


def load_dataset(label: str, paths: Iterable[str]) -> DatasetStats:
    file_list = sorted(paths)
    stats = DatasetStats(label=label, files=file_list)
    seen_ids: set[str] = set()
    for p in file_list:
        with open(p, "r", encoding="utf-8", errors="replace") as fh:
            for line in fh:
                line = line.strip()
                if not line:
                    continue
                stats.raw_lines += 1
                try:
                    d = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if not isinstance(d, dict):
                    continue
                hid = d.get("id")
                if isinstance(hid, str) and hid:
                    if hid in seen_ids:
                        stats.dedup_skipped += 1
                        continue
                    seen_ids.add(hid)
                stats.parsed_hands += 1
                process_hand(d, stats)
    return stats


def parse_fit_output(text: str) -> list[dict[str, str]]:
    """Parses stdout lines emitted by `svan.sim.fit.main`."""
    sections: list[dict[str, str]] = []
    cur_section = "Unknown"
    row_re = re.compile(
        r"^\s+(.+?):\s+seen\s+([\d.]+)%,\s+simulated\s+([\d.]+)%,\s+gap\s+([-\d.]+)\s+±\s+([\d.]+),\s+([\d.]+)\s+times:\s+(.+?)\s*$"
    )
    for line in text.splitlines():
        if line.startswith("Everyone:") or line.startswith("Players never met before:"):
            cur_section = line.strip()
            continue
        m = row_re.match(line)
        if m:
            sections.append(
                {
                    "section": cur_section,
                    "metric": m.group(1),
                    "seen": m.group(2),
                    "simulated": m.group(3),
                    "gap": m.group(4),
                    "error": m.group(5),
                    "n": m.group(6),
                    "verdict": m.group(7),
                }
            )
    return sections


def render_counter_table(title: str, c: Counter) -> list[str]:
    lines = [
        f"### {title}",
        "",
        "| Metric | Value |",
        "|---|---|",
        f"| Player-hands | {c.hands:,} |",
        f"| VPIP (per hand, voluntary preflop put-in) | {fmt_rate(c.vpip_hands, c.hands)} |",
        f"| PFR (per hand, raised preflop) | {fmt_rate(c.pfr_hands, c.hands)} |",
        f"| VPIP (decision, unraised facing) | {fmt_rate(c.vpip_dec_hit, c.vpip_dec_n)} |",
        f"| PFR (decision, unraised pot) | {fmt_rate(c.pfr_dec_hit, c.pfr_dec_n)} |",
        f"| 3-bet (vs 1 preflop raise) | {fmt_rate(c.three_bet_hit, c.three_bet_n)} |",
        f"| Fold to preflop raise | {fmt_rate(c.fold_to_raise_hit, c.fold_to_raise_n)} |",
        f"| C-bet (flop, preflop aggressor free to bet) | {fmt_rate(c.cbet_hit, c.cbet_n)} |",
        f"| Fold to flop bet | {fmt_rate(c.fold_to_flop_bet_hit, c.fold_to_flop_bet_n)} |",
        f"| Fold to turn bet | {fmt_rate(c.fold_to_turn_bet_hit, c.fold_to_turn_bet_n)} |",
        f"| Fold to river bet | {fmt_rate(c.fold_to_river_bet_hit, c.fold_to_river_bet_n)} |",
        f"| Postflop raise vs bet | {fmt_rate(c.post_raise_hit, c.post_raise_n)} |",
        f"| Showdown% (of all player-hands) | {fmt_rate(c.showdowns, c.hands)} |",
        f"| WTSD% (showdown given saw flop) | {fmt_rate(c.showdowns, c.saw_flop)} |",
        f"| Aggression factor (bets+raises / calls) | {c.bets_raises / c.calls:.2f} ({c.bets_raises:,}/{c.calls:,}) |"
        if c.calls > 0
        else f"| Aggression factor (bets+raises / calls) | n/a ({c.bets_raises:,}/0) |",
        "",
    ]
    return lines


def render_street_table(stats: DatasetStats) -> list[str]:
    names = {0: "Preflop", 1: "Flop", 2: "Turn", 3: "River"}
    lines = [
        f"### Action frequencies by street ({stats.label})",
        "",
        "| Street | Actions | Fold (`f`) | Check (`x`) | Call (`c`) | Bet/Raise (`r`) |",
        "|---|---:|---:|---:|---:|---:|",
    ]
    for st in range(4):
        m = stats.street_actions[st]
        total = sum(m.values())
        if total == 0:
            lines.append(f"| {names[st]} | 0 | 0.0% | 0.0% | 0.0% | 0.0% |")
            continue
        lines.append(
            f"| {names[st]} | {total:,} | {fmt_pct(m.get('f', 0), total)} | {fmt_pct(m.get('x', 0), total)} | {fmt_pct(m.get('c', 0), total)} | {fmt_pct(m.get('r', 0), total)} |"
        )
    lines.append("")
    return lines


def render_comparison_table(title: str, obs: Counter, ref: Counter, obs_label: str, ref_label: str) -> list[str]:
    metrics = [
        ("VPIP (per hand)", obs.vpip_hands, obs.hands, ref.vpip_hands, ref.hands),
        ("PFR (per hand)", obs.pfr_hands, obs.hands, ref.pfr_hands, ref.hands),
        ("VPIP (decision)", obs.vpip_dec_hit, obs.vpip_dec_n, ref.vpip_dec_hit, ref.vpip_dec_n),
        ("PFR (decision)", obs.pfr_dec_hit, obs.pfr_dec_n, ref.pfr_dec_hit, ref.pfr_dec_n),
        ("3-bet", obs.three_bet_hit, obs.three_bet_n, ref.three_bet_hit, ref.three_bet_n),
        ("C-bet (flop)", obs.cbet_hit, obs.cbet_n, ref.cbet_hit, ref.cbet_n),
        ("Fold to flop bet", obs.fold_to_flop_bet_hit, obs.fold_to_flop_bet_n, ref.fold_to_flop_bet_hit, ref.fold_to_flop_bet_n),
        ("Fold to turn bet", obs.fold_to_turn_bet_hit, obs.fold_to_turn_bet_n, ref.fold_to_turn_bet_hit, ref.fold_to_turn_bet_n),
        ("Fold to river bet", obs.fold_to_river_bet_hit, obs.fold_to_river_bet_n, ref.fold_to_river_bet_hit, ref.fold_to_river_bet_n),
        ("Showdown% (all hands)", obs.showdowns, obs.hands, ref.showdowns, ref.hands),
        ("WTSD% (saw flop)", obs.showdowns, obs.saw_flop, ref.showdowns, ref.saw_flop),
    ]
    lines = [
        f"### {title}",
        "",
        f"| Metric | {obs_label} | {ref_label} | Delta (pp) |",
        "|---|---:|---:|---:|",
    ]
    for name, oh, on, rh, rn in metrics:
        op = 100.0 * oh / on if on > 0 else float("nan")
        rp = 100.0 * rh / rn if rn > 0 else float("nan")
        delta = f"{op - rp:+.1f}" if on > 0 and rn > 0 else "n/a"
        lines.append(
            f"| {name} | {fmt_pct(oh, on)} ({oh:,}/{on:,}) | {fmt_pct(rh, rn)} ({rh:,}/{rn:,}) | {delta} |"
        )
    lines.append("")
    return lines


def build_report(
    datasets: list[DatasetStats],
    fit_text: str | None,
    sim_stats: DatasetStats | None,
) -> str:
    now = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    lines = [
        "# Real-Field Calibration Report (TKT-0150)",
        "",
        f"Generated: {now} by `tools/calibration_report.py` (stdlib-only, read-only).",
        "",
        "## Datasets",
        "",
        "| Dataset | Files | Raw lines | Unique parsed hands | Dedup skipped | No-`deal` skipped | Flop% (hands) | Showdown% (hands) | Field players | Our bots |",
        "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
    ]
    all_ds = list(datasets)
    if sim_stats is not None:
        all_ds.append(sim_stats)
    for ds in all_ds:
        valid = ds.parsed_hands - ds.no_deal_skipped
        lines.append(
            f"| {ds.label} | {len(ds.files)} | {ds.raw_lines:,} | {ds.parsed_hands:,} | {ds.dedup_skipped:,} | {ds.no_deal_skipped:,} | {fmt_pct(ds.hands_with_flop, valid)} | {fmt_pct(ds.hands_with_showdown, valid)} | {len(ds.unique_field_players):,} | {len(ds.unique_our_players):,} |"
        )
    lines.append("")

    if fit_text is not None:
        fit_rows = parse_fit_output(fit_text)
        lines.extend(
            [
                "## Model vs Observed Field (`svan.sim.fit` on unseen holdout)",
                "",
                "Direct comparison of the pinned policy net's predicted action frequencies (`simulated`) against real observed opponent actions (`seen`) on unseen hands (opponent bots only; our bots excluded).",
                "",
            ]
        )
        if fit_rows:
            cur = None
            for row in fit_rows:
                if row["section"] != cur:
                    if cur is not None:
                        lines.append("")
                    cur = row["section"]
                    lines.extend(
                        [
                            f"### {cur}",
                            "",
                            "| Habit | Seen | Simulated | Gap (pp) | 95% margin (pp) | N | Verdict |",
                            "|---|---:|---:|---:|---:|---:|---|",
                        ]
                    )
                lines.append(
                    f"| {row['metric']} | {row['seen']}% | {row['simulated']}% | {row['gap']} | ±{row['error']} | {row['n']} | {row['verdict']} |"
                )
            lines.append("")
        else:
            lines.extend(["```", fit_text.strip(), "```", ""])

    if sim_stats is not None and datasets:
        lines.extend(
            render_comparison_table(
                f"Observed ({datasets[0].label}) vs Simulated ({sim_stats.label}) — Field Opponents",
                datasets[0].field,
                sim_stats.field,
                datasets[0].label,
                sim_stats.label,
            )
        )
    elif len(datasets) >= 2:
        lines.extend(
            render_comparison_table(
                f"Field Shift: {datasets[0].label} vs {datasets[1].label} — Field Opponents",
                datasets[0].field,
                datasets[1].field,
                datasets[0].label,
                datasets[1].label,
            )
        )
        lines.extend(
            render_comparison_table(
                f"Our Bots: {datasets[0].label} vs {datasets[1].label}",
                datasets[0].ours,
                datasets[1].ours,
                datasets[0].label,
                datasets[1].label,
            )
        )

    for ds in all_ds:
        lines.extend([f"## {ds.label}", ""])
        lines.extend(render_counter_table(f"Field opponents ({ds.label})", ds.field))
        lines.extend(render_counter_table(f"Our bots ({ds.label})", ds.ours))
        lines.extend(render_street_table(ds))

    lines.extend(
        [
            "## Methodology Notes",
            "",
            "- Our bots are excluded from **Field opponents** using the same rules as `svan.sim.train.ours` (`v14*`, `svanbot*`, `svanar`, `svanism`, `sursvan`, `suragunnar`).",
            "- Hands without a `deal` object (legacy early records in `data/hands.jsonl`) cannot identify seat stacks/posts reliably and are counted in **No-`deal` skipped**.",
            "- Multiple bot files (e.g. `hands-*.jsonl`) are deduplicated by non-empty `id` (note: live records without an `id` field are counted per file; this is visible in `dedup_skipped = 0`).",
            "- Action code `a` (all-in in legacy records) is normalized to `r` (raise/bet).",
            "- Forced actions (`forced` array indices) are excluded from voluntary decision statistics.",
            "- **Showdown%** is reported both as share of all player-hands reaching showdown (`sd` contains the seat and `len(sd) >= 2`) and as **WTSD%** (share of player-hands seeing the flop that reach showdown).",
            "",
        ]
    )
    return "\n".join(lines)


def main() -> int:
    ap = argparse.ArgumentParser(description="Compute real-field V15 calibration report.")
    ap.add_argument("--live-glob", action="append", default=[], help="Glob for live hands-*.jsonl files.")
    ap.add_argument("--baseline", action="append", default=[], help="Baseline hands JSONL file(s) (e.g. data/hands.jsonl).")
    ap.add_argument("--sim-hands", default=None, help="Optional simulated hands JSONL file for direct comparison.")
    ap.add_argument("--fit-output", default=None, help="Optional file containing stdout of `svan.sim.fit.main`.")
    ap.add_argument("--out", default=None, help="Write markdown report to this path (default: stdout).")
    args = ap.parse_args()

    live_paths: list[str] = []
    for pat in args.live_glob:
        live_paths.extend(glob.glob(pat))

    datasets: list[DatasetStats] = []
    if live_paths:
        datasets.append(load_dataset("Live hands", live_paths))
    if args.baseline:
        datasets.append(load_dataset("Baseline archive", args.baseline))
    if not datasets and not args.sim_hands and not args.fit_output:
        ap.error("Provide at least one of --live-glob, --baseline, --sim-hands, or --fit-output.")

    sim_stats = load_dataset("Simulated hands", [args.sim_hands]) if args.sim_hands else None
    fit_text = Path(args.fit_output).read_text(encoding="utf-8") if args.fit_output else None

    report = build_report(datasets, fit_text, sim_stats)
    if args.out:
        out_path = Path(args.out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(report, encoding="utf-8")
        print(f"Wrote {out_path} ({len(report)} bytes)")
    else:
        sys.stdout.write(report)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
