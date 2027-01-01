#!/usr/bin/env -S python3 -I
"""Cross-area dependency and regression-panel impact analyzer for SvanBot V15.

Scans `src/<area>/*.blood` for `svan.<other_area>` references (excluding comments
and `*_tests.blood`), builds the reverse dependency graph, and given changed files
(or `--diff REF`), reports direct and transitive affected areas plus the targeted
`blood test --release --guard -k ...` filters to run.

Usage:
  tools/impact.py FILE [FILE ...] [--json]
  tools/impact.py --diff origin/main...HEAD [--json]
  tools/impact.py --graph [--json]
"""
import argparse
import collections
import json
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.dirname(HERE)
REF_RE = re.compile(r'\bsvan\.([a-z][a-z0-9_]*)\b')


def strip_line_comment(line):
    idx = line.find('//')
    return line if idx < 0 else line[:idx]


def discover_areas(src_dir):
    if not os.path.isdir(src_dir):
        return []
    return sorted(
        entry for entry in os.listdir(src_dir)
        if os.path.isdir(os.path.join(src_dir, entry)) and not entry.startswith('.')
    )


def build_dependency_graph(root=REPO_ROOT):
    """Return (deps, rev_deps) mapping area -> sorted list of depended-on / dependent areas."""
    src_dir = os.path.join(root, 'src')
    areas = set(discover_areas(src_dir))
    deps = {a: set() for a in areas}
    for area in areas:
        area_dir = os.path.join(src_dir, area)
        for dirpath, _, filenames in os.walk(area_dir):
            for name in filenames:
                if not name.endswith('.blood') or name.endswith('_tests.blood'):
                    continue
                path = os.path.join(dirpath, name)
                with open(path, encoding='utf-8', errors='replace') as f:
                    for raw in f:
                        line = strip_line_comment(raw)
                        for m in REF_RE.finditer(line):
                            target = m.group(1)
                            if target != area and target in areas:
                                deps[area].add(target)
    rev = {a: set() for a in areas}
    for area, targets in deps.items():
        for target in targets:
            rev[target].add(area)
    return ({a: sorted(v) for a, v in sorted(deps.items())},
            {a: sorted(v) for a, v in sorted(rev.items())})


def area_of_path(path, areas):
    norm = path.replace('\\', '/').lstrip('./')
    parts = norm.split('/')
    if len(parts) >= 2 and parts[0] == 'src' and parts[1] in areas:
        return parts[1]
    return None


def affected_areas(changed_files, root=REPO_ROOT):
    deps, rev = build_dependency_graph(root)
    known = set(deps)
    direct = sorted({a for f in changed_files if (a := area_of_path(f, known))})
    seen = set(direct)
    queue = collections.deque(direct)
    while queue:
        cur = queue.popleft()
        for nxt in rev.get(cur, ()):
            if nxt not in seen:
                seen.add(nxt)
                queue.append(nxt)
    transitive = sorted(seen - set(direct))
    panel = sorted(seen)
    filters = [f'svan.{a}' for a in panel]
    return {
        'direct': direct,
        'transitive': transitive,
        'panel': panel,
        'test_filters': filters,
        'deps': deps,
    }


def git_changed_files(diff_spec, root=REPO_ROOT):
    p = subprocess.run(['git', '-C', root, 'diff', '--name-only', diff_spec],
                       capture_output=True, text=True, timeout=15)
    if p.returncode != 0:
        raise RuntimeError(p.stderr.strip() or f'git diff failed for {diff_spec}')
    return [line.strip() for line in p.stdout.splitlines() if line.strip()]


def main(argv=None):
    p = argparse.ArgumentParser(prog='impact.py', description=__doc__.splitlines()[0])
    p.add_argument('files', nargs='*', help='Changed file paths (repo-relative)')
    p.add_argument('--diff', help='Git diff range, e.g. origin/main...HEAD')
    p.add_argument('--graph', action='store_true', help='Print full area dependency graph')
    p.add_argument('--root', default=REPO_ROOT, help='Repository root directory')
    p.add_argument('--json', action='store_true', help='Output JSON')
    args = p.parse_args(argv)

    if args.graph:
        deps, rev = build_dependency_graph(args.root)
        if args.json:
            print(json.dumps({'deps': deps, 'reverse_deps': rev}, indent=2, sort_keys=True))
        else:
            for area, targets in deps.items():
                print(f'{area} -> {", ".join(targets) if targets else "(none)"}')
        return 0

    changed = list(args.files)
    if args.diff:
        try:
            changed.extend(git_changed_files(args.diff, args.root))
        except (OSError, RuntimeError, subprocess.SubprocessError) as e:
            print(f'impact: {e}', file=sys.stderr)
            return 1

    res = affected_areas(changed, args.root)
    if args.json:
        print(json.dumps({
            'direct': res['direct'],
            'transitive': res['transitive'],
            'panel': res['panel'],
            'test_filters': res['test_filters'],
        }, indent=2, sort_keys=True))
    else:
        print(f'direct: {", ".join(res["direct"]) or "(none)"}')
        print(f'transitive: {", ".join(res["transitive"]) or "(none)"}')
        print(f'panel: {", ".join(res["panel"]) or "(none)"}')
        if res['test_filters']:
            print('tests: ' + ' '.join(f'-k {flt}' for flt in res['test_filters']))
    return 0


if __name__ == '__main__':
    sys.exit(main())
