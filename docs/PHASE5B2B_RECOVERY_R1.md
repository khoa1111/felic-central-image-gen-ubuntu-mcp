# Phase 5B.2B — guard-only diagnostic recovery R1

**27 Dec 2026 ICT — initial preparation incomplete; subsequent R1 host recovery PASS per [guard acceptance](PHASE5B2B_GUARD_ACCEPTANCE.md). Historical procedure below; do not rerun.** Initial release: `b1f1a21af68588823f229bc967ab38827ebfd395`.

## Evidence of the original failure

Host operator supplied the exact original safe report location:

`/SSD-02/Felic-AI-Production/phase5b2b-metadata/reports/run.Ef90mAeg`

Terminal reported:

- Existing container IDs/states/start times and listener baseline unchanged.
- Both accepted stacks: read-only health PASS.
- Phase 5B.2B operation incomplete; retain safe reports, do not retry blindly.

The owner then listed the report: `containers.before.txt` and `containers.after.txt` (2.9K each), `listeners.before.txt` and `listeners.after.txt` (109 bytes each), `pin.openai.k97IgSBv/`, and **`guard-openai.json` (0 bytes)**. No Gemini guard result shown. The checks preceding Docker run included pin resolution and creation of the guard result file. The guard container did not write its JSON acceptance result; this stage does not mount credentials or instantiate metadata transport. No real provider request is authorized or expected in the failed guard-only run.

**Confirmed build-source packaging defect; exact original host error still unknown.** Original stderr / Docker exit code was not supplied and the initial script captured stdout only. In local reproduction, copying a mode-0644 source file with the installer's umask 077 yielded a mode-0600 build-context file (and new context directory mode 0700). [Dockerfile COPY documentation](https://docs.docker.com/reference/dockerfile/#copy) confirms that COPY preserves source permissions and defaults ownership to root. The original Dockerfile used COPY with no mode override; after setpriv, the non-root Node process can therefore be unable to load its source. This is consistent with an empty guard JSON and needs correction independently of whether the original host also failed another gate. No original stderr was available to confirm the exact runtime error.

The Felic Server MCP broker read-only Docker status showed both accepted stacks still running, Redis healthy/Cloudflared running; no metadata probe container listed. Broker does not permit Docker build/create/run or report file access in production path. No actual server mutation or permission change by coordinator.

## Recovery R1 — source permission fix plus bounded diagnosis

- Normalize **only non-secret code inside the new image**: COPY --chmod=644 for source modules, --chmod=755 for bootstrap, app and module directories mode 0755. Keep the host umask/credential/report modes unchanged. The image build additionally runs a read/import gate as UID/GID 1000 (no secrets or external requests); build must fail if the dropped UID cannot load modules. New Dockerfile affects only the metadata image, not either accepted stack.
- Reuse the existing app directory, retain initial image and tag, initial `image-id.txt`, old report and pin on disk. Build a **separate diagnostic image** tagged `felic-ai-phase5b2b-metadata:guarded-r1` from checked minimal source; never rebuild/run the accepted Phase 4/5B.1 stacks. No old data or image deletion.
- Require exact failed-report basename and validate prior evidence as private owner files: before/after snapshots identical, OpenAI guard JSON empty, no Gemini guard output, original pin folder, original image ID. Refuse if any provider-secret directory entry, real metadata attempt marker, guard acceptance marker, existing recovery marker, probe container/network or conflicting new image exists. Check original image label/tag/identity, host mounts/resources and read-only health of both accepted stacks again.
- Create one-time recovery-r1 marker and fresh report; do not re-run original installer. Use same container-scoped NET_ADMIN bootstrap, capability drop, IPv6 disable, exact pinned IP TCP/443 rules, network isolation, no ports, no key mount, no real API or generation. No host firewall, broker permission or existing service changes. Fresh provider DNS pin only; no fallback.
- Add safe `GUARD_STEP` labels on stderr at each check (container identity, operator/UID, separate namespace, IPv6, pin, default DROP policies, chain clearing, exact rules, setpriv, nonroot process, no provider mount). Save stdout JSON and stderr separately per provider, plus actual Docker and tee exit codes. Guard-only stderr tail shown to owner, no secret values; original stderr not recoverable from empty JSON.
- If either fails, stop with exact new safe report paths; preserve both images. No automatic retry and no weakening of a blocked gate. On PASS for both, successful cleanup, unchanged new baseline and read-only accepted-stack health, create readiness marker referencing **only the newly verified immutable image ID**, retaining the original `image-id.txt`. A later real metadata probe still requires distinct approval, locally provisioned key and attested no-charge metadata access; no generation.

## Owner-only command following the reported failed state

From the existing repository checkout on audited Ubuntu `felicstudio`, as the normal user:

```bash
cd ~/felic-central-image-gen-ubuntu-mcp && git pull --ff-only && bash metadata/scripts/metadata_host.sh --recover-guard-r1 run.Ef90mAeg --approve-isolated-netadmin-init
```

This is one explicitly scoped **guard-only** recovery. It may use the existing authorized Docker registry/package build access; it does not contact image/model provider APIs or mount any provider key. If the user still has earlier terminal stderr, that error is useful evidence before/after the recovery; no need to rerun the failed original installer. If a fresh preflight blocks due to retained network/container/other marker, do not remove or alter anything to force PASS. Share the exact new terminal error and safe report instead.

Expected success footer: `Phase 5B.2B guarded metadata preparation PASS (zero provider API requests; NO provider key mounted).`

If blocked, share `guard-openai.stderr.txt` / `guard-gemini.stderr.txt` for attempted guard(s), matching `guard-*.exit-codes.txt`, `guard-*.json`, and final baseline/health. All these are guard-only, no API credentials or production logs. Never share secret files or unsanitized Docker config.

## Local verification

- 30/30 original Phase 4/5A tests, 16/16 Phase 5B.2A tests, 9/9 Phase 5B.2B metadata tests all passed again (55 tests).
- 10/10 additional synthetic Python tests pass (65 automated tests total), including reproduced source packaging permissions and explicit Dockerfile normalization; checks wrong baseline, nonempty guard report, attempted/accepted/recovery marker, unexpected secret directory member without reading it, symlink or invalid basename. Static Compose/recovery scope and shell syntax pass.
- Accepted runtime, production, connectivity source, previous Phase 4/5B.1/5B.2A Compose/Dockerfiles and package.json unchanged byte-for-byte. Only Phase 5B.2B Dockerfile, diagnostics/recovery and docs/checksums changed.
- Docker image build, actual namespace checks, real TLS, real metadata entitlement and pricing remain unverified. The reproduced packaging defect is fixed in source; actual host guard recovery is required to confirm whether it was the only blocker. Diagnostic evidence directs any next scoped fix. No provider API calls made by coordinator.
