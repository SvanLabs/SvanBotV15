#!/usr/bin/env python3
"""Read-only operator panel data, from the decision logs.

For each bot, over a time window ending at the newest line in the logs: how many decisions, the
latest decision time and version, decision latency p50 / p95 / p99 (ms), and the turns played
without thinking ("safe" lines) with their reasons. Writes JSON to stdout. It reads only; it never
writes to the logs, the bot or the venue, and has no control.

Usage:
  python3 tools/ops_panel.py <data-dir> [--window-min N] [--now-ms MS]

Native Blood equivalent: `blood run --release svan.sim.ops.main -- <data-dir> [--window-min N] [--now-ms MS]`.

--now-ms defaults to the newest "at" in the logs, so a copy of old logs still gives a window.
Nothing here says what a good latency is: that number belongs to the owner's budget.
"""
import glob
import json
import os
import sys
from collections import Counter

DEFAULT_WINDOW_MIN = 60


def read_lines(path):
    """Yield decoded JSON lines; a line cut short by a crash is skipped, not fatal."""
    with open(path) as f:
        for line in f:
            try:
                yield json.loads(line)
            except json.JSONDecodeError:
                continue


def percentile(sorted_vals, pct):
    """Nearest-rank percentile of an already sorted list; None when empty."""
    if not sorted_vals:
        return None
    rank = max(1, -(-pct * len(sorted_vals) // 100))
    return sorted_vals[int(rank) - 1]


def bot_name(path):
    return os.path.basename(path)[len("decisions-"):-len(".jsonl")]


def newest_at(paths):
    newest = 0
    for path in paths:
        for rec in read_lines(path):
            newest = max(newest, rec.get("at", 0))
    return newest


def bot_panel(path, since_ms, now_ms):
    """Numbers for one bot's log over (since_ms, now_ms]."""
    latencies = []
    safe_reasons = Counter()
    decisions = 0
    last_at = 0
    last_version = None
    for rec in read_lines(path):
        at = rec.get("at", 0)
        if at > last_at:
            last_at = at
            last_version = rec.get("v", last_version)
        if not (since_ms < at <= now_ms):
            continue
        if "safe" in rec:
            safe_reasons[rec["safe"]] += 1
        elif "ms" in rec:
            # A thought decision: the client writes thought ms on every such line, and the
            # website keeper counts the same lines in Blood. Counting "think" instead would
            # miss a decision whose think object happens to be empty.
            decisions += 1
            latencies.append(rec.get("ms", 0))
    latencies.sort()
    return {
        "decisions": decisions,
        "latency_ms": {
            "p50": percentile(latencies, 50),
            "p95": percentile(latencies, 95),
            "p99": percentile(latencies, 99),
        },
        "safe_turns": sum(safe_reasons.values()),
        "safe_reasons": dict(safe_reasons.most_common()),
        "last_decision_at": last_at or None,
        "version": last_version,
    }


def panel(data_dir, window_min, now_ms=None):
    paths = sorted(glob.glob(os.path.join(data_dir, "decisions-*.jsonl")))
    now = now_ms if now_ms is not None else newest_at(paths)
    since = now - window_min * 60_000
    bots = {bot_name(p): bot_panel(p, since, now) for p in paths}
    return {"now_ms": now, "window_min": window_min, "bots": bots}


def parse_args(argv):
    window = DEFAULT_WINDOW_MIN
    now_ms = None
    i = 2
    while i < len(argv):
        flag = argv[i]
        if flag in ("--window-min", "--now-ms"):
            if i + 1 >= len(argv):
                raise SystemExit(f"ops_panel.py: {flag} needs a value")
            try:
                value = int(argv[i + 1])
            except ValueError:
                raise SystemExit(f"ops_panel.py: {flag} needs an integer, got {argv[i + 1]!r}")
            if flag == "--window-min":
                window = value
            else:
                now_ms = value
            i += 2
        else:
            raise SystemExit(f"ops_panel.py: unknown option {flag}")
    return window, now_ms


def main(argv):
    if len(argv) > 1 and argv[1] in ("-h", "--help"):
        print(__doc__)
        return 0
    if len(argv) < 2:
        print(__doc__)
        return 2
    window, now_ms = parse_args(argv)
    json.dump(panel(argv[1], window, now_ms), sys.stdout, indent=2, sort_keys=True)
    print()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
