import json
import tempfile
import unittest
from pathlib import Path
from owner_live_canary import LocalCanaryMCP, RID, REQ, Blocked
class Wire:
    def __init__(self):self.calls=[];self.fail=False
    def request(self,method,path,body,headers,sse=False):
        p=json.loads(body);self.calls.append(p)
        if self.fail:raise Blocked("fixture_uncertain")
        op=p["params"]["name"]
        if op=="get_original_image":
            result={"file":RID+"/central-native-2k/native_2k/abc.png","format":"PNG","width":3061,"height":1312,"bytes":10,"sha256":"a"*64,"url":"http://never.invalid","b64":"no"}
        else:result={"job_id":RID,"requested":1,"status":"queued","results":[],"private":"not passed"}
        return 200,{},{"jsonrpc":"2.0","id":p["id"],"result":{"content":[{"type":"text","text":json.dumps(result)}]}}
class TestLiveScope(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup)
        self.wire=Wire();self.mcp=LocalCanaryMCP(self.wire,"test-token",Path(self.temp.name)/"attempt")
        self.mcp.protocol="2025-03-26"
    def test_one_exact_dispatch(self):
        self.assertLessEqual(len(RID),80)
        v=self.mcp.exact_tool("generate_image",REQ)
        self.assertEqual(v["job_id"],RID);self.assertNotIn("private",v)
        self.assertTrue(self.mcp.attempt.exists())
        with self.assertRaises(Blocked):self.mcp.exact_tool("generate_image",REQ)
        self.assertEqual(len(self.wire.calls),1)
    def test_scope_and_metadata(self):
        for op,args in (("generate_image",{**REQ,"upscale_4k":True}),("generate_image",{**REQ,"request_id":"different"}),("generate_batch",{}),("job_status",{"job_id":RID}),("get_original_image",{"file":"../bad"})):
            with self.assertRaises(Blocked):self.mcp.exact_tool(op,args)
        self.assertEqual(self.wire.calls,[])
        self.mcp.exact_tool("generate_image",REQ)
        with self.assertRaises(Blocked):self.mcp.exact_tool("job_status",{"job_id":"different"})
        self.mcp.exact_tool("job_status",{"job_id":RID})
        r=self.mcp.exact_tool("get_original_image",{"file":RID+"/central-native-2k/native_2k/abc.png"})
        self.assertNotIn("url",r);self.assertNotIn("b64",r)
        with self.assertRaises(Blocked):self.mcp.exact_tool("get_original_image",{"file":RID+"/central-native-2k/native_2k/abc.png"})
    def test_uncertain_no_retry(self):
        self.wire.fail=True
        with self.assertRaises(Blocked):self.mcp.exact_tool("generate_image",REQ)
        self.wire.fail=False
        with self.assertRaises(Blocked):self.mcp.exact_tool("generate_image",REQ)
        self.assertTrue(self.mcp.attempt.exists());self.assertEqual(len(self.wire.calls),1)
if __name__=="__main__":unittest.main()
