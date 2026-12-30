CREATE TABLE secrets (
  owner_type TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  name TEXT NOT NULL,
  ciphertext BLOB NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (owner_type, owner_id, name)
);
