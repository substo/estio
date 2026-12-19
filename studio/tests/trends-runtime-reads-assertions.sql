-- Run only against the monitoring fixture in the disposable cluster.
DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY[
    'studio_trends_settings', 'studio_trends_contenders', 'studio_trends_origins', 'studio_trends_reviews',
    'studio_trends_review_events', 'studio_trends_seen', 'studio_trends_connection_shares',
    'studio_trends_monitors', 'studio_trends_monitor_consents', 'studio_trends_notifications'
  ] LOOP
    IF NOT has_table_privilege('estio_app', 'studio.' || relation, 'SELECT') THEN
      RAISE EXCEPTION 'Runtime read missing for %', relation;
    END IF;
    IF has_table_privilege('estio_app', 'studio.' || relation, 'INSERT, UPDATE, DELETE')
       OR has_table_privilege('service_role', 'studio.' || relation, 'SELECT')
       OR has_table_privilege('anon', 'studio.' || relation, 'SELECT')
       OR has_table_privilege('authenticated', 'studio.' || relation, 'SELECT') THEN
      RAISE EXCEPTION 'Excess table privilege for %', relation;
    END IF;
  END LOOP;
  IF NOT has_column_privilege('estio_app', 'studio.platform_trends_connections', 'access_cipher', 'SELECT')
     OR has_table_privilege('estio_app', 'studio.platform_trends_connections', 'SELECT, INSERT, UPDATE, DELETE')
     OR has_any_column_privilege('estio_app', 'studio.platform_trends_connections', 'INSERT, UPDATE')
     OR has_any_column_privilege('estio_app', 'studio.platform_trends_oauth_states', 'SELECT')
     OR has_any_column_privilege('estio_app', 'studio.studio_trends_youtube_subscriptions', 'SELECT')
     OR NOT has_function_privilege('estio_app', 'studio.studio_trends_monitor_list(text,text,text,uuid)', 'EXECUTE')
     OR NOT has_function_privilege('estio_app', 'studio.studio_trends_lock_monitor_version(text,text,text,uuid,bigint)', 'EXECUTE')
     OR has_function_privilege('anon', 'studio.studio_trends_lock_monitor_version(text,text,text,uuid,bigint)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected credential or RPC privileges';
  END IF;
END $$;

BEGIN;
SET LOCAL ROLE estio_app;
SELECT studio.studio_trends_set_enabled('mon-est-a', 'estio', 'mn_admin_a', true, 0);
SELECT enabled, version FROM studio.studio_trends_settings WHERE location_id = 'mon-est-a' AND app = 'estio';
SELECT studio.studio_trends_monitor_list('mon-est-a', 'estio', 'mn_member_a');
SELECT version, client_id, status, granted_scopes, access_cipher, refresh_cipher, expires_at, refresh_expires_at
  FROM studio.platform_trends_connections WHERE clerk_user_id = 'mn_admin_a' AND app = 'estio';
ROLLBACK;
SELECT 'Studio Trends runtime privileges passed' AS result;
