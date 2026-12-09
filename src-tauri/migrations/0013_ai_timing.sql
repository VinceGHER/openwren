-- Version 13: how long the model took to answer a request, and which model it was, so
-- models can be compared. Both are empty for a request that was held back, and the model
-- is empty for OpenWren AI, where the service chooses it.
ALTER TABLE ai_requests ADD COLUMN took_ms INTEGER;
ALTER TABLE ai_requests ADD COLUMN model TEXT NOT NULL DEFAULT '';
