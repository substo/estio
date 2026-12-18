DO $$
BEGIN
  IF current_user <> 'estio_dev' OR inet_server_addr() IS NOT NULL OR EXISTS (
    SELECT FROM pg_roles WHERE rolname = current_user AND rolsuper
  ) THEN
    RAISE EXCEPTION 'Expected the non-superuser dev login over a Unix socket';
  END IF;

  IF (
    SELECT count(*) FROM public."Location" l
    JOIN studio.studio_locations s ON s.location_id = l.id AND s.app = l."authRealm"::text
    WHERE (l.id, s.app) IN (('local-estio', 'estio'), ('local-substo', 'substo'))
  ) <> 2 THEN
    RAISE EXCEPTION 'Expected synthetic tenants in CRM and Studio for both realms';
  END IF;

  IF extensions.digest('local', 'sha256') IS NULL OR extensions.uuid_generate_v4() IS NULL
    OR public.similarity('local', 'local') <> 1
    OR '[1,2]'::public.vector OPERATOR(public.<->) '[1,2]'::public.vector <> 0 THEN
    RAISE EXCEPTION 'An extension smoke query failed';
  END IF;
END
$$;
