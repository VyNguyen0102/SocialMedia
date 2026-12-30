CREATE TABLE video_jobs (
  id TEXT PRIMARY KEY,
  -- Not a foreign key: a job stays when its provider is deleted.
  provider_id TEXT NOT NULL,
  prompt TEXT NOT NULL,
  -- JSON: aspect and duration.
  params TEXT NOT NULL,
  -- queued, running, succeeded, failed or cancelled
  status TEXT NOT NULL,
  progress INTEGER,
  queue_position INTEGER,
  -- Null while running: the request was sent, but no answer has come yet.
  external_id TEXT,
  error_code TEXT,
  error TEXT,
  -- The provider may still charge for a canceled job.
  may_charge INTEGER NOT NULL DEFAULT 0,
  media_id TEXT REFERENCES media (id) ON DELETE SET NULL,
  -- The draft that gets the video; account_id if only one account shows it.
  post_id TEXT REFERENCES posts (id) ON DELETE SET NULL,
  account_id TEXT REFERENCES accounts (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT
);
CREATE INDEX video_jobs_status ON video_jobs (status);
