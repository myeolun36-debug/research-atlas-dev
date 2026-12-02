-- Additive migration: keep your existing publications/annotations/journals tables untouched.
CREATE TABLE IF NOT EXISTS atlas_records (
 id TEXT NOT NULL, owner_id TEXT NOT NULL, kind TEXT NOT NULL,
 payload TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1,
 updated_at TEXT NOT NULL,
 PRIMARY KEY(owner_id,id)
);
CREATE INDEX IF NOT EXISTS idx_atlas_records_owner ON atlas_records(owner_id,updated_at);
CREATE TABLE IF NOT EXISTS atlas_applied_operations (
 operation_id TEXT PRIMARY KEY, owner_id TEXT NOT NULL,
 record_id TEXT NOT NULL, revision INTEGER NOT NULL,
 applied_at TEXT NOT NULL
);
