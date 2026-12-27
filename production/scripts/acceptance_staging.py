#!/usr/bin/env python3
"""Phase 5B.1 host acceptance; HTTP only to loopback and synthetic data only."""
import base64
import hashlib
import http.client
import json
import sys
import time
import uuid
from pathlib import Path
from urllib.parse import urlencode, urlsplit, parse_qs

PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAD0lEQVR4nGNgYPgPRmAKABf2A/1+6zfzAAAAAElFTkSuQmCC")
DIGEST = hashlib.sha256(PNG).hexdigest()
PROVIDERS = (("gemini", 18881), ("openai", 18882))

def check(condition, step):
    if not condition:
        raise RuntimeError(step)

def read_env(path):
    result = {}
    for line in Path(path).read_text().splitlines():
        if line and not line.startswith("#"):
            key, sep, value = line.partition("=")
            check(sep and key not in result, "staging env syntax")
            result[key] = value.strip('"')
    check(not {"OPENAI_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY"} & set(result), "no real provider key")
    return result

def request(port, method, path, body=None, headers=None):
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
    try:
        c.request(method, path, body=body, headers=headers or {})
        r = c.getresponse()
        data = r.read(2_000_001)
        check(len(data) <= 2_000_000, "bounded metadata response")
        return r.status, {k.lower(): v for k, v in r.getheaders()}, data
    finally:
        c.close()

def connect(provider, port, env):
    origin = f"http://127.0.0.1:{port}"
    for _ in range(60):
        try:
            status, _, b = request(port, "GET", "/health")
            if status == 200:
                health = json.loads(b)
                check(health["mode"] == "production-staging" and health["paid_enabled"] is False and health["live_network_enabled"] is False, "offline health gate")
                break
        except OSError:
            pass
        time.sleep(1)
    else:
        raise RuntimeError(provider + " staging health timeout")
    check(request(port, "POST", "/mcp", "{}")[0] == 401, "unauthenticated MCP rejected")
    code, _, body = request(port, "GET", "/.well-known/oauth-protected-resource/mcp")
    check(code == 200 and json.loads(body)["resource"] == origin+"/mcp", "canonical OAuth discovery")
    verifier = uuid.uuid4().hex + uuid.uuid4().hex
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    redirect = "http://127.0.0.1:9876/callback"
    form = {"client_id":"felic-chatgpt","response_type":"code","redirect_uri":redirect,"code_challenge_method":"S256","code_challenge":challenge,"state":uuid.uuid4().hex,"owner":env[provider.upper()+"_STAGING_OWNER_CODE"]}
    status, headers, _ = request(port, "POST", "/authorize", urlencode(form), {"Origin":origin,"Content-Type":"application/x-www-form-urlencoded"})
    check(status == 303, "OAuth authorize")
    location = urlsplit(headers["location"])
    check(location.scheme == "http" and location.netloc == "127.0.0.1:9876" and location.path == "/callback", "OAuth callback destination")
    query = parse_qs(location.query)
    check(query["state"] == [form["state"]], "OAuth state")
    token_form = urlencode({"grant_type":"authorization_code","client_id":"felic-chatgpt","redirect_uri":redirect,"code":query["code"][0],"code_verifier":verifier})
    hdr = {"Content-Type":"application/x-www-form-urlencoded"}
    status, _, body = request(port, "POST", "/token", token_form, hdr)
    check(status == 200, "OAuth PKCE exchange")
    token = json.loads(body)["access_token"]
    check(request(port, "POST", "/token", token_form, hdr)[0] == 400, "authorization code replay denied")

    def rpc(method, params=None):
        status, _, data = request(port, "POST", "/mcp", json.dumps({"jsonrpc":"2.0","id":1,"method":method,"params":params or {}}), {"Authorization":"Bearer "+token,"Content-Type":"application/json"})
        check(status == 200, method+" HTTP")
        check(PNG.hex().encode() not in data and base64.b64encode(PNG) not in data, "no original image bytes in MCP metadata")
        return json.loads(data)["result"]

    def call(name, args=None, expect_error=False):
        r = rpc("tools/call", {"name":name,"arguments":args or {}})
        check(bool(r.get("isError")) == expect_error, name+" result")
        return json.loads(r["content"][0]["text"])

    status = call("status")
    check(status["provider"] == provider and status["mode"] == "production-staging" and status["transport"] == "offline-fixture" and status["simulated"] is True and all(status[k] is False for k in ("paid_enabled","api_key_configured","production_network_enabled","live_transport_released","price_verified")), "actual staging status gate")
    models = call("list_models")
    check(models["account_access_verified"] is False and models["price_verified"] is False, "catalog not live account")
    tools = rpc("tools/list")["tools"]
    names = set(t["name"] for t in tools)
    check(len(names) == len(tools) == 16 and {"stage_nas_references","estimate_batch_cost","generate_batch","get_batch_status","get_batch_manifest","get_job_status","edit_previous_image","create_contact_sheet"} <= names, "16 staging tools")
    return call

def prefix(kind):
    return "phase5b1-"+kind+"-"+uuid.uuid4().hex

def item(provider, ident, **extra):
    return {"request_id":ident,"prompt":"Synthetic local acceptance only","approved_reservation_usd":0.025,
            **({"model":"gpt-image-2.6-flare","size":"3840x2160","quality":"max"} if provider=="openai" else {"resolution":"4K","aspect_ratio":"21:9"}),**extra}

def wait_batch(call, batch_id, expected_counts):
    for _ in range(120):
        result = call("get_batch_status", {"batch_request_id":batch_id})
        if result["complete"]:
            check(result["counts"] == expected_counts, "unexpected terminal batch counts")
            return result
        time.sleep(.25)
    raise RuntimeError("batch completion timeout")

def verify_file(path, expected, digest):
    p = Path(path)
    check(p == expected and p.resolve() == expected and p.is_file() and not p.is_symlink(), "isolated canonical output file path")
    data = p.read_bytes()
    check(hashlib.sha256(data).hexdigest() == digest, "host output SHA-256")
    return data

def verify_asset(root, provider, batch, job):
    check(job["status"] == "response_saved" and job["contains_image"] is True and job["native_output_verified"] is False, "synthetic saved output status")
    check(job["actual_cost_usd"] is None and len(job["assets"]) == 1, "no fabricated real cost or output count")
    asset = job["assets"][0]
    check(asset["width"] == asset["height"] == 2 and asset["mime_type"] == "image/png" and asset["sha256"] == DIGEST and asset["bytes"] == len(PNG), "synthetic original metadata")
    expected = root/"demo"/provider/batch/job["request_id"]/"original-01.png"
    check(verify_file(asset["host_path"], expected, DIGEST) == PNG, "exact original fixture bytes on host")
    return {"request_id":job["request_id"],"path":str(expected),"sha256":DIGEST}

def stage(call):
    return call("stage_nas_references", {"project_id":"demo","paths":["fixture.png"]})["references"][0]

def initial(provider, port, env, root):
    call = connect(provider,port,env)
    check(call("list_projects")["projects"] == ["demo"], "dedicated demo project")
    listing = call("list_project_assets", {"project_id":"demo"})["entries"]
    check(listing == [{"name":"fixture.png","type":"image"}], "reference listing excludes symlinks")
    for path in ("../outside.png","escape.png","/etc/passwd","linkdir/fixture.png"):
        call("stage_nas_references", {"project_id":"demo","paths":[path]}, True)
    ref = stage(call)
    check(ref["sha256"] == DIGEST and ref["bytes"] == len(PNG), "reference snapshot checksum")
    cached = stage(call)
    check(cached["cache_hit"] is True and cached["reference_id"] == ref["reference_id"], "reference cache reuse")
    bad = item(provider,prefix("invalid"),**({"size":"4096x4096"} if provider=="openai" else {"resolution":"8K"}))
    call("estimate_batch_cost", {"project_id":"demo","items":[bad]}, True)
    batch = prefix("initial")
    items = [item(provider,batch+"-1",reference_ids=[ref["reference_id"]]), item(provider,batch+"-2")]
    quote = call("estimate_batch_cost", {"project_id":"demo","items":items})
    check(quote["reservation_usd"]==0.05 and quote["estimated_actual_cost_usd"] is None and quote["price_verified"] is False and quote["paid_enabled"] is False, "immutable offline reservation")
    args = {"quote_id":quote["quote_id"],"batch_request_id":batch,"confirmed":True}
    call("generate_batch",{**args,"confirmed":False},True)
    for _ in range(2):
        admitted=call("generate_batch",args)
        check(admitted["total"]==2 and admitted["simulated"] is True, "idempotent admission")
    wait_batch(call,batch,{"response_saved":2})
    manifest=call("get_batch_manifest",{"batch_request_id":batch})
    check(len(manifest["jobs"])==2,"manifest count")
    originals=[verify_asset(root,provider,batch,j) for j in manifest["jobs"]]
    batchdir=root/"demo"/provider/batch
    saved=verify_file(manifest["manifest_path"],batchdir/"batch-manifest.json",manifest["sha256"])
    check(json.loads(saved)["total"]==2,"saved batch manifest")
    sheet=call("create_contact_sheet",{"batch_request_id":batch})
    check(sheet["assets_included"]==2 and verify_file(sheet["preview_path"],batchdir/"contact-sheet.jpg",sheet["sha256"]).startswith(b"\xff\xd8"),"saved contact sheet")
    report={"provider":provider,"result":"PASS","phase":"initial","batch_request_id":batch,"quote_id":quote["quote_id"],"reference_id":ref["reference_id"],"originals":originals,"manifest_path":manifest["manifest_path"],"manifest_sha256":manifest["sha256"],"contact_sheet_path":sheet["preview_path"],"contact_sheet_sha256":sheet["sha256"],"image_dimensions":"2x2 synthetic","paid_enabled":False}
    print(json.dumps(report),flush=True)
    return report

def recovered(provider,port,env,root,initial_record,seed):
    call=connect(provider,port,env)
    old=initial_record["batch_request_id"]
    old_status=call("generate_batch",{"quote_id":initial_record["quote_id"],"batch_request_id":old,"confirmed":True})
    check(old_status["complete"] and old_status["counts"]=={"response_saved":2},"original completed batch persisted without re-dispatch")
    for original in initial_record["originals"]:
        status=call("get_job_status",{"request_id":original["request_id"]})
        check(verify_asset(root,provider,old,status)==original,"completed original persisted")
    olddir=root/"demo"/provider/old
    verify_file(initial_record["manifest_path"],olddir/"batch-manifest.json",initial_record["manifest_sha256"])
    verify_file(initial_record["contact_sheet_path"],olddir/"contact-sheet.jpg",initial_record["contact_sheet_sha256"])
    reused=stage(call)
    check(reused["cache_hit"] is True and reused["reference_id"]==initial_record["reference_id"],"reference ID/cache persisted after restart")
    batch=seed["batch_request_id"]
    wait_batch(call,batch,{"response_saved":1,"outcome_unknown":1})
    claimed=call("get_job_status",{"request_id":seed["claimed_request_id"]})
    check(claimed["status"]=="outcome_unknown" and claimed["error"]=="interrupted_after_claim" and claimed["provider_request_id"] is None and "assets" not in claimed,"interrupted fixture not replayed")
    check(not (root/"demo"/provider/batch/seed["claimed_request_id"]).exists(),"interrupted fixture has no output")
    queued=call("get_job_status",{"request_id":seed["queued_request_id"]})
    original=verify_asset(root,provider,batch,queued)
    recovered_manifest=call("get_batch_manifest",{"batch_request_id":batch})
    verify_file(recovered_manifest["manifest_path"],root/"demo"/provider/batch/"batch-manifest.json",recovered_manifest["sha256"])
    edit=prefix("previous")
    previous=item(provider,edit+"-job",previous_request_id=initial_record["originals"][0]["request_id"])
    q=call("estimate_cost",{"project_id":"demo","item":previous})
    call("edit_previous_image",{"quote_id":q["quote_id"],"batch_request_id":edit,"confirmed":True})
    wait_batch(call,edit,{"response_saved":1})
    edit_original=verify_asset(root,provider,edit,call("get_job_status",{"request_id":previous["request_id"]}))
    check(call("get_job_status",{"request_id":seed["claimed_request_id"]})["status"]=="outcome_unknown","no delayed interrupted replay")
    report={"provider":provider,"result":"PASS","phase":"restart","prior_originals_persisted":2,"reference_cache_persisted":True,"queued_fixture_resumed":original,"interrupted_fixture":"outcome_unknown/no replay (simulated claimed row)","previous_edit_after_restart":edit_original,"recovery_manifest_path":recovered_manifest["manifest_path"],"paid_enabled":False}
    print(json.dumps(report),flush=True)
    return report

def main():
    mode,envpath,reportdir=sys.argv[1:]
    env=read_env(envpath); root=Path(env["FELIC_PHASE5A_OUTPUT"])
    check(root.is_absolute() and root.resolve()==root,"canonical host output root")
    reportdir=Path(reportdir)
    if mode=="initial":
        records=[initial(p,port,env,root) for p,port in PROVIDERS]
        (reportdir/"initial.json").write_text(json.dumps(records,indent=2))
        print("Initial staging OAuth + HTTP + NAS acceptance PASS (four synthetic originals).")
    elif mode=="restart":
        records={x["provider"]:x for x in json.loads((reportdir/"initial.json").read_text())}
        seed=json.loads((reportdir/"recovery-seed.json").read_text())
        check(seed["kind"]=="phase5b1-recovery-fixture" and seed["paid_enabled"] is False and seed["provider_calls"]==0,"offline recovery fixture report")
        seeds={x["provider"]:x for x in seed["providers"]}
        results=[recovered(p,port,env,root,records[p],seeds[p]) for p,port in PROVIDERS]
        (reportdir/"restart.json").write_text(json.dumps(results,indent=2))
        print("Staging restart + queue recovery PASS (eight synthetic originals total, two simulated interruptions, zero paid calls).")
    else:
        raise RuntimeError("use initial or restart")

if __name__=="__main__":
    try:
        main()
    except Exception as exc:
        # Errors include only fixed step names or exception types, not keys, URLs or payloads.
        print("STAGING ACCEPTANCE FAILED: "+(str(exc) if type(exc) is RuntimeError else type(exc).__name__),file=sys.stderr)
        sys.exit(1)
