BEGIN;
SET LOCAL lock_timeout='5s';
-- Preserve explicitly filed editions. Project discoveries have no product authority.
ALTER TABLE "BuildTrackedThread" DROP CONSTRAINT "BuildTrackedThread_app_check",
  ADD CONSTRAINT "BuildTrackedThread_app_check" CHECK (app IN ('estio','substo','project'));
ALTER TABLE "BuildThreadSync" ADD COLUMN ignored uuid[] NOT NULL DEFAULT '{}';
COMMIT;
