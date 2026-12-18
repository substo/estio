DO $$
BEGIN
  IF current_setting('server_version_num')::integer / 10000 <> 17
    OR current_setting('listen_addresses') <> ''
    OR inet_server_addr() IS NOT NULL THEN
    RAISE EXCEPTION 'Expected PostgreSQL 17 over a Unix socket, with TCP disabled';
  END IF;

  IF NOT EXISTS (
    SELECT FROM pg_database
    WHERE datname = current_database()
      AND shobj_description(oid, 'pg_database') ~ '^estio-dev-v1:[0-9a-f]{64}$'
  ) THEN
    RAISE EXCEPTION 'Expected a completed local schema bootstrap';
  END IF;

  IF (
    SELECT count(*) FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
    WHERE (e.extname, n.nspname) IN (
      ('pgcrypto', 'extensions'), ('uuid-ossp', 'extensions'),
      ('vector', 'public'), ('pg_trgm', 'public')
    )
  ) <> 4 THEN
    RAISE EXCEPTION 'Expected all four extensions in their assigned schemas';
  END IF;

  IF (
    SELECT count(*) FROM pg_roles
    WHERE rolname IN ('anon', 'authenticated', 'authenticator', 'service_role')
      AND NOT (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
  ) <> 4 THEN
    RAISE EXCEPTION 'Expected four unprivileged NOLOGIN placeholder roles';
  END IF;

  IF (SELECT count(*) FROM pg_hba_file_rules) <> 1 OR NOT EXISTS (
    SELECT FROM pg_hba_file_rules
    WHERE type = 'local' AND auth_method = 'peer' AND options = ARRAY['map=estio_dev']
      AND error IS NULL
  ) THEN
    RAISE EXCEPTION 'Expected a single local peer authentication rule';
  END IF;
END
$$;
