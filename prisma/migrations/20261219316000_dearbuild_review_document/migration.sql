BEGIN;
SET LOCAL lock_timeout = '5s';

-- Existing sessions remain usable for Check and End only. A server exchange
-- supplies the opening publication verifier on insert, never by backfill.
ALTER TABLE public."BuildReviewTicket"
    ADD COLUMN "openingDigest" TEXT,
    ADD CONSTRAINT "BuildReviewTicket_opening_check" CHECK (
        "openingDigest" IS NULL OR (kind = 'session' AND "openingDigest" ~ '^[0-9a-f]{64}$')
    );
COMMIT;
