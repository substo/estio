-- The trusted backend calls the nudge directly. Keep it private from provider roles.
GRANT EXECUTE ON FUNCTION studio.studio_import_knowledge_nudge(text) TO estio_app;

-- The notification dispatchers lock rows and record outcomes in the same transaction.
GRANT UPDATE (delivered_at, deliver_after, outcome, payload) ON studio.studio_knowledge_import_notices TO estio_app;
GRANT UPDATE (delivered_at, deliver_after, outcome) ON studio.studio_knowledge_change_notices TO estio_app;
GRANT UPDATE (delivered_at, deliver_after) ON studio.studio_knowledge_stop_notices TO estio_app;
CREATE POLICY estio_notice_delivery ON studio.studio_knowledge_import_notices FOR UPDATE TO estio_app USING (true) WITH CHECK (true);
CREATE POLICY estio_notice_delivery ON studio.studio_knowledge_change_notices FOR UPDATE TO estio_app USING (true) WITH CHECK (true);
CREATE POLICY estio_notice_delivery ON studio.studio_knowledge_stop_notices FOR UPDATE TO estio_app USING (true) WITH CHECK (true);

-- PostgreSQL requires one UPDATE column for row locks. RLS denies every new row version.
DO $$
DECLARE t regclass;
BEGIN
  FOREACH t IN ARRAY ARRAY['studio.studio_records'::regclass,'studio.studio_devices'::regclass,
                          'studio.platform_google_youtube_connections'::regclass] LOOP
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid=t)
       OR EXISTS (SELECT FROM pg_policy WHERE polrelid=t AND polcmd IN ('*','w') AND polpermissive)
    THEN RAISE EXCEPTION 'Unexpected update policy for %',t; END IF;
    EXECUTE format('CREATE POLICY estio_lock_only ON %s FOR UPDATE TO estio_app USING (true) WITH CHECK (false)',t);
    EXECUTE format('GRANT UPDATE (%I) ON %s TO estio_app',
      CASE WHEN t='studio.platform_google_youtube_connections'::regclass THEN 'app' ELSE 'id' END,t);
  END LOOP;
END $$;
