CREATE TABLE IF NOT EXISTS records (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('publication','annotation','journal','concept','connection','reading_session')),
  publication_id TEXT,
  payload TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_records_owner_kind ON records(owner_id, kind);
CREATE INDEX IF NOT EXISTS idx_records_owner_updated ON records(owner_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_records_publication ON records(owner_id, publication_id);
CREATE TABLE IF NOT EXISTS applied_operations (
  operation_id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  record_id TEXT NOT NULL,
  applied_at TEXT NOT NULL
);
