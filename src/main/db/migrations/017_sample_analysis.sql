-- JSON objects: label name to value, and label name to words of the post.
ALTER TABLE samples ADD COLUMN labels TEXT NOT NULL DEFAULT '{}';
ALTER TABLE samples ADD COLUMN quotes TEXT NOT NULL DEFAULT '{}';
-- Outline of the post.
ALTER TABLE samples ADD COLUMN skeleton TEXT NOT NULL DEFAULT '';
