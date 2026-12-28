-- Optional native PostgreSQL Library discussion host. Install with the
-- receiver's private owner. Never install for a mirror of an external chat.
-- The discussion row is authoritative. All writers must lock it before
-- changing the head, active work, eligibility, assignment or owner.
BEGIN;
CREATE SCHEMA dearbuild_host;
REVOKE ALL ON SCHEMA dearbuild_host FROM PUBLIC;

CREATE TABLE dearbuild_host.discussion (
  thread text PRIMARY KEY,
  generation uuid NOT NULL,
  author text NOT NULL,
  talk text NOT NULL UNIQUE,
  latest text NOT NULL,
  eligible boolean NOT NULL DEFAULT false,
  busy boolean NOT NULL DEFAULT true,
  assignment text NOT NULL,
  admission text NOT NULL,
  policy integer NOT NULL,
  purpose text NOT NULL CHECK (purpose ~ '^[0-9a-f]{64}$'),
  purpose_revision integer NOT NULL,
  worker text NOT NULL,
  environment text NOT NULL,
  remote_project text NOT NULL,
  profile text NOT NULL
);

-- The independent authority issues one short-lived permit only after
-- verifying access, assignment, work and complete unsent history. It must
-- withdraw approval here in the same transaction as a revocation.
CREATE TABLE dearbuild_host.permission (
  proof uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sender text NOT NULL,
  generation uuid NOT NULL,
  thread text NOT NULL REFERENCES dearbuild_host.discussion(thread),
  event uuid NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  recorded_at timestamptz(3) NOT NULL,
  scope text NOT NULL CHECK (scope ~ '^[0-9a-f]{64}$'),
  issued timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires bigint NOT NULL CHECK (expires <= floor(extract(epoch FROM issued)*1000)+60000),
  allowed boolean NOT NULL DEFAULT false,
  consumed boolean NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX one_permission ON dearbuild_host.permission(event) WHERE allowed AND NOT consumed;

CREATE TABLE dearbuild_host.native_run (
  id uuid PRIMARY KEY,
  thread text NOT NULL REFERENCES dearbuild_host.discussion(thread),
  previous text NOT NULL,
  event uuid NOT NULL UNIQUE,
  proof uuid NOT NULL UNIQUE REFERENCES dearbuild_host.permission(proof),
  reference jsonb NOT NULL,
  accepted timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (thread, previous)
);
ALTER TABLE dearbuild_host.discussion ENABLE ROW LEVEL SECURITY;
ALTER TABLE dearbuild_host.permission ENABLE ROW LEVEL SECURITY;
ALTER TABLE dearbuild_host.native_run ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION dearbuild_host.immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'Library references are append only';
END;
$$;
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON dearbuild_host.native_run
FOR EACH STATEMENT EXECUTE FUNCTION dearbuild_host.immutable();

-- Match routingPermitDigest without trusting any packet fields. Serialize
-- each scalar separately so whitespace inside an identifier is preserved.
CREATE FUNCTION dearbuild_host.binding(g dearbuild_host.permission, d dearbuild_host.discussion)
RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT encode(sha256(convert_to('[' || string_agg(value::text,',' ORDER BY ord) || ']','UTF8')),'hex')
    FROM jsonb_array_elements(jsonb_build_array(
      'library-reference-permit-v1','estio-pilot',g.event,g.revision,
      to_char(g.recorded_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      d.author,d.assignment,d.admission,d.purpose_revision,d.purpose,d.policy,
      d.worker,d.talk,d.thread,d.latest,d.environment,d.remote_project,d.profile
    )) WITH ORDINALITY AS fields(value,ord)
$$;

CREATE FUNCTION dearbuild_host.reserve_reference(p_sender text,p_generation uuid,p_scope text)
RETURNS TABLE(proof uuid,expires bigint) LANGUAGE sql SET search_path=pg_catalog AS $$
  SELECT g.proof,g.expires FROM dearbuild_host.permission g
    JOIN dearbuild_host.discussion d ON d.thread=g.thread AND d.generation=g.generation
    WHERE p_sender=session_user AND g.sender=p_sender AND g.generation=p_generation
      AND g.allowed AND NOT g.consumed AND g.scope=p_scope AND d.eligible AND NOT d.busy
      AND g.issued<=clock_timestamp() AND g.expires>extract(epoch FROM clock_timestamp())*1000
      AND dearbuild_host.binding(g,d)=g.scope
      AND NOT EXISTS (SELECT FROM dearbuild_host.native_run r WHERE r.event=g.event)
$$;

-- Only the private receiver may call this function. Its wrapper validates
-- the dispatch and signature binding. Consume and append in that same tx.
CREATE FUNCTION dearbuild_host.append_reference(
  p_sender text,p_generation uuid,p_scope text,p_packet jsonb,p_run uuid
) RETURNS TABLE(run text) LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  g dearbuild_host.permission%ROWTYPE;
  d dearbuild_host.discussion%ROWTYPE;
  ref jsonb;
BEGIN
  SELECT * INTO STRICT g FROM dearbuild_host.permission a
    WHERE p_sender=session_user AND a.sender=p_sender AND a.generation=p_generation
      AND a.proof=(p_packet->>'historyProofId')::uuid AND a.scope=p_scope
      AND a.allowed AND NOT a.consumed FOR UPDATE;
  SELECT * INTO STRICT d FROM dearbuild_host.discussion t
    WHERE t.thread=g.thread AND t.generation=g.generation AND t.eligible AND NOT t.busy FOR UPDATE;

  ref := jsonb_build_object('kind','library-request-reference','projectId','estio-pilot',
    'eventId',g.event,'editionKey','estio','classificationRevision',g.revision);
  IF g.issued>clock_timestamp() OR g.expires<=extract(epoch FROM clock_timestamp())*1000
    OR p_packet->'expires' IS DISTINCT FROM to_jsonb(g.expires)
    OR p_packet->>'eventId' IS DISTINCT FROM g.event::text
    OR (p_packet->>'reference')::jsonb IS DISTINCT FROM ref
    OR d.latest=p_run::text OR dearbuild_host.binding(g,d) IS DISTINCT FROM g.scope
    OR p_packet->'condition' IS DISTINCT FROM jsonb_build_object(
      'classificationRevision',g.revision,'assignmentId',d.assignment,'admission',d.admission,
      'purposeRevision',d.purpose_revision,'purposeDigest',d.purpose,'policyRevision',d.policy,
      'workerId',d.worker,'talkId',d.talk,'threadId',d.thread,'previousRun',d.latest,
      'environment',d.environment,'remoteProject',d.remote_project,'profile',d.profile)
    THEN RAISE EXCEPTION 'Library discussion or permission changed'; END IF;

  UPDATE dearbuild_host.permission SET consumed=true WHERE proof=g.proof;
  UPDATE dearbuild_host.discussion SET latest=p_run::text WHERE thread=d.thread;
  INSERT INTO dearbuild_host.native_run(id,thread,previous,event,proof,reference)
    VALUES(p_run,d.thread,d.latest,g.event,g.proof,ref);
  RETURN QUERY SELECT p_run::text;
END;
$$;

REVOKE ALL ON ALL TABLES IN SCHEMA dearbuild_host FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA dearbuild_host FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_namespace n, aclexplode(n.nspacl) a
      WHERE n.oid='dearbuild_host'::regnamespace AND a.grantee<>n.nspowner)
    OR EXISTS (SELECT FROM pg_class t, aclexplode(t.relacl) a
      WHERE t.relnamespace='dearbuild_host'::regnamespace AND a.grantee<>t.relowner)
    OR EXISTS (SELECT FROM pg_proc p, aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
      WHERE p.pronamespace='dearbuild_host'::regnamespace AND a.grantee<>p.proowner)
    THEN RAISE EXCEPTION 'Unexpected native discussion grants'; END IF;
END $$;
COMMIT;
