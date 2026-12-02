BEGIN;

ALTER TABLE studio.studio_knowledge_watches DROP CONSTRAINT studio_knowledge_watches_source_type_check;
ALTER TABLE studio.studio_knowledge_watches ADD CONSTRAINT studio_knowledge_watches_source_type_check
 CHECK (source_type IN ('youtube_channel','web_page','web_section','rss','youtube_comments','repository_docs','agent_conversations','code_changes')) NOT VALID;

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
     IF coalesce(cfg->>'repoPath','') !~ '^/[^[:cntrl:]]+$' OR length(cfg->>'repoPath')>1024
       OR cfg->>'repoPath' ~ '(^|/)\.\.(/|$)'
       OR coalesce(cfg->>'ref','') !~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$'
       OR cfg->>'ref' ~ '(\.\.|//|/$|\.lock$)'
       OR NOT coalesce((jsonb_typeof(cfg->'backfill')='number' AND cfg->>'backfill' ~ '^[0-9]{1,4}$'
           AND (cfg->>'backfill')::numeric BETWEEN 1 AND 5000)
         OR cfg->'backfill'='"all"'::jsonb,false)
       OR cfg-ARRAY['repoPath','ref','backfill']<>'{}'::jsonb
     THEN RAISE EXCEPTION 'Invalid code source configuration' USING ERRCODE='22023'; END IF;
     IF NOT EXISTS (SELECT 1 FROM studio.studio_devices d WHERE d.location_id=p_location AND d.app=p_app
       AND d.created_by=p_user AND d.revoked_at IS NULL AND d.report->>'knowledgeCodeVersion'='1'
       AND (d.report->'knowledgeConversationCheckouts') ? (cfg->>'repoPath'))
     THEN RAISE EXCEPTION 'Checkout is not allowed on the authorizing Mac' USING ERRCODE='KW006'; END IF;
   END IF;
   IF src='agent_conversations' THEN
     IF jsonb_typeof(cfg->'agents') IS DISTINCT FROM 'array'
       OR NOT ((jsonb_typeof(cfg->'backfillDays')='number' AND cfg->>'backfillDays' IN ('7','30','90'))
         OR (jsonb_typeof(cfg->'backfillDays')='string' AND cfg->>'backfillDays'='all')) OR coalesce(cfg->>'repoPath','') !~ '^/[^[:cntrl:]]+$' OR length(cfg->>'repoPath')>1024
       OR cfg->>'repoPath' ~ '(^|/)\.\.(/|$)' OR cfg - 'repoPath' - 'agents' - 'backfillDays' <> '{}'::jsonb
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
     IF w.source_type=src AND w.target-'_watch'=cfg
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

CREATE OR REPLACE FUNCTION studio.studio_record_knowledge_watch_check(
 p_location text,p_watch uuid,p_token uuid,p_worker_lease uuid,p_fingerprint text,p_error text,p_cursor text DEFAULT NULL,p_frontier jsonb DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w studio.studio_knowledge_watches%rowtype; state jsonb; failures integer; changed boolean; quick boolean; chained uuid; next_job uuid;
BEGIN
 -- Even a revoked original actor may have a failed scheduled check recorded. No content write is allowed on that path.
 BEGIN
   w:=studio.studio_lock_knowledge_watch(p_location,p_watch,p_token,p_worker_lease);
 EXCEPTION WHEN insufficient_privilege THEN
   IF p_error IS NULL THEN RAISE; END IF;
   SELECT * INTO w FROM studio.studio_knowledge_watches WHERE location_id=p_location AND id=p_watch AND enabled
     AND target#>>'{_watch,token}'=p_token::text AND (target#>>'{_watch,leaseUntil}')::timestamptz>clock_timestamp()
     AND EXISTS(SELECT 1 FROM studio.studio_jobs WHERE location_id=p_location AND kind='studio.knowledge_watch'
       AND idempotency_key='knowledge-watch:'||p_token AND status='running'
       AND lease_token=p_worker_lease AND lease_expires_at>clock_timestamp()) FOR UPDATE;
 END;
 IF w.id IS NULL OR p_worker_lease IS NULL THEN RETURN '{"accepted":false}'::jsonb; END IF;
 IF p_error IS NULL AND (p_fingerprint IS NULL OR p_fingerprint !~ '^[a-f0-9]{64}$') THEN
   RAISE EXCEPTION 'Invalid fingerprint' USING ERRCODE='22023';
 END IF;
 quick:=coalesce(w.target#>>'{_watch,quickTest}'='true',false);
 failures:=CASE WHEN p_error IS NULL THEN 0 ELSE least(8,coalesce((w.target#>>'{_watch,failures}')::integer,0)+1) END;
 changed:=p_error IS NULL AND p_fingerprint IS DISTINCT FROM w.last_fingerprint;
 state:=((w.target->'_watch')-'token'-'leaseUntil'-'quickTest')||jsonb_build_object('failures',failures);
 IF p_cursor IS NOT NULL THEN
   state:=state||jsonb_build_object('cursor',left(p_cursor,2048));
   IF w.source_type='repository_docs' THEN
     state:=CASE WHEN p_cursor='' THEN state-'repoSince'
       ELSE state||jsonb_build_object('repoSince',coalesce(state->>'repoSince',w.last_checked_at::text,'initial')) END;
   END IF;
 END IF;
 IF p_frontier IS NOT NULL THEN
   IF jsonb_typeof(p_frontier)<>'array' OR jsonb_array_length(p_frontier)>200 OR octet_length(p_frontier::text)>450000 THEN
     RAISE EXCEPTION 'Invalid crawl frontier' USING ERRCODE='22023';
   END IF;
   state:=state||jsonb_build_object('frontier',p_frontier);
 END IF;
 UPDATE studio.studio_knowledge_watches SET
   target=jsonb_set(target,'{_watch}',state),last_checked_at=clock_timestamp(),
   last_fingerprint=CASE WHEN changed THEN p_fingerprint ELSE last_fingerprint END,last_error=left(p_error,300),
   next_run_at=CASE WHEN quick THEN next_run_at ELSE clock_timestamp()+CASE
     WHEN source_type IN ('agent_conversations','code_changes') AND p_cursor='more' AND failures=0 THEN interval '45 seconds'
     WHEN failures=0 AND source_type='repository_docs' AND coalesce(p_cursor,'')<>'' THEN interval '5 minutes'
     WHEN failures=0 THEN make_interval(hours=>cadence_hours)
     ELSE make_interval(mins=>least(cadence_hours*60,5*(1<<(failures-1)))) END END
 WHERE location_id=p_location AND id=p_watch;
 -- A conversation backlog chains the next batch after a short spacing instead of waiting for the 5-minute sweep.
 -- One watch has at most one queued or running check: the new check carries a fresh token and lease, and starts no earlier than 45 seconds from now.
 IF NOT quick AND failures=0 AND w.source_type IN ('agent_conversations','code_changes') AND p_cursor='more' THEN
   SELECT * INTO w FROM studio.studio_knowledge_watches WHERE location_id=p_location AND id=p_watch;
   next_job:=studio.studio_queue_knowledge_watch(w);
   UPDATE studio.studio_jobs SET run_after=clock_timestamp()+interval '45 seconds' WHERE id=next_job AND status='queued';
   chained:=next_job;
 END IF;
 RETURN jsonb_build_object('accepted',true,'changed',changed)||CASE WHEN chained IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('chained',true) END;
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
   AND (w.source_type<>'agent_conversations' OR (x.report->>'knowledgeConversationsVersion'='1'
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
     'sourceType','agent_conversations','agents',w.target->'agents','backfillDays',w.target->'backfillDays',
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
       ELSIF octet_length((p_body->'result')::text)<=30000 AND (
         (w.source_type='repository_docs' AND jsonb_typeof(p_body#>'{result,repositoryFiles}')='array') OR
         (w.source_type='agent_conversations' AND d.report->>'knowledgeConversationsVersion'='1'
           AND (d.report->'knowledgeConversationCheckouts') ? (j.payload->>'repoPath')
           AND jsonb_typeof(p_body#>'{result,turns}')='array' AND jsonb_typeof(p_body#>'{result,positions}')='object')
       ) THEN
         RETURN to_jsonb(studio.studio_complete_job(j.id,p_body->>'workerId',(p_body->>'leaseToken')::uuid,p_body->'result'));
       END IF;
       RAISE EXCEPTION 'Invalid repository result' USING ERRCODE='22023';
     END IF;
   END IF;
 END IF;
 RETURN studio.studio_source_details_device_command(p_token_hash,p_app,p_operation,p_body,p_estio_authorized_by,p_observed);
END $$;


-- The current map is independently useful while the Curator waits for review.
CREATE TABLE studio.studio_knowledge_code_features (
 location_id text NOT NULL,
 watch_id uuid NOT NULL,
 feature_key text NOT NULL,
 feature jsonb NOT NULL,
 commit_sha text NOT NULL,
 committed_at timestamptz NOT NULL,
 removed boolean NOT NULL DEFAULT false,
 PRIMARY KEY (location_id,watch_id,feature_key),
 FOREIGN KEY (location_id,watch_id) REFERENCES studio.studio_knowledge_watches(location_id,id) ON DELETE CASCADE
);

CREATE TABLE studio.studio_knowledge_code_commits (
 location_id text NOT NULL,
 watch_id uuid NOT NULL,
 commit_sha text NOT NULL,
 committed_at timestamptz NOT NULL,
 change jsonb NOT NULL,
 PRIMARY KEY (location_id,watch_id,commit_sha),
 FOREIGN KEY (location_id,watch_id) REFERENCES studio.studio_knowledge_watches(location_id,id) ON DELETE CASCADE
);

CREATE FUNCTION studio.studio_record_knowledge_code_batch(
 p_location text,p_watch uuid,p_token uuid,p_worker_lease uuid,p_device_job uuid
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w studio.studio_knowledge_watches%rowtype; batch jsonb; affected uuid[];
BEGIN
 w:=studio.studio_lock_knowledge_watch(p_location,p_watch,p_token,p_worker_lease);
 IF w.id IS NULL OR p_worker_lease IS NULL OR w.source_type<>'code_changes' THEN RETURN false; END IF;
 SELECT result INTO batch FROM studio.studio_jobs WHERE location_id=p_location AND id=p_device_job
   AND kind='studio.knowledge_repository' AND execution_target='device' AND status='succeeded'
   AND payload->>'watchId'=p_watch::text AND payload->>'token'=p_token::text
   AND payload->>'sourceType'='code_changes' AND result->>'ref'=w.target->>'ref';
 IF NOT FOUND THEN RETURN false; END IF;

 INSERT INTO studio.studio_knowledge_code_commits(location_id,watch_id,commit_sha,committed_at,change)
 SELECT p_location,p_watch,c->>'sha',(c->>'at')::timestamptz,c
 FROM jsonb_array_elements(batch->'changes') c
 ON CONFLICT(location_id,watch_id,commit_sha) DO NOTHING;

 INSERT INTO studio.studio_knowledge_code_features(location_id,watch_id,feature_key,feature,commit_sha,committed_at)
 SELECT p_location,p_watch,f->>'key', f-'digest',batch->>'commit',(batch->>'committedAt')::timestamptz
 FROM jsonb_array_elements(batch->'features') f
 ON CONFLICT(location_id,watch_id,feature_key) DO UPDATE SET
   feature=CASE WHEN studio_knowledge_code_features.commit_sha=excluded.commit_sha
     THEN studio_knowledge_code_features.feature
     ELSE jsonb_set(excluded.feature,'{history}',coalesce((
       SELECT jsonb_agg(entry ORDER BY entry->>'at' DESC,entry->>'sha') FROM (
         SELECT entry FROM (
           SELECT DISTINCT ON (entry->>'sha') entry
           FROM jsonb_array_elements(coalesce(excluded.feature->'history','[]')||coalesce(studio_knowledge_code_features.feature->'history','[]'))
             WITH ORDINALITY AS h(entry,ord)
           ORDER BY entry->>'sha',ord
         ) unique_commits ORDER BY entry->>'at' DESC,entry->>'sha' LIMIT 12
       ) recent
     ),'[]'::jsonb)) END,
   commit_sha=excluded.commit_sha,committed_at=excluded.committed_at,removed=false;

 UPDATE studio.studio_knowledge_code_features SET removed=true,commit_sha=batch->>'commit',committed_at=(batch->>'committedAt')::timestamptz
 WHERE location_id=p_location AND watch_id=p_watch AND feature_key IN (SELECT jsonb_array_elements_text(batch->'removed'));
 SELECT array_agg(DISTINCT i.topic_id) INTO affected
 FROM studio.studio_knowledge_code_freshness c
 JOIN studio.studio_knowledge_insights i ON i.location_id=c.location_id AND i.id=c.insight_id
 WHERE c.location_id=p_location AND c.watch_id=p_watch AND c.state IN ('stale','removed')
   AND i.status='approved'
   AND (c.feature_key IN (SELECT f->>'key' FROM jsonb_array_elements(batch->'features') f)
     OR c.feature_key IN (SELECT jsonb_array_elements_text(batch->'removed')));
 IF affected IS NOT NULL THEN PERFORM studio.studio_mark_knowledge_briefs_stale(p_location,affected); END IF;

 IF batch->>'more'='false' AND w.target#>>'{_watch,quickTest}' IS DISTINCT FROM 'true' THEN
   UPDATE studio.studio_knowledge_code_features SET commit_sha=batch->>'commit',committed_at=(batch->>'committedAt')::timestamptz
     WHERE location_id=p_location AND watch_id=p_watch AND NOT removed AND commit_sha<>batch->>'commit';
 END IF;
 RETURN true;
END $$;

-- Match the immutable provenance of applied evidence against the current map. A later
-- corroboration can restore verification without deleting the original citation.
CREATE VIEW studio.studio_knowledge_code_freshness AS
 SELECT e.location_id,e.insight_id,e.id AS evidence_id,f.watch_id,
   e.payload#>>'{code,key}' AS feature_key,
   CASE WHEN f.feature_key IS NULL OR f.removed THEN 'removed'
        WHEN NOT (f.feature->'files' @> (e.payload#>'{code,anchors}')) THEN 'stale'
        ELSE 'verified' END AS state,
   CASE WHEN f.feature->'files' @> (e.payload#>'{code,anchors}') AND NOT f.removed
     THEN f.commit_sha ELSE e.payload#>>'{code,commit}' END AS commit_sha,
   CASE WHEN f.feature->'files' @> (e.payload#>'{code,anchors}') AND NOT f.removed
     THEN f.committed_at ELSE (e.payload#>>'{code,committedAt}')::timestamptz END AS committed_at
 FROM studio.studio_knowledge_evidence e
 LEFT JOIN studio.studio_knowledge_code_features f ON f.location_id=e.location_id
   AND f.watch_id::text=e.payload#>>'{code,watchId}' AND f.feature_key=e.payload#>>'{code,key}'
 WHERE e.payload ? 'code';

CREATE FUNCTION studio.studio_stamp_code_evidence() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE meta jsonb; origin_watch text;
BEGIN
 SELECT payload->'importEvidence',payload#>>'{knowledgeWatch,id}' INTO meta,origin_watch
 FROM studio.studio_records WHERE location_id=NEW.location_id AND id=NEW.source_id;
 IF meta->>'sourceType'='repository_docs' OR EXISTS (
   SELECT 1 FROM studio.studio_knowledge_watches w WHERE w.location_id=NEW.location_id
     AND w.id::text=origin_watch AND w.source_type='repository_docs'
 ) THEN
   NEW.payload:=NEW.payload||'{"unverified_by_code":true}';
 END IF;
 IF meta->>'sourceType'='code_changes' THEN
   IF NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_code_features f WHERE f.location_id=NEW.location_id
     AND f.watch_id::text=origin_watch AND f.feature_key=meta#>>'{code,key}' AND NOT f.removed
     AND f.feature->'files' @> (meta#>'{code,anchors}')) THEN
     RAISE EXCEPTION 'Code evidence changed. Review the current proposal.' USING ERRCODE='40001';
   END IF;
   NEW.payload:=NEW.payload||jsonb_build_object('code',(meta->'code')||jsonb_build_object('watchId',origin_watch));
 END IF;
 RETURN NEW;
END $$;

CREATE TRIGGER studio_stamp_code_evidence BEFORE INSERT ON studio.studio_knowledge_evidence
FOR EACH ROW EXECUTE FUNCTION studio.studio_stamp_code_evidence();

ALTER FUNCTION studio.studio_build_knowledge_snapshot(text,uuid,bigint,text,text,integer,integer,text)
 RENAME TO studio_build_knowledge_snapshot_before_code;
CREATE FUNCTION studio.studio_build_knowledge_snapshot(p_location_id text,p_source_id uuid,p_expected_version bigint,p_mode text,
 p_input_id text,p_start_unit integer,p_unit_count integer,p_focus text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE snapshot jsonb; src text; meta jsonb; origin_watch text; prior jsonb;
BEGIN
 snapshot:=studio.studio_build_knowledge_snapshot_before_code(p_location_id,p_source_id,p_expected_version,p_mode,p_input_id,p_start_unit,p_unit_count,p_focus);
 IF snapshot->>'mode'='outline' AND snapshot->>'evidenceVersion'='2' AND snapshot->>'curationVersion'='1' THEN
   SELECT payload#>>'{importEvidence,sourceType}',payload#>'{importEvidence,code}',payload#>>'{knowledgeWatch,id}' INTO src,meta,origin_watch FROM studio.studio_records
     WHERE location_id=p_location_id AND id=p_source_id AND payload ? 'knowledgeWatch';
   IF src='code_changes' THEN
     SELECT coalesce(jsonb_agg(to_jsonb(k)),'[]') INTO prior FROM (
       SELECT DISTINCT i.id,left(i.statement,420) AS statement,i.lens
       FROM studio.studio_knowledge_code_freshness c JOIN studio.studio_knowledge_insights i
         ON i.location_id=c.location_id AND i.id=c.insight_id
       WHERE c.location_id=p_location_id AND c.watch_id::text=origin_watch AND c.feature_key=meta->>'key' AND i.status='approved'
         AND NOT studio.studio_knowledge_code_current(i.location_id,i.id)
       ORDER BY i.id LIMIT 12
     ) k;
     RETURN snapshot||jsonb_build_object('knowledgeCodeVersion',1,'staleCodeTakeaways',prior);
   END IF;
   IF src='repository_docs' OR EXISTS (
     SELECT 1 FROM studio.studio_records r JOIN studio.studio_knowledge_watches w
       ON w.location_id=r.location_id AND w.id::text=r.payload#>>'{knowledgeWatch,id}'
     WHERE r.location_id=p_location_id AND r.id=p_source_id AND w.source_type='repository_docs'
   ) THEN RETURN snapshot||'{"knowledgeDocsHint":true}'; END IF;
 END IF;
 RETURN snapshot;
END $$;

CREATE FUNCTION studio.studio_stamp_code_prompt() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF NEW.workflow='knowledge_extract' AND NEW.snapshot->>'knowledgeCodeVersion'='1' THEN
   NEW.prompt_version:='studio.knowledge-code.v1';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER studio_text_prompt_version_zzz_code BEFORE INSERT ON studio.studio_idea_reviews
FOR EACH ROW EXECUTE FUNCTION studio.studio_stamp_code_prompt();

ALTER FUNCTION studio.studio_pick_text_device(text,text,text,text,jsonb,jsonb,text,uuid)
 RENAME TO studio_pick_text_device_before_code;
CREATE FUNCTION studio.studio_pick_text_device(p_location text,p_app text,p_user text,p_workflow text,p_command jsonb,p_snapshot jsonb,p_provider text,p_device uuid)
RETURNS studio.studio_devices LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT d.* FROM studio.studio_pick_text_device_before_code(p_location,p_app,p_user,p_workflow,p_command,p_snapshot,p_provider,p_device) d
 WHERE (p_snapshot->>'knowledgeCodeVersion' IS DISTINCT FROM '1' OR d.report->>'knowledgeCodeVersion'='1')
   AND (p_snapshot->>'pageKnowledgeVersion' IS DISTINCT FROM '1' OR d.report->>'knowledgeCodeVersion'='1')
$$;

REVOKE ALL ON FUNCTION studio.studio_record_knowledge_code_batch(text,uuid,uuid,uuid,uuid),
 studio.studio_stamp_code_evidence(),studio.studio_stamp_code_prompt(),
 studio.studio_pick_text_device(text,text,text,text,jsonb,jsonb,text,uuid),
 studio.studio_build_knowledge_snapshot(text,uuid,bigint,text,text,integer,integer,text) FROM PUBLIC;
REVOKE ALL ON TABLE studio.studio_knowledge_code_features,studio.studio_knowledge_code_freshness,studio.studio_knowledge_code_commits FROM PUBLIC;
GRANT SELECT ON TABLE studio.studio_knowledge_code_features,studio.studio_knowledge_code_freshness,studio.studio_knowledge_code_commits TO service_role;
GRANT EXECUTE ON FUNCTION studio.studio_record_knowledge_code_batch(text,uuid,uuid,uuid,uuid) TO service_role;

CREATE OR REPLACE FUNCTION studio.studio_stamp_knowledge_consumer_prompt() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF NEW.snapshot->>'knowledgeChatVersion'='1' THEN
   IF (NEW.snapshot#>>'{operation,round}'='1' AND EXISTS (
       SELECT 1 FROM studio.studio_knowledge_watches w WHERE w.location_id=NEW.location_id
         AND w.subject_id::text=NEW.snapshot#>>'{knowledgeSetup,subjectId}' AND w.source_type='code_changes'))
     OR EXISTS (SELECT 1 FROM studio.studio_idea_reviews r WHERE r.location_id=NEW.location_id
       AND r.snapshot#>>'{operation,turnId}'=NEW.snapshot#>>'{operation,turnId}'
       AND r.snapshot#>>'{operation,round}'='1' AND r.prompt_version='studio.agent.v8') THEN
     NEW.snapshot:=NEW.snapshot||'{"pageKnowledgeVersion":1}';
     NEW.prompt_version:='studio.agent.v8';
   ELSE NEW.prompt_version:='studio.agent.v7'; END IF;
 ELSIF NEW.snapshot->>'knowledgeConsumerVersion'='1' THEN NEW.prompt_version:='studio.agent.v5';
 ELSIF NEW.snapshot ? 'ourBusiness' OR NEW.snapshot->>'researchScope'='internal_and_web' THEN
   NEW.prompt_version:=CASE NEW.prompt_version
      WHEN 'studio.creation.v1' THEN 'studio.creation.v2'
      WHEN 'studio.idea-review.v2' THEN 'studio.idea-review.v3'
      WHEN 'studio.script-brief.v2' THEN 'studio.script-brief.v3'
      ELSE NEW.prompt_version END;
 END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_agent_record_step(p_location text,p_app text,p_actor text,p_turn uuid,p_round integer,p_review uuid,p_observation jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE t studio.studio_agent_turns%rowtype; run studio.studio_idea_reviews%rowtype;
BEGIN
  PERFORM studio.studio_lock_location_member(p_location,p_app,p_actor);
  SELECT * INTO t FROM studio.studio_agent_turns WHERE id=p_turn AND location_id=p_location AND actor_app=p_app AND created_by_clerk_user_id=p_actor FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Message unavailable' USING ERRCODE='40001'; END IF;
  IF t.status<>'running' OR jsonb_array_length(t.rounds)>=p_round THEN RETURN to_jsonb(t); END IF;
  IF p_round NOT BETWEEN 1 AND 4 OR jsonb_array_length(t.rounds)<>p_round-1 THEN RAISE EXCEPTION 'Round out of order' USING ERRCODE='40001'; END IF;
  SELECT * INTO run FROM studio.studio_idea_reviews WHERE id=p_review AND location_id=p_location AND actor_app=p_app AND created_by_clerk_user_id=p_actor
    AND workflow='script_brief' AND prompt_version IN ('studio.agent.v1','studio.agent.v2','studio.agent.v3','studio.agent.v4','studio.agent.v5','studio.agent.v6','studio.agent.v7','studio.agent.v8') AND snapshot#>>'{operation,turnId}'=p_turn::text
    AND snapshot#>>'{operation,round}'=p_round::text AND result IS NOT NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Round result unavailable' USING ERRCODE='40001'; END IF;
  IF run.result->>'step'='tool' THEN
    IF p_observation IS NULL OR jsonb_typeof(p_observation)<>'object' OR octet_length(p_observation::text)>5000 OR p_round>=4 THEN
      RAISE EXCEPTION 'Invalid tool observation' USING ERRCODE='22023';
    END IF;
    UPDATE studio.studio_agent_turns SET updated_at=clock_timestamp(),
      rounds=rounds||jsonb_build_array(jsonb_build_object('round',p_round,'reviewId',p_review,'tool',run.result->'tool','observation',p_observation))
      WHERE id=t.id RETURNING * INTO t;
  ELSIF p_observation->>'lengthRevision'='true' THEN
    -- The reply missed the requested length by a meaningful margin: keep the turn running and ask once more with the measured gap.
    IF jsonb_typeof(p_observation)<>'object' OR octet_length(p_observation::text)>5000 OR p_round>3 THEN
      RAISE EXCEPTION 'Invalid length revision' USING ERRCODE='22023';
    END IF;
    UPDATE studio.studio_agent_turns SET updated_at=clock_timestamp(),
      rounds=rounds||jsonb_build_array(jsonb_build_object('round',p_round,'reviewId',p_review,'tool',NULL,'observation',p_observation))
      WHERE id=t.id RETURNING * INTO t;
  ELSE
    UPDATE studio.studio_agent_turns SET status='done',updated_at=clock_timestamp(),
      rounds=rounds||jsonb_build_array(jsonb_build_object('round',p_round,'reviewId',p_review,'tool',NULL,'observation',NULL)),
      result=run.result-'step'-'tool' WHERE id=t.id RETURNING * INTO t;
  END IF;
  RETURN to_jsonb(t);
END;
$$;

CREATE OR REPLACE FUNCTION studio.studio_apply_knowledge_setup(p_location text,p_app text,p_user text,p_request uuid,p_subject uuid,p_turn uuid,p_index integer,p_undo boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE root studio.studio_knowledge_topics%rowtype; command jsonb; result jsonb; proposal jsonb; plan jsonb;
 topic_name text; created_topic_id uuid; created jsonb:='[]'; old_plan jsonb; child jsonb;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
 command:=jsonb_build_object('actor',p_user,'app',p_app,'action','discovery.setup','subject',p_subject,'turn',p_turn,'index',p_index,'undo',p_undo);
 result:=studio.studio_knowledge_request_replay(p_location,p_request,command);
 IF result IS NOT NULL THEN RETURN result; END IF;
 SELECT * INTO root FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=p_subject AND subject_id=id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Subject unavailable' USING ERRCODE='P0002'; END IF;
 SELECT t.result->'proposals'->p_index INTO proposal FROM studio.studio_agent_turns t
 JOIN studio.studio_idea_reviews r ON r.location_id=t.location_id AND r.id=(t.rounds#>>'{0,reviewId}')::uuid
 WHERE t.location_id=p_location AND t.record_id=p_subject AND t.id=p_turn AND t.status='done'
   AND t.actor_app=p_app AND t.created_by_clerk_user_id=p_user AND p_index=0
   AND r.snapshot#>>'{knowledgeSetup,subjectId}'=p_subject::text AND r.prompt_version IN ('studio.agent.v5','studio.agent.v6','studio.agent.v7','studio.agent.v8');
 IF proposal->>'stage' IS DISTINCT FROM 'Concept' THEN RAISE EXCEPTION 'Setup proposal unavailable' USING ERRCODE='P0002'; END IF;
 IF p_undo THEN
   IF root.setup_application->>'turnId' IS DISTINCT FROM p_turn::text THEN
     RAISE EXCEPTION 'This setup changed' USING ERRCODE='40001';
   END IF;
   plan:=root.setup_application->'plan';
   IF root.payload#>'{subject,lenses}' IS DISTINCT FROM plan->'lenses' OR
      root.payload#>'{subject,goal}' IS DISTINCT FROM plan->'goal' THEN
     RAISE EXCEPTION 'This setup changed' USING ERRCODE='40001';
   END IF;
   FOR child IN SELECT value FROM jsonb_array_elements(root.setup_application->'created') LOOP
     created_topic_id:=(child->>'id')::uuid;
     PERFORM 1 FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=created_topic_id AND parent_id=p_subject
       AND payload->>'name'=child->>'name' FOR UPDATE;
     IF NOT FOUND OR EXISTS (SELECT 1 FROM studio.studio_knowledge_topics WHERE location_id=p_location AND parent_id=created_topic_id)
       OR EXISTS (SELECT 1 FROM studio.studio_knowledge_insights WHERE location_id=p_location AND topic_id=created_topic_id)
       OR EXISTS (SELECT 1 FROM studio.studio_knowledge_updates WHERE location_id=p_location AND topic_id=created_topic_id)
       OR EXISTS (SELECT 1 FROM studio.studio_knowledge_briefs WHERE location_id=p_location AND topic_id=created_topic_id) THEN
       RAISE EXCEPTION 'A proposed topic has since changed or gained Knowledge' USING ERRCODE='40001';
     END IF;
     DELETE FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=created_topic_id;
   END LOOP;
   old_plan:=root.setup_application->'previous';
   UPDATE studio.studio_knowledge_topics SET setup_application=NULL,
     payload=jsonb_set(payload,'{subject}',((payload->'subject')-'goal'::text)||old_plan)
   WHERE location_id=p_location AND id=p_subject;
 ELSE
   IF root.setup_application IS NOT NULL THEN RAISE EXCEPTION 'Undo the current setup first' USING ERRCODE='40001'; END IF;
   plan:=(proposal->>'text')::jsonb;
   IF jsonb_typeof(plan) IS DISTINCT FROM 'object' OR (plan-ARRAY['goal','lenses','topics'])<>'{}'::jsonb
      OR jsonb_typeof(plan->'goal') IS DISTINCT FROM 'string' OR char_length(btrim(plan->>'goal')) NOT BETWEEN 1 AND 400
      OR jsonb_typeof(plan->'lenses') IS DISTINCT FROM 'array' OR jsonb_array_length(plan->'lenses') NOT BETWEEN 1 AND 8
      OR NOT to_jsonb(studio.studio_knowledge_lenses()) @> (plan->'lenses')
      OR jsonb_typeof(plan->'topics') IS DISTINCT FROM 'array' OR jsonb_array_length(plan->'topics') NOT BETWEEN 1 AND 5
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(plan->'topics') x WHERE jsonb_typeof(x)<>'string')
   THEN RAISE EXCEPTION 'Invalid subject plan' USING ERRCODE='22023'; END IF;
   FOR topic_name IN SELECT value FROM jsonb_array_elements_text(plan->'topics') LOOP
     IF EXISTS (SELECT 1 FROM studio.studio_knowledge_topics WHERE location_id=p_location AND parent_id=p_subject
      AND studio.studio_knowledge_topic_key(payload->>'name')=studio.studio_knowledge_topic_key(topic_name)) THEN CONTINUE; END IF;
     created_topic_id:=studio.studio_knowledge_child_topic(p_location,p_subject,p_subject,topic_name,p_app,p_user);
     created:=created||jsonb_build_array(jsonb_build_object('id',created_topic_id,'name',btrim(topic_name)));
   END LOOP;
   UPDATE studio.studio_knowledge_topics SET setup_application=jsonb_build_object(
     'turnId',p_turn,'plan',plan,'created',created,'previous',jsonb_strip_nulls(jsonb_build_object(
       'lenses',payload#>'{subject,lenses}','goal',payload#>'{subject,goal}'))),
     payload=jsonb_set(payload,'{subject}',(payload->'subject')||jsonb_build_object('goal',plan->'goal','lenses',plan->'lenses'))
   WHERE location_id=p_location AND id=p_subject;
 END IF;
 PERFORM studio.studio_mark_knowledge_briefs_stale(p_location,ARRAY[p_subject]);
 result:=jsonb_build_object('turnId',CASE WHEN p_undo THEN NULL ELSE p_turn END);
 INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result) VALUES(p_location,p_request,command,result);
 RETURN result;
END $$;

ALTER FUNCTION studio.studio_validate_text_run_result(text,jsonb,jsonb) RENAME TO studio_validate_text_before_code;
CREATE FUNCTION studio.studio_validate_text_run_result(p_workflow text,p_result jsonb,snapshot jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE tool jsonb;
BEGIN
 IF snapshot->>'pageKnowledgeVersion'='1' AND p_result->>'step'='tool' THEN
   tool:=p_result->'tool';
   IF NOT tool ? 'route' THEN RAISE EXCEPTION 'Missing route field' USING ERRCODE='22023'; END IF;
   IF tool->>'name'='read_page_knowledge' THEN
     IF length(coalesce(tool->>'route','')) NOT BETWEEN 1 AND 204
       OR translate(regexp_replace(tool->>'route','^(page|api):',''),'[]','') !~ '^[A-Za-z0-9_./-]+$'
       OR EXISTS (SELECT 1 FROM jsonb_each(tool-ARRAY['name','route']) a WHERE a.value<>'null'::jsonb) THEN
       RAISE EXCEPTION 'Invalid page knowledge route' USING ERRCODE='22023';
     END IF;
     tool:=jsonb_set(tool,'{name}','"read_stage"');
   ELSIF tool->>'route' IS NOT NULL THEN
     RAISE EXCEPTION 'Unexpected route field' USING ERRCODE='22023';
   END IF;
   p_result:=jsonb_set(p_result,'{tool}',tool-'route');
 END IF;
 PERFORM studio.studio_validate_text_before_code(p_workflow,p_result,snapshot);
END $$;
REVOKE ALL ON FUNCTION studio.studio_validate_text_run_result(text,jsonb,jsonb) FROM PUBLIC;


CREATE FUNCTION studio.studio_knowledge_code_current(p_location text,p_insight uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_code_freshness c
   WHERE c.location_id=p_location AND c.insight_id=p_insight)
 OR EXISTS (SELECT 1 FROM studio.studio_knowledge_code_freshness c
   WHERE c.location_id=p_location AND c.insight_id=p_insight AND c.state='verified')
$$;
REVOKE ALL ON FUNCTION studio.studio_knowledge_code_current(text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.studio_knowledge_code_current(text,uuid) TO service_role;

-- Supabase denies the migration role SET pg_trgm.similarity_threshold here, so compare similarity explicitly.
DO $migration$
DECLARE ext text;
BEGIN
 SELECT n.nspname INTO STRICT ext FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace WHERE e.extname='pg_trgm';
 EXECUTE format($definition$
 CREATE OR REPLACE FUNCTION studio.studio_search_knowledge(p_location text,p_query text,p_subject uuid,p_lens text)
 RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $fn$
 WITH query AS (SELECT plainto_tsquery('pg_catalog.english',left(p_query,120)) AS q, left(p_query,120) AS phrase),
 matches AS MATERIALIZED (
   SELECT i.*, ts_rank(i.statement_search,q,32)+%1$I.similarity(i.statement,phrase) AS rank
   FROM studio.studio_knowledge_insights i CROSS JOIN query
   WHERE i.location_id=p_location AND i.status='approved' AND i.superseded_by IS NULL
     AND studio.studio_knowledge_code_current(p_location,i.id)
     AND (p_subject IS NULL OR i.subject_id=p_subject) AND (p_lens IS NULL OR i.lens=p_lens)
     AND (i.statement_search @@ q OR %1$I.similarity(i.statement,phrase)>=0.25)
   ORDER BY rank DESC,i.id LIMIT 40
 ), layers AS (
   SELECT t.id,coalesce(t.subject_id,t.id) AS subject, left(t.payload->>'name',120) AS name,
     left(b.headline,120) AS headline,left(b.summary,600) AS summary,b.stale,
     (CASE WHEN t.id=p_subject THEN 10 ELSE 0 END + ts_rank(to_tsvector('pg_catalog.english',t.payload->>'name'),q)
      + %1$I.similarity(t.payload->>'name',phrase) + coalesce((SELECT max(m.rank) FROM matches m WHERE m.topic_id=t.id OR m.subject_id=t.id),0)) AS rank
   FROM studio.studio_knowledge_topics t JOIN studio.studio_knowledge_briefs b ON b.location_id=t.location_id AND b.topic_id=t.id CROSS JOIN query
   WHERE t.location_id=p_location AND (p_subject IS NULL OR ((t.id=p_subject OR t.subject_id=p_subject) AND EXISTS (
       SELECT 1 FROM studio.studio_knowledge_topics root WHERE root.location_id=p_location AND root.id=p_subject AND root.payload ? 'subject')))
     AND NOT EXISTS (SELECT 1 FROM unnest(b.cited_insight_ids) cid WHERE NOT studio.studio_knowledge_code_current(p_location,cid))
     AND (b.headline<>'' OR b.summary<>'')
     AND (t.id=p_subject OR to_tsvector('pg_catalog.english',t.payload->>'name') @@ q OR %1$I.similarity(t.payload->>'name',phrase)>=0.25
       OR EXISTS (SELECT 1 FROM matches m WHERE m.topic_id=t.id OR m.subject_id=t.id))
   ORDER BY rank DESC,t.id LIMIT 2
 ), cited AS (
   SELECT m.id,m.rank,left(m.statement,280) AS statement,m.subject_id,m.topic_id,m.lens,m.authority,e.*,
     (e.unverified_by_code OR coalesce(m.authority,'') NOT IN ('official','internal') AND NOT EXISTS (
       SELECT 1 FROM studio.studio_knowledge_evidence x WHERE x.location_id=p_location AND x.insight_id=m.id AND x.authority IN ('official','internal')
     ) AND (m.payload->>'unverified'='true' OR m.payload#>>'{curation,basis}'='speaker_claim' OR m.payload->>'kind'='claim' OR EXISTS (
       SELECT 1 FROM studio.studio_knowledge_evidence x WHERE x.location_id=p_location AND x.insight_id=m.id AND x.payload->>'basis'='speaker_claim'
     ))) IS TRUE AS unverified,
     coalesce((SELECT jsonb_agg(x.item) FROM (
       SELECT jsonb_build_object('name',left(n.name,100),'role',l.role) AS item
       FROM studio.studio_knowledge_insight_entities l JOIN studio.studio_knowledge_entities n
         ON n.location_id=l.location_id AND n.id=l.entity_id
       WHERE l.location_id=p_location AND l.insight_id=m.id ORDER BY l.role,n.id LIMIT 3
     ) x),'[]') AS entities
   FROM matches m CROSS JOIN LATERAL (
     SELECT x.id AS evidence_id,s.id AS source_id,
       (coalesce(x.payload->>'unverified_by_code'='true',false) OR EXISTS (
         SELECT 1 FROM studio.studio_knowledge_watches w WHERE w.location_id=x.location_id
           AND w.source_type='repository_docs' AND w.id::text=s.payload#>>'{knowledgeWatch,id}')) AS unverified_by_code,left(s.title,140) AS title,left(x.payload->>'quote',450) AS quote,
       CASE WHEN x.payload->>'start_sec' ~ '^[0-9]{1,9}(\.[0-9]{1,6})?$' THEN (x.payload->>'start_sec')::numeric END AS at
     FROM studio.studio_knowledge_evidence x JOIN studio.studio_records s
       ON s.location_id=x.location_id AND s.id=x.source_id AND s.kind='reference' AND NOT s.archived
     WHERE x.location_id=p_location AND x.insight_id=m.id AND nullif(btrim(x.payload->>'quote'),'') IS NOT NULL
       AND x.payload->>'source_version'=s.version::text
       AND (NOT x.payload ? 'code' OR EXISTS (
         SELECT 1 FROM studio.studio_knowledge_code_freshness f WHERE f.location_id=p_location AND f.evidence_id=x.id AND f.state='verified'))
     ORDER BY CASE x.authority WHEN 'internal' THEN 0 WHEN 'official' THEN 1 WHEN 'expert' THEN 2 ELSE 3 END,x.id LIMIT 1
   ) e ORDER BY m.rank DESC,m.id LIMIT 6
 )
 SELECT jsonb_build_object('layers',coalesce((SELECT jsonb_agg(to_jsonb(l)-'rank' ORDER BY l.rank DESC,l.id) FROM layers l),'[]'),
   'takeaways',coalesce((SELECT jsonb_agg(to_jsonb(c)-'rank' ORDER BY c.rank DESC,c.id) FROM cited c),'[]'));
 $fn$;
 $definition$,ext);
END $migration$;


CREATE OR REPLACE FUNCTION studio.studio_knowledge_synthesis_snapshot(p_location text,p_topic uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path TO '' AS $$
 WITH RECURSIVE descendants AS (
   SELECT id,parent_id,NULL::uuid AS child_id FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=p_topic
   UNION ALL
   SELECT t.id,t.parent_id,coalesce(d.child_id,t.id) FROM studio.studio_knowledge_topics t JOIN descendants d ON t.parent_id=d.id
    WHERE t.location_id=p_location
 ), auto_approved AS (
   SELECT DISTINCT CASE WHEN u.action='corroborate' THEN u.target_insight_id
     ELSE (u.decision->>'newInsightId')::uuid END AS insight_id
   FROM studio.studio_knowledge_updates u
   JOIN studio.studio_knowledge_topics t ON t.location_id=u.location_id AND t.id=p_topic
     AND u.subject_id=coalesce(t.subject_id,t.id)
   WHERE u.location_id=p_location AND u.status='auto_applied' AND u.undone_at IS NULL
     AND u.action IN ('add','corroborate','revise')
     AND jsonb_array_length(u.decision->'evidenceIds')>0
 ), ranked AS (
   SELECT i.id,i.statement,i.lens,coalesce(i.payload->>'kind','claim') AS kind,i.authority,
     e.evidence_count,e.source_count,
     (coalesce(i.authority,'') NOT IN ('official','internal') AND NOT e.confirmed
       AND (i.payload->>'unverified'='true' OR i.payload#>>'{curation,basis}'='speaker_claim' OR e.speaker_claim OR i.payload->>'kind'='claim')) IS TRUE AS unverified,
     row_number() OVER (ORDER BY (a.insight_id IS NOT NULL) DESC,e.source_count DESC,
       e.evidence_count DESC,i.valid_from DESC NULLS LAST,i.payload->>'created_at' DESC NULLS LAST,i.id) AS rank
   FROM studio.studio_knowledge_insights i
   LEFT JOIN auto_approved a ON a.insight_id=i.id
   CROSS JOIN LATERAL (
     SELECT count(*) AS evidence_count,count(DISTINCT e.source_id) AS source_count,
       coalesce(bool_or(e.authority IN ('official','internal')),false) AS confirmed,
       coalesce(bool_or(e.payload->>'basis'='speaker_claim'),false) AS speaker_claim
     FROM studio.studio_knowledge_evidence e WHERE e.location_id=p_location AND e.insight_id=i.id
       AND (NOT e.payload ? 'code' OR EXISTS (
         SELECT 1 FROM studio.studio_knowledge_code_freshness f WHERE f.location_id=p_location AND f.evidence_id=e.id AND f.state='verified'))
   ) e
   WHERE i.location_id=p_location AND i.topic_id=p_topic AND i.status='approved' AND i.superseded_by IS NULL
     AND studio.studio_knowledge_code_current(p_location,i.id)
 ), takeaways AS (
   SELECT rank,char_length(statement)>1000 AS clipped,jsonb_build_object(
     'id',i.id,'statement',left(i.statement,1000),'lens',i.lens,'kind',left(i.kind,40),'authority',i.authority,
     'entities',coalesce((SELECT jsonb_agg(name ORDER BY name) FROM (
       SELECT DISTINCT e.name FROM studio.studio_knowledge_insight_entities link
       JOIN studio.studio_knowledge_entities e ON e.location_id=link.location_id AND e.id=link.entity_id
       WHERE link.location_id=p_location AND link.insight_id=i.id ORDER BY e.name LIMIT 6
     ) names),'[]'),
     'evidenceCount',i.evidence_count,'sourceCount',i.source_count,'unverifiedSpeakerClaim',i.unverified) AS item
   FROM ranked i WHERE rank<=48
 ), bounded_takeaways AS (
   SELECT rank,clipped,item FROM (
     SELECT *,sum(octet_length(item::text)+2) OVER (ORDER BY rank) AS bytes FROM takeaways
   ) t WHERE bytes<=11000
 ), child_layers AS (
   SELECT t.id,coalesce(t.payload->>'name','') AS name,b.headline,b.summary,b.cited_insight_ids
   FROM descendants d JOIN studio.studio_knowledge_topics t ON t.location_id=p_location AND t.id=d.id
   JOIN studio.studio_knowledge_briefs b ON b.location_id=p_location AND b.topic_id=d.id
   WHERE d.parent_id=p_topic AND (NOT b.stale OR studio.studio_knowledge_brief_pinned(b)) AND b.summary<>''
     AND NOT EXISTS (SELECT 1 FROM unnest(b.cited_insight_ids) cid WHERE NOT studio.studio_knowledge_code_current(p_location,cid))
 ), children AS (
   SELECT c.id,cardinality(c.cited_insight_ids) AS total_ids,jsonb_build_object(
     'id',c.id,'name',left(c.name,120),'headline',left(c.headline,120),'summary',left(c.summary,600),
     'citedInsightIds',coalesce((
       SELECT jsonb_agg(id ORDER BY ord) FROM (
         SELECT i.id,ref.ord FROM unnest(c.cited_insight_ids) WITH ORDINALITY ref(id,ord)
         JOIN studio.studio_knowledge_insights i ON i.location_id=p_location AND i.id=ref.id
         JOIN descendants d ON d.id=i.topic_id AND d.child_id=c.id
         WHERE i.status='approved' AND i.superseded_by IS NULL
     AND studio.studio_knowledge_code_current(p_location,i.id) ORDER BY ref.ord LIMIT 16
       ) ids
     ),'[]')) AS item
   FROM (SELECT * FROM child_layers ORDER BY id LIMIT 16) c
 ), bounded_children AS (
   SELECT id,total_ids,item FROM (
     SELECT *,sum(octet_length(item::text)+2) OVER (ORDER BY id) AS bytes FROM children
   ) c WHERE bytes<=10000
 )
 SELECT jsonb_build_object('mode','knowledge_synthesis',
   'topic',jsonb_build_object('id',t.id,'name',left(coalesce(t.payload->>'name',''),120)),
   'takeaways',coalesce((SELECT jsonb_agg(item ORDER BY rank) FROM bounded_takeaways),'[]'),
   'children',coalesce((SELECT jsonb_agg(item ORDER BY id) FROM bounded_children),'[]'),
   'coverage',jsonb_build_object('totalTakeaways',(SELECT count(*) FROM ranked),
     'includedTakeaways',(SELECT count(*) FROM bounded_takeaways),
     'clippedStatements',(SELECT count(*) FROM bounded_takeaways WHERE clipped),
     'totalChildren',(SELECT count(*) FROM child_layers),
     'includedChildren',(SELECT count(*) FROM bounded_children),
     'omittedChildCitations',(SELECT coalesce(sum(total_ids-jsonb_array_length(item->'citedInsightIds')),0) FROM bounded_children)))
 FROM studio.studio_knowledge_topics t WHERE t.location_id=p_location AND t.id=p_topic;
$$;

CREATE OR REPLACE FUNCTION studio.studio_prepare_knowledge_curator(p_job uuid,p_worker text,p_lease uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j studio.studio_jobs%rowtype:=studio.studio_lock_knowledge_curator_job(p_job,p_worker,p_lease);
 o studio.studio_knowledge_outlines%rowtype; r studio.studio_idea_reviews%rowtype;
 subject studio.studio_knowledge_topics%rowtype;
 f jsonb; u jsonb; citation jsonb; topics jsonb; candidates jsonb; finding_id text; offset_chars integer;
 code_meta jsonb; code_watch text;
 findings jsonb:='[]'; finding_ids text[]:='{}'; total_units integer:=0;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(j.location_id,j.payload->>'app',j.created_by_clerk_user_id,false);
 SELECT * INTO o FROM studio.studio_knowledge_outlines WHERE location_id=j.location_id AND id=(j.payload->>'outlineId')::uuid
   AND actor_app=j.payload->>'app';
 SELECT * INTO subject FROM studio.studio_knowledge_topics
   WHERE location_id=j.location_id AND id=(j.payload->>'subjectId')::uuid AND subject_id=id;
 IF o.id IS NULL OR subject.id IS NULL OR studio.studio_curator_outline_complete(j.location_id,o.id) IS NOT TRUE
    OR studio.studio_curator_outline_current(j.location_id,o.id) IS NOT TRUE THEN
  RAISE EXCEPTION 'Completed extraction or subject unavailable' USING ERRCODE='P0002';
 END IF;
 SELECT payload#>'{importEvidence,code}',payload#>>'{knowledgeWatch,id}' INTO code_meta,code_watch
 FROM studio.studio_records WHERE location_id=j.location_id AND id=o.source_id AND payload#>>'{importEvidence,sourceType}'='code_changes';
 WITH RECURSIVE tree AS (
   SELECT t.id,ARRAY[t.payload->>'name'] AS path FROM studio.studio_knowledge_topics t
    WHERE t.location_id=j.location_id AND t.subject_id=subject.id AND t.parent_id=subject.id
   UNION ALL
   SELECT t.id,tree.path||(t.payload->>'name') FROM studio.studio_knowledge_topics t
    JOIN tree ON t.parent_id=tree.id
    WHERE t.location_id=j.location_id AND t.subject_id=subject.id AND cardinality(tree.path)<4
 )
 SELECT coalesce(jsonb_agg(path),'[]') INTO topics FROM (SELECT path FROM tree ORDER BY cardinality(path),path LIMIT 24) t;
 FOR r IN SELECT * FROM studio.studio_curator_outline_batches(j.location_id,o.id) LOOP
  PERFORM studio.studio_validate_text_run_result(r.workflow,r.result,r.snapshot);
  total_units:=(r.snapshot#>>'{coverage,totalUnits}')::integer;
  FOR f IN SELECT value FROM jsonb_array_elements(r.result->'findings') LOOP
   SELECT value INTO STRICT u FROM jsonb_array_elements(r.snapshot->'units') WHERE value->>'id'=f->>'unitId';
   offset_chars:=strpos(u->>'text',f->>'quote')-1;
   finding_id:=encode(sha256(convert_to((jsonb_build_array(o.source_id,o.input_mode,o.input_id,u->>'id',
     f->>'kind',f->>'statement',f->>'quote') || CASE WHEN f->>'endUnitId' IS NOT NULL
       THEN jsonb_build_array(f->>'endUnitId',f->>'endQuote') ELSE '[]'::jsonb END)::text,'UTF8')),'hex');
   IF finding_id=ANY(finding_ids) THEN CONTINUE; END IF;
   finding_ids:=array_append(finding_ids,finding_id);
   SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id,'statement',left(c.statement,600),
     'lens',c.lens,'authority',c.authority,'version',c.version) ||
     CASE WHEN u ? 'observedAt' THEN jsonb_build_object('observedAt',(
       SELECT max(e.payload->>'observed_at') FROM studio.studio_knowledge_evidence e
       WHERE e.location_id=j.location_id AND e.insight_id=c.id AND e.payload ? 'conversation_id' AND e.payload->>'conversation_role'='user'
     )) ELSE '{}'::jsonb END ORDER BY c.score DESC,c.id),'[]') INTO candidates
   FROM studio.studio_knowledge_candidates(j.location_id,j.payload->>'app',j.created_by_clerk_user_id,subject.id,f->>'statement',NULL,4) c;
   IF code_meta IS NOT NULL THEN
     SELECT coalesce(jsonb_agg(to_jsonb(k) ORDER BY k.stale DESC,k.score DESC,k.id),'[]') INTO candidates FROM (
       SELECT i.id,left(i.statement,600) AS statement,i.lens,i.authority,i.version,
         NOT studio.studio_knowledge_code_current(i.location_id,i.id) AS stale,
         ts_rank(i.statement_search,plainto_tsquery('pg_catalog.english',f->>'statement')) AS score
       FROM studio.studio_knowledge_insights i
       WHERE i.location_id=j.location_id AND i.subject_id=subject.id AND i.status='approved'
         AND EXISTS (SELECT 1 FROM studio.studio_knowledge_code_freshness c WHERE c.location_id=i.location_id
           AND c.insight_id=i.id AND c.watch_id::text=code_watch AND c.feature_key=code_meta->>'key')
       ORDER BY (ts_rank(i.statement_search,plainto_tsquery('pg_catalog.english',f->>'statement'))>0) DESC,stale DESC,score DESC,i.id LIMIT 4
     ) k;
   END IF;
   citation:=jsonb_build_object('quote',f->>'quote','source_url',o.source_snapshot->'url','origin','hosted_extraction',
     'extraction_id',r.id,'outline_id',o.id,'source_version',o.source_version,'input_mode',o.input_mode,'input_id',o.input_id,
     'unit_id',u->>'id','unit_index',u->'unitIndex','evidence_type',u->>'evidenceType','original_unit_id',u->>'originalUnitId',
     'unit_char_start',offset_chars,'unit_char_end',offset_chars+char_length(f->>'quote'),
     'char_start',(u->>'startChar')::integer+offset_chars,'char_end',(u->>'startChar')::integer+offset_chars+char_length(f->>'quote'),
     'start_sec',u->'startSeconds','end_sec',u->'endSeconds','timing_precision','unit','basis',f#>'{curation,basis}');
   IF r.snapshot->>'evidenceVersion'='2' THEN
     citation:=citation||studio.studio_outline_evidence_span(f,r.snapshot->'units');
   END IF;
   IF u ? 'conversationId' THEN
     citation:=citation||jsonb_build_object('conversation_id',u->'conversationId','conversation_role',u->'conversationRole',
       'observed_at',u->'observedAt');
   END IF;
   IF code_meta IS NOT NULL THEN
     citation:=citation||jsonb_build_object('code_route',split_part(code_meta->>'key',':',2),'code_commit',code_meta->>'commit');
   END IF;
   findings:=findings||jsonb_build_array(jsonb_build_object('id',finding_id,'kind',f->>'kind','statement',f->>'statement',
     'suggestedTopic',f->>'suggestedTopic','basis',f#>>'{curation,basis}','citation',citation,'candidates',candidates));
  END LOOP;
 END LOOP;
 RETURN jsonb_build_object('actorId',j.created_by_clerk_user_id,'snapshot',jsonb_build_object('mode','knowledge_curate','outlineId',o.id,'source',o.source_snapshot,'subject',
   jsonb_build_object('id',subject.id,'name',subject.payload->>'name','topics',topics),'totalUnits',total_units,
   'provenance',jsonb_strip_nulls(jsonb_build_object('authority',j.payload->>'authority','watchId',j.payload->>'watchId','applyNow',j.payload->'applyNow')),
   'findings',findings));
END $$;

CREATE OR REPLACE FUNCTION studio.studio_save_knowledge_curator(p_job uuid,p_worker text,p_lease uuid,p_auto_findings text[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j studio.studio_jobs%rowtype:=studio.studio_lock_knowledge_curator_job(p_job,p_worker,p_lease);
 r studio.studio_idea_reviews%rowtype; snap jsonb; d jsonb; f jsonb; c jsonb;
 subject uuid; source uuid; u uuid; evidence jsonb; authority text; finding_key text;
 inserted integer:=0; applied integer:=0; owner_applied integer:=0;
 apply_now boolean; route_parts text[]; code_path jsonb;
BEGIN
 SELECT * INTO r FROM studio.studio_idea_reviews WHERE location_id=j.location_id AND id=(j.payload->>'curatorReviewId')::uuid
   AND prompt_version='studio.knowledge-curate.v1' AND result IS NOT NULL AND created_by_clerk_user_id=j.created_by_clerk_user_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Curator result unavailable' USING ERRCODE='P0002'; END IF;
 PERFORM studio.studio_lock_knowledge_actor(r.location_id,r.actor_app,r.created_by_clerk_user_id,false);
 PERFORM studio.studio_validate_text_run_result(r.workflow,r.result,r.snapshot);
 snap:=r.snapshot; subject:=(snap#>>'{subject,id}')::uuid; source:=(snap#>>'{source,id}')::uuid;
 authority:=snap#>>'{provenance,authority}';
 apply_now:=snap#>'{provenance,applyNow}' = 'true'::jsonb;
 IF r.stale_at_completion IS DISTINCT FROM false OR studio.studio_knowledge_snapshot_current(r.location_id,snap) IS NOT TRUE THEN
  RETURN '{"stale":true}';
 END IF;
 -- Use the same lock order as Phase 1 application. Inserts and policy application commit together.
 PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||r.location_id,0));
 FOR d IN SELECT value FROM jsonb_array_elements(r.result->'decisions') WHERE value->>'action'<>'ignore' LOOP
  SELECT value INTO STRICT f FROM jsonb_array_elements(snap->'findings') WHERE value->>'id'=d->>'finding_id';
  SELECT value INTO c FROM jsonb_array_elements(f->'candidates') WHERE value->>'id'=d->>'candidate_id';
  code_path:=NULL;
  IF f#>>'{citation,code_route}' IS NOT NULL THEN
   route_parts:=string_to_array(trim(both '/' FROM f#>>'{citation,code_route}'),'/');
   IF cardinality(route_parts)=0 THEN route_parts:=ARRAY['Home']; END IF;
   IF cardinality(route_parts)>6 THEN route_parts:=route_parts[1:5]||array_to_string(route_parts[6:],'/'); END IF;
   code_path:=to_jsonb(route_parts)||to_jsonb(CASE d->>'lens'
     WHEN 'feature' THEN 'Overview' WHEN 'how_to' THEN 'How it works' WHEN 'change' THEN 'History'
     WHEN 'problem' THEN 'Open items' ELSE 'Implementation' END);
  END IF;
  finding_key:='curate:'||subject::text||':'||(f->>'id');
  evidence:=jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('authority',authority,
    'watchId',snap#>'{provenance,watchId}','sourceId',source))||jsonb_build_object('citation',f->'citation'));
  INSERT INTO studio.studio_knowledge_sources(location_id,id,payload,total_units,covered_units)
   VALUES(r.location_id,source,jsonb_build_object('id',source,'title',snap#>'{source,title}','url',snap#>'{source,url}',
     'origin','hosted_extraction','coverage_origin','extraction_ranges','created_at',clock_timestamp()),(snap->>'totalUnits')::integer,0)
   ON CONFLICT(location_id,id) DO NOTHING;
  INSERT INTO studio.studio_knowledge_updates(location_id,subject_id,action,target_insight_id,target_version,
    proposed_statement,proposed_kind,proposed_lens,proposed_topic_path,proposed_entities,evidence_refs,reasoning,authority,
    produced_by_job_id,model,idempotency_key)
   VALUES(r.location_id,subject,d->>'action',(c->>'id')::uuid,(c->>'version')::bigint,
    f->>'statement',f->>'kind',d->>'lens',coalesce(code_path,d->'topic_path'),d->'entities',evidence,btrim(d->>'reasoning'),authority,r.job_id,r.model,finding_key)
   ON CONFLICT(location_id,idempotency_key) DO NOTHING RETURNING id INTO u;
  IF u IS NOT NULL THEN
   inserted:=inserted+1;
  ELSIF apply_now AND d->>'action'<>'contradict' THEN
   SELECT id INTO u FROM studio.studio_knowledge_updates WHERE location_id=r.location_id AND idempotency_key=finding_key
     AND status='proposed' AND action=d->>'action' AND target_insight_id IS NOT DISTINCT FROM (c->>'id')::uuid;
  END IF;
  IF u IS NULL OR d->>'action'='contradict' THEN CONTINUE; END IF;
  IF apply_now THEN
   BEGIN
    PERFORM studio.studio_apply_knowledge_update(r.location_id,r.actor_app,r.created_by_clerk_user_id,u,u,'owner','{}');
    owner_applied:=owner_applied+1;
   EXCEPTION WHEN serialization_failure OR insufficient_privilege THEN NULL;
   END;
  ELSIF (f->>'id')=ANY(p_auto_findings) THEN
   BEGIN
    PERFORM studio.studio_apply_knowledge_update(r.location_id,r.actor_app,r.created_by_clerk_user_id,u,u,'auto','{}');
    applied:=applied+1;
   EXCEPTION WHEN serialization_failure OR insufficient_privilege THEN
    -- The pinned candidate version or watch trust changed. Keep the proposal for review.
    NULL;
   END;
  END IF;
 END LOOP;
 RETURN jsonb_build_object('inserted',inserted,'autoApplied',applied)
   ||CASE WHEN apply_now THEN jsonb_build_object('ownerApplied',owner_applied) ELSE '{}'::jsonb END;
END $$;

COMMIT;
