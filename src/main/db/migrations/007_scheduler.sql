-- Failures since the last success or manual retry.
ALTER TABLE post_targets ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE post_targets ADD COLUMN last_error_code TEXT;
ALTER TABLE post_targets ADD COLUMN last_error TEXT;
ALTER TABLE post_targets ADD COLUMN external_post_id TEXT;
ALTER TABLE post_targets ADD COLUMN permalink TEXT;
ALTER TABLE post_targets ADD COLUMN posted_at TEXT;
ALTER TABLE post_targets ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';

CREATE INDEX post_targets_schedule ON post_targets (status, scheduled_at);

CREATE TABLE publish_attempts (
  id INTEGER PRIMARY KEY,
  target_id TEXT NOT NULL REFERENCES post_targets (id) ON DELETE CASCADE,
  account_name TEXT NOT NULL,
  attempted_at TEXT NOT NULL,
  result TEXT NOT NULL,
  error_code TEXT,
  error_message TEXT
);

CREATE INDEX publish_attempts_target ON publish_attempts (target_id);
