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
-- Do not grant the sender row locks or table access on the enrollment.
CREATE FUNCTION dearbuild_destination.wait_window(g uuid, signer_id text, starting boolean)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE cap integer;
BEGIN
  SELECT e.daily_limit INTO cap FROM dearbuild_destination.enrollment e
    WHERE e.generation=g AND e.signer=signer_id AND NOT e.paused FOR SHARE;
  IF NOT FOUND OR (starting AND (SELECT count(*) FROM dearbuild_destination.deferred d
      WHERE d.generation=g AND d.created>clock_timestamp()-interval '24 hours')>=cap)
    THEN RETURN NULL; END IF;
  RETURN floor(extract(epoch FROM clock_timestamp())*1000)::bigint+600000;
END $$;

-- Pending rows are private. A missing event key selects one bounded worker batch.
CREATE FUNCTION dearbuild_destination.waiting(g uuid, target uuid)
RETURNS SETOF dearbuild_destination.deferred LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT d.* FROM dearbuild_destination.deferred d WHERE d.generation=g AND (target IS NULL OR d.event=target)
    AND d.expires>extract(epoch FROM clock_timestamp())*1000
    AND NOT EXISTS (SELECT FROM dearbuild_destination.deferred_end e WHERE e.id=d.id)
    ORDER BY d.created,d.id LIMIT 100
$$;

CREATE FUNCTION dearbuild_destination.wait_once(
  g uuid, signer_id text, key_id uuid, target uuid, actor text, discussion text, change_number integer,
  session_hash text, role_hash text, scope_hash text, deadline bigint, proof text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE latest bigint;
BEGIN
  -- Keep the daily cap and the duplicate check in the same serialization order as acceptance.
  UPDATE dearbuild_destination.enrollment e SET serial=e.serial+1
    WHERE e.generation=g AND e.signer=signer_id AND NOT e.paused;
  IF NOT FOUND THEN RETURN false; END IF;
  latest:=dearbuild_destination.wait_window(g,signer_id,true);
  IF latest IS NULL OR deadline>latest OR deadline<=latest-600000
     OR EXISTS (SELECT FROM dearbuild_destination.waiting(g,target))
     OR EXISTS (SELECT FROM dearbuild_destination.result r WHERE r.event=target)
    THEN RETURN false; END IF;
  INSERT INTO dearbuild_destination.deferred
    (id,generation,event,author,talk,revision,session_digest,authority,binding,expires,signature)
    VALUES(key_id,g,target,actor,discussion,change_number,session_hash,role_hash,scope_hash,deadline,proof);
  RETURN true;
END $$;

CREATE FUNCTION dearbuild_destination.end_wait(g uuid,key_id uuid,reason text,accepted_attempt uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  INSERT INTO dearbuild_destination.deferred_end(id,state,attempt)
    SELECT d.id,reason,accepted_attempt FROM dearbuild_destination.deferred d
    WHERE d.id=key_id AND d.generation=g AND (reason<>'accepted' OR EXISTS (
      SELECT FROM dearbuild_destination.result r WHERE r.generation=g AND r.event=d.event
        AND r.attempt=accepted_attempt AND r.xmin=pg_current_xact_id()::xid AND d.expires>extract(epoch FROM clock_timestamp())*1000))
    ON CONFLICT DO NOTHING;
  RETURN FOUND;
END $$;

-- Only an owner projection. No session digest, identifier or discussion content.
CREATE FUNCTION dearbuild_destination.wait_summary(g uuid,target uuid,actor text)
RETURNS TABLE(revision integer, state text, until_ms bigint)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT d.revision, coalesce(e.state, CASE WHEN d.expires>extract(epoch FROM clock_timestamp())*1000
    THEN 'waiting' ELSE 'expired' END), d.expires
  FROM dearbuild_destination.deferred d LEFT JOIN dearbuild_destination.deferred_end e ON e.id=d.id
  WHERE d.generation=g AND d.event=target AND d.author=actor
  ORDER BY d.created DESC,d.id DESC LIMIT 1
$$;

REVOKE ALL ON FUNCTION dearbuild_destination.wait_summary(uuid,uuid,text),
  dearbuild_destination.wait_window(uuid,text,boolean),
  dearbuild_destination.waiting(uuid,uuid),
  dearbuild_destination.wait_once(uuid,text,uuid,uuid,text,text,integer,text,text,text,bigint,text),
  dearbuild_destination.end_wait(uuid,uuid,text,uuid) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_class t, aclexplode(t.relacl) a
      WHERE t.oid IN ('dearbuild_destination.deferred'::regclass,'dearbuild_destination.deferred_end'::regclass)
        AND a.grantee<>t.relowner)
    OR EXISTS (SELECT FROM pg_proc p, aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
        WHERE p.pronamespace='dearbuild_destination'::regnamespace
        AND p.proname IN ('wait_window','waiting','wait_once','end_wait','wait_summary') AND a.grantee<>p.proowner)
    THEN RAISE EXCEPTION 'Unexpected queue grants'; END IF;
END $$;
COMMIT;
