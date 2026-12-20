BEGIN;
SET LOCAL lock_timeout = '5s';

-- Older clients can append memory without permission to see private consent.
-- Use a separate volatile statement after the lock wait for a fresh snapshot.
CREATE FUNCTION public.build_guard_guidance_memory() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp SET row_security = off AS $$
BEGIN
    IF TG_RELID <> 'public."BuildMemoryEvent"'::regclass
       OR current_setting('transaction_isolation') <> 'read committed' THEN
        RAISE EXCEPTION 'Invalid guidance write' USING ERRCODE = '23514';
    END IF;
    PERFORM 1 FROM public."BuildProject" WHERE id = NEW."projectId" FOR KEY SHARE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Invalid guidance write' USING ERRCODE = '23514';
    END IF;

    -- Record IDs are project-wide. A review has no citation of its own.
    -- Follow every earlier citation, even after a replacement edit. UNION
    -- also terminates for repeated or self-referencing record histories.
    IF EXISTS (
        WITH RECURSIVE touched(id) AS (
            VALUES (NEW."recordId"), (NEW."evidenceRecordId")
            UNION
            SELECT e."evidenceRecordId" FROM touched t
            JOIN public."BuildMemoryEvent" e
              ON (e."projectId", e."recordId") = (NEW."projectId", t.id)
            WHERE e."evidenceRecordId" IS NOT NULL
        )
        SELECT FROM public."BuildReviewGuidanceConsent" c
        LEFT JOIN public."BuildMemoryEvent" f
          ON (f."projectId", f."eventId") = (c."projectId", c."feedbackEventId")
        LEFT JOIN public."BuildMemoryEvent" d
          ON (d."projectId", d."eventId") = (c."projectId", c."draftEventId")
        WHERE c."projectId" = NEW."projectId" AND (
            (f.revision, f.kind, f."subjectId", f.app, f."actorId")
                IS DISTINCT FROM (1, 'feedback', c."featureId", c."editionKey", c."authorId")
            OR (d.revision, d.kind, d."subjectId", d.app, d."actorId", d."evidenceRecordId", d."evidenceRevision")
                IS DISTINCT FROM (1, 'decision', c."featureId", c."editionKey", c."authorId", f."recordId", 1)
            OR f."recordId" IN (SELECT id FROM touched)
            OR d."recordId" IN (SELECT id FROM touched)
        )
        UNION ALL
        -- A partial restore can leave the latest edit intact but lose an
        -- earlier linked citation. Require every traversed edge to resolve.
        SELECT FROM touched t
        JOIN public."BuildMemoryEvent" e
          ON (e."projectId", e."recordId") = (NEW."projectId", t.id)
        WHERE (e.revision > 1 AND NOT EXISTS (
            SELECT FROM public."BuildMemoryEvent" p
            WHERE (p."projectId", p."recordId", p.revision) =
                  (e."projectId", e."recordId", e.revision - 1)
              AND (p."subjectId", p.app) = (e."subjectId", e.app)
        )) OR (e."evidenceRecordId" IS NOT NULL AND NOT EXISTS (
            SELECT FROM public."BuildMemoryEvent" p
            WHERE (p."projectId", p."recordId", p.revision) =
                  (e."projectId", e."evidenceRecordId", e."evidenceRevision")
              AND (p."subjectId", p.app) = (e."subjectId", e.app)
        ))
    ) THEN
        RAISE EXCEPTION 'Invalid guidance write' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END $$;

-- build_check_guidance_consent already takes FOR UPDATE before validating
-- the two originals. Check the final statement state under that same lock.
CREATE FUNCTION public.build_guard_guidance_link() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp SET row_security = off AS $$
BEGIN
    IF TG_RELID <> 'public."BuildReviewGuidanceConsent"'::regclass OR NOT EXISTS (
        SELECT FROM public."BuildMemoryEvent" f
        JOIN public."BuildMemoryEvent" d ON d."projectId" = f."projectId"
        WHERE (f."projectId", f."eventId", d."eventId") =
              (NEW."projectId", NEW."feedbackEventId", NEW."draftEventId")
          AND NOT EXISTS (
              SELECT FROM public."BuildMemoryEvent" e
              WHERE e."projectId" = NEW."projectId"
                AND e."eventId" NOT IN (f."eventId", d."eventId")
                AND (e."recordId" IN (f."recordId", d."recordId")
                  OR e."evidenceRecordId" IN (f."recordId", d."recordId"))
          )
    ) THEN
        RAISE EXCEPTION 'Invalid guidance write' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION public.build_guard_guidance_memory() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.build_guard_guidance_link() FROM PUBLIC;

CREATE TRIGGER build_guard_guidance_memory BEFORE INSERT ON public."BuildMemoryEvent"
    FOR EACH ROW EXECUTE FUNCTION public.build_guard_guidance_memory();
CREATE TRIGGER build_guard_guidance_link AFTER INSERT ON public."BuildReviewGuidanceConsent"
    FOR EACH ROW EXECUTE FUNCTION public.build_guard_guidance_link();

COMMIT;
