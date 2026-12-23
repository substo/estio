-- Optional operator installation by the non-login admission owner.
-- This file neither creates logins nor grants runtime access.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL search_path = pg_catalog, pg_temp;
CREATE SCHEMA review_access;
REVOKE ALL ON SCHEMA review_access FROM PUBLIC;

-- The host can check availability without taking any user or project lock.
CREATE FUNCTION review_access.ready()
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp SET row_security = off AS $$
BEGIN
    PERFORM review_admission.authorize('estio_review_app','review_access.ready()'::regprocedure);
    PERFORM review_admission.authorize('estio_review_app',
        'review_access.lock_authority(text,text,text,boolean)'::regprocedure);
    IF EXISTS (
        SELECT FROM unnest(ARRAY[
            'public."User"'::regclass, 'public."BuildProjectMember"'::regclass,
            'public."BuildOrigin"'::regclass, 'public."BuildEdition"'::regclass,
            'public."Location"'::regclass, 'public."UserLocationRole"'::regclass,
            'public."_LocationToUser"'::regclass
        ]) AS protected(id)
        WHERE has_any_column_privilege(session_user, id, 'INSERT,UPDATE')
           OR has_table_privilege(session_user, id, 'DELETE,TRUNCATE,TRIGGER')
    ) THEN
        RAISE EXCEPTION 'Review access unavailable' USING ERRCODE = '42501';
    END IF;

    RETURN true;
END $$;

-- A caller still has to re-read every authority row in the same transaction.
-- No actor, access scope or previous authorization is returned to the caller.
CREATE FUNCTION review_access.lock_authority(actor text, clerk text, location_id text, team boolean)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp SET row_security = off AS $$
BEGIN
    IF NOT review_access.ready() OR team IS NULL THEN RETURN false; END IF;
    PERFORM 1 FROM public."User" u
    WHERE u.id = actor AND u."clerkId" = clerk AND u."authRealm" = 'estio'
      AND u."platformRole" = 'PLATFORM_ADMIN' FOR SHARE;
    IF NOT FOUND THEN RETURN false; END IF;

    PERFORM 1 FROM public."BuildProjectMember" m
    JOIN public."BuildOrigin" o ON o."projectId" = m."projectId"
    JOIN public."BuildEdition" e ON e."projectId" = o."projectId" AND e.key = o."editionKey"
    WHERE m."projectId" = 'estio-pilot' AND m."userId" = actor
      AND m.role IN ('OWNER','REVIEWER') AND m."revokedAt" IS NULL
      AND o.origin = 'https://estio.co' AND o.environment = 'production' AND e.key = 'estio'
    FOR SHARE;
    IF NOT FOUND THEN RETURN false; END IF;

    IF team THEN
        PERFORM 1 FROM public."Location" l
        JOIN public."UserLocationRole" r ON r."locationId" = l.id AND r."userId" = actor
        JOIN public."_LocationToUser" link ON link."A" = l.id AND link."B" = actor
        WHERE l.id = location_id AND l."authRealm" = 'estio' FOR SHARE;
        RETURN FOUND;
    END IF;

    -- The two team foreign keys need KEY SHARE. Block insertion, then
    -- check membership absence with a new READ COMMITTED snapshot.
    PERFORM 1 FROM public."Location" l
    WHERE l.id = location_id AND l."authRealm" = 'estio' FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    RETURN NOT EXISTS (SELECT FROM public."UserLocationRole" WHERE "locationId" = location_id AND "userId" = actor)
       AND NOT EXISTS (SELECT FROM public."_LocationToUser" WHERE "A" = location_id AND "B" = actor);
END $$;

REVOKE ALL ON FUNCTION review_access.ready(), review_access.lock_authority(text,text,text,boolean) FROM PUBLIC;
-- Refuse inherited execution from the installer's default privileges.
DO $$
BEGIN
    IF EXISTS (SELECT FROM pg_proc p, aclexplode(p.proacl) a
               WHERE p.pronamespace = 'review_access'::regnamespace
                 AND a.grantee <> p.proowner) THEN
        RAISE EXCEPTION 'Unexpected Review access grants';
    END IF;
END $$;
COMMIT;
