#!/usr/bin/env -S python3 -I
"""Equivalence test: `svan.sim.dailyreport` (Blood) against `tools/daily_report.py` (TKT-0231).

The Python script is the former `tools/daily.sh` heredoc, kept as the independent twin.
Both are run on the same tmp inputs with the same pinned now, and their stdout must be
byte-identical, header timestamp included. Run with the built binary path as argv[1]
(default `target/v-dailyreport`, built by tools/validate.sh).
"""
import json
import os
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
ORACLE = os.path.join(HERE, "daily_report.py")
NOW = 1800000000000

RESULTS_RICH = "all: 100 hands, 500 chips, 1.0 ± 2.0 bb/100; without the luck of 3 all-ins 100 chips, -30.0 ± 10.0 bb/100\n" + "".join(
    f"version v{i}: filler line {i}\n" for i in range(2, 13))
TRUTH = "flop promise 0.40 came 0.41\nturn promise 0.30 came 0.10 <-- clear\nriver promise 0.50 came 0.52 <-- clear\n"
TIMES = "before the flop: 3 decisions, median 5 ms\nall: 3 decisions, median 5 ms\n"
KNOWLEDGE = ("Season report\nLEAK limp: -1.2. 40 times, said 0.4, came 0.3\nsome other line\n"
             "\nThe last 30 days alone\nNo kind of spot is a leak beyond luck.\nLEAK donk: -0.5. 3 times\n")
KNOWLEDGE_BARE = "Season report\nno marked lines here\n\nThe last 7 days alone\nnothing marked either\n"


def rich_decisions():
    dec = [{"at": NOW - 2 * 86400000 - i * 1000, "ms": 10, "think": {"samples": 100}} for i in range(210)]
    dec += [{"at": NOW - 1000 - i * 1000, "ms": 12345 if i == 0 else 200, "think": {"samples": 100}} for i in range(210)]
    dec.append({"at": NOW - 5000, "ms": 7})
    dec.append({"at": NOW - 6000, "safe": "no cards"})
    dec.append({"at": "soon", "ms": 9, "think": {"samples": 5}})
    dec.append({"ms": 9, "think": {"samples": 5}})
    dec.append({"at": NOW - 7000, "ms": True, "think": {"samples": 5}})
    dec.append({"at": NOW - 8000, "ms": 3, "think": "nope"})
    raw = [json.dumps(x) for x in dec]
    raw.append("{broken json")
    raw.append("[1,2,3]")
    raw.append('"just a string"')
    raw.append('{"at":%d,"ms":1,"think":{"samples":1}}' % (NOW - 9000))
    return "\n".join(raw) + "\n"


class DailyEquiv(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.binary = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "target", "v-dailyreport")
        if not os.path.exists(cls.binary):
            raise unittest.SkipTest(f"no built dailyreport binary at {cls.binary} (validate.sh builds v-dailyreport)")
        cls.dir = tempfile.mkdtemp(prefix="svan-daily-")

    def run_pair(self, name, results, truth, times, knowledge, decisions, incidents_arg, incidents_text=None):
        tmp = os.path.join(self.dir, name)
        os.makedirs(tmp, exist_ok=True)
        for fname, text in [("results", results), ("truth", truth), ("times", times),
                            ("knowledge", knowledge), ("decisions", decisions)]:
            with open(os.path.join(tmp, fname), "w") as f:
                f.write(text)
        inc = incidents_arg
        if incidents_text is not None:
            inc = os.path.join(tmp, "incidents.json")
            with open(inc, "w") as f:
                f.write(incidents_text)
        want = subprocess.run([sys.executable, "-I", ORACLE, tmp, inc, str(NOW)], capture_output=True)
        self.assertEqual(want.returncode, 0, want.stderr.decode())
        got = subprocess.run([self.binary, tmp, inc, str(NOW)], capture_output=True)
        self.assertEqual(got.returncode, 0, got.stderr.decode())
        self.assertEqual(got.stdout, want.stdout, f"{name}: Blood and Python daily reports differ")
        return want.stdout.decode()

    def test_rich_fixture_byte_identical(self):
        inc = json.dumps({"list": [
            {"what": "leak in keeper", "until": 0},
            {"what": "closed one", "until": NOW},
            {"x": 1},
            {"what": "", "until": None},
            "notdict",
            {"what": "still open", "until": ""},
        ]})
        out = self.run_pair("rich", RESULTS_RICH, TRUTH, TIMES, KNOWLEDGE, rich_decisions(), "", inc)
        self.assertTrue(out.startswith("# The bots about themselves, 2027-01-15 08:00 UTC \n"))
        for line in [
            "ALARM: the bots lose: -30.0 ± 10.0 bb/100 without the luck of all-ins",
            "ALARM: 3 of 215 turns in the last 24 hours were played without thought",
            "ALARM: a decision took 12345 ms",
            "ALARM: thinking is slower than it was: 388 deals looked at in a second, before the last day 9960",
            "ALARM: answers take longer than they did: usually 200 ms in the last day, before that 10 ms",
            "ALARM: leak in keeper",
            "ALARM: an incident is open",
            "Last 24 hours: 215 decisions, 3 without thought, longest 12345 ms.",
        ]:
            self.assertIn(line, out)

    def test_empty_inputs(self):
        out = self.run_pair("empty", "one line\n", "no clear lines\n", "", KNOWLEDGE_BARE, "", "")
        self.assertIn("ALARM: no decision for 500000.0 hours", out)
        self.assertIn("one line\none line\n", out)
        self.assertIn("Nowhere.", out)
        self.assertIn("Nothing counted.", out)

    def test_broken_incidents_and_quiet_last_day(self):
        dec = json.dumps({"at": NOW - 5000000, "ms": 5, "think": {"samples": 3}}) + "\n"
        out = self.run_pair("brokeninc", RESULTS_RICH.replace("-30.0", "30.0"), TRUTH, TIMES, KNOWLEDGE,
                            dec, "", "{broken")
        self.assertIn("ALARM: incidents.json could not be read", out)
        self.assertIn("ALARM: no decision for 1.4 hours", out)
        self.assertNotIn("the bots lose", out)

    def test_missing_incidents_file(self):
        dec = json.dumps({"at": NOW - 1000, "ms": 5, "think": {"samples": 3}}) + "\n"
        out = self.run_pair("missinginc", RESULTS_RICH, TRUTH, TIMES, KNOWLEDGE,
                            dec, os.path.join(self.dir, "rich", "nope.json"))
        self.assertIn("ALARM: incidents.json could not be read", out)

    def test_fractional_numbers_and_nonlist_incidents(self):
        dec = "\n".join([
            json.dumps({"at": NOW - 1000.0, "ms": 12.5, "think": {"samples": 7}}),
            json.dumps({"at": NOW - 2000, "ms": 10001.0, "think": {"samples": 7}}),
        ]) + "\n"
        out = self.run_pair("fractional", RESULTS_RICH, "", "t\n", KNOWLEDGE, dec, "", '{"list":"nope"}')
        self.assertIn("ALARM: incidents.json could not be read", out)
        self.assertIn("longest 10001.0 ms", out)

    def test_malformed_samples_do_not_crash_and_match_blood(self):
        # 200 recent rows at 10 ms / 10 samples (speed 1.0 sample/ms), then three
        # malformed samples that must normalize to 0 (a bool must not count as 1);
        # 200 old rows at 10 ms / 100 samples (speed 10.0) so the speed alarm fires
        # and prints the normalized recent speed. Before the fix the Python twin
        # raised TypeError on the present null once both windows had 200 rows.
        dec = []
        for i in range(200):
            dec.append(json.dumps({"at": NOW - 1000 - i * 1000, "ms": 10,
                                   "think": {"samples": 10}}))
        for j, bad in enumerate((None, "100", True)):
            dec.append(json.dumps({"at": NOW - 300000 - j * 1000, "ms": 10,
                                   "think": {"samples": bad}}))
        for i in range(200):
            dec.append(json.dumps({"at": NOW - 2 * 86400000 - i * 1000, "ms": 10,
                                   "think": {"samples": 100}}))
        out = self.run_pair("badsamples", "one line\n", "", "t\n", KNOWLEDGE_BARE,
                            "\n".join(dec) + "\n", "")
        self.assertIn(
            "ALARM: thinking is slower than it was: 985 deals looked at in a second, "
            "before the last day 10000", out)
        self.assertIn("Last 24 hours: 203 decisions, 0 without thought, longest 10 ms.", out)


class OracleArgs(unittest.TestCase):
    def test_optional_incidents_arg(self):
        tmp = tempfile.mkdtemp(prefix="svan-daily-args-")
        for fname, text in [("results", "one line\n"), ("truth", ""), ("times", ""),
                            ("knowledge", KNOWLEDGE_BARE), ("decisions", "")]:
            with open(os.path.join(tmp, fname), "w") as f:
                f.write(text)
        res = subprocess.run([sys.executable, "-I", ORACLE, tmp], capture_output=True, text=True)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertIn("# The bots about themselves,", res.stdout)


if __name__ == "__main__":
    unittest.main(argv=[sys.argv[0]])
