#!/usr/bin/env -S python3 -I
"""Regression tests for tools/regime_gate.py schema handling (audit100 B5).

The bot writer (src/client/history.blood) emits t in Unix milliseconds, no
deal.hero and no top-level pot. The gate used to require deal.hero, multiply t
by 1000 unconditionally and read a missing pot as zero.
"""
import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import regime_gate as rg  # noqa: E402

MS = 1_767_225_600_000  # a 13-digit millisecond timestamp
SEC = MS // 1000        # same instant in seconds


def real_hand(t=MS, bot="SvanBotV15"):
    # Exact history_line shape: deal.seats = [seat, name, stack_after_blind, blind_post].
    return {
        "deal": {"btn": 0, "seats": [
            [0, "VillainA", 990, 10],
            [1, bot, 980, 20],
            [2, "VillainB", 1000, 0],
        ]},
        "bb": 20,
        "b": "Td2s6d3hAs",
        "a": [[1, "c", 0], [2, "r", 60], [0, "f", 0], [1, "c", 40]],
        "cuts": [4, 6],
        "won": [2],
        "t": t,
        "id": "h-real-1",
        "net": 120,
    }


class SchemaTests(unittest.TestCase):
    def test_real_schema_loads_without_hero_and_keeps_ms(self):
        with tempfile.TemporaryDirectory() as d:
            p = os.path.join(d, "hands.jsonl")
            with open(p, "w") as f:
                f.write(json.dumps(real_hand()) + "\n")
            rows = rg.load(p)
        self.assertEqual(len(rows), 1)
        at, name, d = rows[0]
        self.assertEqual(name, "SvanBotV15")
        self.assertEqual(at, MS)  # not MS*1000
        rec = rg.hand_record(d)
        self.assertEqual(rec["at_ms"], MS)
        # Blinds 10+20+0 plus action adds 0+60+0+40 = 130.
        self.assertEqual(rec["pot"], 130)
        self.assertEqual(rec["raises"], 1)
        self.assertEqual(rec["players"], 3)
        self.assertEqual(rec["net"], 120)

    def test_seconds_corpus_is_scaled_once(self):
        self.assertEqual(rg.time_ms(SEC), MS)
        self.assertEqual(rg.time_ms(MS), MS)
        self.assertEqual(rg.time_ms(0), 0)

    def test_legacy_hero_index_and_seconds_still_work(self):
        h = real_hand(t=SEC)
        h["deal"]["hero"] = 1  # transformed corpus: seat index, t in seconds
        with tempfile.TemporaryDirectory() as d:
            p = os.path.join(d, "hands.jsonl")
            with open(p, "w") as f:
                f.write(json.dumps(h) + "\n")
            rows = rg.load(p)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0][1], "SvanBotV15")
        self.assertEqual(rows[0][0], MS)

    def test_unknown_hero_is_skipped_not_crash(self):
        h = real_hand()
        h["deal"]["seats"][1][1] = "SomeRandomPlayer"
        with tempfile.TemporaryDirectory() as d:
            p = os.path.join(d, "hands.jsonl")
            with open(p, "w") as f:
                f.write(json.dumps(h) + "\n")
            rows = rg.load(p)
        self.assertEqual(rows, [])

    def test_explicit_pot_wins(self):
        h = real_hand()
        h["pot"] = 4242
        self.assertEqual(rg.pot_of(h), 4242)


if __name__ == "__main__":
    unittest.main()
