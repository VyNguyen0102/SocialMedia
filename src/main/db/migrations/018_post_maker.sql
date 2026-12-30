-- What the user sells; the facts for new posts.
CREATE TABLE products (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  highlights TEXT NOT NULL,
  audience TEXT NOT NULL,
  problem TEXT NOT NULL,
  offer TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- The samples a post was written from.
CREATE TABLE post_samples (
  post_id TEXT NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
  sample_id TEXT NOT NULL REFERENCES samples (id) ON DELETE CASCADE,
  PRIMARY KEY (post_id, sample_id)
);

CREATE INDEX post_samples_sample ON post_samples (sample_id);
