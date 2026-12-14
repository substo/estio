-- Publish each finished pass through the existing intake, then return the same
-- logical job to the device queue in that transaction. Usage and proposal
-- receipts keep their job and lease identities across passes.
CREATE FUNCTION studio.studio_continue_project_learning(j studio.studio_jobs,i studio.studio_knowledge_agent_intakes,saved jsonb)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE mark jsonb:=i.project_overview; reason text; pass integer:=coalesce((j.payload->>'projectPass')::integer,0)+1;
  pending boolean; progressed boolean;
BEGIN
 pending:=coalesce((mark->>'remaining')::integer>0 OR mark->>'historyPending'='true'
   OR mark->>'exchangesPending'='true' OR mark->>'metadataPending'='true',false);
 progressed:=i.project_progress<>'{}' OR
   (mark ? 'history' AND mark->'history' IS DISTINCT FROM saved->'projectHistory') OR
   (mark ? 'metadata' AND mark->'metadata' IS DISTINCT FROM saved->'projectMetadata') OR
   (mark ? 'conversationFingerprint' AND mark->'conversationFingerprint' IS DISTINCT FROM saved->'conversationFingerprint') OR
   (j.payload ? 'projectTopic' AND (mark->'exchanges' IS DISTINCT FROM saved->'exchanges'
     OR mark->'exchangeIndex' IS DISTINCT FROM saved->'exchangeIndex'));
 IF pending THEN
   IF (mark->>'remaining')::integer=0 AND mark->>'historyPending'='false'
      AND mark->>'exchangesPending' IS DISTINCT FROM 'true' AND mark->>'conversationState'='unavailable' THEN
     reason:='metadata_unavailable';
   ELSIF NOT progressed THEN reason:='no_progress';
   ELSIF pass>=256 THEN reason:='pass_limit';
   ELSIF EXISTS (SELECT FROM studio.studio_jobs q WHERE q.id=j.id AND
     (q.knowledge_ms_left=0 OR q.knowledge_tokens_left=0)) THEN reason:='allowance';
   ELSE
     UPDATE studio.studio_jobs SET status='queued',lease_token=NULL,finished_at=NULL,attempts=0,
       run_after=clock_timestamp(),updated_at=clock_timestamp(),
       payload=(payload-'runBudget')||jsonb_build_object('projectRunCommit',i.project_commit,'projectPass',pass),
       result=result||jsonb_build_object('passes',pass)
     WHERE id=j.id;
     RETURN;
   END IF;
 ELSIF mark->>'awaitingReply'='true' THEN reason:='awaiting_reply';
 ELSIF mark->>'conversationState'='limited' THEN reason:='recent_index_limit';
 END IF;
 UPDATE studio.studio_jobs SET result=result||jsonb_strip_nulls(jsonb_build_object('passes',pass,'projectStop',reason)) WHERE id=j.id;
END $$;
REVOKE ALL ON FUNCTION studio.studio_continue_project_learning(studio.studio_jobs,studio.studio_knowledge_agent_intakes,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;

DO $migration$
DECLARE def text; patched text;
BEGIN
 def:=pg_get_functiondef('studio.studio_knowledge_agent_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
 patched:=replace(def,$old$AND studio.studio_knowledge_project_current(studio_jobs,d)$old$,
   $new$AND p_body->>'knowledgeProjectContinuationVersion'='1' AND d.report->>'knowledgeProjectContinuationVersion'='1'
           AND studio.studio_knowledge_project_current(studio_jobs,d)$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing project continuation claim fence'; END IF;
 def:=patched;
 patched:=replace(def,$old$THEN '{"knowledgeProjectOverviewVersion":1}'::jsonb$old$,
   $new$THEN '{"knowledgeProjectOverviewVersion":1,"knowledgeProjectContinuationVersion":1}'::jsonb$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing project continuation lease stamp'; END IF;
 def:=patched;
 patched:=replace(def,$old$OR d.report->>'knowledgeProjectOverviewVersion' IS DISTINCT FROM '1'$old$,
   $new$OR d.report->>'knowledgeProjectOverviewVersion' IS DISTINCT FROM '1'
         OR d.report->>'knowledgeProjectContinuationVersion' IS DISTINCT FROM '1'
         OR j.route->>'knowledgeProjectContinuationVersion' IS DISTINCT FROM '1'$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing project continuation lease fence'; END IF;
 def:=patched;
 patched:=replace(def,$old$ORDER BY created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED;$old$,
   $new$ORDER BY CASE WHEN payload ? 'projectPass' THEN 1 ELSE 0 END,created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED;$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing active work priority'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_knowledge_project_tool(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)'::regprocedure);
 patched:=replace(def,$old$OR i.project_commit IS NOT NULL AND i.project_commit<>commit$old$,
   $new$OR i.project_commit IS NOT NULL AND i.project_commit<>commit
       OR j.payload ? 'projectRunCommit' AND j.payload->>'projectRunCommit'<>commit$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing continued run commit fence'; END IF;
 def:=patched;
 patched:=replace(def,$old$'projectHistory',saved->'projectHistory',$old$,
   $new$'projectHistory',saved->'projectHistory','projectMetadata',saved->'projectMetadata',$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing metadata cursor read'; END IF;
 def:=patched;
 patched:=replace(def,$old$IF a ? 'dependencies' AND$old$,
   $new$IF a ? 'metadata' AND (j.payload ? 'projectTopic' OR a->>'metadataPending' IS DISTINCT FROM 'true'
      OR coalesce(a#>>'{metadata,fingerprint}','') !~ '^[a-f0-9]{64}$'
      OR coalesce(a#>>'{metadata,nextOffset}','') !~ '^[0-9]{1,3}$'
      OR (a#>>'{metadata,nextOffset}')::int NOT BETWEEN 1 AND 240) THEN
     RAISE EXCEPTION 'Invalid project metadata position' USING ERRCODE='KA004';
   END IF;
   IF a ? 'dependencies' AND$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing metadata cursor validation'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_finish_project_overview(studio.studio_jobs,studio.studio_knowledge_agent_intakes,jsonb)'::regprocedure);
 patched:=replace(def,$old$'history','selection','exchanges','exchangeIndex'$old$,$new$'history','selection','exchanges','exchangeIndex','metadata'$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing internal metadata cursor boundary'; END IF;
 def:=patched;
 patched:=replace(def,$old$IF topic THEN
     next_cursor:=$old$,
   $new$IF NOT topic AND mark ? 'metadata' THEN
     next_cursor:=next_cursor||jsonb_build_object('projectMetadata',mark->'metadata');
   ELSIF NOT topic AND mark->>'metadataPending'='false' THEN
     next_cursor:=next_cursor-'projectMetadata';
   END IF;
   IF topic THEN
     next_cursor:=$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing metadata cursor publication'; END IF;
 def:=patched;
 patched:=replace(def,$old$ END IF;
 RETURN true;
END$old$,
   $new$ END IF;
 IF j.route->>'knowledgeProjectContinuationVersion'='1' THEN
   PERFORM studio.studio_continue_project_learning(j,i,saved);
 END IF;
 RETURN true;
END$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing project continuation after checkpoint'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_start_knowledge_learn_project(text,text,text,uuid,uuid,jsonb,uuid)'::regprocedure);
 patched:=replace(def,$old$ELSIF d.report->>'knowledgeProjectOverviewVersion'$old$,
   $new$ELSIF EXISTS (SELECT FROM studio.studio_jobs j WHERE j.location_id=p_location AND j.kind='studio.knowledge_agent'
     AND j.status IN ('queued','running') AND j.payload->'projectAccess'=grant_data AND NOT j.payload ? 'projectTopic') THEN
   response:=jsonb_build_object('outcome','busy');
 ELSIF d.report->>'knowledgeProjectContinuationVersion' IS DISTINCT FROM '1' OR d.report->>'knowledgeProjectOverviewVersion'$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing overview start fence'; END IF;
 def:=patched;
 patched:=replace(def,$old$'projectHistory','projectTopics'$old$,$new$'projectHistory','projectTopics','projectMetadata'$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing metadata scope reset'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_start_knowledge_project_topic(text,text,text,uuid,uuid,uuid,uuid)'::regprocedure);
 patched:=replace(def,$old$IF g#>>'{policy,localOnly}'='true' THEN RETURN '{"outcome":"local_only"}'; END IF;$old$,
   $new$IF g#>>'{policy,localOnly}'='true' THEN RETURN '{"outcome":"local_only"}'; END IF;
 IF d.report->>'knowledgeProjectContinuationVersion' IS DISTINCT FROM '1' THEN RETURN '{"outcome":"unavailable"}'; END IF;$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing topic continuation start fence'; END IF;
 EXECUTE patched;
END $migration$;

-- A requester can cancel the current lease as well as a queued pass. The
-- running-to-cancelled transition settles only that lease's allowance.
DO $migration$
DECLARE def text; patched text;
BEGIN
 def:=pg_get_functiondef('studio.studio_member_job_action_before_recovery(text,text,text,uuid,text)'::regprocedure);
 patched:=replace(def,$old$p_action = 'cancel' and v_job.status = 'queued'$old$,
   $new$p_action = 'cancel' and (v_job.status = 'queued' or
      v_job.status = 'running' and v_job.kind='studio.knowledge_agent' and v_job.payload ? 'projectAccess'
      and v_job.created_by_clerk_user_id=p_clerk_user_id)$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing project cancel transition'; END IF;
 def:=patched;
 patched:=replace(def,$old$set status='cancelled', finished_at=$old$,
   $new$set status='cancelled', lease_owner=NULL,lease_token=NULL,lease_expires_at=NULL,finished_at=$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing cancelled project lease release'; END IF;
 EXECUTE patched;
END $migration$;

CREATE FUNCTION studio.studio_project_learning_status(p_location text,p_app text,p_user text,p_job uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j studio.studio_jobs; d studio.studio_devices; totals jsonb; mark jsonb; reason text;
BEGIN
 SELECT * INTO j FROM studio.studio_jobs WHERE (location_id,id,created_by_clerk_user_id)=(p_location,p_job,p_user)
   AND kind='studio.knowledge_agent' AND payload#>>'{projectAccess,app}'=p_app;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO d FROM studio.studio_devices WHERE id=j.device_id;
 IF NOT studio.studio_knowledge_project_current(j,d) THEN
   RETURN jsonb_build_object('state','stopped','reason','scope_changed','proposed',0,'applied',0);
 END IF;
 SELECT jsonb_build_object('proposed',count(*) FILTER (WHERE c.status='pending'),
   'applied',count(*) FILTER (WHERE c.status='applied'),
   'firstUpdateId',min(c.id::text) FILTER (WHERE c.status='pending')) INTO totals
 FROM studio.studio_knowledge_changes c WHERE c.location_id=j.location_id
   AND c.receipt->>'sourceIntakeJobId'=j.id::text AND c.receipt->>'projectRegistration'=j.payload#>>'{projectAccess,registration}';
 mark:=j.result->'projectOverview';
 reason:=CASE WHEN j.status='cancelled' THEN 'cancelled'
   WHEN j.status IN ('failed','dead') THEN coalesce(j.last_error_code,'failed')
   WHEN j.status='queued' AND NOT coalesce(d.processing_enabled AND NOT d.paused AND 'studio.text_run'=ANY(d.allowed_kinds),false) THEN 'device_wait'
   WHEN j.status='queued' AND d.report ? 'knowledgeBackgroundWait' THEN 'resources_wait'
   WHEN j.status='queued' AND studio.studio_knowledge_project_route(d,j.payload->'projectAccess')->'candidates'='[]' THEN 'provider_wait'
   WHEN j.status='succeeded' THEN j.result->>'projectStop' END;
 RETURN totals||jsonb_strip_nulls(jsonb_build_object(
   'state',CASE WHEN j.status IN ('queued','running') THEN 'preparing'
       WHEN j.status='succeeded' THEN CASE WHEN (totals->>'proposed')::integer>0 THEN 'ready' ELSE 'none' END
       ELSE 'stopped' END,
   'reason',reason,'passes',coalesce(j.result->'passes','0'::jsonb),'progress',mark,'provider',j.result->>'provider'));
END $$;
REVOKE ALL ON FUNCTION studio.studio_project_learning_status(text,text,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_project_learning_status(text,text,text,uuid) TO service_role;

-- The existing overview chat stays keyed to the same job. Count only live
-- proposals and applications from this run, including earlier passes.
DO $migration$
DECLARE def text; patched text;
BEGIN
 def:=pg_get_functiondef('studio.studio_read_knowledge_answer_before_turns(text,text,text,uuid)'::regprocedure);
 patched:=replace(def,$old$subject uuid; reply text;$old$,$new$subject uuid; reply text; project jsonb;$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing overview reader state'; END IF;
 def:=patched;
 patched:=replace(def,$old$ IF j.status IN ('queued','running') THEN$old$,
   $new$ IF j.payload ? 'projectAccess' THEN
   project:=studio.studio_project_learning_status(p_location,p_app,p_user,p_job);
   RETURN project||jsonb_strip_nulls(jsonb_build_object(
     'status',CASE project->>'state' WHEN 'preparing' THEN 'working' WHEN 'stopped' THEN 'failed' ELSE 'done' END,
     'reply',CASE WHEN j.status='succeeded' AND project->>'reason' IS DISTINCT FROM 'scope_changed' THEN j.result->>'reply' END));
 END IF;
 IF j.status IN ('queued','running') THEN$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing overview continuation reader'; END IF;
 EXECUTE patched;
END $migration$;
