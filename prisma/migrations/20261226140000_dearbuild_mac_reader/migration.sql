BEGIN;
SET LOCAL lock_timeout='5s';
-- Only a public verifier from a recent authenticated poll. No grant is issued.
ALTER TABLE "BuildChatRelay"
  ADD COLUMN "contextDigest" text,
  ADD CONSTRAINT "BuildChatRelay_context_offer" CHECK ("contextDigest" ~ '^[0-9a-f]{64}$') NOT VALID;
COMMIT;
