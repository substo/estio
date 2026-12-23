BEGIN;
SET LOCAL lock_timeout = '5s';

-- Keep the previous edge even if the owner later links the same page again.
CREATE TABLE public."BuildLibraryLinkRemoval" (
    "projectId" text NOT NULL REFERENCES public."BuildProject"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    "featureId" text NOT NULL,
    generation integer NOT NULL CHECK (generation > 0),
    "pageId" text NOT NULL CHECK ("pageId" = 'file-1dc3c1c3a8fde3ad8e7516e7'),
    "edgeId" text NOT NULL,
    evidence jsonb NOT NULL,
    "ownerId" text NOT NULL CHECK ("ownerId" <> ''),
    "recordedAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("projectId", "featureId", generation),
    CHECK ("projectId" = 'estio-pilot' AND "featureId" IN
      ('pilot-20261220-studio-library','pilot-20261220-studio-source-import','pilot-20261220-studio-source-search')),
    CHECK ("edgeId" = 'library-link-' || "featureId" ||
        CASE WHEN generation = 1 THEN '' ELSE '-r' || (generation - 1)::text END),
    CHECK (evidence = jsonb_build_object('coverage','confirmed','source','Owner described feature',
          'revision',evidence->>'revision') AND
        (evidence->>'revision' ~ ('^' || "pageId" || ':[1-9][0-9]*:[a-f0-9]{40}:[a-f0-9]{64}$')) IS TRUE)
);
CREATE TRIGGER build_guard_write AFTER INSERT ON public."BuildLibraryLinkRemoval"
    FOR EACH ROW EXECUTE FUNCTION public.build_guard_project_write();
CREATE TRIGGER build_library_removal_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public."BuildLibraryLinkRemoval"
    FOR EACH STATEMENT EXECUTE FUNCTION public.build_reject_review_note_mutation();
COMMIT;
