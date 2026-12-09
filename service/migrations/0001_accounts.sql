-- Everything this service keeps. No password, no mail text, no request,
-- no answer, no address of a computer.

-- One row per customer. It is created when Polar reports a trial or a paid
-- subscription, never before.
CREATE TABLE users (
  id            TEXT    PRIMARY KEY,           -- UUID, also the customer's external id at Polar
  email         TEXT    NOT NULL UNIQUE,       -- lowercased, as Polar holds it
  paid          INTEGER NOT NULL DEFAULT 0,    -- 1 while Polar reports a trial or a paid subscription
  token_version INTEGER NOT NULL DEFAULT 0     -- raised by "Sign out everywhere"; ends every token
) WITHOUT ROWID;

-- One waiting code per address, for sign-up and sign-in alike. A row goes
-- when its code is used, guessed wrong five times, or replaced.
CREATE TABLE codes (
  email   TEXT    PRIMARY KEY,                 -- lowercased
  hash    TEXT    NOT NULL,                    -- HMAC of the code with the Worker's secret
  expires INTEGER NOT NULL,                    -- seconds since 1970; 10 minutes after it was sent
  tries   INTEGER NOT NULL DEFAULT 0           -- wrong guesses
) WITHOUT ROWID;

-- Tokens used per account per day, for the daily and weekly limits and for
-- statistics on how much the service is used. Rows stay until the account
-- is deleted.
CREATE TABLE usage (
  day     TEXT    NOT NULL,                    -- server UTC date, YYYY-MM-DD
  user_id TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tokens  INTEGER NOT NULL DEFAULT 0,          -- input plus output
  PRIMARY KEY (day, user_id)
) WITHOUT ROWID;
