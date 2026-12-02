-- Whole conversations (Living Knowledge Base, lean sources).
-- Evidence is never cut by character count: the Mac sends complete exchanges, and one saved conversation (sized to the call budget by the Mac)
-- is planned as one extraction call. Only conversation sources get the larger limits; every other source keeps its existing bounds.

CREATE OR REPLACE FUNCTION studio.studio_knowledge_repository_device_command(
 p_token_hash text,p_app text,p_operation text,p_body jsonb,p_estio_authorized_by text DEFAULT NULL,p_observed jsonb DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d studio.studio_devices%rowtype; j studio.studio_jobs%rowtype; w studio.studio_knowledge_watches%rowtype;
BEGIN
 IF p_operation IN ('claim','extend','complete','fail') THEN
   SELECT * INTO d FROM studio.studio_devices WHERE token_hash=p_token_hash AND app=p_app AND revoked_at IS NULL;
   IF NOT FOUND OR (d.app='estio' AND p_estio_authorized_by IS DISTINCT FROM d.created_by) THEN
     RAISE EXCEPTION 'Device authentication failed' USING ERRCODE='42501';
   END IF;
   IF p_operation='claim' AND p_body->>'knowledgeRepositoryReady'='true' THEN
     IF coalesce(p_body->>'workerId','') !~ '^[A-Za-z0-9:._-]{1,100}$'
       OR (p_body->>'leaseSeconds')::integer NOT BETWEEN 10 AND 3600 THEN
       RAISE EXCEPTION 'Invalid lease' USING ERRCODE='22023';
     END IF;
     PERFORM studio.studio_lock_ai_manager(d.location_id,d.app,d.created_by);
     SELECT * INTO d FROM studio.studio_devices WHERE id=d.id AND revoked_at IS NULL FOR UPDATE;
     IF d.processing_enabled AND NOT d.paused AND d.report->>'knowledgeRepositoryVersion'='1'
       AND NOT EXISTS(SELECT 1 FROM studio.studio_jobs WHERE device_id=d.id AND status='running' AND lease_expires_at>clock_timestamp()) THEN
       SELECT x.* INTO j FROM studio.studio_jobs x JOIN studio.studio_knowledge_watches s
       ON s.location_id=x.location_id AND s.id::text=x.payload->>'watchId'
       WHERE x.location_id=d.location_id AND x.device_id=d.id AND x.created_by_clerk_user_id=d.created_by
         AND x.execution_target='device' AND x.kind='studio.knowledge_repository' AND x.status='queued'
         AND (s.source_type<>'agent_conversations' OR (x.payload->>'sourceType'='agent_conversations'
           AND d.report->>'knowledgeConversationsVersion'='1'
           AND (d.report->'knowledgeConversationCheckouts') ? (x.payload->>'repoPath')))
         AND (s.source_type<>'code_changes' OR (x.payload->>'sourceType'='code_changes'
           AND d.report->>'knowledgeCodeVersion'='1'
           AND (d.report->'knowledgeConversationCheckouts') ? (x.payload->>'repoPath')))
         AND x.run_after<=clock_timestamp() AND s.enabled AND s.target#>>'{_watch,token}'=x.payload->>'token'
         AND (s.target#>>'{_watch,leaseUntil}')::timestamptz>clock_timestamp()
       ORDER BY x.created_at LIMIT 1 FOR UPDATE OF x SKIP LOCKED;
       IF FOUND THEN
         UPDATE studio.studio_jobs SET status='running',attempts=attempts+1,lease_owner=p_body->>'workerId',lease_token=gen_random_uuid(),
           lease_expires_at=clock_timestamp()+make_interval(secs=>(p_body->>'leaseSeconds')::integer),updated_at=clock_timestamp()
         WHERE id=j.id RETURNING * INTO j;
         INSERT INTO studio.studio_job_events(job_id,location_id,attempt,event,worker_id) VALUES(j.id,j.location_id,j.attempts,'started',j.lease_owner);
         RETURN jsonb_build_array(to_jsonb(j));
       END IF;
     END IF;
   ELSIF p_operation<>'claim' THEN
     SELECT * INTO j FROM studio.studio_jobs WHERE id=(p_body->>'jobId')::uuid AND location_id=d.location_id
       AND device_id=d.id AND created_by_clerk_user_id=d.created_by AND execution_target='device'
       AND kind='studio.knowledge_repository';
     IF FOUND THEN
       w:=studio.studio_lock_knowledge_watch(j.location_id,(j.payload->>'watchId')::uuid,(j.payload->>'token')::uuid,NULL);
       SELECT * INTO d FROM studio.studio_devices WHERE id=d.id AND revoked_at IS NULL FOR SHARE;
       IF w.id IS NULL OR d.id IS NULL OR NOT d.processing_enabled OR d.paused THEN
         RETURN CASE WHEN p_operation='fail' THEN to_jsonb('lease_lost'::text) ELSE 'false'::jsonb END;
       END IF;
       IF p_operation='extend' THEN
         RETURN to_jsonb(studio.studio_extend_job_lease(j.id,p_body->>'workerId',(p_body->>'leaseToken')::uuid,(p_body->>'leaseSeconds')::integer));
       ELSIF p_operation='fail' THEN
         RETURN to_jsonb(studio.studio_fail_job(j.id,p_body->>'workerId',(p_body->>'leaseToken')::uuid,
           p_body#>>'{failure,code}',left(p_body#>>'{failure,message}',300),false,NULL));
       ELSIF w.source_type='code_changes' AND d.report->>'knowledgeCodeVersion'='1'
         AND (d.report->'knowledgeConversationCheckouts') ? (j.payload->>'repoPath')
         AND octet_length((p_body->'result')::text)<=115000
         AND p_body#>>'{result,codeChanges}'='true'
         AND p_body#>>'{result,ref}'=w.target->>'ref'
         AND p_body#>>'{result,commit}' ~ '^[a-f0-9]{40}([a-f0-9]{24})?$'
         AND jsonb_typeof(p_body#>'{result,features}')='array'
         AND jsonb_typeof(p_body#>'{result,removed}')='array'
         AND jsonb_typeof(p_body#>'{result,changes}')='array'
       THEN
         RETURN to_jsonb(studio.studio_complete_job(j.id,p_body->>'workerId',(p_body->>'leaseToken')::uuid,p_body->'result'));
       ELSIF (octet_length((p_body->'result')::text)<=30000
         AND w.source_type='repository_docs' AND jsonb_typeof(p_body#>'{result,repositoryFiles}')='array') OR
         -- Whole conversations: the Mac sends complete exchanges, so the result may carry several saved conversations.
         (octet_length((p_body->'result')::text)<=650000
           AND w.source_type='agent_conversations' AND d.report->>'knowledgeConversationsVersion'='1'
           AND (d.report->'knowledgeConversationCheckouts') ? (j.payload->>'repoPath')
           AND jsonb_typeof(p_body#>'{result,turns}')='array' AND jsonb_typeof(p_body#>'{result,positions}')='object'
           AND jsonb_array_length(p_body#>'{result,turns}')<=1000)
       THEN
         RETURN to_jsonb(studio.studio_complete_job(j.id,p_body->>'workerId',(p_body->>'leaseToken')::uuid,p_body->'result'));
       END IF;
       RAISE EXCEPTION 'Invalid repository result' USING ERRCODE='22023';
     END IF;
   END IF;
 END IF;
 RETURN studio.studio_source_details_device_command(p_token_hash,p_app,p_operation,p_body,p_estio_authorized_by,p_observed);
END $$;

CREATE OR REPLACE FUNCTION studio.studio_enqueue_knowledge_outline(p_location text,p_app text,p_actor text,p_command jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE prior studio.studio_knowledge_outlines%rowtype; evidence jsonb; unit jsonb; batch jsonb;
  v_request_id uuid:=(p_command->>'requestId')::uuid; outline_id uuid:=gen_random_uuid();
  v_source_id uuid:=(p_command->>'sourceId')::uuid; source_version bigint:=(p_command->>'expectedVersion')::bigint;
  input_mode text:=p_command->>'mode'; input_id text:=p_command->>'inputId'; provider text:=p_command->>'provider';
  plan jsonb:='[]'; batch_start integer:=0; batch_count integer:=0; batch_bytes integer:=0; unit_bytes integer;
  max_units integer:=48; max_bytes integer:=18000;
  route_request jsonb;
BEGIN
  PERFORM studio.studio_lock_location_member(p_location,p_app,p_actor);
  IF v_request_id IS NULL OR v_source_id IS NULL OR source_version IS NULL OR source_version<1
    OR provider IS NULL OR provider NOT IN ('subscription','openai','location_order')
    OR (provider='location_order' AND studio.studio_valid_text_route(p_command->'route') IS NOT TRUE)
    OR (provider='subscription' AND p_command->>'confirmSubscription' IS DISTINCT FROM 'true')
    OR (provider='openai' AND p_command->>'confirmPaid' IS DISTINCT FROM 'true') THEN
    RAISE EXCEPTION 'Authorize extraction funding explicitly' USING ERRCODE='22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('idea-review:'||p_location,0));
  route_request:=(p_command-'route')||jsonb_build_object('app',p_app,'actor',p_actor);
  SELECT * INTO prior FROM studio.studio_knowledge_outlines o WHERE o.location_id=p_location AND o.request_id=v_request_id;
  IF FOUND THEN
    IF prior.request IS DISTINCT FROM route_request THEN
      RAISE EXCEPTION 'Extraction request reused' USING ERRCODE='23505';
    END IF;
    RETURN jsonb_build_object('outlineId',prior.id);
  END IF;

  IF EXISTS(SELECT 1 FROM studio.studio_knowledge_outlines o JOIN studio.studio_idea_reviews r
     ON r.location_id=o.location_id AND r.workflow='knowledge_extract' AND r.snapshot->>'mode'='outline' AND r.snapshot->>'inputId'=o.id::text
    JOIN studio.studio_jobs j ON j.location_id=r.location_id AND j.id=r.job_id
    WHERE o.location_id=p_location AND o.source_id=v_source_id AND j.status IN ('queued','running')) THEN
    RAISE EXCEPTION 'This source already has an active knowledge extraction' USING ERRCODE='P2012';
  END IF;

  evidence:=studio.studio_outline_input(p_location,v_source_id,source_version,input_mode,input_id);
  -- A saved conversation is one call: its units carry a conversation id and the Mac already sized the record to the call budget.
  IF jsonb_typeof(evidence#>'{units,0}')='object' AND (evidence#>'{units,0}') ? 'conversationId' THEN
    max_units:=400; max_bytes:=300000;
  END IF;
  FOR unit IN SELECT value FROM jsonb_array_elements(evidence->'units') LOOP
    unit_bytes:=octet_length(unit::text)+4;
    IF batch_count=max_units OR batch_bytes+unit_bytes>max_bytes THEN
      plan:=plan||jsonb_build_array(jsonb_build_object('start',batch_start,'count',batch_count));
      batch_start:=batch_start+batch_count;
      batch_count:=0;
      batch_bytes:=0;
    END IF;
    batch_count:=batch_count+1;
    batch_bytes:=batch_bytes+unit_bytes;
  END LOOP;
  plan:=plan||jsonb_build_array(jsonb_build_object('start',batch_start,'count',batch_count));
  IF jsonb_array_length(plan)>48 THEN
    RAISE EXCEPTION 'Source exceeds the full extraction limit' USING ERRCODE='P2010';
  END IF;
  IF jsonb_array_length(plan)+(SELECT count(*) FROM studio.studio_idea_reviews r JOIN studio.studio_jobs j
      ON j.location_id=r.location_id AND j.id=r.job_id
      WHERE r.location_id=p_location AND r.workflow='knowledge_extract' AND r.snapshot->>'mode'='outline' AND j.status IN ('queued','running'))>72 THEN
    RAISE EXCEPTION 'Wait for existing extraction batches to finish' USING ERRCODE='P2012';
  END IF;
  INSERT INTO studio.studio_knowledge_outlines(location_id,id,request_id,actor_app,actor_id,source_id,source_version,source_snapshot,input_mode,input_id,fingerprint,request,plan)
    VALUES(p_location,outline_id,v_request_id,p_app,p_actor,v_source_id,source_version,evidence->'source',input_mode,input_id,evidence->>'fingerprint',route_request,plan);
  FOR batch IN SELECT value FROM jsonb_array_elements(plan) LOOP
    PERFORM studio.studio_enqueue_routed_text_run(p_location,p_app,p_actor,'knowledge_extract',
      jsonb_build_object('requestId',md5(outline_id::text||':'||(batch->>'start'))::uuid,'sourceId',v_source_id,
        'expectedVersion',source_version,'mode','outline','inputId',outline_id,'startUnit',batch->'start','unitCount',batch->'count',
        'focus','','provider',provider,'confirmSubscription',provider='subscription','confirmPaid',provider='openai') ||
       CASE WHEN provider='location_order' THEN jsonb_build_object('route',p_command->'route') ELSE '{}'::jsonb END);
  END LOOP;
  RETURN jsonb_build_object('outlineId',outline_id);
END;
$$;

CREATE OR REPLACE FUNCTION studio.studio_enqueue_knowledge_extraction(p_location_id text, p_actor_app text, p_clerk_user_id text, p_request_id uuid, p_source_id uuid, p_expected_version bigint, p_mode text, p_input_id text, p_start_unit integer, p_unit_count integer, p_focus text, p_confirm_paid boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare prior studio.studio_idea_reviews%rowtype; v_request jsonb; snapshot jsonb; run_id uuid:=gen_random_uuid(); j studio.studio_jobs%rowtype;
begin
 perform studio.studio_lock_location_member(p_location_id,p_actor_app,p_clerk_user_id);
 if p_request_id is null or p_confirm_paid is distinct from true then raise exception 'Explicit paid extraction authorization required' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended('idea-review:'||p_location_id::text,0));
 v_request := jsonb_build_object('sourceId',p_source_id,'version',p_expected_version,'mode',p_mode,'inputId',p_input_id,'startUnit',p_start_unit,'unitCount',p_unit_count,'focus',p_focus,'actor',p_clerk_user_id,'app',p_actor_app);
 select * into prior from studio.studio_idea_reviews where location_id=p_location_id and request_id=p_request_id;
 if found then
  if prior.workflow<>'knowledge_extract' or prior.request is distinct from v_request then raise exception 'Extraction request reused' using errcode='23505'; end if;
  return jsonb_build_object('reviewId',prior.id,'jobId',prior.job_id);
 end if;
 if p_mode='outline' then
  if not exists(select 1 from studio.studio_knowledge_outlines o where o.location_id=p_location_id and o.id=p_input_id::uuid
    and o.actor_app=p_actor_app and o.actor_id=p_clerk_user_id and (p_request_id=md5(o.id::text||':'||p_start_unit::text)::uuid
    or exists(select 1 from studio.studio_knowledge_outline_retries t where t.location_id=o.location_id and t.outline_id=o.id and t.batch_request_id=p_request_id and t.start_unit=p_start_unit))) then
   raise exception 'Invalid outline batch admission' using errcode='42501';
  end if;
 elsif (select count(*) from studio.studio_jobs active_job where active_job.location_id=p_location_id
   and active_job.kind in ('studio.idea_review','studio.script_brief','studio.knowledge_extract') and active_job.status in ('queued','running')
   and not exists(select 1 from studio.studio_idea_reviews b where b.location_id=active_job.location_id and b.job_id=active_job.id and b.snapshot->>'mode'='outline'))>=5 then
  raise exception 'Too many active text runs' using errcode='40001';
 end if;
 snapshot := studio.studio_build_knowledge_snapshot(p_location_id,p_source_id,p_expected_version,p_mode,p_input_id,p_start_unit,p_unit_count,p_focus);
 if octet_length(snapshot::text)>(case when snapshot->>'knowledgeConversationsVersion'='1' then 400000 else 24000 end) then raise exception 'Select fewer source units for this bounded extraction' using errcode='22023'; end if;
 j := studio.studio_enqueue_job(p_location_id,'studio.knowledge_extract',jsonb_build_object('reviewId',run_id),'text-run:'||p_request_id::text,p_clerk_user_id,5);
 insert into studio.studio_idea_reviews(id,location_id,request_id,created_by_clerk_user_id,actor_app,request,snapshot,job_id,workflow,prompt_version)
  values(run_id,p_location_id,p_request_id,p_clerk_user_id,p_actor_app,v_request,snapshot,j.id,'knowledge_extract','studio.knowledge-extract.v1');
 return jsonb_build_object('reviewId',run_id,'jobId',j.id);
end; $$;

-- The run table keeps the same bound for every other snapshot.
ALTER TABLE studio.studio_idea_reviews DROP CONSTRAINT studio_idea_reviews_snapshot_check,
  ADD CONSTRAINT studio_idea_reviews_snapshot_check CHECK (jsonb_typeof(snapshot)='object' AND octet_length(snapshot::text)
    <= (CASE WHEN snapshot->>'knowledgeConversationsVersion'='1' THEN 400000 ELSE 24000 END));

-- A device text run carries its snapshot in the job payload.
ALTER TABLE studio.studio_jobs DROP CONSTRAINT studio_jobs_payload_check,
  ADD CONSTRAINT studio_jobs_payload_check CHECK (jsonb_typeof(payload)='object' AND octet_length(payload::text)
    <= (CASE WHEN payload#>>'{snapshot,knowledgeConversationsVersion}'='1' THEN 450000 ELSE 65536 END));

-- The Mac's conversation result (whole exchanges) is stored until the server saves the evidence.
ALTER TABLE studio.studio_jobs DROP CONSTRAINT studio_jobs_result_check,
  ADD CONSTRAINT studio_jobs_result_check CHECK (result IS NULL OR (jsonb_typeof(result)='object' AND octet_length(result::text)
    <= (CASE WHEN jsonb_typeof(result->'turns')='array' AND jsonb_typeof(result->'positions')='object' THEN 650000 ELSE 65536 END)));
