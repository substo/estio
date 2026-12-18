-- Run as cluster administrator in a restored database. Never deliver a notice.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL statement_timeout = '5s';
SET LOCAL ROLE estio_app;
SELECT 'nudge',has_function_privilege('studio.studio_import_knowledge_nudge(text)','EXECUTE');
SELECT 1 FROM studio.studio_knowledge_import_notices LIMIT 0 FOR UPDATE SKIP LOCKED;
SELECT 1 FROM studio.studio_knowledge_change_notices LIMIT 0 FOR UPDATE SKIP LOCKED;
SELECT 1 FROM studio.studio_knowledge_stop_notices LIMIT 0 FOR UPDATE SKIP LOCKED;
SELECT 1 FROM studio.studio_records LIMIT 1 FOR NO KEY UPDATE NOWAIT;
SELECT 1 FROM studio.studio_devices LIMIT 1 FOR SHARE NOWAIT;
SELECT 1 FROM studio.platform_google_youtube_connections LIMIT 1 FOR SHARE NOWAIT;
UPDATE studio.studio_knowledge_import_notices SET delivered_at=null,deliver_after=now(),outcome=null,payload=payload WHERE false;
UPDATE studio.studio_knowledge_change_notices SET delivered_at=null,deliver_after=now(),outcome=null WHERE false;
UPDATE studio.studio_knowledge_stop_notices SET delivered_at=null,deliver_after=now() WHERE false;
DO $$
BEGIN
 IF NOT has_function_privilege('studio.studio_import_knowledge_nudge(text)','EXECUTE')
    OR has_column_privilege('studio.studio_knowledge_import_notices','record_id','UPDATE')
    OR has_column_privilege('studio.studio_records','payload','UPDATE')
    OR has_column_privilege('studio.platform_google_youtube_connections','refresh_cipher','UPDATE')
 THEN RAISE EXCEPTION 'Incorrect runtime privileges'; END IF;
END $$;
DO $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM studio.studio_records) THEN RAISE EXCEPTION 'Missing record fixture'; END IF;
 BEGIN
   UPDATE studio.studio_records SET id=id WHERE id=(SELECT id FROM studio.studio_records LIMIT 1);
   RAISE EXCEPTION 'Expected RLS rejection';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END $$;
ROLLBACK;
