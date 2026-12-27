# Felic Gemini MCP — Workers Free prototype

A dependency-free, single-owner remote MCP bridge for Nano Banana 3. No local GPU/server, no paid Workers plan, no queues or workflow service, no external identity provider. A private R2 bucket holds raw Google responses; the viewer decodes and downloads original images in the user's browser. A small D1 database stores OAuth single-use codes, and job status.

## Deployment (requires authenticated Cloudflare and Google accounts)
1. Keep Workers Free. R2 requires activation and has metered overage, even while Workers is Free. Do not activate R2 if spending authorization is unavailable. Configure a spending limit if supported; no guarantee of a hard $0 bill.
2. Install Node.js and run `npm install` then `npx wrangler login` (official package registry).
3. Run `npx wrangler d1 create felic-gemini-mcp` and place its returned database ID in wrangler.toml. Create a private R2 bucket `npx wrangler r2 bucket create felic-gemini-images`. In Cloudflare dashboard set lifecycle expiration of objects under results/ to 7 days. Do not enable public bucket access. Clean old D1 job/code records periodically manually if desired.
4. Run `npx wrangler d1 execute felic-gemini-mcp --remote --file=schema.sql`.
5. Run `npx wrangler deploy`, then configure secrets: `npx wrangler secret put GEMINI_API_KEY`, `npx wrangler secret put SIGNING_SECRET`, `npx wrangler secret put OWNER_ACCESS_CODE`. Generate two separate high-entropy random secrets using `openssl rand -hex 32` on your machine; store locally in password manager. Never put secret values in Git, chat, or URL. Gemini API key requires its own paid Google project; use a restricted key.
6. Confirm /health reports configured:true. In ChatGPT Plugins > Add custom MCP server, use the actual https://...workers.dev/mcp URL and OAuth. The OAuth server supports dynamic public client registration and PKCE; exact ChatGPT callback paths only. Enter owner access code only on the worker's HTTPS authorization form. Access tokens expire after 7 days; reconnect to reauthorize. Rotate SIGNING_SECRET to revoke tokens.
7. Test discovery and estimate_cost first. Then run ONE authorized 1K test with a unique request ID and check the returned viewer. The remaining live tests are 2K, 4K, Free-plan CPU/memory, ChatGPT OAuth compatibility, and retrieval. Do not enable 8K until measured successful under free limits.

## Defaults and limitations
- One image per call, maximum configured resolution 4K, no MCP-local daily image or spending cap. Google Gemini project quotas and billing controls apply; input and reasoning cost extra. Uncertain requests retain their request IDs to prevent duplicate submissions.
- A 16 MiB raw response cap means some high-resolution generations could fail after Google has charged. CPU time is only 10 ms on Workers Free, and payload buffering may exceed it. No guaranteed 4K stability. R2 lifecycle is 7 days; storage and operation usage now scale with actual volume. R2 metered billing remains possible.
- Synchronous generation, no automatic retries; a stable request ID prevents duplicate submission. If client disconnects or upstream times out, the recorded status may remain reserved/outcome_unknown; use get_job_status and do NOT blindly repeat. Viewer page may report no image even if a raw response was stored. One-hour signed viewer URL is a bearer link: share only with authorized recipients.
- v0.1 tools: list_models, estimate_cost, generate_image, get_job_status. Text-to-image only. Editing/uploading references, asynchronous jobs, previews inline in ChatGPT, 8K, multi-user auth, and permanent Nextcloud archiving are NOT implemented. This custom OAuth implementation needs live compatibility/security validation before production. Tests use in-memory SQLite and mock Gemini/R2, no external charges.
- Run `npm test` (Node.js 22.13+ with node:sqlite).


For automated deployment see [GITHUB_SETUP.md](GITHUB_SETUP.md).


## v0.2 image editing
- edit_image: one ChatGPT-uploaded reference; generate_with_reference: up to four references (uploads and prior request IDs); edit_previous_image: prior request ID. Supports PNG/JPEG/WebP, 4 MiB each and 8 MiB total. Reference input estimated at $0.00168 each; cost estimates use $0.002 each. Uploaded references use host-provided temporary URLs restricted to approved file hosts; no arbitrary URLs. Existing output storage and limits retained. Live paid edit and real 4K reference payload compatibility require validation; Workers Free CPU limits may require compressed reference copies. No automatic retry after uncertain paid request.

## v0.3 high capacity references (Workers Free)
- Up to **14 reference images** per generation, **20,000,000 bytes each** and **80,000,000 bytes combined**, following the current Nano Banana 3 reference count limit. These are server guardrails, not a guarantee of provider quality or host upload acceptance.
- `upload_references` prepares 1–4 uploaded or prior reference images per call; use one per call for large sources to minimize Workers Free CPU/timeout risk. It uses the Gemini Files API resumable upload and returns signed reference IDs, usable for up to 47 hours (Google deletes files after 48 hours). No extra R2 reference storage or paid generation occurs at upload time.
- `generate_with_reference` accepts ordered `reference_ids` together with up to four new uploads/prior IDs total; place all files into reference IDs first if precise ordering matters. Do not exceed 14 combined or 80 MB. `edit_image` and `edit_previous_image` remain available. Existing prior outputs are still limited by the original response cap and may require additional decoding CPU; upload prior outputs separately if needed.
- Known-length source bytes stream through FixedLengthStream; a missing/unreliable Content-Length uses a bounded single-file buffer. The bridge validates magic bytes, approved host URLs, and signed Gemini file IDs; it never includes raw references in the generation JSON. Only Google Files API URIs are sent. Each upload may use three external subrequests, and a staging batch limits work. An interrupted upload may leave a temporary file that expires automatically.
- Cloudflare Workers Free, existing OAuth, daily guardrails (subsequently removed in v0.3.1) and output retention remain unchanged. Local mock tests cover 71 MB across 14 images, streaming uploads, reference reuse and 80 MB/count rejection. Production paid inference and large ChatGPT file transfers require end-to-end testing; no paid generation is performed by verification. Tool schemas may need a refresh or reconnect in ChatGPT to expose the new tool and limits.

### v0.3.1 — Provider-managed quota

Removed the local daily spend and image count gates; legacy environment variables are ignored. Gemini project quotas and billing controls now determine provider usage. The D1 jobs table and idempotency checks remain intact; historical blocked or uncertain jobs are not automatically retried. `list_models` reports `local_daily_limits` with null values. Technical limits, OAuth, reference handling, output retention and cost estimation are unchanged.
