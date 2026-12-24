BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE "BuildTrackedThread"
  ADD COLUMN knowledge jsonb CHECK (jsonb_typeof(knowledge)='object' AND octet_length(knowledge::text)<=32768),
  ADD COLUMN analysis text CHECK (analysis IN ('queued','failed'));
COMMIT;
