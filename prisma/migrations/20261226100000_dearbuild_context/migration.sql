BEGIN;
SET LOCAL lock_timeout='5s';
-- No implicit grants. A rotated or revoked key has no usable previous generation.
CREATE TABLE "BuildContextGrant" (
  "projectId" text NOT NULL CHECK ("projectId"='estio-pilot'),
  "userId" text NOT NULL,
  "ownerVersion" uuid NOT NULL,
  "accountVersion" text NOT NULL,
  policy text NOT NULL,
  revision uuid NOT NULL DEFAULT gen_random_uuid(),
  digest text UNIQUE CHECK (digest ~ '^[0-9a-f]{64}$'),
  expires timestamptz,
  PRIMARY KEY ("projectId","userId"),
  FOREIGN KEY ("projectId","userId") REFERENCES "BuildProjectMember"("projectId","userId")
    ON DELETE CASCADE ON UPDATE RESTRICT,
  CHECK ((digest IS NULL) = (expires IS NULL))
);
COMMIT;
