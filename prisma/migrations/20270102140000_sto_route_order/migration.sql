-- Existing assignments retain phone-only routing. A changed assignment cannot inherit consent.
ALTER TABLE "DeviceTunnelBinding"
  ADD COLUMN "stoPolicyId" TEXT,
  ADD COLUMN "stoAdminId" TEXT,
  ADD COLUMN "stoComputerId" TEXT,
  ADD COLUMN "stoEpoch" INTEGER,
  ADD COLUMN "stoRoute" TEXT CHECK ("stoRoute" IN ('computer', 'mobile', 'server')),
  ADD COLUMN "stoMobileOnline" BOOLEAN NOT NULL DEFAULT false;
