-- Phase 16 uses the existing watch and repository-job leases for one project source.
DROP TRIGGER studio_mark_stale_feature_cards ON studio.studio_knowledge_code_features;
UPDATE studio.studio_knowledge_watches
SET enabled=CASE WHEN source_type='code_changes' THEN false ELSE enabled END,
    target=jsonb_set(target,'{_watch}',coalesce(target->'_watch','{}')-'token'-'leaseUntil'-'quickTest')
WHERE source_type IN ('agent_conversations','code_changes');

ALTER TABLE studio.studio_jobs DROP CONSTRAINT studio_jobs_payload_check,
 ADD CONSTRAINT studio_jobs_payload_check CHECK (jsonb_typeof(payload)='object' AND octet_length(payload::text)<=CASE
   WHEN kind='studio.knowledge_repository' AND payload->>'knowledgeLocalProject'='true' THEN 320000
   WHEN kind='studio.knowledge_feature_card' THEN 64000 WHEN payload#>>'{snapshot,knowledgeConversationsVersion}'='1' THEN 450000 ELSE 65536 END),
 DROP CONSTRAINT studio_jobs_result_check,
 ADD CONSTRAINT studio_jobs_result_check CHECK (result IS NULL OR (jsonb_typeof(result)='object' AND octet_length(result::text)<=CASE
   WHEN kind='studio.knowledge_repository' AND payload->>'knowledgeLocalProject'='true' THEN 55000
   WHEN kind='studio.knowledge_feature_card' THEN 52000 WHEN jsonb_typeof(result->'turns')='array' AND jsonb_typeof(result->'positions')='object' THEN 650000
   WHEN result->>'codeChanges'='true' THEN 115000 ELSE 65536 END));

CREATE OR REPLACE FUNCTION studio.studio_knowledge_watch_command(
 p_location text,p_app text,p_user text,p_request uuid,p_action text,p_input jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w studio.studio_knowledge_watches%rowtype; command jsonb; result jsonb;
 cfg jsonb; state jsonb; src text; auth text; cadence integer; trust boolean; subject uuid;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
 command:=jsonb_build_object('actor',p_user,'app',p_app,'action','watch.'||p_action,'input',p_input);
 result:=studio.studio_knowledge_request_replay(p_location,p_request,command);
 IF result IS NOT NULL THEN RETURN result; END IF;
 IF p_action IN ('update','approval','enable','delete','run','quick_test') THEN
   SELECT * INTO w FROM studio.studio_knowledge_watches WHERE location_id=p_location AND id=(p_input->>'id')::uuid
     AND subject_id=(p_input->>'subjectId')::uuid FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Watch unavailable' USING ERRCODE='P0002'; END IF;
 END IF;
 IF w.source_type='code_changes' AND (p_action IN ('run','quick_test') OR (p_action='enable' AND p_input->>'enabled'='true')) THEN
   RAISE EXCEPTION 'Use the Local project source for coding knowledge' USING ERRCODE='22023';
 END IF;
 IF p_action IN ('create','update') THEN
   subject:=(p_input->>'subjectId')::uuid;
   src:=coalesce(p_input->>'sourceType',w.source_type);
   auth:=p_input->>'authority';
   cadence:=(p_input->>'cadenceHours')::integer;
   trust:=coalesce((p_input->>'trustAutoApply')::boolean,false);
   cfg:=p_input->'target';
   IF src IS NULL OR src NOT IN ('youtube_channel','web_page','web_section','rss','youtube_comments','repository_docs','agent_conversations','code_changes')
     OR auth IS NULL OR NOT auth=ANY(studio.studio_knowledge_authorities())
     OR (src='youtube_comments' AND auth<>'community') OR (src IN ('agent_conversations','code_changes') AND auth<>'internal') OR (src='repository_docs' AND auth<>'expert')
     OR cadence IS NULL OR cadence NOT IN (6,24,168)
     OR jsonb_typeof(cfg) IS DISTINCT FROM 'object' OR cfg ? '_watch' OR octet_length(cfg::text)>8192
   THEN RAISE EXCEPTION 'Invalid watch configuration' USING ERRCODE='22023'; END IF;
   IF src='code_changes' THEN
     RAISE EXCEPTION 'Use the Local project source for coding knowledge' USING ERRCODE='22023';
   END IF;
   IF src='agent_conversations' THEN
     IF jsonb_typeof(cfg->'agents') IS DISTINCT FROM 'array'
       OR NOT ((jsonb_typeof(cfg->'backfillDays')='number' AND cfg->>'backfillDays' IN ('7','30','90'))
         OR (jsonb_typeof(cfg->'backfillDays')='string' AND cfg->>'backfillDays'='all')) OR coalesce(cfg->>'repoPath','') !~ '^/[^[:cntrl:]]+$' OR length(cfg->>'repoPath')>1024
       OR cfg->>'repoPath' ~ '(^|/)\.\.(/|$)' OR (cfg ? 'includeCommits' AND jsonb_typeof(cfg->'includeCommits') IS DISTINCT FROM 'boolean')
       OR (cfg ? 'branch' AND (coalesce(cfg->>'branch','') !~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$'
          OR cfg->>'branch' ~ '(\.\.|//|/$|\.lock$)'))
       OR cfg-ARRAY['repoPath','agents','backfillDays','branch','includeCommits'] <> '{}'::jsonb
     THEN RAISE EXCEPTION 'Invalid conversation source configuration' USING ERRCODE='22023'; END IF;
     IF jsonb_array_length(cfg->'agents') NOT BETWEEN 1 AND 3 OR EXISTS (
       SELECT 1 FROM jsonb_array_elements_text(cfg->'agents') a WHERE a IS NULL OR a NOT IN ('claude_code','codex','t3_code'))
     THEN RAISE EXCEPTION 'Invalid conversation agents' USING ERRCODE='22023'; END IF;
     IF NOT EXISTS (SELECT 1 FROM studio.studio_devices d WHERE d.location_id=p_location AND d.app=p_app
       AND d.created_by=p_user AND d.revoked_at IS NULL AND d.report->>'knowledgeConversationsVersion'='1'
       AND (d.report->'knowledgeConversationCheckouts') ? (cfg->>'repoPath'))
     THEN RAISE EXCEPTION 'Checkout is not allowed on the authorizing Mac' USING ERRCODE='KW006'; END IF;
   END IF;
   IF cfg ? 'channelId' THEN
     PERFORM 1 FROM studio.studio_youtube_channels WHERE location_id=p_location AND channel_id=cfg->>'channelId' FOR SHARE;
     IF NOT FOUND THEN RAISE EXCEPTION 'Channel is not approved in this Location' USING ERRCODE='KW001'; END IF;
   END IF;
   IF src='youtube_channel' AND cfg->>'channelId' IS NULL THEN RAISE EXCEPTION 'Channel required' USING ERRCODE='22023'; END IF;
   state:=jsonb_build_object('actor',p_user,'app',p_app);
   IF p_action='create' THEN
     IF (SELECT count(*) FROM studio.studio_knowledge_watches WHERE location_id=p_location)>=100
     THEN RAISE EXCEPTION 'Location watch limit reached' USING ERRCODE='22023'; END IF;
     INSERT INTO studio.studio_knowledge_watches(location_id,subject_id,source_type,target,authority,cadence_hours,trust_auto_apply)
     VALUES(p_location,subject,src,cfg||jsonb_build_object('_watch',state),auth,cadence,trust) RETURNING * INTO w;
   ELSE
     IF w.source_type=src AND (w.target-'_watch'=cfg OR (src='agent_conversations' AND w.target-'_watch'-'branch'-'includeCommits'=cfg-'branch'-'includeCommits'))
       AND (src NOT IN ('agent_conversations','code_changes') OR (w.target#>>'{_watch,actor}'=p_user AND w.target#>>'{_watch,app}'=p_app)) THEN
       state:=((w.target->'_watch')-'token'-'leaseUntil')||state;
     END IF;
     IF w.source_type='code_changes' AND (src<>w.source_type OR w.target-'_watch'<>cfg
         OR w.target#>>'{_watch,actor}'<>p_user) THEN
       UPDATE studio.studio_knowledge_code_features SET removed=true WHERE location_id=p_location AND watch_id=w.id;
     END IF;
     UPDATE studio.studio_knowledge_watches SET source_type=src,target=cfg||jsonb_build_object('_watch',state),
       authority=auth,cadence_hours=cadence,trust_auto_apply=trust,next_run_at=clock_timestamp(),last_error=NULL,
       last_fingerprint=CASE WHEN state ? 'items' THEN last_fingerprint END
     WHERE location_id=p_location AND id=w.id RETURNING * INTO w;
   END IF;
 ELSIF p_action='approval' THEN
   IF jsonb_typeof(p_input->'trustAutoApply') IS DISTINCT FROM 'boolean' THEN
     RAISE EXCEPTION 'Approval mode required' USING ERRCODE='22023';
   END IF;
   UPDATE studio.studio_knowledge_watches SET trust_auto_apply=(p_input->>'trustAutoApply')::boolean
   WHERE location_id=p_location AND id=w.id;
 ELSIF p_action='enable' THEN
   IF jsonb_typeof(p_input->'enabled') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'Enabled flag required' USING ERRCODE='22023'; END IF;
   IF w.enabled IS DISTINCT FROM (p_input->>'enabled')::boolean THEN
     UPDATE studio.studio_knowledge_watches SET enabled=(p_input->>'enabled')::boolean,
      target=jsonb_set(target,'{_watch}',(target->'_watch')-'token'-'leaseUntil'),
      next_run_at=CASE WHEN (p_input->>'enabled')::boolean THEN clock_timestamp() ELSE next_run_at END
     WHERE location_id=p_location AND id=w.id RETURNING * INTO w;
   END IF;
 ELSIF p_action='delete' THEN
   DELETE FROM studio.studio_knowledge_watches WHERE location_id=p_location AND id=w.id;
 ELSIF p_action='quick_test' THEN
   IF w.source_type NOT IN ('agent_conversations','code_changes') THEN RAISE EXCEPTION 'Quick test requires a coding source' USING ERRCODE='22023'; END IF;
   IF NOT w.enabled THEN RAISE EXCEPTION 'Enable this watch before running it' USING ERRCODE='KW002'; END IF;
   IF coalesce((w.target#>>'{_watch,leaseUntil}')::timestamptz,'-infinity')>clock_timestamp() THEN
     RAISE EXCEPTION 'A check is already running' USING ERRCODE='KW007';
   END IF;
   UPDATE studio.studio_knowledge_watches SET target=jsonb_set(target,'{_watch,quickTest}','true'::jsonb)
   WHERE location_id=p_location AND id=w.id RETURNING * INTO w;
   PERFORM studio.studio_queue_knowledge_watch(w);
 ELSIF p_action='run' THEN
   IF NOT w.enabled THEN RAISE EXCEPTION 'Enable this watch before running it' USING ERRCODE='KW002'; END IF;
   IF coalesce((w.target#>>'{_watch,leaseUntil}')::timestamptz,'-infinity')<=clock_timestamp() THEN
     PERFORM studio.studio_queue_knowledge_watch(w);
   END IF;
 ELSE
   RAISE EXCEPTION 'Invalid watch action' USING ERRCODE='22023';
 END IF;
 result:=jsonb_build_object('id',w.id);
 INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result) VALUES(p_location,p_request,command,result);
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_watch_companion_job(
 p_location text,p_watch uuid,p_token uuid,p_worker_lease uuid,p_record uuid,p_url text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w studio.studio_knowledge_watches%rowtype; d studio.studio_devices%rowtype; j studio.studio_jobs%rowtype;
 key text; actor text; actor_app text;
BEGIN
 w:=studio.studio_lock_knowledge_watch(p_location,p_watch,p_token,p_worker_lease);
 IF w.id IS NULL OR p_worker_lease IS NULL THEN RETURN NULL; END IF;
 actor:=w.target#>>'{_watch,actor}'; actor_app:=w.target#>>'{_watch,app}';
 IF w.source_type NOT IN ('youtube_comments','repository_docs','agent_conversations','code_changes') THEN RAISE EXCEPTION 'Invalid companion watch' USING ERRCODE='22023'; END IF;
 key:='knowledge-watch-device:'||p_token||':'||coalesce(p_record::text,'repo');
 SELECT * INTO j FROM studio.studio_jobs WHERE location_id=p_location AND (idempotency_key=key
   OR id::text=w.target#>>ARRAY['_watch','deviceJobs',p_record::text]);
 IF FOUND THEN RETURN to_jsonb(j); END IF;
 IF w.source_type='youtube_comments' THEN
   -- The source-details request reuses the existing browser, comment batching and device approval path.
   SELECT * INTO j FROM studio.studio_jobs WHERE id=(studio.studio_request_source_details(
     p_location,actor_app,actor,p_record,p_url,p_url,md5(p_token::text||p_record::text)::uuid)->>'jobId')::uuid;
   -- An already-active Source Details request can be shared. Persist its ID for this check.
   UPDATE studio.studio_knowledge_watches SET target=jsonb_set(target,'{_watch,deviceJobs}',
      coalesce(target#>'{_watch,deviceJobs}','{}'::jsonb)||jsonb_build_object(p_record::text,j.id))
      WHERE location_id=p_location AND id=p_watch;
   RETURN to_jsonb(j);
 END IF;
 PERFORM studio.studio_lock_ai_manager(p_location,actor_app,actor);
 SELECT * INTO d FROM studio.studio_devices x WHERE x.location_id=p_location AND x.app=actor_app
   AND x.created_by=actor AND x.revoked_at IS NULL AND x.processing_enabled AND NOT x.paused
   AND x.report->>'knowledgeRepositoryVersion'='1' AND x.report->>'knowledgeRepositoryReady'='true'
   AND (w.source_type<>'agent_conversations' OR (x.report->>'knowledgeConversationsVersion'='1' AND x.report->>'knowledgeLocalProjectVersion'='1'
     AND (x.report->'knowledgeConversationCheckouts') ? (w.target->>'repoPath')))
   AND (w.source_type<>'code_changes' OR (x.report->>'knowledgeCodeVersion'='1'
     AND (x.report->'knowledgeConversationCheckouts') ? (w.target->>'repoPath')))
   AND x.report->'handlers' ? 'studio.knowledge_repository'
   AND x.seen_at>clock_timestamp()-interval '2 minutes'
   ORDER BY x.seen_at DESC LIMIT 1 FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'No ready repository companion' USING ERRCODE='KW004'; END IF;
 j:=studio.studio_enqueue_job(p_location,'studio.knowledge_repository',
   jsonb_build_object('watchId',p_watch,'token',p_token,'repoPath',w.target->'repoPath',
     'includeGlobs',w.target->'includeGlobs','items',coalesce(w.target#>'{_watch,items}','{}'),
     'cursor',w.target#>>'{_watch,cursor}','since',coalesce(w.target#>>'{_watch,repoSince}',w.last_checked_at::text)) ||
   CASE WHEN w.source_type='agent_conversations' THEN jsonb_build_object(
     'sourceType','agent_conversations','localProjectCollection',true,'agents',w.target->'agents','backfillDays',w.target->'backfillDays',
     'positions',CASE WHEN coalesce(w.target#>>'{_watch,quickTest}','')='true' THEN '{}'::jsonb ELSE coalesce(w.target#>'{_watch,frontier,0}','{}') END,
     'quickTest',coalesce(w.target#>>'{_watch,quickTest}','')='true',
     'progress',coalesce(w.target#>'{_watch,frontier,1}','null'::jsonb),
     'since',CASE WHEN w.target->>'backfillDays'='all' OR coalesce(w.target#>>'{_watch,quickTest}','')='true' THEN '1970-01-01T00:00:00.000Z'
       ELSE to_char((clock_timestamp()-make_interval(days=>(w.target->>'backfillDays')::integer)) AT TIME ZONE 'UTC',
       'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END)
   WHEN w.source_type='code_changes' THEN jsonb_build_object(
     'sourceType','code_changes','ref',w.target->'ref','backfill',w.target->'backfill',
     'positions',coalesce(w.target#>'{_watch,frontier,0}','{}'),
     'progress',w.target#>'{_watch,frontier,1}','cursor',w.target#>>'{_watch,frontier,2}',
     'snapshotCommit',w.target#>>'{_watch,frontier,3}','processed',w.target#>'{_watch,frontier,5}','changeOffset',w.target#>'{_watch,frontier,6}',
     'quickTest',coalesce(w.target#>>'{_watch,quickTest}','')='true')
   ELSE '{}'::jsonb END,key,actor,1);
 UPDATE studio.studio_jobs SET execution_target='device',device_id=d.id WHERE id=j.id RETURNING * INTO j;
 RETURN to_jsonb(j);
END $$;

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
           AND d.report->>'knowledgeConversationsVersion'='1' AND d.report->>'knowledgeLocalProjectVersion'='1'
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
       ELSIF j.payload->>'knowledgeLocalProject'='true' THEN
         IF d.report->>'knowledgeLocalProjectVersion' IS DISTINCT FROM '1'
           OR NOT coalesce((d.report->'knowledgeConversationCheckouts') ? (j.payload->>'repoPath'),false)
           OR coalesce(octet_length((p_body->'result')::text),0) NOT BETWEEN 1 AND 55000
           OR p_body#>>'{result,knowledgeLocalProject}' IS DISTINCT FROM 'true'
           OR jsonb_typeof(p_body#>'{result,items}') IS DISTINCT FROM 'array'
           OR jsonb_array_length(p_body#>'{result,items}')>24
           OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(j.payload#>'{route,candidates}') step
             WHERE step->>'kind'='device_'||(p_body#>>'{result,provider}')
               AND coalesce(step->>'model','native-default')=p_body#>>'{result,model}')
           OR (j.payload->>'phase'='compare' AND p_body#>>'{result,commit}' IS DISTINCT FROM j.payload->>'commit')
         THEN RAISE EXCEPTION 'Invalid Local project result' USING ERRCODE='22023'; END IF;
         RETURN to_jsonb(studio.studio_complete_job(j.id,p_body->>'workerId',(p_body->>'leaseToken')::uuid,p_body->'result'));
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

CREATE FUNCTION studio.studio_knowledge_local_project_job(
 p_location text,p_watch uuid,p_token uuid,p_worker_lease uuid,p_collection uuid,p_record uuid,p_extraction uuid,
 p_part text,p_turns jsonb,p_context jsonb,p_route jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w studio.studio_knowledge_watches%rowtype; j studio.studio_jobs%rowtype; source_job studio.studio_jobs%rowtype;
 r studio.studio_records%rowtype; d studio.studio_devices%rowtype; actor text; actor_app text; key text; route jsonb; body jsonb;
BEGIN
 w:=studio.studio_lock_knowledge_watch(p_location,p_watch,p_token,p_worker_lease);
 IF w.id IS NULL OR p_worker_lease IS NULL OR w.source_type<>'agent_conversations' THEN RETURN NULL; END IF;
 IF coalesce(p_part,'') !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'Invalid conversation part' USING ERRCODE='22023'; END IF;
 key:='knowledge-local-project:'||p_token||':'||p_part||CASE WHEN p_extraction IS NULL THEN ':extract' ELSE ':compare' END;
 SELECT * INTO j FROM studio.studio_jobs WHERE location_id=p_location AND idempotency_key=key;
 IF FOUND THEN RETURN jsonb_build_object('id',j.id,'status',j.status,'result',j.result); END IF;
 actor:=w.target#>>'{_watch,actor}'; actor_app:=w.target#>>'{_watch,app}';
 SELECT * INTO r FROM studio.studio_records WHERE location_id=p_location AND id=p_record AND kind='reference'
   AND NOT archived AND deleted_at IS NULL AND payload#>>'{knowledgeWatch,id}'=p_watch::text
   AND payload#>>'{knowledgeWatch,fingerprint}'=p_part FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Conversation evidence unavailable' USING ERRCODE='P0002'; END IF;
 SELECT * INTO source_job FROM studio.studio_jobs WHERE location_id=p_location AND id=coalesce(p_extraction,p_collection)
   AND kind='studio.knowledge_repository' AND status='succeeded' AND payload->>'watchId'=p_watch::text AND payload->>'token'=p_token::text
   AND CASE WHEN p_extraction IS NULL THEN payload->>'sourceType'='agent_conversations' AND payload->>'localProjectCollection'='true'
      ELSE payload->>'phase'='extract' AND payload->>'recordId'=p_record::text AND payload->>'version'=r.version::text END;
 IF NOT FOUND OR jsonb_typeof(p_context) IS DISTINCT FROM 'object' OR octet_length(p_context::text)>45000
   OR (p_extraction IS NULL AND (jsonb_typeof(p_turns) IS DISTINCT FROM 'array' OR jsonb_array_length(p_turns)>400
     OR octet_length(p_turns::text)>270000 OR NOT (source_job.result->'turns' @> p_turns)))
   OR studio.studio_valid_text_route(p_route) IS NOT TRUE
   OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_route->'candidates') x WHERE x->>'kind' NOT IN ('device_codex','device_claude'))
 THEN RAISE EXCEPTION 'Invalid Local project job' USING ERRCODE='22023'; END IF;
 SELECT x.* INTO d FROM jsonb_array_elements(p_route->'candidates') WITH ORDINALITY AS s(step,pos)
 JOIN studio.studio_devices x ON x.id::text=s.step->>'deviceId' AND x.location_id=p_location
 WHERE x.app=actor_app AND x.created_by=actor AND x.revoked_at IS NULL AND x.processing_enabled AND NOT x.paused
   AND x.seen_at>clock_timestamp()-interval '2 minutes' AND x.report->>'knowledgeLocalProjectVersion'='1'
   AND (x.report->'knowledgeConversationCheckouts') ? (w.target->>'repoPath')
   AND 'studio.text_run'=ANY(x.allowed_kinds)
   AND (CASE WHEN p_extraction IS NULL THEN x.id=source_job.device_id ELSE true END)
 ORDER BY s.pos LIMIT 1 FOR SHARE OF x;
 IF NOT FOUND THEN RAISE EXCEPTION 'No ready Local project companion' USING ERRCODE='KW004'; END IF;
 SELECT jsonb_build_object('candidates',jsonb_agg(step ORDER BY pos)) INTO route
 FROM jsonb_array_elements(p_route->'candidates') WITH ORDINALITY AS s(step,pos)
 WHERE step->>'deviceId'=d.id::text;
 body:=jsonb_build_object('watchId',p_watch,'token',p_token,'repoPath',w.target->>'repoPath',
   'branch',coalesce(w.target->>'branch',''),'includeCommits',coalesce(w.target->'includeCommits','false'),
   'agents',w.target->'agents','backfillDays',w.target->'backfillDays','sourceType','agent_conversations','knowledgeLocalProject',true,
   'context',p_context,'route',route,'recordId',r.id,'version',r.version) ||
 CASE WHEN p_extraction IS NULL THEN jsonb_build_object('phase','extract','turns',p_turns)
   ELSE jsonb_build_object('phase','compare','extractionId',p_extraction,'commit',source_job.result->>'commit',
     'candidates',coalesce((SELECT jsonb_agg(item ORDER BY pos)
       FROM jsonb_array_elements(source_job.result->'items') WITH ORDINALITY s(item,pos) WHERE item->>'action'<>'skip'),'[]')) END;
 j:=studio.studio_enqueue_job(p_location,'studio.knowledge_repository',body,key,actor,1);
 UPDATE studio.studio_jobs SET execution_target='device',device_id=d.id WHERE id=j.id;
 RETURN jsonb_build_object('id',j.id,'status',j.status);
END $$;

CREATE FUNCTION studio.studio_save_knowledge_local_project(
 p_location text,p_watch uuid,p_token uuid,p_worker_lease uuid,p_comparison uuid
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w studio.studio_knowledge_watches%rowtype; j studio.studio_jobs%rowtype; extraction studio.studio_jobs%rowtype;
 r studio.studio_records%rowtype; item jsonb; candidate jsonb; existing jsonb; actor text; app_name text; key text; mode text;
 u uuid; target uuid; pinned_version bigint; refs jsonb; citation jsonb;
BEGIN
 w:=studio.studio_lock_knowledge_watch(p_location,p_watch,p_token,p_worker_lease);
 IF w.id IS NULL OR p_worker_lease IS NULL OR w.source_type<>'agent_conversations' THEN RETURN false; END IF;
 SELECT * INTO j FROM studio.studio_jobs WHERE location_id=p_location AND id=p_comparison
   AND kind='studio.knowledge_repository' AND payload->>'phase'='compare' AND status='succeeded'
   AND payload->>'token'=p_token::text AND payload->>'watchId'=p_watch::text;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO extraction FROM studio.studio_jobs WHERE location_id=p_location AND id=(j.payload->>'extractionId')::uuid;
 SELECT * INTO r FROM studio.studio_records WHERE location_id=p_location AND id=(j.payload->>'recordId')::uuid
   AND NOT archived AND deleted_at IS NULL AND version=(j.payload->>'version')::bigint AND payload#>>'{knowledgeWatch,id}'=p_watch::text FOR SHARE;
 IF NOT FOUND THEN RETURN false; END IF;
 actor:=w.target#>>'{_watch,actor}'; app_name:=w.target#>>'{_watch,app}';
 PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0));
 INSERT INTO studio.studio_knowledge_sources(location_id,id,payload,total_units,covered_units)
 VALUES (p_location,r.id,jsonb_build_object('id',r.id,'title',r.title,'origin','local_project'),
    jsonb_array_length(extraction.payload->'turns'),0) ON CONFLICT(location_id,id) DO NOTHING;
 FOR item IN SELECT value FROM jsonb_array_elements(j.result->'items') LOOP
   mode:=CASE item->>'action' WHEN 'add' THEN 'add' WHEN 'update' THEN 'revise'
     WHEN 'confirm' THEN 'corroborate' WHEN 'contradict' THEN 'contradict' END;
   IF mode IS NULL THEN CONTINUE; END IF;
   SELECT value INTO candidate FROM jsonb_array_elements(j.payload->'candidates')
   WHERE value-ARRAY['action','reason','targetId','targetVersion']=item-ARRAY['action','reason','targetId','targetVersion'] LIMIT 1;
   IF NOT FOUND THEN RAISE EXCEPTION 'Comparison changed the evidence' USING ERRCODE='22023'; END IF;
   IF jsonb_typeof(item->'message') IS DISTINCT FROM 'number' OR NOT (item->>'message' ~ '^[0-9]{1,3}$') THEN
     RAISE EXCEPTION 'Invalid conversation citation' USING ERRCODE='22023';
   END IF;
   citation:=extraction.payload->'turns'->((item->>'message')::integer);
   IF citation IS NULL OR position((item->>'quote') IN (citation->>'text'))=0
     OR citation->>'conversation' IS DISTINCT FROM item->>'conversation' OR citation->>'timestamp' IS DISTINCT FROM item->>'timestamp'
     OR (item->>'kind' IN ('decision','owner_quote') AND citation->>'role' IS DISTINCT FROM 'user')
     OR (item->>'kind'='owner_quote' AND item->>'quote' IS DISTINCT FROM item->>'statement')
     OR (item->>'kind'='behaviour' AND coalesce(item->>'code','') !~ '^[^:]+:[1-9][0-9]{0,5}$')
   THEN RAISE EXCEPTION 'Unsupported conversation evidence' USING ERRCODE='22023'; END IF;
   target:=(item->>'targetId')::uuid; pinned_version:=(item->>'targetVersion')::bigint;
   key:='local-project:'||p_watch||':'||md5((item->>'conversation')||':'||(item->>'timestamp')||':'||(item->>'statement')||':'||coalesce(target::text,''));
   IF mode<>'add' THEN
     SELECT value INTO existing FROM jsonb_array_elements(j.payload#>'{context,current}')
       WHERE value->>'id'=target::text AND value->>'version'=pinned_version::text;
     IF NOT FOUND THEN RAISE EXCEPTION 'Comparison target unavailable' USING ERRCODE='22023'; END IF;
     IF NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_insights WHERE location_id=p_location
       AND id=target AND subject_id=w.subject_id AND status='approved' AND version=pinned_version) THEN
       CONTINUE;
     END IF;
   ELSIF EXISTS (SELECT 1 FROM studio.studio_knowledge_insights i WHERE i.location_id=p_location AND i.subject_id=w.subject_id
     AND i.status='approved' AND lower(i.statement)=lower(item->>'statement')) OR EXISTS (
       SELECT 1 FROM studio.studio_knowledge_updates v WHERE v.location_id=p_location AND v.subject_id=w.subject_id
       AND v.status='proposed' AND v.idempotency_key<>key AND lower(v.proposed_statement)=lower(item->>'statement')) THEN CONTINUE;
   END IF;
   refs:=jsonb_build_array(jsonb_build_object('authority',w.authority,'watchId',p_watch,'sourceId',r.id,
     'citation',jsonb_strip_nulls(jsonb_build_object('source_version',r.version,'quote',item->>'quote',
       'conversationId',item->>'conversation','conversationAt',item->>'timestamp','speaker',item->>'speaker',
       'pathLine',item->>'code','commit',CASE WHEN item->>'code' IS NOT NULL THEN j.result->>'commit' END))));
   INSERT INTO studio.studio_knowledge_updates(location_id,subject_id,action,target_insight_id,target_version,
     proposed_statement,proposed_kind,proposed_lens,proposed_topic_path,evidence_refs,reasoning,authority,produced_by_job_id,model,idempotency_key)
   VALUES (p_location,w.subject_id,mode,target,pinned_version,item->>'statement',
     CASE WHEN item->>'kind'='open_item' THEN 'question' ELSE 'claim' END,item->>'lens',item->'topic',
     refs,item->>'reason',w.authority,j.id,j.result->>'model',key)
   ON CONFLICT(location_id,idempotency_key) DO NOTHING RETURNING id INTO u;
   IF w.trust_auto_apply AND mode<>'contradict' AND w.target#>>'{_watch,quickTest}' IS DISTINCT FROM 'true' THEN
     IF u IS NULL THEN
       SELECT id INTO u FROM studio.studio_knowledge_updates WHERE location_id=p_location AND idempotency_key=key
         AND status='proposed' AND action=mode AND target_insight_id IS NOT DISTINCT FROM target
         AND target_version IS NOT DISTINCT FROM pinned_version;
     END IF;
     IF u IS NOT NULL THEN PERFORM studio.studio_apply_knowledge_update(p_location,app_name,actor,u,u,'auto','{}'); END IF;
   END IF;
 END LOOP;
 RETURN true;
END $$;

REVOKE ALL ON FUNCTION studio.studio_knowledge_local_project_job(text,uuid,uuid,uuid,uuid,uuid,uuid,text,jsonb,jsonb,jsonb),
 studio.studio_save_knowledge_local_project(text,uuid,uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.studio_knowledge_local_project_job(text,uuid,uuid,uuid,uuid,uuid,uuid,text,jsonb,jsonb,jsonb),
 studio.studio_save_knowledge_local_project(text,uuid,uuid,uuid,uuid) TO service_role;
