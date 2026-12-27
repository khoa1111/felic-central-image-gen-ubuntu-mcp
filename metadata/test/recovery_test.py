#!/usr/bin/env python3
"""Synthetic recovery evidence tests; no Docker, provider or host production access."""
import importlib.util
import os
from pathlib import Path
import tempfile
import subprocess
import stat
import unittest

spec=importlib.util.spec_from_file_location("validate_recovery",Path(__file__).resolve().parents[1]/"scripts"/"validate_recovery.py")
v=importlib.util.module_from_spec(spec)
spec.loader.exec_module(v)
RUN="run.Ef90mAeg"

def private(p):
    p.mkdir(mode=0o700)
    os.chmod(p,0o700)
    return p

def safe(p,data):
    p.write_bytes(data)
    os.chmod(p,0o600)
    return p

class Recovery(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.app=private(Path(self.temp.name).resolve()/"phase5b2b-metadata")
        reports=private(self.app/"reports")
        secrets=private(self.app/"provider-secrets")
        for p in ("openai","gemini"):private(secrets/p)
        self.report=private(reports/RUN)
        for stem,data in (("containers",b"old-id Up\n"),("listeners",b"127.0.0.1:18781\n")):
            for suffix in ("before","after"):safe(self.report/f"{stem}.{suffix}.txt",data)
        safe(self.report/"guard-openai.json",b"")
        private(self.report/"pin.openai.k97IgSBv")
        safe(self.app/"image-id.txt",b"sha256:"+b"a"*64+b"\n")
    def tearDown(self):self.temp.cleanup()
    def test_exact_report_allowed(self):
        self.assertEqual(v.validate(self.app,RUN),self.report)
    def test_nonempty_report_refused(self):
        safe(self.report/"guard-openai.json",b"{}")
        with self.assertRaises(ValueError):v.validate(self.app,RUN)
    def test_changed_baseline_refused(self):
        safe(self.report/"containers.after.txt",b"changed\n")
        with self.assertRaises(ValueError):v.validate(self.app,RUN)
    def test_attempt_marker_refused(self):
        private(self.app/"attempt-openai")
        with self.assertRaises(ValueError):v.validate(self.app,RUN)
    def test_existing_recovery_refused(self):
        private(self.app/"recovery-r1")
        with self.assertRaises(ValueError):v.validate(self.app,RUN)
    def test_unexpected_provider_entry_refused_without_read(self):
        key=self.app/"provider-secrets"/"openai"/"fixture-only.key"
        safe(key,b"dummy not a real key")
        os.chmod(key,0)
        with self.assertRaisesRegex(ValueError,"credentials or unexpected files present"):v.validate(self.app,RUN)
    def test_marker_or_gemini_report_refused(self):
        safe(self.report/"guard-gemini.json",b"")
        with self.assertRaises(ValueError):v.validate(self.app,RUN)
    def test_report_symlink_refused(self):
        p=self.app/"reports"/"run.abcdefgh"
        p.symlink_to(self.report,target_is_directory=True)
        with self.assertRaises(ValueError):v.validate(self.app,p.name)
    def test_private_context_copy_permission_regression(self):
        src=self.app/"fixture.mjs"
        safe(src,b"export const example=1;\n")
        os.chmod(src,0o644)
        target=self.app/"copied.mjs"
        subprocess.run(["cp",str(src),str(target)],umask=0o077,check=True)
        self.assertEqual(stat.S_IMODE(target.stat().st_mode),0o600)
        dockerfile=(Path(__file__).resolve().parents[2]/"Dockerfile.phase5b2b").read_text()
        self.assertIn("COPY --chmod=644 metadata/*.mjs",dockerfile)
        self.assertIn("COPY --chmod=644 connectivity/*.mjs",dockerfile)
        self.assertIn("chmod 755 /app /app/connectivity /app/metadata",dockerfile)
        self.assertIn("Nonroot source permission/import gate PASS",dockerfile)
    def test_wrong_report_basename_refused(self):
        with self.assertRaises(ValueError):v.validate(self.app,"../run.Ef90mAeg")

if __name__=="__main__":unittest.main()
