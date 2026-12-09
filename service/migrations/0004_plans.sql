-- Two plans, each paid by the month or by the year: four products at Polar.
--
-- Which of them an account's running subscription is for ("ai-month",
-- "ai-year", "plus-month" or "plus-year"), and when it renews (an
-- ISO date and time, UTC), both as Polar reports them. Empty without a
-- running subscription.
ALTER TABLE users ADD COLUMN plan TEXT;
ALTER TABLE users ADD COLUMN renews TEXT;
