-- Required by the /api/sync GET query. Apply locally before testing.
-- If you already added deleted_at to the local database manually, skip this migration.
ALTER TABLE atlas_records ADD COLUMN deleted_at TEXT;
