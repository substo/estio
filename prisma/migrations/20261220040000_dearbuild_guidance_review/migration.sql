BEGIN;
SET LOCAL lock_timeout = '5s';

-- Both tables must survive the public-only part of an ACL-free restore.
-- No policies: even blanket application DML grants cannot read or write rows.
CREATE TABLE public."BuildReviewGuidanceReview" (
    "projectId" text NOT NULL CHECK ("projectId" = 'estio-pilot'),
    "consentId" uuid NOT NULL,
    "eventId" text NOT NULL,
    "reviewDigest" text NOT NULL CHECK ("reviewDigest" COLLATE "C" ~ '^review-v1:[0-9a-f]{64}$'),
    PRIMARY KEY ("projectId", "consentId"),
    UNIQUE ("projectId", "eventId"),
    FOREIGN KEY ("projectId", "consentId") REFERENCES public."BuildReviewGuidanceConsent" ("projectId", "consentId")
        ON DELETE RESTRICT ON UPDATE RESTRICT,
    FOREIGN KEY ("projectId", "eventId") REFERENCES public."BuildMemoryEvent" ("projectId", "eventId")
        ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE TRIGGER build_guidance_review_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public."BuildReviewGuidanceReview"
    FOR EACH STATEMENT EXECUTE FUNCTION public.build_reject_review_note_mutation();

-- A synchronous handoff from the definer to the BEFORE trigger. No committed
-- permit is valid. The receipt above is never consulted to allow an INSERT.
CREATE TABLE public."BuildGuidancePermit" (
    "transactionId" text PRIMARY KEY,
    "consentId" uuid NOT NULL,
    payload jsonb NOT NULL
);
ALTER TABLE public."BuildGuidancePermit" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."BuildReviewGuidanceReview" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."BuildGuidancePermit", public."BuildReviewGuidanceReview" FROM PUBLIC;

-- Retain the 3.5f4b traversal, endpoint and gap checks, including on an
-- authorized insert. Exempt only the exact consent from the touched-ID test.
CREATE OR REPLACE FUNCTION public.build_guard_guidance_memory() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp SET row_security = off AS $$
DECLARE
    permitted uuid;
BEGIN
    IF TG_RELID <> 'public."BuildMemoryEvent"'::regclass
       OR current_setting('transaction_isolation') <> 'read committed' THEN
        RAISE EXCEPTION 'Invalid guidance write' USING ERRCODE = '23514';
    END IF;
    PERFORM 1 FROM public."BuildProject" WHERE id = NEW."projectId" FOR KEY SHARE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Invalid guidance write' USING ERRCODE = '23514';
    END IF;

    IF session_user = 'estio_guidance_review' AND NEW.action IN ('accept', 'dismiss') THEN
        DELETE FROM public."BuildGuidancePermit"
        WHERE "transactionId" = pg_current_xact_id()::text AND payload = to_jsonb(NEW)
        RETURNING "consentId" INTO permitted;
        IF NOT FOUND OR NOT EXISTS (
            SELECT FROM public."BuildReviewGuidanceConsent" c
            JOIN public."BuildMemoryEvent" d ON (d."projectId", d."eventId") = (c."projectId", c."draftEventId")
            WHERE (c."projectId", c."consentId", c."authorId", c."featureId", c."editionKey") =
                  (NEW."projectId", permitted, NEW."actorId", NEW."subjectId", NEW.app)
              AND (d."recordId", d.revision) = (NEW."recordId", NEW."expectedRevision")
        ) THEN
            RAISE EXCEPTION 'Invalid guidance write' USING ERRCODE = '23514';
        END IF;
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
            OR (c."consentId" IS DISTINCT FROM permitted AND
                (f."recordId" IN (SELECT id FROM touched) OR d."recordId" IN (SELECT id FROM touched)))
        )
        UNION ALL
        SELECT FROM public."BuildReviewGuidanceReview" r
        LEFT JOIN public."BuildReviewGuidanceConsent" c USING ("projectId", "consentId")
        LEFT JOIN public."BuildMemoryEvent" m ON (m."projectId", m."eventId") = (r."projectId", r."eventId")
        WHERE r."projectId" = NEW."projectId" AND (c."consentId" IS NULL OR m."eventId" IS NULL)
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

REVOKE ALL ON FUNCTION public.build_guard_guidance_memory() FROM PUBLIC;

-- No role or grant is installed here. Require a dedicated login, a direct
-- grant, no inherited path and a non-login owner. A restored PUBLIC default
-- or an additional grantee closes the operation, even to the intended login.
CREATE FUNCTION public.build_review_guidance(command jsonb) RETURNS timestamptz
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp SET row_security = off SET timezone = 'UTC' AS $$
DECLARE
    c public."BuildReviewGuidanceConsent"%ROWTYPE;
    f public."BuildMemoryEvent"%ROWTYPE;
    d public."BuildMemoryEvent"%ROWTYPE;
    a public."BuildReviewNoteAssociation"%ROWTYPE;
    n public."BuildReviewNote"%ROWTYPE;
    r public."BuildReviewGuidanceReview"%ROWTYPE;
    e public."BuildMemoryEvent"%ROWTYPE;
    saved public."BuildMemoryEvent"%ROWTYPE;
    retry boolean;
    digest text;
BEGIN
    IF session_user <> 'estio_guidance_review'
       OR current_setting('transaction_isolation') <> 'read committed' THEN
        RAISE EXCEPTION 'Review unavailable' USING ERRCODE = '42501';
    END IF;

    PERFORM pg_advisory_xact_lock(741903211);
    PERFORM 1 FROM public."BuildProject" WHERE id = 'estio-pilot' FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Invalid review' USING ERRCODE = '23514';
    END IF;

    -- Read effective privileges again after the ledger and project waits.
    IF NOT EXISTS (
           SELECT FROM pg_proc p
           JOIN pg_roles o ON o.oid = p.proowner
           JOIN pg_roles u ON u.rolname = session_user
           WHERE p.oid = 'public.build_review_guidance(jsonb)'::regprocedure
             AND NOT o.rolcanlogin AND NOT o.rolsuper AND NOT o.rolbypassrls
             AND u.rolcanlogin AND NOT (u.rolsuper OR u.rolbypassrls OR u.rolcreaterole OR u.rolcreatedb OR u.rolreplication)
             AND NOT EXISTS (SELECT FROM pg_auth_members WHERE roleid = u.oid OR member = u.oid)
             AND NOT EXISTS (
                 SELECT FROM pg_class t
                 WHERE t.oid IN ('public."BuildGuidancePermit"'::regclass, 'public."BuildReviewGuidanceReview"'::regclass)
                   AND (NOT t.relrowsecurity OR t.relowner <> o.oid OR EXISTS (
                       SELECT FROM pg_policy WHERE polrelid = t.oid))
             )
             AND NOT EXISTS (
                 SELECT FROM pg_class t
                 WHERE t.oid IN ('public."BuildGuidancePermit"'::regclass, 'public."BuildReviewGuidanceReview"'::regclass,
                                 'public."BuildMemoryEvent"'::regclass, 'public."BuildReviewGuidanceConsent"'::regclass)
                   AND has_any_column_privilege(u.oid, t.oid, 'INSERT,UPDATE')
             )
             AND EXISTS (SELECT FROM aclexplode(p.proacl) WHERE grantee = u.oid AND NOT is_grantable)
             AND NOT EXISTS (SELECT FROM aclexplode(p.proacl) WHERE grantee NOT IN (u.oid, o.oid))
       ) THEN
        RAISE EXCEPTION 'Review unavailable' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO STRICT c FROM public."BuildReviewGuidanceConsent"
    WHERE "projectId" = 'estio-pilot' AND "consentId" = (command->>'consentId')::uuid;
    SELECT * INTO STRICT n FROM public."BuildReviewNote"
    WHERE ("projectId", "eventId", "reviewerId", "editionKey") = (c."projectId", c."eventId", c."authorId", 'estio')
      AND origin = 'https://estio.co' AND environment = 'production' AND "routeTemplate" = '/studio/library';
    SELECT * INTO STRICT a FROM public."BuildReviewNoteAssociation"
    WHERE ("projectId", "eventId", revision, "authorId", "editionKey", "featureId", "featureRevision") =
          (c."projectId", c."eventId", c."classificationRevision", c."authorId", 'estio', c."featureId", c."featureRevision")
      AND disposition = 'request'
      AND (c."classificationRevision" = 1 OR EXISTS (
          SELECT FROM public."BuildReviewNoteAssociation" prior
          WHERE (prior."projectId", prior."eventId", prior.revision, prior."authorId", prior."editionKey") =
                (c."projectId", c."eventId", c."classificationRevision" - 1, c."authorId", 'estio')));
    PERFORM 1 FROM public."BuildProjectMember" m JOIN public."User" u ON u.id = m."userId"
    WHERE (m."projectId", m."userId") = (c."projectId", c."authorId")
      AND m.role = 'OWNER' AND m."revokedAt" IS NULL
      AND u."authRealm" = 'estio' AND u."platformRole" = 'PLATFORM_ADMIN' AND u."clerkId" IS NOT NULL
    FOR SHARE OF m, u;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Review unavailable' USING ERRCODE = '42501';
    END IF;

    -- Recompute both original snapshots and the entire policy-1 commitment.
    SELECT * INTO STRICT f FROM public."BuildMemoryEvent"
    WHERE ("projectId", "eventId", "subjectId", app, "actorId") =
          (c."projectId", c."feedbackEventId", c."featureId", 'estio', c."authorId")
      AND (actor, source, action, kind, revision, "expectedRevision") = ('owner','feedback','record','feedback',1,0)
      AND "sourceId" COLLATE "C" ~ '^owner-v1:[0-9a-f]{64}$' AND "evidenceSourceId" = "sourceId"
      AND public.build_review_prose("text") AND public.build_review_prose(reason);
    SELECT * INTO STRICT d FROM public."BuildMemoryEvent"
    WHERE ("projectId", "eventId", "subjectId", app, "actorId") =
          (c."projectId", c."draftEventId", c."featureId", 'estio', c."authorId")
      AND (actor, source, action, kind, revision, "expectedRevision") = ('owner','conversation','draft','decision',1,0)
      AND ("evidenceRecordId", "evidenceRevision") = (f."recordId", f.revision)
      AND position = f.position + 1 AND at >= f.at AND public.build_review_prose("text") AND public.build_review_prose(reason);
    IF f."sourceRevision" IS DISTINCT FROM 'owner-v1:' || public.build_guidance_hash(json_build_array(
        f."projectId", f."subjectId", f.app, f."actorId", to_char(f.at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        f.action, f."recordId", f."eventId", f."expectedRevision", f.reason, f.kind, f."text", f."sourceId"))
       OR d."sourceId" IS DISTINCT FROM 'owner-v1:' || public.build_guidance_hash(json_build_array(
        d."projectId", d."subjectId", d.app, d."actorId", to_char(d.at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        d.action, d."recordId", d."eventId", d."expectedRevision", d.reason, d.kind, d."text",
        f."recordId", f.revision, f."sourceRevision"))
       OR c."consentDigest" IS DISTINCT FROM 'guidance-v1:' || public.build_guidance_hash(json_build_array(
        1, 'project', c."projectId", c."consentId", c."authorId", 'estio',
        c."eventId", c."classificationRevision", c."featureId", c."featureRevision",
        f."sourceId", f."eventId", f."recordId", f.revision, f."text", f.reason,
        d."eventId", d."recordId", d.revision, d.kind, d."text", d.reason)) THEN
        RAISE EXCEPTION 'Invalid review' USING ERRCODE = '23514';
    END IF;

    e."projectId" := c."projectId";
    e."subjectId" := c."featureId";
    e.app := 'estio';
    e."recordId" := d."recordId";
    e."eventId" := command->>'reviewEventId';
    e."expectedRevision" := 1;
    e.revision := 2;
    e.actor := 'owner';
    e."actorId" := c."authorId";
    e.source := 'review';
    e.action := command->>'action';
    e.reason := command->>'reason';
    IF (e.action IN ('accept','dismiss') AND public.build_review_prose(e.reason)
        AND e."eventId" COLLATE "C" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$') IS NOT TRUE
       OR command IS DISTINCT FROM jsonb_build_object(
        'projectId', c."projectId", 'consentId', c."consentId", 'consentDigest', c."consentDigest",
        'authorId', c."authorId", 'editionKey', c."editionKey", 'eventId', c."eventId",
        'classificationRevision', a.revision, 'changeId', a."changeId", 'evidenceDigest', a."evidenceDigest",
        'captureBinding', n."captureBinding", 'featureId', c."featureId", 'featureRevision', c."featureRevision",
        'feedbackEventId', f."eventId", 'feedbackRecordId', f."recordId", 'feedbackRevision', f.revision,
        'feedbackSnapshot', f."sourceRevision", 'draftEventId', d."eventId", 'recordId', d."recordId",
        'draftSnapshot', d."sourceId", 'expectedRevision', d.revision, 'activeRevision', NULL,
        'reviewEventId', e."eventId", 'action', e.action, 'reason', e.reason) THEN
        RAISE EXCEPTION 'Invalid review' USING ERRCODE = '23514';
    END IF;

    SELECT * INTO r FROM public."BuildReviewGuidanceReview"
    WHERE ("projectId", "consentId") = (c."projectId", c."consentId");
    retry := FOUND;
    IF retry THEN
        SELECT * INTO STRICT saved FROM public."BuildMemoryEvent"
        WHERE ("projectId", "eventId") = (r."projectId", r."eventId");
        e.at := saved.at;
        e.position := saved.position;
    ELSE
        -- Require the original current request for either new action. Full
        -- comparison, release admission and session checks remain external.
        PERFORM 1 FROM public."BuildNode" b
        JOIN public."BuildEdge" link ON (link."projectId", link."toId") = (b."projectId", b.id)
        JOIN public."BuildNode" page ON (page."projectId", page.id) = (link."projectId", link."fromId")
        WHERE (b."projectId", b.id, b.revision) = (c."projectId", c."featureId", c."featureRevision")
          AND (link.id, link.kind, page.id, page.revision) = (a."edgeId", 'contains', a."pageId", a."pageRevision")
          AND link.evidence = jsonb_build_object('coverage','confirmed','source',a."edgeSource",'revision',a."edgeRevision")
          AND page.spec->>'sourceRevision' = a."pageSourceRevision" AND page.spec->>'kind' = 'page'
          AND page.spec->>'route' = '/studio/library' AND page.spec->>'app' IN ('estio','both')
          AND b.spec->>'kind' = 'feature' AND b.spec->>'app' IN ('estio','both')
          AND b.spec->>'coverage' = 'confirmed' AND b.spec->>'naming' = 'owner'
          AND b.spec #>> '{productIdentity,primaryArea}' = 'Studio'
          AND b.spec #> '{productIdentity,confirmations,0}' IS NOT NULL
          AND NOT EXISTS (SELECT FROM public."BuildReviewNoteAssociation" later
              WHERE (later."projectId", later."eventId") = (a."projectId", a."eventId") AND later.revision > a.revision)
        FOR SHARE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Invalid review' USING ERRCODE = '23514';
        END IF;
        SELECT coalesce(max(position),0) + 1 INTO e.position FROM public."BuildMemoryEvent"
        WHERE ("projectId", "subjectId", app) = (c."projectId", c."featureId", 'estio');
        e.at := clock_timestamp();
    END IF;

    -- Reject all prior reviews, edits and alternate uses. Historical retries
    -- exclude only the review named by the existing receipt.
    IF EXISTS (SELECT FROM public."BuildMemoryEvent" m
        WHERE m."projectId" = c."projectId" AND m."eventId" NOT IN (f."eventId", d."eventId")
          AND (NOT retry OR m."eventId" <> r."eventId")
          AND (m."recordId" IN (f."recordId", d."recordId") OR m."evidenceRecordId" IN (f."recordId", d."recordId"))) THEN
        RAISE EXCEPTION 'Invalid review' USING ERRCODE = '23514';
    END IF;

    -- ownerSources.reference: absent kind and text encode as false, and
    -- this first draft has no accepted predecessor.
    e."sourceId" := 'owner-v1:' || public.build_guidance_hash(json_build_array(
        e."projectId", e."subjectId", e.app, e."actorId", to_char(e.at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        e.action, e."recordId", e."eventId", e."expectedRevision", e.reason, false, false, d."sourceId", NULL));
    digest := 'review-v1:' || public.build_guidance_hash(json_build_array(
        c."consentDigest", n."captureBinding", a."changeId", a."evidenceDigest",
        f."sourceRevision", d."sourceId", e."sourceId", f.position, d.position, e.position));
    IF retry THEN
        IF saved IS DISTINCT FROM e OR r."reviewDigest" IS DISTINCT FROM digest THEN
            RAISE EXCEPTION 'Invalid review' USING ERRCODE = '23514';
        END IF;
        RETURN e.at;
    END IF;

    INSERT INTO public."BuildGuidancePermit" VALUES (pg_current_xact_id()::text, c."consentId", to_jsonb(e));
    INSERT INTO public."BuildMemoryEvent" SELECT e.* RETURNING * INTO STRICT saved;
    IF saved IS DISTINCT FROM e OR EXISTS (
        SELECT FROM public."BuildGuidancePermit" WHERE "transactionId" = pg_current_xact_id()::text
    ) THEN
        RAISE EXCEPTION 'Invalid review' USING ERRCODE = '23514';
    END IF;
    INSERT INTO public."BuildReviewGuidanceReview" VALUES (c."projectId", c."consentId", e."eventId", digest)
        RETURNING * INTO STRICT r;
    IF (r."projectId", r."consentId", r."eventId", r."reviewDigest")
        IS DISTINCT FROM (c."projectId", c."consentId", e."eventId", digest) THEN
        RAISE EXCEPTION 'Invalid review' USING ERRCODE = '23514';
    END IF;
    RETURN e.at;
END $$;
REVOKE ALL ON FUNCTION public.build_review_guidance(jsonb) FROM PUBLIC;

COMMIT;
