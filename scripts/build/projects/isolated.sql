-- Run with psql in a new private database. Never apply to the Estio cluster.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL search_path = pg_catalog, public;
DO $$
BEGIN
  IF current_database() <> 'dearbuild_projects' OR EXISTS (
    SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
  ) OR EXISTS (SELECT FROM pg_database WHERE datname IN ('estio','substo'))
  THEN RAISE EXCEPTION 'A separate empty project database is required'; END IF;
  IF 2 <> (SELECT count(*) FROM pg_roles r
    WHERE r.rolname IN ('dearbuild_console','dearbuild_connector') AND r.rolcanlogin AND NOT
    (r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication
      OR r.rolinherit OR r.rolname=current_user OR EXISTS(SELECT FROM pg_auth_members WHERE member=r.oid)
      OR EXISTS(SELECT FROM pg_database WHERE datdba=r.oid)))
  THEN RAISE EXCEPTION 'Provision two restricted service roles first'; END IF;
END $$;
REVOKE ALL ON DATABASE dearbuild_projects FROM PUBLIC;
GRANT CONNECT ON DATABASE dearbuild_projects TO dearbuild_console,dearbuild_connector;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO dearbuild_console,dearbuild_connector;
CREATE SCHEMA build_directory;
REVOKE ALL ON SCHEMA build_directory FROM PUBLIC;
CREATE TABLE build_directory.account (
  id text PRIMARY KEY CHECK(id ~ '^[A-Za-z0-9._:-]{1,120}$'),
  label text NOT NULL CHECK(length(label) BETWEEN 1 AND 120),
  active boolean NOT NULL DEFAULT true
);
CREATE TABLE build_directory.login (
  digest text PRIMARY KEY CHECK(digest ~ '^[a-f0-9]{64}$'),
  id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  account text NOT NULL REFERENCES build_directory.account(id),
  expires timestamptz NOT NULL CHECK(isfinite(expires))
);
CREATE TABLE build_directory.source (
  account text NOT NULL REFERENCES build_directory.account(id),
  repository text NOT NULL,
  revision text NOT NULL CHECK(revision ~ '^[0-9a-f]{40}$'),
  checkout text NOT NULL CHECK(left(checkout,1)='/'),
  origin text,
  PRIMARY KEY(account,repository)
);
CREATE TABLE build_directory.reviewer (
  account text NOT NULL REFERENCES build_directory.account(id),
  subject text NOT NULL REFERENCES build_directory.account(id),
  PRIMARY KEY(account,subject), CHECK (account<>subject)
);
CREATE TABLE public."BuildProject" (
  id text PRIMARY KEY CHECK(id ~ '^project-[0-9a-f-]{36}$'),
  name text NOT NULL CHECK(length(name) BETWEEN 1 AND 80)
);
CREATE TABLE public."BuildProjectMember" (
  "projectId" text REFERENCES public."BuildProject"(id),
  "userId" text REFERENCES build_directory.account(id),
  role text NOT NULL CHECK(role IN ('OWNER','REVIEWER')),
  "reviewVersion" uuid NOT NULL DEFAULT gen_random_uuid(),
  "revokedAt" timestamptz,
  guard boolean CHECK(guard IS NULL),
  PRIMARY KEY("projectId","userId")
);
CREATE FUNCTION build_directory.rotate_membership() RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog AS $$
BEGIN NEW."reviewVersion"=gen_random_uuid(); RETURN NEW; END $$;
CREATE TRIGGER rotate_membership BEFORE UPDATE OF role,"revokedAt" ON public."BuildProjectMember"
  FOR EACH ROW EXECUTE FUNCTION build_directory.rotate_membership();
CREATE FUNCTION build_directory.disable() RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog AS $$
BEGIN
  DELETE FROM build_directory.login WHERE account=NEW.id;
  UPDATE public."BuildProjectMember" SET "revokedAt"=clock_timestamp()
    WHERE "userId"=NEW.id AND "revokedAt" IS NULL;
  RETURN NEW;
END $$;
CREATE TRIGGER disable_account AFTER UPDATE OF active ON build_directory.account
  FOR EACH ROW WHEN (NOT NEW.active) EXECUTE FUNCTION build_directory.disable();
CREATE TABLE public."BuildRepository" (
  id text PRIMARY KEY, "projectId" text NOT NULL UNIQUE REFERENCES public."BuildProject"(id),
  identity text NOT NULL UNIQUE CHECK(identity <> 'github.com/substo/estio'),
  UNIQUE("projectId",identity)
);
CREATE TABLE public."BuildEdition" (
  "projectId" text REFERENCES public."BuildProject"(id), key text CHECK(key='primary'),
  PRIMARY KEY("projectId",key)
);
CREATE TABLE public."BuildOrigin" (
  "projectId" text NOT NULL,"editionKey" text NOT NULL,environment text NOT NULL CHECK(environment='production'),
  origin text PRIMARY KEY, FOREIGN KEY("projectId","editionKey") REFERENCES public."BuildEdition"("projectId",key)
);

\ir tables.sql
\ir decisions.sql
\ir page-map.sql

-- PostgreSQL requires an UPDATE privilege even for SELECT ... FOR SHARE.
-- Only the null guard is writable by the connector on these three tables.
ALTER TABLE build_connection.device ADD COLUMN guard boolean CHECK(guard IS NULL);
ALTER TABLE build_connection.profile ADD COLUMN guard boolean CHECK(guard IS NULL);
GRANT USAGE ON SCHEMA build_connection TO dearbuild_console,dearbuild_connector;
GRANT SELECT,INSERT ON public."BuildProject",public."BuildProjectMember",public."BuildRepository",
  public."BuildEdition",public."BuildOrigin",build_connection.profile,build_connection.device,
  build_connection.feature,build_connection.audit TO dearbuild_console;
GRANT UPDATE("revokedAt") ON public."BuildProjectMember" TO dearbuild_console;
GRANT UPDATE(revoked) ON build_connection.device TO dearbuild_console;
GRANT UPDATE(paused,generation,daily_limit,retention_days) ON build_connection.profile TO dearbuild_console;
GRANT SELECT,UPDATE(payload) ON build_connection.entry TO dearbuild_console;
GRANT SELECT ON build_connection.feature TO dearbuild_connector;
GRANT SELECT,UPDATE(guard) ON public."BuildProjectMember",build_connection.device,
  build_connection.profile TO dearbuild_connector;
GRANT SELECT,INSERT,UPDATE(payload) ON build_connection.entry TO dearbuild_connector;

-- Only the trusted directory operator issues and revokes sessions and sources.
CREATE FUNCTION build_directory.resolve(token text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE actor text; session_id uuid; sources jsonb; reviewers jsonb;
BEGIN
  SELECT l.account,l.id INTO actor,session_id FROM build_directory.login l
  JOIN build_directory.account a ON a.id=l.account
  WHERE digest=token AND a.active AND l.expires>clock_timestamp() FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT jsonb_agg(to_jsonb(s) ORDER BY s.repository) INTO sources FROM
    (SELECT repository,revision,checkout,origin FROM build_directory.source WHERE account=actor FOR SHARE) s;
  SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) INTO reviewers FROM
    (SELECT a.id,a.label AS name FROM build_directory.reviewer m JOIN build_directory.account a ON a.id=m.subject
      WHERE m.account=actor AND a.active FOR SHARE) r;
  RETURN jsonb_strip_nulls(jsonb_build_object('user',actor,'version',session_id,
    'sources',coalesce(sources,'[]'),'reviewers',coalesce(reviewers,'[]')));
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA build_directory FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA build_directory FROM PUBLIC;
GRANT USAGE ON SCHEMA build_directory TO dearbuild_console;
GRANT EXECUTE ON FUNCTION build_directory.resolve(text) TO dearbuild_console;
COMMIT;
