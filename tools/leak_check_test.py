#!/usr/bin/env -S python3 -I
"""Regression tests for tools/leak_check.py on the current decision-log schema.

Covered:
- the fields added with the live decision line (`pot`, `hero`, `button`, `bb`) are known and checked;
- a stale roster occupant guessed dealt when the decision was taken is tolerated (one extra player,
  its phantom blind in the pot, and a mind entry for its seat) because it is not knowledge of the future;
- a wrong hero/button/big blind/pot, too many players, a bogus mind entry or an unknown field is a fault.
"""
import json
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import leak_check as lc

GRID = "A" * 57
HAND = {
    "id": "h1",
    "t": 1000,
    "bb": 20,
    "deal": {"btn": 0, "seats": [[0, "svanbotv15", 980, 20], [1, "rival", 990, 10]]},
    "b": "",
    "cuts": [],
    "a": [[1, "c", 10], [0, "x", 0]],
    "sd": {},
    "won": [1],
}


def decision(**extra):
    d = {
        "at": 500,
        "v": "abc",
        "hand": "h1",
        "street": 0,
        "hole": "2c3d",
        "board": "",
        "call": 0,
        "players": 2,
        "ms": 10,
        "pot": 40,
        "hero": 0,
        "button": 0,
        "bb": 20,
        "think": {
            "move": "check",
            "win": 0.5,
            "samples": 10,
            "options": [["check", 0, 0], ["raise 40", 1, 0]],
        },
    }
    d.update(extra)
    return d


class LeakCheckTest(unittest.TestCase):
    def faults(self, d, hand=None):
        return lc.faults(hand or HAND, [d])

    def test_new_schema_passes(self):
        self.assertEqual(self.faults(decision()), [])

    def test_old_schema_still_passes(self):
        d = decision()
        for k in ("pot", "hero", "button", "bb"):
            d.pop(k)
        self.assertEqual(self.faults(d), [])

    def test_new_fields_checked(self):
        for key, value, word in (
            ("hero", 1, "another seat as us"),
            ("button", 1, "another button"),
            ("bb", 10, "another big blind"),
            ("pot", 30, "saw a pot of 30, it was 40"),
            ("players", 7, "another number of players"),
            ("surprise", 1, "unknown field"),
        ):
            bad = self.faults(decision(**{key: value}))
            self.assertTrue(any(word in f for f in bad), (key, bad))

    def test_extra_guessed_player_tolerated(self):
        # At decision time the roster still held seat 2, guessed dealt with a phantom big blind.
        d = decision(players=3, pot=60, think={
            "move": "check", "win": 0.5, "samples": 10,
            "options": [["check", 0, 0], ["raise 40", 1, 0]],
            "others": [[1, 60, GRID], [2, 40, GRID]],
        })
        self.assertEqual(self.faults(d), [])

    def test_bogus_extra_mind_still_faults(self):
        d = decision(think={
            "move": "check", "win": 0.5, "samples": 10,
            "options": [["check", 0, 0], ["raise 40", 1, 0]],
            "others": [[2, 40, GRID]],
        })
        self.assertTrue(any("a guess at the others" in f for f in self.faults(d)))
        d = decision(players=3, think={
            "move": "check", "win": 0.5, "samples": 10,
            "options": [["check", 0, 0], ["raise 40", 1, 0]],
            "others": [[2, 40, GRID], [3, 40, GRID]],
        })
        self.assertTrue(any("a guess at the others" in f for f in self.faults(d)))

    def test_planted_shapes_still_fault(self):
        self.assertTrue(self.faults(decision(hole="2c3d4h")))
        self.assertTrue(self.faults(decision(board="2c3d4h")))
        self.assertTrue(self.faults(decision(at=1001)))
        self.assertTrue(any("a move that was no option" in f for f in self.faults(decision(think={
            "move": "call", "win": 0.5, "samples": 10,
            "options": [["check", 0, 0], ["raise 40", 1, 0]],
        }))))

    def test_empty_think_and_bad_types_report_fault_not_crash(self):
        self.assertTrue(self.faults(decision(think={})))
        self.assertTrue(self.faults(decision(think=None)))
        self.assertTrue(self.faults(decision(at=None)))
        self.assertTrue(self.faults(decision(at="bad")))
        self.assertTrue(self.faults(decision(players="two")))


if __name__ == "__main__":
    unittest.main()
