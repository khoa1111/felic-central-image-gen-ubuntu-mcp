"""Owner-local authorization recovery for the already registered R1 client.

Use the service's existing OAuth /authorize and /oauth/approve routes on the
observed loopback listener, without a web browser, redirects, or secrets on argv.
The owner's existing approval key is still required. No CSP/server changes,
new registration, generation, file downloads, daemon, or public port.
"""
import getpass
import http.client
import json
import os
import re
import sys
import urllib.parse
from pathlib import Path

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"phase5f3"))
from owner_client import (RecoveryStore, CentralHTTP, auth, validate_redirect,
                          access_token, MCPReadOnly, one_shot_probe, require,
                          safe_ascii, ORIGIN, SCOPE, Blocked)

class LocalApprovalStore(RecoveryStore):
    NAMES=RecoveryStore.NAMES|{"local-approval.attempt","local-approval.response"}

class LocalApproval:
    """Fixed route, fixed loopback target. Never follow Location headers."""
    def __init__(self,store,connection_factory=None):
        self.store=store
        self.connect=connection_factory or (lambda:http.client.HTTPConnection("127.0.0.1",8787,timeout=10))

    def exchange(self,method,path,body=None):
        parts=urllib.parse.urlsplit(path)
        require(not parts.scheme and not parts.netloc and not parts.fragment and
                ((method=="GET" and parts.path=="/authorize" and bool(parts.query) and body is None) or
                 (method=="POST" and path=="/oauth/approve" and isinstance(body,bytes) and len(body)<=4096)),
                "local_approval_route_refused")
        conn=self.connect()
        try:
            headers={"Accept":"text/html,application/json","Cache-Control":"no-store"}
            if method=="POST":headers["Content-Type"]="application/x-www-form-urlencoded"
            # This is a native loopback client, not browser navigation. The
            # observed approve handler explicitly accepts an absent Origin.
            conn.request(method,path,body=body,headers=headers)
            response=conn.getresponse()
            status=response.status
            locations=[v for k,v in response.getheaders() if k.lower()=="location"]
            require(len(locations)<=1,"local_approval_duplicate_location")
            return status,locations[0] if locations else None
        except Blocked:raise
        except Exception:raise Blocked("local_approval_outcome_uncertain") from None
        finally:conn.close()

    def approve(self,url,owner_key):
        require(not self.store.exists("local-approval.attempt") and not self.store.exists("local-approval.response"),"local_approval_already_attempted")
        require(isinstance(owner_key,str) and 0<len(owner_key)<=256 and owner_key.strip()==owner_key,"owner_key_format_invalid")
        require(isinstance(url,str) and len(url)<=8192,"authorize_url_invalid")
        u=urllib.parse.urlsplit(url)
        require(f"{u.scheme}://{u.netloc}"==ORIGIN and u.path=="/authorize" and not u.fragment,"authorize_url_invalid")
        q=urllib.parse.parse_qs(u.query,strict_parsing=True)
        expected={"response_type","client_id","redirect_uri","scope","state","code_challenge","code_challenge_method"}
        require(set(q)==expected and all(len(v)==1 for v in q.values()),"authorize_query_invalid")
        binding=self.store.read("redirect.json")
        require(q["client_id"]==[binding.get("client_id")] and q["redirect_uri"]==[validate_redirect(binding.get("redirect_uri"))] and
                q["response_type"]==["code"] and q["scope"]==[SCOPE] and q["code_challenge_method"]==["S256"] and
                bool(re.fullmatch(r"[A-Za-z0-9_-]{43}",q["state"][0])) and bool(re.fullmatch(r"[A-Za-z0-9_-]{43}",q["code_challenge"][0])),"authorize_binding_invalid")
        # Start one fresh authorization request only; do not repeat a previous
        # registration, callback code exchange, or browser pending approval.
        self.store.write("local-approval.attempt",{"started":True})
        status,location=self.exchange("GET",u.path+"?"+u.query)
        require(status==302,"local_authorize_http_"+str(status))
        require(isinstance(location,str) and len(location)<=2048,"approval_location_invalid")
        p=urllib.parse.urlsplit(location)
        require(f"{p.scheme}://{p.netloc}"==ORIGIN and p.path=="/oauth/approve" and not p.fragment,"approval_location_invalid")
        pq=urllib.parse.parse_qs(p.query,strict_parsing=True)
        require(set(pq)=={"request"} and len(pq["request"])==1 and safe_ascii(pq["request"][0],199),"approval_request_invalid")
        form=urllib.parse.urlencode({"request":pq["request"][0],"key":owner_key}).encode()
        require(len(form)<=4096,"owner_key_format_invalid")
        status,callback=self.exchange("POST","/oauth/approve",form)
        # Persist only an HTTP status, never key, pending request, or callback.
        self.store.write("local-approval.response",{"http_status":status})
        require(status==303,"local_owner_approval_http_"+str(status))
        require(isinstance(callback,str) and len(callback)<=8192,"approval_callback_missing")
        # auth() independently checks exact bound callback, state and code then
        # records exchange.attempt before exchanging the single-use code.
        return callback

def main():
    os.umask(0o077)
    require(os.getuid()!=0,"run_as_service_owner")
    require(os.uname().nodename.split(".")[0]=="felicstudio","wrong_ubuntu_host")
    require(len(sys.argv)==1,"no_arguments_allowed")
    store=LocalApprovalStore(Path.home()/".local/state/felic-flow-bridge-r1")
    lock=None
    try:
        lock=store.lock()
        require(store.read("install.accepted.json").get("restart_verified") is True,"host_install_not_verified")
        require(store.exists("registration.attempt") and store.exists("client.json") and store.exists("redirect.json") and
                not any(store.exists(n) for n in ("registration-permit.json","exchange.attempt","token.json","accepted.json","refresh.attempt","local-approval.attempt","local-approval.response")),"authorization_state_not_recoverable")
        require(sys.stdin.isatty() and sys.stderr.isatty(),"interactive_private_terminal_required")
        http=CentralHTTP()
        http.metadata()
        local=LocalApproval(store)
        def owner_callback(url):
            print("Enter the existing Felic Flow OAuth owner approval key. Input is hidden.",flush=True)
            key=getpass.getpass("Owner approval key: ")
            return local.approve(url,key)
        auth(store,http,owner_callback)
        token,refreshed=access_token(store,http,force_refresh=True)
        report=one_shot_probe(str(store.root),lambda:MCPReadOnly(http,token).probe())
        print(json.dumps({"result":"PASS","mode":"owner_local_oauth","browser_used":False,
                          "new_registration":False,"service_restarted":False,
                          "refresh_grant_verified":refreshed,"unix_socket_verified":True,
                          "persistent_bridge_started":False,**report},indent=2))
    finally:
        if lock is not None:os.close(lock)
        store.close()

if __name__=="__main__":
    try:main()
    except (Exception,KeyboardInterrupt) as exc:
        msg=str(exc)
        print("BLOCKED:",msg if isinstance(exc,Blocked) and re.fullmatch(r"[a-z0-9_]{1,100}",msg) else "owner_local_approval_incomplete")
        print("Preserve private state. Do not retry registration, authorization or refresh blindly.")
        raise SystemExit(1) from None
