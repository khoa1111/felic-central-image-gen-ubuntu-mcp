import io
import json
import os
import socket
import tempfile
import time
import unittest
import urllib.parse
from pathlib import Path
from flow_local import (ORIGIN,REDIRECT,LocalHTTP,MCPReadOnly,OwnerStore,Blocked,
                        authorize_url,callback_code,bootstrap,resume_auth,access_token)
from flow_socket import one_shot_probe

class Reply:
    def __init__(self,status,data=None,headers=None,raw=None):
        self.status=status
        body=raw if raw is not None else (json.dumps(data).encode() if data is not None else b"")
        self.headers={"content-type":"application/json","content-length":str(len(body)),**(headers or {})}
        self.buf=io.BytesIO(body)
    def getheaders(self):return list(self.headers.items())
    def read(self,n):return self.buf.read(n)
    def readline(self,n):return self.buf.readline(n)

META={"issuer":ORIGIN+"/","authorization_endpoint":ORIGIN+"/authorize","token_endpoint":ORIGIN+"/token","registration_endpoint":ORIGIN+"/register",
      "grant_types_supported":["authorization_code","refresh_token"],"token_endpoint_auth_methods_supported":["client_secret_post","client_secret_basic"],"code_challenge_methods_supported":["S256"],"scopes_supported":["flow","offline_access"]}
CLIENT={"client_id":"fixture-client","client_secret":"fixture-client-secret"}
TOKEN={"token_type":"Bearer","access_token":"fixture-access","refresh_token":"fixture-refresh","expires_in":3600,"scope":"flow offline_access"}

class Wire:
    def __init__(self):self.calls=[];self.fail=None;self.sse=False
    def factory(self):
        wire=self
        class Conn:
            def request(self,method,path,body=None,headers=None):
                self.request_args=(method,path,body,headers);wire.calls.append(self.request_args)
            def getresponse(self):
                method,path,body,h=self.request_args
                if wire.fail==path:raise TimeoutError("fixture not a secret")
                if path.endswith("authorization-server"):return Reply(200,META)
                if path=="/register":
                    args=json.loads(body)
                    assert args["redirect_uris"]==[REDIRECT] and args["token_endpoint_auth_method"]=="client_secret_post"
                    return Reply(201,CLIENT)
                if path=="/token":
                    args=urllib.parse.parse_qs(body.decode())
                    assert args["client_id"]==[CLIENT["client_id"]] and args["client_secret"]==[CLIENT["client_secret"]]
                    if args["grant_type"]==["refresh_token"]:
                        return Reply(200,{**TOKEN,"access_token":"fixture-rotated-access","refresh_token":"fixture-rotated-refresh"})
                    assert args["grant_type"]==["authorization_code"] and args["code"]==["fixture-code"] and args["redirect_uri"]==[REDIRECT]
                    return Reply(200,TOKEN)
                if path=="/mcp":
                    msg=json.loads(body);m=msg["method"]
                    assert h["Authorization"].startswith("Bearer fixture-")
                    if m=="initialize":
                        r={"protocolVersion":"2025-03-26","serverInfo":{"name":"fixture"}}
                        return Reply(200,{"jsonrpc":"2.0","id":msg["id"],"result":r},{"mcp-session-id":"fixture-session"})
                    assert h["Mcp-Session-Id"]=="fixture-session" and h["MCP-Protocol-Version"]=="2025-03-26"
                    if m=="notifications/initialized":return Reply(202)
                    if m=="tools/list":r={"tools":[{"name":n} for n in ("status","generate_image","job_status","get_original_image")]}
                    elif m=="tools/call":
                        assert msg["params"]=={"name":"status","arguments":{}}
                        r={"content":[{"type":"text","text":json.dumps({"service":"Felic Flow MCP","generation_enabled":True,"paused":False,"gflow_installed":True,"native":"2k","upscale_4k_enabled":True,"storage":"local_disk","secret_fixture_should_not_leak":"redact"})}]}
                    else:raise AssertionError("unexpected method")
                    d={"jsonrpc":"2.0","id":msg["id"],"result":r}
                    if wire.sse:return Reply(200,headers={"content-type":"text/event-stream"},raw=b"event: message\ndata: "+json.dumps(d).encode()+b"\n\n")
                    return Reply(200,d)
                raise AssertionError("unexpected path")
            def close(self):pass
        return Conn()

def get_callback(url):
    q=urllib.parse.parse_qs(urllib.parse.urlsplit(url).query)
    assert q["code_challenge_method"]==["S256"] and q["scope"]==["flow offline_access"]
    return REDIRECT+"?"+urllib.parse.urlencode({"state":q["state"][0],"code":"fixture-code"})

class TestFlowBridge(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(prefix="ff-")
        self.root=Path(self.temp.name)/"s"
        self.store=OwnerStore(self.root,create=True)
        self.wire=Wire();self.http=LocalHTTP(self.wire.factory)
    def tearDown(self):self.store.close();self.temp.cleanup()
    def provision(self):return bootstrap(self.store,self.http,get_callback)
    def test_metadata_fixed_issuer(self):
        self.assertTrue(self.http.metadata()["refresh_grant_advertised"])
    def test_no_arbitrary_http_route(self):
        with self.assertRaises(Blocked):self.http.request("POST","/generate")
        self.assertEqual(self.wire.calls,[])
    def test_pkce_state_and_redirect(self):
        self.assertIn("code_challenge_method=S256",authorize_url(CLIENT,"a","v"*43))
        self.assertEqual(callback_code(REDIRECT+"?state=a&code=xyz","a"),"xyz")
        for raw in [REDIRECT+"?state=b&code=xyz",REDIRECT+"?state=a&code=x&code=z","https://example.invalid/?state=a&code=xyz",REDIRECT+"?state=a&error=denied"]:
            with self.assertRaises(Blocked):callback_code(raw,"a")
    def test_bootstrap_one_registration_no_duplicate(self):
        self.assertEqual(self.provision(),{"oauth_registered":True,"refresh_token_present":True})
        self.assertEqual(self.store.read("client.json"),CLIENT)
        with self.assertRaises(Blocked):self.provision()
        self.assertEqual(sum(c[1]=="/register" for c in self.wire.calls),1)
        self.assertEqual(os.stat(self.root/"token.json").st_mode&0o7777,0o600)
    def test_registration_uncertain_does_not_repeat(self):
        self.wire.fail="/register"
        with self.assertRaises(Blocked):self.provision()
        self.assertTrue(self.store.exists("registration.attempt"))
        with self.assertRaises(Blocked):self.provision()
        self.assertEqual(sum(c[1]=="/register" for c in self.wire.calls),1)
    def test_resume_only_before_exchange(self):
        with self.assertRaises(Blocked):bootstrap(self.store,self.http,lambda url:"invalid")
        self.assertTrue(self.store.exists("client.json"))
        self.assertFalse(self.store.exists("exchange.attempt"))
        resume_auth(self.store,self.http,get_callback)
        self.assertEqual(sum(c[1]=="/register" for c in self.wire.calls),1)
        with self.assertRaises(Blocked):resume_auth(self.store,self.http,get_callback)
    def test_refresh_rotation_persisted(self):
        self.provision()
        self.assertEqual(access_token(self.store,self.http),("fixture-access",False))
        self.assertEqual(access_token(self.store,self.http,force_refresh=True),("fixture-rotated-access",True))
        self.assertEqual(self.store.read("token.json")["refresh_token"],"fixture-rotated-refresh")
        self.assertFalse(self.store.exists("refresh.attempt"))
    def test_refresh_uncertain_marker(self):
        self.provision();self.wire.fail="/token"
        with self.assertRaises(Blocked):access_token(self.store,self.http,force_refresh=True)
        self.assertTrue(self.store.exists("refresh.attempt"))
        self.wire.fail=None
        with self.assertRaises(Blocked):access_token(self.store,self.http,force_refresh=True)
        self.assertEqual(sum(c[1]=="/token" for c in self.wire.calls),2)
    def test_unsafe_state_file(self):
        self.provision();os.chmod(self.root/"token.json",0o644)
        with self.assertRaises(Blocked):access_token(self.store,self.http)
    def test_mcp_probe_json(self):
        self.provision();token,_=access_token(self.store,self.http)
        report=MCPReadOnly(self.http,token).probe()
        self.assertEqual(report["generation_calls"],0)
        self.assertTrue(report["required_tools_verified"])
        self.assertNotIn("secret_fixture_should_not_leak",json.dumps(report))
    def test_mcp_probe_sse(self):
        self.provision();self.wire.sse=True
        self.assertEqual(MCPReadOnly(self.http,"fixture-access").probe()["generation_calls"],0)
    def test_generation_hard_locked(self):
        m=MCPReadOnly(self.http,"fixture-access")
        m.rpc("initialize",{"protocolVersion":"2025-03-26"})
        before=len(self.wire.calls)
        for name in ("generate_image","generate_batch","get_original_image","job_status"):
            with self.assertRaises(Blocked):m.rpc("tools/call",{"name":name,"arguments":{}})
        self.assertEqual(len(self.wire.calls),before)
    def test_unix_one_shot_no_persistent_socket(self):
        try:
            with socket.socket(socket.AF_UNIX,socket.SOCK_STREAM):pass
        except PermissionError:self.skipTest("execution sandbox denies AF_UNIX; owner Ubuntu probe required")
        self.provision()
        report=one_shot_probe(str(self.root),lambda:MCPReadOnly(self.http,"fixture-access").probe())
        self.assertTrue(report["ok"]);self.assertEqual(report["generation_calls"],0)
        self.assertFalse(any(p.is_socket() for p in self.root.rglob("*")))
    def test_state_not_symlink(self):
        self.provision()
        p=self.root/"token.json";p.rename(self.root/"hidden")
        p.symlink_to(self.root/"hidden")
        with self.assertRaises((Blocked,OSError)):access_token(self.store,self.http)
if __name__=="__main__":unittest.main()
