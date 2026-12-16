CREATE TABLE "PlatformLocationAccessAudit" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actorUserId" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,

    CONSTRAINT "PlatformLocationAccessAudit_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PlatformLocationAccessAudit_actorUserId_createdAt_idx" ON "PlatformLocationAccessAudit"("actorUserId", "createdAt" DESC);
CREATE INDEX "PlatformLocationAccessAudit_locationId_createdAt_idx" ON "PlatformLocationAccessAudit"("locationId", "createdAt" DESC);

ALTER TABLE "PlatformLocationAccessAudit" ADD CONSTRAINT "PlatformLocationAccessAudit_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PlatformLocationAccessAudit" ADD CONSTRAINT "PlatformLocationAccessAudit_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
