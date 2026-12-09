-- Waiting sign-in codes no longer hold the address in plain text. A row is found by an HMAC of the
-- address (keyed with the Worker's SECRET), which the service can compute from the address a
-- request carries but nobody can read back. An address that never becomes an account is then not
-- stored anywhere. Codes waiting at the moment of this change stop working; they are asked again.
DROP TABLE codes;
CREATE TABLE codes (
  who     TEXT    PRIMARY KEY,                 -- HMAC of the lowercased address with the Worker's secret
  hash    TEXT    NOT NULL,                    -- HMAC of the code with the Worker's secret
  expires INTEGER NOT NULL,                    -- seconds since 1970; 10 minutes after it was sent
  tries   INTEGER NOT NULL DEFAULT 0           -- guesses taken
) WITHOUT ROWID;
