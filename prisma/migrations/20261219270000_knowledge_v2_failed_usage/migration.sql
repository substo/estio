-- Optional observed usage on a failed lease. Keep the original metering debit
-- even when the provider reported fewer or more tokens than that debit.
ALTER TABLE studio.studio_knowledge_run_usage
  ADD COLUMN failed_token_debit integer CHECK (failed_token_debit>=0);

CREATE FUNCTION studio.studio_record_failed_knowledge_usage(
  j studio.studio_jobs,d studio.studio_devices,p_failure jsonb,p_outcome jsonb
) RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE report jsonb:=p_failure->'knowledgeUsage'; totals jsonb:=report->'usage';
  provider_name text:=report->>'provider'; model_name text:=report->>'actualModel';
  counts integer[];
BEGIN
  IF p_outcome NOT IN ('"failed"','"retry_scheduled"') OR report IS NULL
    OR provider_name IS NULL OR provider_name NOT IN ('codex','claude','ollama')
    OR NOT EXISTS (
      SELECT FROM jsonb_array_elements(coalesce(j.route->'candidates','[]')) AS c
      WHERE c->>'kind'='device_'||provider_name AND coalesce(c->>'deviceId',d.id::text)=d.id::text
    )
    OR NOT EXISTS (SELECT FROM studio.studio_knowledge_agent_locations WHERE location_id=j.location_id)
    OR studio.studio_knowledge_erasure_fenced(j.location_id,'job',j.id::text)
  THEN RETURN; END IF;

  IF j.payload ? 'maintenanceVersion' AND NOT studio.studio_knowledge_maintenance_device(j,d)
    OR j.payload ?| ARRAY['learn','projectAccess'] AND NOT studio.studio_knowledge_project_current(j,d)
    OR j.payload ? 'watchId' AND NOT EXISTS (
      SELECT FROM studio.studio_knowledge_watches w
      WHERE w.location_id=j.location_id AND w.id::text=j.payload->>'watchId'
        AND w.subject_id::text=j.payload->>'subjectId' AND w.enabled AND NOT w.authorization_revoked
        AND w.target#>>'{_watch,app}'=d.app
        AND w.target#>>'{_watch,actor}' IS NOT DISTINCT FROM j.created_by_clerk_user_id
    )
  THEN RETURN; END IF;

  IF jsonb_typeof(report->'actualModel') IS DISTINCT FROM 'string'
    OR model_name !~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$' OR strpos(model_name,'://')>0
  THEN model_name:=NULL; END IF;

  -- Cast only bounded integer JSON numbers. Missing cached input is independent
  -- of reported input and output. Invalid input or output leaves totals unknown.
  SELECT array_agg(CASE WHEN jsonb_typeof(n)='number' AND n::text ~ '^[0-9]{1,10}$'
    THEN CASE WHEN n::numeric<=2147483647 THEN n::integer END END ORDER BY ordinal)
  INTO counts
  FROM unnest(ARRAY[totals->'input',totals->'cached',totals->'output']) WITH ORDINALITY AS value(n,ordinal);

  UPDATE studio.studio_knowledge_run_usage
  SET provider=provider_name,model=model_name,failed_token_debit=token_allowance,
    input_tokens=CASE WHEN counts[3] IS NOT NULL THEN counts[1] END,
    cached_tokens=CASE WHEN counts[3] IS NOT NULL AND counts[2]<=counts[1] THEN counts[2] END,
    output_tokens=CASE WHEN counts[1] IS NOT NULL THEN counts[3] END
  WHERE (location_id,job_id,lease_token,device_id)=(j.location_id,j.id,j.lease_token,d.id)
    AND elapsed_ms IS NOT NULL AND completion_hash IS NULL AND failed_token_debit IS NULL;
END $$;

REVOKE ALL ON FUNCTION studio.studio_record_failed_knowledge_usage(studio.studio_jobs,studio.studio_devices,jsonb,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;

DO $migration$
DECLARE def text; patched text;
BEGIN
  -- These three branches already hold the authenticated job and device locks.
  -- Save the report after fail_job settles the lease and computes its debit.
  def:=pg_get_functiondef('studio.studio_knowledge_agent_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
  patched:=replace(def,$old$RETURN to_jsonb(studio.studio_fail_job(j.id,j.lease_owner,j.lease_token,p_body#>>'{failure,code}',
             'The Mac stopped before completing the outline comparison.',false,NULL));$old$,
    $new$result:=to_jsonb(studio.studio_fail_job(j.id,j.lease_owner,j.lease_token,p_body#>>'{failure,code}',
             'The Mac stopped before completing the outline comparison.',false,NULL));
           PERFORM studio.studio_record_failed_knowledge_usage(j,d,p_body->'failure',result);
           RETURN result;$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing maintenance failure path'; END IF;
  def:=patched;
  patched:=replace(def,$old$IF result='"retry_scheduled"'::jsonb AND EXISTS ($old$,
    $new$PERFORM studio.studio_record_failed_knowledge_usage(j,d,p_body->'failure',result);
           IF result='"retry_scheduled"'::jsonb AND EXISTS ($new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing paste failure path'; END IF;
  def:=patched;
  patched:=replace(def,$old$RETURN to_jsonb(studio.studio_fail_job(j.id,j.lease_owner,j.lease_token,p_body#>>'{failure,code}',
           left(p_body#>>'{failure,message}',300),false,NULL));$old$,
    $new$result:=to_jsonb(studio.studio_fail_job(j.id,j.lease_owner,j.lease_token,p_body#>>'{failure,code}',
           left(p_body#>>'{failure,message}',300),false,NULL));
         PERFORM studio.studio_record_failed_knowledge_usage(j,d,p_body->'failure',result);
         RETURN result;$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing agent failure path'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_run_remaining(studio.studio_jobs,text,uuid)'::regprocedure);
  patched:=replace(def,'coalesce(input_tokens::bigint+output_tokens,token_allowance)',
    'coalesce(failed_token_debit,input_tokens::bigint+output_tokens,token_allowance)');
  IF patched=def THEN RAISE EXCEPTION 'Missing continuation debit'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_finish_knowledge_usage(studio.studio_jobs,jsonb)'::regprocedure);
  patched:=replace(def,' OR cached_count IS NULL','');
  IF patched=def THEN RAISE EXCEPTION 'Missing cached token validation'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_subject_quality(text,text,text,uuid)'::regprocedure);
  patched:=replace(def,'SELECT u.job_id,count(*) AS leases,',
    'SELECT u.job_id,count(*) AS leases,
        sum(coalesce(u.failed_token_debit,u.input_tokens::bigint+u.output_tokens,u.token_allowance))
          FILTER (WHERE u.elapsed_ms IS NOT NULL) AS debited,');
  IF patched=def THEN RAISE EXCEPTION 'Missing Quality usage aggregate'; END IF;
  def:=patched;
  patched:=replace(def,'''output'',sum(output),''tokens'',sum(tokens)',
    '''output'',sum(output),''tokens'',sum(tokens),''debitedTokens'',sum(debited)');
  IF patched=def THEN RAISE EXCEPTION 'Missing Quality usage result'; END IF;
  EXECUTE patched;
END $migration$;
