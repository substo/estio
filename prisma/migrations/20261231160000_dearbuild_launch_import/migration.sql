BEGIN;
SET LOCAL lock_timeout='5s';
-- Preserve the existing UUID key and all knowledge revision references.
ALTER TABLE "BuildTrackedThread"
  ADD COLUMN "launchId" text CHECK ("launchId" ~ '^mcp:launch:[a-f0-9]{64}$'),
  ADD COLUMN "expectedEnvironment" uuid,
  ADD COLUMN "workLinks" jsonb,
  ADD COLUMN "archiveRequest" jsonb;
CREATE UNIQUE INDEX "BuildTrackedThread_launch" ON "BuildTrackedThread"("projectId","userId","ownerVersion","launchId");
ALTER TABLE "BuildThreadSync" ADD COLUMN "ignoredLaunch" text[] NOT NULL DEFAULT '{}';
CREATE TABLE "BuildThreadPage" (
  "projectId" text NOT NULL, "userId" text NOT NULL, "ownerVersion" uuid NOT NULL,
  "accountVersion" text NOT NULL, "threadId" uuid NOT NULL, generation uuid NOT NULL,
  cursor integer NOT NULL, payload jsonb NOT NULL CHECK (octet_length(payload::text)<=200000),
  PRIMARY KEY ("projectId","userId","ownerVersion","threadId",generation,cursor),
  FOREIGN KEY ("projectId","userId","ownerVersion","threadId")
    REFERENCES "BuildTrackedThread"("projectId","userId","ownerVersion","threadId")
    ON DELETE CASCADE ON UPDATE RESTRICT
);
COMMIT;
