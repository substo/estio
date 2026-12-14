-- A deferred paste may use a teammate's subscription only when the comparison can
-- use Location evidence. The owner reader can also disclose private and Mac evidence.
CREATE FUNCTION studio.studio_knowledge_paste_can_delegate(p_location text,p_subject uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT NOT EXISTS (
    SELECT FROM studio.studio_knowledge_topics t
    WHERE (t.location_id,t.subject_id)=(p_location,p_subject) AND t.payload->>'visibility' IN ('restricted','private')
  ) AND NOT EXISTS (
    SELECT FROM studio.studio_knowledge_subject_sources s
    LEFT JOIN studio.studio_knowledge_watches w ON (w.location_id,w.id)=(s.location_id,s.watch_id)
    WHERE (s.location_id,s.subject_id)=(p_location,p_subject)
      AND (s.visibility='restricted' OR s.kind IN ('local_project','coding_threads','github')
        OR w.source_type IN ('repository_docs','agent_conversations','code_changes'))
  ) AND NOT EXISTS (
    SELECT FROM studio.studio_knowledge_statements s
    LEFT JOIN studio.studio_knowledge_statement_evidence e ON (e.location_id,e.statement_id)=(s.location_id,s.id)
    LEFT JOIN studio.studio_knowledge_excerpts x ON (x.location_id,x.id)=(e.location_id,e.excerpt_id)
    LEFT JOIN studio.studio_records r ON (r.location_id,r.id)=(e.location_id,e.source_id)
    WHERE (s.location_id,s.subject_id)=(p_location,p_subject) AND (
      s.payload->>'visibility' IN ('restricted','private') OR e.payload->>'visibility' IN ('restricted','private')
      OR e.snapshot->>'visibility' IN ('restricted','private') OR x.meta->>'visibility' IN ('restricted','private')
      OR r.payload->>'visibility' IN ('restricted','private') OR e.payload ? 'code_path'
      OR r.payload#>>'{importEvidence,sourceType}' IN ('agent_conversations','repository_docs','code_changes')
      OR x.meta->>'sourceType' IN ('agent_conversations','repository_docs','code_changes'))
  )
$$;

CREATE FUNCTION studio.studio_pick_scoped_paste_device(p_location text,p_app text,p_actor text,p_subject uuid)
RETURNS uuid LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT d.id FROM studio.studio_devices d
  CROSS JOIN LATERAL (SELECT studio.studio_knowledge_agent_route(d) AS plan) r
  WHERE (d.location_id,d.app)=(p_location,p_app)
    AND d.report->>'knowledgeAgentPasteVersion'='2'
    AND studio.studio_knowledge_device_may_run(d,p_app,p_actor)
    AND (d.created_by=p_actor OR studio.studio_knowledge_paste_can_delegate(p_location,p_subject))
    AND r.plan#>>'{candidates,0,kind}' IS NOT NULL
    AND NOT EXISTS (SELECT FROM studio.studio_jobs j WHERE j.device_id=d.id
      AND j.status='running' AND j.lease_expires_at>statement_timestamp())
  ORDER BY array_position(studio.studio_location_ai_chain(p_location),r.plan#>>'{candidates,0,kind}'),
    (d.created_by=p_actor) DESC,d.seen_at DESC,d.id
  LIMIT 1
$$;

-- Rebind an expired or waiting paste. Finalize the previous allowance before claiming again.
CREATE OR REPLACE FUNCTION studio.studio_prepare_knowledge_paste_claim(d studio.studio_devices)
RETURNS uuid LANGUAGE plpgsql SET search_path='' AS $$
DECLARE j studio.studio_jobs; plan jsonb;
BEGIN
  IF d.report->>'knowledgeAgentPasteVersion' IS DISTINCT FROM '2'
    OR NOT EXISTS (SELECT FROM studio.studio_knowledge_agent_locations WHERE location_id=d.location_id) THEN RETURN NULL; END IF;
  plan:=studio.studio_knowledge_agent_route(d);
  IF plan#>>'{candidates,0,kind}' IS NULL THEN RETURN NULL; END IF;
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
    AND d.id=studio.studio_pick_scoped_paste_device(s.location_id,s.actor_app,s.actor_clerk_user_id,s.subject_id)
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
  UPDATE studio.studio_jobs SET status='queued',execution_target='device',device_id=d.id,route=plan,
    payload=payload||'{"pasteProposalVersion":1}',
    run_after=statement_timestamp(),lease_owner=NULL,lease_token=NULL,lease_expires_at=NULL,
    updated_at=clock_timestamp() WHERE id=j.id;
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
  IF NOT FOUND OR j.location_id<>d.location_id OR j.device_id IS DISTINCT FROM d.id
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

ALTER TABLE studio.studio_knowledge_run_usage ADD COLUMN paste_authority jsonb;

-- Keep the acknowledgement scope even if another Mac has already started the next section.
-- The metering trigger settles the old lease before this trigger checks the remaining allowance.
CREATE FUNCTION studio.studio_finish_paste_transition() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF NEW.status='running' AND NEW.lease_token IS DISTINCT FROM OLD.lease_token THEN
    UPDATE studio.studio_knowledge_run_usage SET paste_authority=jsonb_strip_nulls(jsonb_build_object(
      'requesterMembershipId',NEW.route->'requesterMembershipId','requesterRole',NEW.route->'requesterRole',
      'subscriptionMembershipId',NEW.route->'subscriptionMembershipId',
      'subscriptionGrantAt',NEW.route->'subscriptionGrantAt','workerId',NEW.lease_owner))
    WHERE (location_id,job_id,lease_token)=(NEW.location_id,NEW.id,NEW.lease_token);
  ELSIF NEW.status IN ('queued','failed') AND (NEW.knowledge_ms_left=0 OR NEW.knowledge_tokens_left=0) THEN
    NEW.status:='failed';
    NEW.last_error_code:='knowledge_budget_exhausted';
    NEW.last_error_message:='This Knowledge run used its allowance. Completed sections are saved.';
    NEW.finished_at:=clock_timestamp();
    NEW.lease_owner:=NULL;
    NEW.lease_expires_at:=NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER studio_zz_finish_paste_transition BEFORE UPDATE OF status,lease_token ON studio.studio_jobs
  FOR EACH ROW WHEN (NEW.kind='studio.knowledge_agent' AND NEW.payload ? 'pasteSubmissionId')
  EXECUTE FUNCTION studio.studio_finish_paste_transition();

-- An earlier worker may repeat an acknowledgement after another Mac starts the next section.
-- Return only the result of the exact old completion, under its original grant and requester membership.
CREATE FUNCTION studio.studio_acknowledge_paste_completion(d studio.studio_devices,p_job uuid,p_body jsonb)
RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
DECLARE j studio.studio_jobs; u studio.studio_knowledge_run_usage; authority jsonb;
BEGIN
  SELECT * INTO u FROM studio.studio_knowledge_run_usage
  WHERE (location_id,job_id,lease_token,device_id)=(d.location_id,p_job,(p_body->>'leaseToken')::uuid,d.id)
    AND elapsed_ms IS NOT NULL AND paste_authority IS NOT NULL;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF u.paste_authority->>'workerId' IS DISTINCT FROM p_body->>'workerId'
    OR u.completion_hash IS NULL OR u.completion_hash IS DISTINCT FROM sha256(convert_to((p_body->'result')::text,'UTF8')) THEN RETURN false; END IF;
  PERFORM studio.studio_lock_knowledge_actor(d.location_id,d.app,d.created_by,false);
  SELECT * INTO d FROM studio.studio_devices WHERE id=d.id AND revoked_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||d.location_id,0));
  SELECT * INTO j FROM studio.studio_jobs WHERE (location_id,id)=(u.location_id,u.job_id) FOR SHARE;
  IF NOT FOUND OR NOT j.payload ? 'pasteSubmissionId'
    OR NOT studio.studio_knowledge_paste_version_active(j.location_id,(j.payload->>'sourceRevisionId')::uuid) THEN RETURN false; END IF;
  j.device_id:=d.id;
  j.route:=u.paste_authority-'workerId';
  authority:=studio.studio_lock_paste_subscription(d,j);
  RETURN authority IS NOT NULL AND authority=j.route;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_complete_knowledge_paste(j studio.studio_jobs, p_result jsonb) RETURNS boolean
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  r studio.studio_knowledge_paste_runs;
  section_exists boolean;
  finished_status text;
BEGIN
  SELECT * INTO STRICT r FROM studio.studio_knowledge_paste_runs WHERE location_id = j.location_id AND job_id = j.id FOR UPDATE;
  SELECT EXISTS (SELECT 1 FROM studio.studio_knowledge_paste_units
    WHERE location_id = r.location_id AND version_id = r.version_id AND ordinal = r.next_ordinal) INTO section_exists;
  IF (p_result->>'checkpointOnly' = 'true' AND section_exists)
    OR (p_result->>'checkpointOnly' IS DISTINCT FROM 'true'
    AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(j.route->'candidates') step
      WHERE step->>'kind' = 'device_' || (p_result->>'provider')
        AND coalesce(step->>'model', 'native-default') = p_result->>'model')) THEN
    RAISE EXCEPTION 'Provider was not admitted for this lease' USING ERRCODE = 'KA007';
  END IF;
  IF NOT section_exists THEN
    RETURN studio.studio_complete_job(j.id, j.lease_owner, j.lease_token, jsonb_build_object('processedSections', r.next_ordinal));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_paste_sections
    WHERE location_id = r.location_id AND version_id = r.version_id
      AND ordinal = r.next_ordinal - 1 AND lease_token = j.lease_token) THEN
    RAISE EXCEPTION 'No checkpoint for this lease' USING ERRCODE = 'KA007';
  END IF;
  UPDATE studio.studio_jobs SET status = 'queued', lease_owner = NULL, lease_expires_at = NULL,
    run_after = clock_timestamp(), updated_at = clock_timestamp()
  WHERE id = j.id AND lease_expires_at > clock_timestamp() RETURNING status INTO finished_status;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO studio.studio_job_events(job_id, location_id, attempt,event,worker_id,error_code)
  VALUES (j.id,j.location_id,j.attempts,CASE WHEN finished_status='failed' THEN 'failed' ELSE 'requeued' END,j.lease_owner,
    CASE WHEN finished_status='failed' THEN 'knowledge_budget_exhausted' END);
  RETURN true;
END $$;

-- Roll back the checkpoint, publication and usage receipt together if the lease
-- expires during finalization. The earlier discovery reads remain fenced by the old lease.
CREATE FUNCTION studio.studio_finish_metered_paste(j studio.studio_jobs,p_result jsonb)
RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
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
   IF p_operation='claim' AND p_body->>'knowledgeAgentReady'='true' AND studio.studio_knowledge_agent_route(d) IS NOT NULL THEN
     PERFORM studio.studio_lock_knowledge_actor(d.location_id,d.app,d.created_by,false);
     SELECT * INTO d FROM studio.studio_devices WHERE id=d.id AND revoked_at IS NULL FOR UPDATE;
     IF studio.studio_knowledge_agent_route(d) IS NOT NULL AND EXISTS (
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
           AND EXISTS (SELECT 1 FROM studio.studio_knowledge_paste_submissions s WHERE s.location_id=d.location_id
             AND s.id=(payload->>'pasteSubmissionId')::uuid AND studio.studio_knowledge_device_may_run(d,s.actor_app,s.actor_clerk_user_id)
             AND d.id=studio.studio_pick_scoped_paste_device(s.location_id,s.actor_app,s.actor_clerk_user_id,s.subject_id)))
         AND jsonb_array_length(coalesce(studio.studio_knowledge_agent_route(d)->'candidates','[]'))>0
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
           route=studio.studio_knowledge_agent_route(d)||coalesce(paste_grant,'{}'::jsonb),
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
           IF d.created_by<>j.created_by_clerk_user_id AND p_body->>'tool'='read_source_chunk'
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

REVOKE ALL ON FUNCTION studio.studio_knowledge_paste_can_delegate(text,uuid),
  studio.studio_pick_scoped_paste_device(text,text,text,uuid), studio.studio_finish_paste_transition(),
  studio.studio_acknowledge_paste_completion(studio.studio_devices,uuid,jsonb),
  studio.studio_finish_metered_paste(studio.studio_jobs,jsonb) FROM PUBLIC,anon,authenticated,service_role;

GRANT EXECUTE ON FUNCTION studio.studio_knowledge_paste_can_delegate(text,uuid) TO service_role;

-- Losing the recorded watch authority pauses the source and fences its old work.
-- Existing source settings and the cursor stay available for explicit reauthorization.
ALTER TABLE studio.studio_knowledge_watches ADD COLUMN authorization_revoked boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION studio.studio_guard_knowledge_watch_registration() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NEW.enabled AND NEW.authorization_revoked THEN
    RAISE EXCEPTION 'Save the source settings to authorize automatic checks again' USING ERRCODE='KW009';
  END IF;
  IF NEW.enabled AND EXISTS (
    SELECT FROM studio.studio_knowledge_subject_sources
    WHERE (location_id,watch_id)=(NEW.location_id,NEW.id)
      AND (detached_at IS NOT NULL OR binned_at IS NOT NULL OR retired_at IS NOT NULL)
  ) THEN RAISE EXCEPTION 'Reattach or restore this source first' USING ERRCODE='KW008'; END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION studio.studio_pause_member_knowledge_watches(p_location text,p_user_id text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w studio.studio_knowledge_watches; token text;
BEGIN
  FOR w IN SELECT x.* FROM studio.studio_knowledge_watches x JOIN public."User" u ON u.id=p_user_id
    WHERE x.location_id=p_location AND x.target#>>'{_watch,actor}'=u."clerkId"
      AND x.target#>>'{_watch,app}'=u."authRealm"::text AND NOT x.authorization_revoked
      AND x.source_type<>'code_changes' AND NOT x.target ? '_learning'
    ORDER BY x.id FOR UPDATE OF x
  LOOP
    token:=w.target#>>'{_watch,token}';
    UPDATE studio.studio_knowledge_watches SET enabled=false,authorization_revoked=true,
      target=jsonb_set(target,'{_watch}',(target->'_watch')-ARRAY['token','leaseUntil','quickTest']),
      last_error='The account that authorized this source lost access. Edit the source settings to authorize it again.'
    WHERE (location_id,id)=(w.location_id,w.id);
    PERFORM studio.studio_cancel_knowledge_source_intake(w.location_id,w.subject_id,
      ARRAY(SELECT id FROM studio.studio_knowledge_subject_sources WHERE (location_id,watch_id)=(w.location_id,w.id)),
      ARRAY(SELECT id FROM studio.studio_knowledge_source_imports(w.location_id,w.id)));
    UPDATE studio.studio_jobs SET status='cancelled',lease_owner=NULL,lease_token=NULL,lease_expires_at=NULL,
      finished_at=clock_timestamp(),updated_at=clock_timestamp(),last_error_code='knowledge_source_authority_revoked'
    WHERE location_id=w.location_id AND status IN ('queued','running')
      AND (kind='studio.knowledge_watch' AND idempotency_key='knowledge-watch:'||token
        OR kind='studio.knowledge_repository' AND payload->>'watchId'=w.id::text AND payload->>'token'=token);
  END LOOP;
END $$;

CREATE FUNCTION studio.studio_revoke_knowledge_watch_membership() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF TG_OP='DELETE' OR OLD.role='ADMIN' AND NEW.role<>'ADMIN' THEN
    PERFORM studio.studio_pause_member_knowledge_watches(OLD."locationId",OLD."userId");
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER studio_revoke_knowledge_watch_membership AFTER DELETE OR UPDATE OF role ON public."UserLocationRole"
  FOR EACH ROW EXECUTE FUNCTION studio.studio_revoke_knowledge_watch_membership();

CREATE FUNCTION studio.studio_revoke_disconnected_knowledge_watches() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM studio.studio_pause_member_knowledge_watches(OLD."A",OLD."B");
  RETURN NULL;
END $$;
CREATE TRIGGER studio_revoke_disconnected_knowledge_watches AFTER DELETE ON public."_LocationToUser"
  FOR EACH ROW EXECUTE FUNCTION studio.studio_revoke_disconnected_knowledge_watches();

ALTER FUNCTION studio.studio_knowledge_watch_command(text,text,text,uuid,text,jsonb)
  RENAME TO studio_knowledge_watch_command_before_recovery;

CREATE FUNCTION studio.studio_knowledge_watch_command(
  p_location text,p_app text,p_user text,p_request uuid,p_action text,p_input jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w studio.studio_knowledge_watches;
BEGIN
  IF p_action='update' THEN
    PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
    SELECT * INTO w FROM studio.studio_knowledge_watches
    WHERE (location_id,id,subject_id)=(p_location,(p_input->>'id')::uuid,(p_input->>'subjectId')::uuid) FOR UPDATE;
    IF w.source_type IN ('agent_conversations','repository_docs','code_changes')
      AND (w.target#>>'{_watch,actor}',w.target#>>'{_watch,app}') IS DISTINCT FROM (p_user,p_app) THEN
      RAISE EXCEPTION 'Only the original owner can authorize this Mac source' USING ERRCODE='KW009';
    END IF;
    IF w.authorization_revoked AND NOT EXISTS (
      SELECT FROM studio.studio_knowledge_commands WHERE (location_id,request_id)=(p_location,p_request)
    ) THEN
      UPDATE studio.studio_knowledge_watches SET authorization_revoked=false WHERE (location_id,id)=(w.location_id,w.id);
    END IF;
  END IF;
  RETURN studio.studio_knowledge_watch_command_before_recovery(p_location,p_app,p_user,p_request,p_action,p_input);
END $$;

REVOKE ALL ON FUNCTION studio.studio_pause_member_knowledge_watches(text,text),studio.studio_revoke_knowledge_watch_membership(),
  studio.studio_revoke_disconnected_knowledge_watches(),studio.studio_knowledge_watch_command_before_recovery(text,text,text,uuid,text,jsonb),
  studio.studio_knowledge_watch_command(text,text,text,uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_knowledge_watch_command(text,text,text,uuid,text,jsonb) TO service_role;

-- Source stops get a separate notice from the normal change summary. Keep only a fixed reason code and IDs.
CREATE TABLE studio.studio_knowledge_stop_notices (
  location_id text NOT NULL,
  job_id uuid NOT NULL,
  reason text NOT NULL,
  deliver_after timestamptz NOT NULL DEFAULT clock_timestamp(),
  delivered_at timestamptz,
  PRIMARY KEY(location_id,job_id),
  FOREIGN KEY(location_id,job_id) REFERENCES studio.studio_jobs(location_id,id) ON DELETE CASCADE
);
ALTER TABLE studio.studio_knowledge_stop_notices ENABLE ROW LEVEL SECURITY;
CREATE INDEX studio_knowledge_stop_notices_due ON studio.studio_knowledge_stop_notices(deliver_after) WHERE delivered_at IS NULL;
GRANT SELECT,UPDATE ON studio.studio_knowledge_stop_notices TO service_role;

CREATE FUNCTION studio.studio_queue_knowledge_stop_notice() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NEW.status='failed' AND NEW.kind='studio.knowledge_agent' AND (NEW.payload ? 'pasteSubmissionId'
    OR EXISTS (SELECT FROM studio.studio_knowledge_agent_intakes i WHERE (i.location_id,i.job_id)=(NEW.location_id,NEW.id)
      AND i.source_id IS NOT NULL)) THEN
    INSERT INTO studio.studio_knowledge_stop_notices(location_id,job_id,reason)
    VALUES(NEW.location_id,NEW.id,CASE WHEN NEW.last_error_code IN ('knowledge_budget_exhausted','knowledge_time_limit','knowledge_token_limit','knowledge_context_limit')
      THEN NEW.last_error_code ELSE 'knowledge_source_stopped' END)
    ON CONFLICT(location_id,job_id) DO UPDATE SET reason=excluded.reason
    WHERE studio_knowledge_stop_notices.delivered_at IS NULL;
  END IF;
  IF NEW.last_error_code='knowledge_erased' THEN
    DELETE FROM studio.studio_knowledge_stop_notices WHERE (location_id,job_id)=(NEW.location_id,NEW.id);
    DELETE FROM public."UserNotification" WHERE "locationId"=NEW.location_id
      AND type='studio_knowledge_stopped' AND payload->>'jobId'=NEW.id::text;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER studio_knowledge_stop_notice AFTER UPDATE OF status,last_error_code ON studio.studio_jobs
  FOR EACH ROW WHEN (NEW.kind='studio.knowledge_agent' AND (OLD.status IS DISTINCT FROM NEW.status
    OR NEW.last_error_code='knowledge_erased' AND OLD.last_error_code IS DISTINCT FROM NEW.last_error_code))
  EXECUTE FUNCTION studio.studio_queue_knowledge_stop_notice();
REVOKE ALL ON FUNCTION studio.studio_queue_knowledge_stop_notice() FROM PUBLIC,anon,authenticated,service_role;

-- Refresh the requester-owned job through the existing action without granting a new budget.
ALTER FUNCTION studio.studio_member_job_action(text,text,text,uuid,text) RENAME TO studio_member_job_action_before_recovery;
CREATE FUNCTION studio.studio_member_job_action(p_location_id text,p_actor_app text,p_clerk_user_id text,p_job_id uuid,p_action text)
RETURNS studio.studio_jobs LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j studio.studio_jobs;
BEGIN
  IF p_action='retry' THEN
    PERFORM studio.studio_lock_knowledge_actor(p_location_id,p_actor_app,p_clerk_user_id,false);
    SELECT * INTO j FROM studio.studio_jobs WHERE (location_id,id)=(p_location_id,p_job_id);
    IF j.kind='studio.knowledge_agent' AND (j.knowledge_ms_left=0 OR j.knowledge_tokens_left=0) THEN
      RAISE EXCEPTION 'This Knowledge run used its allowance' USING ERRCODE='KA012';
    END IF;
  END IF;
  RETURN studio.studio_member_job_action_before_recovery(p_location_id,p_actor_app,p_clerk_user_id,p_job_id,p_action);
END $$;
REVOKE ALL ON FUNCTION studio.studio_member_job_action_before_recovery(text,text,text,uuid,text),
  studio.studio_member_job_action(text,text,text,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_member_job_action(text,text,text,uuid,text) TO service_role;

CREATE FUNCTION studio.studio_paste_job_wait(p_location text,p_job uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT CASE
    WHEN NOT EXISTS (SELECT FROM studio.studio_location_members m
      WHERE (m.location_id,m.location_app,m.clerk_user_id)=(s.location_id,s.actor_app,s.actor_clerk_user_id)) THEN 'authority'
    WHEN studio.studio_pick_scoped_paste_device(s.location_id,s.actor_app,s.actor_clerk_user_id,s.subject_id) IS NOT NULL THEN 'ready'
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

-- A new allowance is a separate, idempotent authorization by the original requester.
-- Keep earlier lease usage, checkpoints and publication receipts on this job.
CREATE FUNCTION studio.studio_authorize_knowledge_paste_budget(p_location text,p_app text,p_user text,p_job uuid,p_request uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j studio.studio_jobs; r studio.studio_knowledge_paste_runs; command jsonb; receipt jsonb;
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,false);
  command:=jsonb_build_object('action','authorize_paste_budget','actor',p_user,'app',p_app,'jobId',p_job);
  receipt:=studio.studio_knowledge_request_replay(p_location,p_request,command);
  IF receipt IS NOT NULL THEN RETURN receipt; END IF;
  SELECT * INTO j FROM studio.studio_jobs WHERE (location_id,id)=(p_location,p_job) FOR UPDATE;
  IF NOT FOUND OR j.created_by_clerk_user_id IS DISTINCT FROM p_user OR NOT j.payload ? 'pasteSubmissionId' THEN
    RAISE EXCEPTION 'Only the paste requester can authorize another allowance' USING ERRCODE='42501';
  END IF;
  SELECT * INTO r FROM studio.studio_knowledge_paste_runs WHERE (location_id,job_id)=(p_location,p_job);
  IF NOT FOUND OR j.status<>'failed' OR NOT coalesce(j.knowledge_ms_left=0 OR j.knowledge_tokens_left=0,false)
    OR NOT studio.studio_knowledge_paste_version_active(p_location,r.version_id)
    OR NOT EXISTS (SELECT FROM studio.studio_knowledge_paste_units
      WHERE (location_id,version_id,ordinal)=(p_location,r.version_id,r.next_ordinal)) THEN
    RAISE EXCEPTION 'This paste is not waiting for a new allowance' USING ERRCODE='KA012';
  END IF;
  -- The next lease initializes the standard allowance. No provider or device is selected here.
  UPDATE studio.studio_jobs SET knowledge_ms_left=NULL,knowledge_tokens_left=NULL,
    payload=payload-'runBudget',last_error_code=NULL,last_error_message=NULL
  WHERE id=j.id;
  PERFORM studio.studio_member_job_action_before_recovery(p_location,p_app,p_user,p_job,'retry');
  receipt:=jsonb_build_object('jobId',p_job,'continuedFrom',r.next_ordinal,
    'previousRemainingMs',j.knowledge_ms_left,'previousRemainingTokens',j.knowledge_tokens_left);
  INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result)
  VALUES(p_location,p_request,command,receipt);
  RETURN receipt;
END $$;
REVOKE ALL ON FUNCTION studio.studio_authorize_knowledge_paste_budget(text,text,text,uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_authorize_knowledge_paste_budget(text,text,text,uuid,uuid) TO service_role;
