BEGIN;
SET LOCAL lock_timeout = '5s';

-- A re-grant, role edit or replacement must not revive an earlier ticket.
ALTER TABLE public."BuildProjectMember"
    ADD COLUMN "reviewVersion" UUID NOT NULL DEFAULT gen_random_uuid();

CREATE FUNCTION public.build_rotate_review_version() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    NEW."reviewVersion" := gen_random_uuid();
    RETURN NEW;
END $$;

CREATE TRIGGER build_rotate_review_version BEFORE INSERT OR UPDATE ON public."BuildProjectMember"
    FOR EACH ROW EXECUTE FUNCTION public.build_rotate_review_version();

-- Ephemeral only. Restore procedures must discard every ticket before enabling Review.
CREATE TABLE public."BuildReviewTicket" (
    "projectId" TEXT NOT NULL,
    "verifier" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "issuedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT "BuildReviewTicket_pkey" PRIMARY KEY ("projectId", "verifier"),
    CONSTRAINT "BuildReviewTicket_projectId_fkey" FOREIGN KEY ("projectId")
        REFERENCES public."BuildProject"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "BuildReviewTicket_kind_check" CHECK ("kind" IN ('grant', 'session')),
    CONSTRAINT "BuildReviewTicket_verifier_check" CHECK ("verifier" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "BuildReviewTicket_time_check" CHECK (isfinite("issuedAt"))
);

CREATE INDEX "BuildReviewTicket_projectId_issuedAt_idx" ON public."BuildReviewTicket" ("projectId", "issuedAt");
COMMIT;
