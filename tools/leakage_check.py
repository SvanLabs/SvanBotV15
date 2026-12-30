#!/usr/bin/env -S python3 -I
"""Checks a JSONL hand-history file (and optionally an opponent book) for ML data leakage:
  tools/leakage_check.py HANDS [--book BOOK] [--check-interleaved]
  tools/leakage_check.py --self-test

Checks (stdlib only; never prints player names):
  - Duplicate hand IDs across the file and across the chronological train/exam split (unseen_from).
  - Duplicate exact line hashes across the file and across the split.
  - Chronological ordering inversions in file order (informational) and ms-vs-s timestamp mixing.
  - Train/exam boundary timestamp isolation (max(train.t) < min(exam.t)).
  - Optional --book: counts exam-only players present in BOOK and players with more hands in BOOK
    than in the training split (without emitting any player names).
  - Optional --check-interleaved: verifies whether alternating 500-hand blocks overlap in time.
"""
import argparse
import collections
import hashlib
import json
import os
import sys
import tempfile

EXAM_CAP = 5030


def unseen_from(hands: int) -> int:
    return hands - min(hands - hands * 6 // 7, EXAM_CAP)


def norm_ts(raw) -> int:
    if not isinstance(raw, (int, float)):
        return 0
    t = int(raw)
    return t // 1000 if t > 100_000_000_000 else t


def player_names_of(d: dict) -> list[str]:
    deal = d.get("deal")
    if isinstance(deal, dict) and isinstance(deal.get("seats"), list):
        return [s[1].lower() for s in deal["seats"] if isinstance(s, list) and len(s) >= 2 and isinstance(s[1], str)]
    if isinstance(d.get("players"), list):
        return [p["name"].lower() for p in d["players"] if isinstance(p, dict) and isinstance(p.get("name"), str)]
    return []


def has_deal(d: dict) -> bool:
    deal = d.get("deal")
    return isinstance(deal, dict) and isinstance(deal.get("seats"), list) and isinstance(d.get("cuts"), list) and isinstance(d.get("a"), list)


def read_book_counts(path: str) -> dict[str, float]:
    counts: dict[str, float] = {}
    with open(path, "r", encoding="utf-8") as f:
        for i, line in enumerate(f):
            if i == 0 or "\t" not in line:
                continue
            name, rest = line.rstrip("\n").split("\t", 1)
            if rest.startswith("lean "):
                continue
            nums = rest.split(" ")
            if nums:
                try:
                    counts[name.lower()] = float(nums[0])
                except ValueError:
                    continue
    return counts


def audit(path: str, book_path: str | None = None, check_interleaved: bool = False) -> tuple[bool, dict]:
    total = 0
    bad_json = 0
    ms_ts = 0
    sec_ts = 0
    zero_ts = 0
    file_inversions = 0
    prev_t = None
    id_counts: collections.Counter[str] = collections.Counter()
    hash_counts: collections.Counter[str] = collections.Counter()
    deal_rows = []
    all_rows = []

    with open(path, "r", encoding="utf-8", errors="replace") as f:
        for line in f:
            raw = line.strip()
            if not raw:
                continue
            total += 1
            try:
                d = json.loads(raw)
            except ValueError:
                bad_json += 1
                continue
            if not isinstance(d, dict):
                bad_json += 1
                continue
            raw_t = d.get("t", 0)
            if isinstance(raw_t, (int, float)) and raw_t > 100_000_000_000:
                ms_ts += 1
            elif isinstance(raw_t, (int, float)) and raw_t > 0:
                sec_ts += 1
            else:
                zero_ts += 1
            t = norm_ts(raw_t)
            if prev_t is not None and t < prev_t:
                file_inversions += 1
            prev_t = t
            hid = d.get("id") if isinstance(d.get("id"), str) and d.get("id") else ""
            lh = hashlib.sha256(raw.encode("utf-8")).hexdigest()
            if hid:
                id_counts[hid] += 1
            hash_counts[lh] += 1
            entry = (t, hid, lh, player_names_of(d))
            all_rows.append(entry)
            if has_deal(d):
                deal_rows.append(entry)

    # Sort chronologically as svan.sim.train.load_hands does.
    deal_sorted = sorted(deal_rows, key=lambda r: r[0])
    n = len(deal_sorted)
    cut = unseen_from(n)
    train = deal_sorted[:cut]
    exam = deal_sorted[cut:]

    train_ids = {r[1] for r in train if r[1]}
    exam_ids = {r[1] for r in exam if r[1]}
    train_hashes = {r[2] for r in train}
    exam_hashes = {r[2] for r in exam}

    id_overlap = len(train_ids & exam_ids)
    hash_overlap = len(train_hashes & exam_hashes)
    dup_ids = sum(1 for c in id_counts.values() if c > 1)
    dup_id_extra = sum(c - 1 for c in id_counts.values() if c > 1)
    dup_hashes = sum(1 for c in hash_counts.values() if c > 1)
    dup_hash_extra = sum(c - 1 for c in hash_counts.values() if c > 1)

    t_last_train = train[-1][0] if train else None
    t_first_exam = exam[0][0] if exam else None
    boundary_tie = (t_last_train is not None and t_first_exam is not None and t_last_train >= t_first_exam)
    boundary_ties_count = sum(1 for r in exam if t_last_train is not None and r[0] <= t_last_train)

    report: dict = {
        "total_lines": total,
        "bad_json": bad_json,
        "parsed_all": len(all_rows),
        "parsed_deal": n,
        "unseen_from": cut,
        "exam_len": len(exam),
        "sec_ts": sec_ts,
        "ms_ts": ms_ts,
        "zero_ts": zero_ts,
        "mixed_ts_units": sec_ts > 0 and ms_ts > 0,
        "file_inversions": file_inversions,
        "dup_ids": dup_ids,
        "dup_id_extra": dup_id_extra,
        "dup_hashes": dup_hashes,
        "dup_hash_extra": dup_hash_extra,
        "train_exam_id_overlap": id_overlap,
        "train_exam_hash_overlap": hash_overlap,
        "t_last_train": t_last_train,
        "t_first_exam": t_first_exam,
        "boundary_tie": boundary_tie,
        "boundary_ties_count": boundary_ties_count,
    }

    ok = (
        id_overlap == 0
        and hash_overlap == 0
        and dup_ids == 0
        and dup_hashes == 0
        and not report["mixed_ts_units"]
        and not boundary_tie
    )

    if check_interleaved and n > 500:
        b0 = [r[0] for i, r in enumerate(deal_sorted) if (i // 500) % 2 == 0]
        b1 = [r[0] for i, r in enumerate(deal_sorted) if (i // 500) % 2 == 1]
        inter_overlap = bool(b0 and b1 and max(min(b0), min(b1)) <= min(max(b0), max(b1)))
        report["interleaved_500_time_overlap"] = inter_overlap
        report["interleaved_b0_range"] = [min(b0), max(b0)] if b0 else []
        report["interleaved_b1_range"] = [min(b1), max(b1)] if b1 else []

    if book_path:
        book_counts = read_book_counts(book_path)
        train_p: collections.Counter[str] = collections.Counter()
        exam_p: collections.Counter[str] = collections.Counter()
        for r in train:
            for nm in r[3]:
                train_p[nm] += 1
        for r in exam:
            for nm in r[3]:
                exam_p[nm] += 1
        exam_only = set(exam_p) - set(train_p)
        exam_only_in_book = len(exam_only & set(book_counts))
        book_gt_train = sum(1 for nm, c in train_p.items() if book_counts.get(nm, 0.0) > float(c))
        report["book_players"] = len(book_counts)
        report["train_unique_players"] = len(train_p)
        report["exam_unique_players"] = len(exam_p)
        report["exam_only_players"] = len(exam_only)
        report["exam_only_in_book"] = exam_only_in_book
        report["book_gt_train_players"] = book_gt_train
        if exam_only_in_book > 0 or book_gt_train > 0:
            ok = False

    return ok, report


def _make_hand(hid: str, t: int, p0: str, p1: str) -> str:
    return json.dumps({
        "id": hid, "t": t, "bb": 20,
        "deal": {"btn": 0, "seats": [[0, p0, 1990, 10], [1, p1, 1980, 20]]},
        "cuts": [], "a": [[0, "f", 0]], "b": "", "sd": {},
    }, separators=(",", ":"))


def self_test() -> bool:
    with tempfile.TemporaryDirectory() as d:
        # 1. Clean chronological file passes.
        clean = os.path.join(d, "clean.jsonl")
        with open(clean, "w") as f:
            for i in range(14):
                f.write(_make_hand(f"h{i}", 1700000000 + i * 10, f"p{i}", f"q{i}") + "\n")
        ok, rep = audit(clean)
        assert ok and rep["parsed_deal"] == 14 and rep["train_exam_id_overlap"] == 0, rep

        # 2. Duplicate hand ID across train/exam fails.
        dup = os.path.join(d, "dup.jsonl")
        with open(dup, "w") as f:
            for i in range(13):
                f.write(_make_hand(f"h{i}", 1700000000 + i * 10, "a", "b") + "\n")
            f.write(_make_hand("h0", 1700000500, "a", "b") + "\n")
        ok, rep = audit(dup)
        assert not ok and rep["dup_ids"] == 1 and rep["train_exam_id_overlap"] == 1, rep

        # 3. Mixed seconds + milliseconds timestamps fail.
        mixed = os.path.join(d, "mixed.jsonl")
        with open(mixed, "w") as f:
            for i in range(13):
                f.write(_make_hand(f"m{i}", 1700000000 + i, "a", "b") + "\n")
            f.write(_make_hand("m13", 1700000500000, "a", "b") + "\n")
        ok, rep = audit(mixed)
        assert not ok and rep["mixed_ts_units"], rep

        # 4. Book containing an exam-only player fails.
        book = os.path.join(d, "test.book")
        with open(book, "w") as f:
            f.write("svan book 1\n")
            f.write("p13\t1" + " 0 0" * 18 + "\n")
        ok, rep = audit(clean, book_path=book)
        assert not ok and rep["exam_only_in_book"] == 1, rep

        # 5. Boundary timestamp tie fails.
        tie = os.path.join(d, "tie.jsonl")
        with open(tie, "w") as f:
            for i in range(14):
                t = 1700000000 if i >= 11 else 1699999000 + i
                f.write(_make_hand(f"t{i}", t, "a", "b") + "\n")
        ok, rep = audit(tie)
        assert not ok and rep["boundary_tie"], rep

    print("leakage_check self-test PASS (5/5 cases)")
    return True


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("hands", nargs="?", help="Path to JSONL hand history file")
    ap.add_argument("--book", help="Optional opponent book file to check for exam leakage")
    ap.add_argument("--check-interleaved", action="store_true", help="Report whether 500-hand interleaved blocks overlap in time")
    ap.add_argument("--self-test", action="store_true", help="Run built-in synthetic tests")
    args = ap.parse_args()
    if args.self_test:
        return 0 if self_test() else 1
    if not args.hands:
        ap.error("hands path required (or use --self-test)")
    ok, rep = audit(args.hands, book_path=args.book, check_interleaved=args.check_interleaved)
    for k, v in rep.items():
        print(f"{k}={v}")
    print("PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
