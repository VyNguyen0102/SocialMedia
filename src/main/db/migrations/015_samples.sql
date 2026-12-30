-- Posts of real people that the user keeps as a reference for new posts.
CREATE TABLE samples (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL,
  text TEXT NOT NULL,
  -- Same for texts that only differ in spaces or upper case.
  text_hash TEXT NOT NULL,
  channel TEXT NOT NULL,
  link TEXT NOT NULL,
  -- YYYY-MM-DD, or null if not known.
  published_on TEXT,
  note TEXT NOT NULL,
  favorite INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (platform, text_hash)
);

-- Numbers as the user saw them on a day. Null: not known.
CREATE TABLE sample_metrics (
  sample_id TEXT NOT NULL REFERENCES samples (id) ON DELETE CASCADE,
  -- Local day as YYYY-MM-DD.
  recorded_on TEXT NOT NULL,
  views INTEGER,
  likes INTEGER,
  comments INTEGER,
  shares INTEGER,
  PRIMARY KEY (sample_id, recorded_on)
);

CREATE TABLE sample_tags (
  sample_id TEXT NOT NULL REFERENCES samples (id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  name TEXT NOT NULL,
  PRIMARY KEY (sample_id, position)
);

CREATE TABLE sample_media (
  sample_id TEXT NOT NULL REFERENCES samples (id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  media_id TEXT NOT NULL REFERENCES media (id) ON DELETE CASCADE,
  PRIMARY KEY (sample_id, position)
);

CREATE INDEX sample_media_media ON sample_media (media_id);
