-- Check inherited EXECUTE separately from direct SELECT, with no grant options.
DO $$
DECLARE
  read_tables text[] := ARRAY['studio_trends_settings', 'studio_trends_contenders', 'studio_trends_origins',
    'studio_trends_reviews', 'studio_trends_review_events', 'studio_trends_seen'];
  commands text[] := ARRAY['studio_trends_set_enabled', 'studio_trends_submit_link', 'studio_trends_decide',
    'studio_trends_mark_seen', 'studio_trends_import_link'];
  obj record;
BEGIN
  IF NOT pg_has_role('estio_app', 'service_role', 'USAGE') THEN
    RAISE EXCEPTION 'estio_app must inherit service_role';
  END IF;
  FOR obj IN SELECT oid, relname FROM pg_class WHERE relnamespace = 'studio'::regnamespace
      AND relname LIKE 'studio\_trends\_%' AND relkind = 'r' LOOP
    IF has_table_privilege('estio_app', obj.oid, 'SELECT') <> (obj.relname = ANY(read_tables))
      OR has_table_privilege('estio_app', obj.oid, 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN, SELECT WITH GRANT OPTION')
      OR has_table_privilege('service_role', obj.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN') THEN
      RAISE EXCEPTION 'unexpected inbox table privileges on %', obj.relname;
    END IF;
  END LOOP;
  FOR obj IN SELECT oid, relname FROM pg_class WHERE relnamespace = 'studio'::regnamespace
      AND relkind = 'S' AND relname LIKE 'studio\_trends\_%' LOOP
    IF has_sequence_privilege('estio_app', obj.oid, 'SELECT, USAGE, UPDATE') THEN
      RAISE EXCEPTION 'unexpected inbox sequence privileges on %', obj.relname;
    END IF;
  END LOOP;
  FOR obj IN SELECT oid, proname, proacl FROM pg_proc WHERE pronamespace = 'studio'::regnamespace
      AND proname LIKE 'studio\_trends\_%' LOOP
    IF has_function_privilege('estio_app', obj.oid, 'EXECUTE') <> (obj.proname = ANY(commands))
      OR has_function_privilege('service_role', obj.oid, 'EXECUTE') <> (obj.proname = ANY(commands))
      OR has_function_privilege('estio_app', obj.oid, 'EXECUTE WITH GRANT OPTION')
      OR has_function_privilege('public', obj.oid, 'EXECUTE')
      OR EXISTS (SELECT FROM aclexplode(obj.proacl) WHERE grantee = 'estio_app'::regrole) THEN
      RAISE EXCEPTION 'unexpected inbox function privileges on %', obj.proname;
    END IF;
  END LOOP;
END $$;
