-- When a free trial ends, as Polar reports it (an ISO date and time, UTC),
-- so the account page and the mail app can say "free until ...". Empty once
-- the trial is over or the subscription has ended.
ALTER TABLE users ADD COLUMN trial_end TEXT;
