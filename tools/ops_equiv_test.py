#!/usr/bin/env -S python3 -I
"""Equivalence test: `svan.sim.ops` (Blood) against `tools/ops_panel.py` on fixture logs.

The Blood panel is the one the keeper mirrors; this Python tool stays as the independent
twin (TKT-0220). Fixture lines are bot-shaped: a thought line carries `ms`, a safe line
carries `safe`, `v` is a string when present. Run with the built binary path as argv[1]
(default `target/v-ops`, built by tools/validate.sh).
"""
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)

ALPHA = """{"at":1000,"ms":999,"v":"old"}
{"at":9000000,"ms":20,"v":"abc"}
{"at":9500000,"safe":"no cards","v":"abc"}
{"at":10000000,"ms":60,"v":"xyz"}
{broken
{"at":9900000,"ms":0,"v":"xyz"}
{"at":10000001,"ms":5,"v":""}
"""
BETA = """{"at":8000000,"safe":"lag","v":"b1"}
{"at":9000000,"ms":100,"v":"b1"}
{"at":9100000,"ms":50}
{"at":null,"ms":null,"v":null}
{"at":"bad","ms":"oops","v":123}
"""


def load_ops_panel():
    spec = importlib.util.spec_from_file_location("ops_panel", os.path.join(HERE, "ops_panel.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class OpsEquiv(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.binary = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "target", "v-ops")
        if not os.path.exists(cls.binary):
            raise unittest.SkipTest(f"no built ops binary at {cls.binary} (validate.sh builds v-ops)")
        cls.panel_fn = staticmethod(load_ops_panel().panel)
        cls.dir = tempfile.mkdtemp(prefix="svan-ops-")
        for name, text in [("decisions-Alpha.jsonl", ALPHA), ("decisions-Beta.jsonl", BETA),
                           ("decisions-Gamma.jsonl", "{broken\nnot json\n"), ("decisions-Empty.jsonl", "")]:
            with open(os.path.join(cls.dir, name), "w") as f:
                f.write(text)

    def blood(self, *extra):
        done = subprocess.run([self.binary, self.dir, *extra], capture_output=True, text=True)
        self.assertEqual(done.returncode, 0, done.stderr)
        return json.loads(done.stdout)

    def test_default_window_matches(self):
        self.assertEqual(self.blood(), self.panel_fn(self.dir, 60))

    def test_explicit_window_and_now_match(self):
        self.assertEqual(self.blood("--window-min", "1", "--now-ms", "9500000"),
                         self.panel_fn(self.dir, 1, 9500000))

    def test_schema_shape(self):
        got = self.blood()
        self.assertEqual(set(got), {"bots", "now_ms", "window_min"})
        for bot in got["bots"].values():
            self.assertEqual(set(bot), {"decisions", "last_decision_at", "latency_ms",
                                        "safe_reasons", "safe_turns", "version"})
            self.assertEqual(set(bot["latency_ms"]), {"p50", "p95", "p99"})


if __name__ == "__main__":
    unittest.main(argv=[sys.argv[0]])
