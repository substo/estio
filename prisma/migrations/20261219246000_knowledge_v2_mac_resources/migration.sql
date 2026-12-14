-- Keep light diagnostics on the existing authenticated device and lease path.
DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_claim_device_jobs(uuid,text,text,integer,integer)'::regprocedure);
  patched:=replace(def,'p_lease_seconds integer)', 'p_lease_seconds integer, p_light_only boolean)');
  IF patched=def THEN RAISE EXCEPTION 'Missing device claim signature'; END IF;
  def:=patched;
  patched:=replace(def,$old$and status='queued' and run_after <= pg_catalog.clock_timestamp()$old$,
    $new$and status='queued' and run_after <= pg_catalog.clock_timestamp() and (not p_light_only or not payload ? 'provider')$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing diagnostic selection'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_device_command(text,text,text,jsonb,text)'::regprocedure);
  patched:=replace(def,$old$elsif p_operation='claim' then
  select coalesce(jsonb_agg(to_jsonb(x)),'[]') into v_result from studio.studio_claim_device_jobs(d.id,d.location_id,v_worker,(p_body->>'limit')::integer,(p_body->>'leaseSeconds')::integer) x;$old$,
    $new$elsif p_operation in ('claim','claim_light') then
  select coalesce(jsonb_agg(to_jsonb(x)),'[]') into v_result from studio.studio_claim_device_jobs(d.id,d.location_id,v_worker,(p_body->>'limit')::integer,(p_body->>'leaseSeconds')::integer,p_operation='claim_light') x;$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing base device claim'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_agent_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
  patched:=replace(def,$old$ORDER BY created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED;$old$,
    $new$AND (p_body->>'answerOnly' IS DISTINCT FROM 'true' OR payload ? 'answerVersion')
   ORDER BY created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED;$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing Knowledge job selection'; END IF;
  def:=patched;
  patched:=replace(def,$old$IF p_operation='claim' AND p_body->>'importKnowledgeOnly'='true' THEN RETURN '[]'::jsonb; END IF;$old$,
    $new$IF p_operation='claim' AND (p_body->>'importKnowledgeOnly'='true' OR p_body->>'answerOnly'='true') THEN RETURN '[]'::jsonb; END IF;$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing Knowledge claim fallthrough'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_pick_paste_job_device(text,text,text,uuid,boolean,uuid)'::regprocedure);
  patched:=replace(def,$old$AND r.plan#>>'{candidates,0,kind}' IS NOT NULL$old$,
    $new$AND r.plan#>>'{candidates,0,kind}' IS NOT NULL AND NOT d.report ? 'knowledgeBackgroundWait'$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing paste device readiness filter'; END IF;
  EXECUTE patched;
END $migration$;

REVOKE ALL ON FUNCTION studio.studio_claim_device_jobs(uuid,text,text,integer,integer,boolean) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION studio.studio_claim_scheduled_device(p_token_hash text,p_app text,p_body jsonb,p_estio_authorized_by text,p_observed jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d studio.studio_devices; jobs jsonb:='[]'; mode text:=p_body->>'resourceMode'; idle boolean:=false; heavy_slot_clear boolean:=false;
BEGIN
  IF mode IS NULL OR mode NOT IN ('normal','interactive','light') OR p_body->>'limit' IS DISTINCT FROM '1'
     OR p_body->>'workerId' IS NULL OR p_body->>'workerId' !~ '^[A-Za-z0-9:._-]{1,100}$'
     OR coalesce((p_body->>'leaseSeconds')::integer,0) NOT BETWEEN 10 AND 3600 THEN
    RAISE EXCEPTION 'Invalid resource claim' USING ERRCODE='22023';
  END IF;
  SELECT * INTO d FROM studio.studio_devices WHERE token_hash=p_token_hash AND app=p_app AND revoked_at IS NULL;
  IF NOT FOUND OR (d.app='estio' AND d.created_by IS DISTINCT FROM p_estio_authorized_by) THEN
    RAISE EXCEPTION 'Device authentication failed' USING ERRCODE='42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('studio-device-resources:'||d.id,0));
  -- A replayed process may still have a lease whose claim response was lost.
  IF NOT d.paused AND mode<>'light' AND NOT EXISTS (
    SELECT FROM studio.studio_jobs WHERE device_id=d.id AND status='running' AND lease_expires_at>clock_timestamp()
  ) AND NOT EXISTS (
    SELECT FROM studio.studio_knowledge_embedding_work WHERE location_id=d.location_id AND device_id=d.id
      AND state='leased' AND lease_expires_at>clock_timestamp()
  ) THEN
    heavy_slot_clear:=true;
    p_body:=p_body-'importKnowledgeOnly'-'ownerVideoOnly'-'waitForOwnerVideo'-'answerOnly';
    -- Use the same answer authority, intake and lease code as the regular Knowledge claim.
    jobs:=studio.studio_knowledge_agent_device_command(p_token_hash,p_app,'claim',p_body||'{"answerOnly":true}',p_estio_authorized_by,p_observed);
    IF jobs='[]' AND mode='normal' THEN
      jobs:=studio.studio_priority_device_command(p_token_hash,p_app,'claim',p_body,p_estio_authorized_by,p_observed);
      idle:=jobs='[]';
    END IF;
  END IF;
  IF jobs='[]' AND NOT idle THEN
    -- Basic checks can run during pressure and alongside heavy work. Provider checks must wait.
    jobs:=studio.studio_device_command(p_token_hash,p_app,'claim_light',p_body,p_estio_authorized_by);
  END IF;
  -- The Mac can reserve a turn for a due probe after checking for an Ask AI job.
  IF mode='interactive' THEN idle:=heavy_slot_clear AND jobs='[]'; END IF;
  RETURN jsonb_build_object('jobs',jobs,'maintenanceAllowed',idle);
END $$;

REVOKE ALL ON FUNCTION studio.studio_claim_scheduled_device(text,text,jsonb,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_claim_scheduled_device(text,text,jsonb,text,jsonb) TO service_role;

CREATE OR REPLACE FUNCTION studio.studio_poll_knowledge_embeddings(p_token_hash text,p_app text,p_estio_authorized_by text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d studio.studio_devices;
BEGIN
  -- Take the same lock as scheduled claims, before the existing membership and device locks.
  SELECT * INTO d FROM studio.studio_devices WHERE token_hash=p_token_hash AND app=p_app AND revoked_at IS NULL;
  IF NOT FOUND OR (d.app='estio' AND d.created_by IS DISTINCT FROM p_estio_authorized_by) THEN
    RAISE EXCEPTION 'Embedding device unavailable' USING ERRCODE='42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('studio-device-resources:'||d.id,0));
  d:=studio.studio_knowledge_embedding_device(p_token_hash,p_app,p_estio_authorized_by);
  IF d.id IS NULL OR d.report ? 'knowledgeBackgroundWait' OR EXISTS (
    SELECT FROM studio.studio_jobs WHERE device_id=d.id AND status='running' AND lease_expires_at>clock_timestamp()
      AND (kind<>'studio.diagnostic' OR payload ? 'provider')
  ) THEN RETURN NULL; END IF;
  PERFORM studio.studio_advance_knowledge_embeddings(d.location_id);
  RETURN studio.studio_claim_knowledge_embeddings(p_token_hash,p_app,p_estio_authorized_by);
END $$;

-- Pending background work keeps its queue status and attempts. Explain the chosen resource wait in Jobs.
DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_paste_job_wait(text,uuid)'::regprocedure);
  patched:=replace(def,$old$    WHEN r.local_only AND EXISTS$old$,
    $new$    WHEN EXISTS (
      SELECT FROM studio.studio_devices d
      WHERE (d.location_id,d.app)=(s.location_id,s.actor_app)
        AND (r.required_device_id IS NULL OR r.required_device_id=d.id)
        AND studio.studio_knowledge_device_may_run(d,s.actor_app,s.actor_clerk_user_id)
        AND (d.created_by=s.actor_clerk_user_id OR NOT r.local_only AND studio.studio_knowledge_paste_can_delegate(s.location_id,s.subject_id))
        AND studio.studio_paste_device_route(d,s.actor_clerk_user_id,r.local_only)#>>'{candidates,0,kind}' IS NOT NULL
        AND d.report->>'knowledgeBackgroundWait' IN ('memory_pressure','cpu_pressure','resource_check')) THEN 'resources'
    WHEN r.local_only AND EXISTS$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing paste waiting reason'; END IF;
  EXECUTE patched;
END $migration$;
