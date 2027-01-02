-- Version 15: new mail that still has to be announced. Set in the same step as the message is
-- stored, so mail is announced even if the app was ended just after storing it.
ALTER TABLE messages ADD COLUMN announce INTEGER NOT NULL DEFAULT 0;
CREATE INDEX messages_to_announce ON messages (account_id) WHERE announce = 1;
