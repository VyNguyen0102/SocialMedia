-- The proxy password is a secret of the account.
ALTER TABLE accounts ADD COLUMN proxy_type TEXT NOT NULL DEFAULT 'none';
ALTER TABLE accounts ADD COLUMN proxy_host TEXT NOT NULL DEFAULT '';
ALTER TABLE accounts ADD COLUMN proxy_port INTEGER;
ALTER TABLE accounts ADD COLUMN proxy_username TEXT NOT NULL DEFAULT '';
-- Empty: the app's default.
ALTER TABLE accounts ADD COLUMN user_agent TEXT NOT NULL DEFAULT '';
