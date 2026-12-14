-- A logical job carries its remaining allowances across leases. Active time excludes queue waits.
-- This operation only admits subscriptions and has no separate API allowance.
ALTER TABLE studio.studio_jobs ADD COLUMN knowledge_ms_left integer CHECK (knowledge_ms_left>=0),
  ADD COLUMN knowledge_tokens_left integer CHECK (knowledge_tokens_left>=0);

CREATE TABLE studio.studio_knowledge_run_usage (
  location_id text NOT NULL,
  job_id uuid NOT NULL,
  lease_token uuid NOT NULL,
  device_id uuid NOT NULL,
  continuation_key text,
  started_at timestamptz NOT NULL,
  deadline timestamptz NOT NULL,
  token_allowance integer NOT NULL,
  elapsed_ms integer,
  provider text CHECK (provider IN ('codex','claude')),
  model text,
  input_tokens integer,
  cached_tokens integer,
  output_tokens integer,
  completion_hash bytea,
  PRIMARY KEY (location_id,job_id,lease_token),
  FOREIGN KEY (location_id,job_id) REFERENCES studio.studio_jobs(location_id,id) ON DELETE CASCADE
);
ALTER TABLE studio.studio_knowledge_run_usage ENABLE ROW LEVEL SECURITY;
CREATE INDEX studio_knowledge_run_usage_continuation
  ON studio.studio_knowledge_run_usage(location_id,continuation_key) WHERE continuation_key IS NOT NULL;

CREATE FUNCTION studio.studio_meter_knowledge_lease() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
DECLARE receipt studio.studio_knowledge_run_usage; stamp timestamptz:=clock_timestamp(); unit_ms integer; unit_tokens integer;
  continuation text; used_ms bigint; used_tokens bigint;
BEGIN
  IF OLD.status=NEW.status AND OLD.lease_token IS NOT DISTINCT FROM NEW.lease_token THEN RETURN NEW; END IF;
  IF NEW.payload ? 'collectionId' THEN
    SELECT 'conversation:'||(c.payload->>'token') INTO continuation FROM studio.studio_jobs c
    WHERE c.location_id=NEW.location_id AND c.id=(NEW.payload->>'collectionId')::uuid
      AND c.kind='studio.knowledge_repository' AND c.payload->>'watchId'=NEW.payload->>'watchId';
  END IF;
  IF continuation IS NULL THEN
    SELECT 'import:'||i.record_id::text INTO continuation FROM studio.studio_knowledge_imports i
    WHERE i.location_id=NEW.location_id AND NEW.id IN (i.body_job_id,i.slides_job_id);
  END IF;
  IF continuation IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-budget:'||NEW.location_id||':'||continuation,0));
    stamp := clock_timestamp();
  END IF;
  IF OLD.status='running' AND (NEW.status<>'running' OR OLD.lease_token IS DISTINCT FROM NEW.lease_token) THEN
    UPDATE studio.studio_knowledge_run_usage SET elapsed_ms=greatest(0,ceil(extract(epoch FROM
      (least(stamp,deadline)-started_at))*1000)::integer)
    WHERE location_id=OLD.location_id AND job_id=OLD.id AND lease_token=OLD.lease_token
    RETURNING * INTO receipt;
    IF FOUND THEN
      NEW.knowledge_ms_left := greatest(0,OLD.knowledge_ms_left-receipt.elapsed_ms);
      NEW.knowledge_tokens_left := greatest(0,OLD.knowledge_tokens_left-coalesce(
        receipt.input_tokens+receipt.output_tokens,receipt.token_allowance));
    END IF;
  END IF;
  IF NEW.status='running' AND (OLD.status<>'running' OR OLD.lease_token IS DISTINCT FROM NEW.lease_token) THEN
    NEW.knowledge_ms_left := coalesce(NEW.knowledge_ms_left,28800000);
    NEW.knowledge_tokens_left := coalesce(NEW.knowledge_tokens_left,12000000);
    IF continuation IS NOT NULL THEN
      SELECT coalesce(sum(coalesce(elapsed_ms,ceil(extract(epoch FROM (deadline-started_at))*1000)::integer)),0),
        coalesce(sum(coalesce(input_tokens+output_tokens,token_allowance)),0)
      INTO used_ms,used_tokens FROM studio.studio_knowledge_run_usage
      WHERE location_id=NEW.location_id AND continuation_key=continuation;
      NEW.knowledge_ms_left := least(NEW.knowledge_ms_left,greatest(0,28800000-used_ms));
      NEW.knowledge_tokens_left := least(NEW.knowledge_tokens_left,greatest(0,12000000-used_tokens));
    END IF;
    unit_ms := least(300000,NEW.knowledge_ms_left);
    unit_tokens := least(96000,NEW.knowledge_tokens_left);
    INSERT INTO studio.studio_knowledge_run_usage(location_id,job_id,lease_token,device_id,continuation_key,started_at,deadline,token_allowance)
      VALUES (NEW.location_id,NEW.id,NEW.lease_token,NEW.device_id,continuation,stamp,stamp+unit_ms*interval '1 millisecond',unit_tokens);
    NEW.payload := NEW.payload||jsonb_build_object('runBudget',jsonb_build_object(
      'deadline',stamp+unit_ms*interval '1 millisecond','unitMs',unit_ms,'remainingMs',NEW.knowledge_ms_left,
      'remainingTokens',NEW.knowledge_tokens_left,'unitTokens',unit_tokens,'paidMicros',0));
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER studio_meter_knowledge_lease BEFORE UPDATE OF status,lease_token ON studio.studio_jobs
  FOR EACH ROW WHEN (OLD.kind='studio.knowledge_agent' AND NEW.kind='studio.knowledge_agent'
    AND (OLD.execution_target='device' OR NEW.execution_target='device'))
  EXECUTE FUNCTION studio.studio_meter_knowledge_lease();

-- Refuse new dispatches on clients that cannot follow the claimed allowance.
ALTER FUNCTION studio.studio_knowledge_agent_route(studio.studio_devices) RENAME TO studio_knowledge_agent_route_before_limits;
CREATE FUNCTION studio.studio_knowledge_agent_route(d studio.studio_devices) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT studio.studio_knowledge_agent_route_before_limits(d) WHERE d.report->>'knowledgeAgentBudgetVersion'='1'
$$;

CREATE FUNCTION studio.studio_finish_knowledge_usage(j studio.studio_jobs, p_result jsonb) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE allowance studio.studio_knowledge_run_usage; totals jsonb:=p_result->'usage'; input_count integer; output_count integer; cached_count integer;
BEGIN
  SELECT * INTO allowance FROM studio.studio_knowledge_run_usage
  WHERE location_id=j.location_id AND job_id=j.id AND lease_token=j.lease_token FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF; -- lease issued before this migration
  IF p_result->>'checkpointOnly'='true' THEN
    -- Checkpoint-only completion proves that there was no new provider call.
    allowance.token_allowance := 0;
  ELSIF clock_timestamp()>=allowance.deadline THEN
    RAISE EXCEPTION 'Knowledge time limit reached before the unit was saved' USING ERRCODE='KA009';
  END IF;
  IF jsonb_typeof(totals)='object' THEN
    input_count := (totals->>'input')::integer;
    output_count := (totals->>'output')::integer;
    cached_count := (totals->>'cached')::integer;
    IF least(input_count,output_count,cached_count)<0 OR cached_count>input_count
      OR input_count::bigint+output_count>allowance.token_allowance THEN
      RAISE EXCEPTION 'Knowledge token limit reached before the unit was saved' USING ERRCODE='KA010';
    END IF;
  END IF;
  UPDATE studio.studio_knowledge_run_usage
  SET provider=p_result->>'provider',model=p_result->>'actualModel',
      input_tokens=input_count,cached_tokens=cached_count,output_tokens=output_count,
      token_allowance=allowance.token_allowance,completion_hash=sha256(convert_to(p_result::text,'UTF8'))
  WHERE location_id=j.location_id AND job_id=j.id AND lease_token=j.lease_token;
END $$;

DO $migration$
DECLARE current_def text; patched text;
BEGIN
  current_def:=pg_get_functiondef('studio.studio_knowledge_agent_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
  -- The existing Location, device and grant checks have already run.
  patched:=replace(current_def,$old$       IF j.status='succeeded'$old$,
    $new$       IF p_operation='complete' AND EXISTS (SELECT 1 FROM studio.studio_knowledge_run_usage u
         WHERE u.location_id=j.location_id AND u.job_id=j.id AND u.device_id=d.id AND u.lease_token=(p_body->>'leaseToken')::uuid
           AND u.elapsed_ms IS NOT NULL AND u.completion_hash IS NOT NULL) THEN
         RETURN to_jsonb(EXISTS (SELECT 1 FROM studio.studio_knowledge_run_usage u WHERE u.location_id=j.location_id
           AND u.job_id=j.id AND u.lease_token=(p_body->>'leaseToken')::uuid
           AND u.completion_hash=sha256(convert_to((p_body->'result')::text,'UTF8'))));
       END IF;
       IF j.status='succeeded'$new$);
  IF patched=current_def THEN RAISE EXCEPTION 'Missing completion replay fence'; END IF;
  current_def:=patched;
  patched:=replace(current_def,$old$         RETURN to_jsonb(studio.studio_complete_knowledge_paste(j,p_body->'result'));$old$,
    $new$         PERFORM studio.studio_finish_knowledge_usage(j,p_body->'result');
         IF (p_body->'result') ? 'pasteCheckpoint' THEN
           PERFORM studio.studio_knowledge_paste_tool(j,'complete_intake',p_body#>'{result,pasteCheckpoint}');
         END IF;
         RETURN to_jsonb(studio.studio_complete_knowledge_paste(j,p_body->'result'));$new$);
  IF patched=current_def THEN RAISE EXCEPTION 'Missing paste budget checkpoint'; END IF;
  current_def:=patched;
  patched:=replace(current_def,$old$         IF tool_mode THEN RETURN studio.studio_knowledge_paste_tool(j,p_body->>'tool',p_body->'input'); END IF;$old$,
    $new$         IF tool_mode THEN
           IF j.payload ? 'runBudget' AND p_body->>'tool'='complete_intake' THEN
             RAISE EXCEPTION 'Finish the native turn before committing this unit' USING ERRCODE='KA007';
           END IF;
           RETURN studio.studio_knowledge_paste_tool(j,p_body->>'tool',p_body->'input');
         END IF;$new$);
  IF patched=current_def THEN RAISE EXCEPTION 'Missing paste budget publication gate'; END IF;
  current_def:=patched;
  patched:=replace(current_def,$old$       RETURN to_jsonb(studio.studio_complete_knowledge_agent(j,intake,p_body->'result'));$old$,
    $new$       PERFORM studio.studio_finish_knowledge_usage(j,p_body->'result');
       RETURN to_jsonb(studio.studio_complete_knowledge_agent(j,intake,p_body->'result'));$new$);
  IF patched=current_def THEN RAISE EXCEPTION 'Missing Knowledge budget completion'; END IF;
  EXECUTE patched;
END $migration$;

REVOKE ALL ON FUNCTION studio.studio_meter_knowledge_lease(),
  studio.studio_knowledge_agent_route(studio.studio_devices), studio.studio_finish_knowledge_usage(studio.studio_jobs,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON studio.studio_knowledge_run_usage TO service_role;
