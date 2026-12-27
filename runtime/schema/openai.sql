-- Directly recovered application DDL from sqlite_master; ordered for safe NEW database initialization.
-- No production records included. Do not run against production.
CREATE TABLE cloud_jobs(id TEXT PRIMARY KEY, quote_id TEXT NOT NULL UNIQUE, status TEXT NOT NULL, day TEXT NOT NULL, reservation_milli INTEGER NOT NULL, model TEXT NOT NULL, size TEXT NOT NULL, quality TEXT NOT NULL, body TEXT NOT NULL, created INTEGER NOT NULL, output_bytes INTEGER, openai_request_id TEXT, error TEXT);
CREATE TABLE codes(hash TEXT PRIMARY KEY, challenge TEXT NOT NULL, client TEXT NOT NULL, redirect TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE quotes(id TEXT PRIMARY KEY, body TEXT NOT NULL, reservation_milli INTEGER NOT NULL, expires INTEGER NOT NULL);
CREATE INDEX cloud_jobs_day ON cloud_jobs(day);
