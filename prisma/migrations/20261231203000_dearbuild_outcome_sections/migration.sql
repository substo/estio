BEGIN;
SET LOCAL lock_timeout='5s';
-- Keep the existing allowance per validated section. One claim can advance
-- the count by one only. Legacy results have one allowance.
ALTER TABLE "BuildTrackedThread"
  DROP CONSTRAINT "BuildTrackedThread_knowledge_check",
  DROP CONSTRAINT "BuildTrackedThread_progress_check",
  ADD CONSTRAINT "BuildTrackedThread_knowledge_check" CHECK
    (jsonb_typeof(knowledge)='object' AND octet_length(knowledge::text) <=
      262144 * greatest(1, (knowledge #>> '{coverage,section}')::numeric)),
  ADD CONSTRAINT "BuildTrackedThread_progress_check" CHECK
    (jsonb_typeof(progress)='object' AND octet_length(progress::text) <=
      262144 * greatest(1, (progress #>> '{coverage,section}')::numeric));
COMMIT;
