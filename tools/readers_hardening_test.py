#!/usr/bin/env -S python3 -I
"""Regression tests for TKT-0344: Python log/analysis readers hardened against null,
non-numeric, truncated JSONL lines, blank lines, empty globs, and base_illegal shadow gates.
"""
import json
import os
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import bench_logs  # noqa: E402
import championship  # noqa: E402
import leak_check  # noqa: E402
import ops_panel  # noqa: E402
import season_sizes  # noqa: E402


class ReadersHardeningTest(unittest.TestCase):
    def test_ops_panel_null_str_truncated_and_empty_glob(self):
        with tempfile.TemporaryDirectory() as d:
            # Empty glob exits 0
            r = subprocess.run([sys.executable, "-I", os.path.join(HERE, "ops_panel.py"), d],
                               capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertEqual(json.loads(r.stdout)["bots"], {})

            # Truncated + null/str/bool numeric fields (coerced at=0 falls outside window when now=10_000_000)
            with open(os.path.join(d, "decisions-BotA.jsonl"), "w") as f:
                f.write('{"at":null,"ms":null,"v":null}\n')
                f.write('{"at":"bad","ms":"oops","v":123}\n')
                f.write('{"at":true,"ms":true}\n')
                f.write('{"at":10000000,"ms":null,"v":"v1"}\n')
                f.write('{"at":10000001,"safe":null,"v":"v1"}\n')
                f.write('{"at":10000002,"ms":25,"v":"v2"}\n')
                f.write('[1,2,3]\n')
                f.write('{"at":10000003,"ms":\n')
            r = subprocess.run([sys.executable, "-I", os.path.join(HERE, "ops_panel.py"), d],
                               capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, r.stderr)
            out = json.loads(r.stdout)
            self.assertEqual(out["now_ms"], 10000002)
            bot = out["bots"]["BotA"]
            self.assertEqual(bot["decisions"], 2)
            self.assertEqual(bot["safe_turns"], 1)
            self.assertEqual(bot["latency_ms"]["p99"], 25)
            self.assertEqual(bot["version"], "v2")

    def test_bench_logs_truncated_null_and_empty_glob(self):
        with tempfile.TemporaryDirectory() as d:
            r = subprocess.run([sys.executable, "-I", os.path.join(HERE, "bench_logs.py"), d, "--repeat", "1"],
                               capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, r.stderr)

            with open(os.path.join(d, "decisions-BotA.jsonl"), "w") as f:
                f.write('{"street":0,"ms":12,"think":{"move":"call","win":0.5}}\n')
                f.write('{"street":"bad","ms":null,"think":{"move":null,"win":"bad"}}\n')
                f.write('{"street":true,"ms":false,"think":"not-a-dict"}\n')
                f.write('not-json-truncated\n')
            r = subprocess.run([sys.executable, "-I", os.path.join(HERE, "bench_logs.py"), d, "--repeat", "1"],
                               capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, r.stderr)
            q1, q2 = bench_logs.python_queries([os.path.join(d, "decisions-BotA.jsonl")])
            self.assertEqual(q1, [("BotA", 2)])
            self.assertEqual(len(q2), 2)

    def test_season_sizes_empty_glob_and_truncated_null_lines(self):
        with tempfile.TemporaryDirectory() as src, tempfile.TemporaryDirectory() as out:
            # Empty source dir exits 0 (no ZeroDivisionError)
            r = subprocess.run([sys.executable, "-I", os.path.join(HERE, "season_sizes.py"), "make", src, out, "10"],
                               capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, r.stderr)

            # Truncated + null/str t + missing decisions log
            with open(os.path.join(src, "hands-BotA.jsonl"), "w") as f:
                f.write('{"id":"h1","t":1000000}\n')
                f.write('{"id":"h2","t":null}\n')
                f.write('{"id":"h3","t":"bad"}\n')
                f.write('{"id":"cut\n')
            r = subprocess.run([sys.executable, "-I", os.path.join(HERE, "season_sizes.py"), "make", src, out, "6"],
                               capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertTrue(os.path.exists(os.path.join(out, "hands-BotA.jsonl")))

    def test_leak_check_truncated_and_empty_think(self):
        with tempfile.TemporaryDirectory() as d:
            hp = os.path.join(d, "hands.jsonl")
            dp = os.path.join(d, "decisions.jsonl")
            hand = {
                "id": "h1", "t": 1000, "bb": 20,
                "deal": {"btn": 0, "seats": [[0, "svanbotv15", 980, 20], [1, "rival", 990, 10]]},
                "b": "", "cuts": [], "a": [[1, "c", 10], [0, "x", 0]], "sd": {}, "won": [1],
            }
            dec = {
                "at": 500, "v": "abc", "hand": "h1", "street": 0, "hole": "2c3d",
                "board": "", "call": 0, "players": 2, "ms": 10,
                "think": {"move": "check", "win": 0.5, "samples": 10, "options": [["check", 0, 0]]},
            }
            with open(hp, "w") as f:
                f.write(json.dumps(hand) + "\n")
                f.write('{"id":"truncated\n')
            with open(dp, "w") as f:
                f.write(json.dumps(dec) + "\n")
                f.write('{"hand":"truncated\n')
            r = subprocess.run([sys.executable, "-I", os.path.join(HERE, "leak_check.py"), "log", hp, dp],
                               capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertIn("PASS", r.stdout)

    def test_championship_blank_lines_and_truncated_log(self):
        with tempfile.TemporaryDirectory() as d:
            tables = os.path.join(d, "tables.txt")
            with open(tables, "w") as f:
                f.write("# comment\n\n   \n100 100 100 100 100 100\n")
            self.assertEqual(championship.stacks(tables), [[100, 100, 100, 100, 100, 100]])

            log = os.path.join(d, "champ.jsonl")
            with open(log, "w") as f:
                f.write('\n{"bad_truncated\n123\n')
            r = subprocess.run([sys.executable, "-I", os.path.join(HERE, "championship.py"), "report", log],
                               capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, r.stderr)


if __name__ == "__main__":
    unittest.main()
