#!/usr/bin/env -S python3 -I
"""Unit tests for tools/impact.py (TKT-0334)."""
import json
import os
import subprocess
import sys
import tempfile
import unittest

TOOLS = os.path.dirname(os.path.abspath(__file__))
TOOL = os.path.join(TOOLS, 'impact.py')


class ImpactTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = self.tmp.name
        for area, content in (
            ('poker', 'namespace svan.poker\npub fn eval() {}\n'),
            ('engine', 'namespace svan.engine\n// svan.web ignored in comment\npub fn go() { svan.poker.eval() }\n'),
            ('sim', 'namespace svan.sim\npub fn run() { svan.engine.go() }\n'),
            ('web', 'namespace svan.web\npub fn serve() {}\n'),
        ):
            d = os.path.join(self.root, 'src', area)
            os.makedirs(d, exist_ok=True)
            with open(os.path.join(d, f'{area}.blood'), 'w', encoding='utf-8') as f:
                f.write(content)
        # Test file imports should not create production dependencies.
        with open(os.path.join(self.root, 'src', 'web', 'web_tests.blood'), 'w', encoding='utf-8') as f:
            f.write('fn t() { svan.poker.eval() }\n')

    def tearDown(self):
        self.tmp.cleanup()

    def run_tool(self, *args):
        return subprocess.run([sys.executable, '-I', TOOL, '--root', self.root, *args],
                              capture_output=True, text=True)

    def test_transitive_reverse_dependencies(self):
        p = self.run_tool('src/poker/cards.blood', '--json')
        self.assertEqual(p.returncode, 0, p.stderr)
        data = json.loads(p.stdout)
        self.assertEqual(data['direct'], ['poker'])
        self.assertEqual(data['transitive'], ['engine', 'sim'])
        self.assertEqual(data['panel'], ['engine', 'poker', 'sim'])
        self.assertEqual(data['test_filters'], ['svan.engine', 'svan.poker', 'svan.sim'])

    def test_comments_and_tests_ignored_in_graph(self):
        p = self.run_tool('--graph', '--json')
        self.assertEqual(p.returncode, 0, p.stderr)
        data = json.loads(p.stdout)
        self.assertEqual(data['deps']['engine'], ['poker'])
        self.assertEqual(data['deps']['web'], [])
        self.assertEqual(data['reverse_deps']['poker'], ['engine'])

    def test_real_repo_graph_links_engine_to_sim_and_client(self):
        real_root = os.path.dirname(TOOLS)
        p = subprocess.run([sys.executable, '-I', TOOL, '--root', real_root, 'src/engine/lean.blood', '--json'],
                           capture_output=True, text=True)
        self.assertEqual(p.returncode, 0, p.stderr)
        data = json.loads(p.stdout)
        self.assertEqual(data['direct'], ['engine'])
        self.assertIn('sim', data['panel'])
        self.assertIn('client', data['panel'])


if __name__ == '__main__':
    unittest.main()
