# Phase 4 acceptance — Ubuntu mock stack

**PASS (mock-only), 27 Dec 2026 ICT.** Evidence: terminal output supplied by the host operator, after fast-forward to commit `8f504cadcb6bc27697f0c43724049e95c4329797`. No independent SSH access was available to the migration coordinator.

## Observed on the Ubuntu host

| Check | Evidence |
|---|---|
| Docker Engine | 29.8.1, localhost publishing gate PASS |
| Network repair | Dedicated ingress bridge created; only Gemini and OpenAI mock gateways recreated |
| Worker | Original container and start time unchanged; only internal network, no published host ports |
| Gemini MCP | 127.0.0.1:18781 -> 8080/tcp; HTTP + NAS acceptance PASS |
| OpenAI MCP | 127.0.0.1:18782 -> 8080/tcp; HTTP + NAS acceptance PASS |
| Test output | Two synthetic 2x2 PNG jobs per provider, four total; manifest and contact sheet verified on host |
| Paid generation | Disabled for both providers, zero paid calls |
| Existing infrastructure baseline | Existing container states/start times and Redis/PostgreSQL/8787 listener addresses unchanged |

The host script checked OAuth PKCE, unauthenticated MCP rejection, project/reference listing and file checksum, reference cache reuse, batch approval/idempotency, job completion, original image hashes, persisted manifests and two contact sheets. The report states PASS for each provider.

## Artifacts recorded by the host

Output root: `/mnt/disk1/FS/FS - Shooting/_Felic AI Production/phase3-mock/demo`

| Provider | Batch ID | Manifest / contact sheet |
|---|---|---|
| Gemini | phase4-abd29f17959043378d5a4e3413abfe96 | `gemini/phase4-abd29f17959043378d5a4e3413abfe96/batch-manifest.json`, `contact-sheet.jpg` in same folder |
| OpenAI | phase4-8569a360e7da4a2c84d5a662ba3ecd28 | `openai/phase4-8569a360e7da4a2c84d5a662ba3ecd28/batch-manifest.json`, `contact-sheet.jpg` in same folder |

Both provider mock original checksums: `7c3c919026a6f27ace0891b608cc0697fec53dedc25562bfd1443285557cdf8f`.

Safe host reports: `/SSD-02/Felic-AI-Production/phase3-mock/network-fix.olUdOhKw`.

## Remaining gates

This acceptance is not a native 4K or real-provider test, a production endpoint, a restart/power-loss durability test or an exhaustive application health check. NAS verification is from the Ubuntu host, not a Windows SMB client or studio team account. Existing listener/container snapshots show no observed non-interference issue but do not prove full functional health. No Cloudflare cutover or credentials migration has occurred.

Keep the accepted mock stack intact as the known-good baseline. Separate approval is required for Phase 5 live-provider integration and any paid generation.
