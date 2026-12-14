ALTER TABLE studio.studio_location_ai_settings
  ADD COLUMN knowledge_run_tokens integer CHECK (knowledge_run_tokens BETWEEN 1 AND 12000000),
  ADD COLUMN knowledge_run_seconds integer CHECK (knowledge_run_seconds BETWEEN 1 AND 28800),
  ADD COLUMN knowledge_run_paid_micros integer CHECK (knowledge_run_paid_micros BETWEEN 0 AND 50000);

CREATE FUNCTION studio.studio_set_knowledge_ai_limits(
  p_location_id text,p_actor_app text,p_clerk_user_id text,p_monthly_budget_micros bigint,
  p_daily_budget_micros bigint,p_openai_monthly_budget_micros bigint,p_gemini_monthly_budget_micros bigint,
  p_paid_fallback_enabled boolean,p_knowledge_tokens integer,p_knowledge_seconds integer,p_knowledge_paid_micros integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location_id,p_actor_app,p_clerk_user_id,true);
  result:=studio.studio_set_ai_limits(p_location_id,p_actor_app,p_clerk_user_id,p_monthly_budget_micros,
    p_daily_budget_micros,p_openai_monthly_budget_micros,p_gemini_monthly_budget_micros,p_paid_fallback_enabled);
  UPDATE studio.studio_location_ai_settings SET knowledge_run_tokens=p_knowledge_tokens,
    knowledge_run_seconds=p_knowledge_seconds,knowledge_run_paid_micros=p_knowledge_paid_micros
  WHERE location_id=p_location_id;
  RETURN result;
END $$;

ALTER TABLE studio.studio_jobs ADD COLUMN knowledge_budget_since timestamptz NOT NULL DEFAULT '-infinity';
-- A paste may already have renewed its allowance before this migration.
UPDATE studio.studio_jobs j SET knowledge_budget_since=renewal.created_at
FROM (
  SELECT location_id,request->>'jobId' AS job_id,max(created_at) AS created_at
  FROM studio.studio_knowledge_commands WHERE request->>'action'='authorize_paste_budget'
  GROUP BY location_id,request->>'jobId'
) renewal
WHERE j.location_id=renewal.location_id AND j.id=renewal.job_id::uuid
  AND j.kind='studio.knowledge_agent' AND j.payload ? 'pasteSubmissionId';
ALTER TABLE studio.studio_knowledge_run_usage
  ALTER COLUMN device_id DROP NOT NULL,
  ADD COLUMN run_ms_cap integer,
  ADD COLUMN run_token_cap integer;

-- Read under the job/scope lock. A live lease uses its current settings and any
-- tighter cap already applied to that run. Other active units count in full.
CREATE FUNCTION studio.studio_knowledge_run_remaining(
  j studio.studio_jobs,p_continuation text,p_exclude uuid
) RETURNS TABLE(ms_left integer,tokens_left integer,ms_cap integer,token_cap integer,paid_cap integer)
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE settings studio.studio_location_ai_settings;
  hosted boolean:=j.kind='studio.knowledge_synthesize' AND j.execution_target='hosted';
  used_ms bigint; used_tokens bigint; previous_ms integer; previous_tokens integer;
BEGIN
  SELECT * INTO settings FROM studio.studio_location_ai_settings WHERE location_id=j.location_id FOR SHARE;
  ms_cap:=least(CASE WHEN hosted THEN 120000 ELSE 28800000 END,settings.knowledge_run_seconds*1000);
  token_cap:=least(CASE WHEN hosted THEN 96000 ELSE 12000000 END,settings.knowledge_run_tokens);
  paid_cap:=CASE WHEN hosted THEN least(50000,settings.knowledge_run_paid_micros) ELSE 0 END;
  SELECT coalesce(sum(coalesce(elapsed_ms,ceil(extract(epoch FROM (deadline-started_at))*1000)::integer)),0),
    coalesce(sum(coalesce(input_tokens::bigint+output_tokens,token_allowance)),0),
    min(run_ms_cap),min(run_token_cap)
  INTO used_ms,used_tokens,previous_ms,previous_tokens
  FROM studio.studio_knowledge_run_usage u
  WHERE u.location_id=j.location_id AND (CASE WHEN p_continuation IS NULL THEN
    u.job_id=j.id AND u.started_at>=j.knowledge_budget_since ELSE u.continuation_key=p_continuation END)
    AND u.lease_token IS DISTINCT FROM p_exclude;
  ms_cap:=least(ms_cap,previous_ms);
  token_cap:=least(token_cap,previous_tokens);
  ms_left:=least(j.knowledge_ms_left,greatest(0,ms_cap-used_ms));
  tokens_left:=least(j.knowledge_tokens_left,greatest(0,token_cap-used_tokens));
  RETURN NEXT;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_meter_knowledge_lease() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
DECLARE receipt studio.studio_knowledge_run_usage; stamp timestamptz; unit_ms integer; unit_tokens integer;
  continuation text; budget record;
BEGIN
  IF OLD.status=NEW.status AND OLD.lease_token IS NOT DISTINCT FROM NEW.lease_token THEN RETURN NEW; END IF;
  IF NEW.payload ? 'collectionId' THEN
    SELECT 'conversation:'||(c.payload->>'token') INTO continuation FROM studio.studio_jobs c
    WHERE c.location_id=NEW.location_id AND c.id=(NEW.payload->>'collectionId')::uuid
      AND c.kind='studio.knowledge_repository' AND c.payload->>'watchId'=NEW.payload->>'watchId';
  END IF;
  IF continuation IS NULL AND NEW.kind='studio.knowledge_agent' THEN
    SELECT 'import:'||i.record_id::text INTO continuation FROM studio.studio_knowledge_imports i
    WHERE i.location_id=NEW.location_id AND NEW.id IN (i.body_job_id,i.slides_job_id);
  END IF;
  IF continuation IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-budget:'||NEW.location_id||':'||continuation,0));
  END IF;
  stamp:=clock_timestamp();
  IF OLD.status='running' AND (NEW.status<>'running' OR OLD.lease_token IS DISTINCT FROM NEW.lease_token) THEN
    UPDATE studio.studio_knowledge_run_usage SET elapsed_ms=greatest(0,ceil(extract(epoch FROM
        (least(stamp,deadline)-started_at))*1000)::integer),
      token_allowance=CASE WHEN NEW.last_error_code='knowledge_token_limit' THEN
        greatest(token_allowance,OLD.knowledge_tokens_left) ELSE token_allowance END
    WHERE location_id=OLD.location_id AND job_id=OLD.id AND lease_token=OLD.lease_token
    RETURNING * INTO receipt;
    IF FOUND THEN
      NEW.knowledge_ms_left:=greatest(0,OLD.knowledge_ms_left-receipt.elapsed_ms);
      NEW.knowledge_tokens_left:=greatest(0,OLD.knowledge_tokens_left-coalesce(
        receipt.input_tokens::bigint+receipt.output_tokens,receipt.token_allowance));
      SELECT * INTO budget FROM studio.studio_knowledge_run_remaining(NEW,continuation,NULL);
      NEW.knowledge_ms_left:=budget.ms_left;
      NEW.knowledge_tokens_left:=budget.tokens_left;
      UPDATE studio.studio_knowledge_run_usage SET run_ms_cap=least(run_ms_cap,budget.ms_cap),
        run_token_cap=least(run_token_cap,budget.token_cap)
      WHERE (location_id,job_id,lease_token)=(receipt.location_id,receipt.job_id,receipt.lease_token);
    END IF;
  END IF;
  IF NEW.status='running' AND (OLD.status<>'running' OR OLD.lease_token IS DISTINCT FROM NEW.lease_token) THEN
    SELECT * INTO budget FROM studio.studio_knowledge_run_remaining(NEW,continuation,NULL);
    NEW.knowledge_ms_left:=budget.ms_left;
    NEW.knowledge_tokens_left:=budget.tokens_left;
    unit_ms:=least(300000,budget.ms_left);
    unit_tokens:=least(96000,budget.tokens_left);
    stamp:=clock_timestamp();
    INSERT INTO studio.studio_knowledge_run_usage(location_id,job_id,lease_token,device_id,continuation_key,
      started_at,deadline,token_allowance,run_ms_cap,run_token_cap)
    VALUES(NEW.location_id,NEW.id,NEW.lease_token,NEW.device_id,continuation,
      stamp,stamp+unit_ms*interval '1 millisecond',unit_tokens,budget.ms_cap,budget.token_cap);
    NEW.payload:=NEW.payload||jsonb_build_object('runBudget',jsonb_build_object(
      'deadline',stamp+unit_ms*interval '1 millisecond','unitMs',unit_ms,'remainingMs',budget.ms_left,
      'remainingTokens',budget.tokens_left,'unitTokens',unit_tokens,'paidMicros',budget.paid_cap));
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER studio_meter_hosted_knowledge_synthesis BEFORE UPDATE OF status,lease_token ON studio.studio_jobs
  FOR EACH ROW WHEN (OLD.kind='studio.knowledge_synthesize' AND NEW.kind='studio.knowledge_synthesize'
    AND (OLD.execution_target='hosted' OR NEW.execution_target='hosted'))
  EXECUTE FUNCTION studio.studio_meter_knowledge_lease();

-- Explicit renewal starts a new accounting epoch. Keep all prior receipts.
DO $migration$
DECLARE original text; patched text;
BEGIN
  original:=pg_get_functiondef('studio.studio_authorize_knowledge_paste_budget(text,text,text,uuid,uuid)'::regprocedure);
  patched:=replace(original,'knowledge_ms_left=NULL,knowledge_tokens_left=NULL',
    'knowledge_ms_left=NULL,knowledge_tokens_left=NULL,knowledge_budget_since=clock_timestamp()');
  IF patched=original THEN RAISE EXCEPTION 'Missing explicit Knowledge budget renewal'; END IF;
  EXECUTE patched;
END $migration$;

CREATE OR REPLACE FUNCTION studio.studio_finish_knowledge_usage(j studio.studio_jobs,p_result jsonb) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE receipt studio.studio_knowledge_run_usage; budget record; totals jsonb:=p_result->'usage';
  input_count integer; output_count integer; cached_count integer; available integer;
BEGIN
  SELECT * INTO receipt FROM studio.studio_knowledge_run_usage
  WHERE (location_id,job_id,lease_token)=(j.location_id,j.id,j.lease_token) FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF; -- lease issued before its metering migration
  IF receipt.continuation_key IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-budget:'||j.location_id||':'||receipt.continuation_key,0));
  END IF;
  SELECT * INTO budget FROM studio.studio_knowledge_run_remaining(j,receipt.continuation_key,j.lease_token);
  available:=least(receipt.token_allowance,budget.tokens_left);
  IF p_result->>'checkpointOnly'='true' THEN
    available:=0;
    receipt.token_allowance:=0;
  ELSIF clock_timestamp()>=least(receipt.deadline,receipt.started_at+budget.ms_left*interval '1 millisecond') THEN
    RAISE EXCEPTION 'Knowledge time limit reached before the unit was saved' USING ERRCODE='KA009';
  END IF;
  IF jsonb_typeof(totals)='object' THEN
    input_count:=(totals->>'input')::integer;
    output_count:=(totals->>'output')::integer;
    cached_count:=(totals->>'cached')::integer;
    IF input_count IS NULL OR output_count IS NULL OR cached_count IS NULL
      OR least(input_count,output_count,cached_count)<0 OR cached_count>input_count THEN
      RAISE EXCEPTION 'Invalid Knowledge usage report' USING ERRCODE='22023';
    END IF;
  END IF;
  IF coalesce(input_count::bigint+output_count,receipt.token_allowance)>available THEN
    RAISE EXCEPTION 'Knowledge token limit reached before the unit was saved' USING ERRCODE='KA010';
  END IF;
  UPDATE studio.studio_knowledge_run_usage SET
    provider=CASE WHEN device_id IS NOT NULL THEN p_result->>'provider' END,
    model=p_result->>'actualModel',input_tokens=input_count,cached_tokens=cached_count,output_tokens=output_count,
    token_allowance=receipt.token_allowance,completion_hash=sha256(convert_to(p_result::text,'UTF8')),
    run_ms_cap=least(run_ms_cap,budget.ms_cap),run_token_cap=least(run_token_cap,budget.token_cap)
  WHERE (location_id,job_id,lease_token)=(j.location_id,j.id,j.lease_token);
END $$;

-- The worker checks this directly before transport. Reservations also enforce
-- the live cost cap under the same row lock as the Location/provider caps.
CREATE FUNCTION studio.studio_hosted_knowledge_allowance(p_location text,p_job uuid,p_worker text,p_lease uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j studio.studio_jobs; u studio.studio_knowledge_run_usage; b record;
BEGIN
  SELECT * INTO j FROM studio.studio_jobs WHERE (location_id,id)=(p_location,p_job)
    AND kind='studio.knowledge_synthesize' AND execution_target='hosted' AND status='running'
    AND lease_owner=p_worker AND lease_token=p_lease AND lease_expires_at>clock_timestamp() FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO u FROM studio.studio_knowledge_run_usage WHERE (location_id,job_id,lease_token)=(p_location,p_job,p_lease);
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO b FROM studio.studio_knowledge_run_remaining(j,NULL,p_lease);
  RETURN jsonb_build_object('tokens',least(u.token_allowance,b.tokens_left),'paidMicros',least(
    b.paid_cap,(j.payload#>>'{runBudget,paidMicros}')::integer),
    'deadline',least(j.lease_expires_at,u.deadline,u.started_at+b.ms_left*interval '1 millisecond'),
    'chargedMicros',(SELECT coalesce(sum(coalesce(cost_micros,reserved_micros)),0) FROM studio.studio_ai_usage
      WHERE (location_id,dispatch_key)=(p_location,p_job) AND operation='crm.knowledge_synthesis'
        AND status IN ('reserved','settled')));
END $$;

REVOKE ALL ON FUNCTION studio.studio_knowledge_run_remaining(studio.studio_jobs,text,uuid),
  studio.studio_set_knowledge_ai_limits(text,text,text,bigint,bigint,bigint,bigint,boolean,integer,integer,integer),
  studio.studio_hosted_knowledge_allowance(text,uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION
  studio.studio_set_knowledge_ai_limits(text,text,text,bigint,bigint,bigint,bigint,boolean,integer,integer,integer),
  studio.studio_hosted_knowledge_allowance(text,uuid,text,uuid) TO service_role;

ALTER TABLE studio.studio_ai_usage
  ADD COLUMN synthesis_lease_token uuid,
  ADD COLUMN synthesis_review_version integer NOT NULL DEFAULT 1,
  ADD COLUMN synthesis_replacement_authorized boolean NOT NULL DEFAULT false;

-- The same job can never replay a paid dispatch. A different job for this
-- topic needs review when billing is unknown or no summary was published.
CREATE FUNCTION studio.studio_synthesis_needs_review(p_location text,p_topic text,p_job uuid DEFAULT NULL)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT EXISTS (
    SELECT FROM studio.studio_jobs j JOIN studio.studio_ai_usage u
      ON (u.location_id,u.dispatch_key)=(j.location_id,j.id)
    WHERE j.location_id=p_location AND j.kind='studio.knowledge_synthesize'
      AND (j.id=p_job OR p_topic IS NOT NULL AND j.payload->>'topicId'=p_topic)
      AND u.operation='crm.knowledge_synthesis' AND u.status IN ('reserved','settled')
      AND (j.id=p_job OR NOT u.synthesis_replacement_authorized AND
        (u.status='reserved' OR j.status<>'succeeded' OR j.result->>'staleAtCompletion'='true'))
  )
$$;

DO $migration$
DECLARE original text; patched text;
BEGIN
  original:=pg_get_functiondef('studio.studio_enqueue_knowledge_synthesis_job(text,uuid,text,text,jsonb,boolean)'::regprocedure);
  patched:=replace(original,'snap:=studio.studio_knowledge_synthesis_snapshot(p_location,p_topic);',
    $patch$IF studio.studio_synthesis_needs_review(p_location,p_topic::text) THEN
     RETURN jsonb_build_object('outcome','paid_outcome_review');
   END IF;
   snap:=studio.studio_knowledge_synthesis_snapshot(p_location,p_topic);$patch$);
  IF patched=original THEN RAISE EXCEPTION 'Missing synthesis refresh fence'; END IF;
  EXECUTE patched;

  original:=pg_get_functiondef('studio.studio_due_knowledge_synthesis(text)'::regprocedure);
  patched:=replace(original,'WHERE c.ready AND studio.studio_knowledge_synthesis_settled(p_location,c.topic_id)',
    $patch$WHERE c.ready AND studio.studio_knowledge_synthesis_settled(p_location,c.topic_id)
    AND NOT studio.studio_synthesis_needs_review(p_location,c.topic_id::text)$patch$);
  IF patched=original THEN RAISE EXCEPTION 'Missing adaptive synthesis review filter'; END IF;
  EXECUTE patched;

  original:=pg_get_functiondef('studio.studio_member_job_action(text,text,text,uuid,text)'::regprocedure);
  patched:=replace(original,$old$    SELECT * INTO j FROM studio.studio_jobs WHERE (location_id,id)=(p_location_id,p_job_id);$old$,
    $patch$    SELECT * INTO j FROM studio.studio_jobs WHERE (location_id,id)=(p_location_id,p_job_id) FOR UPDATE;$patch$);
  patched:=replace(patched,$old$    IF j.kind='studio.knowledge_agent' AND$old$,
    $patch$    IF j.kind='studio.knowledge_synthesize' AND studio.studio_synthesis_needs_review(j.location_id,NULL,j.id) THEN
      RAISE EXCEPTION 'Review this paid synthesis in Jobs before starting a replacement' USING ERRCODE='P2034';
    END IF;
    IF j.kind IN ('studio.knowledge_agent','studio.knowledge_synthesize') AND$patch$);
  IF patched=original THEN RAISE EXCEPTION 'Missing synthesis retry fence'; END IF;
  EXECUTE patched;

  original:=pg_get_functiondef('studio.studio_reserve_location_ai_spend(text,text,text,bigint,text,jsonb,uuid)'::regprocedure);
  patched:=replace(original,'reservation uuid;', 'reservation uuid; allowance jsonb;');
  patched:=replace(patched,'  admitted_at := clock_timestamp();',
    $patch$  IF p_operation='crm.knowledge_synthesis' THEN
    allowance:=studio.studio_hosted_knowledge_allowance(p_location,p_dispatch,
      p_route->>'workerId',(p_route->>'leaseToken')::uuid);
    IF allowance IS NULL OR (allowance->>'deadline')::timestamptz<=clock_timestamp()
      OR coalesce((p_route->>'budgetTokens')::integer,96000)>(allowance->>'tokens')::integer
      OR p_estimate>(allowance->>'paidMicros')::integer OR EXISTS (
        SELECT FROM studio.studio_jobs j WHERE (j.location_id,j.id)=(p_location,p_dispatch)
          AND studio.studio_synthesis_needs_review(p_location,j.payload->>'topicId')
      ) THEN RETURN NULL; END IF;
  END IF;
  admitted_at := clock_timestamp();$patch$);
  patched:=replace(patched,'admitted_at,p_route,p_dispatch)', $patch$admitted_at,
    CASE WHEN p_operation='crm.knowledge_synthesis' THEN p_route-ARRAY['dispatchKey','workerId','leaseToken','budgetTokens']
      ELSE p_route END,p_dispatch)$patch$);
  IF patched=original THEN RAISE EXCEPTION 'Missing atomic synthesis spending check'; END IF;
  EXECUTE patched;

  original:=pg_get_functiondef('studio.studio_reserve_crm_ai_spend(text,text,text,bigint,jsonb)'::regprocedure);
  patched:=replace(original,$old$DECLARE dispatch uuid := (p_route->>'dispatchKey')::uuid;$old$,
    $patch$DECLARE dispatch uuid := (p_route->>'dispatchKey')::uuid; usage_id uuid;$patch$);
  patched:=replace(patched,$old$  RETURN studio.studio_reserve_location_ai_spend(p_location_id,$old$,
    $patch$  usage_id:=studio.studio_reserve_location_ai_spend(p_location_id,$patch$);
  patched:=replace(patched,$old$p_route-ARRAY['dispatchKey','workerId','leaseToken']$old$,
    $patch$CASE WHEN p_operation='knowledge_synthesis' THEN p_route ELSE p_route-ARRAY['dispatchKey','workerId','leaseToken'] END$patch$);
  patched:=replace(patched,$old$dispatch);
END$old$,$patch$dispatch);
  IF p_operation='knowledge_synthesis' AND usage_id IS NOT NULL THEN
    UPDATE studio.studio_ai_usage SET synthesis_lease_token=(p_route->>'leaseToken')::uuid,
      model=left(p_route#>>'{actual,model}',100) WHERE id=usage_id;
  END IF;
  RETURN usage_id;
END$patch$);
  IF patched=original OR patched NOT LIKE '%RETURN usage_id;%' THEN RAISE EXCEPTION 'Missing synthesis dispatch lease'; END IF;
  EXECUTE patched;
END $migration$;

-- Worker writes and review take the same locks in order: job, budget, usage.
-- Review can still settle an older receipt with no dispatch lease stored.
CREATE FUNCTION studio.studio_lock_synthesis_charge(p_location text,p_usage uuid)
RETURNS studio.studio_jobs LANGUAGE plpgsql SET search_path='' AS $$
DECLARE j studio.studio_jobs;
BEGIN
  SELECT j0.* INTO j FROM studio.studio_ai_usage u JOIN studio.studio_jobs j0
    ON (j0.location_id,j0.id)=(u.location_id,u.dispatch_key)
  WHERE (u.location_id,u.id)=(p_location,p_usage) AND u.operation='crm.knowledge_synthesis'
    AND j0.kind='studio.knowledge_synthesize' FOR UPDATE OF j0;
  RETURN j;
END $$;

DO $migration$
DECLARE original text; patched text;
BEGIN
  original:=pg_get_functiondef('studio.studio_settle_crm_ai_spend(text,uuid,bigint,text,bigint,bigint,jsonb)'::regprocedure);
  patched:=replace(original,'DECLARE receipt studio.studio_ai_usage;',
    'DECLARE receipt studio.studio_ai_usage; j studio.studio_jobs;');
  patched:=replace(patched,$old$  PERFORM 1 FROM studio.studio_location_ai_settings$old$,
    $patch$  j:=studio.studio_lock_synthesis_charge(p_location_id,p_usage_id);
  PERFORM 1 FROM studio.studio_location_ai_settings$patch$);
  patched:=replace(patched,$old$  IF p_cost_micros IS NULL THEN$old$,
    $patch$  IF receipt.operation='crm.knowledge_synthesis' AND (
    j.id IS NULL OR j.status<>'running' OR j.lease_expires_at<=clock_timestamp()
      OR receipt.synthesis_lease_token IS DISTINCT FROM j.lease_token
  ) THEN RAISE EXCEPTION 'Synthesis lease no longer owns this charge' USING ERRCODE='40001'; END IF;
  IF p_cost_micros IS NULL THEN$patch$);
  IF patched=original OR patched NOT LIKE '%studio_lock_synthesis_charge%' THEN RAISE EXCEPTION 'Missing settlement fence'; END IF;
  EXECUTE patched;
END $migration$;

CREATE OR REPLACE FUNCTION studio.studio_release_crm_ai_spend(p_location_id text,p_usage_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j studio.studio_jobs; u studio.studio_ai_usage;
BEGIN
  j:=studio.studio_lock_synthesis_charge(p_location_id,p_usage_id);
  SELECT * INTO u FROM studio.studio_ai_usage WHERE (location_id,id)=(p_location_id,p_usage_id);
  IF NOT FOUND OR u.operation NOT LIKE 'crm.%' THEN RETURN false; END IF;
  IF u.operation='crm.knowledge_synthesis' AND (j.id IS NULL OR j.status<>'running'
    OR j.lease_expires_at<=clock_timestamp() OR u.synthesis_lease_token IS DISTINCT FROM j.lease_token) THEN
    RETURN false;
  END IF;
  RETURN studio.studio_release_ai_spend(p_location_id,p_usage_id);
END $$;

CREATE FUNCTION studio.studio_review_synthesis_charge(
  p_location_id text,p_actor_app text,p_clerk_user_id text,p_attempt_id uuid,p_request_id uuid,
  p_expected_version bigint,p_action text,p_evidence text,p_cost_micros bigint,p_confirm_paid boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j studio.studio_jobs; u studio.studio_ai_usage; evidence text:=btrim(p_evidence); command jsonb; result jsonb;
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location_id,p_actor_app,p_clerk_user_id,true);
  IF p_request_id IS NULL OR p_attempt_id IS NULL OR p_expected_version IS NULL OR p_expected_version<1
    OR coalesce(p_action,'') NOT IN ('no_charge','billed','authorize_replacement')
    OR evidence IS NULL OR char_length(evidence) NOT BETWEEN 20 AND 2000
    OR evidence ~ '[\x01-\x08\x0b\x0c\x0e-\x1f]' OR evidence ~ 'sk-[A-Za-z0-9_-]{16,}'
    OR (CASE WHEN p_action='authorize_replacement' THEN p_confirm_paid IS DISTINCT FROM true OR p_cost_micros IS NOT NULL
      ELSE p_confirm_paid IS DISTINCT FROM false OR p_cost_micros IS NULL OR p_cost_micros NOT BETWEEN 0 AND 100000000000
        OR (p_action='no_charge') IS DISTINCT FROM (p_cost_micros=0) END)
  THEN RAISE EXCEPTION 'Invalid reconciliation review' USING ERRCODE='22023'; END IF;

  command:=jsonb_build_object('action','reviewSynthesisCharge','attemptId',p_attempt_id,'actor',p_clerk_user_id,
    'app',p_actor_app,'outcome',p_action,'version',p_expected_version,'evidence',evidence,'costMicros',p_cost_micros);
  result:=studio.studio_knowledge_request_replay(p_location_id,p_request_id,command);
  IF result IS NOT NULL THEN RETURN result; END IF;

  j:=studio.studio_lock_synthesis_charge(p_location_id,p_attempt_id);
  IF j.id IS NULL THEN RAISE EXCEPTION 'Synthesis charge unavailable' USING ERRCODE='22023'; END IF;

  PERFORM FROM studio.studio_location_ai_settings WHERE location_id=p_location_id FOR UPDATE;
  SELECT * INTO STRICT u FROM studio.studio_ai_usage WHERE (location_id,id)=(p_location_id,p_attempt_id) FOR UPDATE;
  IF u.synthesis_review_version<>p_expected_version OR u.synthesis_replacement_authorized
    OR j.status='running' AND j.lease_expires_at>clock_timestamp() THEN
    RAISE EXCEPTION 'Attempt changed or still has an active lease' USING ERRCODE='40001';
  END IF;
  IF p_action='authorize_replacement' THEN
    IF u.status<>'settled' OR j.status='succeeded' AND j.result->>'staleAtCompletion' IS DISTINCT FROM 'true'
      OR j.payload->>'topicId' IS NULL THEN
      RAISE EXCEPTION 'A missing result and a known billing outcome are required' USING ERRCODE='40001';
    END IF;
    UPDATE studio.studio_ai_usage SET synthesis_replacement_authorized=true WHERE id=u.id;
  ELSE
    IF u.status<>'reserved' THEN RAISE EXCEPTION 'Billing already reconciled' USING ERRCODE='40001'; END IF;
    -- Record a confirmed zero as a settled receipt. Preserve the dispatch
    -- identity so that ordinary retry cannot recreate the paid attempt.
    PERFORM studio.studio_settle_ai_spend(p_location_id,u.id,p_cost_micros,u.model,u.input_tokens,u.output_tokens,NULL);
  END IF;
  IF j.status IN ('queued','running') THEN
    UPDATE studio.studio_jobs SET status='failed',lease_owner=NULL,lease_expires_at=NULL,
      last_error_code='ai_outcome_uncertain',last_error_message='See the paid outcome in Jobs.',
      finished_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=j.id;
    INSERT INTO studio.studio_job_events(job_id,location_id,attempt,event,actor_clerk_user_id,error_code)
      VALUES(j.id,p_location_id,j.attempts,'failed',p_clerk_user_id,'ai_outcome_uncertain');
  END IF;
  UPDATE studio.studio_ai_usage SET synthesis_review_version=synthesis_review_version+1 WHERE id=u.id;
  result:=jsonb_build_object('version',p_expected_version+1,'action',p_action,'jobId',j.id);
  INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result)
  VALUES(p_location_id,p_request_id,command,result);
  RETURN result;
END $$;

REVOKE ALL ON FUNCTION studio.studio_synthesis_needs_review(text,text,uuid),
  studio.studio_lock_synthesis_charge(text,uuid),
  studio.studio_review_synthesis_charge(text,text,text,uuid,uuid,bigint,text,text,bigint,boolean)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_synthesis_needs_review(text,text,uuid),
  studio.studio_review_synthesis_charge(text,text,text,uuid,uuid,bigint,text,text,bigint,boolean) TO service_role;

-- Check the reported total before the job and its summary commit together.
-- The paid amount is recorded first, even when it exceeds the allowance.
CREATE FUNCTION studio.studio_check_hosted_knowledge_completion() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
DECLARE paid bigint; cap integer; totals jsonb:=NEW.result->'budgetUsage';
BEGIN
  IF NOT EXISTS (SELECT FROM studio.studio_knowledge_run_usage
    WHERE (location_id,job_id,lease_token)=(OLD.location_id,OLD.id,OLD.lease_token)) THEN RETURN NEW; END IF;
  PERFORM studio.studio_finish_knowledge_usage(OLD,jsonb_build_object('usage',totals,'actualModel',NEW.result->>'model',
    'checkpointOnly',NEW.result->>'skippedStale'='true' OR NEW.result->>'model' IS NULL
      AND NOT studio.studio_knowledge_synthesis_has_evidence(OLD.payload->'snapshot')));
  SELECT least(50000,knowledge_run_paid_micros,(OLD.payload#>>'{runBudget,paidMicros}')::integer)
    INTO cap FROM studio.studio_location_ai_settings WHERE location_id=OLD.location_id;
  SELECT coalesce(sum(coalesce(cost_micros,reserved_micros)),0) INTO paid FROM studio.studio_ai_usage
    WHERE (location_id,dispatch_key)=(OLD.location_id,OLD.id) AND operation='crm.knowledge_synthesis'
      AND status IN ('reserved','settled');
  IF paid>coalesce(cap,50000) THEN
    RAISE EXCEPTION 'Synthesis paid cost exceeds the Knowledge limit' USING ERRCODE='KA013';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER studio_check_hosted_knowledge_completion BEFORE UPDATE OF status ON studio.studio_jobs
  FOR EACH ROW WHEN (OLD.kind='studio.knowledge_synthesize' AND OLD.execution_target='hosted'
    AND OLD.status='running' AND NEW.status='succeeded')
  EXECUTE FUNCTION studio.studio_check_hosted_knowledge_completion();
REVOKE ALL ON FUNCTION studio.studio_check_hosted_knowledge_completion() FROM PUBLIC,anon,authenticated,service_role;
