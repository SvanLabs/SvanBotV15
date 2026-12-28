#!/usr/bin/env bash
# What a full disk does to the bots' logs: tools/full_disk.sh PROGRAM, which is svan.sim.fulldisk.main, built.
# Works on a disk of 128 KB in memory that only this script sees. Every line must be whole, and the first line
# written after there is room again must be there. Exit 3: this computer doesn't allow such a disk.
set -euo pipefail
program=$(realpath "$1")
unshare -rm true 2>/dev/null || { echo "no private disk possible here"; exit 3; }
exec unshare -rm bash -euc '
d=$(mktemp -d); trap "umount $d; rmdir $d" EXIT; mount -t tmpfs -o size=128k tmpfs "$d"
head -c 60000 /dev/zero >"$d/ballast"
"$0" "$d"
python3 -I - "$d/hands.jsonl" <<P
import json, sys
rows = open(sys.argv[1]).read().splitlines(); broken = 0; last = None
for r in rows:
    try: last = json.loads(r)["n"]
    except ValueError: broken += 1
print(f"{len(rows)} lines, {broken} broken, the one after there was room again:", "there" if last == 999 else "lost")
sys.exit(broken > 0 or last != 999)
P' "$program"
