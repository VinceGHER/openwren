-- Version 14: files dropped onto a message being written. The content is kept encrypted in
-- a file of its own; its key is here, in the encrypted database, and goes when the copy goes.
CREATE TABLE dropped_files (
  path          TEXT PRIMARY KEY,   -- as in a draft's list of attachments
  key           BLOB NOT NULL,
  kept_at       INTEGER NOT NULL,
  outbox_id     INTEGER             -- the message waiting to be sent with it, if any
);
