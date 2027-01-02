#!/usr/bin/env -S python3 -I
"""Regression tests for TKT-0346:
- Championship frozen-card identity binding (canonical path + deck hash) & flock concurrency
- play_check.sh per-field disjoint seed offsets
- Multiplicity-adjusted Holm/BH reporting and known-vector stats checks
"""
import io
import json
import math
import multiprocessing
import os
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stdout

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import championship as champ  # noqa: E402
import experiment as exp_mod  # noqa: E402


def _freeze_worker(args):
    name, log_path, ledger_path = args
    return champ.freeze(name, log_path, ledger=ledger_path)


class SimGateStatsTest(unittest.TestCase):
    def test_same_basename_in_other_dir_cannot_replay_frozen_seed(self):
        with tempfile.TemporaryDirectory() as d:
            ledger = os.path.join(d, "frozen.md")
            dir_a = os.path.join(d, "dir_a")
            dir_b = os.path.join(d, "dir_b")
            os.makedirs(dir_a)
            os.makedirs(dir_b)
            log_a = os.path.join(dir_a, "champ.log")
            log_b = os.path.join(dir_b, "champ.log")
            # Pre-create log_b to simulate an attacker/second checkout with an existing same-named log.
            open(log_b, "w").close()

            self.assertTrue(champ.freeze("frozen-test-1", log_a, ledger=ledger))
            # Same exact canonical log resumes cleanly.
            self.assertTrue(champ.freeze("frozen-test-1", log_a, ledger=ledger))
            # Same basename in another directory MUST be rejected.
            self.assertFalse(champ.freeze("frozen-test-1", log_b, ledger=ledger))
            # Manifest hash mismatch on same path MUST also be rejected.
            self.assertFalse(champ.freeze("frozen-test-1", log_a, ledger=ledger, manifest_hash="other"))

    def test_legacy_three_column_ledger_row_refuses_replay(self):
        with tempfile.TemporaryDirectory() as d:
            ledger = os.path.join(d, "frozen.md")
            log = os.path.join(d, "frozen.log")
            open(log, "w").close()
            with open(ledger, "w") as f:
                f.write("| Name | First card (UTC) | Log |\n|---|---|---|\n| frozen-1 | 2026-12-28 12:28 | frozen.log |\n")
            self.assertFalse(champ.freeze("frozen-1", log, ledger=ledger))
            # Compatible with experiment.check_frozen
            self.assertEqual(exp_mod.frozen_names(ledger), ["frozen-1"])

    def test_concurrent_freeze_produces_single_winner_and_single_row(self):
        with tempfile.TemporaryDirectory() as d:
            ledger = os.path.join(d, "frozen.md")
            jobs = []
            for i in range(8):
                sub = os.path.join(d, f"w{i}")
                os.makedirs(sub)
                jobs.append(("frozen-race", os.path.join(sub, "same.log"), ledger))
            ctx = multiprocessing.get_context("spawn")
            with ctx.Pool(8) as pool:
                results = pool.map(_freeze_worker, jobs)
            self.assertEqual(sum(bool(r) for r in results), 1)
            self.assertEqual(exp_mod.frozen_names(ledger), ["frozen-race"])

    def test_play_check_multi_field_seeds_are_disjoint(self):
        script = os.path.join(HERE, "play_check.sh")
        # Extract and evaluate part_seed for 2 runs x 3 fields x 6 parts (tables=6000)
        cmd = (
            "set -euo pipefail; "
            "name=demo; parts=6; tables=6000; fields='m1 m2 m3'; "
            "from=$((1000000 + $(printf %s \"$name\" | cksum | cut -d' ' -f1) % 4000 * 1000000)); "
            "read -r -a field_list <<<\"$fields\"; field_count=${#field_list[@]}; "
            "field_stride=$(( parts * tables > 100000 ? parts * tables : 100000 )); "
            "run_stride=$(( field_count * field_stride > 500000 ? field_count * field_stride : 500000 )); "
            "eval \"$(sed -n '/^part_seed()/,/^}/p' " + script + ")\"; "
            "for r in 1 2; do for k in 0 1 2; do for p in 0 1 2 3 4 5; do part_seed $r $k $p; done; done; done"
        )
        res = subprocess.run(["bash", "-c", cmd], capture_output=True, text=True, check=True)
        seeds = [int(x) for x in res.stdout.split()]
        self.assertEqual(len(seeds), 36)
        intervals = sorted((s, s + 6000) for s in seeds)
        for (_, prev_end), (cur_start, _) in zip(intervals, intervals[1:]):
            self.assertGreaterEqual(cur_start, prev_end, "multi-field seed streams overlap")

    def test_championship_report_surfaces_multiplicity_and_oracle_stats(self):
        # Independent oracle check on rate_stat: sets of 100 hands with totals [10, 20, 30, 40]
        mean, half, se, k = champ.rate_stat([(10.0, 100), (20.0, 100), (30.0, 100), (40.0, 100)])
        self.assertEqual(k, 4)
        self.assertAlmostEqual(mean, 25.0, places=6)
        # sample std of [10,20,30,40] is sqrt(500/3); SE = sqrt(500/3)/2 = sqrt(125/3)
        expected_se = math.sqrt(125.0 / 3.0)
        self.assertAlmostEqual(se, expected_se, places=5)
        # t_{0.975, df=3} = 3.182
        self.assertAlmostEqual(half, expected_se * 3.182, delta=0.05)

        # Synthetic championship log with 3 strategies -> report emits Holm/BH multiplicity table
        with tempfile.TemporaryDirectory() as d:
            log = os.path.join(d, "c.jsonl")
            rows = []
            for s in range(4):
                for name, delta in [("new", 10.0), ("old", 0.0), ("alt", -5.0)]:
                    hands = [[0, 100.0, 0, delta + s, {"solid": delta}, 0] for _ in range(6)]
                    rows.append({
                        "name": name, "speed": "quick", "seeds": "dev", "set": s,
                        "kinds": ["solid"] * 6, "hands": hands, "took": [10],
                        "turns": 6, "blind": 0, "illegal": 0,
                    })
            with open(log, "w") as f:
                for r in rows:
                    f.write(json.dumps(r) + "\n")
            buf = io.StringIO()
            with redirect_stdout(buf):
                champ.report([log])
            out = buf.getvalue()
            self.assertIn("Multiplicity-adjusted pairwise summary", out)
            self.assertIn("| Holm | BH q | BH |", out)


if __name__ == "__main__":
    unittest.main()
