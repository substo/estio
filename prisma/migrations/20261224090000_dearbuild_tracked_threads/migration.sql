BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE TABLE "BuildTrackedThread" (
  "projectId" text NOT NULL, "userId" text NOT NULL, "ownerVersion" uuid NOT NULL,
  "accountVersion" text NOT NULL, "threadId" uuid NOT NULL, app text NOT NULL CHECK (app IN ('estio','substo')),
  revision uuid NOT NULL DEFAULT gen_random_uuid(),
  outcome text NOT NULL DEFAULT 'open' CHECK (outcome IN ('open','blocked','review','done')),
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 1200),
  snapshot jsonb CHECK (jsonb_typeof(snapshot)='object' AND octet_length(snapshot::text) <= 8192),
  requested timestamptz(3) DEFAULT clock_timestamp(), checked timestamptz(3),
  claim uuid, "claimAt" timestamptz(3),
  PRIMARY KEY ("projectId","userId","ownerVersion","threadId"),
  FOREIGN KEY ("projectId","userId") REFERENCES "BuildProjectMember"("projectId","userId") ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE INDEX "BuildTrackedThread_queue" ON "BuildTrackedThread"(requested);
COMMIT;
