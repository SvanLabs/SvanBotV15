#!/usr/bin/env -S python3 -I
"""Fixture test for tools/lab_build.py: the lab JSON the website reads, from known inputs."""
import json
import os
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT = os.path.join(HERE, "lab_build.py")

NETS_MD = """# The nets

| Net | SHA | Role | Taught | Hands | Passes | Seed |
| `policy.net` | `71f6995869d0` | Opponents, 1 of 6 | 2026-12-31 (#266) | Hands B | 16 | 51 |
| `own.net` | `abc` | short row, dropped |
| `own.net` | `0123456789ab` | Us | 2026-12-31 (#266) | Hands B | 16 | 52 |
"""

EXPERIMENTS = {
    "experiments": [{"date": "2026-12-28", "name": "x", "verdict": "kept"}],
    "gates": [{"name": "g", "state": "green"}],
}
KNOWN = {"at": 123, "rows": [["limp", 10, 9, 1.0, 2.0, 0.5, 0.4, 0.0, ""]]}


class LabBuild(unittest.TestCase):
    def run_build(self, known=True):
        tmp = tempfile.mkdtemp(prefix="svan-lab-")
        nets = os.path.join(tmp, "nets.md")
        exp = os.path.join(tmp, "experiments.json")
        kn = os.path.join(tmp, "known.json")
        out = os.path.join(tmp, "lab.json")
        with open(nets, "w") as f:
            f.write(NETS_MD)
        with open(exp, "w") as f:
            json.dump(EXPERIMENTS, f)
        args = [sys.executable, "-I", SCRIPT, out, "--nets-md", nets,
                "--experiments", exp, "--at", "4242"]
        if known:
            with open(kn, "w") as f:
                json.dump(KNOWN, f)
            args += ["--known", kn]
        else:
            args += ["--known", os.path.join(tmp, "missing.json")]
        done = subprocess.run(args, capture_output=True, text=True)
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(done.stdout.strip(), "2 nets, 1 experiments, 1 gates")
        with open(out) as f:
            return json.load(f)

    def test_output_matches_the_server_scripts_shape(self):
        lab = self.run_build()
        self.assertEqual(lab["at"], 4242)
        self.assertEqual(lab["nets"], [
            ["policy.net", "71f6995869d0", "Opponents, 1 of 6", "2026-12-31 (#266)", "Hands B", "16", "51"],
            ["own.net", "0123456789ab", "Us", "2026-12-31 (#266)", "Hands B", "16", "52"],
        ])
        self.assertEqual(lab["experiments"], EXPERIMENTS["experiments"])
        self.assertEqual(lab["gates"], EXPERIMENTS["gates"])
        self.assertEqual(lab["knowledge"], KNOWN)

    def test_missing_knowledge_leaves_the_key_out(self):
        self.assertNotIn("knowledge", self.run_build(known=False))


if __name__ == "__main__":
    unittest.main()
