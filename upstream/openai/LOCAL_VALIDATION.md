# Local validation

- Source fingerprint: PASS (32,099 LF bytes, FNV-1a 5b14b662 matches live browser clipboard).
- SHA-256: 2365e1befc228785d291bf5f2025723607eca2353688f38d679941de32caacf8
- TOML syntax: PASS (Python tomllib). No Wrangler CLI validation or deployment.
- JSON syntax: PASS.
- SQLite application DDL: PASS in an isolated in-memory database; expected three tables and one explicit index. Internal DDL separately parsed.
- Common hardcoded OpenAI-key and PEM private-key pattern scan: PASS (no matches; not a guarantee against all secret formats).
- No external API calls or paid generation. No original tests recovered.
