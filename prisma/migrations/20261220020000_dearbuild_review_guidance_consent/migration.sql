BEGIN;
SET LOCAL lock_timeout = '5s';

-- Private provenance only. The immutable filing owns the capture and comparison.
-- The two original memory events own all project-visible copy.
CREATE TABLE public."BuildReviewGuidanceConsent" (
    "projectId" text NOT NULL CHECK ("projectId" = 'estio-pilot'),
    "consentId" uuid NOT NULL CHECK ("consentId"::text ~ '^.{14}4...-[89ab]'),
    "eventId" text NOT NULL,
    "classificationRevision" integer NOT NULL CHECK ("classificationRevision" > 0),
    "authorId" text NOT NULL,
    "editionKey" text NOT NULL CHECK ("editionKey" = 'estio'),
    "featureId" text NOT NULL,
    "featureRevision" integer NOT NULL CHECK ("featureRevision" > 0),
    "feedbackEventId" text NOT NULL,
    "draftEventId" text NOT NULL,
    audience text NOT NULL CHECK (audience = 'project'),
    "policyVersion" integer NOT NULL CHECK ("policyVersion" = 1),
    "consentDigest" text NOT NULL CHECK ("consentDigest" COLLATE "C" ~ '^guidance-v1:[0-9a-f]{64}$'),
    "recordedAt" timestamptz(3) NOT NULL DEFAULT clock_timestamp() CHECK (isfinite("recordedAt")),
    PRIMARY KEY ("projectId", "consentId"),
    UNIQUE ("projectId", "draftEventId"),
    FOREIGN KEY ("authorId") REFERENCES public."User" (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    FOREIGN KEY ("projectId", "eventId", "classificationRevision")
        REFERENCES public."BuildReviewNoteAssociation" ("projectId", "eventId", revision)
        ON DELETE RESTRICT ON UPDATE RESTRICT,
    FOREIGN KEY ("projectId", "feedbackEventId") REFERENCES public."BuildMemoryEvent" ("projectId", "eventId")
        ON DELETE RESTRICT ON UPDATE RESTRICT,
    FOREIGN KEY ("projectId", "draftEventId") REFERENCES public."BuildMemoryEvent" ("projectId", "eventId")
        ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE INDEX "BuildReviewGuidanceConsent_filing_idx"
    ON public."BuildReviewGuidanceConsent" ("projectId", "eventId", "classificationRevision");
CREATE INDEX "BuildReviewGuidanceConsent_projectId_feedbackEventId_idx"
    ON public."BuildReviewGuidanceConsent" ("projectId", "feedbackEventId");
CREATE INDEX "BuildReviewGuidanceConsent_authorId_idx" ON public."BuildReviewGuidanceConsent" ("authorId");

-- Match JSON.stringify on the flat scalar arrays in product-memory-store.ts.
-- Join encoded elements so that whitespace inside a message is never changed.
CREATE FUNCTION public.build_guidance_hash(parts json) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog, pg_temp AS $$
    SELECT encode(sha256(convert_to('[' || string_agg(value::text, ',' ORDER BY n) || ']', 'UTF8')), 'hex')
    FROM json_array_elements(parts) WITH ORDINALITY AS item(value, n)
$$;

CREATE FUNCTION public.build_check_guidance_consent() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    f public."BuildMemoryEvent"%ROWTYPE;
    d public."BuildMemoryEvent"%ROWTYPE;
BEGIN
    -- Share the project fence with filing and memory appends. A connected
    -- service must take the ledger and project locks BEFORE its first append.
    IF current_setting('transaction_isolation') <> 'read committed' THEN
        RAISE EXCEPTION 'Guidance requires read committed' USING ERRCODE = '23514';
    END IF;
    PERFORM 1 FROM public."BuildProject" WHERE id = NEW."projectId" FOR UPDATE;

    PERFORM 1 FROM public."BuildReviewNoteAssociation" a
    JOIN public."BuildReviewNote" n USING ("projectId", "eventId")
    JOIN public."BuildProjectMember" m ON (m."projectId", m."userId") = (n."projectId", n."reviewerId")
    JOIN public."BuildNode" b ON (b."projectId", b.id) = (a."projectId", a."featureId")
    WHERE (a."projectId", a."eventId", a.revision) = (NEW."projectId", NEW."eventId", NEW."classificationRevision")
      AND (a."authorId", a."editionKey", a."featureId", a."featureRevision") =
          (NEW."authorId", NEW."editionKey", NEW."featureId", NEW."featureRevision")
      AND (n."reviewerId", n."editionKey") = (a."authorId", a."editionKey")
      AND n.origin = 'https://estio.co' AND a.disposition = 'request'
      AND m.role = 'OWNER' AND m."revokedAt" IS NULL AND b.revision = a."featureRevision"
      AND NOT EXISTS (SELECT FROM public."BuildReviewNoteAssociation" newer
          WHERE (newer."projectId", newer."eventId") = (a."projectId", a."eventId") AND newer.revision > a.revision)
    FOR SHARE OF m, b;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Invalid guidance filing' USING ERRCODE = '23514';
    END IF;

    SELECT * INTO f FROM public."BuildMemoryEvent"
    WHERE ("projectId", "eventId") = (NEW."projectId", NEW."feedbackEventId")
      AND ("subjectId", app, "actorId") = (NEW."featureId", NEW."editionKey", NEW."authorId")
      AND actor = 'owner' AND source = 'feedback' AND action = 'record' AND kind = 'feedback' AND revision = 1
      AND "sourceId" COLLATE "C" ~ '^owner-v1:[0-9a-f]{64}$' AND "evidenceSourceId" = "sourceId"
      AND public.build_review_prose("text") AND public.build_review_prose(reason);
    IF NOT FOUND OR f."sourceRevision" IS DISTINCT FROM 'owner-v1:' || public.build_guidance_hash(json_build_array(
        f."projectId", f."subjectId", f.app, f."actorId", to_char(f.at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        f.action, f."recordId", f."eventId", f."expectedRevision", f.reason, f.kind, f."text", f."sourceId")) THEN
        RAISE EXCEPTION 'Invalid guidance feedback' USING ERRCODE = '23514';
    END IF;

    SELECT * INTO d FROM public."BuildMemoryEvent" e
    WHERE (e."projectId", e."eventId") = (NEW."projectId", NEW."draftEventId")
      AND (e."subjectId", e.app, e."actorId") = (NEW."featureId", NEW."editionKey", NEW."authorId")
      AND e.actor = 'owner' AND e.source = 'conversation' AND e.action = 'draft' AND e.kind = 'decision' AND e.revision = 1
      AND (e."evidenceRecordId", e."evidenceRevision") = (f."recordId", f.revision)
      AND e.position > f.position AND e.at >= f.at
      AND public.build_review_prose(e."text") AND public.build_review_prose(e.reason)
      AND NOT EXISTS (SELECT FROM public."BuildMemoryEvent" newer
          WHERE (newer."projectId", newer."recordId") = (e."projectId", e."recordId") AND newer.revision > e.revision);
    IF NOT FOUND OR d."sourceId" IS DISTINCT FROM 'owner-v1:' || public.build_guidance_hash(json_build_array(
        d."projectId", d."subjectId", d.app, d."actorId", to_char(d.at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        d.action, d."recordId", d."eventId", d."expectedRevision", d.reason, d.kind, d."text",
        f."recordId", f.revision, f."sourceRevision")) THEN
        RAISE EXCEPTION 'Invalid guidance draft' USING ERRCODE = '23514';
    END IF;

    -- Bind reviewed copy before server timestamps are known. The submission
    -- reference is the existing owner-v1 hash, never a raw submission token.
    IF NEW."consentDigest" IS DISTINCT FROM 'guidance-v1:' || public.build_guidance_hash(json_build_array(
        NEW."policyVersion", NEW.audience, NEW."projectId", NEW."consentId", NEW."authorId", NEW."editionKey",
        NEW."eventId", NEW."classificationRevision", NEW."featureId", NEW."featureRevision",
        f."sourceId", f."eventId", f."recordId", f.revision, f."text", f.reason,
        d."eventId", d."recordId", d.revision, d.kind, d."text", d.reason)) THEN
        RAISE EXCEPTION 'Invalid guidance digest' USING ERRCODE = '23514';
    END IF;
    NEW."recordedAt" := clock_timestamp();
    RETURN NEW;
END $$;

REVOKE ALL ON public."BuildReviewGuidanceConsent" FROM PUBLIC;
REVOKE ALL ON FUNCTION public.build_guidance_hash(json) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.build_check_guidance_consent() FROM PUBLIC;
CREATE TRIGGER build_check_guidance_consent BEFORE INSERT ON public."BuildReviewGuidanceConsent"
    FOR EACH ROW EXECUTE FUNCTION public.build_check_guidance_consent();
CREATE TRIGGER build_guard_write AFTER INSERT ON public."BuildReviewGuidanceConsent"
    FOR EACH ROW EXECUTE FUNCTION public.build_guard_project_write();
CREATE TRIGGER build_guidance_consent_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public."BuildReviewGuidanceConsent"
    FOR EACH STATEMENT EXECUTE FUNCTION public.build_reject_review_note_mutation();

COMMIT;
