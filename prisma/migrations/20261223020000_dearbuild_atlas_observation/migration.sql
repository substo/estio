BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public."BuildAtlasObservation" (
    "projectId" text NOT NULL REFERENCES public."BuildProject"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    "sourceId" text NOT NULL CHECK ("sourceId" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$'),
    "batchDigest" text NOT NULL CHECK ("batchDigest" ~ '^[a-f0-9]{64}$'),
    "ownerId" text NOT NULL,
    "recordedAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    observation jsonb NOT NULL,
    PRIMARY KEY ("projectId", "sourceId"),
    CHECK ("projectId" = 'estio-pilot' AND "ownerId" <> '' AND
        jsonb_typeof(observation) = 'object' AND
        observation @> jsonb_build_object('sourceId', "sourceId", 'repositoryId', 'estio-repository') AND
        octet_length(observation::text) <= 16384)
);
CREATE TRIGGER build_guard_write AFTER INSERT ON public."BuildAtlasObservation"
    FOR EACH ROW EXECUTE FUNCTION public.build_guard_project_write();
CREATE TRIGGER build_atlas_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public."BuildAtlasObservation"
    FOR EACH STATEMENT EXECUTE FUNCTION public.build_reject_review_note_mutation();
COMMIT;
