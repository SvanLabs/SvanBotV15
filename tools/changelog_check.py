#!/usr/bin/env -S python3 -I
"""Require a detailed CHANGELOG.md entry on every update touching src/, tools/, or deploy/.

Usage:
  tools/changelog_check.py [--diff origin/main...HEAD]
  tools/changelog_check.py --files FILE [FILE ...] --changelog-bullets N
"""
import argparse
import os
import re
import subprocess
import sys

CODE_PREFIXES = ('src/', 'tools/', 'deploy/')
BULLET_RE = re.compile(r'^\+\s*-\s+\S+')


def needs_changelog(files):
    return any(f.replace('\\', '/').lstrip('./').startswith(CODE_PREFIXES) for f in files)


def added_changelog_bullets(diff_text):
    return sum(1 for line in diff_text.splitlines() if BULLET_RE.match(line))


def check_git_diff(diff_spec, root):
    p_files = subprocess.run(
        ['git', '-C', root, 'diff', '--name-only', diff_spec],
        capture_output=True, text=True, timeout=15,
    )
    if p_files.returncode != 0:
        raise RuntimeError(p_files.stderr.strip() or f'git diff --name-only failed for {diff_spec}')
    files = [line.strip() for line in p_files.stdout.splitlines() if line.strip()]
    if not needs_changelog(files):
        return (True, 'no src/, tools/, or deploy/ changes')
    if 'CHANGELOG.md' not in files:
        return (False, 'code/tool/deploy changes require a detailed CHANGELOG.md bullet entry')
    p_patch = subprocess.run(
        ['git', '-C', root, 'diff', diff_spec, '--', 'CHANGELOG.md'],
        capture_output=True, text=True, timeout=15,
    )
    if p_patch.returncode != 0:
        raise RuntimeError(p_patch.stderr.strip() or 'git diff CHANGELOG.md failed')
    count = added_changelog_bullets(p_patch.stdout)
    if count < 1:
        return (False, 'CHANGELOG.md changed but no new bullet entry (`- ...`) was added')
    return (True, f'CHANGELOG.md updated with {count} new bullet entry/entries')


def main(argv=None):
    p = argparse.ArgumentParser(prog='changelog_check.py', description=__doc__.splitlines()[0])
    p.add_argument('--diff', default='origin/main...HEAD', help='Git diff range to check')
    p.add_argument('--root', default=os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    args = p.parse_args(argv)
    try:
        ok, msg = check_git_diff(args.diff, args.root)
    except (OSError, RuntimeError, subprocess.SubprocessError) as e:
        print(f'changelog-check: {e}', file=sys.stderr)
        return 1
    if not ok:
        print(f'changelog-check FAIL: {msg}', file=sys.stderr)
        return 1
    print(f'changelog-check OK: {msg}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
