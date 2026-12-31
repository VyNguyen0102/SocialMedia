-- What the user wants to remember about the account; simple HTML, empty if there is none.
ALTER TABLE accounts ADD COLUMN note TEXT NOT NULL DEFAULT '';
