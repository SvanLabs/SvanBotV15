#!/usr/bin/env python3
"""Verify src/web/page/ assets stay in sync with src/web/site.blood and index.html.

Checks:
  1. Every file in src/web/page/ is served directly (index.html, page.css, page.js)
     or listed in PICTURES in src/web/site.blood.
  2. Every entry in PICTURES exists on disk in src/web/page/.
  3. Every local <script src="/..."> and <link ... href="/..."> in index.html
     exists on disk and is served by site.blood.
"""
from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PAGE_DIR = ROOT / "src/web/page"
SITE = ROOT / "src/web/site.blood"
DIRECT = {"index.html", "page.css", "page.js"}


def parse_pictures(site_text: str) -> list[str]:
    m = re.search(r"const\s+PICTURES:\s*\[str;\s*(\d+)\]\s*=\s*\[([^\]]+)\]", site_text)
    if not m:
        raise ValueError("PICTURES declaration not found in src/web/site.blood")
    declared = int(m.group(1))
    items = re.findall(r'"([^"]+)"', m.group(2))
    if len(items) != declared:
        raise ValueError(f"PICTURES declares {declared} items but lists {len(items)}")
    return items


def check(root: Path = ROOT) -> list[str]:
    page_dir = root / "src/web/page"
    site_text = (root / "src/web/site.blood").read_text(encoding="utf-8")
    html = (page_dir / "index.html").read_text(encoding="utf-8")
    faults: list[str] = []

    try:
        pictures = parse_pictures(site_text)
    except ValueError as exc:
        return [str(exc)]

    pic_set = set(pictures)
    if len(pic_set) != len(pictures):
        faults.append("PICTURES contains duplicate entries")

    served = DIRECT | pic_set
    on_disk = {p.name for p in page_dir.iterdir() if p.is_file()}

    for missing in sorted(pic_set - on_disk):
        faults.append(f"PICTURES entry missing from src/web/page/: {missing}")
    for unserved in sorted(on_disk - served):
        faults.append(f"src/web/page/{unserved} is not listed in PICTURES or served directly")

    refs = re.findall(r'<(?:script|link)\b[^>]*?\b(?:src|href)="(/[^"]+)"', html)
    for ref in sorted(set(refs)):
        name = ref.lstrip("/")
        if name not in served:
            faults.append(f"index.html references {ref}, which is not served by site.blood")
        if name not in on_disk:
            faults.append(f"index.html references {ref}, which is missing from src/web/page/")

    return faults


def main() -> int:
    faults = check()
    if faults:
        for f in faults:
            print(f"web-assets FAIL: {f}", file=sys.stderr)
        return 1
    pictures = parse_pictures(SITE.read_text(encoding="utf-8"))
    print(f"web-assets OK: {len(DIRECT) + len(pictures)} assets verified")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
