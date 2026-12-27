#!/usr/bin/env python3
"""Run only as the logged-in Ubuntu owner, never send OAuth secrets to stdout."""
import argparse
import getpass
import json
import os
import re
from pathlib import Path
from flow_local import Blocked, LocalHTTP, MCPReadOnly, OwnerStore, access_token, bootstrap, resume_auth, require
from flow_socket import one_shot_probe

def main():
    os.umask(0o077)
    ap=argparse.ArgumentParser()
    ap.add_argument("mode",choices=["bootstrap","resume-auth","probe"])
    args=ap.parse_args()
    require(os.getuid()!=0,"run_as_owner")
    base=Path.home()/".local/state"
    # New private app directory only; never chmod an existing parent.
    base.mkdir(mode=0o700,parents=True,exist_ok=True)
    root=base/"felic-flow-bridge"
    http=LocalHTTP()
    store=OwnerStore(root,create=args.mode=="bootstrap")
    lock=store.lock()
    try:
        if args.mode in ("bootstrap","resume-auth"):
            def authorize(url):
                print("Open this one-time Flow OAuth authorization URL in YOUR browser (not ChatGPT):",flush=True)
                print(url,flush=True)
                print("After approval, the browser redirects to localhost:18787/callback; no listener is running. Copy the complete address bar URL into the private prompt below. Never paste it into ChatGPT.",flush=True)
                return getpass.getpass("Complete callback URL (hidden): ")
            (bootstrap if args.mode=="bootstrap" else resume_auth)(store,http,authorize)
        http.metadata()
        # Deliberately prove the advertised refresh grant, not merely token presence.
        token,refreshed=access_token(store,http,force_refresh=True)
        report=one_shot_probe(str(root),lambda:MCPReadOnly(http,token).probe())
        print(json.dumps({"result":"PASS","mode":"read_only","refresh_grant_verified":refreshed,"loopback_port":8787,"unix_socket_verified":True,"persistent_bridge_started":False,**report},indent=2))
    finally:
        os.close(lock);store.close()
if __name__=="__main__":
    try: main()
    except Blocked as exc:
        reason=str(exc)
        print("BLOCKED:",reason if re.fullmatch(r"[a-z0-9_]{1,80}",reason) else "read_only_probe_incomplete")
        print("Preserve private state; do not repeat bootstrap blindly.")
        raise SystemExit(1) from None
    except (Exception,KeyboardInterrupt):
        # OAuth, HTTP errors and callback URLs can contain secrets. Do not echo.
        print("BLOCKED: read-only Flow bridge probe incomplete; preserve private state and do not repeat bootstrap blindly.")
        raise SystemExit(1) from None
