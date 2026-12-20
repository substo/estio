-- One-time enrollment for the private lookup pilot. Never follow a future
-- administrator change or override any prior membership or revocation.
BEGIN;
SET LOCAL lock_timeout = '5s';
LOCK TABLE public."User" IN SHARE MODE;
LOCK TABLE public."BuildProjectMember" IN SHARE ROW EXCLUSIVE MODE;

WITH admins AS (
    SELECT id, "clerkId" FROM public."User"
    WHERE "authRealm" = 'estio' AND "platformRole" = 'PLATFORM_ADMIN'
)
INSERT INTO public."BuildProjectMember" ("projectId", "userId", role)
SELECT 'estio-pilot', id, 'OWNER'
FROM admins
WHERE (SELECT count(*) FROM admins) = 1
  AND length(btrim("clerkId")) > 0
  AND NOT EXISTS (
      SELECT 1 FROM public."BuildProjectMember" WHERE "projectId" = 'estio-pilot'
  );

COMMIT;
