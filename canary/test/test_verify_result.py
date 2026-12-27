import hashlib,json,os,subprocess,sys,tempfile,unittest
from pathlib import Path
SCRIPT=Path(__file__).resolve().parents[1]/'scripts/verify_result.py'
class VerifyResult(unittest.TestCase):
    def setUp(self):
        self.t=tempfile.TemporaryDirectory()
        self.root=Path(self.t.name)
        self.out=self.root/'out';self.out.mkdir(mode=0o700)
        self.state=self.root/'attempt';self.state.mkdir(mode=0o700)
        self.report=self.root/'report.json'
        self.base=dict(provider='gemini',model='gemini-nano-banana-3',request_id='phase5d-canary-gemini-001',expected_width=4096,expected_height=4096,reservation_milli_usd=250,combined_reservation_limit_milli_usd=1250,hard_billing_cap=False,upload_calls=0,actual_cost_usd=None)
    def tearDown(self):self.t.cleanup()
    def write(self,p,b):
        p.write_bytes(b);p.chmod(0o600)
    def js(self,p,x):self.write(p,json.dumps(x).encode())
    def runcheck(self,mode):
        return subprocess.run([sys.executable,'-I',str(SCRIPT),'gemini',str(self.report),str(self.out),mode,str(self.state) if mode=='live' else '-'],capture_output=True)
    def test_guard_requires_empty_output_and_no_attempt(self):
        v=dict(self.base,result='egress_guard_ok',simulated=True,paid_enabled=False,generation_attempts=0,credential_configured=False,network_namespace_distinct=True,capabilities_dropped=True,ipv6_disabled=True,filter_rules_verified=True,output_write_verified=True)
        self.js(self.report,v);self.assertEqual(self.runcheck('guard').returncode,0)
        self.write(self.out/'unexpected',b'x');self.assertNotEqual(self.runcheck('guard').returncode,0)
    def test_live_manifest_marker_and_hash_all_required(self):
        b=b'synthetic fixture only; full decode separately verified'
        v=dict(self.base,result='ok',simulated=False,paid_enabled=True,generation_attempts=1,credential_configured=True,http_status=200,asset=dict(file='original-01.png',width=4096,height=4096,native_dimension_match=True,bytes=len(b),sha256=hashlib.sha256(b).hexdigest()))
        self.js(self.report,v);self.js(self.out/'manifest.json',v);self.write(self.out/'original-01.png',b)
        self.assertNotEqual(self.runcheck('live').returncode,0)
        self.js(self.state/'dispatch.marker',dict(request_id=v['request_id'],provider='gemini',reservation_milli_usd=250,dispatch_attempt_reserved=True))
        result=self.runcheck('live');self.assertEqual(result.returncode,0);self.assertEqual(result.stdout.strip(),b'original-01.png')
        self.write(self.out/'original-01.png',b'altered fixture');self.assertNotEqual(self.runcheck('live').returncode,0)
if __name__=='__main__':unittest.main()
