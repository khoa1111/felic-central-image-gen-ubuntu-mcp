"""R1 client. Uses the dedicated owner permit, not the old refused registration.
No provider generation; exact fixed loopback API and read-only MCP from 5F.2.
"""
import argparse
import base64
import getpass
import hashlib
import json
import os
import re
import secrets
import sys
import time
import urllib.parse
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"phase5f2"))
from flow_local import (Blocked, LocalHTTP, MCPReadOnly, OwnerStore, access_token, require, safe_ascii, ORIGIN, SCOPE)
from flow_socket import one_shot_probe

class RecoveryStore(OwnerStore):
    NAMES=OwnerStore.NAMES|{"registration-permit.json","install.accepted.json","redirect.json"}

def validate_redirect(uri):
    require(isinstance(uri,str) and re.fullmatch(r"http://127\.0\.0\.1:18787/callback/[A-Za-z0-9_-]{43}",uri),"owner_callback_invalid")
    return uri

class CentralHTTP(LocalHTTP):
    def register_dedicated(self,redirect):
        validate_redirect(redirect)
        payload={"client_name":"Felic Central Flow bridge read-only probe","redirect_uris":[redirect],
                 "grant_types":["authorization_code","refresh_token"],"response_types":["code"],
                 "token_endpoint_auth_method":"client_secret_post","scope":SCOPE}
        _,_,d=self.request("POST","/register",json.dumps(payload).encode(),{"Content-Type":"application/json","Accept":"application/json"})
        require(safe_ascii(d.get("client_id"),1024) and safe_ascii(d.get("client_secret")),"registration_credentials_invalid")
        require(d.get("token_endpoint_auth_method","client_secret_post")=="client_secret_post","registration_auth_method_mismatch")
        require(d.get("redirect_uris")==[redirect],"registration_redirect_mismatch")
        require(set(d.get("grant_types",[]))=={"authorization_code","refresh_token"},"registration_grant_mismatch")
        return {"client_id":d["client_id"],"client_secret":d["client_secret"]}

def recovery_register(store,http):
    require(store.read("install.accepted.json").get("restart_verified") is True,"host_install_not_verified")
    require(not any(store.exists(n) for n in ("registration.attempt","client.json","exchange.attempt","token.json","accepted.json","refresh.attempt")),"registration_already_attempted")
    permit=store.read("registration-permit.json")
    redirect=validate_redirect(permit.get("redirect_uri"))
    require(type(permit.get("expires_at")) is int and time.time()<permit["expires_at"],"owner_permit_expired")
    http.metadata()
    store.write("registration.attempt",{"started":True})
    client=http.register_dedicated(redirect)
    store.write("client.json",client)
    store.write("redirect.json",{"redirect_uri":redirect,"client_id":client["client_id"]})
    # Close the capability after successful durable registration; if a crash
    # precedes removal, the server's lock-protected duplicate check also refuses.
    store.remove("registration-permit.json")

def auth(store,http,callback_prompt):
    require(store.exists("registration.attempt") and store.exists("client.json") and store.exists("redirect.json")
            and not any(store.exists(n) for n in ("exchange.attempt","token.json","accepted.json","refresh.attempt")),"authorization_state_not_recoverable")
    require(not store.exists("registration-permit.json"),"registration_permit_not_closed")
    client=store.read("client.json")
    require(safe_ascii(client.get("client_id")) and safe_ascii(client.get("client_secret")),"stored_client_invalid")
    binding=store.read("redirect.json")
    require(binding.get("client_id")==client["client_id"],"owner_client_binding_mismatch")
    redirect=validate_redirect(binding["redirect_uri"])
    state,verifier=secrets.token_urlsafe(32),secrets.token_urlsafe(48)
    challenge=base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    url=ORIGIN+"/authorize?"+urllib.parse.urlencode({"response_type":"code","client_id":client["client_id"],"redirect_uri":redirect,"scope":SCOPE,"state":state,"code_challenge":challenge,"code_challenge_method":"S256"})
    raw=callback_prompt(url)
    require(isinstance(raw,str) and len(raw)<=8192,"callback_url_invalid")
    u=urllib.parse.urlsplit(raw.strip())
    require(f"{u.scheme}://{u.netloc}{u.path}"==redirect and not u.fragment,"callback_uri_mismatch")
    q=urllib.parse.parse_qs(u.query,strict_parsing=True)
    require(set(q).issubset({"state","code","iss"}) and q.get("state")==[state] and len(q.get("code",[]))==1 and safe_ascii(q["code"][0]),"callback_invalid_or_denied")
    if "iss" in q:require(q["iss"]==[ORIGIN+"/"],"callback_issuer_mismatch")
    store.write("exchange.attempt",{"started":True})
    token=http.token({**client,"grant_type":"authorization_code","code":q["code"][0],"redirect_uri":redirect,"code_verifier":verifier})
    require(safe_ascii(token.get("refresh_token")),"refresh_token_not_issued")
    store.write("token.json",token)
    store.write("accepted.json",{"oauth_registered":True,"refresh_token_present":True,**http.metadata()})

def main():
    os.umask(0o077)
    parser=argparse.ArgumentParser()
    parser.add_argument("mode",choices=["bootstrap-r1","resume-auth","probe"])
    a=parser.parse_args()
    require(os.getuid()!=0,"run_as_owner")
    root=Path.home()/".local/state/felic-flow-bridge-r1"
    store=RecoveryStore(root)
    lock=store.lock()
    try:
        http=CentralHTTP()
        def callback(url):
            print("Open this ONE-TIME OAuth URL in your own browser:",flush=True);print(url,flush=True)
            print("After approval copy the complete localhost callback URL from your browser into the hidden prompt below. No callback listener is running. Never share the URL or code with ChatGPT.",flush=True)
            return getpass.getpass("Complete callback URL (hidden): ")
        if a.mode=="bootstrap-r1":
            recovery_register(store,http)
            auth(store,http,callback)
        elif a.mode=="resume-auth":
            auth(store,http,callback)
        token,refreshed=access_token(store,http,force_refresh=True)
        report=one_shot_probe(str(root),lambda:MCPReadOnly(http,token).probe())
        print(json.dumps({"result":"PASS","mode":"read_only_r1","refresh_grant_verified":refreshed,"unix_socket_verified":True,"persistent_bridge_started":False,**report},indent=2))
    finally:
        os.close(lock);store.close()
if __name__=="__main__":
    try:main()
    except Blocked as e:
        msg=str(e);print("BLOCKED:",msg if re.fullmatch(r"[a-z0-9_]{1,80}",msg) else "read_only_probe_incomplete")
        print("Preserve private state. Do not retry registration or refresh blindly.")
        raise SystemExit(1) from None
    except (Exception,KeyboardInterrupt):
        print("BLOCKED: recovery incomplete; preserve private state and review.")
        raise SystemExit(1) from None
