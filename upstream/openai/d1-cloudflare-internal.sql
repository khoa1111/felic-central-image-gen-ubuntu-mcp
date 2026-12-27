-- Directly recovered Cloudflare-managed internal DDL.
-- Record for audit only; do not create in Ubuntu application DB unless a verified dependency requires it.
CREATE TABLE _cf_KV ( key TEXT PRIMARY KEY, value BLOB ) WITHOUT ROWID;
