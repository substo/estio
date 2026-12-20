BEGIN;
SET LOCAL lock_timeout = '5s';

-- Ephemeral library-v1 replay ledger. Never store a seed, reference or identity.
CREATE TABLE public."BuildReviewLaunch" (
    "projectId" TEXT NOT NULL,
    "commitment" TEXT NOT NULL CHECK ("commitment" ~ '^[0-9a-f]{64}$'),
    "binding" TEXT NOT NULL CHECK ("binding" ~ '^[0-9a-f]{64}$'),
    "state" TEXT NOT NULL CHECK ("state" IN ('reserved', 'pending', 'collected', 'cancelled')),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp() CHECK (isfinite("createdAt")),
    "renderId" TEXT CHECK ("renderId" ~ '^[0-9a-f]{32}$'),
    "renderedAt" TIMESTAMPTZ(3),
    PRIMARY KEY ("projectId", "commitment"),
    FOREIGN KEY ("projectId") REFERENCES public."BuildProject"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CHECK (("renderId" IS NULL) = ("renderedAt" IS NULL)),
    CHECK ("renderedAt" IS NULL OR (isfinite("renderedAt") AND "renderedAt" >= "createdAt"
        AND "renderedAt" < "createdAt" + interval '4 seconds')),
    CHECK ("state" = 'cancelled' OR ("state" = 'reserved') = ("renderId" IS NULL))
);
CREATE UNIQUE INDEX "BuildReviewLaunch_projectId_renderId_key" ON public."BuildReviewLaunch" ("projectId", "renderId");
CREATE INDEX "BuildReviewLaunch_projectId_createdAt_idx" ON public."BuildReviewLaunch" ("projectId", "createdAt");
COMMIT;
