BEGIN;
SET LOCAL lock_timeout='5s';
-- An explicit owner grant applies only to this project, membership and account.
ALTER TABLE "BuildThreadSync"
  ADD COLUMN "historyEnabled" boolean NOT NULL DEFAULT false,
  ADD COLUMN "historyClaim" uuid,
  ADD COLUMN "historyCursor" integer NOT NULL DEFAULT 0 CHECK ("historyCursor">=0),
  ADD COLUMN "historySeen" bigint NOT NULL DEFAULT 0 CHECK ("historySeen">=0),
  ADD COLUMN "historyComplete" boolean NOT NULL DEFAULT false;
ALTER TABLE "BuildTrackedThread"
  ADD COLUMN historical boolean NOT NULL DEFAULT false,
  DROP CONSTRAINT "BuildTrackedThread_knowledge_check",
  ADD CONSTRAINT "BuildTrackedThread_knowledge_check" CHECK
    (jsonb_typeof(knowledge)='object' AND octet_length(knowledge::text)<=65536);
-- Keep old analyses as evidence only. Stopping tracking deletes all its evidence.
CREATE TABLE "BuildThreadKnowledgeRevision" (
  "projectId" text NOT NULL, "userId" text NOT NULL, "ownerVersion" uuid NOT NULL,
  "accountVersion" text NOT NULL, "threadId" uuid NOT NULL, revision uuid NOT NULL,
  saved timestamptz NOT NULL DEFAULT clock_timestamp(), knowledge jsonb NOT NULL,
  PRIMARY KEY ("projectId","userId","ownerVersion","threadId",revision),
  FOREIGN KEY ("projectId","userId","ownerVersion","threadId")
    REFERENCES "BuildTrackedThread"("projectId","userId","ownerVersion","threadId")
    ON DELETE CASCADE ON UPDATE RESTRICT
);
COMMIT;
