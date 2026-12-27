# Phase 5D — accepted one-shot live canary
28 December 2026 ICT, based on the owner's terminal report (not an independent provider invoice or NAS read by the coordinator). Recovery R1 commit `3d10744dde6def1016bcf777e4cd4d372777bdd1`.

Both namespace guards, full offline decoder fixture and NAS write checks passed with no keys mounted and zero paid calls. Then exactly one real generation per provider (HTTP 200, native output dimensions; no upload or automatic retry).

| Provider | Model | Original | Dimensions | Bytes | SHA-256 |
|---|---|---|---|---:|---|
| Gemini | gemini-nano-banana-3 | gemini/original-01.jpg | 4096 × 4096 | 5651758 | e7b66752efb5112b1a031bdf0675fe2d9a6dca77d52ff1517db129ce1bc277a0 |
| OpenAI | gpt-image-2.6-flare | openai/original-01.png | 3840 × 2160 | 6565776 | 4067a8ae131413f41b484bd0bc551922a2f4cd2e827b63cf3a44b502a9fe3073 |

Output root: `/mnt/disk1/FS/FS - Shooting/_Felic AI Production/phase5d-canary`.
Report: `/SSD-02/Felic-AI-Production/phase5d-canary/reports/run.nOlTZyJN`.

Both originals passed independent full decode and NAS SHA-256. Gemini usage: prompt 31, candidate 3780, thinking 755, total 4566. OpenAI: text input 36, image input 0, input 36, output 3337, total 3373. Local reservations $0.25 + $1.00 = $1.25, not a hard provider charge limit. Actual billed amount remains unreconciled; do not treat the token-based public-rate estimate as actual billing or release the reservations.

Existing container IDs/states/start times and monitored listeners unchanged; accepted stacks read-only health PASS and metadata preflight PASS. No Cloudflare connector change, public port or production cutover. Do not rerun canary or remove attempt markers. This proves the particular two model/size/quality requests only; other sizes/models, arbitrary prompts, edits, reference upload, production queue live execution and concurrent provider dispatch remain separate acceptance gates.
