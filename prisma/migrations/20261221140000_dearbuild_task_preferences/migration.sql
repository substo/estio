-- A preference is not an approval. Keep it separate from queued work.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE TABLE "BuildChatPreference" (
  "projectId" text NOT NULL,
  "userId" text NOT NULL,
  "ownerVersion" uuid NOT NULL,
  revision uuid NOT NULL DEFAULT gen_random_uuid(),
  settings jsonb NOT NULL,
  updated timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY ("projectId","userId","ownerVersion"),
  FOREIGN KEY ("projectId","userId") REFERENCES "BuildProjectMember"("projectId","userId") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CHECK (jsonb_typeof(settings)='object' AND settings - ARRAY['mode','models','independent','maxSteps','chatModel'] = '{}'::jsonb
    AND octet_length(settings::text) <= 1024)
);
COMMIT;
