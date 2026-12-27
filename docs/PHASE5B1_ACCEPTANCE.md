# Phase 5B.1 — Ubuntu staging acceptance

**PASS, 27 Dec 2026 ICT.** Evidence: host operator's terminal output following execution of the approved one-time installer from Phase 5B.1 release commit `c679bd31ca7a2818ff7e9a0c98b08c6f01fc3bbf`. The migration coordinator did not independently SSH into Ubuntu. No real provider key, paid call, tunnel or connector changed.

## Host evidence

| Check | Result |
|---|---|
| Staging network, identities, mounts and offline gates | PASS before and after restart |
| Gemini gateway | `felic-gemini-phase5a-staging`, `127.0.0.1:18881->8080/tcp` |
| OpenAI gateway | `felic-openai-phase5a-staging`, `127.0.0.1:18882->8080/tcp` |
| Worker | `felic-ai-worker-phase5a-staging`, no published host port |
| OAuth, HTTP and NAS staging acceptance | PASS for both providers; four original synthetic PNGs, manifests and contact sheets |
| Restart | Only staging worker stopped/started; staging gateway IDs/start times unchanged |
| Persistence | Two original SHA-256 verified images per provider persisted; reference cache persisted |
| Queued job recovery | One synthetic queued job per provider resumed |
| Interrupted job recovery | One simulated claimed row per provider became outcome_unknown; no replay |
| Edit previous image after restart | PASS for both providers |
| Reference file | SHA-256 unchanged |
| Existing infrastructure baseline | Existing containers, including Phase 4, and Redis/PostgreSQL/8787/18781/18782 listener baseline unchanged |
| Phase 4 gateway/worker health | PASS (read-only) |
| Final acceptance | PASS — eight synthetic images, two simulated interruptions, zero paid calls |

## Safe evidence paths and IDs

Output root: `/mnt/disk1/FS/FS - Shooting/_Felic AI Production/phase5a-staging/demo`.

| Provider | Initial batch ID | Recovery batch ID | Post-restart edit request ID |
|---|---|---|---|
| Gemini | phase5b1-initial-e1fb2f0159e04e28a8c5f107e1c4560a | phase5b1-recovery-676e30d6e2944c728019f7e9b330c11f-batch | phase5b1-previous-ebb0d134832f4268814d11e3c937f5df-job |
| OpenAI | phase5b1-initial-6d7d047834f642c19aa3b1f6af60e8d9 | phase5b1-recovery-68bf48c5c01c44a78b04da12dceb969d-batch | phase5b1-previous-d2292e7f66974243a32950500a0daa7c-job |

All reported synthetic original checksums: `7c3c919026a6f27ace0891b608cc0697fec53dedc25562bfd1443285557cdf8f`.

Safe report directory: `/SSD-02/Felic-AI-Production/phase5a-staging/reports/acceptance.ZvBcxqea`.

## Scope and limits

This confirms the offline production-shaped stack runs on the actual Ubuntu host, saves locally to the mounted NAS and preserves queue/references across a controlled staging worker restart. The recovery fixture seeds a simulated already-claimed row after a graceful stop; it does not demonstrate real in-flight provider crash or host power-loss recovery. Native 4K images, real provider calls/entitlements/pricing, shared Windows SMB/team-user access and exhaustive health of all existing apps remain unverified. Baseline equality is not equivalent to a full functional health audit.

Keep both accepted stacks intact. Do not rerun either one-time installer, replace active Cloudflare Workers, enable live dispatch or supply keys to staging. Next step: separately approve [Phase 5B.2 plan](PHASE5B2_PLAN.md).
