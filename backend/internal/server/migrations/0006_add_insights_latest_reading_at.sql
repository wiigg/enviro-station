ALTER TABLE insights_snapshots
ADD COLUMN IF NOT EXISTS latest_reading_at BIGINT;
