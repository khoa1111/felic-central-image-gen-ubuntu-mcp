var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// auth.mjs
var encoder = new TextEncoder();
var json = /* @__PURE__ */ __name((data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers } }), "json");
var b64 = /* @__PURE__ */ __name((bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""), "b64");
var random = /* @__PURE__ */ __name(() => b64(crypto.getRandomValues(new Uint8Array(32))), "random");
var digest = /* @__PURE__ */ __name(async (s) => b64(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(s)))), "digest");
var now = /* @__PURE__ */ __name(() => Math.floor(Date.now() / 1e3), "now");
var escape = /* @__PURE__ */ __name((s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]), "escape");
var html = /* @__PURE__ */ __name((s, status = 200, referrerPolicy = "no-referrer", callbackOrigin = "") => new Response(s, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": referrerPolicy, "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src blob:; connect-src 'self'; form-action 'self'" + (callbackOrigin ? " " + callbackOrigin : "") + "; frame-ancestors 'none'" } }), "html");
async function sign(env, s) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(env.SIGNING_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64(new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(s))));
}
__name(sign, "sign");
async function token(env, payload) {
  const encoded = b64(encoder.encode(JSON.stringify(payload)));
  return encoded + "." + await sign(env, encoded);
}
__name(token, "token");
async function verify(env, t) {
  try {
    const [p, s, ...rest] = t.split(".");
    if (rest.length || !p || !s) return null;
    const expected = await sign(env, p);
    let diff = expected.length ^ s.length;
    for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ (s.charCodeAt(i) || 0);
    if (diff) return null;
    const data = JSON.parse(atob(p.replace(/-/g, "+").replace(/_/g, "/")));
    return data.exp > now() ? data : null;
  } catch {
    return null;
  }
}
__name(verify, "verify");
function allowedRedirect(s) {
  try {
    const u = new URL(s);
    if (u.username || u.password || u.search || u.hash) return false;
    if (u.origin === "https://chatgpt.com") return u.pathname === "/connector_platform_oauth_redirect" || /^\/connector\/oauth\/[A-Za-z0-9_-]+$/.test(u.pathname);
    return u.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname) && /^\/callback(?:\/[A-Za-z0-9_-]+)?$/.test(u.pathname);
  } catch {
    return false;
  }
}
__name(allowedRedirect, "allowedRedirect");
var longSecret = /* @__PURE__ */ __name((s) => typeof s === "string" && s.length >= 32, "longSecret");
function challenged(origin) {
  return json({ error: "unauthorized" }, 401, { "WWW-Authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp", scope="generate"` });
}
__name(challenged, "challenged");
var output = /* @__PURE__ */ __name((data, isError = false) => ({ content: [{ type: "text", text: JSON.stringify(data) }], ...isError ? { isError: true } : {} }), "output");
function validFileUrl(value) {
  try {
    const u = new URL(value);
    const h = u.hostname.toLowerCase();
    return u.protocol === "https:" && !u.username && !u.password && !u.port && !u.hash && (h === "files.oaiusercontent.com" || h.endsWith(".oaiusercontent.com") || h.endsWith(".openaiusercontent.com") || /^(?:oai(?:s|sdmntpr|sdm|usercontent)[a-z0-9-]*|sdmntpr[a-z0-9-]*)\.blob\.core\.windows\.net$/.test(h) || /^(?:oai(?:s|sdmntpr|sdm|usercontent)[a-z0-9-]*|sdmntpr[a-z0-9-]*)[a-z0-9.-]*\.amazonaws\.com$/.test(h));
  } catch {
    return false;
  }
}
__name(validFileUrl, "validFileUrl");
function imageMime(bytes) {
  if (bytes.length >= 8 && bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71 && bytes[4] === 13 && bytes[5] === 10 && bytes[6] === 26 && bytes[7] === 10) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "image/jpeg";
  if (bytes.length >= 12 && String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF" && String.fromCharCode(...bytes.subarray(8, 12)) === "WEBP") return "image/webp";
  return null;
}
__name(imageMime, "imageMime");
async function oauth(req, env, u) {
  const o = u.origin, p = u.pathname;
  if (p === "/.well-known/oauth-protected-resource" || p === "/.well-known/oauth-protected-resource/mcp") return json({ resource: o + "/mcp", authorization_servers: [o], scopes_supported: ["generate"], bearer_methods_supported: ["header"] });
  if (p === "/.well-known/oauth-authorization-server") return json({ issuer: o, authorization_endpoint: o + "/authorize", token_endpoint: o + "/token", registration_endpoint: o + "/register", response_types_supported: ["code"], grant_types_supported: ["authorization_code"], code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"], scopes_supported: ["generate"], authorization_response_iss_parameter_supported: true });
  if (p === "/register" && req.method === "POST") {
    const a = await req.json();
    if (!Array.isArray(a.redirect_uris) || !a.redirect_uris.length || !a.redirect_uris.every(allowedRedirect)) return json({ error: "invalid_redirect_uri" }, 400);
    return json({ client_id: "felic-chatgpt", redirect_uris: a.redirect_uris, token_endpoint_auth_method: "none", grant_types: ["authorization_code"], response_types: ["code"] }, 201);
  }
  if (p === "/authorize") {
    const a = req.method === "POST" ? Object.fromEntries(await req.formData()) : Object.fromEntries(u.searchParams);
    if (!allowedRedirect(a.redirect_uri) || a.client_id !== "felic-chatgpt" || a.response_type !== "code" || a.code_challenge_method !== "S256" || !/^[-_a-zA-Z0-9]{43}$/.test(a.code_challenge || "") || a.resource && a.resource !== o + "/mcp" || typeof a.state !== "string") return html("Invalid OAuth request", 400);
    if (req.method === "GET") {
      const entries = ["redirect_uri", "client_id", "response_type", "code_challenge_method", "code_challenge", "resource", "state", "scope"];
      return html(`<h1>Felic OpenAI MCP</h1><p>Authorize ChatGPT to use the studio OpenAI image-generation service. Enter the private owner access code.</p><form method="post">${entries.map((k) => `<input type="hidden" name="${k}" value="${escape(a[k] || "")}">`).join("")}<label>Owner access code <input type="password" name="owner" required autocomplete="current-password"></label><button>Authorize</button></form>`, 200, "same-origin", new URL(a.redirect_uri).origin);
    }
    if (req.method !== "POST" || req.headers.get("Origin") !== o || !longSecret(env.OWNER_ACCESS_CODE) || await digest(String(a.owner || "")) !== await digest(env.OWNER_ACCESS_CODE)) return html("Authorization denied", 403);
    const code = random();
    await env.DB.prepare("INSERT INTO codes VALUES (?,?,?,?,?)").bind(await digest(code), a.code_challenge, a.client_id, a.redirect_uri, now() + 300).run();
    const red = new URL(a.redirect_uri);
    red.searchParams.set("code", code);
    red.searchParams.set("state", a.state);
    red.searchParams.set("iss", o);
    return new Response(null, { status: 303, headers: { Location: red.href, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
  }
  if (p === "/token" && req.method === "POST") {
    const a = Object.fromEntries(await req.formData());
    if (a.grant_type !== "authorization_code" || a.client_id !== "felic-chatgpt" || !allowedRedirect(a.redirect_uri) || typeof a.code !== "string" || typeof a.code_verifier !== "string" || a.resource && a.resource !== o + "/mcp") return json({ error: "invalid_grant" }, 400);
    const hash = await digest(a.code);
    const row = await env.DB.prepare("DELETE FROM codes WHERE hash=? AND challenge=? AND client=? AND redirect=? AND expires>? RETURNING hash").bind(hash, await digest(a.code_verifier), a.client_id, a.redirect_uri, now()).first();
    if (!row) return json({ error: "invalid_grant" }, 400);
    return json({ access_token: await token(env, { kind: "access", aud: o + "/mcp", scope: "generate", exp: now() + 86400 * 7 }), token_type: "Bearer", expires_in: 86400 * 7, scope: "generate" });
  }
  return null;
}
__name(oauth, "oauth");

// worker.mjs
var MODELS = ["gpt-image-2.6-sunburst", "gpt-image-2.6-flare", "gpt-image-2.5-sunburst", "gpt-image-2.5-flare"];
var VERSIONS = ["2026-07-28", "2025-11-25", "2025-06-18", "2025-03-26"];
var MAX_REF = 2e7;
var MAX_TOTAL = 8e7;
var MAX_RESULT = 64e6;
var MAX_REFS = 14;
var TTL = 47 * 3600;
var MIME = { png: "image/png", jpeg: "image/jpeg", webp: "image/webp" };
var ro = { readOnlyHint: true, destructiveHint: false };
var paid = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true };
var fileSchema = { type: "object", properties: { download_url: { type: "string" }, file_id: { type: "string" }, mime_type: { type: "string" }, file_name: { type: "string" } }, required: ["download_url", "file_id"], additionalProperties: false };
var generation = { prompt: { type: "string", minLength: 1, maxLength: 32e3 }, model: { type: "string", enum: MODELS, default: MODELS[0] }, size: { type: "string", default: "3840x2160" }, quality: { type: "string", enum: ["low", "medium", "high", "xhigh", "max"], default: "max" }, complexity: { type: "string", enum: ["low", "medium", "high"], default: "high" }, background: { type: "string", enum: ["auto", "opaque", "transparent"], default: "opaque" }, output_format: { type: "string", enum: ["png", "jpeg", "webp"], default: "png" }, reference_ids: { type: "array", items: { type: "string" }, maxItems: 14 }, previous_request_id: { type: "string" }, approved_reservation_usd: { type: "number", exclusiveMinimum: 0 }, estimated_text_input_tokens: { type: "integer", minimum: 0 }, estimated_image_input_tokens: { type: "integer", minimum: 0 }, estimated_image_output_tokens: { type: "integer", minimum: 0 } };
var execution = { request_id: { type: "string", pattern: "^[a-zA-Z0-9_-]{8,100}$" }, quote_id: { type: "string" }, confirmed: { type: "boolean", const: true } };
var tool = /* @__PURE__ */ __name((name, description, properties = {}, required = [], annotations = ro, meta) => ({ name, description, inputSchema: { type: "object", properties, required, additionalProperties: false }, annotations, ...meta ? { _meta: meta } : {} }), "tool");
var tools = [tool("status", "Read actual cloud workspace configuration; no credentials returned."), tool("list_models", "List models accessible through the real OpenAI API."), tool("upload_references", "Stage 1\u20134 original attachments per call for reuse, no paid image generation. 20 MB each, 80 MB total per generation. IDs expire in 47 hours.", { images: { type: "array", items: fileSchema, minItems: 1, maxItems: 4 } }, ["images"], { readOnlyHint: false, destructiveHint: false }, { "openai/fileParams": ["images"] }), tool("estimate_cost", "Prepare immutable quote for one original image or edit. Price depends on provider token consumption; optional token forecasts yield an estimated USD amount. Reservation is not a hard provider billing cap. Obtain explicit user approval before execution.", generation, ["prompt", "approved_reservation_usd"], { readOnlyHint: false, destructiveHint: false }), ...["generate_image", "generate_with_reference", "edit_previous_image"].map((n) => tool(n, "Start one approved immutable quote. Returns stable request ID. Never automatically retry a failed or uncertain request.", execution, ["request_id", "quote_id", "confirmed"], paid)), tool("get_job_status", "Read recorded job and obtain fresh private viewer link; never submits another paid request.", { request_id: { type: "string" }, include_viewer: { type: "boolean", default: false } }, ["request_id"])];
var validId = /* @__PURE__ */ __name((id) => typeof id === "string" && /^[a-zA-Z0-9_-]{8,100}$/.test(id), "validId");
var day = /* @__PURE__ */ __name(() => new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10), "day");
var cfg = /* @__PURE__ */ __name((env) => ({ enabled: env.FELIC_MOCK_MODE === true && env.FELIC_PAID_ENABLED === "false", maxJobs: Number(env.FELIC_MAX_DAILY_JOBS || 10), maxMilli: Math.round(Number(env.FELIC_MAX_DAILY_RESERVATION_USD || 2) * 1e3) }), "cfg");
function validSize(s) {
  const m = /^(\d+)x(\d+)$/.exec(s);
  if (!m) return false;
  const w = +m[1], h = +m[2];
  return w % 16 === 0 && h % 16 === 0 && Math.max(w, h) <= 3840 && Math.max(w, h) / Math.min(w, h) <= 3 && w * h >= 655360 && w * h <= 8294400;
}
__name(validSize, "validSize");
function cost(a, b, c) {
  return [a, b, c].every((v) => Number.isSafeInteger(v) && v >= 0) ? (a * 5 + b * 8 + c * 30) / 1e6 : null;
}
__name(cost, "cost");
var authHeaders = /* @__PURE__ */ __name((env) => ({ Authorization: "Bearer " + env.OPENAI_API_KEY, "Content-Type": "application/json" }), "authHeaders");
async function bounded(response, limit) {
  const l = Number(response.headers.get("content-length") || 0);
  if (l > limit) {
    await response.body?.cancel();
    throw Error("Response exceeds configured limit");
  }
  const reader = response.body.getReader(), parts = [];
  let n = 0;
  try {
    for (; ; ) {
      const { done, value } = await reader.read();
      if (done) break;
      n += value.byteLength;
      if (n > limit) {
        await reader.cancel();
        throw Error("Response exceeds configured limit");
      }
      parts.push(value);
    }
    return new Uint8Array(await new Blob(parts).arrayBuffer());
  } finally {
    reader.releaseLock();
  }
}
__name(bounded, "bounded");
async function storeStream(bucket, key, response, limit) {
  const len = Number(response.headers.get("content-length") || 0);
  if (len > limit) {
    await response.body?.cancel();
    throw Error("Output exceeds storage limit");
  }
  const upload = await bucket.createMultipartUpload(key, { httpMetadata: { contentType: "application/json" } });
  const reader = response.body.getReader();
  let buf = new Uint8Array(5 * 1024 * 1024), used = 0, total = 0;
  const parts = [];
  try {
    for (; ; ) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) throw Error("Output exceeds storage limit");
      for (let i = 0; i < value.length; ) {
        const n = Math.min(buf.length - used, value.length - i);
        buf.set(value.subarray(i, i + n), used);
        used += n;
        i += n;
        if (used === buf.length) {
          parts.push(await upload.uploadPart(parts.length + 1, buf));
          buf = new Uint8Array(buf.length);
          used = 0;
        }
      }
    }
    if (used || !parts.length) parts.push(await upload.uploadPart(parts.length + 1, buf.subarray(0, used)));
    await upload.complete(parts);
    return total;
  } catch (e) {
    try {
      await reader.cancel();
      await upload.abort();
    } catch {
    }
    throw e;
  } finally {
    reader.releaseLock();
  }
}
__name(storeStream, "storeStream");
async function staging(env, origin, files) {
  if (!Array.isArray(files) || files.length < 1 || files.length > 4) throw Error("Upload 1\u20134 attachments");
  let total = 0;
  const refs = [];
  for (const file of files) {
    if (typeof file?.file_id !== "string" || !validFileUrl(file.download_url)) throw Error("Only attached ChatGPT image files accepted");
    const res = await env.FETCH(file.download_url, { redirect: "error", signal: AbortSignal.timeout(3e4) });
    if (!res.ok) throw Error("Attachment unavailable");
    const bytes = await bounded(res, Math.min(MAX_REF, MAX_TOTAL - total));
    const mime = imageMime(bytes);
    if (!mime || file.mime_type && file.mime_type !== mime) throw Error("Invalid image or MIME mismatch");
    total += bytes.length;
    const id = random();
    await env.IMAGES.put("refs/" + id, bytes, { httpMetadata: { contentType: mime } });
    const exp = now() + TTL;
    refs.push({ reference_id: await token(env, { kind: "reference", id, aud: origin + "/mcp", size: bytes.length, mime, exp }), bytes: bytes.length, mime_type: mime, expires_at: new Date(exp * 1e3).toISOString() });
  }
  return refs;
}
__name(staging, "staging");
async function normalize(env, origin, a) {
  const p = { prompt: a.prompt, model: a.model ?? MODELS[0], size: a.size ?? "3840x2160", quality: a.quality ?? "max", complexity: a.complexity ?? "high", background: a.background ?? "opaque", output_format: a.output_format ?? "png", n: 1 };
  if (typeof p.prompt !== "string" || !p.prompt.trim() || p.prompt.length > 32e3 || !MODELS.includes(p.model) || !validSize(p.size) || !["low", "medium", "high", "xhigh", "max"].includes(p.quality) || !["low", "medium", "high"].includes(p.complexity) || !["auto", "opaque", "transparent"].includes(p.background) || !Object.keys(MIME).includes(p.output_format) || p.background === "transparent" && p.output_format === "jpeg") throw Error("Invalid prompt, model, quality, format or native size. No automatic resizing.");
  const ids = a.reference_ids ?? [];
  if (!Array.isArray(ids) || ids.length > MAX_REFS || a.previous_request_id && ids.length) throw Error("Invalid reference count or mixed previous/reference inputs");
  let total = 0;
  const refs = [];
  for (const id of ids) {
    const r = await verify(env, id);
    if (r?.kind !== "reference" || r.aud !== origin + "/mcp" || !validId(r.id) || !Number.isSafeInteger(r.size) || r.size < 1 || r.size > MAX_REF || r.exp < now() + 600) throw Error("Reference ID invalid or near expiry");
    total += r.size;
    if (total > MAX_TOTAL) throw Error("References exceed 80 MB");
    const obj = await env.IMAGES.head("refs/" + r.id);
    if (!obj || obj.size !== r.size) throw Error("Reference missing or changed");
    refs.push({ kind: "reference", id: r.id, size: r.size, mime: r.mime, exp: r.exp });
  }
  if (a.previous_request_id) {
    if (!validId(a.previous_request_id)) throw Error("Invalid previous request");
    const j = await env.DB.prepare("SELECT * FROM cloud_jobs WHERE id=?").bind(a.previous_request_id).first();
    if (j?.status !== "response_saved") throw Error("Previous job does not have stored response");
    if (j.output_bytes > 32e6) throw Error("Previous stored response exceeds safe edit limit; download and reattach original");
    refs.push({ kind: "previous", id: j.id });
  }
  return { p, refs };
}
__name(normalize, "normalize");
async function jobResult(env, origin, j, includeViewer=false) {
  if (!j) return { status: "not_found" };
  const out = { simulated: true, paid_enabled: false, request_id: j.id, status: j.status, model: j.model, size: j.size, quality: j.quality, reservation_usd: j.reservation_milli / 1e3, openai_request_id: j.openai_request_id ?? null, output_bytes: j.output_bytes ?? null, actual_dimensions: null, actual_cost_usd: null };
  if (j.status === "response_saved") {
    const ticket = await token(env, { kind: "view", aud: origin + "/mcp", id: j.id, exp: now() + 3600 });
    if (includeViewer) out.viewer_url = origin + "/view/" + j.id + "?ticket=" + ticket;
    const manifest = await env.IMAGES.manifest(j.id);
    out.assets = manifest?.assets ?? [];
    out.contains_image = manifest?.contains_image === true;
    out.actual_dimensions = out.assets.map(x => ({width:x.width,height:x.height}));
    out.simulated = true;
    out.note = "Mock output saved as original bytes on isolated NAS target; no paid call. Request include_viewer for private viewer.";
  }
  if (j.error) out.error = j.error;
  return out;
}
__name(jobResult, "jobResult");
async function toolCall(env, origin, n, a) {
  if(env.EXTRA_TOOLS?.some(x=>x.name===n)) return env.EXTRA_CALL(n,a);
  if (n === "status") return { profile: env.FELIC_PROFILE, api_key_configured: false, paid_enabled: false, mock_generation_enabled: cfg(env).enabled, simulated: true, hosting: "ubuntu-node-mock", max_daily_jobs: cfg(env).maxJobs, max_daily_reservation_usd: cfg(env).maxMilli / 1e3, storage: "private local files + NAS outputs", queue: "SQLite durable queue" };
  if (n === "list_models") {
    const r = await env.FETCH("https://api.openai.com/v1/models", { headers: authHeaders(env), signal: AbortSignal.timeout(2e4), redirect: "error" });
    if (!r.ok) throw Error("OpenAI model listing HTTP " + r.status);
    const d = await r.json();
    return { simulated: true, model_count: d.data.length, available_models: d.data.map((x) => x.id).sort(), supported_image_models: MODELS, native_constraints: "3840 max edge, 16-pixel multiples, 3:1 maximum aspect ratio, 8294400 max pixels" };
  }
  if (n === "upload_references") return { references: await staging(env, origin, a.images), note: "Original attachment bytes preserved. No paid image generation." };
  if (n === "get_job_status") {
    if (!validId(a.request_id)) throw Error("Invalid request ID");
    return jobResult(env, origin, await env.DB.prepare("SELECT * FROM cloud_jobs WHERE id=?").bind(a.request_id).first(), a.include_viewer === true);
  }
  if (n === "estimate_cost") {
    const { p, refs } = await normalize(env, origin, a);
    const m = Math.ceil(Number(a.approved_reservation_usd) * 1e3);
    if (!Number.isSafeInteger(m) || m < 1 || m > cfg(env).maxMilli) throw Error("Reservation exceeds workspace ceiling");
    const estimate = cost(a.estimated_text_input_tokens, a.estimated_image_input_tokens, a.estimated_image_output_tokens);
    if (estimate !== null && estimate > m / 1e3) throw Error("Reservation below token-based estimate");
    const id = crypto.randomUUID(), exp = now() + 900;
    await env.DB.prepare("INSERT INTO quotes(id,body,reservation_milli,expires) VALUES(?,?,?,?)").bind(id, JSON.stringify({ p, refs, origin }), m, exp).run();
    return { simulated: true, paid_enabled: false, quote_id: id, model: p.model, size: p.size, quality: p.quality, references: refs.length, estimated_cost_usd: estimate, reservation_usd: m / 1e3, expires_at: new Date(exp * 1e3).toISOString(), pricing_url: "https://developers.openai.com/api/docs/guides/image-generation#cost-and-latency", note: "Reservation is not a hard billing cap. User must review official price before approving. No paid request yet." };
  }
  if (!["generate_image", "generate_with_reference", "edit_previous_image"].includes(n)) throw Error("Unknown tool");
  if (!validId(a.request_id) || !validId(a.quote_id) || a.confirmed !== true) throw Error("Stable request ID, quote ID and explicit approval are required");
  const existing = await env.DB.prepare("SELECT * FROM cloud_jobs WHERE id=?").bind(a.request_id).first();
  if (existing) return jobResult(env, origin, existing);
  const c = cfg(env);
  if (!c.enabled) throw Error("Paid image generation disabled");
  const q = await env.DB.prepare("SELECT * FROM quotes WHERE id=? AND expires>?").bind(a.quote_id, now()).first();
  if (!q) throw Error("Quote expired or missing");
  const body = JSON.parse(q.body);
  if (n === "generate_image" && body.refs.length || n === "generate_with_reference" && (!body.refs.length || body.refs.some((x) => x.kind !== "reference")) || n === "edit_previous_image" && (body.refs.length !== 1 || body.refs[0].kind !== "previous")) throw Error("Tool does not match immutable quote");
  const ins = await env.DB.prepare("INSERT OR IGNORE INTO cloud_jobs(id,quote_id,status,day,reservation_milli,model,size,quality,body,created) SELECT ?,?,?,?,?,?,?,?,?,? WHERE (SELECT count(*) FROM cloud_jobs WHERE day=?)<? AND COALESCE((SELECT sum(reservation_milli) FROM cloud_jobs WHERE day=?),0)+?<=?").bind(a.request_id, a.quote_id, "queued", day(), q.reservation_milli, body.p.model, body.p.size, body.p.quality, q.body, now(), day(), c.maxJobs, day(), q.reservation_milli, c.maxMilli).run();
  if (!ins.meta.changes) {
    const old = await env.DB.prepare("SELECT * FROM cloud_jobs WHERE id=?").bind(a.request_id).first();
    if (old) return jobResult(env, origin, old);
    throw Error("Daily reservation/job limit or quote already used");
  }
  try {
    await env.JOBS.send({ id: a.request_id });
  } catch {
    await env.DB.prepare("UPDATE cloud_jobs SET status='queue_failed',error='Queue dispatch outcome uncertain; do not retry automatically' WHERE id=? AND status='queued'").bind(a.request_id).run();
  }
  return jobResult(env, origin, await env.DB.prepare("SELECT * FROM cloud_jobs WHERE id=?").bind(a.request_id).first());
}
__name(toolCall, "toolCall");
async function consume(env, id) {
  if (!validId(id) || env.FELIC_MOCK_MODE !== true || env.FELIC_PAID_ENABLED !== "false") return;
  const claimed = await env.DB.prepare("UPDATE cloud_jobs SET status='running' WHERE id=? AND status='queued'").bind(id).run();
  if (!claimed.meta.changes) return;
  const j = await env.DB.prepare("SELECT * FROM cloud_jobs WHERE id=?").bind(id).first();
  const { p, refs, origin } = JSON.parse(j.body);
  let requestId = null;
  try {
    const images = [];
    for (const r of refs) {
      if (r.kind === "reference" && r.exp < now()) throw Error("Reference expired before job execution");
      const t = await token(env, { kind: r.kind === "reference" ? "source" : "previous", id: r.id, aud: origin + "/mcp", exp: now() + 600 });
      images.push({ image_url: origin + "/source/" + r.id + "?ticket=" + t });
    }
    const res = await env.FETCH("https://api.openai.com/v1/images/" + (images.length ? "edits" : "generations"), { method: "POST", headers: authHeaders(env), body: JSON.stringify({ ...p, ...images.length ? { images } : {} }), signal: AbortSignal.timeout(3e5), redirect: "error" });
    requestId = res.headers.get("x-request-id");
    if (!res.ok) {
      await res.body?.cancel();
      await env.DB.prepare("UPDATE cloud_jobs SET status='upstream_error',error=?,openai_request_id=? WHERE id=?").bind("OpenAI HTTP " + res.status, requestId, id).run();
      return;
    }
    const bytes = await storeStream(env.IMAGES, "results/" + id + ".json", res, MAX_RESULT);
    await env.DB.prepare("UPDATE cloud_jobs SET status='response_saved',output_bytes=?,openai_request_id=? WHERE id=?").bind(bytes, requestId, id).run();
  } catch {
    await env.DB.prepare("UPDATE cloud_jobs SET status='outcome_unknown',error='Request or storage interrupted; may have been billed. Do not retry automatically.',openai_request_id=? WHERE id=?").bind(requestId, id).run();
  }
}
__name(consume, "consume");
async function assets(req, env, u) {
  const origin = u.origin, id = u.pathname.split("/")[2], t = u.searchParams.get("ticket") || "", c = await verify(env, t);
  if (!validId(id) || c?.id !== id || c.aud !== origin + "/mcp") return json({ error: "Invalid or expired link" }, 403);
  if (u.pathname.startsWith("/source/")) {
    if (c.kind === "source") {
      const o = await env.IMAGES.get("refs/" + id);
      return o ? new Response(o.body, { headers: { "Content-Type": o.httpMetadata.contentType, "Cache-Control": "no-store" } }) : json({ error: "Not found" }, 404);
    }
    if (c.kind === "previous") {
      const o = await env.IMAGES.get("results/" + id + ".json");
      if (!o || o.size > 32e6) return json({ error: "Previous output unavailable or too large" }, 404);
      const j = await o.json(), b = j.data?.[0]?.b64_json;
      if (typeof b !== "string") return json({ error: "Original unavailable" }, 404);
      const bytes = Uint8Array.fromBase64(b), mime = imageMime(bytes);
      if (!mime || bytes.length > MAX_REF) return json({ error: "Unsupported original size or format" }, 400);
      return new Response(bytes, { headers: { "Content-Type": mime, "Cache-Control": "no-store" } });
    }
    return json({ error: "Invalid source ticket" }, 403);
  }
  if (c.kind !== "view") return json({ error: "Invalid viewer ticket" }, 403);
  if (u.pathname.startsWith("/raw/")) {
    const o = await env.IMAGES.get("results/" + id + ".json");
    return o ? new Response(o.body, { headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } }) : json({ error: "Not found" }, 404);
  }
  return html(`<meta name="viewport" content="width=device-width,initial-scale=1"><title>Felic OpenAI Original</title><style>body{font:16px system-ui;background:#141414;color:white;margin:24px}img{max-width:100%;height:auto}a{color:#9de4ff}pre{white-space:pre-wrap}</style><h1>Felic OpenAI Output</h1><p id="s">Loading original...</p><div id="out"></div><script>(async()=>{const r=await fetch('/raw/${id}?ticket=${t}');if(!r.ok)throw Error('Expired or missing');const j=await r.json();const b=j.data?.[0]?.b64_json;if(!b)throw Error('OpenAI response has no original image');const bytes=Uint8Array.fromBase64?Uint8Array.fromBase64(b):Uint8Array.from(atob(b),c=>c.charCodeAt(0));const mime=bytes[0]===137?'image/png':bytes[0]===255?'image/jpeg':'image/webp';const blob=new Blob([bytes],{type:mime});const url=URL.createObjectURL(blob);const img=document.createElement('img');img.src=url;await img.decode();const link=document.createElement('a');link.href=url;link.download='felic-${id}.'+(mime==='image/jpeg'?'jpg':mime.split('/')[1]);link.textContent='Download original';document.getElementById('out').append(link,document.createElement('br'),img);document.getElementById('s').textContent=img.naturalWidth+' \xD7 '+img.naturalHeight+' | '+bytes.length+' bytes | original, no recompression';if(j.usage){const p=document.createElement('pre');p.textContent=JSON.stringify(j.usage,null,2);document.getElementById('out').append(p);}})().catch(e=>document.getElementById('s').textContent=e.message)<\/script>`);
}
__name(assets, "assets");
async function handle(req, env) {
  const u = new URL(req.url), o = u.origin, p = u.pathname;
  if (p === "/health") return json({ status: "ok", profile: env.FELIC_PROFILE, configured: !!(env.OPENAI_API_KEY && longSecret(env.SIGNING_SECRET) && longSecret(env.OWNER_ACCESS_CODE)) });
  if (!env.OPENAI_API_KEY || !longSecret(env.SIGNING_SECRET) || !longSecret(env.OWNER_ACCESS_CODE)) return json({ error: "Service not configured" }, 503);
  const a = await oauth(req, env, u);
  if (a) return a;
  if (/^\/(view|raw|source)\//.test(p)) return assets(req, env, u);
  if (p !== "/mcp") return json({ error: "Not found" }, 404);
  const h = req.headers.get("Authorization") || "";
  const claims = h.startsWith("Bearer ") ? await verify(env, h.slice(7)) : null;
  if (claims?.kind !== "access" || claims.aud !== o + "/mcp" || claims.scope !== "generate") return challenged(o);
  if (req.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
  let m;
  try {
    m = await req.json();
  } catch {
    return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400);
  }
  if (m?.jsonrpc !== "2.0" || typeof m.method !== "string") return json({ jsonrpc: "2.0", id: m?.id ?? null, error: { code: -32600, message: "Invalid request" } }, 400);
  if (m.id === void 0) return new Response(null, { status: 202 });
  const info = { capabilities: { tools: { listChanged: false } }, serverInfo: { name: "felic-openai-mcp", version: "0.2.0" } };
  let result;
  switch (m.method) {
    case "server/discover":
      result = { ...info, supportedVersions: VERSIONS };
      break;
    case "initialize":
      result = { ...info, protocolVersion: VERSIONS.includes(m.params?.protocolVersion) ? m.params.protocolVersion : "2025-11-25" };
      break;
    case "ping":
      result = {};
      break;
    case "tools/list":
      result = { tools:[...tools,...(env.EXTRA_TOOLS||[])] };
      break;
    case "tools/call":
      try {
        result = output(await toolCall(env, o, m.params?.name, m.params?.arguments ?? {}));
      } catch (e) {
        result = output({ error: e.message }, true);
      }
      break;
    default:
      return json({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "Method not found" } }, 404);
  }
  return json({ jsonrpc: "2.0", id: m.id, result });
}
__name(handle, "handle");
var worker_default = { async fetch(req, env) {
  try {
    return await handle(req, env);
  } catch {
    return json({ error: "Request failed" }, 500);
  }
}, async queue(batch, env) {
  for (const message of batch.messages) {
    try {
      await consume(env, message.body.id);
      message.ack();
    } catch {
      message.ack();
    }
  }
} };
export {
  consume,
  cost,
  worker_default as default,
  toolCall,
  tools,
  validSize
};
// Adapted from verified deployed bundle; original source map unavailable.

export { token, normalize, imageMime };
