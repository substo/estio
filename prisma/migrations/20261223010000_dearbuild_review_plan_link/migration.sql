BEGIN;
SET LOCAL lock_timeout = '5s';
-- Keep the private source out of chat turns and relay payloads. Existing
-- turns have no provable source, so there is deliberately no backfill.
CREATE TABLE public."BuildReviewPlanLink" (
  "turnId" uuid PRIMARY KEY REFERENCES public."BuildChatTurn"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  "projectId" text NOT NULL,
  "eventId" text NOT NULL,
  "classificationRevision" integer NOT NULL,
  "recordedAt" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY ("projectId","eventId","classificationRevision")
    REFERENCES public."BuildReviewNoteAssociation" ("projectId","eventId",revision) ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE INDEX "BuildReviewPlanLink_source" ON public."BuildReviewPlanLink"
  ("projectId","eventId","classificationRevision","recordedAt" DESC,"turnId" DESC);
-- The service verifies the one-use offer. Reject cross-owner links and
-- attempts to attach a completed or unrelated turn even from an older writer.
CREATE FUNCTION public.build_check_review_plan_link() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM 1 FROM public."BuildReviewNoteAssociation" a
    JOIN public."BuildChatTurn" t ON t.id=NEW."turnId"
      AND (t."projectId",t."userId",t.app,t."productId",t.revision)=
          (a."projectId",a."authorId",a."editionKey",a."featureId",a."featureRevision")
    WHERE (a."projectId",a."eventId",a.revision)=(NEW."projectId",NEW."eventId",NEW."classificationRevision")
      AND a.disposition='request' AND t.ordinal=1 AND t.status='queued' AND t.claim IS NULL
      AND t.workflow @> '{"stage":"plan","options":{"mode":"review","push":false}}'
    FOR SHARE OF t;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid filing plan source' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER build_check_plan_link BEFORE INSERT ON public."BuildReviewPlanLink"
  FOR EACH ROW EXECUTE FUNCTION public.build_check_review_plan_link();
CREATE TRIGGER build_guard_write AFTER INSERT ON public."BuildReviewPlanLink"
  FOR EACH ROW EXECUTE FUNCTION public.build_guard_project_write();
CREATE TRIGGER build_plan_link_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public."BuildReviewPlanLink"
  FOR EACH STATEMENT EXECUTE FUNCTION public.build_reject_review_note_mutation();
COMMIT;
