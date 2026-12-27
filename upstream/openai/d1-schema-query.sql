-- Exact authorized read-only query (executed once in Cloudflare D1 console).
SELECT type, name, tbl_name, sql
FROM sqlite_master
WHERE sql IS NOT NULL
  AND name NOT LIKE 'sqlite_%'
ORDER BY type, name;
