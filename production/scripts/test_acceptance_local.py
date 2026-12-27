#!/usr/bin/env python3
"""Test the exact host acceptance + recovery fixture in local processes, not Docker."""
import base64
import os
import pathlib
import socket
import subprocess
import sys
import tempfile
import time

PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAD0lEQVR4nGNgYPgPRmAKABf2A/1+6zfzAAAAAElFTkSuQmCC")

def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1",0))
        return sock.getsockname()[1]

def stop(child):
    if child.poll() is None:
        child.terminate()
        child.wait(timeout=20)

def main():
    root=pathlib.Path(__file__).resolve().parents[2]
    os.chdir(root)
    # Host acceptance uses these fixed loopback ports, so refuse if they are occupied.
    for port in (18881,18882):
        with socket.socket() as sock:
            sock.bind(("127.0.0.1",port))
    with tempfile.TemporaryDirectory(prefix="felic-5b1-local-") as tmp:
        p=pathlib.Path(tmp)
        for name in ("refs/demo","refs/other","data","out","report"):
            (p/name).mkdir(parents=True)
        for name in ("refs/demo/fixture.png","refs/outside.png","refs/other/fixture.png"):
            (p/name).write_bytes(PNG)
        (p/"refs/demo/escape.png").symlink_to("../outside.png")
        (p/"refs/demo/linkdir").symlink_to("../other",target_is_directory=True)
        registry=p/"projects.json";registry.write_text('{"demo":"demo"}')
        values={"GEMINI_STAGING_SIGNING_SECRET":"s"*40,"GEMINI_STAGING_OWNER_CODE":"g"*40,"OPENAI_STAGING_SIGNING_SECRET":"v"*40,"OPENAI_STAGING_OWNER_CODE":"o"*40,"FELIC_PHASE5A_OUTPUT":str(p/"out")}
        envfile=p/"staging.env";envfile.write_text("\n".join(f'{k}="{v}"' for k,v in values.items())+"\n")
        ports=(free_port(),free_port())
        env={**os.environ,**values,"FELIC_MODE":"production-staging","FELIC_PAID_ENABLED":"false","FELIC_LIVE_NETWORK":"false",
             "FELIC_GEMINI_WORKER_PORT":str(ports[0]),"FELIC_OPENAI_WORKER_PORT":str(ports[1]),"FELIC_WORKER_HOST":"127.0.0.1","FELIC_DATA_ROOT":str(p/"data"),
             "FELIC_OUTPUT_ROOT":str(p/"out"),"FELIC_HOST_OUTPUT_ROOT":str(p/"out"),"FELIC_REFERENCES_ROOT":str(p/"refs"),"FELIC_PHASE5A_REGISTRY_FILE":str(registry),
             "FELIC_PHASE5A_POLICY_FILE":str(root/"phase5a.policy.example.json"),"GEMINI_ORIGIN":"http://127.0.0.1:18881","OPENAI_ORIGIN":"http://127.0.0.1:18882"}
        for key in ("OPENAI_API_KEY","GEMINI_API_KEY","GOOGLE_API_KEY"):
            env.pop(key,None)
        children=[]
        def start_worker():
            child=subprocess.Popen(["flock","-F","-n",str(p/"data/worker.lock"),"node","production/server.mjs"],env={**env,"ROLE":"worker"},stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
            children.append(child)
            return child
        try:
            worker=start_worker()
            for provider,port in (("gemini",18881),("openai",18882)):
                children.append(subprocess.Popen(["node","production/server.mjs"],env={**env,"ROLE":provider,"FELIC_GATEWAY_PORT":str(port)},stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL))
            subprocess.run([sys.executable,"production/scripts/acceptance_staging.py","initial",str(envfile),str(p/"report")],check=True,timeout=240)
            stop(worker)
            assert worker.returncode==0, "worker did not stop gracefully"
            seedenv={**env,"ROLE":"worker","FELIC_PHASE5B_RECOVERY_SEED":"authorized-fixture-only"}
            for key in values:
                if "SECRET" in key or "OWNER_CODE" in key:
                    seedenv.pop(key,None)
            with (p/"report/recovery-seed.json").open("w") as report:
                subprocess.run(["flock","-F","-n",str(p/"data/worker.lock"),"node","production/recovery-fixture.mjs"],env=seedenv,stdout=report,check=True,timeout=30)
            start_worker()
            subprocess.run([sys.executable,"production/scripts/acceptance_staging.py","restart",str(envfile),str(p/"report")],check=True,timeout=240)
            print("Exact Phase 5B.1 host acceptance and deterministic recovery fixture PASS in local processes (not Docker, not NAS).")
        finally:
            for child in children[::-1]:
                stop(child)
if __name__=="__main__":
    main()
