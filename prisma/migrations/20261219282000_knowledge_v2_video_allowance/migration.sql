-- Legacy and unrenewed direct jobs share the import continuation. An explicit
-- grant adds a new continuation for exactly one binding, across both parts.
CREATE TABLE studio.studio_video_allowance_grants (
  location_id text NOT NULL,
  binding_id uuid NOT NULL REFERENCES studio.studio_knowledge_imports(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  generation bigint GENERATED ALWAYS AS IDENTITY,
  granted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  ms_cap integer NOT NULL CHECK (ms_cap BETWEEN 1 AND 28800000),
  token_cap integer NOT NULL CHECK (token_cap BETWEEN 1 AND 12000000),
  UNIQUE (location_id,request_id),
  PRIMARY KEY (location_id,binding_id,generation)
);
ALTER TABLE studio.studio_video_allowance_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON studio.studio_video_allowance_grants FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION studio.studio_video_allowance_key(i studio.studio_knowledge_imports) RETURNS text
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT 'import:'||i.record_id||coalesce((
    SELECT ':renewal:'||g.request_id FROM studio.studio_video_allowance_grants g
    WHERE (g.location_id,g.binding_id)=(i.location_id,i.id)
    ORDER BY g.generation DESC LIMIT 1
  ),'')
$$;

-- Resolve the stable binding from the immutable intake, including after a
-- pointer moves. Use the existing import lock to serialize all budget epochs.
CREATE FUNCTION studio.studio_video_job_budget_lock(j studio.studio_jobs) RETURNS text
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE binding studio.studio_knowledge_imports;
BEGIN
  IF j.kind<>'studio.knowledge_agent' OR NOT j.payload ? 'videoDestinationId' THEN RETURN NULL; END IF;
  SELECT v.* INTO binding FROM studio.studio_knowledge_agent_intakes i
  JOIN studio.studio_knowledge_imports v ON (v.location_id,v.record_id,v.id::text)=
    (i.location_id,i.source_id,i.source_item->>'videoDestinationId')
  WHERE (i.location_id,i.job_id)=(j.location_id,j.id) AND v.id::text=j.payload->>'videoDestinationId';
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-budget:'||j.location_id||':import:'||binding.record_id,0));
  RETURN studio.studio_video_allowance_key(binding);
END $$;

-- Use the same accounting as the lease meter. The read-only status needs no
-- settings row lock and treats outstanding reservations separately from spend.
CREATE FUNCTION studio.studio_video_allowance_balance(p_location text,p_key text)
RETURNS TABLE(ms_left integer,tokens_left integer,active boolean,ms_cap integer,token_cap integer)
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT greatest(0,least(28800000,s.knowledge_run_seconds*1000,min(u.run_ms_cap),g.ms_cap)
      -coalesce(sum(u.elapsed_ms),0))::integer,
    greatest(0,least(12000000,s.knowledge_run_tokens,min(u.run_token_cap),g.token_cap)
      -coalesce(sum(coalesce(u.failed_token_debit,u.input_tokens::bigint+u.output_tokens,u.token_allowance))
        FILTER (WHERE u.elapsed_ms IS NOT NULL),0))::integer,
    coalesce(bool_or(u.elapsed_ms IS NULL) FILTER (WHERE u.job_id IS NOT NULL),false),
    least(28800000,s.knowledge_run_seconds*1000),least(12000000,s.knowledge_run_tokens)
  FROM (SELECT p_location AS location_id) location
  LEFT JOIN studio.studio_location_ai_settings s USING (location_id)
  LEFT JOIN studio.studio_knowledge_run_usage u ON u.location_id=location.location_id AND u.continuation_key=p_key
  LEFT JOIN studio.studio_video_allowance_grants g ON g.location_id=location.location_id
    AND g.request_id::text=split_part(p_key,':',4)
  GROUP BY s.knowledge_run_seconds,s.knowledge_run_tokens,g.ms_cap,g.token_cap
$$;

CREATE FUNCTION studio.studio_video_allowance_status(i studio.studio_knowledge_imports,p_actor text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE b record; body studio.studio_jobs; slides studio.studio_jobs; r studio.studio_records;
  stopped uuid; key text; current_scope boolean; member studio.studio_location_members;
BEGIN
  IF NOT studio.studio_video_destination_current(i) THEN RETURN NULL; END IF;
  key:=studio.studio_video_allowance_key(i);
  SELECT * INTO b FROM studio.studio_video_allowance_balance(i.location_id,key);
  IF b.ms_left>0 AND b.tokens_left>0 THEN RETURN NULL; END IF;
  SELECT * INTO body FROM studio.studio_jobs WHERE (location_id,id)=(i.location_id,i.body_job_id);
  SELECT * INTO slides FROM studio.studio_jobs WHERE (location_id,id)=(i.location_id,i.slides_job_id);
  stopped:=CASE WHEN body.status IN ('queued','failed','dead') THEN body.id
                WHEN slides.status IN ('queued','failed','dead') THEN slides.id END;
  IF stopped IS NULL THEN RETURN NULL; END IF;
  current_scope:=i.actor=p_actor AND NOT b.active
    AND body.status IS DISTINCT FROM 'running' AND slides.status IS DISTINCT FROM 'running';
  IF current_scope THEN
    SELECT * INTO STRICT r FROM studio.studio_records WHERE (location_id,id)=(i.location_id,i.record_id);
    SELECT * INTO member FROM studio.studio_location_members
    WHERE (location_id,location_app,clerk_user_id)=(i.location_id,i.app,p_actor);
    SELECT NOT EXISTS (
      SELECT FROM studio.studio_jobs j WHERE j.location_id=i.location_id
        AND j.id IN (body.id,slides.id) AND j.status IN ('queued','failed','dead')
        AND (NOT studio.studio_knowledge_video_claim_current(j) OR NOT studio.studio_video_job_destination_allowed(j))
    ) AND EXISTS (
      SELECT FROM studio.studio_knowledge_agent_intakes a WHERE (a.location_id,a.job_id)=(i.location_id,stopped)
        AND a.source_outcome IS NULL AND (a.source_sections IS NULL
          OR a.source_section_cursor<jsonb_array_length(a.source_sections->'units'))
    ) INTO current_scope;
  END IF;
  RETURN jsonb_build_object('jobId',stopped,'maxTokens',b.token_cap,'maxMs',b.ms_cap,'version',
    CASE WHEN current_scope THEN encode(sha256(convert_to(jsonb_build_array(
      i.id,studio.studio_knowledge_agent_path(i.location_id,i.subject_id,i.destination_id),i.confirmed_mode,
      studio.studio_video_destination_mode(i.location_id,i.record_id,i.subject_id),
      member.id,member.role,r.version,key,body.id,body.updated_at,slides.id,slides.updated_at,to_jsonb(b))::text,'UTF8')),'hex') END);
END $$;

CREATE FUNCTION studio.studio_video_job_allowance_status(j studio.studio_jobs,p_app text,p_actor text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT studio.studio_video_allowance_status(i,p_actor)||
    jsonb_build_object('recordId',i.record_id,'bindingId',i.id,'path',coalesce(t.path,i.destination_label))
  FROM studio.studio_knowledge_imports i
  JOIN studio.studio_knowledge_destination_paths(j.location_id) t ON t.id=i.destination_id
  JOIN studio.studio_location_members m
    ON (m.location_id,m.location_app,m.clerk_user_id)=(i.location_id,p_app,p_actor)
  WHERE (i.location_id,i.id::text,i.app)=(j.location_id,j.payload->>'videoDestinationId',p_app)
    AND j.id IN (i.body_job_id,i.slides_job_id) AND j.status IN ('queued','failed','dead')
    AND (t.scope=0 OR m.role IN ('owner','admin'))
$$;

CREATE FUNCTION studio.studio_authorize_video_allowance(p_location text,p_app text,p_actor text,p_source uuid,
  p_binding uuid,p_version text,p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE i studio.studio_knowledge_imports; command jsonb; result jsonb; state jsonb; j studio.studio_jobs;
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_actor,false);
  PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0));
  PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-import:'||p_location||':'||p_source,0));
  SELECT * INTO i FROM studio.studio_knowledge_imports
    WHERE (location_id,app,actor,record_id,id)=(p_location,p_app,p_actor,p_source,p_binding) FOR UPDATE;
  IF NOT FOUND OR NOT studio.studio_video_destination_current(i) THEN
    RAISE EXCEPTION 'Only the current destination requester can renew this allowance' USING ERRCODE='42501';
  END IF;
  IF p_request IS NULL OR p_version IS NULL OR p_version !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'A current allowance version is required' USING ERRCODE='22023';
  END IF;
  command:=jsonb_build_object('action','authorize_video_allowance','actor',p_actor,'app',p_app,
    'recordId',p_source,'bindingId',p_binding,'version',p_version);
  result:=studio.studio_knowledge_request_replay(p_location,p_request,command);
  IF result IS NOT NULL THEN RETURN result; END IF;
  -- Claims own the job row before taking their source and budget locks.
  -- Fail fast if either pass or the source is changing.
  PERFORM FROM studio.studio_records WHERE (location_id,id)=(p_location,p_source) FOR SHARE NOWAIT;
  PERFORM FROM studio.studio_jobs WHERE location_id=p_location AND id IN (i.body_job_id,i.slides_job_id)
    ORDER BY id FOR UPDATE NOWAIT;
  IF NOT pg_try_advisory_xact_lock(hashtextextended('knowledge-budget:'||p_location||':import:'||p_source,0)) THEN
    RAISE EXCEPTION 'A Library comparison is settling. Check again.' USING ERRCODE='55P03';
  END IF;
  PERFORM FROM studio.studio_location_ai_settings WHERE location_id=p_location FOR SHARE NOWAIT;
  state:=studio.studio_video_allowance_status(i,p_actor);
  IF state->>'version' IS DISTINCT FROM p_version THEN
    RAISE EXCEPTION 'The Library allowance or its evidence changed' USING ERRCODE='KA012';
  END IF;
  IF EXISTS (
    SELECT FROM studio.studio_knowledge_run_usage u
    WHERE u.location_id=p_location AND u.continuation_key='import:'||p_source
      AND u.elapsed_ms IS NULL
  ) THEN RAISE EXCEPTION 'A Library lease is still open' USING ERRCODE='55P03'; END IF;
  -- Validate the same source, destination and subscription-intake authority as
  -- a device read under lock before making this grant available.
  FOR j IN SELECT * FROM studio.studio_jobs WHERE location_id=p_location
    AND id IN (i.body_job_id,i.slides_job_id) AND status IN ('queued','failed','dead')
  LOOP
    PERFORM studio.studio_lock_knowledge_source_intake(j,a)
      FROM studio.studio_knowledge_agent_intakes a WHERE (a.location_id,a.job_id)=(j.location_id,j.id);
  END LOOP;
  INSERT INTO studio.studio_video_allowance_grants(location_id,binding_id,request_id,ms_cap,token_cap)
  VALUES(p_location,p_binding,p_request,(state->>'maxMs')::integer,(state->>'maxTokens')::integer);
  FOR j IN UPDATE studio.studio_jobs SET status='queued',run_after=statement_timestamp(),updated_at=clock_timestamp(),
    knowledge_ms_left=NULL,knowledge_tokens_left=NULL,payload=payload-'runBudget',last_error_code=NULL,last_error_message=NULL,
    finished_at=NULL,lease_owner=NULL,lease_token=NULL,lease_expires_at=NULL
    WHERE location_id=p_location AND id IN (i.body_job_id,i.slides_job_id) AND status IN ('queued','failed','dead')
    RETURNING *
  LOOP
    INSERT INTO studio.studio_job_events(job_id,location_id,attempt,event,actor_clerk_user_id)
    VALUES(j.id,p_location,j.attempts,'requeued',p_actor);
  END LOOP;
  result:=jsonb_build_object('jobId',state->'jobId','bindingId',p_binding,'paidMicros',0);
  INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result)
  VALUES(p_location,p_request,command,result);
  RETURN result;
END $$;

REVOKE ALL ON FUNCTION studio.studio_video_allowance_key(studio.studio_knowledge_imports),
  studio.studio_video_job_budget_lock(studio.studio_jobs),studio.studio_video_allowance_balance(text,text),
  studio.studio_video_allowance_status(studio.studio_knowledge_imports,text),
  studio.studio_video_job_allowance_status(studio.studio_jobs,text,text),
  studio.studio_authorize_video_allowance(text,text,text,uuid,uuid,text,uuid)
FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_video_allowance_status(studio.studio_knowledge_imports,text),
  studio.studio_video_job_allowance_status(studio.studio_jobs,text,text),
  studio.studio_authorize_video_allowance(text,text,text,uuid,uuid,text,uuid) TO service_role;

CREATE FUNCTION studio.studio_video_allowance_admit(j studio.studio_jobs) RETURNS boolean
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE key text; settled record; available record;
BEGIN
  IF NOT j.payload ? 'videoDestinationId' THEN RETURN true; END IF;
  -- The claim already owns the job row. Use try-lock so a concurrent scope
  -- command can finish in tree-then-job order.
  IF NOT pg_try_advisory_xact_lock(hashtextextended('knowledge-tree:'||j.location_id,0))
    OR NOT studio.studio_video_job_destination_allowed(j) THEN RETURN false; END IF;
  key:=studio.studio_video_job_budget_lock(j);
  IF key IS NULL THEN RETURN false; END IF;
  SELECT * INTO settled FROM studio.studio_video_allowance_balance(j.location_id,key);
  IF settled.ms_left=0 OR settled.tokens_left=0 THEN
    UPDATE studio.studio_jobs SET status='failed',finished_at=clock_timestamp(),updated_at=clock_timestamp(),
      knowledge_ms_left=settled.ms_left,knowledge_tokens_left=settled.tokens_left,
      last_error_code='knowledge_budget_exhausted',
      last_error_message='The video comparison used its allowance. Saved sections are available.'
    WHERE (location_id,id)=(j.location_id,j.id) AND status='queued';
    RETURN false;
  END IF;
  SELECT * INTO available FROM studio.studio_knowledge_run_remaining(j,key,NULL);
  RETURN available.ms_left>0 AND available.tokens_left>0;
END $$;

CREATE FUNCTION studio.studio_video_allowance_can_split(j studio.studio_jobs,p_code text) RETURNS boolean
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE key text:=studio.studio_video_job_budget_lock(j); available record; lease studio.studio_knowledge_run_usage;
  debit bigint;
BEGIN
  IF key IS NULL THEN RETURN true; END IF;
  SELECT * INTO lease FROM studio.studio_knowledge_run_usage
  WHERE (location_id,job_id,lease_token)=(j.location_id,j.id,j.lease_token);
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO available FROM studio.studio_knowledge_run_remaining(j,lease.continuation_key,j.lease_token);
  -- An unmeasured token overage has no known upper bound. Other unmeasured
  -- failures debit the reservation. A measured overage debits observed usage.
  debit:=coalesce(lease.input_tokens::bigint+lease.output_tokens,
    CASE WHEN p_code='knowledge_token_limit' THEN j.knowledge_tokens_left ELSE lease.token_allowance END);
  RETURN available.tokens_left>debit AND available.ms_left>
    ceil(extract(epoch FROM (least(clock_timestamp(),lease.deadline)-lease.started_at))*1000);
END $$;

REVOKE ALL ON FUNCTION studio.studio_video_allowance_admit(studio.studio_jobs),
  studio.studio_video_allowance_can_split(studio.studio_jobs,text) FROM PUBLIC,anon,authenticated,service_role;

DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_knowledge_run_remaining(studio.studio_jobs,text,uuid)'::regprocedure);
  patched:=replace(def,$old$  ms_cap:=least(ms_cap,previous_ms);$old$,$new$
  IF p_continuation LIKE 'import:%:renewal:%' THEN
    SELECT least(studio_knowledge_run_remaining.ms_cap,g.ms_cap),
      least(studio_knowledge_run_remaining.token_cap,g.token_cap) INTO STRICT ms_cap,token_cap
    FROM studio.studio_video_allowance_grants g WHERE g.location_id=j.location_id
      AND g.request_id=split_part(p_continuation,':',4)::uuid;
  END IF;
  ms_cap:=least(ms_cap,previous_ms);$new$);
  -- Local job counters may have been cached against a different epoch when
  -- evidence moves the body or slides pointer. The direct video ledger owns
  -- the complete spend and cap for both parts.
  patched:=replace(patched,$old$  ms_left:=least(j.knowledge_ms_left,greatest(0,ms_cap-used_ms));
  tokens_left:=least(j.knowledge_tokens_left,greatest(0,token_cap-used_tokens));$old$,$new$
  IF j.payload ? 'videoDestinationId' AND p_continuation LIKE 'import:%' THEN
    ms_left:=greatest(0,ms_cap-used_ms);
    tokens_left:=greatest(0,token_cap-used_tokens);
  ELSE
    ms_left:=least(j.knowledge_ms_left,greatest(0,ms_cap-used_ms));
    tokens_left:=least(j.knowledge_tokens_left,greatest(0,token_cap-used_tokens));
  END IF;$new$);
  IF patched=def OR patched NOT LIKE '%AND p_continuation LIKE ''import:%''%' THEN
    RAISE EXCEPTION 'Missing renewal cap and balance'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_meter_knowledge_lease()'::regprocedure);
  patched:=replace(def,'continuation text; budget record;', 'continuation text; budget record; settled record; video_key text;');
  patched:=replace(patched,$old$  IF continuation IS NOT NULL THEN$old$,$new$
  video_key:=studio.studio_video_job_budget_lock(NEW);
  continuation:=coalesce(video_key,continuation);
  IF OLD.status='running' AND OLD.payload ? 'videoDestinationId' THEN
    SELECT u.continuation_key INTO continuation FROM studio.studio_knowledge_run_usage u
    WHERE (u.location_id,u.job_id,u.lease_token)=(OLD.location_id,OLD.id,OLD.lease_token);
    IF NOT FOUND THEN continuation:=video_key; END IF;
  END IF;
  IF continuation IS NOT NULL THEN$new$);
  patched:=replace(patched,$old$||':'||continuation,0)$old$,$new$||':'||split_part(continuation,':renewal:',1),0)$new$);
  patched:=replace(patched,$old$WHEN NEW.last_error_code='knowledge_token_limit' THEN$old$,$new$
        WHEN NEW.last_error_code='knowledge_token_limit' AND
          (video_key IS NULL OR input_tokens IS NULL OR output_tokens IS NULL) THEN$new$);
  patched:=replace(patched,$old$        receipt.input_tokens::bigint+receipt.output_tokens,receipt.token_allowance));$old$,$new$
        receipt.failed_token_debit,receipt.input_tokens::bigint+receipt.output_tokens,receipt.token_allowance));$new$);
  patched:=replace(patched,$old$      NEW.knowledge_tokens_left:=budget.tokens_left;
      UPDATE$old$,$new$      NEW.knowledge_tokens_left:=budget.tokens_left;
      IF video_key IS NOT NULL AND NEW.status IN ('queued','failed') THEN
        SELECT * INTO settled FROM studio.studio_video_allowance_balance(NEW.location_id,continuation);
        IF settled.tokens_left=0 OR settled.ms_left=0 THEN
          NEW.status:='failed';
          NEW.last_error_code:='knowledge_budget_exhausted';
          NEW.last_error_message:='The video comparison used its allowance. Saved sections are available.';
          NEW.finished_at:=clock_timestamp();
          NEW.lease_owner:=NULL;
          NEW.lease_token:=NULL;
          NEW.lease_expires_at:=NULL;
        END IF;
      END IF;
      UPDATE$new$);
  patched:=replace(patched,$old$  IF NEW.status='running' AND (OLD.status<>'running' OR OLD.lease_token IS DISTINCT FROM NEW.lease_token) THEN
    SELECT$old$,$new$  IF NEW.status='running' AND (OLD.status<>'running' OR OLD.lease_token IS DISTINCT FROM NEW.lease_token) THEN
    continuation:=coalesce(video_key,continuation);
    SELECT$new$);
  patched:=replace(patched,$old$    unit_tokens:=least(96000,budget.tokens_left);$old$,$new$    unit_tokens:=least(96000,budget.tokens_left);
    IF video_key IS NOT NULL AND (unit_tokens=0 OR unit_ms=0) THEN
      RAISE EXCEPTION 'No video comparison allowance is available' USING ERRCODE='KA012';
    END IF;$new$);
  IF patched=def OR patched NOT LIKE '%video_key:=studio.studio_video_job_budget_lock%' OR
    patched NOT LIKE '%video comparison used its allowance%' OR patched NOT LIKE '%receipt.failed_token_debit%' THEN
    RAISE EXCEPTION 'Missing video allowance meter'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_finish_knowledge_usage(studio.studio_jobs,jsonb)'::regprocedure);
  patched:=replace(def,$old$||':'||receipt.continuation_key,0)$old$,
    $new$||':'||split_part(receipt.continuation_key,':renewal:',1),0)$new$);
  patched:=replace(patched,$old$  IF p_result->>'checkpointOnly'='true' THEN$old$,$new$
  IF p_result->>'checkpointOnly'='true' AND j.payload ? 'videoDestinationId' THEN
    RAISE EXCEPTION 'Video replay does not settle through a model lease' USING ERRCODE='KA007';
  END IF;
  IF p_result->>'checkpointOnly'='true' THEN$new$);
  IF patched=def OR patched NOT LIKE '%Video replay does not settle%' THEN
    RAISE EXCEPTION 'Missing video completion budget fence'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_cancel_stale_video_intakes(text,uuid)'::regprocedure);
  patched:=replace(def,$old$||':'||u.continuation_key,0)$old$,
    $new$||':'||split_part(u.continuation_key,':renewal:',1),0)$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing stale video budget lock'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_record_failed_knowledge_usage(studio.studio_jobs,studio.studio_devices,jsonb,jsonb)'::regprocedure);
  patched:=replace(def,$old$p_outcome NOT IN ('"failed"','"retry_scheduled"')$old$,
    $new$p_outcome NOT IN ('"failed"','"retry_scheduled"','"video_pending"')$new$);
  patched:=replace(patched,$old$failed_token_debit=token_allowance,$old$,$new$
    failed_token_debit=CASE WHEN p_outcome='"video_pending"' THEN
      CASE WHEN counts[1]::bigint+counts[3]<=2147483647 THEN counts[1]+counts[3] END
      ELSE token_allowance END,$new$);
  patched:=replace(patched,$old$    AND elapsed_ms IS NOT NULL AND completion_hash IS NULL AND failed_token_debit IS NULL;$old$,$new$
    AND (p_outcome='"video_pending"' AND j.payload ? 'videoDestinationId' AND elapsed_ms IS NULL
      OR p_outcome<>'"video_pending"' AND elapsed_ms IS NOT NULL
        AND NOT (j.payload ? 'videoDestinationId' AND input_tokens IS NOT NULL AND output_tokens IS NOT NULL))
    AND completion_hash IS NULL AND failed_token_debit IS NULL;$new$);
  IF patched=def OR patched NOT LIKE '%counts[1]::bigint+counts[3]%' OR patched NOT LIKE '%elapsed_ms IS NULL%' THEN
    RAISE EXCEPTION 'Missing measured video failure debit'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_library_reduce(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text)'::regprocedure);
  patched:=replace(def,'IF start_index>=end_index THEN RETURN false; END IF;',
    'IF start_index>=end_index OR NOT studio.studio_video_allowance_can_split(j,p_code) THEN RETURN false; END IF;');
  IF patched=def THEN RAISE EXCEPTION 'Missing video split guard'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_agent_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
  patched:=replace(def,$old$             PERFORM studio.studio_lock_knowledge_source_intake(j,intake);$old$,$new$
             PERFORM studio.studio_lock_knowledge_source_intake(j,intake);
             IF NOT studio.studio_video_allowance_admit(j) THEN RETURN '[]'::jsonb; END IF;$new$);
  patched:=replace(patched,$old$       IF p_operation='fail' THEN
         IF studio.studio_knowledge_library_reduce$old$,$new$       IF p_operation='fail' THEN
         IF j.payload ? 'videoDestinationId' THEN
           PERFORM studio.studio_video_job_budget_lock(j);
           PERFORM studio.studio_record_failed_knowledge_usage(j,d,p_body->'failure','"video_pending"');
         END IF;
         IF studio.studio_knowledge_library_reduce$new$);
  IF patched=def OR patched NOT LIKE '%studio_video_allowance_admit(j)%' OR patched NOT LIKE '%"video_pending"%' THEN
    RAISE EXCEPTION 'Missing video device allowance checks'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_member_job_action(text,text,text,uuid,text)'::regprocedure);
  patched:=replace(def,'DECLARE j studio.studio_jobs;', 'DECLARE j studio.studio_jobs; video_key text; balance record;');
  patched:=replace(patched,$old$    IF j.kind IN ('studio.knowledge_agent','studio.knowledge_synthesize')$old$,$new$
    IF j.payload ? 'videoDestinationId' THEN
      video_key:=studio.studio_video_job_budget_lock(j);
      SELECT * INTO balance FROM studio.studio_video_allowance_balance(j.location_id,video_key);
      IF balance.ms_left=0 OR balance.tokens_left=0 THEN
        RAISE EXCEPTION 'This video comparison used its allowance' USING ERRCODE='KA012';
      END IF;
    END IF;
    IF NOT j.payload ? 'videoDestinationId' AND j.kind IN ('studio.knowledge_agent','studio.knowledge_synthesize')$new$);
  IF patched=def OR patched NOT LIKE '%studio_video_allowance_balance(j.location_id,video_key)%' THEN
    RAISE EXCEPTION 'Missing retry allowance fence'; END IF;
  EXECUTE patched;
END $migration$;
