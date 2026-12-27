import json
import tempfile
import time
import unittest
import urllib.parse
from pathlib import Path
from owner_local_approval import LocalApproval, LocalApprovalStore, Blocked, ORIGIN, SCOPE, auth, access_token

URI="http://127.0.0.1:18787/callback/"+"A"*43
def url():
    return ORIGIN+"/authorize?"+urllib.parse.urlencode({"response_type":"code","client_id":"fixture-client","redirect_uri":URI,"scope":SCOPE,"state":"B"*43,"code_challenge":"C"*43,"code_challenge_method":"S256"})

class Reply:
    def __init__(self,status,location=None):self.status=status;self.location=location
    def getheaders(self):return [("Location",self.location)] if self.location else []
class Conn:
    def __init__(self,wire):self.wire=wire
    def request(self,method,path,body=None,headers=None):
        self.wire.calls.append((method,path,body,headers))
        if method=="GET":
            q=urllib.parse.parse_qs(urllib.parse.urlsplit(path).query)
            self.wire.state=q["state"][0]
    def getresponse(self):
        if self.wire.failure:raise OSError("fixture-error")
        method=self.wire.calls[-1][0]
        if method=="GET":return Reply(self.wire.get_status,self.wire.location)
        return Reply(self.wire.post_status,URI+"?"+urllib.parse.urlencode({"code":"fixture-code","state":self.wire.state}) if self.wire.post_status==303 else None)
    def close(self):pass
class Wire:
    def __init__(self):
        self.get_status=302
        self.post_status=303
        self.location=ORIGIN+"/oauth/approve?request=fixture-pending"
        self.calls=[];self.tokens=[];self.failure=False
    def conn(self):return Conn(self)
    def metadata(self):return {"issuer_verified":True}
    def token(self,payload):
        self.tokens.append(payload)
        return {"access_token":"fixture-access","refresh_token":"fixture-refresh","expires_at":int(time.time())+3600}

class TestOwnerLocal(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.store=LocalApprovalStore(Path(self.tmp.name)/"r1",create=True)
        self.addCleanup(self.store.close)
        self.store.write("registration.attempt",{"started":True})
        self.store.write("client.json",{"client_id":"fixture-client","client_secret":"fixture-secret"})
        self.store.write("redirect.json",{"client_id":"fixture-client","redirect_uri":URI})
        self.wire=Wire()
        self.local=LocalApproval(self.store,self.wire.conn)
    def test_owner_approval_exact_fields_and_no_redirect_follow(self):
        callback=self.local.approve(url(),"fixture-key")
        self.assertTrue(callback.startswith(URI+"?"))
        self.assertEqual(len(self.wire.calls),2)
        method,path,body,headers=self.wire.calls[1]
        self.assertEqual((method,path),("POST","/oauth/approve"))
        self.assertEqual(urllib.parse.parse_qs(body.decode()),{"request":["fixture-pending"],"key":["fixture-key"]})
        self.assertNotIn("Origin",headers)
        self.assertEqual(self.store.read("local-approval.response"),{"http_status":303})
        for f in self.store.root.iterdir():
            self.assertNotIn("fixture-key",f.read_text())
    def test_full_auth_pkce_and_refresh(self):
        auth(self.store,self.wire,lambda u:self.local.approve(u,"fixture-key"))
        self.assertEqual(len(self.wire.tokens),1)
        p=self.wire.tokens[0]
        self.assertEqual(p["grant_type"],"authorization_code")
        self.assertEqual(p["redirect_uri"],URI)
        self.assertEqual(p["code"],"fixture-code")
        self.assertTrue(p["code_verifier"])
        self.assertTrue(self.store.exists("accepted.json"))
        token,refreshed=access_token(self.store,self.wire,force_refresh=True)
        self.assertEqual(token,"fixture-access");self.assertTrue(refreshed)
        self.assertEqual(self.wire.tokens[-1]["grant_type"],"refresh_token")
    def test_wrong_owner_key_no_exchange_or_repeat(self):
        self.wire.post_status=403
        with self.assertRaisesRegex(Blocked,"local_owner_approval_http_403"):
            auth(self.store,self.wire,lambda u:self.local.approve(u,"wrong-key"))
        self.assertFalse(self.store.exists("exchange.attempt"))
        self.assertEqual(self.wire.tokens,[])
        with self.assertRaisesRegex(Blocked,"local_approval_already_attempted"):
            self.local.approve(url(),"fixture-key")
        self.assertEqual(len(self.wire.calls),2)
    def test_outcome_uncertain_no_repeat(self):
        self.wire.failure=True
        with self.assertRaisesRegex(Blocked,"local_approval_outcome_uncertain"):
            self.local.approve(url(),"fixture-key")
        self.wire.failure=False
        with self.assertRaisesRegex(Blocked,"local_approval_already_attempted"):
            self.local.approve(url(),"fixture-key")
        self.assertEqual(len(self.wire.calls),1)
    def test_refuse_invalid_authorize(self):
        for invalid in [url().replace(ORIGIN,"https://example.com"),url().replace("fixture-client","other"),url()+"&state=other"]:
            with self.assertRaises(Blocked):self.local.approve(invalid,"fixture-key")
        self.assertEqual(self.wire.calls,[])
    def test_refuse_external_approval_location(self):
        self.wire.location="https://example.com/oauth/approve?request=fixture"
        with self.assertRaisesRegex(Blocked,"approval_location_invalid"):
            self.local.approve(url(),"fixture-key")
        self.assertEqual(len(self.wire.calls),1)
    def test_route_restriction(self):
        for method,path,body in [("GET","https://example.com/authorize?x=1",None),
                                 ("POST","/register",b"x"),("POST","/oauth/approve?x=1",b"x"),
                                 ("GET","/oauth/approve",None),("POST","/mcp",b"x")]:
            with self.assertRaises(Blocked):self.local.exchange(method,path,body)
        self.assertEqual(self.wire.calls,[])

if __name__=="__main__":unittest.main()
