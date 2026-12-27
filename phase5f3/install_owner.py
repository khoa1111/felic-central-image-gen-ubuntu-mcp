"""Owner-only, one-shot exact-source OAuth patch and controlled Flow restart.

No systemd unit, container, tunnel, OAuth database or credential changes.
Stop on uncertain state. Never automatically repeat a restart.
"""
import ast
import hashlib
import http.client
import json
import os
import re
import secrets
import stat
import subprocess
import tempfile
import time
from pathlib import Path

from oauth_patch import patch_source
from owner_client import RecoveryStore, OwnerStore, LocalHTTP, Blocked, require

PROJECT=Path("/mnt/disk1/FS/FS - Shooting/_Felic Flow MCP/felic-flow-mcp")
ROOT=PROJECT.parent
UNIT="felic-flow-mcp.service"
PAUSE=ROOT/"state/paused.json"
JOBS=ROOT/"state/jobs"
REPO=Path(__file__).resolve().parents[1]
PORTS={6379,5432,8787,18781,18782,18881,18882}
GUARD_SECONDS=15

def run(*args, timeout=20):
    r=subprocess.run(args,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=timeout,check=False)
    require(r.returncode==0,"host_command_failed")
    return r.stdout.decode()

def source_bytes(path, *, limit=2*1024*1024):
    require(str(path)==os.path.realpath(path),"unsafe_source_or_queue_path")
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
    try:
        a=os.fstat(fd)
        require(stat.S_ISREG(a.st_mode) and a.st_uid==os.getuid() and a.st_nlink==1 and 0<a.st_size<=limit,"unsafe_source_or_queue_file")
        with os.fdopen(os.dup(fd),"rb") as f: b=f.read(limit+1)
        z=os.fstat(fd)
        require(len(b)==a.st_size and (a.st_size,a.st_mtime_ns,a.st_ctime_ns)==(z.st_size,z.st_mtime_ns,z.st_ctime_ns),"source_or_queue_changed")
        return b,a
    finally:os.close(fd)

def source_guard(server,queue):
    # Exact observed admission/claim barriers. No importing live server module,
    # no access to process environment, OAuth DB or session files.
    server_checks=(
        'BLOCKED = ROOT / "state" / "paused.json"',
        'return ROOT/"state/jobs"/(job_id+".json")',
        'if BLOCKED.exists(): raise ValueError("Queue paused; operator must review the upstream issue")',
        'job=dict(job_id=request_id,status="queued",created_at=time.time(),rows=rows,results=[])',
        '_queue_admin = QueueAdmin(ROOT, LOCK, WAKE, BLOCKED, APPROVED, read_job, save_job)',
        'job = _queue_admin.claim()',
        'if j["status"]=="running":'
    )
    queue_checks=(
        'if not self.approved or self.blocked.exists(): return None',
        'j["status"]="running"',
        'self.save_job(j)',
        'if j.get("status") not in STATES:'
    )
    require(all(x in server for x in server_checks) and all(x in queue for x in queue_checks),"queue_source_no_longer_matches")
    tree=ast.parse(queue)
    states=[]
    for n in tree.body:
        targets=n.targets if isinstance(n,ast.Assign) else [n.target] if isinstance(n,ast.AnnAssign) else []
        if any(isinstance(t,ast.Name) and t.id=="STATES" for t in targets):
            try:
                v=n.value
                if isinstance(v,ast.Call) and isinstance(v.func,ast.Name) and v.func.id in ("set","frozenset") and len(v.args)==1 and not v.keywords:
                    v=v.args[0]
                states.append(set(ast.literal_eval(v)))
            except Exception:pass
    require(len(states)==1 and {"queued","running","completed","needs_review"}<=states[0] and all(isinstance(s,str) for s in states[0]),"queue_states_not_verified")
    return states[0]

def queue_snapshot(states):
    require(JOBS.is_dir() and not JOBS.is_symlink() and str(JOBS)==os.path.realpath(JOBS),"job_directory_not_verified")
    counts={s:0 for s in states};entries=[]
    for p in sorted(JOBS.iterdir()):
        if p.name.endswith(".json.tmp"):raise Blocked("queue_write_in_progress")
        if not p.name.endswith(".json"):continue
        b,_=source_bytes(p,limit=16*1024*1024)
        d=json.loads(b)
        require(isinstance(d,dict) and d.get("job_id")==p.stem and re.fullmatch(r"[A-Za-z0-9_.-]{1,80}",p.stem) and d.get("status") in states,"unknown_queue_record")
        counts[d["status"]]+=1
        entries.append((p.name,hashlib.sha256(b).hexdigest()))
    require(counts["queued"]==counts["running"]==0,"active_or_queued_flow_job")
    return counts,hashlib.sha256(json.dumps(entries,separators=(",",":")).encode()).hexdigest()

def pid():
    val=run("systemctl","--user","show",UNIT,"--property=MainPID","--value").strip()
    require(val.isdecimal() and int(val)>1,"flow_service_not_running")
    p=int(val)
    require(run("systemctl","--user","is-active",UNIT).strip()=="active","flow_service_not_active")
    require(run("systemctl","--user","show",UNIT,"--property=WorkingDirectory","--value").strip()==str(PROJECT),"flow_service_directory_changed")
    require(os.readlink(f"/proc/{p}/cwd")==str(PROJECT) and os.stat(f"/proc/{p}").st_uid==os.getuid(),"flow_pid_identity_changed")
    rows=[line for line in run("ss","-H","-lntp").splitlines() if len(line.split())>3 and line.split()[3].endswith(":8787")]
    require(len(rows)==1 and rows[0].split()[3]=="127.0.0.1:8787" and f"pid={p}," in rows[0],"flow_listener_not_verified")
    return p

def baseline():
    d=("docker","--host","unix:///var/run/docker.sock")
    ids=run(*d,"ps","-aq").split()
    fmt="{{.Id}} {{.Name}} {{.State.Status}} {{.State.StartedAt}}"
    containers=sorted(run(*d,"inspect","-f",fmt,*ids).splitlines()) if ids else []
    listeners=sorted(l.split()[3] for l in run("ss","-H","-lnt").splitlines() if len(l.split())>3 and l.split()[3].rsplit(":",1)[-1] in {str(p) for p in PORTS})
    cloud={}
    for scope,flags in (("system",[]),("user",["--user"])):
        r=subprocess.run(["systemctl",*flags,"show","cloudflared.service","-p","LoadState","-p","ActiveState","-p","MainPID","-p","ActiveEnterTimestampMonotonic"],stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=10)
        cloud[scope]={"returncode":r.returncode,"service_state":r.stdout.decode().splitlines()}
    return {"containers":containers,"listeners":listeners,"cloudflared":cloud}

def health():
    LocalHTTP().metadata()
    conn=http.client.HTTPConnection("127.0.0.1",8787,timeout=4)
    try:
        conn.request("GET","/mcp")
        r=conn.getresponse()
        require(r.status==401,"mcp_unauthenticated_gate_changed")
    finally:conn.close()

def make_exclusive(path,raw,mode=0o600):
    fd=os.open(path,os.O_CREAT|os.O_EXCL|os.O_WRONLY|os.O_NOFOLLOW,mode)
    try:
        with os.fdopen(fd,"wb") as f:f.write(raw);f.flush();os.fsync(f.fileno())
        fd=None
        if path.parent != PAUSE.parent:
            dfd=os.open(path.parent,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
            try:os.fsync(dfd)
            finally:os.close(dfd)
    finally:
        if fd is not None:
            try:os.close(fd)
            except OSError:pass

def same_pause(marker):
    return source_bytes(PAUSE)[0]==marker

def replace_source(path,original,patched,st):
    require(source_bytes(path)[0]==original,"oauth_source_changed")
    fd,tmp=tempfile.mkstemp(prefix=".felic-owner-r1-",dir=path.parent)
    try:
        with os.fdopen(fd,"wb") as f:
            f.write(patched);f.flush();os.fsync(f.fileno())
            os.fchmod(f.fileno(),stat.S_IMODE(st.st_mode))
        require(source_bytes(path)[0]==original,"oauth_source_changed")
        os.replace(tmp,path)
        require(source_bytes(path)[0]==patched,"oauth_write_verification_failed")
    finally:
        try:os.unlink(tmp)
        except FileNotFoundError:pass

def stable_queue(states,marker,expected):
    # External pause is the app's observed barrier. Wait for already-admitted
    # submits/claims to finish their writes, refuse any movement. Operator must
    # not submit/resume concurrently and existing worker must remain single.
    start=time.monotonic()
    while True:
        require(same_pause(marker),"maintenance_pause_changed")
        counts,digest=queue_snapshot(states)
        require(digest==expected,"queue_changed_during_maintenance")
        if time.monotonic()-start>=GUARD_SECONDS:return counts
        time.sleep(1)

def main():
    os.umask(0o077)
    require(os.getuid()!=0,"run_as_service_owner")
    require(os.uname().nodename.split(".")[0]=="felicstudio","wrong_ubuntu_host")
    require(str(PROJECT)==os.path.realpath(PROJECT),"flow_project_path_not_verified")
    prior=OwnerStore(Path.home()/".local/state/felic-flow-bridge")
    try:
        require(prior.read("registration.attempt")=={"started":True} and not any(prior.exists(n) for n in ("client.json","exchange.attempt","token.json","accepted.json","refresh.attempt")),"original_refused_registration_state_changed")
    finally:prior.close()
    r1=Path.home()/".local/state/felic-flow-bridge-r1"
    require(not r1.exists() and not r1.is_symlink(),"r1_state_already_exists")
    require(not PAUSE.exists() and not PAUSE.is_symlink(),"flow_queue_already_paused")
    oldpid=pid();health();before=baseline()
    file=PROJECT/"felic_oauth.py"
    original,st=source_bytes(file)
    # Preserve source formatting exactly apart from the two audited edits + helper.
    patched=patch_source(original.decode("utf-8")).encode("utf-8")
    server=source_bytes(PROJECT/"server.py")[0]
    queue=source_bytes(PROJECT/"felic_queue.py")[0]
    states=source_guard(server.decode(),queue.decode())
    counts,digest=queue_snapshot(states)
    require(pid()==oldpid and before==baseline(),"host_baseline_changed")
    print("Read-only preflight PASS; no active or queued Flow jobs.",flush=True)
    store=RecoveryStore(r1,create=True)
    lock=store.lock()
    try:
        # Private backup; no live source or secret is sent to GitHub/chat.
        make_exclusive(r1/"felic_oauth.before.py",original)
        make_exclusive(r1/"install-attempt.json",json.dumps({"original_sha256":hashlib.sha256(original).hexdigest(),"patched_sha256":hashlib.sha256(patched).hexdigest(),"old_pid":oldpid}).encode())
        make_exclusive(r1/"baseline.before.json",json.dumps(before).encode())
        marker=json.dumps({"reason":"Owner-approved Felic Central OAuth maintenance","at":time.time(),"maintenance_id":secrets.token_hex(16)},separators=(",",":")).encode()
        make_exclusive(PAUSE,marker)
        stable_queue(states,marker,digest)
        require(pid()==oldpid and baseline()==before and source_bytes(PROJECT/"server.py")[0]==server and source_bytes(PROJECT/"felic_queue.py")[0]==queue,"host_or_queue_source_changed")
        replace_source(file,original,patched,st)
        require(same_pause(marker) and queue_snapshot(states)[1]==digest and pid()==oldpid,"queue_changed_before_restart")
        make_exclusive(r1/"restart.attempt",b"one approved restart\n")
        print("Pause + stable idle queue PASS; restarting only felic-flow-mcp.service.",flush=True)
        run("systemctl","--user","restart",UNIT,timeout=90)
        end=time.monotonic()+30
        while True:
            try:
                newpid=pid()
                require(newpid!=oldpid,"flow_pid_not_restarted")
                health()
                break
            except (Blocked,OSError):
                if time.monotonic()>=end:raise
                time.sleep(1)
        require(same_pause(marker) and queue_snapshot(states)[1]==digest and source_bytes(file)[0]==patched,"post_restart_queue_or_source_changed")
        after=baseline()
        make_exclusive(r1/"baseline.after.json",json.dumps(after).encode())
        require(after==before,"other_infrastructure_baseline_changed")
        print("Flow restart + OAuth metadata + MCP auth gate + infrastructure baseline PASS.",flush=True)
        # Remove exactly our unchanged pause only. Never remove pre-existing pause.
        require(same_pause(marker),"maintenance_pause_changed")
        PAUSE.unlink()
        require(not PAUSE.exists(),"maintenance_pause_not_released")
        redirect="http://127.0.0.1:18787/callback/"+secrets.token_urlsafe(32)
        store.write("registration-permit.json",{"redirect_uri":redirect,"expires_at":int(time.time())+3600})
        store.write("install.accepted.json",{"restart_verified":True,"old_pid":oldpid,"new_pid":newpid,"queue_idle_before_restart":True,"generation_calls":0})
        print(json.dumps({"result":"PASS","service":UNIT,"old_pid":oldpid,"new_pid":newpid,"queue_counts":counts,"existing_infrastructure_unchanged":True,"generation_calls":0,"registration_permit_ready":True,"permit_valid_minutes":60},indent=2))
        print("Next: owner_client.py bootstrap-r1. Do not rerun install_owner.py.")
    finally:os.close(lock);store.close()

if __name__=="__main__":
    try:main()
    except (Exception,KeyboardInterrupt) as exc:
        code=str(exc)
        print("BLOCKED:",code if isinstance(exc,Blocked) and re.fullmatch(r"[a-z0-9_]{1,100}",code) else "owner_install_incomplete")
        print("No automatic restart/rollback/retry. If created, preserve private R1 state and maintenance pause for review.")
        raise SystemExit(1) from None
