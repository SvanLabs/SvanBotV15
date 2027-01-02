#!/usr/bin/env -S python3 -I
"""Read-only 48h Shadow Evaluation baseline snapshot and window checker (LIVE_VERIFICATION_PROTOCOL.md).

Never reads live bot home directories or modifies any live bot state; talks only to the read-only local state API
(default http://127.0.0.1:8015/api/state) or saved JSON snapshots.

Usage:
  tools/shadow_check.py snapshot --experiment ID --out BASELINE.json [--url URL]
  tools/shadow_check.py evaluate --baseline BASELINE.json [--current CUR.json | --url URL]
      [--shadow-replay REPLAY.json] [--min-hours 48] [--min-hands-per-bot 100] [--max-p99-ms 2500]
      [--out REPORT.json]
"""
import argparse
import json
import sys
import time
import urllib.request

DEFAULT_URL = 'http://127.0.0.1:8015/api/state'


def fetch_state(url):
    with urllib.request.urlopen(url, timeout=5) as resp:
        return json.loads(resp.read().decode('utf-8'))


def _int(val, default=0):
    if isinstance(val, (int, float)) and not isinstance(val, bool):
        return int(val)
    return default


def _float(val, default=0.0):
    if isinstance(val, (int, float)) and not isinstance(val, bool):
        return float(val)
    return default


def normalize_snapshot(state, experiment, now_s=None):
    now_s = int(time.time() if now_s is None else now_s)
    ver = state.get('version') if isinstance(state.get('version'), dict) else {}
    live_ver = str(ver.get('live') or '')
    live_sha = live_ver.split()[0] if live_ver else ''
    bots = []
    for b in state.get('bots') or []:
        if not isinstance(b, dict):
            continue
        bots.append({
            'bot': str(b.get('bot') or ''),
            'bank': _int(b.get('bank')),
            'hands': _int(b.get('hands')),
            'net': _int(b.get('net')),
            'trouble': str(b.get('trouble') or ''),
            'state': str(b.get('state') or ''),
            'at': _int(b.get('at')),
        })
    bots.sort(key=lambda x: x['bot'])
    healthy = [b for b in bots if not b['trouble']]
    canary_pick = min(healthy, key=lambda x: x['bank'])['bot'] if healthy else ''
    return {
        'kind': 'shadow_baseline',
        'experiment': experiment,
        'captured_at_utc': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(now_s)),
        'captured_epoch': now_s,
        'shadow_end_utc': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(now_s + 48 * 3600)),
        'shadow_end_epoch': now_s + 48 * 3600,
        'version_live': live_ver,
        'version_sha': live_sha,
        'updater_phase': str(ver.get('phase') or ''),
        'reached': _int(ver.get('reached')),
        'before': _int(ver.get('before')),
        'running_since_ms': _int(ver.get('running_since')),
        'paused': bool(state.get('paused') or False),
        'bots': bots,
        'recommended_canary_bot': canary_pick,
    }


def evaluate_shadow(baseline, current, replay=None, min_hours=48.0, min_hands_per_bot=100, max_p99_ms=2500.0):
    reasons = []
    warnings = []
    elapsed_h = (current['captured_epoch'] - baseline['captured_epoch']) / 3600.0
    if elapsed_h < min_hours:
        reasons.append(f'elapsed_hours={elapsed_h:.2f} < required {min_hours:.1f}h')

    if current.get('paused'):
        reasons.append('bots are paused')
    if current.get('updater_phase') not in ('idle', ''):
        warnings.append(f'updater_phase={current.get("updater_phase")}')
    if len(current.get('bots') or []) < 5:
        reasons.append(f'expected 5 bots, saw {len(current.get("bots") or [])}')

    base_map = {b['bot']: b for b in baseline.get('bots') or []}
    per_bot = []
    for cb in current.get('bots') or []:
        name = cb['bot']
        bb = base_map.get(name, {})
        dhands = cb['hands'] - int(bb.get('hands', 0))
        dnet = cb['net'] - int(bb.get('net', 0))
        dbank = cb['bank'] - int(bb.get('bank', 0))
        if cb['trouble']:
            reasons.append(f'{name} reports trouble: {cb["trouble"]}')
        if dhands < min_hands_per_bot:
            reasons.append(f'{name} hands delta={dhands} < min {min_hands_per_bot}')
        per_bot.append({
            'bot': name,
            'hands_delta': dhands,
            'net_delta': dnet,
            'bank_delta': dbank,
            'trouble': cb['trouble'],
        })

    if replay is not None:
        if _int(replay.get('base_illegal')) > 0:
            reasons.append(f'shadow replay base_illegal={replay.get("base_illegal")}')
        if _int(replay.get('chal_illegal')) > 0:
            reasons.append(f'shadow replay chal_illegal={replay.get("chal_illegal")}')
        if _int(replay.get('chal_safe')) > _int(replay.get('base_safe')):
            reasons.append(f'shadow replay chal_safe={replay.get("chal_safe")} > base_safe={replay.get("base_safe")}')
        lat = replay.get('chal_latency_ms') if isinstance(replay.get('chal_latency_ms'), dict) else {}
        chal_p99 = _float(lat.get('p99'))
        if chal_p99 > max_p99_ms:
            reasons.append(f'shadow replay chal_p99_ms={chal_p99:.1f} > budget {max_p99_ms:.1f}ms')

    verdict = 'pass' if not reasons else ('pending' if elapsed_h < min_hours and len(reasons) == 1 and reasons[0].startswith('elapsed_hours=') else 'fail')
    exp_id = baseline.get('experiment') or 'EXPERIMENT_ID'
    trouble_n = sum(1 for x in per_bot if x['trouble'])
    summary = (f'48h shadow ({elapsed_h:.1f}h, ver={current.get("version_sha")}, '
               f'bots={len(per_bot)}, min_dhands={min((x["hands_delta"] for x in per_bot), default=0)}, '
               f'trouble={trouble_n})')
    return {
        'kind': 'shadow_evaluation',
        'experiment': exp_id,
        'verdict': verdict,
        'elapsed_hours': round(elapsed_h, 3),
        'min_hours': min_hours,
        'baseline_utc': baseline.get('captured_at_utc'),
        'current_utc': current.get('captured_at_utc'),
        'baseline_sha': baseline.get('version_sha'),
        'current_sha': current.get('version_sha'),
        'per_bot': per_bot,
        'recommended_canary_bot': current.get('recommended_canary_bot'),
        'reasons': reasons,
        'warnings': warnings,
        'record_command': (
            f'python3 -I tools/experiment.py record {exp_id} --stage shadow '
            f'--verdict {verdict if verdict in ("pass", "fail") else "not-proven"} '
            f'--result "{summary}" --evidence <REPORT.json>'
        ),
    }


def main(argv=None):
    ap = argparse.ArgumentParser(description='Read-only 48h shadow baseline and evaluation checker')
    sub = ap.add_subparsers(dest='cmd', required=True)

    s_snap = sub.add_parser('snapshot')
    s_snap.add_argument('--experiment', required=True)
    s_snap.add_argument('--url', default=DEFAULT_URL)
    s_snap.add_argument('--out', required=True)

    s_eval = sub.add_parser('evaluate')
    s_eval.add_argument('--baseline', required=True)
    s_eval.add_argument('--current', default='')
    s_eval.add_argument('--url', default=DEFAULT_URL)
    s_eval.add_argument('--shadow-replay', default='')
    s_eval.add_argument('--min-hours', type=float, default=48.0)
    s_eval.add_argument('--min-hands-per-bot', type=int, default=100)
    s_eval.add_argument('--max-p99-ms', type=float, default=2500.0)
    s_eval.add_argument('--out', default='')

    args = ap.parse_args(argv)
    if args.cmd == 'snapshot':
        snap = normalize_snapshot(fetch_state(args.url), args.experiment)
        with open(args.out, 'w', encoding='utf-8') as f:
            json.dump(snap, f, indent=2, sort_keys=True)
            f.write('\n')
        print(f'snapshot {snap["experiment"]}: ver={snap["version_sha"]} bots={len(snap["bots"])} '
              f'end={snap["shadow_end_utc"]} canary={snap["recommended_canary_bot"]}')
        print(f'  saved: {args.out}')
        return 0

    with open(args.baseline, encoding='utf-8') as f:
        baseline = json.load(f)
    if args.current:
        with open(args.current, encoding='utf-8') as f:
            current = json.load(f)
    else:
        current = normalize_snapshot(fetch_state(args.url), baseline.get('experiment', ''))
    replay = None
    if args.shadow_replay:
        with open(args.shadow_replay, encoding='utf-8') as f:
            replay = json.load(f)
    rep = evaluate_shadow(
        baseline, current, replay=replay,
        min_hours=args.min_hours,
        min_hands_per_bot=args.min_hands_per_bot,
        max_p99_ms=args.max_p99_ms,
    )
    if args.out:
        with open(args.out, 'w', encoding='utf-8') as f:
            json.dump(rep, f, indent=2, sort_keys=True)
            f.write('\n')
    print(f'shadow {rep["experiment"]}: verdict={rep["verdict"]} elapsed={rep["elapsed_hours"]:.2f}h '
          f'canary={rep["recommended_canary_bot"]}')
    for r in rep['reasons']:
        print(f'  reason: {r}')
    print(f'  record: {rep["record_command"]}')
    return 0 if rep['verdict'] == 'pass' else (2 if rep['verdict'] == 'pending' else 1)


if __name__ == '__main__':
    sys.exit(main())
