# Felic Central Image Gen — Ubuntu MCP

**Phase 5A offline production-staging code prepared and tested (27 Dec 2026 ICT). Phase 4 Ubuntu mock acceptance PASS based on host operator terminal report. No paid provider traffic. Not a production release.** A shared Ubuntu-hosted image generation system for Felic Studio, with distinct Gemini and OpenAI MCP gateways, common worker/runtime, isolated SQLite ledgers, project-based local output, and batch orchestration.

## Phase 5A — production-shaped staging (not deployed)

See [Phase 5A implementation and acceptance gates](docs/PHASE5A_REPORT.md). A separate `production/` runtime and `compose.phase5a.yaml` implement provider wire protocols (binary OpenAI edit references, Gemini Files API), local snapshots, immutable reservations, admission/dispatch guardrails and metadata-only MCP tools. The server is hard-locked to fixture dispatch; no environment variable can activate paid or real HTTPS operations. Do not deploy or attach provider credentials yet. Root `compose.yaml` and Phase 4 runtime remain unchanged.

Run `npm run test:all` for both the 15 original mock and 15 new staging integration tests.

## Run offline tests

Node.js 24 and ImageMagick `montage` (DejaVu Sans font for contact sheets) are needed. Run `npm test`. No npm packages or provider credentials required. The tests use a synthetic 2x2 PNG, not generated 4K images. The dedicated ingress network repair passed host acceptance; see [Phase 4 acceptance](docs/PHASE4_ACCEPTANCE.md).

## Layout

- `runtime/adapters/`: ported provider Workers, reproducible via `runtime/scripts/port_adapters.py`.
- `runtime/batch.mjs`: provider-scoped immutable batch quotes, atomic reservation/submit, registered reference staging/cache, status, manifest and contact sheet.
- `runtime/storage.mjs`: original image byte extraction, metadata, project/batch output paths.
- `runtime/`: shared mock-only runtime, per-provider SQLite WAL and MCP gateways.
- `upstream/gemini/`: verified tracked source snapshot at original Git commit; no new upstream deployment.
- `upstream/openai/`: recovered Personal Worker deployed bundle and observed Cloudflare configuration, no secrets. Business Worker excluded. Upstream files are backup/reference, never used to deploy.
- `docs/`: historical Phase 2 report and current Phase 3 report.
- `compose.yaml`, `.env.example`, `projects.example.json`: isolated mock Ubuntu deployment template, no production credentials.

## Workflow

1. Admin registers a project ID and a relative directory under the dedicated read-only reference mount in `projects.json`. No entire NAS access by default.
2. `list_projects`, `list_project_assets`, `stage_nas_references` (1–4 reference files per call; reuse signed IDs).
3. `estimate_batch_cost` (immutable provider-specific quote, up to 50 entries subject to configured mock limits).
4. Confirm the quote, `generate_batch` with stable batch_request_id. Atomic submission of all jobs or none.
5. `get_batch_status`, `get_batch_manifest`, `create_contact_sheet` on demand. Metadata only; no image byte return by default. Original files remain in project/provider/batch/request directories.

## Ubuntu mock deployment

For the partially deployed stack after the missing published-port error, update the checkout and run `bash runtime/scripts/resume_mock.sh` as the same normal user. Do not re-run the one-time installer. For a fresh host only, use `bash runtime/scripts/deploy_mock.sh --deploy`. See [Phase 4 deployment and scoped rollback](docs/PHASE4_DEPLOYMENT.md). The installer generates mock credentials locally and checks existing container baseline, OAuth, batch and direct NAS storage. The mock gateway repair and HTTP/NAS acceptance passed on Ubuntu as reported by the host operator. Do not rerun the installer on the accepted stack.

## Deployment gates

DO NOT expose or enable paid operations. The accepted Phase 4 worker remains mock-only. Phase 5A provider serializers are exercised with offline fixtures; its actual live HTTPS dispatch is code-locked. Do not run upstream Wrangler deployment files. Read `docs/PHASE3_REPORT.md` before testing on Ubuntu; real provider transport, production provider budgets, full-resolution NAS/SMB checks, cutover and production acceptance remain pending. Existing Redis/PostgreSQL/Cloudflared and Felic Flow MCP are untouched.
