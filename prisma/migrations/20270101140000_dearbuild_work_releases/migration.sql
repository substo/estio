BEGIN;
SET LOCAL lock_timeout='5s';
ALTER TABLE "BuildThreadSync" ADD COLUMN "workReleases" jsonb;
-- Keep exact, one-use approval evidence separate from the replaceable status display.
CREATE TABLE "BuildWorkReleaseApproval" (
  claim uuid PRIMARY KEY, "projectId" text NOT NULL, "userId" text NOT NULL,
  "ownerVersion" uuid NOT NULL, "accountVersion" text NOT NULL,
  "threadId" text NOT NULL, branch text NOT NULL, head text NOT NULL,
  base text NOT NULL, binding text NOT NULL, created timestamptz NOT NULL DEFAULT clock_timestamp()
);
COMMIT;
