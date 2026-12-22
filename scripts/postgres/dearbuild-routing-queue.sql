-- Optional extension for the enrolled PostgreSQL discussion receiver.
-- Install as the receiver owner. Never restore pending consent into a new generation.
BEGIN;
CREATE TABLE dearbuild_destination.deferred (
  id uuid PRIMARY KEY,
  generation uuid NOT NULL,
  event uuid NOT NULL,
  author text NOT NULL,
  revision integer NOT NULL CHECK (revision>0),
  talk text NOT NULL,
  authority text NOT NULL CHECK (authority ~ '^[0-9a-f]{64}$'),
  session_digest text NOT NULL CHECK (session_digest ~ '^[0-9a-f]{64}$'),
  binding text NOT NULL CHECK (binding ~ '^[0-9a-f]{64}$'),
  expires bigint NOT NULL,
  signature text NOT NULL CHECK (signature ~ '^[A-Za-z0-9_-]{86}$'),
  created timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (expires BETWEEN extract(epoch FROM created)*1000 AND extract(epoch FROM created)*1000+600000)
);
CREATE INDEX deferred_event ON dearbuild_destination.deferred(generation,event,created DESC);
CREATE INDEX deferred_expiry ON dearbuild_destination.deferred(generation,expires);
CREATE TABLE dearbuild_destination.deferred_end (
  id uuid PRIMARY KEY REFERENCES dearbuild_destination.deferred(id),
  state text NOT NULL CHECK (state IN ('cancelled','held','accepted')),
  attempt uuid UNIQUE,
  project text NOT NULL DEFAULT 'estio-pilot' CHECK (project='estio-pilot'),
  FOREIGN KEY(project,attempt) REFERENCES dearbuild_destination.result(project,attempt),
  CHECK ((state='accepted')=(attempt IS NOT NULL)),
  recorded timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON dearbuild_destination.deferred
FOR EACH STATEMENT EXECUTE FUNCTION dearbuild_destination.immutable();
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON dearbuild_destination.deferred_end
FOR EACH STATEMENT EXECUTE FUNCTION dearbuild_destination.immutable();
ALTER TABLE dearbuild_destination.deferred ENABLE ROW LEVEL SECURITY;
ALTER TABLE dearbuild_destination.deferred_end ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON dearbuild_destination.deferred,dearbuild_destination.deferred_end FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_class t, aclexplode(t.relacl) a
      WHERE t.oid IN ('dearbuild_destination.deferred'::regclass,'dearbuild_destination.deferred_end'::regclass)
        AND a.grantee<>t.relowner) THEN RAISE EXCEPTION 'Unexpected queue grants'; END IF;
END $$;
COMMIT;
