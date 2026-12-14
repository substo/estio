-- Ollama is an additional adapter for stored-paste leases. Other Knowledge operations keep their existing admission.
ALTER TABLE studio.studio_knowledge_paste_runs ADD COLUMN local_only boolean NOT NULL DEFAULT false,
  ADD COLUMN required_device_id uuid,
  ADD CHECK (local_only OR required_device_id IS NULL);
ALTER TABLE studio.studio_knowledge_run_usage DROP CONSTRAINT studio_knowledge_run_usage_provider_check,
  ADD CHECK (provider IN ('codex','claude','ollama'));

CREATE FUNCTION studio.studio_queue_knowledge_intake(
  p_location text,p_app text,p_actor text,p_subject uuid,p_topic uuid,p_submission uuid,p_content bytea,p_display text,p_local_only boolean
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r studio.studio_knowledge_paste_runs; existing boolean;
BEGIN
  IF p_local_only IS NULL THEN RAISE EXCEPTION 'Choose a paste processing mode' USING ERRCODE='22023'; END IF;
  -- Serialize privacy choices with existing content and identity checks. An idempotent retry cannot change the mode.
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_actor,false);
  PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-paste:'||p_location||':'||p_submission,0));
  SELECT local_only INTO existing FROM studio.studio_knowledge_paste_runs WHERE (location_id,submission_id)=(p_location,p_submission);
  PERFORM studio.studio_queue_knowledge_intake(p_location,p_app,p_actor,p_subject,p_topic,p_submission,p_content,p_display);
  IF existing IS NOT NULL AND existing IS DISTINCT FROM p_local_only THEN
    RAISE EXCEPTION 'The saved paste has a different processing mode' USING ERRCODE='22023';
  END IF;
  IF existing IS NULL AND p_local_only THEN
    UPDATE studio.studio_knowledge_paste_runs SET local_only=true
    WHERE (location_id,submission_id)=(p_location,p_submission) RETURNING * INTO r;
    UPDATE studio.studio_jobs SET payload=payload||'{"localOnly":true}' WHERE (location_id,id)=(p_location,r.job_id);
  END IF;
  RETURN p_submission;
END $$;
REVOKE ALL ON FUNCTION studio.studio_queue_knowledge_intake(text,text,text,uuid,uuid,uuid,bytea,text,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_queue_knowledge_intake(text,text,text,uuid,uuid,uuid,bytea,text,boolean) TO service_role;

CREATE FUNCTION studio.studio_paste_device_route(d studio.studio_devices,p_actor text,p_local_only boolean)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
  WITH subscription AS (SELECT studio.studio_knowledge_agent_route(d) plan),
  ollama AS (
    SELECT jsonb_build_object('kind','device_ollama','model',m->>'name','deviceId',d.id,
      'digest',m->>'digest','context',m->'context') step
    FROM public.settings_documents settings
    CROSS JOIN LATERAL jsonb_array_elements(settings.payload#>'{aiRouting,chain}') s
    CROSS JOIN LATERAL jsonb_array_elements(coalesce(d.report->'knowledgeOllamaModels','[]')) m
    WHERE settings.scope_type::text='LOCATION' AND settings.scope_id=d.location_id AND settings.domain='location.ai'
      AND s->>'kind'='device_ollama'
      AND m->>'name'=coalesce(settings.payload#>>'{aiRouting,taskDefaults,research,device_ollama}',s->>'model')
      AND m->>'digest' ~ '^[a-f0-9]{64}$' AND jsonb_typeof(m->'context')='number'
      AND d.created_by=p_actor AND d.revoked_at IS NULL AND NOT d.paused AND d.processing_enabled
      AND d.config_status='applied' AND d.config_version=d.applied_config_version AND d.desired_config#>>'{features,text}'='true'
      AND 'studio.text_run'=ANY(d.allowed_kinds)
      AND d.seen_at BETWEEN statement_timestamp()-interval '90 seconds' AND statement_timestamp()
      AND coalesce(d.report->>'draining','false')='false' AND coalesce(d.report->'processingBlocked','[]')='[]'
      AND d.report->>'knowledgeAgentVersion'='1' AND d.report->>'knowledgeAgentBudgetVersion'='1'
      AND d.report->>'knowledgeAgentPasteVersion'='2' AND d.report->'handlers' ? 'studio.knowledge_agent'
    LIMIT 1
  ),
  candidates AS (
    SELECT step FROM ollama UNION ALL
    SELECT step FROM subscription,jsonb_array_elements(plan->'candidates') step WHERE NOT p_local_only
  )
  SELECT jsonb_build_object('requested',(SELECT plan->'requested' FROM subscription),
    'candidates',studio.studio_preference_candidates(d.location_id,coalesce(jsonb_agg(step),'[]'),false))
  FROM candidates
$$;

CREATE FUNCTION studio.studio_pick_paste_job_device(p_location text,p_app text,p_actor text,p_subject uuid,
  p_local_only boolean,p_device uuid) RETURNS uuid LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT d.id FROM studio.studio_devices d
  CROSS JOIN LATERAL (SELECT studio.studio_paste_device_route(d,p_actor,p_local_only) AS plan) r
  WHERE (d.location_id,d.app)=(p_location,p_app)
    AND (p_device IS NULL OR d.id=p_device)
    AND d.report->>'knowledgeAgentPasteVersion'='2'
    AND studio.studio_knowledge_device_may_run(d,p_app,p_actor)
    AND (d.created_by=p_actor OR NOT p_local_only AND studio.studio_knowledge_paste_can_delegate(p_location,p_subject))
    AND r.plan#>>'{candidates,0,kind}' IS NOT NULL
    AND NOT EXISTS (SELECT FROM studio.studio_jobs j WHERE j.device_id=d.id
      AND j.status='running' AND j.lease_expires_at>statement_timestamp())
  ORDER BY array_position(studio.studio_location_ai_chain(p_location),r.plan#>>'{candidates,0,kind}'),
    (d.created_by=p_actor) DESC,d.seen_at DESC,d.id
  LIMIT 1
$$;
REVOKE ALL ON FUNCTION studio.studio_paste_device_route(studio.studio_devices,text,boolean),
  studio.studio_pick_paste_job_device(text,text,text,uuid,boolean,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION studio.studio_prepare_knowledge_paste_claim(d studio.studio_devices)
RETURNS uuid LANGUAGE plpgsql SET search_path='' AS $$
DECLARE j studio.studio_jobs; plan jsonb;
BEGIN
  IF d.report->>'knowledgeAgentPasteVersion' IS DISTINCT FROM '2'
    OR NOT EXISTS (SELECT FROM studio.studio_knowledge_agent_locations WHERE location_id=d.location_id) THEN RETURN NULL; END IF;

  PERFORM studio.studio_lock_knowledge_actor(d.location_id,d.app,d.created_by,false);
  SELECT * INTO d FROM studio.studio_devices dev WHERE dev.id=d.id AND dev.revoked_at IS NULL FOR UPDATE;
  IF NOT FOUND OR EXISTS (SELECT FROM studio.studio_jobs WHERE device_id=d.id
    AND status='running' AND lease_expires_at>clock_timestamp()) THEN RETURN NULL; END IF;
  SELECT jobs.* INTO j
  FROM studio.studio_jobs jobs
  JOIN studio.studio_knowledge_paste_runs r ON (r.location_id,r.job_id)=(jobs.location_id,jobs.id)
  JOIN studio.studio_knowledge_paste_submissions s ON (s.location_id,s.id)=(r.location_id,r.submission_id)
  WHERE (s.location_id,s.actor_app)=(d.location_id,d.app) AND jobs.created_by_clerk_user_id=s.actor_clerk_user_id
    AND studio.studio_knowledge_paste_version_active(r.location_id,r.version_id)
    AND d.id=studio.studio_pick_paste_job_device(s.location_id,s.actor_app,s.actor_clerk_user_id,s.subject_id,r.local_only,r.required_device_id)
    AND (jobs.status='queued' AND (jobs.run_after<=clock_timestamp() OR jobs.run_after='infinity')
      OR jobs.status='running' AND jobs.lease_expires_at<=clock_timestamp())
  ORDER BY jobs.created_at,jobs.id LIMIT 1 FOR UPDATE OF jobs SKIP LOCKED;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF j.status='running' THEN
    INSERT INTO studio.studio_job_events(job_id,location_id,attempt,event,worker_id,error_code)
    VALUES(j.id,j.location_id,j.attempts,'lease_expired',j.lease_owner,'worker_lease_expired');
    IF j.attempts>=j.max_attempts THEN
      UPDATE studio.studio_jobs SET status='failed',lease_owner=NULL,lease_token=NULL,lease_expires_at=NULL,
        last_error_code='worker_lease_expired',last_error_message='The Mac stopped before finishing this section.',
        finished_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=j.id;
      RETURN NULL;
    END IF;
  END IF;
  SELECT studio.studio_paste_device_route(d,j.created_by_clerk_user_id,r.local_only) INTO STRICT plan
  FROM studio.studio_knowledge_paste_runs r WHERE (r.location_id,r.job_id)=(j.location_id,j.id);
  IF plan#>>'{candidates,0,kind}' IS NULL THEN RETURN NULL; END IF;
  UPDATE studio.studio_jobs SET status='queued',execution_target='device',device_id=d.id,route=plan,
    payload=payload||'{"pasteProposalVersion":1}'||CASE WHEN payload->>'localOnly'='true'
      THEN jsonb_build_object('requiredDeviceId',d.id) ELSE '{}'::jsonb END,
    run_after=statement_timestamp(),lease_owner=NULL,lease_token=NULL,lease_expires_at=NULL,
    updated_at=clock_timestamp() WHERE id=j.id;
  UPDATE studio.studio_knowledge_paste_runs SET required_device_id=d.id
  WHERE (location_id,job_id)=(j.location_id,j.id) AND local_only AND required_device_id IS NULL;
  RETURN j.id;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_lock_paste_subscription(d studio.studio_devices,j studio.studio_jobs)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE s studio.studio_knowledge_paste_submissions; actor_member text; actor_role text; owner_member text;
  granted_at timestamptz; authority jsonb;
BEGIN
  SELECT sub.* INTO s FROM studio.studio_knowledge_paste_runs r
  JOIN studio.studio_knowledge_paste_submissions sub ON (sub.location_id,sub.id)=(r.location_id,r.submission_id)
  WHERE (r.location_id,r.job_id,r.version_id)=(j.location_id,j.id,(j.payload->>'sourceRevisionId')::uuid)
    AND (sub.id,sub.subject_id,sub.topic_id)=((j.payload->>'pasteSubmissionId')::uuid,
      (j.payload->>'subjectId')::uuid,(j.payload->>'topicId')::uuid);
  IF NOT FOUND OR EXISTS (
    SELECT FROM studio.studio_knowledge_paste_runs r WHERE (r.location_id,r.job_id)=(j.location_id,j.id)
      AND r.local_only AND (r.required_device_id IS DISTINCT FROM d.id OR s.actor_clerk_user_id<>d.created_by)
  ) OR j.location_id<>d.location_id OR j.device_id IS DISTINCT FROM d.id
    OR s.actor_clerk_user_id IS DISTINCT FROM j.created_by_clerk_user_id OR s.actor_app IS DISTINCT FROM d.app THEN RETURN NULL; END IF;
  BEGIN
    PERFORM studio.studio_lock_knowledge_actor(j.location_id,s.actor_app,s.actor_clerk_user_id,false);
  EXCEPTION WHEN insufficient_privilege THEN RETURN NULL;
  END;
  SELECT id,role INTO STRICT actor_member,actor_role FROM studio.studio_location_members
  WHERE (location_id,location_app,clerk_user_id)=(j.location_id,s.actor_app,s.actor_clerk_user_id);
  authority:=jsonb_build_object('requesterMembershipId',actor_member,'requesterRole',actor_role);
  IF s.actor_clerk_user_id<>d.created_by THEN
    IF NOT studio.studio_knowledge_paste_can_delegate(j.location_id,s.subject_id) THEN RETURN NULL; END IF;
    SELECT id INTO owner_member FROM studio.studio_location_members
    WHERE (location_id,location_app,clerk_user_id)=(d.location_id,d.app,d.created_by) FOR SHARE;
    SELECT opted_in_at INTO granted_at FROM studio.studio_knowledge_subscription_optins
    WHERE (location_id,app,clerk_user_id,membership_id)=(d.location_id,d.app,d.created_by,owner_member)
      AND revoked_at IS NULL FOR SHARE;
    IF NOT FOUND THEN RETURN NULL; END IF;
    authority:=authority||jsonb_build_object('subscriptionGrantAt',extract(epoch FROM granted_at),
      'subscriptionMembershipId',owner_member);
  END IF;
  -- Preparation replaces the route without an authority stamp. All issued leases must match it.
  IF (j.status<>'queued' OR j.route ? 'requesterMembershipId') AND NOT coalesce(j.route @> authority,false) THEN RETURN NULL; END IF;
  RETURN authority;
END $$;

-- Local processing does not publish private output into approved Knowledge automatically.
CREATE OR REPLACE FUNCTION studio.studio_knowledge_admit_proposal(
  p_location text,p_app text,p_user text,p_request uuid,p_receipt uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_key text:=p_receipt::text; ch studio.studio_knowledge_changes%rowtype; sec record; proposal jsonb; input jsonb; op text;
  v_mode jsonb; is_conflict boolean; v_result jsonb; change_id uuid;
BEGIN
  IF p_request IS NULL OR p_receipt IS NULL THEN RAISE EXCEPTION 'Invalid admission request' USING ERRCODE='22023'; END IF;
  IF NOT studio.studio_knowledge_v2_reader_enabled() THEN
    RAISE EXCEPTION 'Knowledge v2 writes are not active' USING ERRCODE='KW002';
  END IF;
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,false);
  PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0));
  SELECT * INTO ch FROM studio.studio_knowledge_changes WHERE location_id=p_location AND idempotency_key=v_key FOR UPDATE;
  IF FOUND THEN RETURN ch.result||jsonb_build_object('replayed',true,'undone',ch.undone_by_change_id IS NOT NULL); END IF;
  IF EXISTS (SELECT 1 FROM studio.studio_knowledge_changes WHERE location_id=p_location AND request_id=p_request) THEN
    RAISE EXCEPTION 'Knowledge request reused' USING ERRCODE='23505';
  END IF;
  SELECT * INTO sec FROM studio.studio_knowledge_review_proposal(p_location,p_receipt);
  IF NOT FOUND THEN RAISE EXCEPTION 'Update unavailable' USING ERRCODE='P0002'; END IF;
  IF sec.version_id IS NOT NULL THEN
    SELECT c.* INTO ch FROM studio.studio_knowledge_changes c
    WHERE c.location_id=p_location AND c.subject_id=sec.subject_id AND c.status='dismissed' AND c.paste_version_id IS NOT NULL
      AND studio.studio_knowledge_skip_key(c.receipt)=studio.studio_knowledge_skip_key(sec.proposal)
    ORDER BY c.decided_at DESC,c.id LIMIT 1;
    IF FOUND THEN RETURN ch.result||jsonb_build_object('receiptId',v_key,'replayed',true); END IF;
  END IF;
  proposal:=sec.proposal; input:=proposal->'input'; op:=input->>'operation';
  is_conflict:=coalesce(input->'conflict'='true'::jsonb,false);
  v_mode:=studio.studio_knowledge_resolve_learning_mode(p_location,sec.subject_id,
    studio.studio_knowledge_receipt_sources(p_location,sec.subject_id,proposal));

  IF EXISTS (SELECT FROM studio.studio_knowledge_paste_runs r
    WHERE (r.location_id,r.version_id)=(p_location,sec.version_id) AND r.local_only) THEN
    v_mode:=jsonb_build_object('mode','ask','origin','local_paste','askSources','[]'::jsonb);
  END IF;

  IF is_conflict OR v_mode->>'mode'='auto' THEN
    -- The writer parks a conflict as pending and applies everything else.
    RETURN studio.studio_knowledge_apply_proposal(p_location,p_app,p_user,p_request,p_receipt,'auto')
      ||jsonb_build_object('learningMode',v_mode->>'mode','learningModeOrigin',v_mode->>'origin');
  END IF;

  change_id:=gen_random_uuid();
  v_result:=jsonb_build_object('outcome','pending','reason','ask_first','changeId',change_id,'receiptId',v_key,'kind',op,
    'replayed',false,'undone',false,'learningMode','ask','learningModeOrigin',v_mode->>'origin','askSources',v_mode->'askSources');
  INSERT INTO studio.studio_knowledge_changes(location_id,id,idempotency_key,request_id,kind,status,subject_id,mode,actor_app,
    actor_clerk_user_id,reason,conflict,receipt,paste_version_id,paste_ordinal,result)
  VALUES (p_location,change_id,v_key,p_request,op,'pending',sec.subject_id,'auto',p_app,p_user,input->>'reason',false,proposal,
    sec.version_id,sec.ordinal,v_result);
  RETURN v_result;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_discussion_context(t studio.studio_knowledge_answer_turns)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE c studio.studio_knowledge_changes; input jsonb; quotes jsonb; id uuid; claims jsonb; accepted jsonb:='[]';
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(t.location_id,t.app,t.actor,false);
  SELECT * INTO c FROM studio.studio_knowledge_changes
  WHERE (location_id,subject_id,studio_knowledge_changes.id)=(t.location_id,t.subject_id,t.discussion_id);
  IF NOT FOUND OR EXISTS (SELECT FROM studio.studio_knowledge_paste_runs r
    WHERE (r.location_id,r.version_id)=(c.location_id,c.paste_version_id) AND r.local_only) THEN RETURN NULL; END IF;
  quotes:=studio.studio_knowledge_pending_quotes(t.location_id,t.app,t.actor,c.subject_id,c.receipt);
  IF quotes='[]' OR jsonb_array_length(quotes)<>jsonb_array_length(c.receipt->'evidence') THEN RETURN NULL; END IF;
  input:=c.receipt->'input';
  FOR id IN SELECT value::uuid FROM jsonb_array_elements_text(input->'targetIds') LOOP
    claims:=studio.studio_knowledge_answer_options(t,id);
    IF claims='[]' THEN RETURN NULL; END IF;
    accepted:=accepted||claims;
  END LOOP;
  RETURN jsonb_build_object('proposal',input->>'text','operation',c.kind,'quotes',quotes,'accepted',accepted);
END $$;

CREATE OR REPLACE FUNCTION studio.studio_finish_metered_paste(j studio.studio_jobs,p_result jsonb)
RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF p_result->>'checkpointOnly' IS DISTINCT FROM 'true' AND (
    (j.payload->>'localOnly'='true' AND p_result->>'provider' IS DISTINCT FROM 'ollama')
    OR (p_result->>'provider'='ollama' AND p_result->>'actualModel' IS DISTINCT FROM p_result->>'model')
  ) THEN RAISE EXCEPTION 'Provider was not admitted for this lease' USING ERRCODE='KA007'; END IF;
  PERFORM studio.studio_finish_knowledge_usage(j,p_result);
  IF p_result ? 'pasteCheckpoint' THEN
    PERFORM studio.studio_knowledge_paste_tool(j,'complete_intake',p_result->'pasteCheckpoint');
  END IF;
  IF NOT studio.studio_complete_knowledge_paste(j,p_result) THEN
    RAISE EXCEPTION 'Completion lease lost' USING ERRCODE='KA011';
  END IF;
  RETURN true;
EXCEPTION WHEN SQLSTATE 'KA011' THEN RETURN false;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_agent_device_command(p_token_hash text, p_app text, p_operation text, p_body jsonb, p_estio_authorized_by text DEFAULT NULL::text, p_observed jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE d studio.studio_devices%rowtype; j studio.studio_jobs%rowtype; intake studio.studio_knowledge_agent_intakes%rowtype;
 result jsonb; acknowledgement boolean; tool_mode boolean:=p_operation='knowledge_agent_tool'; v_job_id uuid; paste_grant jsonb;
BEGIN
 IF p_operation IN ('claim','extend','complete','fail','knowledge_agent_tool') THEN
   SELECT * INTO d FROM studio.studio_devices WHERE token_hash=p_token_hash AND app=p_app AND revoked_at IS NULL;
   IF NOT FOUND OR (d.app='estio' AND p_estio_authorized_by IS DISTINCT FROM d.created_by) THEN
     RAISE EXCEPTION 'Device authentication failed' USING ERRCODE='42501';
   END IF;
   IF p_operation='claim' AND p_body->>'knowledgeAgentReady'='true' AND (studio.studio_knowledge_agent_route(d) IS NOT NULL OR d.report ? 'knowledgeOllamaModels') THEN
     PERFORM studio.studio_lock_knowledge_actor(d.location_id,d.app,d.created_by,false);
     SELECT * INTO d FROM studio.studio_devices WHERE id=d.id AND revoked_at IS NULL FOR UPDATE;
     IF (studio.studio_knowledge_agent_route(d) IS NOT NULL OR d.report ? 'knowledgeOllamaModels') AND EXISTS (
       SELECT 1 FROM studio.studio_knowledge_agent_locations WHERE location_id=d.location_id)
       AND NOT EXISTS (
   SELECT 1 FROM studio.studio_jobs active
   WHERE active.device_id=d.id AND active.status='running' AND active.lease_expires_at>clock_timestamp()
     AND (p_body->>'importKnowledgeOnly' IS DISTINCT FROM 'true'
       OR active.kind<>'studio.video_transcribe'
       OR active.lease_owner IS DISTINCT FROM p_body->>'workerId')
  ) THEN
       SELECT * INTO j FROM studio.studio_jobs WHERE location_id=d.location_id
         AND (device_id=d.id AND NOT payload ? 'setupOutlineVersion' AND NOT payload ? 'answerVersion'
      OR payload->>'answerVersion' IN ('1','2') AND payload->>'answerApp'=d.app
      AND (payload->>'answerVersion'=d.report->>'knowledgeAgentAnswerVersion'
        OR payload->>'answerVersion'='1' AND d.report->>'knowledgeAgentAnswerVersion'='2')
           OR payload->>'setupOutlineVersion'='1' AND payload->>'setupApp'=d.app
             AND d.report->>'knowledgeAgentSetupOutlineVersion'='1'
             AND created_by_clerk_user_id=d.created_by
             AND EXISTS (SELECT 1 FROM studio.studio_location_members m
               WHERE m.location_id=d.location_id AND m.location_app=d.app AND m.clerk_user_id=d.created_by AND m.role IN ('owner','admin')))
         AND (created_by_clerk_user_id=d.created_by OR payload ? 'pasteSubmissionId' AND studio.studio_knowledge_subscription_admits(
           d.location_id,d.app,d.created_by,(SELECT sub.actor_app FROM studio.studio_knowledge_paste_submissions sub
             WHERE sub.location_id=d.location_id AND sub.id=(payload->>'pasteSubmissionId')::uuid),created_by_clerk_user_id))
       AND CASE WHEN payload ? 'answerVersion' THEN d.id=studio.studio_pick_knowledge_agent_device(
              d.location_id,d.app,created_by_clerk_user_id,'knowledgeAgentAnswerVersion',
              CASE WHEN payload->>'answerVersion'='1' THEN ARRAY['1','2'] ELSE ARRAY['2'] END)
            WHEN payload ? 'setupOutlineVersion' THEN d.id=studio.studio_pick_knowledge_agent_device(
              d.location_id,d.app,created_by_clerk_user_id,'knowledgeAgentSetupOutlineVersion',ARRAY['1'])
            ELSE true END
       AND (execution_target='device' OR payload ?| ARRAY['setupOutlineVersion','answerVersion']) AND kind='studio.knowledge_agent'
         AND status='queued' AND (run_after<=clock_timestamp() OR payload ?| ARRAY['setupOutlineVersion','answerVersion'] AND run_after='infinity')
         AND (NOT payload ? 'sourceKind' OR d.report->>'knowledgeAgentConversationVersion'='1')
         AND (NOT payload ? 'pasteSubmissionId' OR
           studio.studio_knowledge_paste_version_active(d.location_id,(payload->>'sourceRevisionId')::uuid) AND d.report->>'knowledgeAgentPasteVersion'='2' AND payload->>'pasteProposalVersion'='1'
           AND EXISTS (SELECT 1 FROM studio.studio_knowledge_paste_submissions s
             JOIN studio.studio_knowledge_paste_runs r ON (r.location_id,r.submission_id)=(s.location_id,s.id)
             WHERE s.location_id=d.location_id AND s.id=(payload->>'pasteSubmissionId')::uuid
               AND studio.studio_knowledge_device_may_run(d,s.actor_app,s.actor_clerk_user_id)
               AND d.id=studio.studio_pick_paste_job_device(s.location_id,s.actor_app,s.actor_clerk_user_id,s.subject_id,r.local_only,r.required_device_id)))
         AND CASE WHEN payload ? 'pasteSubmissionId' THEN
           (studio.studio_paste_device_route(d,created_by_clerk_user_id,coalesce(payload->>'localOnly'='true',false))#>>'{candidates,0,kind}') IS NOT NULL
           ELSE (studio.studio_knowledge_agent_route(d)#>>'{candidates,0,kind}') IS NOT NULL END
       AND (p_body->>'importKnowledgeOnly' IS DISTINCT FROM 'true' OR EXISTS (
     SELECT 1 FROM studio.studio_knowledge_imports i
     JOIN studio.studio_video_transcriptions t ON t.location_id=i.location_id AND t.id=i.transcription_id
     JOIN studio.studio_jobs video ON video.id=t.job_id AND video.location_id=t.location_id
     WHERE i.location_id=d.location_id AND i.body_job_id=studio_jobs.id AND t.transcript_applied
       AND t.status='running' AND video.kind='studio.video_transcribe'
       AND video.device_id=d.id AND video.status='running' AND video.lease_expires_at>clock_timestamp()
       AND video.lease_owner=p_body->>'workerId'
   ))
   ORDER BY created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED;
       IF FOUND THEN
         IF j.payload ? 'pasteSubmissionId' THEN
           paste_grant:=studio.studio_lock_paste_subscription(d,j);
           IF paste_grant IS NULL THEN RETURN '[]'::jsonb; END IF;
         END IF;
         UPDATE studio.studio_jobs SET status='running',execution_target='device',device_id=d.id,
           run_after=CASE WHEN j.payload ?| ARRAY['setupOutlineVersion','answerVersion'] THEN statement_timestamp() ELSE j.run_after END,
           attempts=attempts+1,lease_owner=p_body->>'workerId',lease_token=gen_random_uuid(),
           route=(CASE WHEN j.payload ? 'pasteSubmissionId' THEN studio.studio_paste_device_route(
             d,j.created_by_clerk_user_id,coalesce(j.payload->>'localOnly'='true',false))
             ELSE studio.studio_knowledge_agent_route(d) END)||coalesce(paste_grant,'{}'::jsonb),
           lease_expires_at=clock_timestamp()+make_interval(secs=>(p_body->>'leaseSeconds')::integer),updated_at=clock_timestamp()
         WHERE id=j.id RETURNING * INTO j;
         IF j.payload ? 'pasteSubmissionId' THEN
           INSERT INTO studio.studio_job_events(job_id,location_id,attempt,event,worker_id) VALUES(j.id,j.location_id,j.attempts,'started',j.lease_owner);
           RETURN jsonb_build_array(to_jsonb(j)||jsonb_build_object('payload',j.payload||jsonb_build_object('capability',j.lease_token)));
         END IF;
         UPDATE studio.studio_knowledge_agent_intakes SET capability=gen_random_uuid(),capability_expires_at=clock_timestamp()+interval '8 minutes',
           read_parts='{}',staged='{}',final_request=NULL WHERE location_id=j.location_id AND job_id=j.id RETURNING * INTO STRICT intake;
         INSERT INTO studio.studio_job_events(job_id,location_id,attempt,event,worker_id) VALUES(j.id,j.location_id,j.attempts,'started',j.lease_owner);
         RETURN jsonb_build_array(to_jsonb(j)||jsonb_build_object('payload',j.payload||jsonb_build_object('capability',intake.capability,'question',(SELECT t.question FROM studio.studio_knowledge_answer_turns t WHERE t.job_id=j.id),
      'answerScope',(SELECT t.scope FROM studio.studio_knowledge_answer_turns t WHERE t.job_id=j.id),
      'discussionId',(SELECT t.discussion_id FROM studio.studio_knowledge_answer_turns t WHERE t.job_id=j.id),
      'subjectInstructions',CASE WHEN NOT j.payload ? 'answerVersion' THEN studio.studio_knowledge_setup_instructions(
           j.location_id,(j.payload->>'subjectId')::uuid) END)));
       END IF;
     END IF;
   ELSIF p_operation<>'claim' THEN
     v_job_id:=(p_body->>'jobId')::uuid;
     IF p_operation='complete' THEN
       acknowledgement:=studio.studio_acknowledge_paste_completion(d,v_job_id,p_body);
       IF acknowledgement IS NOT NULL THEN RETURN to_jsonb(acknowledgement); END IF;
     END IF;
     IF EXISTS (SELECT FROM studio.studio_knowledge_paste_runs r WHERE (r.location_id,r.job_id)=(d.location_id,v_job_id)
       AND r.local_only AND r.required_device_id IS DISTINCT FROM d.id) THEN
       IF tool_mode THEN RAISE EXCEPTION 'Run is outside device scope' USING ERRCODE='KA001'; END IF;
       RETURN CASE WHEN p_operation='fail' THEN to_jsonb('lease_lost'::text) ELSE 'false'::jsonb END;
     END IF;
     IF EXISTS (SELECT 1 FROM studio.studio_jobs WHERE id=v_job_id AND location_id=d.location_id AND device_id=d.id
       AND (created_by_clerk_user_id=d.created_by OR payload ? 'pasteSubmissionId')
       AND execution_target='device' AND kind='studio.knowledge_agent') THEN
       PERFORM studio.studio_lock_knowledge_actor(d.location_id,d.app,d.created_by,false);
       SELECT * INTO d FROM studio.studio_devices WHERE id=d.id AND revoked_at IS NULL FOR SHARE;
       -- Match the update command's lock ordering when completing a run.
       IF p_operation='complete' OR tool_mode AND EXISTS (
         SELECT FROM studio.studio_knowledge_paste_runs r WHERE (r.location_id,r.job_id)=(d.location_id,v_job_id)
       ) THEN PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||d.location_id,0)); END IF;
       SELECT * INTO j FROM studio.studio_jobs WHERE id=v_job_id FOR UPDATE;
       IF j.payload ? 'pasteSubmissionId' AND NOT
         studio.studio_knowledge_paste_version_active(j.location_id,(j.payload->>'sourceRevisionId')::uuid) THEN
         IF tool_mode THEN RAISE EXCEPTION 'The run lease is no longer active' USING ERRCODE='KA008'; END IF;
         RETURN CASE WHEN p_operation='fail' THEN to_jsonb('lease_lost'::text) ELSE 'false'::jsonb END;
       END IF;
       IF j.payload ? 'pasteSubmissionId' THEN
         paste_grant:=studio.studio_lock_paste_subscription(d,j);
         IF paste_grant IS NULL OR paste_grant->'subscriptionGrantAt' IS DISTINCT FROM j.route->'subscriptionGrantAt' THEN
           IF tool_mode THEN RAISE EXCEPTION 'Subscription permission changed. Wait for a new lease.' USING ERRCODE='KA008'; END IF;
           RETURN CASE WHEN p_operation='fail' THEN to_jsonb('lease_lost'::text) ELSE 'false'::jsonb END;
         END IF;
       END IF;
       IF p_operation='complete' AND EXISTS (SELECT 1 FROM studio.studio_knowledge_run_usage u
         WHERE u.location_id=j.location_id AND u.job_id=j.id AND u.device_id=d.id AND u.lease_token=(p_body->>'leaseToken')::uuid
           AND u.elapsed_ms IS NOT NULL AND u.completion_hash IS NOT NULL) THEN
         RETURN to_jsonb(EXISTS (SELECT 1 FROM studio.studio_knowledge_run_usage u WHERE u.location_id=j.location_id
           AND u.job_id=j.id AND u.lease_token=(p_body->>'leaseToken')::uuid
           AND u.completion_hash=sha256(convert_to((p_body->'result')::text,'UTF8'))));
       END IF;
       IF j.status='succeeded' AND p_operation='complete' AND j.lease_token=(p_body->>'leaseToken')::uuid THEN RETURN 'true'; END IF;
       IF NOT d.processing_enabled OR d.paused OR d.id IS NULL OR NOT 'studio.text_run'=ANY(d.allowed_kinds)
         OR j.status<>'running' OR j.lease_owner IS DISTINCT FROM p_body->>'workerId'
         OR j.lease_token IS DISTINCT FROM (p_body->>'leaseToken')::uuid OR j.lease_expires_at<=clock_timestamp() THEN
         IF tool_mode THEN RAISE EXCEPTION 'The run lease is no longer active' USING ERRCODE='KA008'; END IF;
         RETURN CASE WHEN p_operation='fail' THEN to_jsonb('lease_lost'::text) ELSE 'false'::jsonb END;
       END IF;
       IF p_operation='extend' THEN
         RETURN to_jsonb(studio.studio_extend_job_lease(j.id,j.lease_owner,j.lease_token,(p_body->>'leaseSeconds')::integer));
       END IF;
       IF j.payload ? 'pasteSubmissionId' THEN
         IF NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_paste_submissions s WHERE s.location_id=d.location_id
           AND s.id=(j.payload->>'pasteSubmissionId')::uuid AND studio.studio_knowledge_device_may_run(d,s.actor_app,s.actor_clerk_user_id))
           OR NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_agent_locations WHERE location_id=d.location_id) THEN
           RAISE EXCEPTION 'Paste is outside device scope' USING ERRCODE='KA001';
         END IF;
         IF p_operation='fail' THEN
           result:=to_jsonb(studio.studio_fail_job(j.id,j.lease_owner,j.lease_token,p_body#>>'{failure,code}',
             left(p_body#>>'{failure,message}',300),
             coalesce((p_body#>>'{failure,retryable}')::boolean,false)
               OR p_body#>>'{failure,code}' IN ('subscription_capacity','processing_paused'),NULL));
           IF result='"retry_scheduled"'::jsonb AND EXISTS (
             SELECT FROM studio.studio_jobs WHERE id=j.id AND status='failed'
           ) THEN RETURN '"failed"'; END IF;
           RETURN result;
         END IF;
         IF (CASE WHEN tool_mode THEN p_body->>'capability' ELSE p_body#>>'{result,capability}' END)::uuid
           IS DISTINCT FROM j.lease_token THEN
           RAISE EXCEPTION 'Run capability unavailable' USING ERRCODE='KA008';
         END IF;
         IF tool_mode THEN
           IF j.payload ? 'runBudget' AND p_body->>'tool'='complete_intake' THEN
             RAISE EXCEPTION 'Finish the native turn before committing this unit' USING ERRCODE='KA007';
           END IF;
           IF (d.created_by<>j.created_by_clerk_user_id OR j.payload->>'localOnly'='true')
             AND p_body->>'tool'='read_source_chunk'
             AND p_body#>>'{input,sourceRevisionId}' IS DISTINCT FROM j.payload->>'sourceRevisionId' THEN
             RAISE EXCEPTION 'The subscription grant covers this paste only' USING ERRCODE='KA001';
           END IF;
           RETURN studio.studio_knowledge_paste_tool(j,p_body->>'tool',p_body->'input');
         END IF;
         RETURN to_jsonb(studio.studio_finish_metered_paste(j,p_body->'result'));
       END IF;
       SELECT * INTO STRICT intake FROM studio.studio_knowledge_agent_intakes WHERE location_id=j.location_id AND job_id=j.id FOR UPDATE;
       IF p_operation='fail' THEN
         UPDATE studio.studio_knowledge_agent_intakes SET capability=NULL,capability_expires_at=NULL,staged='{}',final_request=NULL
         WHERE location_id=j.location_id AND id=intake.id;
         RETURN to_jsonb(studio.studio_fail_job(j.id,j.lease_owner,j.lease_token,p_body#>>'{failure,code}',
           left(p_body#>>'{failure,message}',300),false,NULL));
       END IF;
       IF intake.capability IS NULL OR intake.capability_expires_at<=clock_timestamp() OR intake.capability IS DISTINCT FROM
         (CASE WHEN tool_mode THEN p_body->>'capability' ELSE p_body#>>'{result,capability}' END)::uuid
         OR NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_agent_locations WHERE location_id=d.location_id) THEN
         RAISE EXCEPTION 'Run capability unavailable' USING ERRCODE='KA008';
       END IF;
       IF tool_mode THEN RETURN studio.studio_knowledge_agent_tool(j,intake,p_body->>'tool',p_body->'input'); END IF;
       PERFORM studio.studio_finish_knowledge_usage(j,p_body->'result');
       RETURN to_jsonb(studio.studio_complete_knowledge_agent(j,intake,p_body->'result'));
     END IF;
     IF tool_mode THEN RAISE EXCEPTION 'Run is outside device scope' USING ERRCODE='KA001'; END IF;
   END IF;
 END IF;
 IF p_operation='claim' AND p_body->>'importKnowledgeOnly'='true' THEN RETURN '[]'::jsonb; END IF;
 RETURN studio.studio_knowledge_feature_card_device_command(p_token_hash,p_app,p_operation,p_body,p_estio_authorized_by,p_observed);
END $function$;

CREATE OR REPLACE FUNCTION studio.studio_paste_job_wait(p_location text,p_job uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT CASE
    WHEN NOT EXISTS (SELECT FROM studio.studio_location_members m
      WHERE (m.location_id,m.location_app,m.clerk_user_id)=(s.location_id,s.actor_app,s.actor_clerk_user_id)) THEN 'authority'
    WHEN studio.studio_pick_paste_job_device(s.location_id,s.actor_app,s.actor_clerk_user_id,s.subject_id,r.local_only,r.required_device_id) IS NOT NULL THEN 'ready'
    WHEN r.local_only AND EXISTS (SELECT FROM studio.studio_devices d
      WHERE (d.location_id,d.app,d.created_by)=(s.location_id,s.actor_app,s.actor_clerk_user_id)
        AND (r.required_device_id IS NULL OR r.required_device_id=d.id)
        AND d.revoked_at IS NULL AND d.seen_at BETWEEN statement_timestamp()-interval '90 seconds' AND statement_timestamp()) THEN 'local_model'
    WHEN r.local_only THEN 'mac'
    WHEN EXISTS (SELECT FROM studio.studio_devices d
      WHERE (d.location_id,d.app)=(s.location_id,s.actor_app)
        AND d.revoked_at IS NULL AND d.seen_at>statement_timestamp()-interval '90 seconds'
        AND studio.studio_knowledge_device_may_run(d,s.actor_app,s.actor_clerk_user_id)
        AND (d.created_by=s.actor_clerk_user_id OR studio.studio_knowledge_paste_can_delegate(s.location_id,s.subject_id))) THEN 'provider'
    ELSE 'mac'
  END
  FROM studio.studio_knowledge_paste_runs r JOIN studio.studio_knowledge_paste_submissions s
    ON (s.location_id,s.id)=(r.location_id,r.submission_id)
  WHERE (r.location_id,r.job_id)=(p_location,p_job)
$$;
REVOKE ALL ON FUNCTION studio.studio_paste_job_wait(text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_paste_job_wait(text,uuid) TO service_role;
