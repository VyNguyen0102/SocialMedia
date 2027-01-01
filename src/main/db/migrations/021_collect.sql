-- Pages that the app scanned for posts.
CREATE TABLE collect_sources (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL,
  url TEXT NOT NULL,
  name TEXT NOT NULL,
  -- Time of the last scan that was saved, or null.
  scanned_at TEXT,
  UNIQUE (platform, url)
);

CREATE TABLE collect_runs (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES collect_sources (id) ON DELETE CASCADE,
  account_id TEXT REFERENCES accounts (id) ON DELETE SET NULL,
  -- Address that the run opens; the source has it without the order of the posts.
  url TEXT NOT NULL,
  percent INTEGER NOT NULL,
  -- Null: until the end of the page.
  max_posts INTEGER,
  started_at TEXT NOT NULL,
  -- Null while the run is not saved yet.
  finished_at TEXT
);

-- Every post that was seen, also those that were not saved as samples.
CREATE TABLE collected_posts (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES collect_sources (id) ON DELETE CASCADE,
  -- The run that saw it first, and the last one.
  first_run_id TEXT NOT NULL REFERENCES collect_runs (id) ON DELETE CASCADE,
  run_id TEXT NOT NULL REFERENCES collect_runs (id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  channel TEXT NOT NULL,
  link TEXT NOT NULL,
  -- As in samples.
  text_hash TEXT NOT NULL,
  -- The post as JSON; null once its run is saved.
  post TEXT,
  likes INTEGER,
  comments INTEGER,
  -- 1: a scan saved it as a sample.
  saved INTEGER NOT NULL DEFAULT 0,
  seen_at TEXT NOT NULL
);

CREATE INDEX collected_posts_text ON collected_posts (source_id, text_hash);
CREATE INDEX collected_posts_link ON collected_posts (source_id, link) WHERE link <> '';
CREATE INDEX collected_posts_run ON collected_posts (run_id);
CREATE INDEX collected_posts_first_run ON collected_posts (first_run_id);
CREATE INDEX collected_posts_saved ON collected_posts (platform, text_hash) WHERE saved = 1;
