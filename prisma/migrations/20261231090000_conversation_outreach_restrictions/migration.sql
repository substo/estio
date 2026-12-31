-- Evidence survives thread cleanup. No copied message bodies and no tag changes.
CREATE TABLE "OutreachRestriction" (
    "locationId" TEXT NOT NULL,
    "contactId" TEXT NOT NULL REFERENCES "Contact"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "sourceMessageId" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "resolvedByUserId" TEXT,
    "resolutionEvidenceId" TEXT,
    PRIMARY KEY ("locationId", "contactId", "sourceMessageId", "scope"),
    CONSTRAINT "OutreachRestriction_resolution" CHECK (
        ("resolvedAt" IS NULL AND "resolvedByUserId" IS NULL AND "resolutionEvidenceId" IS NULL)
        OR ("resolvedAt" IS NOT NULL AND "resolvedAt" >= "occurredAt"
            AND NULLIF(BTRIM("resolvedByUserId"), '') IS NOT NULL
            AND NULLIF(BTRIM("resolutionEvidenceId"), '') IS NOT NULL)
    )
);
