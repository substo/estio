BEGIN;
SET LOCAL lock_timeout = '5s';
-- Each owner report records the observed advice separately from the checked
-- filing and delivery state. It cannot authorize a dispatch or a receipt.
CREATE TABLE public."BuildRoutingAudit" (
    "projectId" text NOT NULL,
    "eventId" text NOT NULL,
    revision integer NOT NULL CHECK (revision > 0),
    "changeId" uuid NOT NULL,
    "classificationRevision" integer NOT NULL,
    comparison text NOT NULL CHECK (comparison IN ('matched','stale','unknown','removed')),
    sequence integer NOT NULL,
    "attemptFiling" integer NOT NULL,
    delivery text NOT NULL,
    "reportedAdvice" text NOT NULL CHECK ("reportedAdvice" IN
        ('removed','review-filing','idea','disposition','delivery','incomplete','stale','conflicting',
         'destination','offline','planning','blocked','outcome','conversation','suggest','wait','plan',
         'history-unknown','purpose-unknown','stale-choice','deferred')),
    "serverAdvice" text CHECK ("serverAdvice" IN
        ('removed','review-filing','idea','disposition','delivery','incomplete','stale','conflicting',
         'destination','offline','planning','blocked','outcome','conversation','suggest','wait','plan',
         'history-unknown','purpose-unknown','stale-choice','deferred')),
    "previewedAt" timestamptz(3),
    CHECK (("serverAdvice" IS NULL) = ("previewedAt" IS NULL)),
    assessment text NOT NULL CHECK (assessment IN ('right','wrong','missed','duplicate','blocked','withdrawn')),
    "recordedAt" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY ("projectId","eventId",revision),
    FOREIGN KEY ("projectId","eventId","classificationRevision")
      REFERENCES public."BuildReviewNoteAssociation" ("projectId","eventId",revision) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CHECK ((sequence=0 AND "attemptFiling"=0 AND delivery IN ('no-evidence','held'))
        OR (sequence>0 AND "attemptFiling" BETWEEN 1 AND "classificationRevision"
            AND delivery IN ('confirmed','verified-rejection','possible-send')))
);
CREATE UNIQUE INDEX "BuildRoutingAudit_projectId_changeId_key" ON public."BuildRoutingAudit" ("projectId","changeId");
CREATE INDEX "BuildRoutingAudit_projectId_recordedAt_idx" ON public."BuildRoutingAudit" ("projectId","recordedAt");
CREATE TRIGGER build_guard_write AFTER INSERT ON public."BuildRoutingAudit"
    FOR EACH ROW EXECUTE FUNCTION public.build_guard_project_write();
CREATE TRIGGER build_routing_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public."BuildRoutingAudit"
    FOR EACH STATEMENT EXECUTE FUNCTION public.build_reject_review_note_mutation();
COMMIT;
