import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest
import contextlib
import io

spec = importlib.util.spec_from_file_location('local_credentials', Path(__file__).resolve().parents[1]/'scripts/local_credentials.py')
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

class LocalCredentialsTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)/'isolated'
        for d in ('', 'reports', 'reports/run.test', 'provider-secrets', 'provider-secrets/openai', 'provider-secrets/gemini'):
            (self.root/d).mkdir(mode=0o700)
        self.report = self.root/'reports/run.test'
        image = 'sha256:' + 'a'*64
        self.file(self.root/'guard-image-id.txt',image)
        self.file(self.root/'guard-report-path.txt',str(self.report))
        self.file(self.report/'tested-image-id.txt',image)
        for p in m.PROVIDERS:
            self.file(self.report/f'guard-{p}.json',json.dumps(dict(provider=p,result='egress_guard_ok',simulated=True,credential_configured=False,metadata_attempts=0,generation_calls=0,upload_calls=0,paid_enabled=False,network_namespace_distinct=True,capabilities_dropped=True,ipv6_disabled=True,filter_rules_verified=True)))
        self.fake = 'synthetic-test-only-credential'
    def tearDown(self):
        self.temp.cleanup()
    def file(self,p,s):
        p.write_text(s);p.chmod(0o600)
    def key(self,p):
        return self.root/'provider-secrets'/p/f'{p}.key'
    def test_provision_and_resume_without_overwrite_or_echo(self):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            m.provision(self.root, lambda _:self.fake)
            m.provision(self.root, lambda _:self.fail('Existing key must not prompt'))
        self.assertNotIn(self.fake,out.getvalue())
        for p in m.PROVIDERS:
            self.assertEqual(self.key(p).read_text(),self.fake)
            self.assertEqual(self.key(p).stat().st_mode & 0o777,0o600)
            self.assertEqual(self.key(p).stat().st_nlink,1)
    def test_markers_invalid_permissions_and_links_block_before_prompt(self):
        d=self.root/'attempt-openai';d.mkdir()
        with self.assertRaises(m.Blocked):m.provision(self.root,lambda _:self.fail('Unexpected prompt'))
        d.rmdir()
        target=self.root/'elsewhere';self.file(target,'synthetic unrelated file')
        self.key('gemini').symlink_to(target)
        with self.assertRaises(m.Blocked):m.provision(self.root,lambda _:self.fail('Unexpected prompt'))
        self.key('gemini').unlink()
        self.file(self.key('gemini'),self.fake);self.key('gemini').chmod(0o644)
        with self.assertRaises(m.Blocked):m.provision(self.root,lambda _:self.fail('Unexpected prompt'))
        self.assertFalse(self.key('openai').exists())
    def test_reject_malformed_and_fail_closed_no_overwrite(self):
        directory=self.key('openai').parent
        with self.assertRaises(m.Blocked):m.write_new(directory,'openai','bad\nvalue')
        self.assertFalse(self.key('openai').exists())
        self.file(self.key('openai'),self.fake)
        with self.assertRaises(FileExistsError):m.write_new(directory,'openai','another-synthetic-value')
        self.assertEqual(self.key('openai').read_text(),self.fake)
        self.assertEqual(list(directory.iterdir()),[self.key('openai')])
    def test_mismatched_guard_image_blocks(self):
        self.file(self.report/'tested-image-id.txt','sha256:'+'b'*64)
        with self.assertRaises(m.Blocked):m.provision(self.root,lambda _:self.fail('Unexpected prompt'))

if __name__ == '__main__':unittest.main()
