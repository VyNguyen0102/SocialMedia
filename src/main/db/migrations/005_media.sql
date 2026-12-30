CREATE TABLE media (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  -- Relative to userData/media, so a backup works on another computer.
  file_path TEXT NOT NULL,
  sha256 TEXT NOT NULL UNIQUE,
  mime TEXT NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  duration REAL,
  size INTEGER NOT NULL,
  source TEXT NOT NULL,
  prompt TEXT,
  parent_id TEXT REFERENCES media (id) ON DELETE SET NULL,
  original_name TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX media_parent ON media (parent_id);
