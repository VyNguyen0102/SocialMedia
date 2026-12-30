-- Templates the user added, and edited texts of the built-in ones.
CREATE TABLE prompt_templates (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE post_variations (
  post_id TEXT NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  -- Null: the text of the post.
  text TEXT,
  -- JSON array in the order of the post. Null: the media of the post.
  media_ids TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (post_id, account_id)
);
