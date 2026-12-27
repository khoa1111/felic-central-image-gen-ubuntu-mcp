#!/usr/bin/env python3
"""Host-side mock acceptance only. No external requests, no image bytes or credentials in report."""
import base64, hashlib, http.client, json, os, sys, time, uuid
from pathlib import Path
from urllib.parse import urlencode, urlsplit, parse_qs

PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAD0lEQVR4nGNgYPgPRmAKABf2A/1+6zfzAAAAAElFTkSuQmCC")
DIGEST = hashlib.sha256(PNG).hexdigest()

def check(condition, step):
    if not condition:
        raise RuntimeError(step)

def read_env(path):
    values = {}
    for line in Path(path).read_text().splitlines():
        if not line or line.startswith("#"):
            continue
        key, value = line.split("=", 1)
        values[key] = value.strip('"')
    return values

def request(port, method, path, payload=None, headers=None):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=20)
    try:
        conn.request(method, path, body=payload, headers=headers or {})
        res = conn.getresponse()
        data = res.read(2_000_001)
        check(len(data) <= 2_000_000, "response too large")
        return res.status, dict(res.getheaders()), data
    finally:
        conn.close()

def run_provider(provider, port, env):
    origin = f"http://127.0.0.1:{port}"
    for _ in range(60):
        try:
            if request(port, "GET", "/health")[0] == 200:
                break
        except OSError:
            pass
        time.sleep(1)
    else:
        raise RuntimeError(provider + " health timeout")
    check(request(port, "POST", "/mcp", "{}")[0] == 401, "unauthenticated MCP rejected")
    code, _, body = request(port, "GET", "/.well-known/oauth-protected-resource/mcp")
    check(code == 200 and json.loads(body)["resource"] == origin + "/mcp", "OAuth canonical discovery")
    verifier = uuid.uuid4().hex + uuid.uuid4().hex
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    redirect = "http://127.0.0.1:9876/callback"
    form = {"client_id": "felic-chatgpt", "response_type": "code", "redirect_uri": redirect,
            "code_challenge_method": "S256", "code_challenge": challenge, "state": uuid.uuid4().hex,
            "owner": env[provider.upper() + "_MOCK_OWNER_CODE"]}
    status, headers, _ = request(port, "POST", "/authorize", urlencode(form),
                                 {"Origin": origin, "Content-Type": "application/x-www-form-urlencoded"})
    check(status == 303, "OAuth owner authorization")
    location = next(v for k, v in headers.items() if k.lower() == "location")
    query = parse_qs(urlsplit(location).query)
    check(query.get("state") == [form["state"]], "OAuth state")
    token_form = {"grant_type": "authorization_code", "client_id": "felic-chatgpt",
                  "redirect_uri": redirect, "code": query["code"][0], "code_verifier": verifier}
    status, _, body = request(port, "POST", "/token", urlencode(token_form),
                              {"Content-Type": "application/x-www-form-urlencoded"})
    check(status == 200, "OAuth token")
    token = json.loads(body)["access_token"]

    def rpc(method, params=None):
        status, _, data = request(port, "POST", "/mcp",
            json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}}),
            {"Authorization": "Bearer " + token, "Content-Type": "application/json"})
        check(status == 200, method + " HTTP")
        result = json.loads(data)["result"]
        return result

    def call(name, args=None, expect_error=False):
        result = rpc("tools/call", {"name": name, "arguments": args or {}})
        check(bool(result.get("isError")) == expect_error, name + " result")
        return json.loads(result["content"][0]["text"])

    status = call("status")
    check(status.get("paid_enabled") is False and status.get("simulated") is True, "mock-only gate")
    names = {t["name"] for t in rpc("tools/list")["tools"]}
    check({"list_projects", "stage_nas_references", "estimate_batch_cost", "generate_batch",
           "get_batch_status", "get_batch_manifest", "create_contact_sheet"} <= names, "batch tools")
    check(call("list_projects")["projects"] == ["demo"], "registered demo project only")
    check({"name": "fixture.png", "type": "image"} in call("list_project_assets", {"project_id": "demo"})["entries"],
          "NAS reference listing")
    call("stage_nas_references", {"project_id": "demo", "paths": ["../fixture.png"]}, True)
    opts = {"project_id": "demo", "paths": ["fixture.png"]}
    ref = call("stage_nas_references", opts)["references"][0]
    check(ref["sha256"] == DIGEST, "read-only reference SHA256")
    cache = call("stage_nas_references", opts)["references"][0]
    check(cache["cache_hit"] is True, "reference reuse")
    prefix = "phase4-" + uuid.uuid4().hex
    items = []
    for index in (1, 2):
        item = {"request_id": f"{prefix}-{index}", "prompt": "Synthetic mock acceptance fixture",
                "reference_ids": [ref["reference_id"]] if index == 1 else []}
        if provider == "openai":
            item.update(model="gpt-image-2.6-flare", size="3840x2160", quality="max",
                        approved_reservation_usd=0.5)
        else:
            item.update(resolution="4K", aspect_ratio="21:9")
        items.append(item)
    q = call("estimate_batch_cost", {"project_id": "demo", "items": items})
    args = {"quote_id": q["quote_id"], "batch_request_id": prefix, "confirmed": True}
    call("generate_batch", {**args, "confirmed": False}, True)
    for _ in range(2):
        result = call("generate_batch", args)
        check(result["total"] == 2 and result["simulated"] is True, "idempotent mock batch")
    ids = {"batch_request_id": prefix}
    for _ in range(60):
        result = call("get_batch_status", ids)
        if result["complete"]:
            break
        time.sleep(1)
    check(result["complete"] and result["counts"] == {"response_saved": 2}, "all mock jobs saved")
    root = Path(env["FELIC_PHASE3_OUTPUT"]).resolve()
    batchdir = root / "demo" / provider / prefix
    manifest = call("get_batch_manifest", ids)
    def verify_file(path, expected, digest):
        file = Path(path)
        check(file == expected and file.resolve() == expected, "exact isolated output path")
        data = file.read_bytes()
        check(hashlib.sha256(data).hexdigest() == digest, "host file checksum")
        return data
    check(len(manifest["jobs"]) == 2, "manifest job count")
    for item, job in zip(items, manifest["jobs"]):
        check(job["request_id"] == item["request_id"] and len(job["assets"]) == 1, "manifest asset")
        asset = job["assets"][0]
        check(asset["width"] == asset["height"] == 2 and asset["sha256"] == DIGEST, "synthetic image dimensions")
        verify_file(asset["host_path"], batchdir / item["request_id"] / "original-01.png", DIGEST)
    saved = verify_file(manifest["manifest_path"], batchdir / "batch-manifest.json", manifest["sha256"])
    check(json.loads(saved)["total"] == 2, "saved manifest")
    sheet = call("create_contact_sheet", ids)
    check(sheet["assets_included"] == 2, "contact sheet count")
    check(verify_file(sheet["preview_path"], batchdir / "contact-sheet.jpg", sheet["sha256"]).startswith(b"\xff\xd8"),
          "saved JPEG contact sheet")
    print(json.dumps({"provider": provider, "result": "PASS", "simulated": True, "paid_enabled": False,
                     "jobs": 2, "image_dimensions": "2x2 mock only", "batch_id": prefix,
                     "manifest_path": manifest["manifest_path"], "contact_sheet_path": sheet["preview_path"],
                     "host_original_sha256": DIGEST}), flush=True)

if __name__ == "__main__":
    try:
        env = read_env(sys.argv[1])
        for provider, port in (("gemini", 18781), ("openai", 18782)):
            run_provider(provider, port, env)
        print("MOCK HTTP + NAS acceptance PASS (4 synthetic images; zero paid calls).")
    except Exception as exc:
        # Do not print response bodies, owner codes or token-bearing URLs.
        print("ACCEPTANCE FAILED: " + (str(exc) if type(exc) is RuntimeError else type(exc).__name__),
              file=sys.stderr)
        sys.exit(1)
