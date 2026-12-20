BEGIN;
SET LOCAL lock_timeout = '5s';

-- The existing append-only trigger and project/event key cover the whole row.
-- NULL leaves the source unspecified for historical rows and legacy inserts.
ALTER TABLE public."BuildReviewNote"
    ADD COLUMN "selectionSource" text,
    ADD CONSTRAINT "BuildReviewNote_selection_source" CHECK (
        "selectionSource" IS NULL OR (
            "selectionSource" = 'reviewer-reported'
            AND "projectId" = 'estio-pilot' AND "editionKey" = 'estio'
            AND origin = 'https://estio.co' AND environment = 'production'
            AND "routeTemplate" = '/studio/library'
        )
    );

COMMIT;
