#!/usr/bin/env python3
"""Write src/web/page/changelog.json from the repository's recent commits.

The website shows a changelog window for each entry in Updates > What happened.
That page gets the commit hash and subject from the updater, but not the commit
body, so the body is needed here. Keep this file current with:

    python3 tools/changelog_data.py

Only recent commits are included: the window is for what changed, not the whole
history. The file is static so the page needs no network or git access.
"""
from __future__ import annotations

import json
import re
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "src/web/page/changelog.json"
LIMIT = 200
FIELD = "\x1f"
RECORD = "\x1e"


def git_log() -> list[dict[str, str]]:
    fmt = FIELD.join(["%H", "%h", "%aI", "%s", "%b"]) + RECORD
    raw = subprocess.check_output(
        ["git", "-C", str(ROOT), "log", f"-n{LIMIT}", f"--format={fmt}"],
        text=True,
    )
    commits = []
    for record in raw.split(RECORD):
        record = record.strip("\n")
        if not record:
            continue
        parts = record.split(FIELD)
        if len(parts) < 5:
            continue
        hash, short, date, subject, body = parts[:5]
        pr = re.search(r"#(\d+)", subject)
        commits.append(
            {
                "hash": hash,
                "short": hash[:12],
                "date": date,
                "subject": subject,
                "body": body.strip(),
                "pr": int(pr.group(1)) if pr else None,
            }
        )
    return commits


def main() -> int:
    try:
        commits = git_log()
    except subprocess.CalledProcessError as exc:
        print(f"git log failed: {exc}", file=sys.stderr)
        return 1
    payload = {
        "generated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "commits": commits,
    }
    OUT.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n")
    print(f"wrote {OUT.relative_to(ROOT)} ({len(commits)} commits)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())