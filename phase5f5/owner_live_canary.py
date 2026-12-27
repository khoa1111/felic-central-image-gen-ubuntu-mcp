"""One owner-approved local Flow ticket via the existing OAuth service.

A temporary owner-only Unix socket bridges the existing loopback Flow service
to a network-none nonroot Docker worker. Only fixed job metadata crosses it.
No API keys, Google credentials, image bytes, public URL, persistent listener,
restart or modification of existing apps. Image is decoded and copied locally.
"""
import hashlib
import json
import os
import re
import socket
import socketserver
import stat
import struct
import subprocess
import sys
import threading
from pathlib import Path

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"phase5f3"))
from owner_client import RecoveryStore, CentralHTTP, access_token, MCPReadOnly, require, Blocked
from flow_local import safe_json
from install_owner import baseline, pid, health, run, make_exclusive

PROJECT=Path(__file__).resolve().parents[1]
APP=Path("/SSD-02/Felic-AI-Production/phase5f5-flow-canary")
OUT=Path("/mnt/disk1/FS/FS - Shooting/_Felic AI Production/phase5f5-flow-canary")
SOURCE=Path("/mnt/disk1/FS/FS - Shooting/_Felic Flow MCP/outputs")
ID="phase5f5-flow-live-canary-001"
RID="felic-cf-v2-"+hashlib.sha256(ID.encode()).hexdigest()
PROMPT="One polished cobalt-blue metallic sphere, centered in a neutral gray seamless studio, subtle realistic reflections and soft cinematic lighting, wide clean composition, no text."
REQ={"request_id":RID,"name":"central-native-2k","prompt":PROMPT,"aspect":"21:9","upscale_4k":False}
FILE_RE=re.compile(re.escape(RID)+r"/central-native-2k/native_2k/[A-Za-z0-9_-]{1,150}\.png")
DOCKER=("docker","--host","unix:///var/run/docker.sock")
CODE_FILES=("phase5f5/canary.mjs","phase5f/flow-adapter.mjs","runtime/storage.mjs","production/catalog.mjs",
            "canary/storage.mjs","canary/policy.mjs","metadata/policy.mjs","metadata/guard.mjs",
            "connectivity/policy.mjs","connectivity/https-transport.mjs","connectivity/secrets.mjs")

def result_dict(r):
    require(not r.get("isError") and isinstance(r.get("content"),list) and len(r["content"])==1 and r["content"][0].get("type")=="text","flow_tool_refused")
    return safe_json(r["content"][0].get("text",""))

class LocalCanaryMCP(MCPReadOnly):
    """Inherited MCP session setup and status lock; only this one-shot caller
    can send four additional exact tool/argument combinations."""
    def __init__(self,http,token,attempt):
        super().__init__(http,token)
        self.attempt=attempt
        self.paid_calls=0
        self.polls=0
        self.original_calls=0
    def exact_tool(self,name,args):
        require(self.protocol is not None,"mcp_not_initialized")
        if name=="get_queue_status":
            require(args=={} and self.paid_calls==0,"queue_status_scope_refused")
        elif name=="generate_image":
            require(args==REQ and self.paid_calls==0 and not self.attempt.exists(),"generation_scope_or_replay_refused")
            make_exclusive(self.attempt,json.dumps({"provider":"flow","request_id":RID,"local_tickets":1}).encode())
            self.paid_calls+=1
        elif name=="job_status":
            require(args=={"job_id":RID} and self.paid_calls==1 and self.polls<60,"job_status_scope_refused")
            self.polls+=1
        elif name=="get_original_image":
            require(set(args)=={"file"} and isinstance(args["file"],str) and FILE_RE.fullmatch(args["file"]) and self.paid_calls==1 and self.original_calls==0,"original_scope_refused")
            self.original_calls+=1
        else:raise Blocked("flow_tool_scope_refused")
        self.n+=1
        payload={"jsonrpc":"2.0","method":"tools/call","id":self.n,"params":{"name":name,"arguments":args}}
        headers={"Authorization":"Bearer "+self.token,"Content-Type":"application/json","Accept":"application/json, text/event-stream","MCP-Protocol-Version":self.protocol}
        if self.session:headers["Mcp-Session-Id"]=self.session
        _,_,data=self.http.request("POST","/mcp",json.dumps(payload).encode(),headers,sse=True)
        require(isinstance(data,dict) and data.get("jsonrpc")=="2.0" and data.get("id")==self.n and "error" not in data and isinstance(data.get("result"),dict),"mcp_tool_response_invalid")
        v=result_dict(data["result"])
        if name=="get_queue_status":return v
        if name=="get_original_image":
            # Never return the signed public URL or any embedded data.
            return {k:v.get(k) for k in ("file","width","height","bytes","format","sha256")}
        rows=v.get("results")
        require(isinstance(rows,list) and len(rows)<=1,"unexpected_flow_result_count")
        safe=[]
        for r in rows:
            require(isinstance(r,dict),"flow_result_invalid")
            item={k:r.get(k) for k in ("name","status","model","requested_resolution","native_verified","upscale_status")}
            a=r.get("native")
            if isinstance(a,dict):item["native"]={k:a.get(k) for k in ("file","width","height","format","bytes")}
            safe.append(item)
        return {"job_id":v.get("job_id"),"requested":v.get("requested"),"status":v.get("status"),"results":safe}
    def prepare(self):
        self.rpc("initialize",{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"felic-central-flow-one-shot","version":"0.5.5"}})
        self.rpc("notifications/initialized")
        listing=self.rpc("tools/list").get("tools")
        require(isinstance(listing,list) and len(listing)<=100,"flow_tool_list_invalid")
        tools={t.get("name"):t for t in listing if isinstance(t,dict)}
        require({"status","get_queue_status","generate_image","job_status","get_original_image"}<=set(tools),"required_flow_tools_missing")
        for name,fields in (("generate_image",set(REQ)),("job_status",{"job_id"}),("get_original_image",{"file"})):
            schema=tools[name].get("inputSchema",{})
            require(fields<=set(schema.get("properties",{})) and set(schema.get("required",[]))<=fields,"flow_tool_schema_changed")
        st=result_dict(self.rpc("tools/call",{"name":"status","arguments":{}}))
        require(st.get("service")=="Felic Flow MCP" and st.get("native")=="2k" and st.get("storage")=="local_disk" and st.get("output_folder")==str(SOURCE) and st.get("generation_enabled") is True and st.get("gflow_installed") is True and st.get("paused") is False,"existing_flow_not_ready")
        q=self.exact_tool("get_queue_status",{})
        counts=q.get("counts")
        require(q.get("paused") is False and isinstance(counts,dict) and counts.get("queued")==0 and counts.get("running")==0,"existing_flow_queue_not_idle")

class BridgeServer(socketserver.UnixStreamServer):
    def __init__(self,path,mcp):
        self.mcp=mcp
        super().__init__(str(path),BridgeHandler)
        os.chmod(path,0o600)

class BridgeHandler(socketserver.StreamRequestHandler):
    def handle(self):
        self.connection.settimeout(30)
        try:
            _,uid,_=struct.unpack("3i",self.connection.getsockopt(socket.SOL_SOCKET,socket.SO_PEERCRED,12))
            require(uid==os.getuid(),"bridge_peer_refused")
            raw=self.rfile.readline(16385)
            require(len(raw)<=16384 and raw.endswith(b"\n"),"bridge_request_invalid")
            d=safe_json(raw)
            require(set(d)=={"op","args"} and d["op"] in ("generate_image","job_status","get_original_image") and isinstance(d["args"],dict),"bridge_operation_refused")
            v=self.server.mcp.exact_tool(d["op"],d["args"])
            out={"ok":True,"result":v}
        except Exception:out={"ok":False,"error":"flow_operation_refused_or_uncertain"}
        try:self.wfile.write(json.dumps(out,separators=(",",":")).encode()+b"\n")
        except OSError:pass

def secure_new_dir(p):
    require(p.parent.is_dir() and p.parent.resolve()==p.parent and p.resolve()==p,"canary_parent_not_verified")
    p.mkdir(mode=0o700)
    st=p.lstat()
    require(stat.S_ISDIR(st.st_mode) and st.st_uid==os.getuid(),"new_canary_dir_invalid")
    if stat.S_IMODE(st.st_mode)==0o2700:p.chmod(0o700)
    require(stat.S_IMODE(p.stat().st_mode)==0o700,"new_canary_dir_not_private")

def verify_result(out,report):
    require(report.get("result")=="PASS" and report.get("provider")=="flow" and report.get("simulated") is False and report.get("request_id")==ID and report.get("provider_job_id")==RID and report.get("generation_attempts")==1 and report.get("flow_local_tickets")==1 and report.get("upload_calls")==0 and report.get("full_decode_verified") is True and report.get("provider_native_generation_verified") is True,"worker_canary_report_invalid")
    a=report.get("asset",{})
    require(a.get("mime_type")=="image/png" and a.get("file")=="original-01.png" and a.get("width")==3061 and a.get("height")==1312 and type(a.get("bytes")) is int and 0<a["bytes"]<=48000000 and re.fullmatch(r"[a-f0-9]{64}",a.get("sha256","")),"asset_metadata_invalid")
    path=out/"original-01.png"
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
    try:
        s=os.fstat(fd)
        require(stat.S_ISREG(s.st_mode) and s.st_nlink==1 and s.st_uid==os.getuid() and s.st_size==a["bytes"],"stored_original_invalid")
        with os.fdopen(os.dup(fd),"rb") as f:digest=hashlib.file_digest(f,"sha256").hexdigest()
        require(digest==a["sha256"],"host_nas_hash_mismatch")
    finally:os.close(fd)
    return str(path)

def main():
    os.umask(0o077)
    require(sys.argv[1:]==["--approve-one-flow-ticket"],"explicit_one_flow_ticket_approval_required")
    require(os.getuid()>0 and os.getgid()>0 and os.uname().nodename.split(".")[0]=="felicstudio","run_as_ubuntu_owner")
    require(not APP.exists() and not APP.is_symlink() and not OUT.exists() and not OUT.is_symlink(),"canary_path_already_exists_do_not_retry")
    require(SOURCE.is_dir() and SOURCE.resolve()==SOURCE,"existing_flow_output_root_invalid")
    # Read-only existing infrastructure health and exact image identity.
    check=subprocess.run(["sha256sum","-c","CHECKPOINT_SHA256SUMS.txt"],cwd=PROJECT,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=30)
    require(check.returncode==0,"repository_checkpoint_mismatch")
    before=baseline();oldpid=pid();health()
    image=run(*DOCKER,"inspect","-f","{{.Image}}","felic-ai-worker-phase5a-staging").strip()
    require(re.fullmatch(r"sha256:[a-f0-9]{64}",image) and run(*DOCKER,"image","inspect","-f","{{.Id}}",image).strip()==image,"accepted_decoder_image_unverified")
    store=RecoveryStore(Path.home()/".local/state/felic-flow-bridge-r1")
    lock=None
    try:
        lock=store.lock()
        require(store.read("accepted.json").get("oauth_registered") is True,"flow_oauth_not_accepted")
        http=CentralHTTP();http.metadata()
        token,refreshed=access_token(store,http,force_refresh=True)
        mcp=LocalCanaryMCP(http,token,APP/"provider-dispatch.attempt")
        mcp.prepare()
        require(before==baseline() and oldpid==pid(),"infrastructure_baseline_changed")
        print("Flow OAuth, exact tool schemas, idle queue, existing infrastructure PASS. One local Flow ticket approved; actual credits/cost unknown.",flush=True)
        secure_new_dir(APP);secure_new_dir(OUT)
        for name in ("code","ledger","socket"):secure_new_dir(APP/name)
        make_exclusive(APP/"baseline.before.json",json.dumps(before).encode())
        for rel in CODE_FILES:
            src=PROJECT/rel
            require(src.resolve()==src and src.is_file(),"worker_code_path_changed")
            dst=APP/"code"/rel
            dst.parent.mkdir(parents=True,exist_ok=True,mode=0o700)
            make_exclusive(dst,src.read_bytes())
        sock=APP/"socket"/"bridge.sock"
        server=BridgeServer(sock,mcp)
        thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
        try:
            mounts=[]
            for src,dst,ro in ((APP/"code","/code",True),(APP/"ledger","/ledger",False),(APP/"socket","/bridge",True),(SOURCE,"/flow-output",True),(OUT,"/output",False)):
                mounts+=["--mount",f"type=bind,source={src},target={dst}"+(",readonly" if ro else "")]
            args=[*DOCKER,"run","--rm","--pull=never","--network","none","--name","felic-flow-phase5f5-canary-once","--read-only","--user",f"{os.getuid()}:{os.getgid()}","--cap-drop","ALL","--security-opt","no-new-privileges:true","--memory","2g","--cpus","1","--pids-limit","64","--tmpfs","/tmp:rw,nosuid,nodev,noexec,size=600m,mode=1777",*mounts,"--entrypoint","node",image,"/code/phase5f5/canary.mjs"]
            result=subprocess.run(args,stdout=subprocess.PIPE,stderr=subprocess.PIPE,stdin=subprocess.DEVNULL,timeout=450)
            require(result.returncode==0 and len(result.stdout)<=20000,"worker_canary_incomplete")
            report=safe_json(result.stdout)
            require(mcp.paid_calls==1 and mcp.original_calls==1,"host_exact_attempt_count_mismatch")
            saved=verify_result(OUT,report)
        finally:
            server.shutdown();server.server_close();thread.join(timeout=10)
            if sock.is_socket():sock.unlink()
        after=baseline()
        make_exclusive(APP/"baseline.after.json",json.dumps(after).encode())
        require(before==after and oldpid==pid(),"existing_infrastructure_changed")
        health()
        report.update({"host_path":saved,"manifest_path":str(OUT/"manifest.json"),"existing_infrastructure_unchanged":True,"service_restarted":False,"browser_used":False,"worker_network":"none","oauth_refreshed_if_needed":refreshed,"generation_calls":mcp.paid_calls,"polls":mcp.polls})
        make_exclusive(APP/"accepted.json",json.dumps(report,indent=2).encode())
        print(json.dumps(report,indent=2))
        print("Phase 5F.5 one-shot live Flow bridge PASS. No persistent dispatcher or production cutover.")
    finally:
        if lock is not None:os.close(lock)
        store.close()

if __name__=="__main__":
    try:main()
    except (Exception,KeyboardInterrupt) as e:
        print("BLOCKED:",str(e) if isinstance(e,Blocked) and re.fullmatch(r"[a-z0-9_]{1,100}",str(e)) else "flow_live_canary_incomplete")
        print("Preserve dedicated state, output and any attempt marker. Do not rerun blindly.")
        raise SystemExit(1) from None
