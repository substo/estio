-- Only the first turn of a coding task holds its T3 organization receipt.
-- An absent value preserves previous task behavior. No historical backfill.
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE "BuildChatTurn" ADD COLUMN "t3Settlement" jsonb,
  ADD CONSTRAINT "BuildChatTurn_settlement" CHECK ("t3Settlement" IS NULL OR
    (ordinal = 1 AND workflow IS NOT NULL AND jsonb_typeof("t3Settlement") = 'object'
      AND "t3Settlement" ? 'state' AND ("t3Settlement"->>'state') IS NOT NULL
      AND "t3Settlement"->>'state' IN ('auto','requested','checking','settled','review')));
COMMIT;
