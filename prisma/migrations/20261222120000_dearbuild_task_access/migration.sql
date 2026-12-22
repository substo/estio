-- Mac observations only. Existing rows have no verified permission report.
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE "BuildChatRelay" ADD COLUMN "taskAccess" text,
  ADD CONSTRAINT "BuildChatRelay_task_access" CHECK (
    "taskAccess" IS NULL OR ("taskAccess" IN ('approval-required','full-access') AND cardinality(routes)>0)
  ) NOT VALID;
ALTER TABLE "BuildChatTurn" ADD COLUMN "taskAccess" text,
  ADD CONSTRAINT "BuildChatTurn_task_access" CHECK (
    "taskAccess" IS NULL OR ("taskAccess" IN ('approval-required','full-access') AND workflow IS NOT NULL AND "t3Thread" IS NOT NULL)
  ) NOT VALID;
COMMIT;
