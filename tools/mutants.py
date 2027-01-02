#!/usr/bin/env -S python3 -I
"""Would our tests notice a bug? Plants one small fault at a time and runs the tests (TKT-0341).

  tools/mutants.py [--files F [F ...]] [--per-file N] [--tests TEXT] [--seed S] [--out DIR] [--shard I/K]

  --files      source files to mutate (default: the core list below). Clone-only: the tree is never touched.
  --per-file   mutants planted per file (default 8).
  --tests      run only tests whose names contain TEXT (`blood test -x -k TEXT`). Default: the full guard suite.
  --shard I/K  run every K-th mutant from I, so a run can be split across clones.
  --out        results folder (default: ./target/mutants). One line per mutant: caught | missed | refused.

Each mutant is one operator swap (e.g. `<` to `<=`, `&&` to `||`) on one line. The file is restored after
each run in a `try/finally`. The toolchain comes from `package.blood`. 'missed' means every selected test passed.
Run it in a clone or worktree, not in a tree you are editing.
"""
import argparse
import os
import random
import re
import subprocess
import sys

CORE = [
    "src/poker/table.blood", "src/client/session.blood", "src/client/table.blood",
    "src/client/seat.blood", "src/engine/players.blood", "src/engine/track.blood",
    "src/update/updater.blood", "src/update/release.blood",
]
SWAPS = [(" < ", " <= "), (" <= ", " < "), (" > ", " >= "), (" >= ", " > "), (" == ", " != "),
         (" != ", " == "), (" && ", " || "), (" || ", " && "), (" + ", " - "), (" - ", " + "),
         ("min(", "max("), ("max(", "min("), ("true", "false"), ("false", "true")]


def toolchain(root):
    with open(os.path.join(root, "package.blood")) as fh:
        m = re.search(r'toolchain:\s*"([^"]+)"', fh.read())
    if not m:
        sys.exit("mutants: no toolchain pin in package.blood")
    return m.group(1)


def spots(lines):
    for i, line in enumerate(lines):
        code = line.split("//")[0]
        if not code.strip() or re.match(r"\s*(pub |priv )?(const|fn|struct|requires)|\s*say\(|\s*@", code):
            continue
        for a, b in SWAPS:
            for m in re.finditer(re.escape(a), code):
                yield i, m.start(), a, b


def plan(root, files, per_file, seed):
    rng = random.Random(seed)
    out = []
    for f in files:
        with open(os.path.join(root, f)) as fh:
            lines = fh.read().split("\n")
        found = list(spots(lines))
        for s in rng.sample(found, min(per_file, len(found))):
            out.append((f,) + s)
    return out


def cleanup_orphans(root):
    real = os.path.realpath(root)
    for pid in os.listdir("/proc"):
        if not pid.isdigit():
            continue
        try:
            if os.readlink(f"/proc/{pid}/cwd") != real:
                continue
            with open(f"/proc/{pid}/cmdline", "rb") as fh:
                cmd = fh.read()
            if b"k2-cohort" in cmd:
                os.kill(int(pid), 9)
        except OSError:
            pass


def run_tests(root, env, tests):
    cmd = ["blood", "test", "--release", "--guard", "-x"]
    if tests:
        cmd += ["-k", tests]
    try:
        r = subprocess.run(cmd, cwd=root, env=env, capture_output=True, text=True, timeout=900)
    except subprocess.TimeoutExpired:
        cleanup_orphans(root)
        return "caught"  # a hang is a failure the tests noticed
    text = r.stdout + r.stderr
    if "picked=" not in text:
        return "refused"
    return "missed" if r.returncode == 0 and " failed=0 " in text else "caught"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--files", nargs="*", default=CORE)
    ap.add_argument("--per-file", type=int, default=8)
    ap.add_argument("--tests", default="")
    ap.add_argument("--seed", type=int, default=2026)
    ap.add_argument("--out", default="target/mutants")
    ap.add_argument("--shard", default="0/1")
    a = ap.parse_args()
    root = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
    part, parts = (int(x) for x in a.shard.split("/"))
    env = dict(os.environ, BLOOD_TOOLCHAIN=toolchain(root))
    env["PATH"] = os.path.expanduser("~/.blood/bin") + os.pathsep + env["PATH"]
    os.makedirs(os.path.join(root, a.out), exist_ok=True)
    report = os.path.join(root, a.out, f"shard-{part}of{parts}.txt")
    todo = plan(root, a.files, a.per_file, a.seed)
    tally = {"caught": 0, "missed": 0, "refused": 0}
    with open(report, "w") as log:
        for k, (f, i, c, old, new) in enumerate(todo):
            if k % parts != part:
                continue
            path = os.path.join(root, f)
            with open(path) as fh:
                original = fh.read()
            lines = original.split("\n")
            was = lines[i]
            lines[i] = was[:c] + new + was[c + len(old):]
            try:
                with open(path, "w") as fh:
                    fh.write("\n".join(lines))
                how = run_tests(root, env, a.tests)
            finally:
                with open(path, "w") as fh:
                    fh.write(original)
            tally[how] += 1
            log.write(f"#{k} {how} {f}:{i + 1} [{old.strip()} -> {new.strip()}] {was.strip()[:150]}\n")
            log.flush()
    print(f"mutants: caught={tally['caught']} missed={tally['missed']} refused={tally['refused']} -> {report}")
    return 1 if tally["missed"] else 0


if __name__ == "__main__":
    sys.exit(main())
