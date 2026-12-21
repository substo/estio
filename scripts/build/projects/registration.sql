-- Operator rehearsal schema. Does not remove the production pilot-only check,
-- add a queue, touch grants on existing tables or grant access to a web role.
BEGIN;
SET LOCAL lock_timeout='3s';
CREATE SCHEMA build_connection;
REVOKE ALL ON SCHEMA build_connection FROM public;
CREATE TABLE build_connection.profile (
  project text PRIMARY KEY REFERENCES public."BuildProject"(id) CHECK (project <> 'estio-pilot'),
  repository text NOT NULL UNIQUE,
  brief jsonb NOT NULL,
  pages jsonb NOT NULL,
  revision text NOT NULL CHECK (revision ~ '^[0-9a-f]{40}$'),
  paused boolean NOT NULL DEFAULT true,
  generation uuid NOT NULL DEFAULT gen_random_uuid(),
  daily_limit int NOT NULL DEFAULT 50 CHECK (daily_limit BETWEEN 1 AND 500),
  retention_days int NOT NULL DEFAULT 30 CHECK (retention_days BETWEEN 1 AND 365),
  FOREIGN KEY(project,repository) REFERENCES public."BuildRepository"("projectId",identity)
);
CREATE TABLE build_connection.feature (
  project text NOT NULL REFERENCES build_connection.profile(project),
  id uuid NOT NULL,
  version int NOT NULL CHECK (version > 0),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  purpose text NOT NULL CHECK (length(purpose) BETWEEN 1 AND 500),
  route text,
  actor text NOT NULL,
  recorded timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (project,id,version),
  FOREIGN KEY(project,actor) REFERENCES public."BuildProjectMember"("projectId","userId")
);
CREATE TABLE build_connection.device (
  project text REFERENCES build_connection.profile(project),
  id uuid NOT NULL,
  sponsor text NOT NULL,
  membership uuid NOT NULL,
  public_key text NOT NULL UNIQUE,
  capabilities text[] NOT NULL,
  harness text NOT NULL CHECK (harness IN ('t3','external')),
  revoked timestamptz,
  PRIMARY KEY(project,id),
  FOREIGN KEY(project,sponsor) REFERENCES public."BuildProjectMember"("projectId","userId")
);
CREATE TABLE build_connection.entry (
  project text NOT NULL,
  device uuid NOT NULL,
  event uuid NOT NULL,
  operation text NOT NULL CHECK (operation IN ('negotiate','read-context','register-work','receive-event','report-evidence')),
  digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
  observed timestamptz NOT NULL DEFAULT clock_timestamp(),
  payload jsonb,
  PRIMARY KEY(project,event),
  FOREIGN KEY(project,device) REFERENCES build_connection.device(project,id)
);
CREATE INDEX connection_usage ON build_connection.entry(project,observed);
CREATE TABLE build_connection.audit (
  project text NOT NULL REFERENCES build_connection.profile(project),
  actor text NOT NULL, action text NOT NULL, device uuid, subject text,
  at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON ALL TABLES IN SCHEMA build_connection FROM public;
COMMIT;
