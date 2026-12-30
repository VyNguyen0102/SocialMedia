-- When the target got its current status. ISO time.
ALTER TABLE post_targets ADD COLUMN status_changed_at TEXT NOT NULL DEFAULT '';
-- What stays known about the account after it is deleted.
ALTER TABLE post_targets ADD COLUMN account_key TEXT NOT NULL DEFAULT '';
ALTER TABLE post_targets ADD COLUMN account_platform TEXT NOT NULL DEFAULT 'facebook';
ALTER TABLE post_targets ADD COLUMN account_type TEXT NOT NULL DEFAULT 'fanpage';

UPDATE post_targets SET
  status_changed_at = COALESCE(posted_at, updated_at),
  -- Targets of accounts deleted before this version are grouped by name.
  account_key = COALESCE(account_id, 'deleted:' || account_name);
UPDATE post_targets SET account_platform = a.platform, account_type = a.type
  FROM accounts a WHERE a.id = post_targets.account_id;

CREATE TRIGGER post_targets_account_snapshot AFTER INSERT ON post_targets
WHEN NEW.account_id IS NOT NULL
BEGIN
  UPDATE post_targets SET
    account_key = NEW.account_id,
    account_platform = (SELECT platform FROM accounts WHERE id = NEW.account_id),
    account_type = (SELECT type FROM accounts WHERE id = NEW.account_id)
  WHERE id = NEW.id;
END;

CREATE INDEX post_targets_changed ON post_targets (status, status_changed_at);
