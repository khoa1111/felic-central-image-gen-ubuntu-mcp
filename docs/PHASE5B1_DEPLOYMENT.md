# Phase 5B.1 — approved isolated Ubuntu staging (zero paid API calls)

**27 Dec 2026 ICT — Ubuntu deployment and host acceptance PASS per [operator terminal evidence](PHASE5B1_ACCEPTANCE.md). Do not rerun the installer on this accepted host.** Phase 4 was accepted on the host and must remain intact. Phase 5A runtime stays code-locked to offline fixtures and uses the existing `production/` contract. No real provider credentials, live transport, Cloudflare/tunnel changes or ChatGPT connector cutover are authorized.

## Historical one-time execution procedure (do not rerun on accepted host)

As the normal user on `felicstudio`, using the existing clean private GitHub checkout:

```bash
cd ~/felic-central-image-gen-ubuntu-mcp && git pull --ff-only && bash production/scripts/deploy_staging.sh --deploy
```

If the checkout is at a different path, change only the `cd` path. The installer automatically runs a fresh read-only preflight before making any changes. To run just the read-only preflight instead, use `bash production/scripts/preflight.sh` from the updated checkout. Do not run the Phase 4 installer again. The build requires the host's existing Docker registry/package-network access; no external provider API is contacted. Sudo may be requested for Docker socket access or creation of **new** directories only.

## Isolated staging infrastructure

| Item | Phase 5B.1 |
|---|---|
| Compose project | `felic-ai-phase5a-staging` (`compose.phase5a.yaml`) |
| Gemini gateway | `felic-gemini-phase5a-staging`, only `127.0.0.1:18881` |
| OpenAI gateway | `felic-openai-phase5a-staging`, only `127.0.0.1:18882` |
| Worker | `felic-ai-worker-phase5a-staging`, only private internal network, no host-published port |
| Networks | `felic-ai-phase5a-staging_net` (private), `felic-ai-phase5a-staging_ingress` (gateway only, explicit IPv4 localhost NAT) |
| Dedicated SQLite/objects | `/SSD-02/Felic-AI-Production/phase5a-staging/data` |
| Synthetic output | `/mnt/disk1/FS/FS - Shooting/_Felic AI Production/phase5a-staging` |
| Synthetic references | sibling `phase5a-staging-references`, mounted read-only in worker |
| Registry, policy, staging-only OAuth credentials | `/SSD-02/Felic-AI-Production/phase5a-staging/`; fresh, owner-only permissions |
| Maximum service resources | 4 GiB combined memory limits; 4 CPU combined limits |
| Provider dispatch | simulated wire fixtures, paid=false, live_network=false, code-level real transport disabled |

No existing Redis, PostgreSQL, Cloudflared, Flow MCP, Phase 4 storage/networks or other running containers are reused, stopped, rebuilt or reconfigured. The existing parents must already be mounted and canonical; new directories use mode 0700 and new OAuth credential file mode 0600. No existing ACL/SMB changes. The gateways have an ordinary ingress bridge but only proxy to the isolated worker. No live access route is created.

## Automated acceptance

1. Check exact audited hostname, local Docker Engine >=28, both expected mounts, free disk/RAM, available ports, absence of conflicting staging paths/names/networks, and accepted Phase 4 health. Snapshot existing container IDs/states/start times and listening addresses of Redis/PostgreSQL/8787/Phase 4.
2. Create only staging paths, demo registry and synthetic reference fixtures, staging-only local signing secrets/owner codes and unapproved demonstration reservation policy. Build/start the isolated services; verify exact container/Compose identity, private worker network, localhost gateway ports, mounts and no provider-key environment.
3. Use loopback HTTP to check OAuth PKCE/replay and unauthorized access, both 16-tool catalogs, offline status, project/reference listing, path/symlink escape rejection, checksum/cache reuse, invalid size, immutable quote, confirmation and idempotency. Run two synthetic jobs per provider, verify original PNG bytes, manifests and contact sheets from host-mounted paths.
4. Stop **only the newly created staging worker**, after initial jobs complete. The exact same built worker image is run once with no network, same staging-only mounts and same exclusive flock, without OAuth or provider keys; it seeds one queued and one simulated already-claimed row per provider in staging SQLite. No provider call is made by the seeder. Start the original staging worker container and verify its ID, changed start time, and unchanged staging gateway IDs/start times.
5. Verify persisted originals, manifests, reference IDs and cache; queued fixture resumes, simulated interrupted claim becomes `outcome_unknown` without replay or image output; edit each provider's previous original from NAS within its project. Eight total synthetic images, two simulated interruptions, zero paid calls. Verify unchanged reference hash.
6. Compare baseline and read-only Phase 4 health. On success, terminal prints **Phase 5B.1 acceptance PASS**. Any change observed to the existing baseline or any failed gate is a non-PASS. These baseline checks are not exhaustive functional health checks.

The restart test deliberately simulates a claimed job row after the staging worker has stopped normally; it is not a real in-flight provider request crash or a full host power-loss/reboot test. Native 4K production, paid transport, actual provider entitlements/prices, Windows SMB/team-user access, real egress and live billing controls remain unverified. The reference/output folders are deliberately private to the invoking Ubuntu user for this stage. No team ACL changes without separate approval.

## Local development verification

- `npm run test:all`: 30/30 passing (15 original mock, 15 Phase 5A).
- `python3 production/scripts/test_acceptance_local.py`: the exact host acceptance program and deterministic recovery seeder passed using three local Node processes, a worker graceful stop/start, and temporary filesystem. No Docker/NAS daemon or actual Ubuntu host used in this test. Real Docker build, host port isolation, disk mounts and preservation of actual existing service baseline are verified by the subsequent operator-reported host acceptance (see linked report).
- Phase 4 root Compose, Dockerfile and runtime are byte-for-byte unchanged.

## Safe terminal report

After execution, share terminal output containing both provider PASS results, restart/queue recovery result, existing-service baseline and final outcome. Safe reports are under `/SSD-02/Felic-AI-Production/phase5a-staging/reports/acceptance.*`; the installer prints the exact path. Never share `staging.env`, raw Docker Env/Compose config, authorization codes, OAuth tokens, passwords or provider credentials.

If a gate blocks deployment, do not bypass it or blindly rerun the one-time installer. Staging files are retained. If the test fails during its deliberate worker stop, the installer attempts to restore only that worker. No automatic intervention on pre-existing services.

## Scoped rollback if subsequently needed

From the repository checkout, use the same local Docker access method as the installer (prefix with `sudo` only if needed):

```bash
docker --host unix:///var/run/docker.sock compose --project-name felic-ai-phase5a-staging --env-file /SSD-02/Felic-AI-Production/phase5a-staging/staging.env -f compose.phase5a.yaml down
```

This targets only the new staging Compose project and preserves bind-mounted staging data. Do not add `-v`, prune, delete data, or use the Phase 4/root Compose file. If the installer stopped at preflight, no cleanup is needed. A partial install requires reviewing the exact terminal output and safe reports before deciding recovery.

## Next gates

Phase 5B.1 approval does not authorize live keys, provider traffic or paid tests. Host acceptance is complete. Only after separate review/approval proceed to the [Phase 5B.2 design](PHASE5B2_PLAN.md) for scoped egress and secrets, entitlement/pricing and a controlled live release. A first paid native-resolution smoke test and cutover each require separate approval.
