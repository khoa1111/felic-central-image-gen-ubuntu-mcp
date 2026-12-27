# Phase 5B.2A — secure connectivity offline development checkpoint

**27 Dec 2026 ICT — implemented and locally tested under the approved offline scope.** Phase 4 and Phase 5B.1 host acceptance remain intact. No actual Ubuntu deployment, credential access/provisioning, real provider calls, paid image generation, Cloudflare/tunnel/connector changes, firewall changes, or shared database changes. The new code is a separate, fail-closed connectivity preview, not an active production MCP replacement.

## Scope and architecture

New files only for connectivity runtime: `connectivity/`, `compose.phase5b2a.yaml`, `Dockerfile.phase5b2a`. The original `runtime/`, `production/`, both accepted Compose files, both accepted Dockerfiles, and existing `package.json` are byte-for-byte unchanged. The existing NAS-first Gemini/OpenAI MCP workflow and direct-to-disk output remain available in the accepted Phase 5B.1 offline stack; no data mount is needed for this metadata-only preview.

The proposed offline topology has four roles:

- Gemini and OpenAI diagnostic gateways, localhost 18981 and 18982, separate IPv4 NAT ingress bridge and admission network.
- Admission worker, only the admission and dispatch internal networks; no published host port. Requires local operator bearer token. It accepts only the fixed catalog operation, no image jobs, arbitrary destination, proxy, MCP tools or reference uploads. Independent shared provider rate gate: 6 attempts/minute and 1 in-flight, in-memory, process-local. The gateway also has a per-process gate; the dispatcher independently repeats the shared gate. Rate limit resets at process restart, and is not a production billing limit.
- Dispatcher, only dispatch internal network; no published host port, no external egress bridge, no provider credentials. Requires a different internal bearer token. Accepts only an exact provider catalog intent. Only fixture dispatch is instantiated at startup. The dormant real transport and provider credential loader are code-locked; changing configuration cannot enable them.
- Diagnostic gateway exposes `GET /health` (safe flags) and authenticated `POST /diagnostics/catalog` with no body. The internal worker/dispatcher have only fixed `POST /catalog/openai` and `POST /catalog/gemini` with no body, plus safe health. No public provider-MCP route. HTTP layer rejects all other methods/paths, body, query, upgrade, or malformed bearer. Each hop reconstructs finite safe response fields, does not forward arbitrary headers/body, and does not log errors/raw tokens.

The template is **not approved to run on Ubuntu**. Only the local loopback tests and static topology checks were performed. Docker isolation is not established by static config alone. Gateway ingress bridge can provide ordinary outbound access to the gateway process; gateway implementation uses only a fixed internal peer. The worker and dispatcher are configured with internal-only networks. Actual network reachability and egress must be verified on the host in a later approved release. No changes to the existing two stacks.

## Exact outbound metadata allowlist

| Provider | Method and exact destination | Credential mechanism (future release only) |
|---|---|---|
| OpenAI | GET https://api.openai.com/v1/models | bearer key |
| Gemini | GET https://generativelanguage.googleapis.com/v1beta/models | x-goog-api-key |

The list-models API contracts were checked against the [OpenAI official reference](https://developers.openai.com/api/reference/resources/models/methods/list) and [Gemini official reference](https://ai.google.dev/api/models). This is documentation verification, not confirmation of banked API access or billing. No actual account metadata request was made.

No query, unknown URL, redirect, extra path, alternate host/scheme/port, generation, image edit, file upload, or generic proxy is in scope. A single catalog page gives an indication of known model names only: `present`, `not_listed`, or `indeterminate` if missing from a possibly incomplete page. No automatic pagination, raw provider model names, descriptions, account details or response headers are returned. Catalog data never proves actual image production entitlement, real native resolution or price. Synthetic metadata results are explicitly `simulated=true`, `credential_configured=false`, `paid_enabled=false`, `live_network=false`, `generation_entitlement_verified=false`, `price_verified=false`.

## Security and failure controls

- `policy.mjs`: exact string-match route/method, strict finite provider and intent; no caller URL or body; startup flags fail closed, rejects provider-key and TLS/proxy override environment variable presence.
- `dispatcher.mjs`: fixture-only transport, 15-second total timeout, 1 MiB streamed metadata cap, JSON content-type and UTF-8/shape validation. Redirects, 401/403, 429, other non-200, malformed data and transport failure become finite sanitized codes; no raw bodies, no retries or fallback. Only known model IDs are reconstructed. Local tests block any real HTTPS and non-loopback fetch.
- `https-transport.mjs`: dormant code with exact endpoint, GET, no caller headers/body, no redirect-following, fixed origin and server name, TLS 1.2+ with bundled trusted roots/certificate and hostname verification, one connection, deadline via AbortSignal, no forward proxy agent. IPv4-only DNS policy rejects non-public/reserved/private results and mixed public/private results; no IPv6 fallback. Real socket, actual DNS/TLS and response behavior **untested** because `METADATA_LIVE_RELEASED=false`. A future reviewed release must integrate the real metadata loader/transport with the bounded response validator and independently enforce egress. This is not yet a complete live metadata client.
- `secrets.mjs`: Linux owner-only directory mode 0700, regular owner-only file mode 0400/0600, one link, fixed basenames, maximum 4 KiB, ASCII format, pinned directory descriptor via /proc/self/fd and no-follow file open; rejects symlinks/hardlinks, permissions and changed file metadata. Constant-time fixed-length bearer comparison. Separate operator/internal tokens; only the worker and dispatcher see their required shared internal token. No actual key provided; tests create ephemeral random diagnostic tokens. Real provider file loading is independently code-locked and no provider secret mount is accepted in the fixture. Memory erasure of JS strings is not guaranteed. Never log or inspect secrets.
- `budget-preview.mjs`: separately tested SQLite prototype, **not called by any runnable service**. Atomic combined and provider-only milli-USD/job ceilings at admission and current accounting-day claim; immutable ID/payload SHA, policy fingerprint, cancellation and unknown outcome retain conservative reservations, interrupted simulated claims cannot replay. Only accepts `approved_for_live=false`; no actual billing or generation code. It is a prospective integration pattern, not a production ledger or proven provider hard cap. Future Phase 5C must integrate shared accounting across provider queues and verify per-job quote, day-boundary, concurrency and recovery before any paid traffic.

## Test evidence

Run from repo root:

```bash
npm run test:all
node --test connectivity/test/*.test.mjs
python3 connectivity/test/check_topology.py
python3 production/scripts/test_acceptance_local.py
```

- 30/30 previously accepted automated tests passed again (15 Phase 4 mock + 15 Phase 5A).
- 16/16 new offline tests passed: both catalog routes, all paid methods denied, malformed/unknown intentions, public-IP policy, fake provider-specific headers, redirect/error/malformed/size/timeout, no response secret leakage, secure local file reading and auth, rate gate, four loopback HTTP server roles, atomic total/provider budget and interrupted state. No actual provider endpoint accessed.
- Static Compose network/port/secret-mount/role/flags check passed (requires PyYAML); Node syntax checks passed.
- Exact Phase 5B.1 acceptance harness re-passed with three local Node processes: eight synthetic originals and two simulated interruptions, references/cache and direct-to-disk SHA-256 preserved. Temporary local filesystem, not actual NAS in this retest; prior actual host evidence remains in [Phase 5B.1 report](PHASE5B1_ACCEPTANCE.md).
- Docker build/runtime, actual Ubuntu DNS/egress boundaries, TLS, PAM/SMB team access and provider metadata access still pending. No live keys, operations, or paid calls; no new containers on actual host.

## Proposed Phase 5B.2B — separate approval required

Do not deploy the preview or rerun accepted installers. First build a separate reviewed metadata-only release with an explicit enablement gate distinct from paid generation. Before running anything, verify documented metadata operation billing/access and review actual egress topology; if it might incur cost or cannot be isolated safely, stop.

Proposed (not provisioned, ports/permissions/UID subject to host read-only preflight):

| Item | Proposed Phase 5B.2B |
|---|---|
| Compose project | felic-ai-phase5b2b-metadata (new release) |
| Loopback diagnostics | 127.0.0.1:18981 (Gemini), 127.0.0.1:18982 (OpenAI) |
| Private worker/dispatch | Separate internal networks; no host ports for worker or dispatcher |
| Data root | /SSD-02/Felic-AI-Production/phase5b2b-metadata |
| Local-only tokens | new operator and internal subdirs, mode 0700/token 0400 or 0600 |
| Provider keys | separate provider-secrets subdir, mode 0700, files openai.key / gemini.key mode 0400 or 0600, mounted read-only only into dispatcher at /run/felic-provider-secrets |
| NAS | no mount for metadata probe; accepted Phase 5B.1 remains available |
| Resource proposal | 4 services × 256 MiB / 0.5 CPU; 1 GiB / 2 CPU total; recheck before actual deployment |
| Egress | dedicated dispatcher only; finite GET API endpoints; private worker no external network |

The egress bridge/policy for the real dispatcher is not built yet. Application URL/DNS/TLS validation alone is not a network-level barrier against arbitrary outbound traffic from a compromised dispatcher. Review enforceable dedicated network egress and verify it on Ubuntu; do not change shared host firewall/routing without separate approval. If no safe design is feasible with the existing infrastructure, report the blocker before deploying. No shared Redis/PostgreSQL/Cloudflared/Flow, Phase 4/5B.1 network, credentials or data changes.

In 5B.2B, local credentials should be newly scoped by provider and never shared with ChatGPT. A separate approval is required before creating/storing real keys or making real metadata requests. Provide secure local-only handoff; never place values in CLI arguments, process env, log output, Git, Docker image or unprotected Compose files. Rotate using a new mode-0600 file in the same protected directory, atomic rename and explicit dispatcher-only reload/restart after verifying permissions; revoke superseded key at provider after verification. No credential manipulation in this checkpoint. Key values never reported. Do not copy active Cloudflare credentials.

Only after metadata checks, documented pricing/capability review, and explicit paid budget sign-off may Phase 5C implement and execute a bounded image smoke test (one per provider, fixed reservation/model/quality/size, stable IDs, no automatic retry, exact output/checksum and usage evidence). Cloudflare cutover is a separate later gate.
