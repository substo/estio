-- Optional upgrade for an earlier isolated installation, with both services stopped.
-- Included by isolated.sql. Run the upgrade alone with psql -X -1 -v ON_ERROR_STOP=1.
DO $$
BEGIN
  IF current_database() <> 'dearbuild_projects' OR to_regclass('public."User"') IS NOT NULL
     OR to_regclass('public."BuildJob"') IS NOT NULL OR to_regclass('build_directory.account') IS NULL
     OR current_user IN ('dearbuild_connector','dearbuild_console')
  THEN RAISE EXCEPTION 'Independent project database required'; END IF;
END $$;
CREATE TABLE build_connection.decision (
  project text NOT NULL,
  feature uuid NOT NULL,
  feature_version integer NOT NULL,
  number integer NOT NULL CHECK(number>0),
  rule text CHECK(length(rule) BETWEEN 1 AND 500),
  reason text NOT NULL CHECK(length(reason) BETWEEN 1 AND 500),
  source text NOT NULL CHECK(length(source) BETWEEN 1 AND 500),
  actor text NOT NULL,
  recorded timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(project,feature,number),
  FOREIGN KEY(project,feature,feature_version) REFERENCES build_connection.feature(project,id,version),
  FOREIGN KEY(project,actor) REFERENCES public."BuildProjectMember"("projectId","userId")
);
REVOKE ALL ON build_connection.decision FROM PUBLIC;
GRANT INSERT,SELECT ON build_connection.decision TO dearbuild_console;
GRANT SELECT(project,feature,feature_version,number,rule,reason,source) ON build_connection.decision TO dearbuild_connector;
ALTER TABLE build_connection.entry DROP CONSTRAINT entry_operation_check,
 ADD CONSTRAINT entry_operation_check CHECK(operation IN ('negotiate','read-context','read-guidance','register-work','receive-event','report-evidence'));
