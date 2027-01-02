#!/usr/bin/env -S python3 -I
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import shadow_check  # noqa: E402


def _state(hands_add=0, trouble='', paused=False):
    bots = []
    for name, bank, hands, net in [
        ('SuraGunnar', 1190000, 6100, 1040000),
        ('SvanBotV15', 1130000, 6100, 1050000),
        ('SurSvan', 1105000, 6400, 979000),
        ('Svanar', 1069000, 6200, 924000),
        ('Svanism', 902000, 6150, 600000),
    ]:
        bots.append({
            'bot': name, 'bank': bank, 'hands': hands + hands_add,
            'net': net, 'trouble': trouble if name == 'Svanism' else '',
        })
    return {
        'version': {'live': 'cd37c77630cd test', 'phase': 'idle', 'reached': 5, 'before': 5, 'running_since': 1000},
        'paused': paused,
        'bots': bots,
    }


class ShadowCheckTest(unittest.TestCase):
    def test_snapshot_picks_lowest_healthy_bot_for_canary(self):
        snap = shadow_check.normalize_snapshot(_state(), 'exp-1', now_s=1_700_000_000)
        self.assertEqual(snap['version_sha'], 'cd37c77630cd')
        self.assertEqual(snap['recommended_canary_bot'], 'Svanism')
        self.assertEqual(snap['shadow_end_epoch'], 1_700_000_000 + 48 * 3600)

    def test_evaluate_pending_before_48h_and_pass_at_48h(self):
        t0 = shadow_check.normalize_snapshot(_state(0), 'exp-1', now_s=1_700_000_000)
        t_early = shadow_check.normalize_snapshot(_state(500), 'exp-1', now_s=1_700_000_000 + 12 * 3600)
        r_early = shadow_check.evaluate_shadow(t0, t_early, replay={'chal_illegal': 0, 'chal_safe': 0, 'base_safe': 0, 'chal_latency_ms': {'p99': 180.0}})
        self.assertEqual(r_early['verdict'], 'pending')

        t_48 = shadow_check.normalize_snapshot(_state(500), 'exp-1', now_s=1_700_000_000 + 48 * 3600)
        r_ok = shadow_check.evaluate_shadow(t0, t_48, replay={'chal_illegal': 0, 'chal_safe': 0, 'base_safe': 0, 'chal_latency_ms': {'p99': 180.0}})
        self.assertEqual(r_ok['verdict'], 'pass')

    def test_evaluate_fails_on_trouble_or_illegal_replay(self):
        t0 = shadow_check.normalize_snapshot(_state(0), 'exp-1', now_s=1_700_000_000)
        t_bad = shadow_check.normalize_snapshot(_state(500, trouble='disconnected'), 'exp-1', now_s=1_700_000_000 + 48 * 3600)
        self.assertEqual(shadow_check.evaluate_shadow(t0, t_bad)['verdict'], 'fail')

        t_ok = shadow_check.normalize_snapshot(_state(500), 'exp-1', now_s=1_700_000_000 + 48 * 3600)
        self.assertEqual(shadow_check.evaluate_shadow(t0, t_ok, replay={'chal_illegal': 1})['verdict'], 'fail')
        r_base = shadow_check.evaluate_shadow(t0, t_ok, replay={'base_illegal': 1, 'chal_illegal': 0})
        self.assertEqual(r_base['verdict'], 'fail')
        self.assertTrue(any('base_illegal' in r for r in r_base['reasons']))

    def test_null_and_string_fields_do_not_crash(self):
        raw = {
            'version': {'live': None, 'phase': None, 'reached': 'bad', 'before': None, 'running_since': True},
            'paused': False,
            'bots': [
                {'bot': f'Bot{i}', 'bank': None, 'hands': 'oops', 'net': False, 'trouble': '', 'at': 'nope'}
                for i in range(5)
            ],
        }
        snap = shadow_check.normalize_snapshot(raw, 'exp-null', now_s=1_700_000_000)
        self.assertEqual(len(snap['bots']), 5)
        self.assertEqual(snap['bots'][0]['hands'], 0)
        rep = shadow_check.evaluate_shadow(
            snap, snap,
            replay={'base_illegal': None, 'chal_illegal': 'bad', 'chal_safe': True, 'base_safe': None, 'chal_latency_ms': {'p99': 'bad'}},
            min_hours=0.0, min_hands_per_bot=0,
        )
        self.assertEqual(rep['verdict'], 'pass')


if __name__ == '__main__':
    unittest.main()
