# Felic Central Image Gen — Ubuntu MCP

**Phase 4 mock deployment prepared (27 Dec 2026 ICT). Ubuntu execution pending; no paid provider traffic. Not a production release.** A shared Ubuntu-hosted image generation system for Felic Studio, with distinct Gemini and OpenAI MCP gateways, common worker/runtime, isolated SQLite ledgers, project-based local output, and batch orchestration.

## Run offline tests

Node.js 24 and ImageMagick `montage` (DejaVu Sans font for contact sheets) are needed. Run `npm test`. No npm packages or provider credentials required. The tests use a synthetic 2x2 PNG, not generated 4K images. Docker Compose is prepared but has not run on Ubuntu.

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

On the audited Ubuntu host only, with a clean checkout and existing GitHub authorization, run `bash runtime/scripts/deploy_mock.sh --deploy` as the normal user. See [Phase 4 deployment and scoped rollback](docs/PHASE4_DEPLOYMENT.md). The installer generates mock credentials locally and checks existing container baseline, OAuth, batch and direct NAS storage. Actual Ubuntu execution remains pending.

## Deployment gates

DO NOT expose or enable paid operations. The worker only supports mock mode and has no real provider transport. Do not run upstream Wrangler deployment files. Read `docs/PHASE3_REPORT.md` before testing on Ubuntu; direct NAS permissions, Docker networking, real provider transport, production Gemini budget, cutover and final acceptance remain pending. Existing Redis/PostgreSQL/Cloudflared and Felic Flow MCP are untouched.
