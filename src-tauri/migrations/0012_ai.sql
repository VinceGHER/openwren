-- Version 12: the optional AI features. Every request to a model is listed, so the
-- user can read what left this computer; a summary is kept so it is not asked for
-- twice; and the user's own notes on a contact are stored by address.

CREATE TABLE ai_requests (
  id            INTEGER PRIMARY KEY,
  at            INTEGER NOT NULL,            -- Unix seconds, UTC
  kind          TEXT NOT NULL,               -- 'summary', 'reply', 'draft', 'rewrite' or 'ask'
  subject       TEXT NOT NULL DEFAULT '',    -- what it was about, for the list in Settings
  host          TEXT NOT NULL DEFAULT '',    -- the server it went to; empty when held back
  result        TEXT NOT NULL CHECK (result IN ('sent', 'held')),
  reason        TEXT NOT NULL DEFAULT '',    -- why it was held back
  sent_text     TEXT NOT NULL DEFAULT ''     -- exactly what left this computer
);
CREATE INDEX ai_requests_by_time ON ai_requests (at);

CREATE TABLE ai_summaries (
  message_id    INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  text          TEXT NOT NULL,
  request_id    INTEGER NOT NULL             -- the ai_requests row, which may be gone after 30 days
);

CREATE TABLE contact_notes (
  address       TEXT PRIMARY KEY,            -- lowercased
  notes         TEXT NOT NULL DEFAULT '[]'   -- JSON array of text, in the user's order
);
