# Felic OpenAI MCP Cloud — Recovery V1
**Audit date:** 27 December 2026 (ICT / UTC+7)  
**Scope:** Personal Worker only. Business Worker excluded.  
**Method:** Authenticated Cloudflare Dashboard in the user's Microsoft Edge browser; previously saved Library text used for the source. Read-only inspection.

## Executive summary
Recovered the complete active bundled JavaScript and directly observed live production runtime configuration, all three bindings, schema-only D1 metadata, Queue consumer settings and R2 access/lifecycle policy. This is sufficient evidence to begin designing an isolated migration; it is not the original source project or a migration-ready deployable Ubuntu application. Do not deploy this archive to Cloudflare.

## Deployment
| Item | Observed |
|---|---|
| Worker | felic-openai-mcp-personal |
| Environment | Production |
| Active version | 703bcb08-cbba-48ee-9f7e-0fba87689d18 |
| Traffic | 100%; Ready |
| Deployment | Manual via Wrangler |
| Created | 2026-12-26 15:05:42 UTC / 22:05:42 ICT |
| Prior visible version | fe6b5d8b, Dec 26 14:57:56 UTC |
| Public Worker endpoint | https://felic-openai-mcp-personal.khoa1111.workers.dev/ |
| Custom domains / Routes | None shown |
| Compatibility date | 2026-12-26 |
| Compatibility flags | None shown; empty input visually verified |
| Placement | Default |
| Cache | Disabled |
| Observability | Logs, Traces, Issues disabled; sampling fields disabled at 100%; no export destinations |
| Cron / email triggers | None configured |
| Queue trigger | felic-openai-mcp-personal-jobs |
| Git repository connection | No connected repository shown in Builds; only connection choices |

## Source provenance and validation
The Library file Pasted text(5).txt (libfile_309490901a6c8191af53c008d162201f) was read completely. It contains the deployed bundled worker.js, with original module markers auth.mjs and worker.mjs. The saved text was normalized to LF and trailing newline preserved. The result is 32,099 ASCII bytes, 440 content lines plus final empty line (editor displays Ln 441 Col 1). Browser clipboard copy of the active version produced the same normalized character count and FNV-1a 32-bit fingerprint **5b14b662**, independently compared with the Library text. The file tree contains only worker.js; the sourceMappingURL comment references worker.js.map, but that file and original modules are not accessible from the deployed editor. The deployed code itself is not rewritten. Quick Edit shows one editor diagnostic, not investigated or repaired.

The bundle contains OAuth handling, signed tokens, MCP tooling, quote/reservation logic, image generation/editing, queue processing and storage logic. Runtime bindings are referenced via env. The day helper computes dates using UTC+7. Quotes and cloud_jobs store reserved amounts in integer milli-USD, and the daily job admission query checks count plus summed reservations atomically in a single INSERT OR IGNORE statement. Preserve these semantics during migration. The recovered code was not run against production or paid endpoints.

## Runtime configuration
| Variable | Value |
|---|---|
| FELIC_PROFILE | personal |
| FELIC_PAID_ENABLED | true |
| FELIC_MAX_DAILY_JOBS | 100 |
| FELIC_MAX_DAILY_RESERVATION_USD | 20 |
Secrets (names only): OPENAI_API_KEY, OWNER_ACCESS_CODE, SIGNING_SECRET. Each was listed as Secret / Value encrypted. No secret values retrieved or copied. The included env.example mirrors observed non-secret production values; switch paid-enabled to false for staging before any execution.

## Resource bindings
| Type | Binding | Resource |
|---|---|---|
| D1 | DB | felic-openai-mcp-personal; ID 7f9feac6-42ef-469e-b615-c759c5f1c0e3 |
| R2 | IMAGES | felic-openai-mcp-personal-images |
| Queue | JOBS | felic-openai-mcp-personal-jobs; ID 09d30945fc064e9aaad340142edd3a23 |
No other production resource bindings appeared.

## D1
Exactly the requested sqlite_master SELECT was executed once. It returned five schema objects: cloud_jobs_day index, _cf_KV internal table, cloud_jobs, codes and quotes. No explicit triggers or views returned. Application DDL is in d1-schema.sql, with Cloudflare-managed internal DDL separated into d1-cloudflare-internal.sql. The former orders tables before the index for new isolated SQLite initialization. No data rows, job history, OAuth codes or database export retrieved. The dashboard query result is the source of truth for current schema; original migration history was not recovered.

## Queue
Queue created Dec 26, 2026; Active. Worker producer binding JOBS and HTTP Push listed; consumer is the same personal Worker. Batch size 1; max wait 1 second; max retries 0; retry delay 0 seconds; delivery delay 0 seconds; retention 86,400 seconds. Max consumer concurrency field is blank with 'auto (recommended)' placeholder; no numeric cap. Dead-letter Queue is blank. Consumer configuration was opened only to read values, then canceled without saving. No message contents accessed. See queue.json.

## R2
Created Dec 26, 2026; APAC; Standard class; Public Access Disabled, no custom domain, public development URL disabled. No CORS policy. Only lifecycle rule shown is enabled Default Multipart Abort Rule, no prefix, abort uploads after seven days. No bucket lock/retention rules, no configured object-expiration rule shown. Data access logs, local uploads and Basin Catalog disabled; event notifications require a Workers Paid plan; on-demand migration shows Enable. No existing images were downloaded, moved or deleted. See r2.json.

## Migration considerations (recommendations, not recovered configuration)
- Keep the personal and business systems isolated; do not change the Business Worker.
- Preserve API contract and OAuth/security behavior, signed token lifetime and audience checks; use dedicated per-instance secrets from secure storage and HTTPS.
- Replace D1 with isolated persistent SQLite; initialize from recovered app schema and explicitly configure WAL, busy timeout, backups, transactional concurrency and crash handling after testing. Do not blindly copy the Cloudflare-managed _cf_KV table.
- Replace Queue with durable job scheduling and single-message dispatch semantics. Maintain no automatic paid retries until explicit idempotency and failure recovery are verified; preserve request IDs, quote uniqueness and atomic quota reservations. Test concurrent requests and crash recovery with stubs, not real paid generation.
- Replace R2 with isolated NAS storage adapter, with atomic writes, path validation, MIME checks, bounded reference handling, restricted permissions, and signed access to the equivalent result/reference objects. Do not expose generated assets publicly or assume lifecycle deletion.
- Run paid-disabled staging first, with mock OpenAI HTTP endpoints and synthetic records; tests should cover OAuth/PKCE, limit enforcement, idempotency, queue state transitions, failure handling, reference/result storage access and restart behavior.
- Establish backup, monitoring, rollback, and test acceptance before cutover. No production changes performed during this audit.

## Archive provenance
- worker.js: recovered Library text, LF-normalized, verified against live editor fingerprint.
- d1-schema.sql and d1-cloudflare-internal.sql: directly recovered SQL definitions with statement terminators and reordered application DDL.
- d1-schema-query.sql: user-provided authorized query.
- queue.json and r2.json: transcribed directly from live dashboard settings into structured JSON; not original Cloudflare export files.
- env.example: template transcribed from production variables, secret names only.
- wrangler.toml: reconstructed from verified dashboard settings; no_bundle is a reconstruction choice to preserve bundled source; resource-level settings retained in JSON. Not validated against a particular Wrangler CLI version and not used to deploy.
- MISSING_AND_UNVERIFIED.md: explicit gap list.
- SHA256SUMS.txt: local integrity manifest.

## Safety record
No Worker modification, save, restart, deletion or redeployment. No D1 mutations; only the authorized schema query. No Queue/R2 settings modified. No paid API calls. No secret values read. No Business Worker accessed during this audit.
