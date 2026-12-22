-- Synthetic discussion host. It owns the native discussion and the separate
-- permission to append a reference. There is deliberately no T3 transport.
CREATE SCHEMA dearbuild_host;
CREATE TABLE dearbuild_host.permission (
  sender text, generation uuid, scope text, proof uuid PRIMARY KEY,
  expires bigint, allowed boolean DEFAULT true, consumed boolean DEFAULT false
);
CREATE TABLE dearbuild_host.discussion (
  thread text PRIMARY KEY, latest text NOT NULL, busy boolean DEFAULT false,
  assignment text, admission text, policy integer, purpose text
);
CREATE TABLE dearbuild_host.native_run (
  id uuid PRIMARY KEY, thread text REFERENCES dearbuild_host.discussion(thread),
  reference jsonb NOT NULL
);
CREATE FUNCTION dearbuild_host.reserve_reference(p_sender text,p_generation uuid,p_scope text)
RETURNS TABLE(proof uuid,expires bigint) LANGUAGE sql AS $$
  SELECT g.proof,g.expires FROM dearbuild_host.permission g
  WHERE g.sender=p_sender AND g.generation=p_generation AND g.scope=p_scope AND g.allowed AND NOT g.consumed
$$;
CREATE FUNCTION dearbuild_host.append_reference(
  p_sender text,p_generation uuid,p_scope text,p_packet jsonb,p_run uuid
) RETURNS TABLE(run text) LANGUAGE plpgsql AS $$
DECLARE
  c jsonb := p_packet->'condition';
BEGIN
  UPDATE dearbuild_host.permission g SET consumed=true
    WHERE g.sender=p_sender AND g.generation=p_generation AND g.scope=p_scope AND g.allowed AND NOT g.consumed
      AND g.proof=(p_packet->>'historyProofId')::uuid AND g.expires=(p_packet->>'expires')::bigint
      AND g.expires>extract(epoch FROM clock_timestamp())*1000;
  IF NOT FOUND THEN RAISE EXCEPTION 'Permission changed'; END IF;
  UPDATE dearbuild_host.discussion d SET latest=p_run::text
    WHERE d.thread=c->>'threadId' AND d.latest=c->>'previousRun' AND NOT d.busy
      AND d.assignment=c->>'assignmentId' AND d.admission=c->>'admission'
      AND d.policy=(c->>'policyRevision')::integer AND d.purpose=c->>'purposeDigest';
  IF NOT FOUND THEN RAISE EXCEPTION 'Discussion changed'; END IF;
  INSERT INTO dearbuild_host.native_run VALUES(p_run,c->>'threadId',(p_packet->>'reference')::jsonb);
  RETURN QUERY SELECT p_run::text;
END;
$$;
