# Phase 5B.2B — one-shot metadata connectivity release, host acceptance pending

**27 Dec 2026 ICT — historical initial development checkpoint. Initial host preparation incomplete, subsequent [Recovery R1](PHASE5B2B_RECOVERY_R1.md) PASS per [guard acceptance](PHASE5B2B_GUARD_ACCEPTANCE.md); do not rerun either installer.** The owner approved Phase 5B.2B and use of Felic Server MCP. Phase 4, Phase 5B.1 and the Phase 5B.2A preview source are unchanged. No key was requested, read, copied, or provided by the coordinator. No image generation/edit/upload, provider metadata API request, Cloudflare/tunnel/connector change, or paid traffic.

## Actual Ubuntu read-only evidence via Felic Server MCP

- Connected to `felicstudio`, Linux 6.8 x86_64, MCP version 2.0.1, 72 logical CPUs, UID 993 (`felic-ops`), workspace-write on isolated `/srv/felic-mcp-work`, command network disabled. Host uptime about 19 days.
- Docker status: all three Phase 4 mock and all three Phase 5B.1 staging containers running. Redis container healthy, Cloudflared container running. PostgreSQL `postgresql@16-main.service` active/running as systemd service, not listed as a Docker container. No commands were issued to modify any of them.
- Memory diagnostic: 108383 MiB available (128785 MiB total). Mounted disk diagnostic: /SSD-02 288G available; /mnt/disk1 5.7T available; root filesystem 168G available. These are snapshots, not substitutes for the installer’s exact preflight.
- Broker allows Docker name/status/image reads, but **container_actions is empty, config_files is empty, no custom command exists, command sandbox has no network and no production writes, unrestricted root shell is false**. There is no authorized Docker build/create/run/Compose or host production-write operation exposed. A harmless sandbox `node --version` job was queued but its status poll returned missing job record; remote command validation therefore not established. No retry or permission escalation was attempted. The actual installer must be executed by the local Ubuntu owner (or a future explicitly owner-reviewed capability; no change to broker policy in this phase).
- These read-only checks verify current visible statuses, not all listener addresses, container IDs/start times, actual Docker networking, or exhaustive health. Exact host preflight and acceptance remain pending.

## Safer architecture decision (owner approval required before executing)

For only checking account/model metadata, an always-on four-service diagnostic MCP is unnecessary. Replace the **proposed** Phase 5B.2B diagnostic gateway layout (18981/18982) with **one temporary container run per provider**. The accepted Phase 4/5B.1 and Phase 5B.2A preview are not replaced. No port listening/publishing, NAS bind, persistent worker, provider key in an always-on container, or MCP connector change.

| Item | Exact proposed isolation |
|---|---|
| Image | `felic-ai-phase5b2b-metadata:guarded`; build minimal checked source context, store immutable image ID |
| Container | `felic-ai-phase5b2b-metadata-probe`; one at a time, --rm, --pull=never, read-only root, 256 MiB, 0.5 CPU, pids 64 |
| Network | `felic-ai-phase5b2b-metadata-egress`, fresh bridge, temporary; no existing network attachment or published port |
| Local app root | `/SSD-02/Felic-AI-Production/phase5b2b-metadata`, new owner-private dirs |
| Secret folders | `provider-secrets/openai/` and `provider-secrets/gemini/`, mode 0700; later one provider's directory mounted read-only only to that probe, exact file `openai.key` or `gemini.key` mode 0400/0600 |
| Bootstrap | root **inside the isolated container namespace only**, temporary capabilities NET_ADMIN, SETPCAP, SETUID, SETGID, cap-drop ALL otherwise; no host net/PID, no privileged flag, no Docker socket |
| Probe process | after firewall setup, setpriv to invoking normal UID/GID, clear groups, all capability sets zero, no-new-privileges, IPv6 disabled |
| Output | small safe JSON model metadata result in dedicated report; no raw provider body, key, credential digest, unknown model IDs or authorization headers |

This is a new approach compared with the original 5B.2B proposal. The temporary container NET_ADMIN setup must be explicitly approved by the owner; it is not approval to change shared host firewall or broker permissions. Normal Docker bridge creation may add its own standard host network rules, as with prior isolated stacks; no manual host firewall/routing edits. If namespace firewall/capability drop cannot be verified, stop before any key handoff or metadata request.

### Egress guard

Host prepares a fresh single public IPv4 from DNS for the selected known provider hostname; reject private/reserved/mixed results; expiry 15 minutes, no fallback or live DNS inside probe. Public-IP classification validated twice. Root init requires Docker marker and a network namespace distinct from host, no Docker socket, IPv6 disabled. It sets its own IPv4 filter chain policies INPUT/OUTPUT/FORWARD to DROP, clears only own filter chains, permits new/established TCP to the pinned IP port 443 and input established reply from that IP/port. Verify exact count and policy/rule presence; no DNS, arbitrary destination, other port, or IPv6. Then drop every capability including bounding set with setpriv; Node checks effective/permitted/inheritable/bounding/ambient caps, UID/GID, NoNewPrivs, distinct netns and IPv6 settings before touching any key. The writable tmpfs is for the iptables lock only.

The guard-only run doesn't mount any secret directory, doesn't instantiate the transport, and returns safe evidence of rule setup and capability drop. It verifies configured kernel rules and process state, not active packet-level enforcement or TLS. It will be executed for both providers before later credential provisioning. Real probe re-runs the same guard and pin checks from a fresh address resolution. IP-level restriction does not enforce HTTP path or SNI if a process is compromised and provider IP hosts multiple origins; the application separately pins TLS servername, hostname verification, trust roots, exact host/path/method, no redirect. This is a narrow defense-in-depth probe, not a general production egress solution. No actual Docker or network-namespace testing took place in development; failure to install rules/modules or drop capabilities must fail closed.

### Metadata operation and billing boundary

Only GET `https://api.openai.com/v1/models` and GET `https://generativelanguage.googleapis.com/v1beta/models` are implemented. The [OpenAI models reference](https://developers.openai.com/api/reference/resources/models/methods/list) and [Gemini models reference](https://ai.google.dev/api/models) document these metadata operations. The pricing pages consulted do not explicitly guarantee zero charge for model listing for this user's particular account. Do not assert account-specific price or infer generation entitlement. Before any real metadata call, owner must independently confirm no-charge metadata access under their account and explicitly authorize the one probe per provider. No billable image operation is in the code.

The outbound implementation uses numeric pinned IPv4 only, exact FQDN for TLS SNI and Host and explicit hostname certificate verification, bundled trusted roots and TLS >=1.2; no proxy, redirects or fallback. Credential only loaded from scoped, read-only Linux file after guard; does not accept credentials in argv or env. Real transport independently rechecks runtime gate and exact mounted pin; one attempt. 15 s deadline, 1 MiB response cap, UTF-8/JSON/shape checks (uncompressed JSON only), finite status/error outputs, no retry or pagination. Error body discarded. Only known model presence returned; unknown pagination reported indeterminate even if metadata succeeds. Image generation/edit/upload endpoints are absent and remain code-locked in existing stacks. The combined-budget prototype is unchanged and not a live production ledger.

## Host procedure: owner terminal only

The following is the **proposed first execution**, after explicit approval of the one-shot namespace-only capability bootstrap. It requires the clean existing repository checkout, Docker build/package network access, and local normal-user Docker access (sudo if already authorized by owner). It performs read-only preflight first, creates only new directories/isolated build context/image/network, runs both **guard-only** containers (no provider requests/credential mounts), removes temporary network, confirms unchanged existing container IDs/states/start times and Redis/PostgreSQL/8787/18781/18782/18881/18882 listener baseline and both accepted stack health. No existing service restart. No NAS writes. Only after all gates pass and network cleanup succeeds does it store readiness marker linked to immutable image ID.

```bash
cd ~/felic-central-image-gen-ubuntu-mcp && git pull --ff-only && bash metadata/scripts/metadata_host.sh --prepare-and-verify --approve-isolated-netadmin-init
```

Optional read-only check: `bash metadata/scripts/metadata_host.sh --preflight`. If any guard/preflight/build fails, retain safe report and files; do not blindly repeat one-time installer or change privileges/firewall to force PASS. Do not rerun accepted staging installers.

### Later credential handoff (NOT approved for execution by this release)

After guard-only PASS, account owner can create new scoped provider keys locally using each provider's authorized portal/account (not the existing Cloudflare secrets), store only as matching file in the private provider directory. Never provide values in chat, Server MCP, command args, env, terminal output, Git or Docker build context. Use a local secure editor or non-echoing shell input with umask 077, no history containing key, no value printed, and file mode 0600 (or 0400). Only the selected provider directory is mounted into its one-shot, no other provider keys.

Only after explicit owner confirmation of metadata-only no-charge operation and independently verified guard PASS:

```bash
bash metadata/scripts/metadata_host.sh --probe openai --confirm-metadata-only-no-charge
bash metadata/scripts/metadata_host.sh --probe gemini --confirm-metadata-only-no-charge
```

These are documented **future** commands, not a request to execute now. Each creates one attempt marker before DNS/network operation, preventing blind repeat on timeout/error, even if the outcome is uncertain. Safe report summarizes one attempted GET, model presence, generation entitlement/price still unverified, generation_calls=0, upload_calls=0; no actual provider key, error body, capability URL or raw response in any report. No auto retry or fallback. Stop after any uncertain result. Rotate or revoke scoped keys via owner-reviewed local/provider procedure; never send contents to coordinator. Paid Phase 5C must be separately approved with verified pricing, budget and production guard integration.

## Verification in development

- `npm run test:all` — 30/30 passing.
- `node --test connectivity/test/*.test.mjs` — 16/16 passing.
- `node --test metadata/test/*.test.mjs` — 9/9 passing, mock transport only: mandatory gates, public/expired pins, privilege-drop status, exact TLS options, fixed known metadata, one attempt, error/redirect/body caps/deadline, no leak. Real HTTPS/fetch prohibited in test process.
- `python3 connectivity/test/check_topology.py` and `python3 metadata/test/check_host_scope.py` — static checks PASS; shell/Node/Python syntax PASS.
- All accepted runtime/production/connectivity source, root package.json and previous Compose/Dockerfiles unchanged.
- Actual Docker build, namespace rule application, non-root cap-drop result, real provider DNS on host, TLS, credentials/model entitlement and zero-charge confirmation **not verified**. No paid calls. The Server MCP read-only evidence is not a host execution of the installer.
