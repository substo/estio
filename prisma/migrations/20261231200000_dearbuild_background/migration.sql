BEGIN;
SET LOCAL lock_timeout='5s';
-- Positive values count authorized sections including a claimed section.
-- Zero means the allowance was used. Minus one is an explicit stop.
ALTER TABLE "BuildTrackedThread"
  ADD COLUMN background integer CHECK (background BETWEEN -1 AND 8),
  ADD COLUMN "oneTime" boolean NOT NULL DEFAULT false;
ALTER TABLE "BuildThreadSync" ADD COLUMN focus text;
COMMIT;
