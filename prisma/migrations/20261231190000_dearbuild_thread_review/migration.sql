BEGIN;
SET LOCAL lock_timeout='5s';
-- Store only structured findings between owner-authorized passes. A checkpoint
-- never replaces the last finished analysis or private conversation history.
ALTER TABLE "BuildTrackedThread"
  ADD COLUMN progress jsonb CHECK (jsonb_typeof(progress)='object' AND octet_length(progress::text)<=262144),
  ADD COLUMN review jsonb CHECK (jsonb_typeof(review)='array' AND octet_length(review::text)<=16384),
  DROP CONSTRAINT "BuildTrackedThread_knowledge_check",
  ADD CONSTRAINT "BuildTrackedThread_knowledge_check" CHECK
    (jsonb_typeof(knowledge)='object' AND octet_length(knowledge::text)<=262144);
COMMIT;
