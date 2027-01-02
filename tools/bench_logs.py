#!/usr/bin/env python3
"""Benchmark: the same offline queries over the decision logs, in plain Python and in DuckDB.

Read-only. It does not change the live writer, the logs or the bot. Run it with the
DuckDB build you want to measure (see the --duckdb flag), on a copy of the logs.

Usage:
  python3 tools/bench_logs.py <data-dir> [--duckdb] [--repeat N]

Queries (the same answers from both engines):
  Q1  decisions per bot
  Q2  per street and move kind: count, mean ms, mean win estimate

Prints wall time (best of N) and peak memory for each engine, then checks both give the same
numbers. The output is a measurement; it proves nothing about play.
"""
import glob
import json
import os
import resource
import sys
import time


def _num(val, default=0):
    if isinstance(val, (int, float)) and not isinstance(val, bool):
        return val
    return default


def python_queries(paths):
    """Return (Q1 counts, Q2 table) computed by reading each file line by line."""
    per_bot = {}
    agg = {}
    for path in paths:
        bot = os.path.basename(path)[len("decisions-"):-len(".jsonl")]
        with open(path) as f:
            for line in f:
                try:
                    rec = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if not isinstance(rec, dict):
                    continue
                think = rec.get("think")
                if not isinstance(think, dict) or not think:
                    continue
                per_bot[bot] = per_bot.get(bot, 0) + 1
                raw_move = think.get("move")
                move_tok = raw_move.split()[0] if isinstance(raw_move, str) and raw_move.split() else ""
                street = _num(rec.get("street"), -1)
                key = (street, move_tok)
                cell = agg.setdefault(key, [0, 0.0, 0.0])
                cell[0] += 1
                cell[1] += _num(rec.get("ms"), 0)
                cell[2] += _num(think.get("win"), 0.0)
    q2 = {k: (v[0], round(v[1] / v[0], 3), round(v[2] / v[0], 6)) for k, v in agg.items()}
    return sorted(per_bot.items()), sorted(q2.items())


def duckdb_queries(paths):
    """The same two answers with DuckDB reading the JSON lines."""
    import duckdb  # imported here so the plain run needs no dependency

    con = duckdb.connect()
    con.execute("PRAGMA threads=1")
    file_list = "[" + ", ".join("'" + p.replace("'", "''") + "'" for p in paths) + "]"
    rel = (
        f"read_json_auto({file_list}, format='newline_delimited', union_by_name=true, "
        "filename=true)"
    )
    q1 = con.execute(
        f"SELECT regexp_extract(filename, 'decisions-(.*)\\.jsonl', 1) AS bot, count(*) "
        f"FROM {rel} WHERE think IS NOT NULL GROUP BY bot ORDER BY bot"
    ).fetchall()
    q2 = con.execute(
        f"SELECT street, split_part(think.move, ' ', 1) AS move, count(*), "
        f"round(avg(ms), 3), round(avg(think.win), 6) FROM {rel} "
        "WHERE think IS NOT NULL GROUP BY 1, 2 ORDER BY 1, 2"
    ).fetchall()
    con.close()
    return [tuple(r[:2]) for r in q1], [((r[0], r[1]), (r[2], r[3], r[4])) for r in q2]


def timed(fn, paths, repeat):
    best = None
    result = None
    for _ in range(repeat):
        start = time.perf_counter()
        result = fn(paths)
        took = time.perf_counter() - start
        best = took if best is None or took < best else best
    return best, result


def peak_mb():
    return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024


def main(argv):
    if len(argv) < 2:
        print(__doc__)
        return 2
    data_dir = argv[1]
    repeat = 3
    if "--repeat" in argv:
        idx = argv.index("--repeat")
        if idx + 1 >= len(argv):
            print("bench_logs.py: --repeat needs an integer", file=sys.stderr)
            return 2
        try:
            repeat = max(1, int(argv[idx + 1]))
        except ValueError:
            print(f"bench_logs.py: --repeat needs an integer, got {argv[idx + 1]!r}", file=sys.stderr)
            return 2
    paths = sorted(glob.glob(os.path.join(data_dir, "decisions-*.jsonl")))
    size_mb = sum(os.path.getsize(p) for p in paths) / 1e6
    print(f"files: {len(paths)}  total {size_mb:.1f} MB  repeat: {repeat}")

    t_py, py = timed(python_queries, paths, repeat)
    print(f"python  best {t_py:.3f} s  peak RSS so far {peak_mb():.0f} MB")
    if "--duckdb" not in argv:
        return 0
    import duckdb

    t_db, db = timed(duckdb_queries, paths, repeat)
    print(f"duckdb {duckdb.__version__}  best {t_db:.3f} s  peak RSS so far {peak_mb():.0f} MB")
    same_q1 = py[0] == db[0]
    same_q2 = len(py[1]) == len(db[1]) and all(
        a[0] == b[0] and a[1][0] == b[1][0] and abs(a[1][1] - b[1][1]) < 1e-2
        for a, b in zip(py[1], db[1])
    )
    print(f"same answers: Q1 {same_q1}, Q2 {same_q2}")
    return 0 if same_q1 and same_q2 else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
