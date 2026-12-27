# Phase 5B.2B — next approval: local-only credentials and metadata verification

**Proposed after guard-only acceptance PASS, 27 Dec 2026 ICT; not executed.** The user has confirmed successful guard preparation. This is not authorization for actual image generation, paid operations, credentials access by ChatGPT, or requests to real provider accounts.

## What is complete vs pending

The separate one-shot image and namespace bootstrap have passed the owner's guard-only test. Scope is no real key mounted, no provider API calls, no host ports, no change to existing applications. Both original stacks remain accepted. Do not rebuild or rerun guard setup merely to provision credentials.

The next step verifies authenticated model catalog availability, not production image entitlement or actual native output. OpenAI and Gemini documentation describes list-models metadata GET methods. Official references and billing caveat are in [Phase 5B.2B report](PHASE5B2B_REPORT.md). **No account-specific guarantee of zero charge has been established**. Owner must separately verify metadata-only no-charge scope under their actual accounts (or stop if indeterminate) and explicitly authorize one request per provider. No generation/edit/upload endpoint is implemented in this probe.

## Owner-local credential handoff

1. Owner chooses appropriate OpenAI and Google Gemini developer projects/accounts for Felic Studio and creates fresh, scoped credentials using the providers' authorized management interfaces. Do not copy the active Cloudflare credentials, put secrets in prompts, GitHub, MCP tool arguments, Docker environment, logs, image or NAS share. No API-key request through chat.
2. Only owner, from normal Ubuntu user session, securely stores fresh values in exactly these files, under pre-created separate owner-private directories. Owner-only mode 0600 or 0400; avoid overwrite if file exists. Use a non-echoing local input or secure editor. Never print or send the key value, credential digest, environment or Docker inspection output.
   - `/SSD-02/Felic-AI-Production/phase5b2b-metadata/provider-secrets/openai/openai.key`
   - `/SSD-02/Felic-AI-Production/phase5b2b-metadata/provider-secrets/gemini/gemini.key`
3. The actual accepted one-shot image mounts only the selected provider directory read-only, verifies independent fresh pinned IP and namespace firewall, drops all privileges, checks strict file ownership/type/mode and reads key only in local probe process. Server MCP's v2.1 restricted generated project tools cannot access these mounts or key values; owner terminal remains required. No request to broaden broker permissions.

## After separate explicit approval

The exact existing `metadata_host.sh` probe subcommands are documented in [Phase 5B.2B report](PHASE5B2B_REPORT.md). Use the current repository checkout, normal Ubuntu user, and only after secure local handoff and confirmation of no-charge metadata access. Each provider may be attempted once using its own persistent attempt marker to prevent blind repeat.

- OpenAI: GET `https://api.openai.com/v1/models`
- Gemini: GET `https://generativelanguage.googleapis.com/v1beta/models`

No query or request body. No pagination, auto retry, unknown operation, provider redirect or fallback. Safe report fields only: result, known model name presence, one metadata attempt, credential configured boolean, simulated=false, price_verified=false, generation_entitlement_verified=false, generation_calls=0, upload_calls=0; no credential/raw response. Preserve accepted guard image ID and both stacks. On uncertain or failed outcome, stop and review safe metadata report; do not delete attempt marker or retry blindly.

Only after successful account metadata probes, review/document real model capability and pricing, integrate combined production reservation/budget guard with provider queues and confirm max authorized paid reservation for a distinct Phase 5C smoke test. A possible first test is one model/one image per provider using explicitly approved quality and resolution, zero automatic retries and NAS output hash/metadata checks. No permission to generate now, no changes to Cloudflare or MCP connector until later cutover approval.
