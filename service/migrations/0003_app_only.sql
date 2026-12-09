-- Sign-up moved from the service's web pages into the mail app.
--
-- A users row is now created as soon as an address is proven with a mailed
-- code (paid = 0), so the app can open Polar's payment page for it. Before,
-- a row appeared only once Polar reported a subscription.

-- How many code mails went to one address on one day, so the service cannot
-- be used to fill someone's inbox. The address is not stored: `who` is an
-- HMAC of it with the Worker's secret. Rows of earlier days are deleted the
-- next time anyone asks for a code.
CREATE TABLE mailed (
  day   TEXT    NOT NULL,                      -- server UTC date, YYYY-MM-DD
  who   TEXT    NOT NULL,                      -- HMAC of the lowercased address
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, who)
) WITHOUT ROWID;
