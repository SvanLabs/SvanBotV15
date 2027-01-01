#!/usr/bin/env -S python3 -I
"""Tests for tools/auto_experiment.py using synthetic fixtures and fake stage commands."""
import json
import os
import re
import shlex
import subprocess
import sys
import tempfile
import unittest

TOOLS = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(TOOLS)
TOOL = os.path.join(TOOLS, "auto_experiment.py")

FAKE = r'''
import json, sys, time
spec = json.load(open(sys.argv[1], encoding="utf-8"))
if spec.get("marker"):
    open(spec["marker"], "w", encoding="utf-8").write("ran")
if spec.get("sleep"):
    time.sleep(float(spec["sleep"]))
if spec.get("text"):
    print(spec["text"])
if spec.get("payload") is not None:
    print("RESULT " + json.dumps(spec["payload"]))
sys.exit(int(spec.get("exit", 0)))
'''

TRUTH = {
    "signals": [
        {"id": "raise_underdelivery", "category": "raise", "metric": "promise_gap_bb",
         "value": -281, "ci95": [-347, -215], "samples": 500},
        {"id": "missing_broken_path", "category": "missing_broken",
         "value": -12, "ci95": [-20, -4], "samples": 300},
        {"id": "pocket_pair_bb", "category": "hand_category", "name": "pocket_pair",
         "value": -8.5, "ci95": [-11, -6], "samples": 1000},
    ]
}


def result(bb100=1.3, ci95=(0.2, 2.4), tables=3000, fresh=False, fields=None, verdict=None):
    if fields is None:
        fields = {"overall": {"bb100": bb100, "ci95": list(ci95)}}
    d = {"bb100": bb100, "ci95": list(ci95), "tables": tables, "fresh": fresh, "fields": fields}
    if verdict:
        d["verdict"] = verdict
    return d


class AutoExperimentTest(unittest.TestCase):
    def setUp(self):
        self.tmp_obj = tempfile.TemporaryDirectory()
        self.tmp = self.tmp_obj.name
        self.fake = os.path.join(self.tmp, "fake_stage.py")
        with open(self.fake, "w", encoding="utf-8") as f:
            f.write(FAKE)
        self.truth_path = os.path.join(self.tmp, "truth.json")
        self.knowledge_path = os.path.join(self.tmp, "knowledge.json")
        with open(self.truth_path, "w", encoding="utf-8") as f:
            json.dump(TRUTH, f)
        with open(self.knowledge_path, "w", encoding="utf-8") as f:
            json.dump({"tried": ["missing_broken_path"]}, f)

    def tearDown(self):
        self.tmp_obj.cleanup()

    def tool(self, *args, env=None):
        return subprocess.run([sys.executable, "-I", TOOL, *args],
                              capture_output=True, text=True, cwd=REPO, timeout=60, env=env)

    def propose(self, out, timestamp="2027-01-01T00:00:00Z", commit="abc123"):
        p = self.tool("propose", "--truth", self.truth_path, "--knowledge", self.knowledge_path,
                      "--out", out, "--timestamp", timestamp, "--commit", commit)
        self.assertEqual(p.returncode, 0, p.stderr + p.stdout)
        with open(os.path.join(out, "manifest.json"), encoding="utf-8") as f:
            return json.load(f), p

    def spec_cmd(self, name, spec):
        path = os.path.join(self.tmp, f"{name}.spec.json")
        with open(path, "w", encoding="utf-8") as f:
            json.dump(spec, f)
        return " ".join(shlex.quote(x) for x in (sys.executable, "-I", self.fake, path))

    def manifest(self):
        d = os.path.join(self.tmp, "exp")
        m, _ = self.propose(d)
        return os.path.join(d, "manifest.json")

    def run_exp(self, manifest, train, screen, gate, out_dir, ledger=None):
        os.makedirs(out_dir, exist_ok=True)
        report_path = os.path.join(out_dir, "report.json")
        args = ["run", manifest,
                "--train", self.spec_cmd("train", train),
                "--screen", self.spec_cmd("screen", screen),
                "--gate", self.spec_cmd("gate", gate),
                "--out", report_path]
        if ledger:
            args += ["--ledger", ledger]
        p = self.tool(*args)
        report = None
        if os.path.isfile(report_path):
            with open(report_path, encoding="utf-8") as f:
                report = json.load(f)
        return p, report, report_path

    def ledger(self, path):
        with open(path, encoding="utf-8") as f:
            return [json.loads(l) for l in f if l.strip()]

    def test_propose_deterministic_manifest(self):
        d1 = os.path.join(self.tmp, "p1")
        d2 = os.path.join(self.tmp, "p2")
        m1, _ = self.propose(d1)
        self.propose(d2)
        for name in ("manifest.json", "candidates.json"):
            with open(os.path.join(d1, name), "rb") as f:
                a = f.read()
            with open(os.path.join(d2, name), "rb") as f:
                b = f.read()
            self.assertEqual(a, b, name)
        self.assertIs(m1["requires_pr"], True)
        self.assertEqual(m1["created_at"], "2027-01-01T00:00:00Z")
        self.assertEqual(m1["git_commit"], "abc123")
        self.assertEqual(m1["primary_metric"]["name"], "bb/100")
        self.assertEqual(m1["primary_metric"]["ci"], 0.95)
        self.assertEqual(m1["stage_sizes"]["screen"]["tables"], 3000)
        self.assertEqual(m1["stage_sizes"]["confirm"]["tables"], 10000)
        self.assertIs(m1["stage_sizes"]["confirm"]["fresh"], True)
        self.assertEqual(m1["stop_rules"]["screen"]["min_tables"], 3000)
        self.assertEqual(m1["stop_rules"]["gate"]["min_tables"], 10000)
        self.assertIs(m1["stop_rules"]["gate"]["fresh"], True)
        self.assertEqual(m1["hypothesis"]["id"], "raise_underdelivery")
        self.assertIn("EV_SIZE_ADJUST", m1["candidate_knobs"])
        ranked = [c["hypothesis"]["id"] for c in m1["ranked_candidates"]]
        self.assertEqual(ranked, ["raise_underdelivery", "pocket_pair_bb"])
        self.assertEqual([s["id"] for s in m1["skipped"]], ["missing_broken_path"])

    def test_screen_fail_stops_before_gate(self):
        manifest = self.manifest()
        for label, screen_payload in (
            ("ci_not_above_zero", result(ci95=(-1.0, 2.0), tables=3000)),
            ("field_worse", result(ci95=(0.2, 2.4), tables=3000, fields={
                "overall": {"ci95": [0.2, 2.4]},
                "turn": {"bb100": -1.0, "ci95": [-2.0, -0.1]},
            })),
        ):
            with self.subTest(label=label):
                out = os.path.join(self.tmp, "screen_fail_" + label)
                sm = os.path.join(self.tmp, label + "_screen.marker")
                gm = os.path.join(self.tmp, label + "_gate.marker")
                p, report, _ = self.run_exp(
                    manifest,
                    {"exit": 0, "text": "trained"},
                    {"marker": sm, "payload": screen_payload},
                    {"marker": gm, "payload": result(tables=10000, fresh=True)},
                    out)
                self.assertEqual(p.returncode, 1, p.stderr + p.stdout)
                self.assertTrue(os.path.exists(sm))
                self.assertFalse(os.path.exists(gm), "gate must not run after screen fail")
                self.assertEqual(report["status"], "stopped_at_screen")
                self.assertFalse(report["promoted"])
                self.assertEqual(report["recommendation"], "DO_NOT_PROMOTE")
                self.assertNotIn("gate", report["stages"])
                self.assertFalse(os.path.exists(os.path.join(out, "PROMOTE.md")))
                ledger = self.ledger(report["ledger"])
                stages = [r["stage"] for r in ledger]
                self.assertEqual(stages, ["train", "screen", "decision"])
                self.assertTrue(ledger[0]["passed"])
                self.assertFalse(ledger[1]["passed"])
                self.assertFalse(ledger[-1]["passed"])

    def test_gate_fail_ledger_records_fail(self):
        manifest = self.manifest()
        ledger_path = os.path.join(self.tmp, "shared_ledger.jsonl")
        cases = (
            ("ci_fail", result(ci95=(-0.5, 1.0), tables=10000, fresh=True)),
            ("not_fresh", result(ci95=(0.3, 2.0), tables=10000, fresh=False)),
            ("field_worse", result(ci95=(0.3, 2.0), tables=10000, fresh=True, fields={
                "overall": {"ci95": [0.3, 2.0]},
                "river": {"bb100": -1.0, "ci95": [-1.5, -0.2]},
            })),
        )
        for label, gate_payload in cases:
            with self.subTest(label=label):
                out = os.path.join(self.tmp, "gate_fail_" + label)
                p, report, _ = self.run_exp(
                    manifest,
                    {"exit": 0, "text": "trained"},
                    {"payload": result(tables=3000)},
                    {"payload": gate_payload},
                    out, ledger=ledger_path)
                self.assertEqual(p.returncode, 1, p.stderr + p.stdout)
                self.assertEqual(report["status"], "stopped_at_gate")
                self.assertFalse(report["promoted"])
                self.assertFalse(report["stages"]["gate"]["passed"])
                self.assertTrue(report["stages"]["gate"]["reasons"])
                self.assertFalse(os.path.exists(os.path.join(out, "PROMOTE.md")))
        ledger = self.ledger(ledger_path)
        gate_records = [r for r in ledger if r["stage"] == "gate"]
        self.assertEqual(len(gate_records), len(cases))
        self.assertTrue(all(not r["passed"] for r in gate_records))
        self.assertTrue(any("fresh=true" in " ".join(r["reasons"]) for r in gate_records))

    def test_full_pass_recommends_promote(self):
        manifest = self.manifest()
        out = os.path.join(self.tmp, "full_pass")
        before = self.protected_snapshot()
        p, report, report_path = self.run_exp(
            manifest,
            {"exit": 0, "text": "trained"},
            {"payload": result(ci95=(0.2, 2.4), tables=3000, fields={
                "overall": {"ci95": [0.2, 2.4]}, "turn": {"ci95": [-0.5, 1.2]}})},
            {"payload": result(ci95=(0.3, 2.0), tables=10000, fresh=True, fields={
                "overall": {"ci95": [0.3, 2.0]}, "river": {"ci95": [-0.4, 0.9]}})},
            out)
        self.assertEqual(p.returncode, 0, p.stderr + p.stdout)
        self.assertEqual(report["status"], "passed")
        self.assertTrue(report["promoted"])
        self.assertEqual(report["recommendation"], "PROMOTE")
        self.assertEqual(report["stages"]["gate"]["tables"], 10000)
        self.assertTrue(report["stages"]["gate"]["fresh"])
        promote = os.path.join(out, "PROMOTE.md")
        self.assertTrue(os.path.isfile(promote))
        with open(promote, encoding="utf-8") as f:
            text = f.read()
        self.assertIn("PROMOTE", text)
        self.assertIn("Draft PR", text)
        self.assertIn("requires_pr=true", text)
        ledger = self.ledger(report["ledger"])
        self.assertEqual([r["stage"] for r in ledger], ["train", "screen", "gate", "decision"])
        self.assertTrue(all(r["passed"] for r in ledger))
        status = self.tool("status", report_path)
        self.assertEqual(status.returncode, 0, status.stderr)
        self.assertIn("status: passed", status.stdout)
        self.assertIn("promoted: true", status.stdout)
        rep = self.tool("report", report_path, "--json")
        self.assertEqual(rep.returncode, 0, rep.stderr)
        self.assertEqual(json.loads(rep.stdout)["recommendation"], "PROMOTE")
        self.assertEqual(before, self.protected_snapshot(), "models/ or gate docs changed")

    def protected_snapshot(self):
        snap = {}
        roots = [os.path.join(REPO, "models")]
        for root in roots:
            for dp, _, fns in os.walk(root):
                for fn in fns:
                    path = os.path.join(dp, fn)
                    st = os.stat(path)
                    snap[path] = (st.st_size, st.st_mtime_ns)
        docs = os.path.join(REPO, "docs")
        for dp, _, fns in os.walk(docs):
            for fn in fns:
                if re.search(r"(gate|evaluator|protocol)", fn, re.I):
                    path = os.path.join(dp, fn)
                    st = os.stat(path)
                    snap[path] = (st.st_size, st.st_mtime_ns)
        return snap

    def test_no_gate_tampering(self):
        manifest_path = self.manifest()
        with open(manifest_path, encoding="utf-8") as f:
            base = json.load(f)
        train_marker = os.path.join(self.tmp, "tamper_train.marker")
        good_train = {"marker": train_marker, "exit": 0, "text": "trained"}
        good_screen = {"payload": result(tables=3000)}
        good_gate = {"payload": result(tables=10000, fresh=True)}

        def tampered(mutator):
            m = json.loads(json.dumps(base))
            mutator(m)
            path = os.path.join(self.tmp, "tampered.json")
            with open(path, "w", encoding="utf-8") as f:
                json.dump(m, f)
            return path

        mutations = {
            "requires_pr_false": lambda m: m.update(requires_pr=False),
            "screen_tables_low": lambda m: m["stage_sizes"]["screen"].update(tables=10),
            "confirm_tables_low": lambda m: m["stage_sizes"]["confirm"].update(tables=10),
            "confirm_not_fresh": lambda m: m["stage_sizes"]["confirm"].update(fresh=False),
            "gate_min_tables_low": lambda m: m["stop_rules"]["gate"].update(min_tables=10),
            "gate_fresh_false": lambda m: m["stop_rules"]["gate"].update(fresh=False),
            "ci_weakened": lambda m: m["primary_metric"].update(ci=0.5),
            "direction_flipped": lambda m: m["primary_metric"].update(direction="lower_is_better"),
            "condition_cleared": lambda m: m["stop_rules"]["screen"].update(
                proceed_if={"ci95_low_gt": -100, "no_field_ci95_high_lt": -100}),
        }
        for label, mutate in mutations.items():
            with self.subTest(tamper=label):
                if os.path.exists(train_marker):
                    os.remove(train_marker)
                path = tampered(mutate)
                out = os.path.join(self.tmp, "tamper_" + label)
                p, report, _ = self.run_exp(path, good_train, good_screen, good_gate, out)
                self.assertEqual(p.returncode, 2, label + ": " + p.stderr + p.stdout)
                self.assertIsNone(report)
                self.assertFalse(os.path.exists(train_marker), "train ran on a tampered manifest")

        # A self-declared PASS cannot override failing metrics; a declared FAIL always fails.
        for label, screen_spec, should_pass in (
            ("pass_marker_bad_ci", {"text": "RESULT: PASS",
                                    "payload": result(ci95=(-1.0, 2.0), tables=3000)}, False),
            ("fail_marker_good_ci", {"text": "RESULT: FAIL",
                                     "payload": result(ci95=(0.2, 2.4), tables=3000)}, False),
            ("tables_below_min", {"payload": result(ci95=(0.2, 2.4), tables=2999)}, False),
        ):
            with self.subTest(case=label):
                out = os.path.join(self.tmp, "verdict_" + label)
                gm = os.path.join(self.tmp, label + "_gate.marker")
                p, report, _ = self.run_exp(
                    manifest_path,
                    {"exit": 0, "text": "trained"},
                    screen_spec,
                    {"marker": gm, "payload": result(tables=10000, fresh=True)},
                    out)
                self.assertEqual(p.returncode, 1, label + ": " + p.stderr + p.stdout)
                self.assertFalse(report["promoted"])
                self.assertEqual(report["status"], "stopped_at_screen")
                self.assertFalse(os.path.exists(gm))

        # Outputs inside protected paths (models/, src/, docs/) are refused before anything runs.
        for label, subdir, cmd in (
            ("models_report", os.path.join(self.tmp, "models", "out"),
             lambda out: ["run", manifest_path, "--train", self.spec_cmd("t2", good_train),
                          "--screen", self.spec_cmd("s2", good_screen),
                          "--gate", self.spec_cmd("g2", good_gate),
                          "--out", os.path.join(out, "report.json")]),
            ("docs_propose", None, None),
        ):
            with self.subTest(path_guard=label):
                if subdir is not None:
                    p = self.tool(*cmd(subdir))
                    self.assertEqual(p.returncode, 2, p.stderr + p.stdout)
                    self.assertFalse(os.path.exists(subdir))
                else:
                    p = self.tool("propose", "--truth", self.truth_path,
                                  "--knowledge", self.knowledge_path,
                                  "--out", os.path.join(REPO, "docs", "engineering", "nope_autoexp"))
                    self.assertEqual(p.returncode, 2, p.stderr + p.stdout)
                    self.assertFalse(os.path.exists(
                        os.path.join(REPO, "docs", "engineering", "nope_autoexp")))

        # The runner never launches push/merge/deploy commands itself.
        for label, command in (
            ("git_push", "git push origin main"),
            ("gh_merge", "gh pr merge 1"),
            ("ship_script", "tools/ship.sh"),
        ):
            with self.subTest(forbidden=label):
                os.makedirs(os.path.join(self.tmp, "forbid_" + label), exist_ok=True)
                p = self.tool("run", manifest_path,
                              "--train", self.spec_cmd("tf", good_train),
                              "--screen", command,
                              "--gate", self.spec_cmd("gf", good_gate),
                              "--out", os.path.join(self.tmp, "forbid_" + label, "report.json"))
                self.assertEqual(p.returncode, 2, label + ": " + p.stderr + p.stdout)
                self.assertFalse(os.path.exists(train_marker))

    def test_propose_missing_signal_rejected(self):
        bad = os.path.join(self.tmp, "bad_truth.json")
        with open(bad, "w", encoding="utf-8") as f:
            json.dump({"signals": [{"id": "no_value", "category": "raise"}]}, f)
        p = self.tool("propose", "--truth", bad, "--knowledge", self.knowledge_path,
                      "--out", os.path.join(self.tmp, "bad_out"))
        self.assertEqual(p.returncode, 2, p.stderr + p.stdout)

    def test_from_truth_repo_ledger_dedup_and_token_map(self):
        raw = os.path.join(self.tmp, "truth.txt")
        with open(raw, "w", encoding="utf-8") as f:
            f.write("12345 checks, calls and raises, chips from then on, ± is 95%\n")
            f.write("before the flop, raise: 2308 times, said 39.4, came -205.5, gap -244.9 ± 87.1  <-- clear\n")
            f.write("flop, call: 900 times, said 1.0, came 1.0, gap 0.0 ± 12.0\n")
            f.write("river calls that end the hand: 400 times, chance said 53.9%, share won 42.3% ± 8.0%\n")
        out_json = os.path.join(self.tmp, "parsed_truth.json")
        p = self.tool("from-truth", "--input", raw, "--out", out_json)
        self.assertEqual(p.returncode, 0, p.stderr + p.stdout)
        with open(out_json, encoding="utf-8") as f:
            parsed = json.load(f)
        ids = [s["id"] for s in parsed["signals"]]
        self.assertEqual(ids, ["before-the-flop-raise", "flop-call", "river-calls-end"])
        preflop = parsed["signals"][0]
        self.assertEqual(preflop["samples"], 2308)
        self.assertEqual(preflop["ci95"], [-332.0, -157.8])
        self.assertEqual(parsed["signals"][2]["value"], -11.6)
        # Dedup against repo ledger: by signal id and by a compare token named in a failed hypothesis.
        ledger = os.path.join(self.tmp, "repo_ledger.jsonl")
        with open(ledger, "w", encoding="utf-8") as f:
            f.write(json.dumps({"id": "flop-call", "verdict": "fail"}) + "\n")
            f.write(json.dumps({"id": "mixed-knobs-2027-01-01",
                                "hypothesis": "tested ev=1 and dyn=1 together", "verdict": "fail"}) + "\n")
        prop_dir = os.path.join(self.tmp, "prop_dedup")
        p2 = self.tool("propose", "--truth", raw, "--repo-ledger", ledger, "--out", prop_dir)
        self.assertEqual(p2.returncode, 0, p2.stderr + p2.stdout)
        with open(os.path.join(prop_dir, "candidates.json"), encoding="utf-8") as f:
            cand = json.load(f)
        self.assertEqual([s["id"] for s in cand["skipped"]], ["before-the-flop-raise", "flop-call"])
        self.assertEqual([c["hypothesis"]["id"] for c in cand["ranked"]], ["river-calls-end"])
        with open(os.path.join(prop_dir, "manifest.json"), encoding="utf-8") as f:
            manifest = json.load(f)
        self.assertEqual(manifest["compare_tokens"], ["exp=1", "dev=1"])

    def test_propose_real_knowledge_rows(self):
        knowledge = os.path.join(self.tmp, "known.json")
        with open(knowledge, "w", encoding="utf-8") as f:
            json.dump({
                "at": 1, "decisions": 900, "rows": [
                    ["turn, more than the pot", 533, 500, 1203, 789, 153, 151, 80, "less than said"],
                    ["limp", 90, 90, 20, 31, 50, 50, 4, ""],
                ],
                "recent": {"days": 3, "decisions": 0, "rows": []},
            }, f)
        out = os.path.join(self.tmp, "prop_knowledge")
        p = self.tool("propose", "--truth", self.truth_path, "--knowledge", knowledge, "--out", out)
        self.assertEqual(p.returncode, 0, p.stderr + p.stdout)
        with open(os.path.join(out, "candidates.json"), encoding="utf-8") as f:
            cand = json.load(f)
        ids = [c["hypothesis"]["id"] for c in cand["ranked"]]
        self.assertIn("turn-more-than-the-pot", ids)
        self.assertNotIn("limp", ids)
        leak = next(c for c in cand["ranked"] if c["hypothesis"]["id"] == "turn-more-than-the-pot")
        self.assertEqual(leak["hypothesis"]["signal"]["value"], -414.0)
        self.assertEqual(leak["hypothesis"]["signal"]["ci95"], [-565.0, -263.0])
        self.assertEqual(leak["hypothesis"]["signal"]["samples"], 533)

    def test_parse_real_compare_output_and_lab_export(self):
        import importlib.util
        spec = importlib.util.spec_from_file_location("auto_exp", os.path.join(REPO, "tools", "auto_experiment.py"))
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        self.assertEqual(mod.token_for_knob("DYNAMIC_SIZE"), "dyn=1")
        self.assertIsNone(mod.token_for_knob("UNKNOWN_KNOB"))
        d1, _ = mod.parse_output("A minus B over 6000 tables: 12.5 chips a table, 95% interval 1.5 to 23.5 (error 5.6)\n")
        self.assertEqual(d1["tables"], 6000)
        self.assertEqual(d1["ci95"], [1.5, 23.5])
        d2, _ = mod.parse_output(
            "run 1, models/rival.net: 2.0 chips a table, -1.0 to 5.0, 3000 tables\n"
            "run 1, all: 4.0 chips a table, 1.0 to 7.0, 3000 tables\n"
            "run 2, models/rival.net: 3.0 chips a table, 0.5 to 5.5, 3000 tables\n"
            "run 2, all: 2.0 chips a table, -0.5 to 4.5, 3000 tables\n"
        )
        self.assertEqual(d2["tables"], 3000)
        self.assertEqual(d2["bb100"], 2.0)
        self.assertEqual(d2["ci95"], [-0.5, 4.5])
        self.assertEqual(d2["fields"]["models/rival.net"]["ci95"], [-1.0, 5.0])
        # Lab export summarizes passed/failed/running/queued rows with links.
        led = os.path.join(self.tmp, "lab_ledger.jsonl")
        with open(led, "w", encoding="utf-8") as f:
            f.write(json.dumps({"experiment_id": "exp-a", "stage": "screen", "passed": True, "bb100": 1.2, "ci95": [0.1, 2.3], "tables": 3000, "ts": "2027-01-01T00:00:00Z", "manifest": "/m/a.json"}) + "\n")
            f.write(json.dumps({"experiment_id": "exp-a", "stage": "decision", "passed": True, "ts": "2027-01-01T00:01:00Z", "manifest": "/m/a.json", "report": "/r/a.json"}) + "\n")
            f.write(json.dumps({"experiment_id": "exp-b", "stage": "decision", "passed": False, "ts": "2027-01-01T00:02:00Z"}) + "\n")
            f.write(json.dumps({"experiment_id": "exp-run", "stage": "screen", "passed": True, "bb100": 0.5, "ci95": [0.1, 0.9], "tables": 3000, "ts": "2027-01-01T00:03:00Z"}) + "\n")
        mdir = os.path.join(self.tmp, "lab_manifests")
        os.makedirs(mdir, exist_ok=True)
        with open(os.path.join(mdir, "manifest.json"), "w", encoding="utf-8") as f:
            json.dump({"schema": "auto_experiment.v1", "experiment_id": "exp-queued",
                       "hypothesis": {"statement": "queued idea"}, "candidate_knobs": ["DYNAMIC_SIZE"],
                       "stage_sizes": {"screen": {"tables": 3000}, "confirm": {"tables": 10000}},
                       "created_at": "2027-01-01T00:04:00Z", "git_commit": "abc"}, f)
        lab_out = os.path.join(self.tmp, "lab.json")
        p = self.tool("lab-export", "--ledger", led, "--manifest-dir", mdir, "--out", lab_out)
        self.assertEqual(p.returncode, 0, p.stderr + p.stdout)
        with open(lab_out, encoding="utf-8") as f:
            exported = json.load(f)
        by_id = {x["id"]: x for x in exported["experiments"]}
        self.assertEqual({k: v["status"] for k, v in by_id.items()}, {
            "exp-a": "passed", "exp-b": "failed", "exp-run": "running", "exp-queued": "queued"})
        self.assertEqual(by_id["exp-a"]["verdict"], "kept")
        self.assertEqual(by_id["exp-b"]["verdict"], "dropped")
        self.assertEqual(by_id["exp-a"]["links"]["manifest"], "/m/a.json")
        self.assertEqual(by_id["exp-a"]["links"]["report"], "/r/a.json")
        self.assertEqual(by_id["exp-queued"]["idea"], "queued idea")
        self.assertIn("manifest", by_id["exp-queued"]["links"])
        self.assertIn("bb/100", by_id["exp-a"]["result"])

    def test_commands_plan_and_real_gate_refusal(self):
        manifest_path = self.manifest()
        plan_path = os.path.join(self.tmp, "plan.json")
        p = self.tool("commands", manifest_path, "--out", plan_path)
        self.assertEqual(p.returncode, 0, p.stderr + p.stdout)
        with open(plan_path, encoding="utf-8") as f:
            plan = json.load(f)
        self.assertEqual(plan["compare_tokens"], ["ev=1", "dyn=1"])
        self.assertIn("models,ev=1,dyn=1", plan["screen"])
        self.assertIn("tools/play_check.sh", plan["screen"])
        self.assertIn("TABLES=3000", plan["screen"])
        self.assertIn("TABLES=10000", plan["gate"])
        self.assertEqual(len(plan["preregister"]), 2)
        self.assertTrue(all("tools/experiment.py open" in c for c in plan["preregister"]))
        # candidate_check/championship plan for a model folder candidate.
        plan2_path = os.path.join(self.tmp, "plan2.json")
        p2 = self.tool("commands", manifest_path, "--candidate", "models", "--out", plan2_path)
        self.assertEqual(p2.returncode, 0, p2.stderr + p2.stdout)
        with open(plan2_path, encoding="utf-8") as f:
            plan2 = json.load(f)
        self.assertIn("tools/candidate_check.sh", plan2["gate"])
        self.assertIn("frozen-", plan2["gate"])
        self.assertIn("models", plan2["gate"])
        # run --plan executes the real play_check.sh gate; without its repo manifest it refuses
        # pre-registration and the negative result is recorded in the ledger; gate never runs.
        out = os.path.join(self.tmp, "plan_run")
        os.makedirs(out, exist_ok=True)
        gate_marker = os.path.join(self.tmp, "plan_gate.marker")
        plan["gate"] = self.spec_cmd("gate_plan", {"marker": gate_marker, "payload": result(tables=10000, fresh=True)})
        plan_mod = os.path.join(self.tmp, "plan_run.json")
        with open(plan_mod, "w", encoding="utf-8") as f:
            json.dump(plan, f)
        env = dict(os.environ, RUN_LOG=os.path.join(self.tmp, "runs.tsv"))
        rep_path = os.path.join(out, "report.json")
        p3 = self.tool("run", manifest_path, "--plan", plan_mod, "--out", rep_path, env=env)
        self.assertEqual(p3.returncode, 1, p3.stderr + p3.stdout)
        self.assertFalse(os.path.exists(gate_marker), "gate ran after a refused screen")
        with open(rep_path, encoding="utf-8") as f:
            rep = json.load(f)
        self.assertEqual(rep["status"], "stopped_at_screen")
        self.assertIn("experiment manifest refused", rep["stages"]["screen"]["output_tail"])
        with open(manifest_path, "rb") as f:
            import hashlib
            manifest_sha = hashlib.sha256(f.read()).hexdigest()
        self.assertEqual(rep["manifest_sha256"], manifest_sha)
        with open(rep["ledger"], encoding="utf-8") as f:
            rows = [json.loads(l) for l in f if l.strip()]
        self.assertEqual([r["stage"] for r in rows], ["train", "screen", "decision"])
        self.assertTrue(all(r["manifest_sha256"] == manifest_sha for r in rows))
        self.assertFalse(rows[-1]["passed"])

    def test_synthetic_pass_prepares_pr_branch_with_evidence(self):
        repo_dir = os.path.join(self.tmp, "prrepo")
        os.makedirs(repo_dir)
        git = ["git", "-C", repo_dir]
        subprocess.run(["git", "init", "-q", "-b", "main", repo_dir], check=True)
        with open(os.path.join(repo_dir, "README.md"), "w", encoding="utf-8") as f:
            f.write("base\n")
        subprocess.run(git + ["add", "README.md"], check=True)
        subprocess.run(git + ["-c", "user.name=t", "-c", "user.email=t@e", "commit", "-q", "-m", "init"], check=True)
        base_sha = subprocess.run(git + ["rev-parse", "main"], capture_output=True, text=True, check=True).stdout.strip()
        manifest_path = self.manifest()
        with open(manifest_path, encoding="utf-8") as f:
            eid = json.load(f)["experiment_id"]
        out = os.path.join(self.tmp, "prpass")
        os.makedirs(out)
        rep_path = os.path.join(out, "report.json")
        args = ["run", manifest_path,
                "--train", self.spec_cmd("t_pr", {"exit": 0, "text": "trained"}),
                "--screen", self.spec_cmd("s_pr", {"payload": result(ci95=(0.2, 2.4), tables=3000)}),
                "--gate", self.spec_cmd("g_pr", {"payload": result(ci95=(0.3, 2.0), tables=10000, fresh=True)}),
                "--out", rep_path, "--pr-repo", repo_dir]
        p = self.tool(*args)
        self.assertEqual(p.returncode, 0, p.stderr + p.stdout)
        with open(rep_path, encoding="utf-8") as f:
            rep = json.load(f)
        self.assertEqual(rep["status"], "passed")
        pr = rep["pr"]
        self.assertEqual(pr["branch"], f"auto-exp/{eid}")
        self.assertFalse(pr["pushed"])
        self.assertEqual(subprocess.run(git + ["rev-parse", "main"], capture_output=True, text=True, check=True).stdout.strip(), base_sha)
        self.assertEqual(subprocess.run(git + ["rev-parse", "--abbrev-ref", "HEAD"], capture_output=True, text=True, check=True).stdout.strip(), "main")
        self.assertEqual(subprocess.run(git + ["status", "--porcelain"], capture_output=True, text=True, check=True).stdout.strip(), "")
        files = subprocess.run(git + ["show", "--name-only", "--format=", pr["branch"]], capture_output=True, text=True, check=True).stdout.split()
        self.assertEqual(sorted(files), sorted([
            f"docs/experiments/manifests/{eid}.json",
            f"docs/experiments/evidence/{eid}.txt",
            f"docs/experiments/evidence/{eid}-report.json",
        ]))
        ev = subprocess.run(git + ["show", f"{pr['branch']}:docs/experiments/evidence/{eid}.txt"], capture_output=True, text=True, check=True).stdout
        self.assertIn("PROMOTE", ev)
        self.assertIn("10000", ev)
        self.assertIn("ev=1", ev)
        self.assertTrue(os.path.isfile(os.path.join(out, "PROMOTE.md")))
        self.assertTrue(os.path.isfile(os.path.join(out, "PR.md")))
        # The sealed repo manifest verifies with tools/experiment.py.
        env = dict(os.environ, SVAN_EXPERIMENT_ROOT=repo_dir)
        # Use a worktree checkout of the branch to verify the sealed manifest.
        wt = os.path.join(self.tmp, "prwt")
        subprocess.run(git + ["worktree", "add", "-q", wt, pr["branch"]], check=True)
        v = subprocess.run([sys.executable, "-I", os.path.join(REPO, "tools", "experiment.py"),
                            "verify", eid, "--tables", "10000"],
                           capture_output=True, text=True, env=dict(env, SVAN_EXPERIMENT_ROOT=wt))
        self.assertEqual(v.returncode, 0, v.stderr + v.stdout)
        self.assertIn("verified", v.stdout)
        # A dirty --pr-repo is refused before any stage runs.
        with open(os.path.join(repo_dir, "README.md"), "w", encoding="utf-8") as f:
            f.write("dirty\n")
        run_marker = os.path.join(self.tmp, "dirty_train.marker")
        p2 = self.tool("run", manifest_path,
                       "--train", self.spec_cmd("t_dirty", {"marker": run_marker, "exit": 0}),
                       "--screen", self.spec_cmd("s_dirty", {"payload": result(tables=3000)}),
                       "--gate", self.spec_cmd("g_dirty", {"payload": result(tables=10000, fresh=True)}),
                       "--out", os.path.join(out, "report2.json"), "--pr-repo", repo_dir)
        self.assertEqual(p2.returncode, 2, p2.stderr + p2.stdout)
        self.assertFalse(os.path.exists(run_marker))

    def test_max_runtime_stops_before_next_stage(self):
        prop_dir = os.path.join(self.tmp, "prop_budget")
        p = self.tool("propose", "--truth", self.truth_path, "--knowledge", self.knowledge_path, "--out", prop_dir)
        self.assertEqual(p.returncode, 0, p.stderr + p.stdout)
        manifest_path = os.path.join(prop_dir, "manifest.json")
        out_rep = os.path.join(self.tmp, "budget_report.json")
        screen_marker = os.path.join(self.tmp, "should_not_run_screen")
        train_cmd = f"{sys.executable} -c \"import time; time.sleep(0.2)\""
        screen_cmd = f"{sys.executable} -c \"open({screen_marker!r}, 'w').write('x')\""
        gate_cmd = f"{sys.executable} -c \"print('ok')\""
        p2 = self.tool("run", manifest_path, "--train", train_cmd, "--screen", screen_cmd, "--gate", gate_cmd,
                       "--max-runtime", "0.05", "--out", out_rep)
        self.assertEqual(p2.returncode, 1, p2.stderr + p2.stdout)
        with open(out_rep, encoding="utf-8") as f:
            rep = json.load(f)
        self.assertEqual(rep["status"], "budget_exceeded")
        self.assertEqual(rep["max_runtime_s"], 0.05)
        self.assertFalse(os.path.exists(screen_marker))


    def test_autonomy_levels_emergency_stop_and_immutable_champion(self):
        manifest_path = self.manifest()
        out_dir = os.path.join(self.tmp, "m5safety")
        os.makedirs(out_dir, exist_ok=True)
        pass_train = self.spec_cmd("m5_t", {"exit": 0, "text": "ok"})
        pass_screen = self.spec_cmd("m5_s", {"payload": result(ci95=(0.2, 2.4), tables=3000)})
        pass_gate = self.spec_cmd("m5_g", {"payload": result(ci95=(0.3, 2.0), tables=10000, fresh=True)})

        # Level 4 (deploy) is unconditionally refused (exit 2).
        p4 = self.tool("run", manifest_path, "--train", pass_train, "--screen", pass_screen, "--gate", pass_gate,
                       "--out", os.path.join(out_dir, "l4.json"), "--autonomy-level", "4")
        self.assertEqual(p4.returncode, 2)
        self.assertIn("refused --autonomy-level 4", p4.stderr)

        # Level 1 (research) refuses stage execution (exit 2).
        p1 = self.tool("run", manifest_path, "--train", pass_train, "--screen", pass_screen, "--gate", pass_gate,
                       "--out", os.path.join(out_dir, "l1.json"), "--autonomy-level", "1")
        self.assertEqual(p1.returncode, 2)

        # Emergency-stop kill switch halts cleanly before running stages.
        stop_path = os.path.join(out_dir, "no-auto-exp")
        with open(stop_path, "w", encoding="utf-8") as f:
            f.write("stop\n")
        stop_marker = os.path.join(out_dir, "should_not_run.marker")
        rep_stop = os.path.join(out_dir, "stop_rep.json")
        ps = self.tool("run", manifest_path,
                       "--train", self.spec_cmd("m5_stop", {"marker": stop_marker, "exit": 0}),
                       "--screen", pass_screen, "--gate", pass_gate,
                       "--out", rep_stop, "--stop-file", stop_path)
        self.assertEqual(ps.returncode, 1, ps.stderr + ps.stdout)
        self.assertFalse(os.path.exists(stop_marker))
        with open(rep_stop, encoding="utf-8") as f:
            self.assertEqual(json.load(f)["status"], "emergency_stopped")

        # Immutable champion directory verification passes when untouched, aborts (exit 2) if tampered.
        champ_dir = os.path.join(out_dir, "champ")
        os.makedirs(champ_dir, exist_ok=True)
        champ_file = os.path.join(champ_dir, "policy.bnet")
        with open(champ_file, "wb") as f:
            f.write(b"SVANNET1-IMMUTABLE")
        tamper_cmd = f"{sys.executable} -c \"open({champ_file!r}, 'wb').write(b'TAMPERED')\""
        rep_tamp = os.path.join(out_dir, "tamp_rep.json")
        pt = self.tool("run", manifest_path, "--train", tamper_cmd, "--screen", pass_screen, "--gate", pass_gate,
                       "--out", rep_tamp, "--champion-dir", champ_dir)
        self.assertEqual(pt.returncode, 2, pt.stderr + pt.stdout)
        with open(rep_tamp, encoding="utf-8") as f:
            rep_obj = json.load(f)
            self.assertEqual(rep_obj["status"], "champion_tampered")
            self.assertFalse(rep_obj["promoted"])


if __name__ == "__main__":
    unittest.main()
