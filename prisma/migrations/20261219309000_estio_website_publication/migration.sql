-- Preserve Estio sites that were already served before the publication switch.
UPDATE "Location" AS location
SET "websitePublished" = true
WHERE location."authRealm" = 'estio'
  AND (location."isPlatformMaster" OR EXISTS (
    SELECT 1 FROM "public_site_domains" AS domain
    WHERE domain."locationId" = location.id
      AND domain.role = 'CANONICAL' AND domain.status = 'ACTIVE'
  ));
