BEGIN;
SET LOCAL lock_timeout = '5s';

-- One immutable owner choice per position. The original observation owns the
-- author and edition. Only the permanent feature, never a mutable edge or page,
-- remains a parent after filing.
CREATE TABLE public."BuildReviewNoteAssociation" (
    "projectId" text NOT NULL,
    "eventId" text NOT NULL,
    revision integer NOT NULL CHECK (revision > 0),
    "expectedRevision" integer NOT NULL CHECK ("expectedRevision" >= 0 AND "expectedRevision" = revision - 1),
    "changeId" text NOT NULL CHECK ("changeId" COLLATE "C" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'),
    "authorId" text NOT NULL,
    "editionKey" text NOT NULL CHECK ("editionKey" = 'estio'),
    "recordedAt" timestamptz(3) NOT NULL DEFAULT clock_timestamp() CHECK (isfinite("recordedAt")),
    disposition text NOT NULL CHECK (disposition IN ('idea','request','undecided')),
    reason text CHECK (public.build_review_prose(reason)),
    outcome text CHECK (public.build_review_prose(outcome)),
    "evidenceDigest" text NOT NULL CHECK ("evidenceDigest" COLLATE "C" ~ '^library-v1:[0-9a-f]{64}$'),
    "inventoryHead" text NOT NULL CHECK ("inventoryHead" COLLATE "C" ~ '^[0-9a-f]{40}$'),
    "pageId" text NOT NULL CHECK ("pageId" COLLATE "C" ~ '^file-[0-9a-f]{24}$'),
    "pageRevision" integer NOT NULL CHECK ("pageRevision" > 0),
    "pageSourceRevision" text NOT NULL CHECK ("pageSourceRevision" COLLATE "C" ~ '^[0-9a-f]{40}:[0-9a-f]{64}$'),
    "featureId" text,
    "featureRevision" integer CHECK ("featureRevision" > 0),
    "edgeId" text CHECK ("edgeId" COLLATE "C" ~ '^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,119}$'),
    "edgeSource" text CHECK (public.build_review_prose("edgeSource")),
    "edgeRevision" text CHECK (public.build_review_prose("edgeRevision")),

    PRIMARY KEY ("projectId", "eventId", revision),
    UNIQUE ("projectId", "changeId"),
    FOREIGN KEY ("projectId", "eventId") REFERENCES public."BuildReviewNote" ("projectId", "eventId")
        ON DELETE RESTRICT ON UPDATE RESTRICT,
    FOREIGN KEY ("projectId", "featureId") REFERENCES public."BuildNode" ("projectId", id)
        ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "BuildReviewNoteAssociation_target" CHECK (
        num_nonnulls("featureId", "featureRevision", "edgeId", "edgeSource", "edgeRevision") IN (0, 5)
    )
);
CREATE INDEX "BuildReviewNoteAssociation_projectId_featureId_idx"
    ON public."BuildReviewNoteAssociation" ("projectId", "featureId");

-- Backstops only. The caller must independently verify administrator/session
-- authority, complete current choices, identity, link semantics and digest.
CREATE FUNCTION public.build_check_review_association() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    IF NEW.revision > 1 AND NOT EXISTS (
        SELECT FROM public."BuildReviewNoteAssociation"
        WHERE ("projectId", "eventId", revision) = (NEW."projectId", NEW."eventId", NEW."expectedRevision")
    ) THEN
        RAISE EXCEPTION 'Missing association predecessor' USING ERRCODE = '23514';
    END IF;

    PERFORM 1 FROM public."BuildReviewNote" n
    JOIN public."BuildProjectMember" m ON (m."projectId", m."userId") = (n."projectId", n."reviewerId")
    WHERE (n."projectId", n."eventId", n."reviewerId", n."editionKey") =
          (NEW."projectId", NEW."eventId", NEW."authorId", NEW."editionKey")
      AND n.origin = 'https://estio.co' AND m.role = 'OWNER' AND m."revokedAt" IS NULL
    FOR SHARE OF m;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Invalid association scope' USING ERRCODE = '23514';
    END IF;

    IF NEW."featureId" IS NOT NULL THEN
        PERFORM 1 FROM public."BuildEdge" e
        JOIN public."BuildNode" p ON (p."projectId", p.id) = (e."projectId", e."fromId")
        JOIN public."BuildNode" f ON (f."projectId", f.id) = (e."projectId", e."toId")
        WHERE (e."projectId", e.id, e."fromId", e."toId", e.kind) =
              (NEW."projectId", NEW."edgeId", NEW."pageId", NEW."featureId", 'contains')
          AND e.evidence = jsonb_build_object('coverage','confirmed','source',NEW."edgeSource",'revision',NEW."edgeRevision")
          AND p.revision = NEW."pageRevision" AND p.spec->>'sourceRevision' = NEW."pageSourceRevision"
          AND p.spec->>'kind' = 'page' AND p.spec->>'route' = '/studio/library' AND p.spec->>'app' IN ('estio','both')
          AND f.revision = NEW."featureRevision" AND f.spec->>'kind' = 'feature'
          AND f.spec->>'app' IN ('estio','both') AND f.spec->>'coverage' = 'confirmed'
          AND f.spec->>'naming' = 'owner' AND f.spec #>> '{productIdentity,primaryArea}' = 'Studio'
          AND f.spec #> '{productIdentity,confirmations,0}' IS NOT NULL
        FOR SHARE OF p, e, f;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Invalid association target' USING ERRCODE = '23514';
        END IF;
    END IF;
    RETURN NEW;
END $$;

REVOKE ALL ON public."BuildReviewNoteAssociation" FROM PUBLIC;
REVOKE ALL ON FUNCTION public.build_check_review_association() FROM PUBLIC;
CREATE TRIGGER build_check_review_association BEFORE INSERT ON public."BuildReviewNoteAssociation"
    FOR EACH ROW EXECUTE FUNCTION public.build_check_review_association();
CREATE TRIGGER build_guard_write AFTER INSERT ON public."BuildReviewNoteAssociation"
    FOR EACH ROW EXECUTE FUNCTION public.build_guard_project_write();
CREATE TRIGGER build_review_association_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public."BuildReviewNoteAssociation"
    FOR EACH STATEMENT EXECUTE FUNCTION public.build_reject_review_note_mutation();

COMMIT;
