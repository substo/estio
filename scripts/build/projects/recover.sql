-- Only for a newly restored, offline database, before reconnecting either login.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL search_path=pg_catalog;
DO $$
BEGIN
 IF current_database() <> 'dearbuild_projects' OR to_regclass('public."User"') IS NOT NULL
    OR to_regclass('public."BuildJob"') IS NOT NULL OR current_user IN ('dearbuild_console','dearbuild_connector')
    OR EXISTS (SELECT FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid()
                 AND backend_type='client backend')
 THEN RAISE EXCEPTION 'Isolated recovery with disconnected clients required'; END IF;
END $$;
LOCK TABLE build_connection.profile,build_connection.device,public."BuildProjectMember",
  build_directory.login,build_directory.source,build_directory.reviewer IN ACCESS EXCLUSIVE MODE;
DELETE FROM build_directory.login;
DELETE FROM build_directory.source;
DELETE FROM build_directory.reviewer;
UPDATE public."BuildProjectMember" SET "revokedAt"=clock_timestamp() WHERE "revokedAt" IS NULL;
UPDATE build_connection.device SET revoked=clock_timestamp() WHERE revoked IS NULL;
UPDATE build_connection.profile SET paused=true,generation=gen_random_uuid();
INSERT INTO build_connection.audit (project,actor,action)
  SELECT project,'recovery','quarantine' FROM build_connection.profile;
COMMIT;
