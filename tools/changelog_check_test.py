#!/usr/bin/env -S python3 -I
"""Unit tests for tools/changelog_check.py."""
import os
import subprocess
import sys
import tempfile
import unittest

TOOLS = os.path.dirname(os.path.abspath(__file__))
TOOL = os.path.join(TOOLS, 'changelog_check.py')


class ChangelogCheckTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = self.tmp.name
        self._git('init', '-b', 'main')
        self._git('config', 'user.email', 'test@example.invalid')
        self._git('config', 'user.name', 'Test')
        os.makedirs(os.path.join(self.root, 'src'))
        with open(os.path.join(self.root, 'CHANGELOG.md'), 'w', encoding='utf-8') as f:
            f.write('# Changelog\n\n## [Unreleased]\n')
        with open(os.path.join(self.root, 'src', 'a.blood'), 'w', encoding='utf-8') as f:
            f.write('pub fn a() {}\n')
        self._git('add', '.')
        self._git('commit', '-m', 'base')

    def tearDown(self):
        self.tmp.cleanup()

    def _git(self, *args):
        p = subprocess.run(['git', '-C', self.root, *args], capture_output=True, text=True)
        self.assertEqual(p.returncode, 0, p.stderr)

    def _run(self):
        return subprocess.run([sys.executable, '-I', TOOL, '--root', self.root, '--diff', 'main...HEAD'],
                              capture_output=True, text=True)

    def test_fails_without_changelog_entry(self):
        self._git('checkout', '-b', 'no-log')
        with open(os.path.join(self.root, 'src', 'a.blood'), 'a', encoding='utf-8') as f:
            f.write('// change\n')
        self._git('add', '.')
        self._git('commit', '-m', 'code only')
        p = self._run()
        self.assertNotEqual(p.returncode, 0)
        self.assertIn('CHANGELOG.md', p.stderr)

    def test_passes_with_detailed_bullet(self):
        self._git('checkout', '-b', 'with-log')
        with open(os.path.join(self.root, 'src', 'a.blood'), 'a', encoding='utf-8') as f:
            f.write('// change\n')
        with open(os.path.join(self.root, 'CHANGELOG.md'), 'a', encoding='utf-8') as f:
            f.write('- Added a clear bullet entry describing the update.\n')
        self._git('add', '.')
        self._git('commit', '-m', 'code and changelog')
        p = self._run()
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertIn('1 new bullet', p.stdout)

    def test_docs_only_passes_without_changelog(self):
        self._git('checkout', '-b', 'docs-only')
        with open(os.path.join(self.root, 'README.md'), 'w', encoding='utf-8') as f:
            f.write('docs\n')
        self._git('add', '.')
        self._git('commit', '-m', 'docs')
        p = self._run()
        self.assertEqual(p.returncode, 0, p.stderr)


if __name__ == '__main__':
    unittest.main()
