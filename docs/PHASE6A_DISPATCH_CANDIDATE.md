# Phase 6A — common queue, metadata handoff and guarded API candidate

28 Dec 2026 ICT. Owner reported completion of Phase 5F.5. Direct Felic Flow MCP job_status independently confirmed the exact new central job request ID `felic-cf-v2-4345f2f5d78ff4773213db5b1b60f39b49707f57d1a7005b33d85c898dd51ffe` status completed, one native verified Nano3 2K PNG 3061 × 1312, 3,265,698 bytes, no upscale, source relative path `felic-cf-v2-4345f2f5d78ff4773213db5b1b60f39b49707f57d1a7005b33d85c898dd51ffe/central-native-2k/native_2k/3412af62-4785-43ec-8a21-b8c3c9e7bc1f_1.png`. This verifies the upstream Flow job, not yet the final central NAS copy independently. The owner-local read-only verifier checks exact Phase 5F.5 accepted report, saved output hash, original source hash, earlier Phase 5D Gemini/OpenAI outputs and existing infrastructure/stack health. No replay or image pull into ChatGPT.

## Implementation

- New independent candidate SQLite database, same transactional per-provider/global quote/admission/claim logic, no production or old fixture database migration. The control plane obtains only metadata from an isolated dispatch adapter; reads exact provider/request/file within a read-only handoff root using fd traversal, O_NOFOLLOW, regular single-link file, bounded size and stable stat/hash. Independent full decoder and exclusive NAS write still occur within the worker. No arbitrary URL, image bytes, provider key, raw provider response or signed URL in MCP metadata.
- API request builder accepts dynamic prompts only in the two actually tested text-only native shapes (Gemini Nano Banana 3 4K 1:1; OpenAI Flare 3840x2160 high/low-complexity opaque PNG). Reuses the previously validated public IPv4 pinned TLS request headers/SNI/certificate/endpoint/timeout/response bounds. Strict per-job reservation, exact provider identity, one exclusive dispatch marker, no retry. Restricted candidate live executor method has the compile-time `LIVE_RELEASED=false` gate; no environment setting, API flag, ordinary config or job can turn it on. Existing one-shot scripts and deployed services are unchanged. Real credentials not accessed or mounted. Flow reuses its tested local adapter/canary contract.
- Sanitize billing/usage reporting by independently recomputing conditional estimates from safe usage token fields; actual billed amounts and Flow account credits remain null. Money reservations and Flow tickets remain distinct. Uncertain response/store/decoder outcome permanently marks the committed claim, not rerunnable.
- Production candidate `phase6a-locked` can quote/inspect, but cannot admit or dispatch real jobs. `phase6a-integration-test` uses separate fingerprinted ledger and explicitly injected fixture handoff only. No live provider socket process, persistent broker, new gateway, tunnel or cutover deployed. Fixture mode is not a live configuration. A persistent owner-local broker and safe orchestrator, explicit owner limits, and isolated deployment still required before release.

## Evidence

17/17 local Node tests passed for candidate/Flow HTTP/one-shot regression, including forged identity/hash/symlink/cost, pinned request and no live release, real full decode of synthetic native-size images, all three provider accounting and no replay. Actual Ubuntu build via Felic Server MCP broker job `0a277e433074b5e877ef270f4c529612`: 13/13 targeted Node tests PASS, exit code 0, no host mounts or key; image `felic-mcp-felic-phase6a-dispatch-f95a117dad32816a:latest`, ID `sha256:3c79a1672a54d99d52387fdf83de34635c343fbc35a68d83a122b4704e04d2f6`. The broker's generic non-root status lookup did not have that root job; admin_job_status confirmed successful build. Read-only Docker listing after build shows existing six mock/staging containers running, Redis healthy, Cloudflared up. Exact host listener/start-time/canary NAS evidence must still be verified in owner terminal. No paid call or service deployment in this phase.

## Owner read-only gate

```bash
cd ~/felic-central-image-gen-ubuntu-mcp
git pull --ff-only && python3 -B phase6a/verify_host.py
```

This reads only known accepted reports and three local originals, independently hashes the Flow source and saved copy, and checks original accepted stack health. It does not read credential values, generate, repeat a canary, restart, configure tunnels or create a new service. Expected `result: PASS`, `historical_native_originals_verified: 3`, `flow_source_sha256_verified: true`, `generation_calls: 0`. If blocked, preserve reports and originals; do not repeat paid canaries.

Next: persistent owner-local host broker, per-job ephemeral pinned provider executor isolation, isolated worker+three loopback gateways, explicit production policies and scoped live queue acceptance, then Cloudflare tunnel/connector cutover. Never reuse the one-shot paid reservations as ongoing API authorization.
