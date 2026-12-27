# Missing and unverified components

- Original unbundled auth.mjs and worker.mjs: names present in bundle markers, individual files not exposed in Dashboard file tree.
- worker.js.map: referenced by final sourceMappingURL comment; not listed in deployed editor. Actual source map unavailable; no synthetic map included.
- Original Wrangler file, package.json, dependency lockfile, build scripts, original tests and test fixtures: not present in deployed file tree; not recovered. The TOML included is a reconstruction, not an original build project.
- Exact Wrangler CLI version, original bundling options, account-level quotas, CPU/wall-time limits, source repository and deployment-side metadata beyond visible settings: unverified, not guessed. No CLI/API deployment attempted.
- Original migration files and migration history: not recovered. Current D1 schema was recovered directly instead.
- D1 system-managed autoindexes with NULL SQL were intentionally excluded by the authorized query; the UNIQUE/PRIMARY KEY declarations in table DDL recreate appropriate SQLite autoindexes. No explicit triggers or views appeared.
- D1 user/job rows, OAuth tokens/codes, queue messages and generated R2 assets deliberately excluded.
- Secret values deliberately excluded. Dashboard displayed names only with encrypted values.
- Ubuntu Docker architecture, SQLite WAL tuning, NAS storage paths/permissions, OAuth redirect origin and endpoint compatibility remain to be designed and tested. This archive is recovery evidence, not a production-ready migration.
- No paid generation requests, external API tests, Cloudflare writes or deployment actions were performed. Cloudflare Quick Edit automatically previewed GET /, which returned Not found; no paid endpoints were called.
