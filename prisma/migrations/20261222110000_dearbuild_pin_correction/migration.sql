BEGIN;
SET LOCAL lock_timeout = '5s';

-- Only the owner-selected control changes. A null target restores the
-- original observation without rewriting its coordinates or provenance.
CREATE TABLE public."BuildReviewPinCorrection" (
    "projectId" text NOT NULL,
    "eventId" text NOT NULL,
    revision integer NOT NULL CHECK (revision > 0),
    previous integer,
    "changeId" uuid NOT NULL,
    target text CHECK (target IN ('studio.library.add-source','studio.library.add-source-empty','studio.library.search')),
    "controlVersion" integer NOT NULL DEFAULT 1 CHECK ("controlVersion" = 1),
    "recordedAt" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY ("projectId","eventId",revision),
    FOREIGN KEY ("projectId","eventId") REFERENCES public."BuildReviewNote" ("projectId","eventId")
      ON UPDATE RESTRICT ON DELETE RESTRICT,
    CHECK ((revision = 1 AND previous IS NULL AND target IS NOT NULL) OR
           (revision > 1 AND previous IS NOT NULL AND previous = revision - 1)),
    FOREIGN KEY ("projectId","eventId",previous) REFERENCES public."BuildReviewPinCorrection" ("projectId","eventId",revision)
);
REVOKE ALL ON public."BuildReviewPinCorrection" FROM PUBLIC;
CREATE UNIQUE INDEX "BuildReviewPinCorrection_projectId_changeId_key" ON public."BuildReviewPinCorrection" ("projectId","changeId");
CREATE INDEX "BuildReviewPinCorrection_projectId_recordedAt_idx" ON public."BuildReviewPinCorrection" ("projectId","recordedAt");
CREATE TRIGGER build_guard_write AFTER INSERT ON public."BuildReviewPinCorrection"
    FOR EACH ROW EXECUTE FUNCTION public.build_guard_project_write();
CREATE TRIGGER build_pin_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public."BuildReviewPinCorrection"
    FOR EACH STATEMENT EXECUTE FUNCTION public.build_reject_review_note_mutation();
COMMIT;
