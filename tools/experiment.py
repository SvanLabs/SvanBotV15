#!/usr/bin/env -S python3 -I
"""Pre-register champion/challenger experiments and keep their result ledger.
  tools/experiment.py open NAME --hypothesis TEXT --metric bb/100 --tables N --alpha 0.05 --stop TEXT --owner TEXT
  tools/experiment.py verify ID [--tables N]
  tools/experiment.py gate-check ID [--tables N] [--stage STAGE]
  tools/experiment.py record ID --result TEXT --verdict pass|fail|not-proven --evidence PATH [--stage STAGE] [--p-value P]
  tools/experiment.py promote-check ID
  tools/experiment.py multiplicity --alpha A --p P [P ...] [--method holm|bh] [--json]
  tools/experiment.py lab [--out PATH]
  tools/experiment.py check-frozen

A manifest is written once to docs/experiments/manifests/<id>.json and is never overwritten. Its fields are sealed by
a SHA-256 hash; verify refuses a changed primary metric, alpha, table count, stop rule or any other field. Results append
to docs/experiments/ledger.jsonl only when the manifest exists and verifies, and every ledger row carries all
pre-registered fields. gate-check refuses a gate whose manifest is missing, whose table count differs, or whose stage
already has a verdict. check-frozen refuses duplicate names in docs/field/frozen.md. Promotion requires a passing
challenger/champion gate plus recorded shadow and one-bot canary outcomes. multiplicity reports Holm-Bonferroni or
Benjamini-Hochberg decisions for synthetic or pre-registered p-values. lab prints Lab page experiment rows from the ledger.
"""
import argparse
import hashlib
import json
import math
import os
import re
import subprocess
import sys
import time
from collections import Counter

HERE = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.dirname(HERE)
ID_RE = re.compile(r'^[A-Za-z0-9][A-Za-z0-9._-]*$')
FIELDS = ('id', 'hypothesis', 'metric', 'tables', 'alpha', 'stop', 'owner', 'timestamp', 'git_commit', 'hash')
OPTIONAL_FIELDS = ('predicted_fixes', 'predicted_regressions')
STAGES = ('result', 'challenger', 'champion', 'panel', 'shadow', 'canary')
VERDICTS = ('pass', 'fail', 'not-proven')
GATE_STAGES = ('challenger', 'champion')


class ExperimentError(Exception):
    pass


def paths():
    root = os.environ.get('SVAN_EXPERIMENT_ROOT') or REPO_ROOT
    return (os.path.join(root, 'docs', 'experiments', 'manifests'),
            os.path.join(root, 'docs', 'experiments', 'ledger.jsonl'),
            os.path.join(root, 'docs', 'field', 'frozen.md'))


def canonical(manifest):
    body = {k: v for k, v in manifest.items() if k != 'hash'}
    return json.dumps(body, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode('utf-8')


def digest(manifest):
    return hashlib.sha256(canonical(manifest)).hexdigest()


def git_commit(root):
    for place in (root, REPO_ROOT):
        try:
            p = subprocess.run(['git', '-C', place, 'rev-parse', 'HEAD'],
                               capture_output=True, text=True, timeout=5)
        except (OSError, subprocess.SubprocessError):
            continue
        if p.returncode == 0 and p.stdout.strip():
            return p.stdout.strip()
    return 'unknown'


def valid_id(name):
    return bool(name and ID_RE.match(name))


def manifest_path(name):
    if not valid_id(name):
        raise ExperimentError(f'bad experiment id {name!r}: use letters, digits, dot, dash or underscore')
    return os.path.join(paths()[0], name + '.json')


def _clean_list(values):
    out = []
    for raw in values or ():
        for part in str(raw).split(','):
            item = part.strip()
            if item:
                out.append(item)
    return out


def check_manifest(data, name):
    if not isinstance(data, dict):
        raise ExperimentError('manifest is not a JSON object')
    keys = set(data)
    required = set(FIELDS)
    allowed = required | set(OPTIONAL_FIELDS)
    if not required <= keys or not keys <= allowed:
        missing = sorted(required - keys)
        extra = sorted(keys - allowed)
        raise ExperimentError(f'manifest fields changed (missing {missing}, extra {extra})')
    for key in OPTIONAL_FIELDS:
        if key in data:
            val = data[key]
            if not isinstance(val, list) or not all(isinstance(x, str) and x.strip() for x in val):
                raise ExperimentError(f'manifest field {key} must be a list of non-empty strings')
    if data['id'] != name:
        raise ExperimentError(f'manifest id is {data["id"]!r}, expected {name!r}')
    for key in ('hypothesis', 'metric', 'stop', 'owner', 'timestamp', 'git_commit'):
        if not isinstance(data[key], str) or not data[key].strip():
            raise ExperimentError(f'manifest field {key} is missing or empty')
    if isinstance(data['tables'], bool) or not isinstance(data['tables'], int) or data['tables'] <= 0:
        raise ExperimentError('manifest tables must be a positive integer')
    if (isinstance(data['alpha'], bool) or not isinstance(data['alpha'], (int, float))
            or not math.isfinite(data['alpha']) or not 0 < data['alpha'] < 1):
        raise ExperimentError('manifest alpha must be between 0 and 1')
    if not isinstance(data['hash'], str) or data['hash'] != digest(data):
        raise ExperimentError('manifest hash mismatch: fields were changed after open')


def ledger_rows(ledger):
    if not os.path.exists(ledger):
        return []
    rows = []
    with open(ledger, encoding='utf-8') as f:
        for n, line in enumerate(f, 1):
            if not line.strip():
                continue
            try:
                row = json.loads(line)
            except json.JSONDecodeError as e:
                raise ExperimentError(f'ledger line {n} is not JSON: {e}')
            if not isinstance(row, dict):
                raise ExperimentError(f'ledger line {n} is not an object')
            rows.append(row)
    return rows


def load_verified(name):
    path = manifest_path(name)
    if not os.path.exists(path):
        raise ExperimentError(f'no manifest for {name!r} at {path}')
    try:
        with open(path, encoding='utf-8') as f:
            data = json.load(f)
    except (OSError, json.JSONDecodeError) as e:
        raise ExperimentError(f'cannot read manifest {name!r}: {e}')
    check_manifest(data, name)
    # A ledger record pins the manifest hash; later edits plus a new hash still disagree with it.
    for row in ledger_rows(paths()[1]):
        if row.get('id') == name and row.get('manifest_hash') not in (None, data['hash']):
            raise ExperimentError(f'manifest hash for {name!r} disagrees with the ledger')
    return data


def open_experiment(name, args):
    path = manifest_path(name)
    if not math.isfinite(args.alpha) or not 0 < args.alpha < 1:
        raise ExperimentError('alpha must be between 0 and 1')
    if args.tables <= 0:
        raise ExperimentError('tables must be a positive integer')
    for key in ('hypothesis', 'metric', 'stop', 'owner'):
        if not getattr(args, key).strip():
            raise ExperimentError(f'--{key} must not be empty')
    if os.path.exists(path):
        raise ExperimentError(f'experiment {name!r} already exists: manifests are never overwritten')
    manifest = {
        'id': name,
        'hypothesis': args.hypothesis,
        'metric': args.metric,
        'tables': args.tables,
        'alpha': args.alpha,
        'stop': args.stop,
        'owner': args.owner,
        'timestamp': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()),
        'git_commit': git_commit(os.environ.get('SVAN_EXPERIMENT_ROOT') or REPO_ROOT),
    }
    pred_fixes = _clean_list(getattr(args, 'predicted_fixes', None))
    pred_regs = _clean_list(getattr(args, 'predicted_regressions', None))
    if pred_fixes:
        manifest['predicted_fixes'] = pred_fixes
    if pred_regs:
        manifest['predicted_regressions'] = pred_regs
    manifest['hash'] = digest(manifest)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    try:
        with open(path, 'x', encoding='utf-8') as f:
            json.dump(manifest, f, indent=2, sort_keys=True)
            f.write('\n')
    except FileExistsError:
        raise ExperimentError(f'experiment {name!r} already exists: manifests are never overwritten')
    print(f'opened {name}: metric={manifest["metric"]} tables={manifest["tables"]} '
          f'alpha={manifest["alpha"]:g} owner={manifest["owner"]} commit={manifest["git_commit"]}')
    print(f'  manifest: {path}')
    print(f'  hash: {manifest["hash"]}')
    return manifest


def verify_experiment(name, tables=None):
    data = load_verified(name)
    if tables is not None and data['tables'] != tables:
        raise ExperimentError(f'manifest tables is {data["tables"]}, gate asked for {tables}')
    print(f'verified {name}: metric={data["metric"]} tables={data["tables"]} '
          f'alpha={data["alpha"]:g} owner={data["owner"]} commit={data["git_commit"]}')
    print(f'  hash: {data["hash"]}')
    return data


def gate_check(name, args):
    data = load_verified(name)
    if args.tables is not None and data['tables'] != args.tables:
        raise ExperimentError(f'manifest tables is {data["tables"]}, gate asked for {args.tables}')
    if args.stage:
        if args.stage not in STAGES:
            raise ExperimentError(f'unknown stage {args.stage!r}')
        for row in ledger_rows(paths()[1]):
            if row.get('id') == name and row.get('stage') == args.stage and row.get('verdict') in VERDICTS:
                raise ExperimentError(
                    f'{name!r} already has a {args.stage} verdict ({row.get("verdict")}) at '
                    f'{row.get("timestamp")}: open a new manifest')
    print(f'ok {name} tables={data["tables"]} hash={data["hash"]}')
    return data


def record_experiment(name, args):
    data = load_verified(name)
    stage = getattr(args, 'stage', 'result')
    if stage not in STAGES:
        raise ExperimentError(f'stage must be one of {", ".join(STAGES)}')
    if args.verdict not in VERDICTS:
        raise ExperimentError('verdict must be pass, fail or not-proven')
    if not args.result.strip():
        raise ExperimentError('--result must not be empty')
    if not args.evidence.strip():
        raise ExperimentError('--evidence must not be empty')
    p_value = getattr(args, 'p_value', None)
    if p_value is not None and (not math.isfinite(p_value) or not 0 <= p_value <= 1):
        raise ExperimentError('--p-value must be between 0 and 1')
    _, ledger, _ = paths()
    row = {
        'timestamp': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()),
        'id': name,
        'stage': stage,
        'verdict': args.verdict,
        'result': args.result,
        'evidence': args.evidence,
        'manifest_hash': data['hash'],
        'hypothesis': data['hypothesis'],
        'metric': data['metric'],
        'tables': data['tables'],
        'alpha': data['alpha'],
        'stop': data['stop'],
        'owner': data['owner'],
        'git_commit': data['git_commit'],
    }
    for key in OPTIONAL_FIELDS:
        if key in data:
            row[key] = data[key]
    obs_regs = _clean_list(getattr(args, 'observed_regressions', None))
    if obs_regs:
        row['observed_regressions'] = obs_regs
    if p_value is not None:
        row['p_value'] = p_value
    os.makedirs(os.path.dirname(ledger), exist_ok=True)
    with open(ledger, 'a', encoding='utf-8') as f:
        f.write(json.dumps(row, sort_keys=True, ensure_ascii=False) + '\n')
    print(f'recorded {name}: verdict={args.verdict}; stage={stage}; result={args.result}')
    print(f'  primary: metric={data["metric"]} tables={data["tables"]} alpha={data["alpha"]:g}')
    print(f'  evidence: {args.evidence}')
    print(f'  ledger: {ledger}')
    return row


def promote_check(name, require_panel=False):
    data = load_verified(name)
    rows = [r for r in ledger_rows(paths()[1])
            if r.get('id') == name and r.get('manifest_hash') == data['hash']]
    latest = {}
    for r in rows:
        stage = r.get('stage', 'result')
        if stage in STAGES and r.get('verdict') in VERDICTS:
            latest[stage] = r
    gate = None
    for stage in GATE_STAGES:
        if stage in latest:
            gate = latest[stage]
    if gate is None or gate.get('verdict') != 'pass':
        raise ExperimentError(f'{name!r} has no passing challenger/champion gate recorded')
    required_stages = ('panel', 'shadow', 'canary') if require_panel else ('shadow', 'canary')
    for stage in required_stages:
        row = latest.get(stage)
        if row is None:
            raise ExperimentError(f'{name!r} is missing a recorded {stage} outcome before promotion')
        if row.get('verdict') != 'pass':
            raise ExperimentError(f'{name!r} {stage} outcome is {row.get("verdict")!r}, not pass')
    panel_note = ' panel=pass' if require_panel else ''
    print(f'ready to promote {name}: gate={gate.get("stage")}{panel_note} shadow=pass canary=pass')
    print(f'  hash: {data["hash"]}')
    print('  promotion still requires a reviewed PR and the normal release gate')
    return data


def contract_check(name, observed_fixes=None, observed_regressions=None, as_json=False):
    """Compare pre-registered predicted_fixes / predicted_regressions against observed outcomes."""
    data = load_verified(name)
    pred_fixes = set(data.get('predicted_fixes', ()))
    pred_regs = set(data.get('predicted_regressions', ()))
    obs_fixes = set(_clean_list(observed_fixes))
    obs_regs = set(_clean_list(observed_regressions))
    if not obs_regs:
        for row in ledger_rows(paths()[1]):
            if row.get('id') == name and row.get('manifest_hash') == data['hash']:
                obs_regs.update(row.get('observed_regressions', ()))
    tp_reg = sorted(pred_regs & obs_regs)
    fp_reg = sorted(pred_regs - obs_regs)
    fn_reg = sorted(obs_regs - pred_regs)
    reg_precision = (len(tp_reg) / len(pred_regs)) if pred_regs else None
    reg_recall = (len(tp_reg) / len(obs_regs)) if obs_regs else None
    fix_hits = sorted(pred_fixes & obs_fixes)
    fix_misses = sorted(pred_fixes - obs_fixes)
    report = {
        'id': name,
        'predicted_fixes': sorted(pred_fixes),
        'observed_fixes': sorted(obs_fixes),
        'fix_hits': fix_hits,
        'fix_misses': fix_misses,
        'predicted_regressions': sorted(pred_regs),
        'observed_regressions': sorted(obs_regs),
        'regression_hits': tp_reg,
        'regression_false_alarms': fp_reg,
        'regression_missed': fn_reg,
        'regression_precision': reg_precision,
        'regression_recall': reg_recall,
    }
    if as_json:
        print(json.dumps(report, indent=2, sort_keys=True))
    else:
        print(f'contract {name}: fixes hit={len(fix_hits)} miss={len(fix_misses)}; '
              f'regressions hit={len(tp_reg)} missed={len(fn_reg)} false_alarm={len(fp_reg)}')
        if reg_precision is not None:
            print(f'  regression precision={reg_precision:.3f}')
        if reg_recall is not None:
            print(f'  regression recall={reg_recall:.3f}')
    return report


def _pvalues(values):
    out = []
    for p in values:
        if not math.isfinite(p) or not 0 <= p <= 1:
            raise ExperimentError('p-values must be between 0 and 1')
        out.append(float(p))
    return out


def holm_bonferroni(alpha, pvalues):
    """Holm step-down family-wise decisions; returns entries sorted by p-value."""
    if not math.isfinite(alpha) or not 0 < alpha < 1:
        raise ExperimentError('alpha must be between 0 and 1')
    ps = _pvalues(pvalues)
    m = len(ps)
    order = sorted(range(m), key=lambda i: ps[i])
    out = []
    still = True
    for rank, i in enumerate(order, start=1):
        threshold = alpha / (m - rank + 1)
        reject = still and ps[i] <= threshold
        if not reject:
            still = False
        out.append({'rank': rank, 'p': ps[i], 'threshold': threshold, 'reject': reject})
    return out


def benjamini_hochberg(alpha, pvalues):
    """Benjamini-Hochberg FDR decisions; returns entries sorted by p-value with q-values."""
    if not math.isfinite(alpha) or not 0 < alpha < 1:
        raise ExperimentError('alpha must be between 0 and 1')
    ps = _pvalues(pvalues)
    m = len(ps)
    order = sorted(range(m), key=lambda i: ps[i])
    q = [0.0] * m
    running = 1.0
    for rank in range(m, 0, -1):
        i = order[rank - 1]
        running = min(running, ps[i] * m / rank)
        q[i] = running
    return [{'rank': rank, 'p': ps[i], 'q_value': q[i], 'reject': q[i] <= alpha}
            for rank, i in enumerate(order, start=1)]


def multiplicity_policy(alpha, pvalues, method):
    if method == 'holm':
        return holm_bonferroni(alpha, pvalues)
    if method == 'bh':
        return benjamini_hochberg(alpha, pvalues)
    raise ExperimentError('method must be holm or bh')


def result_metrics(result):
    """Pull the chip delta and 95% interval out of a gate result line, when present."""
    text = str(result or '')
    ci = re.search(r'95%\s*CI\s*([+-]?\d+(?:\.\d+)?)\s*(?:\.\.|to)\s*([+-]?\d+(?:\.\d+)?)', text)
    if ci is None:
        ci = re.search(r',\s*([+-]?\d+(?:\.\d+)?)\s+to\s+([+-]?\d+(?:\.\d+)?)', text)
    ci_pair = [float(ci.group(1)), float(ci.group(2))] if ci is not None else None

    if text.lstrip().startswith('|'):
        cells = [c.strip() for c in text.strip().strip('|').split('|')]
        # Championship Markdown row: | Strategy | All hands | first ahead by | ... |
        scope = cells[2] if len(cells) >= 3 and re.search(r'[+-]?\d', cells[2]) else (cells[1] if len(cells) >= 2 else text)
    elif 'all:' in text:
        scope = text.split('all:', 1)[1]
    elif re.search(r'\b(?:overall\s*[=:]?|diff\s*[=:]?|tables\s*:)\s*[+-]?\d', text):
        scope = re.split(r'\b(?:overall\s*[=:]?|diff\s*[=:]?|tables\s*:)\s*', text, maxsplit=1)[1]
    else:
        scope = text

    m = re.search(r'([+-]?\d+(?:\.\d+)?)\s*(?:chips|bb/100|nats)', scope)
    if m is None:
        m = re.search(r'([+-]?\d+(?:\.\d+)?)', scope)
    if not m:
        return {}
    delta = float(m.group(1))
    if ci_pair is not None and not (min(ci_pair) <= delta <= max(ci_pair)):
        m2 = re.search(r'([+-]?\d+(?:\.\d+)?)\s*(?:chips|bb/100|nats)', text)
        if m2 and min(ci_pair) <= float(m2.group(1)) <= max(ci_pair):
            delta = float(m2.group(1))

    out = {'delta': delta}
    if ci_pair is not None:
        out['ci'] = ci_pair
    else:
        pm = re.search(r'±\s*(\d+(?:\.\d+)?)', scope)
        if pm is None:
            pm = re.search(r'±\s*(\d+(?:\.\d+)?)', text)
        if pm is not None:
            half = float(pm.group(1))
            out['ci_halfwidth'] = half
            out['ci'] = [round(delta - half, 6), round(delta + half, 6)]
    return out


def lab_entries():
    rows = ledger_rows(paths()[1])
    chosen = {}
    for row in rows:
        if row.get('stage', 'result') in ('result', 'challenger', 'champion') and row.get('verdict') in VERDICTS:
            chosen[row.get('id', '')] = row
    verdicts = {'pass': 'kept', 'fail': 'dropped', 'not-proven': 'unproven'}
    statuses = {'pass': 'passed', 'fail': 'failed', 'not-proven': 'unproven'}
    entries = []
    for name in sorted(chosen):
        row = chosen[name]
        hypothesis = row.get('hypothesis', '')
        metric = row.get('metric', '')
        tables = row.get('tables', '')
        alpha = row.get('alpha', '')
        stop = row.get('stop', '')
        timestamp = str(row.get('timestamp', ''))
        test = f'{metric}, {tables} tables, alpha {alpha:g}; {stop}' if isinstance(alpha, (int, float)) else f'{metric}, {tables} tables; {stop}'
        evidence = row.get('evidence', '')
        note = f'evidence: {evidence}'
        if 'p_value' in row:
            note += f'; p={row["p_value"]:g}'
        links = {}
        manifest_rel = f'docs/experiments/manifests/{name}.json'
        if os.path.exists(os.path.join(REPO_ROOT, manifest_rel)):
            links['manifest'] = manifest_rel
        if isinstance(evidence, str) and evidence:
            links['evidence'] = evidence
        entry = {
            'date': timestamp[:10],
            'id': name,
            'name': name,
            'idea': hypothesis,
            'test': test,
            'result': row.get('result', ''),
            'verdict': verdicts.get(row.get('verdict', ''), 'unproven'),
            'status': statuses.get(row.get('verdict', ''), 'unproven'),
            'metric': metric,
            'tables': tables,
            'alpha': alpha,
            'note': note,
        }
        entry.update(result_metrics(entry['result']))
        if links:
            entry['links'] = links
        entries.append(entry)
    # Manifests with no recorded outcome yet are queued work, not hidden.
    manifest_dir = paths()[0]
    if os.path.isdir(manifest_dir):
        for fn in sorted(os.listdir(manifest_dir)):
            if not fn.endswith('.json'):
                continue
            name = fn[:-5]
            if name in chosen:
                continue
            try:
                with open(os.path.join(manifest_dir, fn), encoding='utf-8') as f:
                    manifest = json.load(f)
                check_manifest(manifest, name)
            except (OSError, ValueError, ExperimentError):
                continue
            entries.append({
                'date': str(manifest.get('timestamp', ''))[:10],
                'id': name,
                'name': name,
                'idea': manifest.get('hypothesis', ''),
                'test': f'{manifest.get("metric", "")}, {manifest.get("tables", "")} tables, alpha {manifest.get("alpha", 0):g}; {manifest.get("stop", "")}',
                'result': 'queued',
                'verdict': 'unproven',
                'status': 'queued',
                'metric': manifest.get('metric', ''),
                'tables': manifest.get('tables', ''),
                'alpha': manifest.get('alpha', 0),
                'note': 'no ledger result yet',
                'links': {'manifest': f'docs/experiments/manifests/{name}.json'},
            })
    return entries


def lab_export(out=None):
    entries = lab_entries()
    text = json.dumps(entries, indent=2, ensure_ascii=False) + '\n'
    if out:
        parent = os.path.dirname(os.path.abspath(out))
        os.makedirs(parent, exist_ok=True)
        tmp = out + '.tmp'
        with open(tmp, 'w', encoding='utf-8') as f:
            f.write(text)
        os.chmod(tmp, 0o644)
        os.replace(tmp, out)
        print(f'wrote {len(entries)} experiment row(s) to {out}')
    else:
        sys.stdout.write(text)
    return entries


def frozen_names(path):
    names = []
    if not os.path.exists(path):
        raise ExperimentError(f'missing frozen ledger: {path}')
    with open(path, encoding='utf-8') as f:
        for line in f:
            line = line.strip()
            if not line.startswith('|'):
                continue
            cells = [c.strip() for c in line.strip('|').split('|')]
            if len(cells) < 3:
                continue
            name = cells[0]
            if not name or name == 'Name' or set(name) <= set('-: '):
                continue
            names.append(name)
    return names


def check_frozen(path=None):
    path = path or paths()[2]
    names = frozen_names(path)
    dupes = sorted(name for name, count in Counter(names).items() if count > 1)
    if dupes:
        raise ExperimentError(f'duplicate frozen names: {", ".join(dupes)}')
    print(f'frozen names: {len(names)}, duplicates: none')
    return names


def parser():
    p = argparse.ArgumentParser(prog='experiment.py', description=__doc__.splitlines()[0])
    sub = p.add_subparsers(dest='command', required=True)
    o = sub.add_parser('open', help='write a new immutable pre-registration manifest')
    o.add_argument('name')
    o.add_argument('--hypothesis', required=True)
    o.add_argument('--metric', required=True)
    o.add_argument('--tables', required=True, type=int)
    o.add_argument('--alpha', required=True, type=float)
    o.add_argument('--stop', required=True)
    o.add_argument('--owner', required=True)
    o.add_argument('--predicted-fixes', action='append', default=[], help='Metric(s) expected to improve')
    o.add_argument('--predicted-regressions', action='append', default=[], help='Metric(s) that might regress')
    o.set_defaults(run=lambda a: open_experiment(a.name, a))
    v = sub.add_parser('verify', help='check a manifest hash and fields')
    v.add_argument('id')
    v.add_argument('--tables', type=int)
    v.set_defaults(run=lambda a: verify_experiment(a.id, a.tables))
    g = sub.add_parser('gate-check', help='refuse a gate without a valid manifest, matching tables and unused stage')
    g.add_argument('id')
    g.add_argument('--tables', type=int)
    g.add_argument('--stage', choices=STAGES)
    g.set_defaults(run=lambda a: gate_check(a.id, a))
    r = sub.add_parser('record', help='append a result to the ledger')
    r.add_argument('id')
    r.add_argument('--result', required=True)
    r.add_argument('--verdict', required=True, choices=VERDICTS)
    r.add_argument('--evidence', required=True)
    r.add_argument('--stage', choices=STAGES, default='result')
    r.add_argument('--p-value', type=float)
    r.add_argument('--observed-regressions', action='append', default=[], help='Observed regression metric(s)')
    r.set_defaults(run=lambda a: record_experiment(a.id, a))
    pr = sub.add_parser('promote-check', help='require passing gate, shadow and canary records before promotion')
    pr.add_argument('id')
    pr.add_argument('--require-panel', action='store_true', help='also require a passing regression panel record')
    pr.set_defaults(run=lambda a: promote_check(a.id, a.require_panel))
    cc = sub.add_parser('contract-check', help='compare predicted fixes/regressions against observed outcomes')
    cc.add_argument('id')
    cc.add_argument('--observed-fixes', action='append', default=[])
    cc.add_argument('--observed-regressions', action='append', default=[])
    cc.add_argument('--json', action='store_true')
    cc.set_defaults(run=lambda a: contract_check(a.id, a.observed_fixes, a.observed_regressions, a.json))
    m = sub.add_parser('multiplicity', help='Holm-Bonferroni or Benjamini-Hochberg decisions for p-values')
    m.add_argument('--alpha', required=True, type=float)
    m.add_argument('--p', nargs='+', required=True, type=float)
    m.add_argument('--method', choices=('holm', 'bh'), default='holm')
    m.add_argument('--json', action='store_true')
    m.set_defaults(run=lambda a: multiplicity_cli(a))
    s = sub.add_parser('lab', help='print Lab page experiment rows from the ledger')
    s.add_argument('--out')
    s.set_defaults(run=lambda a: lab_export(a.out))
    c = sub.add_parser('check-frozen', help='check docs/field/frozen.md for duplicate frozen names')
    c.set_defaults(run=lambda a: check_frozen())
    return p


def multiplicity_cli(args):
    tests = multiplicity_policy(args.alpha, args.p, args.method)
    if args.json:
        print(json.dumps({'method': args.method, 'alpha': args.alpha, 'tests': tests}, sort_keys=True))
        return tests
    for t in tests:
        if args.method == 'holm':
            print(f"rank {t['rank']}: p={t['p']:g} threshold={t['threshold']:g} {'reject' if t['reject'] else 'keep'}")
        else:
            print(f"rank {t['rank']}: p={t['p']:g} q={t['q_value']:g} {'reject' if t['reject'] else 'keep'}")
    return tests


def main(argv=None):
    args = parser().parse_args(argv)
    try:
        args.run(args)
    except ExperimentError as e:
        print(f'experiment: {e}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
