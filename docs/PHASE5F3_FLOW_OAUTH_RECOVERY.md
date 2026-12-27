# Phase 5F.3 — owner-approved single-service restart and OAuth recovery

## Evidence and scope

Phase 5F.2 owner Ubuntu tests: 14/14 PASS. Its initial OAuth dynamic client registration returned 400. Original state: registration.attempt present, client.json, exchange.attempt, token.json, accepted.json and refresh.attempt absent. Preserve this original state indefinitely; never rerun Phase 5F.2 bootstrap. The operator provided actual register_client and authorize callback validation and actual queue submit/claim code. Both original checks allow ChatGPT callbacks only.

Phase 5F.3 provides two exact source edits, independently verified in 21 local fixture tests. This is not actual host restart or OAuth acceptance until the operator runs the installer. The added one-use registration exception is constrained to one expiring owner-private random callback URI, named dedicated client, client_secret_post, auth-code and refresh grants. Authorize additionally requires the owner-private exact registered client ID/URI binding. Original ChatGPT callbacks, S256, owner authorization, resource/scope validation, client capacity, existing tokens and session are not modified. No persistent bridge or generation tool is enabled.

## Operator handoff

Do not use Flow or let any other user submit/resume Flow jobs during the short maintenance operation. Run on Ubuntu as the actual service owner (not sudo), in the existing repository:

```bash
cd ~/felic-central-image-gen-ubuntu-mcp && git pull --ff-only && PYTHONPATH=phase5f3:phase5f2 python3 -B -m unittest discover -s phase5f3/test -v && python3 -B phase5f3/install_owner.py
```

The installer validates the original failed-registration state, exact source and queue behavior, existing identity and local-only listener, metadata and unauthenticated MCP gate. It refuses if paused already, queued/running, invalid job state, or other monitored baseline moves. It saves a private source backup, makes its own exclusive pause, checks unchanged idle queue for 15 seconds and then restarts only the existing user unit. It rechecks PID, metadata, auth gate, queue snapshot and Docker container IDs/status/start times, Redis/PostgreSQL/Flow/mock listener addresses, and cloudflared system/user state. Only its own unchanged maintenance pause is removed. The external pause is based on the observed file gate; it is not a process-shared lock. Do not use or resume the queue concurrently. No Docker or tunnel mutations.

A successful output includes `"result":"PASS"`, old/new PID, queue counts, `registration_permit_ready:true`. The registration permit expires after 60 minutes. Immediately run:

```bash
python3 -B phase5f3/owner_client.py bootstrap-r1
```

Open the one-time authorization URL in your own browser. Approve the intended client; if the loopback callback cannot load, copy the complete URL from the address bar into the hidden prompt. No new callback port is opened. Never send the authorization URL, code, callback URL, credential or private state to ChatGPT. The script tests refresh rotation, read-only MCP tool discovery/status, and a one-shot private Unix socket. No image generation. If only a known completed registration has occurred and no exchange attempt exists, review state before using `resume-auth`. Do not repeat an uncertain DCR/exchange/refresh.

If anything blocks: preserve ~/.local/state/felic-flow-bridge-r1, previous state, backup, pause and attempt markers. Send only the final safe status message. No blind rerun, no automatic rollback or second restart. Review before any new operation. Source backup and state are never committed.
