-- Optional installation by a compatible discussion host, NEVER an Estio
-- migration. The host owns the discussion rows and provides the two native
-- operations documented in conditional-routing.md. No grants by default.
BEGIN;
CREATE SCHEMA dearbuild_destination;
REVOKE ALL ON SCHEMA dearbuild_destination FROM PUBLIC;

-- A new random generation is enrolled out of band after every restore. The
-- application cannot open this gate. A missing row closes all new operations.
CREATE TABLE dearbuild_destination.enrollment (
  project text PRIMARY KEY CHECK (project='estio-pilot'),
  generation uuid NOT NULL UNIQUE,
  signer text NOT NULL CHECK (signer ~ '^[0-9a-f]{64}$'),
  daily_limit integer NOT NULL CHECK (daily_limit BETWEEN 1 AND 100),
  serial bigint NOT NULL DEFAULT 0,
  paused boolean NOT NULL DEFAULT true
);

CREATE TABLE dearbuild_destination.result (
  -- Keep past signatures verifiable even when enrollment is removed.
  project text NOT NULL CHECK (project='estio-pilot'),
  attempt uuid NOT NULL,
  event uuid NOT NULL,
  proof uuid NOT NULL,
  generation uuid NOT NULL,
  dispatch text NOT NULL CHECK (dispatch ~ '^[0-9a-f]{64}$'),
  signer text NOT NULL CHECK (signer ~ '^[0-9a-f]{64}$'),
  receipt uuid NOT NULL UNIQUE,
  run text NOT NULL CHECK (run ~ '^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,119}$'),
  signature text NOT NULL CHECK (signature ~ '^[A-Za-z0-9_-]{86}$'),
  accepted timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (project,attempt),
  UNIQUE (project,event),
  UNIQUE (project,proof),
  UNIQUE (project,run),
  FOREIGN KEY (project,attempt) REFERENCES public."BuildRoutingDispatch" ("projectId","attemptId")
);
ALTER TABLE dearbuild_destination.enrollment ENABLE ROW LEVEL SECURITY;
ALTER TABLE dearbuild_destination.result ENABLE ROW LEVEL SECURITY;
CREATE INDEX result_usage ON dearbuild_destination.result(project,accepted);

CREATE FUNCTION dearbuild_destination.immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'Delivery results are append only';
END;
$$;
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON dearbuild_destination.result
FOR EACH STATEMENT EXECUTE FUNCTION dearbuild_destination.immutable();

-- Only the enrolled sender can reserve a proof. The native host independently
-- authenticates sender, owner, assignment and verified-unsent history. It must
-- return the same live one-use proof until consumed, revoked or expired.
CREATE FUNCTION dearbuild_destination.reserve(p_generation uuid,p_signer text,p_scope text)
RETURNS TABLE(proof uuid, expires bigint, daily_limit integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  gate dearbuild_destination.enrollment%ROWTYPE;
BEGIN
  SELECT * INTO gate FROM dearbuild_destination.enrollment e
    WHERE e.generation=p_generation AND e.signer=p_signer AND NOT e.paused FOR SHARE;
  IF NOT FOUND OR p_scope IS NULL OR p_scope !~ '^[0-9a-f]{64}$' THEN RETURN; END IF;
  IF (SELECT count(*) FROM dearbuild_destination.result r
       WHERE r.project=gate.project AND r.accepted>clock_timestamp()-interval '24 hours')>=gate.daily_limit
    THEN RETURN; END IF;
  RETURN QUERY SELECT g.proof, g.expires, gate.daily_limit
    FROM dearbuild_host.reserve_reference(session_user::text,gate.generation,p_scope) g
    WHERE g.expires BETWEEN floor(extract(epoch FROM clock_timestamp())*1000)::bigint+1
        AND floor(extract(epoch FROM clock_timestamp())*1000)::bigint+60000
      AND NOT EXISTS (SELECT FROM dearbuild_destination.result r WHERE r.proof=g.proof AND r.project=gate.project);
END;
$$;

-- The host must append the reference in this very transaction, with the
-- exact predecessor, authorization and idle checks under its own row locks.
-- A native refusal or a missing implementation aborts the whole operation.
CREATE FUNCTION dearbuild_destination.accept(
  p_generation uuid,p_signer text,p_scope text,p_attempt uuid,p_digest text,p_text text,p_packet jsonb,
  p_run uuid,p_receipt uuid,p_signature text
) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  gate dearbuild_destination.enrollment%ROWTYPE;
  expiry timestamptz;
  native_run text;
  c jsonb := p_packet->'condition';
BEGIN
  -- A write also invalidates stale repeatable-read snapshots at this gate.
  UPDATE dearbuild_destination.enrollment e SET serial=e.serial+1
    WHERE e.generation=p_generation AND e.signer=p_signer AND NOT e.paused RETURNING * INTO STRICT gate;
  IF p_scope IS NULL OR p_scope !~ '^[0-9a-f]{64}$' OR p_run IS NULL
    OR p_packet->>'protocol' IS DISTINCT FROM 'library-reference-v1'
    OR p_packet->>'projectId' IS DISTINCT FROM gate.project
    OR p_packet->>'attemptId' IS DISTINCT FROM p_attempt::text
    OR p_packet->>'signer' IS DISTINCT FROM gate.signer
    OR p_packet - ARRAY['protocol','projectId','eventId','attemptId','historyProofId','expires','signer',
        'reference','condition'] IS DISTINCT FROM '{}'::jsonb
    OR c - ARRAY['classificationRevision','assignmentId','admission','purposeRevision','purposeDigest',
        'policyRevision','workerId','talkId','threadId','previousRun','environment','remoteProject','profile']
        IS DISTINCT FROM '{}'::jsonb
    OR (p_packet->>'reference')::jsonb IS DISTINCT FROM jsonb_build_object(
        'kind','library-request-reference','projectId',gate.project,'eventId',p_packet->>'eventId',
        'editionKey','estio','classificationRevision',c->'classificationRevision')
    OR encode(sha256(convert_to(p_text,'UTF8')),'hex') IS DISTINCT FROM p_digest
    OR p_text::jsonb IS DISTINCT FROM jsonb_build_array(
        p_packet->'protocol',p_packet->'projectId',p_packet->'eventId',p_packet->'attemptId',
        p_packet->'historyProofId',p_packet->'expires',p_packet->'signer',p_packet->'reference',
        c->'classificationRevision',c->'assignmentId',c->'admission',c->'purposeRevision',c->'purposeDigest',
        c->'policyRevision',c->'workerId',c->'talkId',c->'threadId',c->'previousRun',c->'environment',
        c->'remoteProject',c->'profile')
    THEN RAISE EXCEPTION 'Invalid reference'; END IF;
  SELECT d."expiresAt" INTO STRICT expiry
    FROM public."BuildRoutingDispatch" d JOIN public."BuildRoutingAttempt" a
      USING ("projectId","attemptId")
    WHERE d."projectId"=gate.project AND d."attemptId"=p_attempt
      AND d.digest=p_digest AND d.signer=gate.signer
      AND d."expiresAt"=to_timestamp((p_packet->>'expires')::bigint/1000.0)
      AND a."eventId"=p_packet->>'eventId' AND a."historyProofId"=(p_packet->>'historyProofId')::uuid
      AND a.sequence=1 AND a."previousReceiptId" IS NULL
      AND a."classificationRevision"=(p_packet#>>'{condition,classificationRevision}')::integer
      AND a."policyRevision"=(p_packet#>>'{condition,policyRevision}')::integer
      AND a."talkId"=(c->>'talkId') AND a."workerId"=(c->>'workerId')
      AND a."threadDigest"=encode(sha256(convert_to(c->>'threadId','UTF8')),'hex')
      AND d."previousRunDigest"=encode(sha256(convert_to(c->>'previousRun','UTF8')),'hex')
      AND d.xmin=pg_current_xact_id()::xid;
  IF expiry<=clock_timestamp() OR expiry>clock_timestamp()+interval '60 seconds'
     OR (SELECT count(*) FROM dearbuild_destination.result r
       WHERE r.project=gate.project AND r.accepted>clock_timestamp()-interval '24 hours')>=gate.daily_limit
     OR EXISTS (SELECT FROM dearbuild_destination.result r WHERE r.project=gate.project
       AND (r.event=(p_packet->>'eventId')::uuid OR r.proof=(p_packet->>'historyProofId')::uuid))
    THEN RAISE EXCEPTION 'Reference unavailable'; END IF;
  SELECT h.run INTO STRICT native_run FROM dearbuild_host.append_reference(
    session_user::text,gate.generation,p_scope,p_packet,p_run) h;
  IF native_run IS DISTINCT FROM p_run::text OR native_run=(c->>'previousRun') OR expiry<=clock_timestamp()
    THEN RAISE EXCEPTION 'Reference not accepted'; END IF;
  INSERT INTO dearbuild_destination.result(project,attempt,event,proof,generation,dispatch,signer,receipt,run,signature)
    VALUES(gate.project,p_attempt,(p_packet->>'eventId')::uuid,(p_packet->>'historyProofId')::uuid,
           gate.generation,p_digest,gate.signer,p_receipt,native_run,p_signature);
  RETURN native_run;
END;
$$;

CREATE FUNCTION dearbuild_destination.read_result(p_project text,p_attempt uuid)
RETURNS TABLE(receipt uuid,run text,signature text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT r.receipt,r.run,r.signature FROM dearbuild_destination.result r
    WHERE r.project=p_project AND r.attempt=p_attempt
$$;

REVOKE ALL ON ALL TABLES IN SCHEMA dearbuild_destination FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA dearbuild_destination FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_namespace n, aclexplode(n.nspacl) a
      WHERE n.oid='dearbuild_destination'::regnamespace AND a.grantee<>n.nspowner)
    OR EXISTS (SELECT FROM pg_class t, aclexplode(t.relacl) a
      WHERE t.relnamespace='dearbuild_destination'::regnamespace AND a.grantee<>t.relowner)
    OR EXISTS (SELECT FROM pg_proc p, aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
      WHERE p.pronamespace='dearbuild_destination'::regnamespace AND a.grantee<>p.proowner)
    THEN RAISE EXCEPTION 'Unexpected routing grants'; END IF;
END $$;
COMMIT;
