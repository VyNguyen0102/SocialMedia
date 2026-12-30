-- Set when a check could not be done, for example without a network. The status stays.
ALTER TABLE accounts ADD COLUMN last_check_failed_at TEXT;
