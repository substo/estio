BEGIN;
SET LOCAL lock_timeout='5s';
-- NULL preserves earlier per-thread choices. False pauses subsequent automatic jobs.
ALTER TABLE "BuildThreadSync" ADD COLUMN "launchAnalysis" boolean;
COMMIT;
