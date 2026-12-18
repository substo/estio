-- Model the private restore privileges that matter to the Phase 2 service.
-- Apply before creating any inbox tables so they receive no restore-time grants.
CREATE ROLE estio_app LOGIN;
ALTER ROLE service_role NOBYPASSRLS;
GRANT service_role TO estio_app;
GRANT USAGE ON SCHEMA studio TO service_role;
GRANT SELECT ON ALL TABLES IN SCHEMA public, studio TO estio_app;
SELECT format('CREATE POLICY estio_server_read ON %s FOR SELECT TO estio_app USING (true)', oid::regclass)
FROM pg_class WHERE relnamespace = 'studio'::regnamespace AND relkind = 'r' AND relrowsecurity \gexec
