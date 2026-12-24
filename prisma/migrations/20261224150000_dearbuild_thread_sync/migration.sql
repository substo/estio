-- A single bounded inventory and one outstanding request per owner generation.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE "BuildThreadSync" (
  "projectId" text NOT NULL, "userId" text NOT NULL, "ownerVersion" uuid NOT NULL, "accountVersion" text NOT NULL,
  revision uuid NOT NULL DEFAULT gen_random_uuid(), inventory jsonb NOT NULL DEFAULT '[]',
  requested timestamptz, instruction jsonb, claim uuid UNIQUE, released boolean NOT NULL DEFAULT false,
  checked timestamptz, result text, replacements jsonb NOT NULL DEFAULT '{}',
  PRIMARY KEY ("projectId","userId","ownerVersion"),
  FOREIGN KEY ("projectId","userId") REFERENCES "BuildProjectMember"("projectId","userId") ON DELETE RESTRICT,
  CHECK (jsonb_typeof(inventory)='array' AND jsonb_array_length(inventory)<=100),
  CHECK (instruction IS NULL OR requested IS NOT NULL),
  CHECK (NOT released OR (claim IS NOT NULL AND instruction IS NOT NULL))
);
COMMIT;
