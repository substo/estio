-- Optional upgrade for an earlier isolated installation, with both services stopped.
-- Included by isolated.sql. Run the upgrade alone with psql -X -1 -v ON_ERROR_STOP=1.
DO $$
BEGIN
  IF current_database() <> 'dearbuild_projects' OR to_regclass('public."User"') IS NOT NULL
     OR to_regclass('public."BuildJob"') IS NOT NULL OR to_regclass('build_directory.account') IS NULL
     OR current_user IN ('dearbuild_connector','dearbuild_console')
  THEN RAISE EXCEPTION 'Independent project database required'; END IF;
END $$;
CREATE TABLE build_connection.page_history (
  project text NOT NULL REFERENCES build_connection.profile(project),
  generation uuid NOT NULL,
  revision text NOT NULL CHECK (revision ~ '^[0-9a-f]{40}$'),
  pages jsonb NOT NULL,
  replaced_by text NOT NULL CHECK (replaced_by ~ '^[0-9a-f]{40}$' AND replaced_by <> revision),
  actor text NOT NULL,
  recorded timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(project,generation),
  FOREIGN KEY(project,actor) REFERENCES public."BuildProjectMember"("projectId","userId")
);
REVOKE ALL ON build_connection.page_history FROM PUBLIC;
GRANT INSERT,SELECT ON build_connection.page_history TO dearbuild_console;
GRANT UPDATE(pages,revision) ON build_connection.profile TO dearbuild_console;
