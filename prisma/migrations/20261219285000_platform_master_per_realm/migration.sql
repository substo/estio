-- One platform Location per auth realm (estio and substo each have their own public site).
DROP INDEX IF EXISTS "Location_single_platform_master_idx";

CREATE UNIQUE INDEX "Location_platform_master_per_realm_idx"
  ON "Location" ("authRealm")
  WHERE "isPlatformMaster" = true;
