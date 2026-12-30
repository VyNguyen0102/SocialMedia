-- The user posted it and told the app.
ALTER TABLE post_targets ADD COLUMN posted_manually INTEGER NOT NULL DEFAULT 0;
-- Set while the user posts by hand with the app's help: the status to go back to.
ALTER TABLE post_targets ADD COLUMN assisted_from_status TEXT;
-- No reminder before this time.
ALTER TABLE post_targets ADD COLUMN snoozed_until TEXT;
