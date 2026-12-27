# Phase 4 — isolated Ubuntu mock deployment

**Updated 27 Dec 2026 ICT. Recovery and Ubuntu mock acceptance PASS.** The host operator reported both provider tests passed: see [Phase 4 acceptance report](PHASE4_ACCEPTANCE.md). This is the approved mock-only stack, not a production cutover. Do not run this installer on any other host, and do not use production API credentials.

## Historical recovery procedure (completed on audited Ubuntu host)

The initial setup placed both gateway containers only on the internal network, and Docker did not publish their requested host ports. The prior exit hook reported the existing container states/start times and Redis/PostgreSQL/8787 listener addresses unchanged. Full acceptance had not yet started.

Update the checkout on the same host as the same normal user:

```bash
cd ~/felic-central-image-gen-ubuntu-mcp
git pull --ff-only
bash runtime/scripts/resume_mock.sh
```

Recovery verifies the existing project labels, exact container membership, existing mounts and mock.env structure, Docker Engine >= 28, worker network/identity, and port availability. It does not install dependencies or regenerate credentials. It recreates only the two mock gateways using existing local images, with no build, pull, worker restart, data deletion, tunnel or shared service changes. It then checks precise host bindings, exact network membership, worker identity/start time, original service baseline and runs the existing four-image mock HTTP/NAS acceptance. The safe report path is printed at the end; use the recovery output instead of stale initial acceptance files.

The new dedicated ingress bridge is attached to the two gateways only; the worker remains exclusively on the original private network. The bridge uses NAT and explicit IPv4 localhost port mappings. Gateway containers can have outbound connectivity on the bridge; mock generation still uses the isolated worker's simulated transport, and the gateways contain no live provider credentials. Docker Engine < 28 is blocked because older releases allow same-L2 access to some published localhost ports; do not upgrade Docker or alter firewall rules to work around this gate without separate approval. See the official Docker documentation on [internal networks](https://docs.docker.com/compose/how-tos/networking/#internal-networks) and [port publishing](https://docs.docker.com/engine/network/port-publishing/).

## One-time execution on the audited Ubuntu server (fresh deployment only)

1. Log in to the Ubuntu server `felicstudio` as the normal user (not root). Obtain the current private repository checkout using your existing GitHub authorization. For example:

   ```bash
   git clone https://github.com/khoa1111/felic-central-image-gen-ubuntu-mcp.git
   cd felic-central-image-gen-ubuntu-mcp
   bash runtime/scripts/deploy_mock.sh --deploy
   ```

   If the repo is already cloned, use the clean checkout and `git pull --ff-only` instead of cloning again. Alternatively download GitHub's main branch ZIP in your authenticated session and extract it on Ubuntu. Do not paste GitHub tokens into chat or embed them in commands. The installer asks for sudo only if access to the Docker socket or new directories requires it.

2. Installer performs a live read-only preflight before changes: exact host name and mounted disks, free space (including image-build backing disk), canonical directories, absence of all target dirs, localhost ports 18781/18782, isolated Compose names and networks, and Docker Engine >= 28. It snapshots current container IDs/state/start times and the existing Redis/PostgreSQL/8787 listening addresses.
3. Creates new isolated directories and a synthetic reference fixture. Generates four new mock-only secrets locally, mode 0600, in `/SSD-02/Felic-AI-Production/phase3-mock/mock.env`. The deploy script does not read or copy live provider keys, existing DB data or Cloudflare credentials. Compose builds the mock image (requires Ubuntu's Docker registry/package internet access), starts only the three mock services, and checks localhost publish addresses plus internal network isolation.
4. Host Python acceptance connects **only to 127.0.0.1**; verifies OAuth PKCE, rejection of unauthenticated requests, provider mock/paid-off status, registered NAS reference listing, traversal rejection, SHA-256 and cache reuse; submits two mock jobs per provider using approved mock quote and stable IDs; repeats the same submission to test idempotency, polls, loads the saved originals/manifest/contact sheet and verifies SHA-256 on the **host**. All images are synthetic 2x2 PNG fixtures. This is not native 4K or a real paid generation test.
5. The deployment exit hook compares existing containers and listener addresses, and reports any changes. Unchanged snapshots are a limited non-interference check, not a functional test of existing applications.

## Data and networking

- SQLite / durable queue and local objects: `/SSD-02/Felic-AI-Production/phase3-mock/data`.
- New dedicated NAS output: `/mnt/disk1/FS/FS - Shooting/_Felic AI Production/phase3-mock`.
- Mock reference fixture (read-only in container): `/mnt/disk1/FS/FS - Shooting/_Felic AI Production/phase3-mock-references/demo/fixture.png`.
- New folders are private to the invoking user; existing directories/ACLs are not modified. Shared team/SMB permissions are a later production gate.
- Dedicated ingress bridge for gateways and private internal network for worker. Gemini: `http://127.0.0.1:18781/mcp`; OpenAI: `http://127.0.0.1:18782/mcp`. No tunnel and no ChatGPT connector changes. Worker is not published.
- No reuse of Redis, PostgreSQL, existing Cloudflare routes, existing Docker networks, production API keys or live data.

## Report only the safe results

Send terminal output (or the contents of `/SSD-02/Felic-AI-Production/phase3-mock/acceptance.txt`) to the migration coordinator. **Never send mock.env, Docker inspect Env, OAuth tokens, authorization codes, or unsanitized Compose config.** The acceptance report contains provider, batch ID, output paths, synthetic dimensions and checksum, not credentials.

## Scoped rollback / failure

The one-time installer refuses already-existing directories or container/network identifiers. If interrupted, it leaves mock data intact for diagnosis; never delete or re-run blindly. To stop/remove only this new mock Compose project, from the same checked-out repo directory, use your normal Docker access (prefix Docker with sudo if necessary):

```bash
docker --host unix:///var/run/docker.sock compose \
  --project-name felic-ai-production-phase3-mock \
  --env-file /SSD-02/Felic-AI-Production/phase3-mock/mock.env \
  -f compose.yaml down
```

Do not add `-v`, prune, restart Docker, stop shared services, or remove old deployment data. This rollback does not delete host mock data or built images. Scope and verify the project before running; do not run on a different Compose checkout. If the mock gateways cannot be reached after the repair, retain the error and inspect only the new mock stack; never change shared network rules or Cloudflared.

## Verification already performed in development workspace

- Local Node 24 test suite: 15/15 pass.
- Host-side acceptance script against three separate local Node processes: both provider tests PASS, four synthetic images and two JPEG contact sheets saved and SHA-256 verified in temporary local directories.
- Bash syntax, static Compose topology assertions, and synthetic Docker validation tests (valid topology accepted; old Engine and broad bind rejected) pass. The initial real-host deployment reported failed port publication; subsequent repair and mock HTTP/NAS acceptance passed on the actual host, with existing-container/listener baseline unchanged. Full-sized native output, SMB client/team permissions and reboot/restart persistence remain unverified. Zero paid calls, no Cloudflare changes.

Production provider transport, budget approval, native output validation, remote OAuth/TLS and tunnel setup, connector cutover and any migration of old production records require subsequent explicit approval.
