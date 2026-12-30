CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL,
  type TEXT NOT NULL,
  auth_mode TEXT NOT NULL,
  external_id TEXT,
  name TEXT NOT NULL,
  avatar_path TEXT,
  status TEXT NOT NULL,
  last_checked_at TEXT,
  last_check_error TEXT,
  partition TEXT,
  settings TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Browser accounts may share a Facebook user; the UI shows a warning for them.
CREATE UNIQUE INDEX accounts_external_id ON accounts (platform, external_id)
  WHERE external_id IS NOT NULL AND auth_mode = 'api';

CREATE TABLE tags (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL UNIQUE,
  color TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE account_tags (
  account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL REFERENCES tags (id) ON DELETE CASCADE,
  PRIMARY KEY (account_id, tag_id)
);

CREATE INDEX account_tags_tag ON account_tags (tag_id);

-- Work outside the database that must be finished after an account is deleted.
CREATE TABLE pending_cleanup (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  target TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TEXT NOT NULL
);
