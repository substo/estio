CREATE TABLE "WebsiteRedirect" (
    "id" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "source" VARCHAR(512) NOT NULL,
    "destination" VARCHAR(2048) NOT NULL,
    "status" INTEGER NOT NULL DEFAULT 301,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    CONSTRAINT "WebsiteRedirect_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "WebsiteRedirect_status_check" CHECK ("status" IN (301, 302)),
    CONSTRAINT "WebsiteRedirect_locationId_fkey" FOREIGN KEY ("locationId")
        REFERENCES "Location"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "WebsiteRedirect_locationId_source_key" ON "WebsiteRedirect"("locationId", "source");
