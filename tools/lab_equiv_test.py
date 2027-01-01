#!/usr/bin/env -S python3 -I
"""Equivalence test: `svan.sim.lab` (Blood) against `tools/lab_build.py` (TKT-0232).

The Python script stays as the independent twin. Both are run on the same fixture inputs with
the same pinned `--at`, and the written lab JSON must be parsed-equal (plus the same stdout
summary and 0644 mode). When the live registry and knowledge files exist on the server, both
are also run on them with `--at` pinned and compared the same way. Run with the built binary
path as argv[1] (default `target/v-lab`, built by tools/validate.sh).
"""
import json
import os
import stat
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
ORACLE = os.path.join(HERE, "lab_build.py")
HOME = os.path.expanduser("~")

NETS_MD = """# The nets

| Net | SHA | Role | Taught | Hands | Passes | Seed |
| `policy.net` | `71f6995869d0` | Opponents, 1 of 6 | 2026-12-31 (#266) | Hands B | 16 | 51 |
| `own.net` | `abc` | short row, dropped |
| `own.net` | `0123456789ab` | Us | 2026-12-31 (#266) | Hands B | 16 | 52 |
| `bad name.net` | `x` | 1 | 2 | 3 | 4 | 5 |
`no leading pipe.net` | `x` | 1 | 2 | 3 | 4 | 5 |
| `policy-2.net` | `  pad  ` |   role  |  d  |  h  |  1  |  2  |
| `wide.net` | 1 | 2 | 3 | 4 | 5 | 6 | 7 |
"""

EXPERIMENTS = {
    "experiments": [
        {"date": "2026-12-28", "name": "x", "verdict": "kept", "gap": 1.0, "ok": True, "why": None},
        {"name": "unicode \u00b1 \u2014 \u00e9", "nested": {"rows": [1, 2.5, -3, ""]}},
    ],
    "gates": [{"name": "g", "state": "green", "why": "1.0 vs 1"}],
    "extra": {"empty": [], "obj": {}, "esc": "a\"b\\c\n"},
}
KNOWN = {"at": 123, "decisions": 5, "rows": [["limp", 10, 9, 1.0, 2.0, 0.5, 0.4, 0.0, ""]]}


class LabEquiv(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.binary = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "target", "v-lab")
        if not os.path.exists(cls.binary):
            raise unittest.SkipTest(f"no built lab binary at {cls.binary} (validate.sh builds v-lab)")
        cls.dir = tempfile.mkdtemp(prefix="svan-lab-")

    def run_pair(self, name, nets_md=NETS_MD, experiments=EXPERIMENTS, known=True, at="4242"):
        tmp = os.path.join(self.dir, name)
        os.makedirs(tmp, exist_ok=True)
        nets = os.path.join(tmp, "nets.md")
        exp = os.path.join(tmp, "experiments.json")
        kn = os.path.join(tmp, "known.json")
        with open(nets, "w", encoding="utf-8") as f:
            f.write(nets_md)
        if experiments is not None:
            with open(exp, "w", encoding="utf-8") as f:
                if isinstance(experiments, str):
                    f.write(experiments)
                else:
                    json.dump(experiments, f)
        if known is True:
            with open(kn, "w", encoding="utf-8") as f:
                json.dump(KNOWN, f)
        elif isinstance(known, str):
            with open(kn, "w", encoding="utf-8") as f:
                f.write(known)
        args = [nets, exp, kn, at]
        outs = []
        for tag, cmd0 in [("py", [sys.executable, "-I", ORACLE]), ("blood", [self.binary])]:
            out = os.path.join(tmp, f"lab-{tag}.json")
            cmd = cmd0 + [out, "--nets-md", args[0], "--experiments", args[1], "--known", args[2], "--at", args[3]]
            done = subprocess.run(cmd, capture_output=True, text=True)
            self.assertEqual(done.returncode, 0, f"{name} {tag}: {done.stderr}")
            outs.append((done, out))
        (want, want_out), (got, got_out) = outs
        self.assertEqual(got.stdout, want.stdout, f"{name}: stdout differs")
        self.assertEqual(stat.S_IMODE(os.stat(got_out).st_mode), 0o644, f"{name}: mode")
        self.assertEqual(stat.S_IMODE(os.stat(want_out).st_mode), 0o644, f"{name}: oracle mode")
        self.assertFalse(os.path.exists(got_out + ".tmp"), f"{name}: temp left behind")
        with open(want_out, encoding="utf-8") as f:
            want_json = json.load(f)
        with open(got_out, encoding="utf-8") as f:
            got_json = json.load(f)
        self.assertEqual(got_json, want_json, f"{name}: Blood and Python lab JSON differ")
        return got_json

    def test_fixture_with_knowledge(self):
        lab = self.run_pair("with_known")
        self.assertEqual(lab["at"], 4242)
        self.assertEqual(lab["knowledge"], KNOWN)
        self.assertEqual(lab["nets"], [
            ["policy.net", "71f6995869d0", "Opponents, 1 of 6", "2026-12-31 (#266)", "Hands B", "16", "51"],
            ["own.net", "0123456789ab", "Us", "2026-12-31 (#266)", "Hands B", "16", "52"],
            ["policy-2.net", "  pad  ", "role", "d", "h", "1", "2"],
        ])
        self.assertEqual(lab["experiments"], EXPERIMENTS["experiments"])
        self.assertEqual(lab["gates"], EXPERIMENTS["gates"])
        self.assertEqual(lab["extra"], EXPERIMENTS["extra"])

    def test_missing_knowledge_leaves_the_key_out(self):
        self.assertNotIn("knowledge", self.run_pair("missing_known", known=False))

    def test_damaged_knowledge_is_ignored(self):
        self.assertNotIn("knowledge", self.run_pair("broken_known", known="{broken"))
        # Any valid JSON value is accepted, as json.load does.
        self.assertEqual(self.run_pair("list_known", known="[1,2]")["knowledge"], [1, 2])
        self.assertEqual(self.run_pair("scalar_known", known="7")["knowledge"], 7)

    def test_registry_knowledge_is_kept_or_replaced(self):
        plan = {"experiments": [], "gates": [], "knowledge": {"old": True}}
        kept = self.run_pair("kept_knowledge", experiments=plan, known="{broken")
        self.assertEqual(kept["knowledge"], {"old": True})
        replaced = self.run_pair("replaced_knowledge", experiments=plan, known=True)
        self.assertEqual(replaced["knowledge"], KNOWN)

    def test_optional_opponent_v2_payload_matches_oracle(self):
        tmp = os.path.join(self.dir, "opp_v2")
        os.makedirs(tmp, exist_ok=True)
        nets = os.path.join(tmp, "nets.md")
        exp = os.path.join(tmp, "experiments.json")
        kn = os.path.join(tmp, "known.json")
        opp = os.path.join(tmp, "opp.json")
        with open(nets, "w", encoding="utf-8") as f:
            f.write(NETS_MD)
        with open(exp, "w", encoding="utf-8") as f:
            json.dump(EXPERIMENTS, f)
        with open(kn, "w", encoding="utf-8") as f:
            json.dump(KNOWN, f)
        payload = {"kind": "opp_bench_predict", "decisions": 4361, "opp_v2": {"ece": 0.0072, "log_loss": 0.6229}, "archetypes": {"tight_reg": 17, "loose_station": 19}}
        with open(opp, "w", encoding="utf-8") as f:
            json.dump(payload, f)
        out_py = os.path.join(tmp, "py.json")
        out_bl = os.path.join(tmp, "bl.json")
        for cmd0, outp in [([sys.executable, "-I", ORACLE], out_py), ([self.binary], out_bl)]:
            done = subprocess.run(cmd0 + [outp, "--nets-md", nets, "--experiments", exp, "--known", kn, "--opp", opp, "--at", "9999"], capture_output=True, text=True)
            self.assertEqual(done.returncode, 0, done.stderr)
        with open(out_bl, encoding="utf-8") as fb, open(out_py, encoding="utf-8") as fp:
            got_bl = json.load(fb)
            got_py = json.load(fp)
        self.assertEqual(got_bl, got_py)
        self.assertEqual(got_bl["opponent_v2"], payload)

    def test_empty_inputs(self):
        lab = self.run_pair("empty", nets_md="", experiments={"experiments": [], "gates": []}, known=False)
        self.assertEqual(lab["nets"], [])
        self.assertEqual(lab["experiments"], [])
        self.assertEqual(lab["gates"], [])

    def test_live_inputs_parsed_equal(self):
        nets = os.path.join(ROOT, "docs", "nets.md")
        exp = os.path.join(HOME, "brain", "v15-repo-docs", "plan", "experiments.json")
        kn = os.path.join(HOME, "reports", "known.json")
        if not (os.path.exists(exp) and os.path.exists(kn)):
            self.skipTest("live registry/knowledge not present on this machine")
        tmp = os.path.join(self.dir, "live")
        os.makedirs(tmp, exist_ok=True)
        outs = []
        for tag, cmd0 in [("py", [sys.executable, "-I", ORACLE]), ("blood", [self.binary])]:
            out = os.path.join(tmp, f"lab-{tag}.json")
            cmd = cmd0 + [out, "--nets-md", nets, "--experiments", exp, "--known", kn, "--at", "1798788950310"]
            done = subprocess.run(cmd, capture_output=True, text=True)
            self.assertEqual(done.returncode, 0, f"live {tag}: {done.stderr}")
            outs.append((done, out))
        (want, want_out), (got, got_out) = outs
        self.assertEqual(got.stdout, want.stdout)
        with open(want_out, encoding="utf-8") as f:
            want_json = json.load(f)
        with open(got_out, encoding="utf-8") as f:
            got_json = json.load(f)
        self.assertEqual(got_json, want_json)
        self.assertEqual(len(got_json["nets"]), len(want_json["nets"]))
        self.assertGreater(len(got_json["nets"]), 0)
        self.assertIn("knowledge", got_json)


if __name__ == "__main__":
    unittest.main(argv=[sys.argv[0]])
