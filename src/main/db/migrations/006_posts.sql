CREATE TABLE posts (
  id TEXT PRIMARY KEY,
  text TEXT NOT NULL,
  link TEXT NOT NULL,
  source TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE post_media (
  post_id TEXT NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  -- Null when the media was deleted after the post was published.
  media_id TEXT REFERENCES media (id) ON DELETE SET NULL,
  deleted_name TEXT,
  PRIMARY KEY (post_id, position)
);

CREATE INDEX post_media_media ON post_media (media_id);

CREATE TABLE post_targets (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
  -- Null when the account was deleted; account_name keeps its name.
  account_id TEXT REFERENCES accounts (id) ON DELETE SET NULL,
  account_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  scheduled_at TEXT,
  UNIQUE (post_id, account_id)
);

CREATE INDEX post_targets_account ON post_targets (account_id);
