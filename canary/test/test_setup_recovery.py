"""Synthetic fixtures only; no Docker, keys or provider requests."""
import importlib.util
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
spec = importlib.util.spec_from_file_location(
    "verify_setup_recovery", Path(__file__).resolve().parents[1] / "scripts/verify_setup_recovery.py")
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

class Recovery(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name).resolve()
        self.app = self.root / "app"
        self.reports = self.app / "reports"
        self.run = self.reports / m.RUN
        self.out = self.root / "out"
        for p in (self.app, self.reports, self.run, self.out):
            p.mkdir(mode=0o700)
        for n in m.FILES:
            self.write(self.run / n, n.split(".")[0].encode())
    def tearDown(self):
        self.temp.cleanup()
    def write(self, p, data):
        p.write_bytes(data)
        p.chmod(0o600)
    def verify(self):
        return m.verify(self.app, self.out, os.getuid())
    def refused(self):
        with self.assertRaises((ValueError, OSError)):
            self.verify()
    def test_exact_setup_and_sgid(self):
        self.assertEqual(self.verify(), 0o700)
        self.out.chmod(0o2700)
        self.assertEqual(self.verify(), 0o2700)
    def test_real_inherited_sgid_and_exact_chmod(self):
        parent = self.root / "shared"
        parent.mkdir()
        parent.chmod(0o2770)
        child = parent / "child"
        subprocess.run(["mkdir", "-m", "0700", str(child)], check=True)
        self.assertEqual(child.stat().st_mode & 0o7777, 0o2700)
        subprocess.run(["chmod", "00700", str(child)], check=True)
        self.assertEqual(child.stat().st_mode & 0o7777, 0o700)
        self.assertEqual(parent.stat().st_mode & 0o7777, 0o2770)
    def test_attempt_marker(self):
        (self.app / "attempt-gemini").mkdir()
        self.refused()
    def test_second_recovery(self):
        (self.app / "recovery-r1").mkdir()
        self.refused()
    def test_build_names(self):
        (self.app / "build.fixture").mkdir()
        self.refused()
    def test_extra_report(self):
        (self.reports / "run.other").mkdir()
        self.refused()
    def test_mismatch(self):
        self.write(self.run / "containers.after.txt", b"changed")
        self.refused()
    def test_missing_file(self):
        (self.run / "listeners.after.txt").unlink()
        self.refused()
    def test_extra_file(self):
        self.write(self.run / "guard-gemini.json", b"x")
        self.refused()
    def test_output_file_or_subdirectory(self):
        (self.out / "gemini").mkdir()
        self.refused()
    def test_out_mode(self):
        self.out.chmod(0o770)
        self.refused()
    def test_out_symlink(self):
        self.out.rmdir()
        self.out.symlink_to(self.app)
        self.refused()
    def test_report_hardlink(self):
        os.link(self.run / "containers.after.txt", self.root / "elsewhere")
        self.refused()
    def test_report_symlink(self):
        p = self.run / "containers.after.txt"
        p.unlink()
        p.symlink_to("containers.before.txt")
        self.refused()
    def test_report_nonprivate(self):
        (self.run / "containers.after.txt").chmod(0o644)
        self.refused()
    def test_wrong_owner(self):
        with self.assertRaises(ValueError):
            m.verify(self.app, self.out, os.getuid() + 1)

if __name__ == "__main__":
    unittest.main()
