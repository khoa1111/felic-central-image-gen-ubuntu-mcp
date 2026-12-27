# Phase 2 — Technical report and acceptance gates

## Verified recovery baseline
Recovered OpenAI personal Worker active deployed bundle, production configuration and D1/Queue/R2 observed settings. The 11 entries in supplied SHA256SUMS verified; original tests and unbundled modules remain missing. Gemini Git commit snapshot verified all 11 blobs. Upstream sources are preserved separately and unmodified. No cloud database rows, queue messages, R2 images, secrets, or Business Worker migrated. No GitHub writes because target private repo was previously inaccessible (404). Package is a local/recoverable development checkpoint, not the original full Git history.

## Port completed in mock-only scope

| Area | Implemented | Remaining verification |
|---|---|---|
| MCP transport | Native Node HTTP bridge, separate gateways, fixed canonical origins, OAuth endpoints and original tools | ChatGPT plugin and real HTTPS/OAuth cutover not tested |
| Auth | Original PKCE, allowed redirect rules, signed access/reference/viewer tokens; separate per-provider signing/owner secrets | Secret provisioning, TLS and production threat review |
| OpenAI | Original quote/reservation/idempotency logic and original queue consumer adapted to SQLite; 100 jobs/20 USD simulated ceiling retained | Actual provider transport and real model/account access not tested |
| Gemini | Existing tools and reference handling, async persistent job reservation with atomic simulated count/budget check | New production caps require explicit approval; illustrative mock-only 20 jobs/2 USD, costs exclude actual provider input/reasoning variability |
| Job recovery | Shared manager process with separate DBs; row = durable outbox, atomic queued->running claim, recovery marks formerly running outcome_unknown (no auto retry); queued can survive restart | Need real crash/power-loss/load tests, exclusive worker lock confirmed on Docker and reconciliation runbook |
| Storage | Private raw response JSON/refs kept in per-provider data folder; original PNG/JPEG/WebP bytes decoded to isolated mock output folder with dimensions/size/SHA256 and manifest. No resampling or recompression. Default job status metadata, viewer optional. | Actual 4K files, format corner cases, large payloads, NAS permissions/atomicity/disk reserve tested on real host later. Only synthetic PNG end-to-end fixture tested; dimensions parsed from image header, not full decode. |
| Security | Mock transport has no network fallback; real mode denied. Internal Docker network, local-only gateway ports, no Redis/PostgreSQL access, no Docker socket, no cloud tunnel. Storage path segments restricted; dedicated directories required. | Live attachment allowlist, direct NAS reference roots and path race threat review, auth throttling and request/retention controls before production |
| Workflow | Existing single submit/status; mock persistent jobs and metadata-only response | Batch quotes/submits, direct NAS reference registration/cache, contact sheet, production output project naming (Phase 3) |

## Two providers, one worker, independent ledgers
Gemini and OpenAI gateways would bind localhost 18781/18782. Shared worker owns separate SQLite WAL databases to avoid colliding OAuth codes, job IDs, reservation ledgers, and different provider schemas. No shared external DB or cache. One scheduler per provider, at most one in-flight job per provider, intended single worker replica guarded with flock. Both databases on `/SSD-02`, output on an isolated disk1 folder. Existing Redis/PostgreSQL/Cloudflared, Flow MCP and all other service configuration unchanged.

## Status semantics and intentional decisions
- A saved raw response can contain no image: status remains upstream-compatible `response_saved`, but `contains_image=false`, empty assets. Never infer generated dimensions from requested native size.
- Mock status always reports `paid_enabled=false` and `simulated=true`; provider execution is hard-disabled, including no network fallback. Mock quote/reservation figures are simulations, not actual cost/billing. Recovered upstream config has paid-enabled true and is only backup data.
- OpenAI returns stable IDs, uses the recovered immutable quote and atomic reservations. Gemini preserves old stable request IDs but now returns queued instead of waiting synchronously; `get_job_status` supplies completion. Gemini reference upload remains provider-shaped but mocked; previous-image use and signed ID checked.
- Existing Gemini output cap remains 16 MiB and OpenAI response cap 64 MB; do not imply all native 4K provider responses fit until validated. OpenAI native size constraints unchanged (max edge 3840 etc.).
- SQLite is the durable queue; a separate Redis queue is not required. A claimed interruption never automatically becomes queued. A crash between raw/asset writes and status update may leave orphaned files and `outcome_unknown`; future reconciliation required. No automatically repeated paid calls.
- Output is mapped to an isolated host path, not a chosen project folder yet; do not mix synthetic test assets with client work. No NAS paths were actually written on Ubuntu. Existing viewer route preserved as opt-in; not exposed to public tunnel.
- Original production data, old requests, signed tokens and references are not imported. Historical fallback and cutover reconciliation required later.

## Test evidence
- New Phase 2 automated test suite **9/9 PASS**: local three-process HTTP gateway/worker, both OAuth/PKCE flows and replay refusal, both job pipelines and original image hash/bytes, OpenAI immutable quote and reference+previous edits, Gemini reusable refs and queued restart, mock caps, uncertain/running recovery, storage traversal and real-mode denial, empty response not reported as image.
- Gemini source regression suite **6/6 PASS** (mocked provider).
- Both upstream manifests verified. Compose YAML static assertions, JavaScript syntax and read-only preflight shell syntax pass.
- No Docker binary available in development workspace; actual image build, flock availability in image (Dockerfile explicitly checks), localhost published port behavior on internal bridge and NAS read/write not validated.
- No paid call, no real provider model access, no real 4K test. Every simulated provider result uses a synthetic valid 2x2 PNG fixture. The live transport is deliberately not implemented: later phase needs authorized provider credentials provisioned locally, outbound allowlist, explicit separate budget approval and end-to-end tests.

## Gated next steps
1. Separate approval to run read-only live Ubuntu preflight and then launch the mock stack (no existing container modifications). Verify host ports and mount root, owner UID/GID, permissions, remaining disk and all unrelated services.
2. Phase 3: implement immutable batch quote/approval and per-item confirmation/selection; batch manifest/status, direct authorized project reference roots/cache and contact sheets, safe metadata defaults. Avoid creating unsupported claims about native output based on mock.
3. Implement guarded actual OpenAI/Gemini transports and full approval enforcement with no automatic retries. Configure Gemini production budget explicitly; validate actual API/model native support and credentials in secure host config, not in artifact. Inspect real response size and storage edge cases. Keep paid disabled until a separately approved test budget.
4. Acceptance test: backup/recovery, auth and correct public origin, no duplicate spending, real NAS integrity, cloud route safety, existing services baseline. Only then provision tunnel and cutover plugin; retain old Cloudflare deployments/rollback.

## Deployment note
`compose.yaml` is for mock-only use after approval; the mock stack must not be exposed to the public internet. `runtime/scripts/preflight.sh` is read-only. Proposed directories are `/SSD-02/Felic-AI-Production/phase2-mock/data` and `/mnt/disk1/FS/FS - Shooting/_Felic AI Production/phase2-mock`. Create them with explicitly verified non-root UID/GID, permissions 0700, and fresh development-only owner/signing secrets. Never copy real API keys into the mock configuration. Run tests using Node 24 `npm test`; Docker config and actual NAS acceptance must be verified on Felic server before any live change. Do not use upstream deploy workflows or Wrangler config to redeploy.
