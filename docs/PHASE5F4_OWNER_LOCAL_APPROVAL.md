# Phase 5F.4 — local owner OAuth approval recovery

## Observed failure

The existing R1 client already registered; its browser approval page loads. Chrome showed a cancelled POST and the actual CSP error: form-action allows self and ChatGPT, but not the R1 callback on localhost. The owner reported the actual approve handler: GET /authorize returns a redirect to /oauth/approve?request=...; POST /oauth/approve expects form fields request and key, accepts no Origin for a native client, requires the owner key, checks pending expiry, key hash and rate limit, consumes the pending request, generates an authorization code, and redirects to the bound callback (303). The browser CSP is deliberately unchanged.

## Owner operation

Close the incomplete browser tab and interrupt the previous terminal prompt with Ctrl+C. Do not run bootstrap-r1 or the installer again. In the existing repository:

```bash
cd ~/felic-central-image-gen-ubuntu-mcp
git pull --ff-only && python3 -B phase5f4/owner_local_approval.py
```

Enter the existing OAuth owner approval key at the hidden prompt (not an API key). It is never printed, written, put on argv or sent outside the explicit 127.0.0.1:8787 service. The new CLI requires the existing successful Phase 5F.3 restart marker and registered bound client, no exchange or refresh attempt, no existing token, and no prior local approval attempt. It creates one new pending approval with fresh PKCE state, submits the same owner-approved POST once, validates the exact callback/state/code using Phase 5F.3, exchanges on loopback, persists the private token, tests refresh and read-only MCP status through a one-shot Unix socket. No browser, new registration, service restart, generation, or CSP weakening. No owner secret is stored in the repository.

If BLOCKED, preserve all state; report only the safe error. Do not repeat authorization or refresh blindly. If the owner key is rejected with HTTP 403, explicitly review the failed marker and confirm the correct key before any further attempt; if the response is uncertain, no automatic retry. Existing browser pending requests expire naturally. Seven local fixture tests PASS; actual owner approval and live refresh/read-only probe are not yet accepted.
