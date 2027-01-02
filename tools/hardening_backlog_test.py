#!/usr/bin/env python3
"""Regression tests for TKT-0348 hardening backlog (B8, B9, B10, B12)."""

import csv
import http.server
import io
import os
import pathlib
import shutil
import stat
import subprocess
import tarfile
import tempfile
import threading
import unittest

REPO = pathlib.Path(__file__).resolve().parent.parent
EXPORT_HANDS = REPO / "tools" / "export_hands.sh"
BACKUP_SH = REPO / "deploy" / "backup.sh"
INSTALL_SH = REPO / "deploy" / "install.sh"
DAILY_SERVICE = REPO / "deploy" / "svan-daily.service"
FEED_SERVICE = REPO / "deploy" / "svan-feed.service"
OFFER_SERVICE = REPO / "deploy" / "svan-offer.service"

USER_UNIT_HEADER = (
    "# USER UNIT ONLY: install under ~/.config/systemd/user/ "
    "and enable with systemctl --user (never /etc/systemd/system/)."
)


def _encrypt_tar_bytes(tar_bytes: bytes, key_file: pathlib.Path, out_path: pathlib.Path) -> None:
    proc = subprocess.run(
        [
            "openssl", "enc", "-aes-256-cbc", "-pbkdf2", "-iter", "200000",
            "-salt", "-pass", f"file:{key_file}", "-out", str(out_path),
        ],
        input=tar_bytes,
        capture_output=True,
        check=True,
    )
    assert proc.returncode == 0


def _make_tar_gz(members) -> bytes:
    """Build a tar.gz in memory from a list of (TarInfo, bytes_or_None) tuples."""
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:gz") as tf:
        for info, data in members:
            if data is not None:
                info.size = len(data)
                tf.addfile(info, io.BytesIO(data))
            else:
                tf.addfile(info)
    return buf.getvalue()


class TestB8ExportHands(unittest.TestCase):
    """B8: CSV formula neutralization, curl -K escaping, URL encoding, syntax."""

    @unittest.skipUnless(EXPORT_HANDS.exists(), "tools/export_hands.sh not in public export")
    def test_bash_syntax(self) -> None:
        res = subprocess.run(["bash", "-n", str(EXPORT_HANDS)], capture_output=True, text=True)
        self.assertEqual(res.returncode, 0, res.stderr)

    @unittest.skipUnless(EXPORT_HANDS.exists(), "tools/export_hands.sh not in public export")
    def test_csv_formula_neutralization(self) -> None:
        with tempfile.TemporaryDirectory(prefix="b8-csv-") as td:
            src = pathlib.Path(td) / "raw.csv"
            dst = pathlib.Path(td) / "safe.csv"
            with open(src, "w", encoding="utf-8", newline="") as f:
                w = csv.writer(f)
                w.writerow(["hand_id", "player", "delta", "note"])
                w.writerow(["h1", "=1+1", "+cmd|' /C calc'!A0", "-1"])
                w.writerow(["h2", "@SUM(1+1)", "%20formula", "\t=1"])
                w.writerow(["h3", "\r+2", "Alice", "1234"])
                w.writerow(["h4", "", "normal_name", "0"])

            res = subprocess.run(
                ["bash", "-euo", "pipefail", "-c", 'source "$1"; sanitize_csv "$2" "$3"',
                 "_", str(EXPORT_HANDS), str(src), str(dst)],
                capture_output=True,
                text=True,
            )
            self.assertEqual(res.returncode, 0, res.stderr)

            with open(dst, "r", encoding="utf-8", newline="") as f:
                rows = list(csv.reader(f))

            self.assertEqual(rows[0], ["hand_id", "player", "delta", "note"])
            self.assertEqual(rows[1], ["h1", "'=1+1", "'+cmd|' /C calc'!A0", "'-1"])
            self.assertEqual(rows[2], ["h2", "'@SUM(1+1)", "'%20formula", "'\t=1"])
            self.assertEqual(rows[3], ["h3", "'\r+2", "Alice", "1234"])
            self.assertEqual(rows[4], ["h4", "", "normal_name", "0"])

    @unittest.skipUnless(EXPORT_HANDS.exists(), "tools/export_hands.sh not in public export")
    def test_curl_key_escaping_and_roundtrip(self) -> None:
        raw_key = 'tok\\en"with\\quotes"and\\n'
        res = subprocess.run(
            ["bash", "-euo", "pipefail", "-c", 'source "$1"; escape_curl_value "$2"',
             "_", str(EXPORT_HANDS), raw_key],
            capture_output=True,
            text=True,
        )
        self.assertEqual(res.returncode, 0, res.stderr)
        escaped = res.stdout
        self.assertEqual(escaped, 'tok\\\\en\\"with\\\\quotes\\"and\\\\n')

        # Control characters (LF/CR) must be rejected.
        bad = subprocess.run(
            ["bash", "-euo", "pipefail", "-c", 'source "$1"; escape_curl_value "$2"',
             "_", str(EXPORT_HANDS), "bad\nheader = evil"],
            capture_output=True,
            text=True,
        )
        self.assertNotEqual(bad.returncode, 0)

        # Verify curl -K - parses the escaped header back into the exact raw key.
        seen_auth = []

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_GET(self) -> None:
                seen_auth.append(self.headers.get("Authorization"))
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b"ok")

            def log_message(self, fmt: str, *args: object) -> None:
                return

        srv = http.server.HTTPServer(("127.0.0.1", 0), Handler)
        port = srv.server_address[1]
        t = threading.Thread(target=srv.handle_request, daemon=True)
        t.start()
        try:
            cfg = f'header = "Authorization: Bearer {escaped}"\n'
            c = subprocess.run(
                ["curl", "-sS", "-m", "5", "-K", "-", f"http://127.0.0.1:{port}/test"],
                input=cfg,
                capture_output=True,
                text=True,
            )
            self.assertEqual(c.returncode, 0, c.stderr)
        finally:
            t.join(timeout=5)
            srv.server_close()

        self.assertEqual(seen_auth, [f"Bearer {raw_key}"])

    @unittest.skipUnless(EXPORT_HANDS.exists(), "tools/export_hands.sh not in public export")
    def test_param_validation_and_urlencode(self) -> None:
        enc = subprocess.run(
            ["bash", "-euo", "pipefail", "-c", 'source "$1"; urlencode_segment "$2"',
             "_", str(EXPORT_HANDS), "agent 1&x=2?y#z"],
            capture_output=True,
            text=True,
        )
        self.assertEqual(enc.returncode, 0, enc.stderr)
        self.assertEqual(enc.stdout, "agent%201%26x%3D2%3Fy%23z")

        for bad_name in ["../escape", "a/b", "..", "."]:
            r = subprocess.run(
                ["bash", "-euo", "pipefail", "-c", 'source "$1"; validate_name bot "$2"',
                 "_", str(EXPORT_HANDS), bad_name],
                capture_output=True,
                text=True,
            )
            self.assertNotEqual(r.returncode, 0, f"expected failure for {bad_name!r}")

        bad_day = subprocess.run(
            ["bash", "-euo", "pipefail", "-c", 'source "$1"; validate_day "$2"',
             "_", str(EXPORT_HANDS), "2027-01-01&evil=1"],
            capture_output=True,
            text=True,
        )
        self.assertNotEqual(bad_day.returncode, 0)


class TestB9BackupHardening(unittest.TestCase):
    """B9: deploy/backup.sh roundtrip and refusal of traversal/abs/symlink/hardlink members."""

    def test_bash_syntax(self) -> None:
        res = subprocess.run(["bash", "-n", str(BACKUP_SH)], capture_output=True, text=True)
        self.assertEqual(res.returncode, 0, res.stderr)

    def test_clean_roundtrip(self) -> None:
        with tempfile.TemporaryDirectory(prefix="b9-ok-") as td:
            root = pathlib.Path(td)
            data = root / "data"
            data.mkdir()
            (data / "hands-alpha.jsonl").write_text('{"id":"h1"}\n', encoding="utf-8")
            (data / "players-alpha.book").write_bytes(b"\x00\x01bookdata")
            key_file = root / "key"
            key_file.write_text("test-passphrase-for-b9\n", encoding="utf-8")
            os.chmod(key_file, 0o600)
            enc = root / "out.enc"
            restored = root / "restored"

            for args in [
                ["backup", "--data", str(data), "--out", str(enc), "--key-file", str(key_file)],
                ["verify", "--in", str(enc), "--key-file", str(key_file)],
                ["restore", "--in", str(enc), "--to", str(restored), "--key-file", str(key_file)],
            ]:
                r = subprocess.run([str(BACKUP_SH), *args], capture_output=True, text=True)
                self.assertEqual(r.returncode, 0, f"{args}: {r.stderr}")

            self.assertEqual((restored / "hands-alpha.jsonl").read_text(encoding="utf-8"), '{"id":"h1"}\n')
            self.assertEqual((restored / "players-alpha.book").read_bytes(), b"\x00\x01bookdata")

    def _assert_rejected(self, label: str, members) -> None:
        with tempfile.TemporaryDirectory(prefix=f"b9-{label}-") as td:
            root = pathlib.Path(td)
            key_file = root / "key"
            key_file.write_text("test-passphrase-for-b9\n", encoding="utf-8")
            os.chmod(key_file, 0o600)
            enc = root / "evil.enc"
            _encrypt_tar_bytes(_make_tar_gz(members), key_file, enc)

            target = root / "sub" / "to"
            for cmd in (
                ["verify", "--in", str(enc), "--key-file", str(key_file)],
                ["restore", "--in", str(enc), "--to", str(target), "--key-file", str(key_file)],
            ):
                r = subprocess.run([str(BACKUP_SH), *cmd], capture_output=True, text=True)
                self.assertNotEqual(r.returncode, 0, f"{label} {cmd[0]} unexpectedly succeeded: {r.stdout}")

            # Nothing should have been written to target or escaped into root/sub.
            self.assertFalse(target.exists(), f"{label}: target dir should not be populated")
            self.assertFalse((root / "sub" / "escape.txt").exists(), f"{label}: file escaped!")
            self.assertFalse((root / "escape.txt").exists(), f"{label}: file escaped to root!")

    def test_rejects_parent_traversal(self) -> None:
        ti = tarfile.TarInfo("../escape.txt")
        self._assert_rejected("dotdot", [(ti, b"pwned\n")])

    def test_rejects_nested_parent_traversal(self) -> None:
        ti = tarfile.TarInfo("dir/../../escape.txt")
        self._assert_rejected("nested-dotdot", [(ti, b"pwned\n")])

    def test_rejects_absolute_path(self) -> None:
        ti = tarfile.TarInfo("/tmp/svan-b9-abs-should-not-exist.txt")
        self._assert_rejected("abs", [(ti, b"pwned\n")])

    def test_rejects_symlink_member(self) -> None:
        ti = tarfile.TarInfo("hands-link.jsonl")
        ti.type = tarfile.SYMTYPE
        ti.linkname = "/etc/passwd"
        self._assert_rejected("symlink", [(ti, None)])

    def test_rejects_hardlink_member(self) -> None:
        good = tarfile.TarInfo("hands-a.jsonl")
        hl = tarfile.TarInfo("hands-b.jsonl")
        hl.type = tarfile.LNKTYPE
        hl.linkname = "hands-a.jsonl"
        self._assert_rejected("hardlink", [(good, b"{}\n"), (hl, None)])


class TestB10InstallSignerWarning(unittest.TestCase):
    """B10: deploy/install.sh syntax and missing /etc/svan/signer warning."""

    def test_shell_syntax_and_warning(self) -> None:
        for shell in ("sh", "bash"):
            r = subprocess.run([shell, "-n", str(INSTALL_SH)], capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, f"{shell} -n failed: {r.stderr}")

        text = INSTALL_SH.read_text(encoding="utf-8")
        self.assertIn("/etc/svan/signer", text)
        self.assertIn("WARNING:", text)
        self.assertIn("tools/make_signer.sh trust", text)


class TestB12UserUnits(unittest.TestCase):
    """B12: user units declare USER UNIT ONLY header and svan-daily fails loudly on missing dirs."""

    def test_user_unit_headers(self) -> None:
        for unit in (DAILY_SERVICE, FEED_SERVICE, OFFER_SERVICE):
            lines = unit.read_text(encoding="utf-8").splitlines()
            self.assertTrue(lines, f"{unit.name} is empty")
            self.assertEqual(lines[0], USER_UNIT_HEADER, f"{unit.name} missing top USER UNIT ONLY header")
            self.assertNotIn("User=", unit.read_text(encoding="utf-8"))

    def _run_daily_execstart(self, home: pathlib.Path) -> subprocess.CompletedProcess:
        text = DAILY_SERVICE.read_text(encoding="utf-8")
        exec_line = next(l for l in text.splitlines() if l.startswith("ExecStart="))
        prefix = "ExecStart=/bin/sh -c '"
        self.assertTrue(exec_line.startswith(prefix) and exec_line.endswith("'"))
        cmd = exec_line[len(prefix):-1]
        # Mirror systemd specifier expansion: %h -> home, $$ -> $
        cmd = cmd.replace("%h", str(home)).replace("$$", "$")
        return subprocess.run(["/bin/sh", "-c", cmd], capture_output=True, text=True)

    def test_daily_service_fails_when_dirs_missing_and_succeeds_when_empty(self) -> None:
        with tempfile.TemporaryDirectory(prefix="b12-daily-") as td:
            home = pathlib.Path(td)
            # 1. Both svan-offer and svanbot-v15/data missing (e.g. %h=/root): must fail loudly.
            r1 = self._run_daily_execstart(home)
            self.assertNotEqual(r1.returncode, 0)
            self.assertIn("svan-offer", r1.stderr)

            # 2. svan-offer present, svanbot-v15/data missing: must fail loudly.
            (home / "svan-offer").mkdir()
            r2 = self._run_daily_execstart(home)
            self.assertNotEqual(r2.returncode, 0)
            self.assertIn("svanbot-v15/data", r2.stderr)

            # 3. Both directories present, no hands-*.jsonl yet: exits 0 cleanly.
            (home / "svanbot-v15" / "data").mkdir(parents=True)
            r3 = self._run_daily_execstart(home)
            self.assertEqual(r3.returncode, 0, r3.stderr)

    def test_systemd_analyze_verify(self) -> None:
        if shutil.which("systemd-analyze") is None:
            self.skipTest("systemd-analyze not installed")
        units = sorted(str(p) for p in (REPO / "deploy").glob("svan-*.service"))
        units += sorted(str(p) for p in (REPO / "deploy").glob("svan-*.timer"))
        r = subprocess.run(
            ["systemd-analyze", "verify", *units],
            capture_output=True,
            text=True,
            cwd=str(REPO),
        )
        combined = (r.stdout or "") + (r.stderr or "")
        bad = [line for line in combined.splitlines() if "deploy/svan-" in line]
        self.assertEqual(bad, [], f"systemd-analyze reported unit issues: {bad}")


if __name__ == "__main__":
    unittest.main()
