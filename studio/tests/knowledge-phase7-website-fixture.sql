-- Test-only Website DDL from Prisma for the reduced Studio routing database.
ALTER TABLE public."Location" ADD COLUMN IF NOT EXISTS "domain" TEXT;
ALTER TABLE public."Location" ADD COLUMN IF NOT EXISTS "websiteSlug" VARCHAR(63);
ALTER TABLE public."Location" ADD COLUMN IF NOT EXISTS "websitePublished" BOOLEAN NOT NULL DEFAULT false;
CREATE TYPE "PublicSiteDomainRole" AS ENUM ('CANONICAL', 'REDIRECT');
CREATE TYPE "PublicSiteDomainStatus" AS ENUM ('PENDING', 'VERIFIED', 'ACTIVE', 'RELEASED');
CREATE TABLE "ContentPage" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "locationId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "content" TEXT,
    "blocks" JSONB,
    "headerStyle" TEXT,
    "heroImage" TEXT,
    "metaTitle" TEXT,
    "metaDescription" TEXT,
    "aiImportSourceUrl" TEXT,
    "aiModelUsed" TEXT,
    "published" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "ContentPage_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "public_site_domains" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "locationId" TEXT NOT NULL,
    "hostname" TEXT NOT NULL,
    "role" "PublicSiteDomainRole" NOT NULL DEFAULT 'CANONICAL',
    "status" "PublicSiteDomainStatus" NOT NULL DEFAULT 'PENDING',
    "verificationToken" TEXT NOT NULL,
    "verifiedAt" TIMESTAMP(3),
    "activatedAt" TIMESTAMP(3),
    "releasedAt" TIMESTAMP(3),
    "lastDnsCheckAt" TIMESTAMP(3),
    "lastHealthCheckAt" TIMESTAMP(3),
    "provisioningError" TEXT,
    "createdByUserId" TEXT,
    "releasedByUserId" TEXT,

    CONSTRAINT "public_site_domains_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Location_websiteSlug_key" ON "Location"("websiteSlug");
CREATE UNIQUE INDEX "ContentPage_locationId_slug_key" ON "ContentPage"("locationId", "slug");
CREATE UNIQUE INDEX "public_site_domains_hostname_key" ON "public_site_domains"("hostname");
CREATE UNIQUE INDEX "public_site_domains_verificationToken_key" ON "public_site_domains"("verificationToken");
CREATE INDEX "public_site_domains_locationId_status_idx" ON "public_site_domains"("locationId", "status");
CREATE INDEX "public_site_domains_locationId_role_status_idx" ON "public_site_domains"("locationId", "role", "status");
ALTER TABLE "ContentPage" ADD CONSTRAINT "ContentPage_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "public_site_domains" ADD CONSTRAINT "public_site_domains_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE CASCADE ON UPDATE CASCADE;
