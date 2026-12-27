"""Read-only acceptance verifier, no generation, credentials or service changes."""
import hashlib
import json
import os
import stat
import subprocess
import sys
from pathlib import Path

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"phase5f5"))
from owner_live_canary import APP,OUT,SOURCE,RID,FILE_RE,verify_result,baseline,pid,health,require,Blocked
from flow_local import safe_json

ROOT=Path("/mnt/disk1/FS/FS - Shooting/_Felic AI Production")
P5D=ROOT/"phase5d-canary"
P5D_FILES={
 "gemini":("original-01.jpg",5651758,"e7b66752efb5112b1a031bdf0675fe2d9a6dca77d52ff1517db129ce1bc277a0"),
 "openai":("original-01.png",6565776,"4067a8ae131413f41b484bd0bc551922a2f4cd2e827b63cf3a44b502a9fe3073"),
}

def safe_read(p,limit):
    require(p.resolve(strict=True)==p,"evidence_path_not_canonical")
    fd=os.open(p,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
    try:
        a=os.fstat(fd)
        require(stat.S_ISREG(a.st_mode) and a.st_nlink==1 and a.st_uid==os.getuid() and 0<a.st_size<=limit,"evidence_file_not_verified")
        with os.fdopen(os.dup(fd),"rb") as f:b=f.read(limit+1)
        z=os.fstat(fd)
        require(len(b)==a.st_size and (a.st_size,a.st_mtime_ns,a.st_ctime_ns)==(z.st_size,z.st_mtime_ns,z.st_ctime_ns),"evidence_changed")
        return b
    finally:os.close(fd)

def checksum(p,n,digest):
    b=safe_read(p,48000000)
    require(len(b)==n and hashlib.sha256(b).hexdigest()==digest,"accepted_original_checksum_changed")

def main():
    require(os.getuid()>0 and os.uname().nodename.split(".")[0]=="felicstudio","run_as_ubuntu_owner")
    before=baseline();flow_pid=pid();health()
    # Earlier two real canaries: compare exact accepted output bytes, no keys.
    for provider,(name,n,digest) in P5D_FILES.items():
        checksum(P5D/provider/name,n,digest)
    # Phase 5F.5 acceptance report must be produced by owner live canary only.
    report=safe_json(safe_read(APP/"accepted.json",20000))
    require(report.get("existing_infrastructure_unchanged") is True and report.get("worker_network")=="none" and report.get("generation_calls")==1 and report.get("browser_used") is False and report.get("service_restarted") is False,"flow_canary_not_accepted")
    saved=verify_result(OUT,report)
    manifest=safe_json(safe_read(OUT/"manifest.json",20000))
    require(manifest.get("asset")==report.get("asset") and manifest.get("provider_job_id")==RID and manifest.get("result")=="PASS" and manifest.get("full_decode_verified") is True,"flow_manifest_not_verified")
    rel=report.get("source_relative_path")
    require(isinstance(rel,str) and FILE_RE.fullmatch(rel),"flow_original_path_invalid")
    checksum(SOURCE/rel,report["asset"]["bytes"],report["asset"]["sha256"])
    require(before==baseline() and flow_pid==pid(),"infrastructure_baseline_changed")
    repo=Path(__file__).resolve().parents[1]
    proc=subprocess.run(["bash",str(repo/"metadata/scripts/metadata_host.sh"),"--preflight"],cwd=repo,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=60)
    require(proc.returncode==0,"accepted_stack_health_not_verified")
    print(json.dumps({"result":"PASS","mode":"phase6a-read-only","historical_native_originals_verified":3,
                      "flow_job_id":RID,"flow_saved_path":saved,"flow_asset":report["asset"],
                      "flow_source_sha256_verified":True,"gemini_original_verified":True,"openai_original_verified":True,
                      "existing_infrastructure_unchanged":True,"generation_calls":0,"new_services":0,
                      "production_dispatch_released":False},indent=2))
if __name__=="__main__":
    try:main()
    except (Exception,KeyboardInterrupt) as e:
        msg=str(e)
        print("BLOCKED:",msg if isinstance(e,Blocked) and msg.replace("_","").isalnum() and len(msg)<100 else "host_acceptance_incomplete")
        print("No changes made. Preserve all prior canary reports and originals.")
        raise SystemExit(1) from None
