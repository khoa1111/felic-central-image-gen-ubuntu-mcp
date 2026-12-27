# Phase 5B.2B owner handoff + Phase 5C combined budget preview

27 Dec 2026 ICT. Owner approved the next metadata-only phase and continuous implementation within the confirmed scope. Still **no paid generation or production cutover**. Actual account metadata and pricing/entitlement remain pending. Existing Phase 4 and Phase 5B.1 sources, compose, data and original guard image are unchanged.

## One local action (credentials are never routed through ChatGPT)

The accepted Ubuntu image/guard already exists. Do not repeat the guard installer. Obtain **fresh** keys from the appropriate authorized OpenAI project and [Google AI Studio API keys](https://aistudio.google.com/api-keys). Keep the existing Cloudflare keys untouched. Use the appropriate project; restrict permissions to model metadata read where supported. Do not grant unrelated permissions merely for convenience. A later paid release will use a separate approved credential/configuration scope.

On the Ubuntu host as the normal owner in an interactive terminal, update the existing clean repository and provision file-only keys:

```bash
cd ~/felic-central-image-gen-ubuntu-mcp && git pull --ff-only && bash metadata/scripts/local_metadata_handoff.sh --provision
```

Each missing key is prompted once with echo disabled; no secrets in shell history, env, logs, Git, MCP calls, or report JSON. The helper validates both accepted guard reports, exact private owner directories and immutable guard ID marker before prompting. Existing private key **contents are never read or overwritten**. Secret files are created mode 0600, atomically without replacement. If a prior attempt marker exists, it stops before prompting. Never paste key values into chat. No provider requests in this command.

If and only if the owner has verified the metadata-only requests are not billable under both actual provider accounts, combine provisioning and the two one-attempt probes using this **alternative** command instead of the above:

```bash
cd ~/felic-central-image-gen-ubuntu-mcp && git pull --ff-only && bash metadata/scripts/local_metadata_handoff.sh --provision-and-probe --confirm-metadata-only-no-charge
```

It reuses the tested immutable guard image and original guarded probe script, not a new image. It verifies the repository checksum, read-only preflight checks, and stops on any failed probe. No paid image calls or uploads. Official provider list-model documentation describes metadata GET operations; no account-specific zero-charge guarantee established. If no-charge status is uncertain, provision only. If one provider is attempted and the second is not, review the safe report; do NOT rerun the compound command or delete either attempt marker. Only each unattempted provider can later receive its explicitly scoped one-shot probe. Existing key files are not read by the provisioning helper. The original probe alone reads only the chosen provider key after its namespace guard. The Server MCP cannot mount these host secret directories. Owner should share only safe status JSON or footer, never the credential.

## Isolated Phase 5C development

New `phase5c/combined-queue.mjs` is a production-shaped **offline preview**, separate from accepted gateway/worker code. The user-confirmed direction is one central system, distinct provider gateways, common durable accounting, local storage, metadata-only tool responses. The preview integrates aggregate budgeting into the actual fixture queue's quote, submit and claim path, rather than the earlier disconnected simulator:

- One new SQLite WAL/FULL synchronous ledger, on a local disk for a future host release (do not use SMB/NAS for SQLite). Separate provider queues/tables in the same database. One BEGIN IMMEDIATE transaction checks per-provider and shared day reservation + job limits and inserts all jobs of a batch or none.
- Both provider queues must use an identical full policy fingerprint; opening an existing preview database with a different policy fails closed. Integer milli-USD reservations; synthetic example caps in tests only, not approved real spending or guaranteed provider costs.
- Global request and batch IDs across providers; quote ID is one-use; quote operation and policy bound; exact batch replay is idempotent. Cancelled jobs retain admitted reservations, as do uncertain claims for the dispatch date. Current dispatch day includes prior-day queued work and both providers; excess jobs terminally blocked.
- Crash simulations keep a claimed job `outcome_unknown`; no retry. No live network dispatcher, real keys or paid mode; the only wire is the existing offline fixture adapter. Sample saved image is 2x2 synthetic.
- Derived from the accepted Phase 5A queue to keep it unchanged. This duplicates queue source temporarily and needs consolidation after validation. The queue module is not wired to an HTTP gateway or Compose deployment yet. Current process recovery assumes single worker ownership per provider (as in accepted stack); production needs enforced worker ownership, cross-process concurrency and kill/restart testing, file migration/backup/restore, live provider adapter review, verified price catalogue and upload charge accounting. SQLite limits local reservations, not an upstream billing guarantee.

## Verification

- Regression: 30 runtime/Phase 5A tests, 16 connectivity tests, 9 metadata tests, 10 recovery tests; all 65 PASS.
- New: 4 combined queue tests and 4 local credential helper tests; all 8 PASS. Total 73 automated tests; topology/host-scope static checks PASS. No real provider requests.
- Actual Ubuntu Felic Server MCP **isolated Docker build-time test PASS**, job `32ad811044f92ca78186058fe6cd4c92`, 4/4 combined queue tests as nonroot node, no Docker runtime service/port/host mount, broker RUN network disabled; build metadata resolution used the base image. Base image digest `sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202`. Image `felic-mcp-phase5c-budget-check-b7635156930bbb75:latest`, ID `sha256:60cd5bd7216f7bddb1c9069956a10b42e96857cdb7af6fe2b2f4f248a88a4052`, retained. Not an always-on deployment. Reproducible build requires explicit minimal source-only context containing only `phase5c/combined-queue.mjs`, `phase5c/test/combined.test.mjs`, `phase5a.policy.example.json`, `production/{catalog,local-storage,wire,fixture-wire}.mjs`, `runtime/{mock-provider,storage}.mjs` and `phase5c/Dockerfile.verify` as Dockerfile. Do not use full host checkout, keys, NAS folders or existing Docker services as the build context.
- Before the build, Server MCP reported both accepted stacks up, Redis healthy, Cloudflared running. The host operator's previous guard-only acceptance reported exact unchanged IDs/states/start times/listeners, but this isolated build's read-only Docker status is not an independent full host baseline or actual NAS acceptance.

## Next gates

Complete owner-local credentials and metadata-only result. Review account-entitled models and official pricing, reference transfer and metered upload/cost scope, consolidate preview, enforce shared policy and backup/restore, prepare separate production-shaped release with code-locked paid mode. Continue eligible dry-run development without separate checkpoint approvals; no real paid dispatch until an explicit authorized max paid reservation and verified account/pricing, no Cloudflare URL/connector/tunnel change without an approved cutover scope. Do not broaden server MCP permissions.
