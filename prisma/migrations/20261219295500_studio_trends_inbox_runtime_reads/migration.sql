BEGIN;

-- The private restore grants SELECT only on Studio tables that already exist.
-- Inbox commands inherit EXECUTE from service_role. Keep table writes in those functions.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'estio_app') THEN
    GRANT SELECT ON studio.studio_trends_settings, studio.studio_trends_contenders,
      studio.studio_trends_origins, studio.studio_trends_reviews,
      studio.studio_trends_review_events, studio.studio_trends_seen TO estio_app;
  END IF;
END $$;

COMMIT;
