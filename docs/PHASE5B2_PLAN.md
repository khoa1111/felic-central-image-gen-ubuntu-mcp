# Phase 5B.2 — controlled real-provider connectivity plan

**Phase 5B.2A approved and offline implementation completed. 5B.2B preparation approved and code prepared; owner approved the revised one-shot namespace bootstrap and subsequent guard-only host acceptance PASS. Actual credential handoff/metadata call approval remains pending. See [acceptance](PHASE5B2B_GUARD_ACCEPTANCE.md).** See [Phase 5B.2B report](PHASE5B2B_REPORT.md). See [Phase 5B.2A report](PHASE5B2A_REPORT.md). Phase 5B.1 is accepted. Neither this document nor the existing approval authorizes a real generation or change to existing services.

## Objective

Prepare an independently isolated live-shaped environment for Gemini and OpenAI that can access only their authorized provider APIs, prepare secure Ubuntu-only credential loading, and verify account/model availability using non-generation metadata operations where supported. Image generation/edit/upload methods remain disabled until a separately reviewed and approved paid Phase 5C test.

## 5B.2A — code and architecture, no real credentials

- Preserve the accepted Phase 4 and Phase 5B.1 Compose files, code paths, containers, private ledgers, outputs, and signing keys; implement a separate release/project and fresh paths. Propose localhost ports 18981/18982 for a future live test gateway; verify availability before provisioning any services. Do not run the accepted installers again.
- Private worker with no directly published port or unrestricted outbound access. Use an isolated, application-level provider dispatcher on dedicated networks; no generic forward proxy, arbitrary URL tool or access to existing service networks. Require TLS certificate validation, canonical allowlisted provider host/path/method, no redirect following, strict bounded request/response/timeout rules and safe handling of Gemini Files API upload capability URLs. In 5B.2 keep generation, image edits and reference upload disabled at the dispatcher as well as at admission.
- Design scoped separate provider credential files provisioned only on Ubuntu, with restrictive ownership/mode and read-only mounts into the dispatcher; no secrets in Git, chat, gateway environment, image layers, fixture ledgers or logs. Validate only presence/access, not values. Define key rotation and revocation procedure. Do not copy existing Cloudflare secrets or ask for any credentials in this phase.
- Keep pricing/entitlement unverified until reviewed against official provider documentation and authorized account metadata. Local admission/dispatch reservation is conservative, not a hard provider billing cap. Propose per-provider and total budget controls, rate/concurrency limits and no automatic retry of uncertain outcomes. Production budgets require user confirmation.
- Test blocked domains, paths, methods, redirects, credential leakage, unavailable/malformed responses, oversized payloads and paid-method refusal with synthetic transports. Confirm reference path and metadata-only MCP workflow remain intact. Review actual Docker topology and egress feasibility before host changes.

## 5B.2B — scoped host deployment and non-generation check

After reviewing 5B.2A implementation, propose the exact new host paths, mounts, port bindings, resource limits, credentials file placement and live preflight. Obtain separate approval for deployment and the credential handoff. The user creates or stores any required fresh, scoped keys locally on Ubuntu; do not request the values in chat.

Run a read-only infrastructure preflight and preserve both accepted stacks. If supported by verified official provider documentation and the account permissions, perform only explicitly enumerated non-generation model/catalog metadata requests to validate credentials and model access. No image, content generation, file upload, edits or paid endpoint use. Record safe status fields only. A metadata response is not proof of image-model generation entitlement, actual price or real native dimensions; mark unsupported or indeterminate checks as such.

Review model IDs, documented prices, account controls and chosen budgets. Before 5C, present the exact first paid test (one job per provider, selected model/quality/size, maximum accepted reservation, native output and NAS checksum validation, no automatic retry) for explicit approval.

## Acceptance and stop conditions

- Source and config of accepted Phase 4/5B.1 unchanged; no provider secrets in source or reports.
- Narrow dispatcher allowlist verified; generation/edit/upload disabled in 5B.2; no arbitrary egress or tunnel.
- No authorized use of paid endpoints, no real images, no spending authorization. Stop if non-generation request may be billable or credentials/model access cannot be established safely.
- Existing Redis/PostgreSQL/Cloudflared/Felic Flow/Phase 4/staging baseline unchanged; no shared DB/network or existing firewall changes.
- Any future host deployment uses its own one-time preflight and scoped rollback. Do not move staging data/quotes/cache into live environment.
- Windows SMB/team-user permissions and actual provider image results remain later gates. No production connector or Cloudflare Worker cutover.

## Historical approval scope (5B.2A completed)

Approval was **5B.2A only: design, implement and offline-test the secure dispatcher and credential-management approach, with no real keys, API calls, server changes, or paid operations**. Review the result before 5B.2B deployment or credentials.
