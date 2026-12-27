# GitHub + Cloudflare free-tier deployment

1. Create a **private** GitHub repository named felic-gemini-mcp, with main as default. Grant the ChatGPT GitHub connector access if needed.
2. In your normal trusted browser, sign in at https://dash.cloudflare.com/. Ensure Workers remains Free. Activate R2 only if you accept its metered overage terms; R2 free allowance is not a guaranteed hard cap. No paid Workers subscription is needed. Set spending limit where available. Ensure workers.dev subdomain is registered.
3. Create a scoped custom Cloudflare API token in https://dash.cloudflare.com/profile/api-tokens with Account permissions Workers Scripts Write (Edit), D1 Write (Edit), Workers R2 Storage Write (Edit), Account Settings Read. Restrict Account Resources to the intended Felic account. Wrangler may require additional narrowly scoped read permissions (see its error). Do not grant DNS, global API token creation, billing or zone editing. Token only shown once; do not paste into chat. Use expiration and rotate/revoke as needed. New resources require product scope; tighten to specific resources after provisioning if supported.
4. Repo Settings → Secrets and variables → Actions → New repository secret:
   - CLOUDFLARE_API_TOKEN: scoped token
   - CLOUDFLARE_ACCOUNT_ID: exact 32-character account ID
   - GEMINI_API_KEY: key from Google AI Studio paid API project
   - SIGNING_SECRET: separate random hex secret at least 32 characters
   - OWNER_ACCESS_CODE: separate random hex secret at least 32 characters (save in your password manager; required on MCP auth page)
   Generate the last two with a trusted password manager or locally using openssl rand -hex 32 twice.
5. Actions → Deploy Felic Gemini MCP → Run workflow (main). It runs mock tests, provisions named D1/R2 resources, adds seven-day expiration for results/ without replacing unrelated lifecycle rules, migrates D1, deploys and securely uploads Worker secrets. Do not proceed if an unexpected resource, billing requirement or permission appears.
6. Read deployment logs for the Worker URL. Open /health and verify configured:true. Add its /mcp URL to ChatGPT with OAuth. Authenticate only at your deployed Worker domain. Run one authorized paid 1K test after agreement on cost.
7. Optional: create repository Actions variable AUTO_DEPLOY=true to deploy subsequent pushes to main. Leave unset until initial tests succeed. Only grant trusted people write access to main; anyone who can change deployment workflow can potentially access its secrets. Consider branch protection and environment protection where supported. R2 lifecycle and API quotas should be monitored.

Expected base cost $0 within Cloudflare/GitHub allowances, Gemini charges separately. No workflow has been run against live Cloudflare yet. See README for limitations. At present the Worker offers text-to-image, quotes, status and browser-side original image download, not image editing or reliable 8K.
