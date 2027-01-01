#!/usr/bin/env -S python3 -I
"""What the website's Lab page shows: the nets from `docs/nets.md`, and experiments and gates from
the experiments registry, into one lab JSON. Checked-in equivalent of the server script
`~/bin/svan-lab` (TKT-0220); run it from a fresh checkout — the daily job pulls first, so the
working tree's `docs/nets.md` is the latest main's.

Usage:
  tools/lab_build.py OUT [--nets-md PATH] [--experiments PATH] [--known PATH] [--at MS]

Defaults: `docs/nets.md` here, `~/brain/v15-repo-docs/plan/experiments.json`,
`~/reports/known.json` (the daily job's knowledge rows; absent or damaged leaves the key out,
as on the server), and the current time in Unix milliseconds. Written via OUT.tmp, mode 0644,
atomic replace — the same hand-off the website already reads.
"""
import json
import os
import re
import sys
import time

HOME = os.path.expanduser("~")


def nets_of(doc):
    """The 7-column net rows of `docs/nets.md`, backticks and pipes stripped, as on the server."""
    nets = [[c.strip().strip("`") for c in line.strip("|").split("|")]
            for line in doc.splitlines() if re.match(r"\| `\S+\.net` \|", line)]
    return [n for n in nets if len(n) == 7]


def build(out, nets_md, experiments_path, known_path, at, opp_path=None):
    doc = open(nets_md, encoding="utf-8").read()
    nets = nets_of(doc)
    plan = json.load(open(experiments_path, encoding="utf-8"))
    # What each kind of decision brings, counted by tools/daily.sh.
    try:
        plan["knowledge"] = json.load(open(known_path, encoding="utf-8"))
    except (OSError, ValueError):
        pass
    if opp_path:
        try:
            plan["opponent_v2"] = json.load(open(opp_path, encoding="utf-8"))
        except (OSError, ValueError):
            pass
    with open(out + ".tmp", "w", encoding="utf-8") as f:
        json.dump({"at": at, "nets": nets, **plan}, f)
    os.chmod(out + ".tmp", 0o644)
    os.replace(out + ".tmp", out)
    print(len(nets), "nets,", len(plan["experiments"]), "experiments,", len(plan["gates"]), "gates")
    return 0


def parse_args(argv):
    out = nets_md = experiments = known = opp = None
    at = int(time.time() * 1000)
    i = 1
    while i < len(argv):
        flag = argv[i]
        if flag in ("--nets-md", "--experiments", "--known", "--opp", "--at"):
            if i + 1 >= len(argv):
                raise SystemExit(f"lab_build.py: {flag} needs a value")
            value = argv[i + 1]
            if flag == "--nets-md":
                nets_md = value
            elif flag == "--experiments":
                experiments = value
            elif flag == "--known":
                known = value
            elif flag == "--opp":
                opp = value
            else:
                try:
                    at = int(value)
                except ValueError:
                    raise SystemExit(f"lab_build.py: --at needs an integer, got {value!r}")
            i += 2
        elif out is None and not flag.startswith("-"):
            out = flag
            i += 1
        else:
            raise SystemExit(f"lab_build.py: unknown option {flag}")
    if out is None:
        raise SystemExit(__doc__)
    return (out, nets_md or "docs/nets.md",
            experiments or f"{HOME}/brain/v15-repo-docs/plan/experiments.json",
            known or f"{HOME}/reports/known.json", at, opp)


if __name__ == "__main__":
    sys.exit(build(*parse_args(sys.argv)))
