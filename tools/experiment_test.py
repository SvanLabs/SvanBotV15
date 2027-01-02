#!/usr/bin/env -S python3 -I
"""Tests for tools/experiment.py: pre-registration, immutable manifests, ledger and frozen names."""
import json
import os
import subprocess
import sys
import tempfile
import unittest

TOOLS = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, TOOLS)
from experiment import result_metrics
ROOT = os.path.dirname(TOOLS)
TOOL = os.path.join(TOOLS, 'experiment.py')


class ExperimentTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = self.tmp.name
        self.env = dict(os.environ, SVAN_EXPERIMENT_ROOT=self.root, RUN_LOG=os.path.join(self.root, 'runs.tsv'))
        self.manifest = os.path.join(self.root, 'docs/experiments/manifests/exp-1.json')
        self.ledger = os.path.join(self.root, 'docs/experiments/ledger.jsonl')

    def tearDown(self):
        self.tmp.cleanup()

    def run_tool(self, *args):
        return subprocess.run([sys.executable, '-I', TOOL, *args], env=self.env,
                              capture_output=True, text=True)

    def open_exp(self, name='exp-1'):
        return self.run_tool('open', name, '--hypothesis', 'A new idea wins more',
                             '--metric', 'bb/100', '--tables', '6000', '--alpha', '0.05',
                             '--stop', 'After 6000 tables or 30 minutes', '--owner', 'tester')

    def test_open_writes_pre_registered_manifest(self):
        p = self.open_exp()
        self.assertEqual(p.returncode, 0, p.stderr)
        with open(self.manifest, encoding='utf-8') as f:
            m = json.load(f)
        self.assertEqual(m['id'], 'exp-1')
        self.assertEqual(m['hypothesis'], 'A new idea wins more')
        self.assertEqual(m['metric'], 'bb/100')
        self.assertEqual(m['tables'], 6000)
        self.assertEqual(m['alpha'], 0.05)
        self.assertEqual(m['stop'], 'After 6000 tables or 30 minutes')
        self.assertEqual(m['owner'], 'tester')
        self.assertRegex(m['timestamp'], r'^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$')
        self.assertTrue(m['git_commit'])
        self.assertEqual(len(m['hash']), 64)
        self.assertEqual(self.run_tool('verify', 'exp-1').returncode, 0)

    def test_open_refuses_overwrite(self):
        self.assertEqual(self.open_exp().returncode, 0)
        with open(self.manifest, 'rb') as f:
            before = f.read()
        again = self.run_tool('open', 'exp-1', '--hypothesis', 'Changed', '--metric', 'bb/100',
                              '--tables', '10', '--alpha', '0.1', '--stop', 'now', '--owner', 'x')
        self.assertNotEqual(again.returncode, 0)
        self.assertIn('never overwritten', again.stderr)
        with open(self.manifest, 'rb') as f:
            self.assertEqual(f.read(), before)

    def test_verify_refuses_primary_edits_and_hash_tamper(self):
        self.assertEqual(self.open_exp().returncode, 0)
        with open(self.manifest, encoding='utf-8') as f:
            original = json.load(f)
        for field, value in (('metric', 'chips/hour'), ('alpha', 0.2), ('tables', 7000), ('hash', '0' * 64)):
            changed = dict(original)
            changed[field] = value
            with open(self.manifest, 'w', encoding='utf-8') as f:
                json.dump(changed, f)
            p = self.run_tool('verify', 'exp-1')
            self.assertNotEqual(p.returncode, 0, field)
            self.assertIn('hash mismatch', p.stderr)
        # Even after re-sealing, a ledger anchor refuses a changed primary field.
        with open(self.manifest, 'w', encoding='utf-8') as f:
            json.dump(original, f)
        self.assertEqual(self.run_tool('record', 'exp-1', '--result', '+10', '--verdict', 'pass',
                                       '--evidence', 'ev.md').returncode, 0)
        forged = dict(original, alpha=0.5)
        import hashlib
        body = {k: v for k, v in forged.items() if k != 'hash'}
        forged['hash'] = hashlib.sha256(json.dumps(body, sort_keys=True, separators=(',', ':')).encode()).hexdigest()
        with open(self.manifest, 'w', encoding='utf-8') as f:
            json.dump(forged, f)
        self.assertNotEqual(self.run_tool('verify', 'exp-1').returncode, 0)

    def test_record_verdicts_append_summary(self):
        self.assertEqual(self.open_exp().returncode, 0)
        for verdict, result in (('pass', '+12 ± 4'), ('fail', '-3 ± 2'), ('not-proven', '+4 ± 9')):
            p = self.run_tool('record', 'exp-1', '--result', result, '--verdict', verdict,
                              '--evidence', f'docs/evidence/{verdict}.md')
            self.assertEqual(p.returncode, 0, p.stderr)
            self.assertIn(f'recorded exp-1: verdict={verdict}', p.stdout)
            self.assertIn(result, p.stdout)
        with open(self.ledger, encoding='utf-8') as f:
            rows = [json.loads(line) for line in f if line.strip()]
        self.assertEqual([r['verdict'] for r in rows], ['pass', 'fail', 'not-proven'])
        self.assertEqual([r['result'] for r in rows], ['+12 ± 4', '-3 ± 2', '+4 ± 9'])
        self.assertEqual(len({r['manifest_hash'] for r in rows}), 1)
        self.assertTrue(all(r['timestamp'] and r['id'] == 'exp-1' for r in rows))
        with open(self.manifest, encoding='utf-8') as f:
            manifest = json.load(f)
        for r in rows:
            self.assertEqual(r['hypothesis'], manifest['hypothesis'])
            self.assertEqual(r['metric'], manifest['metric'])
            self.assertEqual(r['tables'], manifest['tables'])
            self.assertEqual(r['alpha'], manifest['alpha'])
            self.assertEqual(r['stop'], manifest['stop'])
            self.assertEqual(r['owner'], manifest['owner'])
            self.assertEqual(r['git_commit'], manifest['git_commit'])
            self.assertEqual(r['stage'], 'result')

    def test_record_needs_valid_manifest(self):
        p = self.run_tool('record', 'missing', '--result', '+1', '--verdict', 'pass', '--evidence', 'e')
        self.assertNotEqual(p.returncode, 0)
        self.assertFalse(os.path.exists(self.ledger))
        self.assertEqual(self.open_exp().returncode, 0)
        with open(self.manifest, encoding='utf-8') as f:
            m = json.load(f)
        m['tables'] = 1
        with open(self.manifest, 'w', encoding='utf-8') as f:
            json.dump(m, f)
        p = self.run_tool('record', 'exp-1', '--result', '+1', '--verdict', 'pass', '--evidence', 'e')
        self.assertNotEqual(p.returncode, 0)
        self.assertFalse(os.path.exists(self.ledger))

    def test_check_frozen_refuses_duplicates(self):
        frozen = os.path.join(self.root, 'docs/field/frozen.md')
        os.makedirs(os.path.dirname(frozen), exist_ok=True)
        with open(frozen, 'w', encoding='utf-8') as f:
            f.write('# Frozen\n\n| Name | First card (UTC) | Log |\n|---|---|---|\n'
                    '| frozen-1 | 2026-12-28 12:28 | frozen.log |\n'
                    '| frozen-2 | 2026-12-28 13:21 | frozen.log |\n')
        p = self.run_tool('check-frozen')
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertIn('frozen names: 2, duplicates: none', p.stdout)
        with open(frozen, 'a', encoding='utf-8') as f:
            f.write('| frozen-1 | 2026-12-29 10:00 | other.log |\n')
        p = self.run_tool('check-frozen')
        self.assertNotEqual(p.returncode, 0)
        self.assertIn('frozen-1', p.stderr)

    def test_gate_check_requires_manifest_tables_and_unused_stage(self):
        p = self.run_tool('gate-check', 'exp-1', '--tables', '6000', '--stage', 'challenger')
        self.assertNotEqual(p.returncode, 0)
        self.assertIn('no manifest', p.stderr)
        self.assertEqual(self.open_exp().returncode, 0)
        p = self.run_tool('gate-check', 'exp-1', '--tables', '6000', '--stage', 'challenger')
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertRegex(p.stdout, r'^ok exp-1 tables=6000 hash=[0-9a-f]{64}$')
        p = self.run_tool('gate-check', 'exp-1', '--tables', '5000', '--stage', 'challenger')
        self.assertNotEqual(p.returncode, 0)
        self.assertIn('manifest tables is 6000', p.stderr)
        p = self.run_tool('record', 'exp-1', '--stage', 'challenger', '--verdict', 'fail',
                          '--result', '-1 ± 3', '--evidence', 'target/play/exp-1')
        self.assertEqual(p.returncode, 0, p.stderr)
        p = self.run_tool('gate-check', 'exp-1', '--tables', '6000', '--stage', 'challenger')
        self.assertNotEqual(p.returncode, 0)
        self.assertIn('already has a challenger verdict', p.stderr)
        # Another stage is still allowed on the same manifest.
        p = self.run_tool('gate-check', 'exp-1', '--stage', 'champion')
        self.assertEqual(p.returncode, 0, p.stderr)

    def test_shadow_canary_and_promotion_check(self):
        self.assertEqual(self.open_exp().returncode, 0)
        self.assertEqual(self.run_tool('record', 'exp-1', '--stage', 'challenger', '--verdict', 'pass',
                                       '--result', '+12 ± 4', '--evidence', 'play.log').returncode, 0)
        p = self.run_tool('promote-check', 'exp-1')
        self.assertNotEqual(p.returncode, 0)
        self.assertIn('missing a recorded shadow', p.stderr)
        self.assertEqual(self.run_tool('record', 'exp-1', '--stage', 'shadow', '--verdict', 'pass',
                                       '--result', 'promise matched', '--evidence', 'shadow.log').returncode, 0)
        p = self.run_tool('promote-check', 'exp-1')
        self.assertNotEqual(p.returncode, 0)
        self.assertIn('missing a recorded canary', p.stderr)
        p = self.run_tool('record', 'exp-1', '--stage', 'canary', '--verdict', 'fail',
                          '--result', 'one bot lost', '--evidence', 'canary.log')
        self.assertEqual(p.returncode, 0, p.stderr)
        p = self.run_tool('promote-check', 'exp-1')
        self.assertNotEqual(p.returncode, 0)
        self.assertIn("canary outcome is 'fail'", p.stderr)
        self.assertEqual(self.run_tool('record', 'exp-1', '--stage', 'canary', '--verdict', 'pass',
                                       '--result', 'one bot healthy', '--evidence', 'canary2.log').returncode, 0)
        p = self.run_tool('promote-check', 'exp-1')
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertIn('ready to promote exp-1', p.stdout)

    def test_result_metrics_parse_real_gate_lines(self):
        cases = {
            '+9.45 chips/table (95% CI -17.36..+36.26, error 13.68, 3000 tables); Outcome.Unclear FAIL': (9.45, [-17.36, 36.26]),
            '-0.193 chips/table (95% CI -0.483 to +0.097, SE 0.148)': (-0.193, [-0.483, 0.097]),
            'run 1, all: -7.3 chips a table, -19.7 to 5.2, 12000 tables': (-7.3, [-19.7, 5.2]),
            '+12 ± 4': (12.0, [8.0, 16.0]),
        }
        for line, (delta, ci) in cases.items():
            got = result_metrics(line)
            self.assertEqual(got['delta'], delta, line)
            self.assertEqual(got['ci'], ci, line)
        self.assertEqual(result_metrics('healthy'), {})

    def test_multiplicity_policy_on_synthetic_candidates(self):
        # Holm-Bonferroni step-down: alpha=0.05, m=4 thresholds .0125 .0167 .025 .05;
        # p=.01 passes, p=.02 fails the second threshold so every later test stays rejected=False.
        p = self.run_tool('multiplicity', '--alpha', '0.05', '--p', '0.01', '0.02', '0.03', '0.04', '--json')
        self.assertEqual(p.returncode, 0, p.stderr)
        data = json.loads(p.stdout)
        self.assertEqual(data['method'], 'holm')
        tests = data['tests']
        self.assertEqual([round(t['threshold'], 6) for t in tests], [0.0125, 0.016667, 0.025, 0.05])
        self.assertEqual([t['reject'] for t in tests], [True, False, False, False])
        # BH FDR on known values: q = .04 .04 .04 .04 => all rejected at .05.
        p = self.run_tool('multiplicity', '--alpha', '0.05', '--method', 'bh', '--p', '0.01', '0.02', '0.03', '0.04', '--json')
        self.assertEqual(p.returncode, 0, p.stderr)
        tests = json.loads(p.stdout)['tests']
        self.assertEqual([round(t['q_value'], 6) for t in tests], [0.04, 0.04, 0.04, 0.04])
        self.assertEqual([t['reject'] for t in tests], [True, True, True, True])
        # A synthetic family with no candidate clearing the multiplicity bar.
        p = self.run_tool('multiplicity', '--alpha', '0.05', '--p', '0.2', '0.4', '--json')
        self.assertEqual(json.loads(p.stdout)['tests'][0]['reject'], False)
        p = self.run_tool('multiplicity', '--alpha', '0.05', '--p', '0.2', '1.5', '--json')
        self.assertNotEqual(p.returncode, 0)

    def test_lab_export_uses_ledger_and_manifest_fields(self):
        for name, verdict, result in (('exp-1', 'pass', '+12 ± 4'), ('exp-2', 'fail', '-3 ± 2'),
                                      ('exp-3', 'not-proven', '+4 ± 9')):
            open_p = self.run_tool('open', name, '--hypothesis', f'Idea {name}', '--metric', 'bb/100',
                                   '--tables', '6000', '--alpha', '0.05', '--stop', 'After 6000 tables',
                                   '--owner', 'tester')
            self.assertEqual(open_p.returncode, 0, open_p.stderr)
            rec_p = self.run_tool('record', name, '--result', result, '--verdict', verdict,
                                  '--evidence', f'docs/evidence/{name}.md')
            self.assertEqual(rec_p.returncode, 0, rec_p.stderr)
        # Shadow/canary rows must not hide the primary gate result in Lab.
        self.assertEqual(self.run_tool('record', 'exp-1', '--stage', 'canary', '--verdict', 'pass',
                                       '--result', 'healthy', '--evidence', 'canary.log').returncode, 0)
        out = os.path.join(self.root, 'lab-experiments.json')
        p = self.run_tool('lab', '--out', out)
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertIn('3 experiment row(s)', p.stdout)
        with open(out, encoding='utf-8') as f:
            entries = json.load(f)
        by_name = {e['name']: e for e in entries}
        self.assertEqual(by_name['exp-1']['verdict'], 'kept')
        self.assertEqual(by_name['exp-2']['verdict'], 'dropped')
        self.assertEqual(by_name['exp-3']['verdict'], 'unproven')
        self.assertEqual(by_name['exp-1']['idea'], 'Idea exp-1')
        self.assertIn('bb/100, 6000 tables, alpha 0.05', by_name['exp-1']['test'])
        self.assertEqual(by_name['exp-1']['result'], '+12 ± 4')
        # Dashboard fields: status, delta and 95% interval parsed from the recorded result.
        self.assertEqual(by_name['exp-1']['status'], 'passed')
        self.assertEqual(by_name['exp-2']['status'], 'failed')
        self.assertEqual(by_name['exp-2']['delta'], -3.0)
        self.assertEqual(by_name['exp-2']['ci'], [-5.0, -1.0])
        self.assertEqual(by_name['exp-1']['links']['evidence'], 'docs/evidence/exp-1.md')
        # Guard real ledger formats with leading sample counts or champion paired rows.
        import experiment as exp_mod
        self.assertEqual(exp_mod.result_metrics('A minus B over 12000 tables: -5.933 chips/table, 95% CI -26.935..15.068')['delta'], -5.933)
        self.assertEqual(exp_mod.result_metrics('300x150 persistent gate PASS (+1049.73 chips/session, 95% CI +65.45..+2034.01)')['delta'], 1049.73)
        self.assertEqual(exp_mod.result_metrics('| new | 12 ± 3 | 5 ± 2 |')['delta'], 5.0)
        self.assertEqual(exp_mod.result_metrics('| new | 12 ± 3 | 5 ± 2 |')['ci'], [3.0, 7.0])
        # A pre-registered manifest without a ledger result is visible as queued.
        p = self.run_tool('open', 'exp-q', '--hypothesis', 'Waiting', '--metric', 'bb/100',
                          '--tables', '6000', '--alpha', '0.05', '--stop', 'Later', '--owner', 'tester')
        self.assertEqual(p.returncode, 0, p.stderr)
        out2 = os.path.join(self.root, 'lab-experiments-2.json')
        self.assertEqual(self.run_tool('lab', '--out', out2).returncode, 0)
        with open(out2, encoding='utf-8') as f:
            queued = {e['name']: e for e in json.load(f)}
        self.assertEqual(queued['exp-q']['status'], 'queued')
        self.assertEqual(queued['exp-q']['verdict'], 'unproven')

    def test_play_and_candidate_check_refuse_missing_or_mismatched_manifest(self):
        scripts = ['play_check.sh']
        if os.path.exists(os.path.join(TOOLS, 'candidate_check.sh')):
            scripts.append('candidate_check.sh')
        for script in scripts:
            p = subprocess.run(['bash', os.path.join(TOOLS, script), 'exp-1', 'models', 'models'],
                               cwd=ROOT, env=self.env, capture_output=True, text=True, timeout=30)
            self.assertNotEqual(p.returncode, 0, script)
            self.assertIn('manifest refused', p.stderr + p.stdout, script)
        self.assertEqual(self.open_exp('bad-tables').returncode, 0)
        env = dict(self.env, TABLES='5000')
        for script in scripts:
            p = subprocess.run(['bash', os.path.join(TOOLS, script), 'bad-tables', 'models', 'models'],
                               cwd=ROOT, env=env, capture_output=True, text=True, timeout=30)
            self.assertNotEqual(p.returncode, 0, script)
            self.assertIn('manifest tables is 6000', p.stderr + p.stdout, script)

    def test_contract_predictions_and_precision_recall(self):
        p = self.run_tool('open', 'exp-contract', '--hypothesis', 'Tighter raises help',
                          '--metric', 'bb/100', '--tables', '3000', '--alpha', '0.05',
                          '--stop', 'After 3000 tables', '--owner', 'tester',
                          '--predicted-fixes', 'flop_raise_ev,turn_raise_ev',
                          '--predicted-regressions', 'river_call_ev,latency_p95')
        self.assertEqual(p.returncode, 0, p.stderr)
        rec = self.run_tool('record', 'exp-contract', '--stage', 'challenger', '--verdict', 'pass',
                            '--result', '+8 ± 3', '--evidence', 'ev.md',
                            '--observed-regressions', 'latency_p95,preflop_fold')
        self.assertEqual(rec.returncode, 0, rec.stderr)
        cc = self.run_tool('contract-check', 'exp-contract',
                           '--observed-fixes', 'flop_raise_ev', '--json')
        self.assertEqual(cc.returncode, 0, cc.stderr)
        rep = json.loads(cc.stdout)
        self.assertEqual(rep['fix_hits'], ['flop_raise_ev'])
        self.assertEqual(rep['fix_misses'], ['turn_raise_ev'])
        self.assertEqual(rep['regression_hits'], ['latency_p95'])
        self.assertEqual(rep['regression_false_alarms'], ['river_call_ev'])
        self.assertEqual(rep['regression_missed'], ['preflop_fold'])
        self.assertAlmostEqual(rep['regression_precision'], 0.5)
        self.assertAlmostEqual(rep['regression_recall'], 0.5)

    def test_promote_check_require_panel(self):
        self.assertEqual(self.open_exp('exp-panel').returncode, 0)
        for stage in ('challenger', 'shadow', 'canary'):
            r = self.run_tool('record', 'exp-panel', '--stage', stage, '--verdict', 'pass',
                              '--result', 'ok', '--evidence', f'{stage}.log')
            self.assertEqual(r.returncode, 0, r.stderr)
        # Backward compatible without --require-panel.
        self.assertEqual(self.run_tool('promote-check', 'exp-panel').returncode, 0)
        # Blocks when panel record is missing.
        bad = self.run_tool('promote-check', 'exp-panel', '--require-panel')
        self.assertNotEqual(bad.returncode, 0)
        self.assertIn('panel', bad.stderr)
        # Passes once panel verdict is pass.
        self.assertEqual(self.run_tool('record', 'exp-panel', '--stage', 'panel', '--verdict', 'pass',
                                       '--result', 'engine,sim,client green', '--evidence', 'panel.log').returncode, 0)
        ok = self.run_tool('promote-check', 'exp-panel', '--require-panel')
        self.assertEqual(ok.returncode, 0, ok.stderr)
        self.assertIn('panel=pass', ok.stdout)


if __name__ == '__main__':
    unittest.main()
