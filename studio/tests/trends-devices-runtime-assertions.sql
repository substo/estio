-- Runtime privileges of the app role for the Trends device tables and functions. Needs the estio_app role (cluster A only).
-- Run after every Studio migration through 20261219306000_studio_trends_cloud_browser.
DO $$
DECLARE r text; fn text;
BEGIN
  -- No table privilege for any API or runtime role. Everything goes through the security-definer functions.
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','estio_app'] LOOP
    IF has_table_privilege(r, 'studio.studio_trends_device_grants', 'SELECT,INSERT,UPDATE,DELETE')
      OR has_table_privilege(r, 'studio.studio_trends_device_leases', 'SELECT,INSERT,UPDATE,DELETE')
      OR has_any_column_privilege(r, 'studio.studio_trends_device_grants', 'SELECT,INSERT,UPDATE')
      OR has_any_column_privilege(r, 'studio.studio_trends_device_leases', 'SELECT,INSERT,UPDATE') THEN
      RAISE EXCEPTION 'Table privilege on the Trends device tables for %', r;
    END IF;
  END LOOP;
  IF has_table_privilege('public', 'studio.studio_trends_device_grants', 'SELECT') THEN RAISE EXCEPTION 'PUBLIC reads the grants'; END IF;
  FOREACH fn IN ARRAY ARRAY[
    'studio.studio_trends_device_grant_create(text,text,text,text,text,text,text,text[],text[],timestamptz,bigint,integer,integer)',
    'studio.studio_trends_device_grant_update(text,text,text,uuid,bigint,text[],text[],timestamptz)',
    'studio.studio_trends_device_grant_revoke(text,text,text,uuid,bigint)',
    'studio.studio_trends_device_lease_open(text,text,text,uuid,bigint,text,text,integer,boolean,text[],integer,integer,text)',
    'studio.studio_trends_device_lease_renew(text,text,text,uuid,bigint,integer,boolean,text[],integer,integer,text)',
    'studio.studio_trends_device_lease_renew_by_device(text,text,uuid,bigint,integer,boolean,text[],integer,integer,text)',
    'studio.studio_trends_device_relay_lease_verify(text,uuid,bigint,text,text,boolean,text[],integer,text)',
    'studio.studio_trends_device_relay_token_lease(text,text,uuid,boolean,text[],integer,text)',
    'studio.studio_trends_device_cloud_claim(text,text,text,uuid,bigint,text,text,boolean,text[],integer,text)',
    'studio.studio_trends_device_share_grant(text,text)',
    'studio.studio_trends_device_share_submit(text,text,uuid,bigint,uuid,text,text,text,text,text,text,text,text[],integer)',
    'studio.studio_trends_device_lease_stop(text,text,text,uuid,bigint,integer,text)',
    'studio.studio_trends_device_lease_stop_by_device(text,text,uuid)',
    'studio.studio_trends_device_stop_all(text,text,text,text,text)',
    'studio.studio_trends_device_disconnect(text,text,text,text,text,boolean)',
    'studio.studio_trends_device_sweep(integer)',
    'studio.studio_trends_device_grants_list(text,text,text,text)',
    'studio.studio_trends_device_cloud_interactive_claim(text,text,text,uuid,bigint,text,text,boolean,text[],integer,text)'
  ] LOOP
    IF NOT has_function_privilege('estio_app', fn, 'EXECUTE') THEN RAISE EXCEPTION 'estio_app cannot run %', fn; END IF;
    IF has_function_privilege('public', fn, 'EXECUTE') OR has_function_privilege('anon', fn, 'EXECUTE')
      OR has_function_privilege('authenticated', fn, 'EXECUTE') OR has_function_privilege('service_role', fn, 'EXECUTE') THEN
      RAISE EXCEPTION 'Excess execute privilege on %', fn;
    END IF;
  END LOOP;
  FOREACH fn IN ARRAY ARRAY[
    'studio.studio_trends_device_state(text,text,text,text,text,boolean,boolean)',
    'studio.studio_trends_device_lease_renew_core(text,text,text,uuid,bigint,integer,boolean,text[])',
    'studio.studio_trends_device_stop_grant_leases(text,uuid[],text,text)',
    'studio.studio_trends_device_member_ok(text,text,text)',
    'studio.studio_trends_device_connection_check(text,text,text)',
    'studio.studio_trends_device_interactive_connection_version(text,text,text,text)',
    'studio.studio_trends_device_leases_stopped(text,uuid[],text)',
    'studio.studio_trends_device_enabled(text)',
    'studio.studio_trends_device_studio_device_release()',
    'studio.studio_trends_device_profile_changed()',
    'studio.studio_trends_device_companion_denial(text,text,text,text,integer)',
    'studio.studio_trends_device_companion_lease_check(text,text,uuid,integer)',
    'studio.studio_trends_device_lease_open_v1(text,text,text,uuid,bigint,text,text,integer,boolean,text[])',
    'studio.studio_trends_device_lease_renew_v1(text,text,text,uuid,bigint,integer,boolean,text[])',
    'studio.studio_trends_device_lease_renew_by_device_v1(text,text,uuid,bigint,integer,boolean,text[])',
    'studio.studio_trends_device_version_at_least(text,text)',
    'studio.studio_trends_device_relay_denial(text,text,text,text,integer,text)',
    'studio.studio_trends_device_relay_lease_check(text,text,uuid,integer,text)',
    'studio.studio_trends_device_lease_open_v2(text,text,text,uuid,bigint,text,text,integer,boolean,text[],integer)',
    'studio.studio_trends_device_lease_renew_v2(text,text,text,uuid,bigint,integer,boolean,text[],integer)',
    'studio.studio_trends_device_lease_renew_by_device_v2(text,text,uuid,bigint,integer,boolean,text[],integer)'
  ] LOOP
    IF has_function_privilege('estio_app', fn, 'EXECUTE') OR has_function_privilege('public', fn, 'EXECUTE')
      OR has_function_privilege('service_role', fn, 'EXECUTE') THEN
      RAISE EXCEPTION 'Internal function is callable: %', fn;
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='studio' AND p.proname LIKE 'studio\_trends\_device\_%' AND p.prokind='f' AND NOT p.prosecdef
      AND p.proname NOT IN ('studio_trends_device_destinations_ok','studio_trends_device_deny','studio_trends_device_grant_json','studio_trends_device_lease_json','studio_trends_device_version_at_least')) THEN
    RAISE EXCEPTION 'A Trends device function is not security definer';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='studio' AND p.proname LIKE 'studio\_trends\_device\_%' AND p.prokind='f' AND p.prosecdef
      AND coalesce(p.proconfig::text,'') NOT LIKE '%search_path=%') THEN
    RAISE EXCEPTION 'A security-definer function has no fixed search_path';
  END IF;
END $$;

-- The runtime role really runs the entry points and really cannot read the tables.
BEGIN;
SET LOCAL ROLE estio_app;
SELECT studio.studio_trends_device_grants_list('dv-est-a', 'estio', 'dv_owner', 'mine') ->> 'ok' AS runtime_list_ok;
DO $$
BEGIN
  BEGIN PERFORM 1 FROM studio.studio_trends_device_grants LIMIT 1; RAISE EXCEPTION 'the runtime role read the grants table';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM 1 FROM studio.studio_trends_device_leases LIMIT 1; RAISE EXCEPTION 'the runtime role read the leases table';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM studio.studio_trends_device_state('dv-est-a','estio','mac_companion','x','dv_owner',true,false); RAISE EXCEPTION 'the runtime role ran an internal helper';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM studio.studio_trends_device_lease_renew_core('dv-est-a','estio','dv_owner',gen_random_uuid(),0,0,true,'{}'); RAISE EXCEPTION 'the runtime role ran the renewal core';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
ROLLBACK;
SELECT 'Studio Trends device runtime privileges passed' AS result;
