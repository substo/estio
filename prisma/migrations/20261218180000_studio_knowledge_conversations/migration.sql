BEGIN;

ALTER TABLE studio.studio_knowledge_watches DROP CONSTRAINT studio_knowledge_watches_source_type_check;
ALTER TABLE studio.studio_knowledge_watches ADD CONSTRAINT studio_knowledge_watches_source_type_check
 CHECK (source_type IN ('youtube_channel','web_page','web_section','rss','youtube_comments','repository_docs','agent_conversations'));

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
 IF p_action IN ('update','approval','enable','delete','run') THEN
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
   IF src IS NULL OR src NOT IN ('youtube_channel','web_page','web_section','rss','youtube_comments','repository_docs','agent_conversations')
     OR auth IS NULL OR NOT auth=ANY(studio.studio_knowledge_authorities())
     OR (src='youtube_comments' AND auth<>'community') OR (src IN ('repository_docs','agent_conversations') AND auth<>'internal')
     OR cadence IS NULL OR cadence NOT IN (6,24,168)
     OR jsonb_typeof(cfg) IS DISTINCT FROM 'object' OR cfg ? '_watch' OR octet_length(cfg::text)>8192
   THEN RAISE EXCEPTION 'Invalid watch configuration' USING ERRCODE='22023'; END IF;
   IF src='agent_conversations' THEN
     IF jsonb_typeof(cfg->'agents') IS DISTINCT FROM 'array' OR jsonb_typeof(cfg->'backfillDays') IS DISTINCT FROM 'number'
       OR cfg->>'backfillDays' NOT IN ('7','30','90') OR coalesce(cfg->>'repoPath','') !~ '^/[^[:cntrl:]]{1,1023}$'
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
       AND (src<>'agent_conversations' OR (w.target#>>'{_watch,actor}'=p_user AND w.target#>>'{_watch,app}'=p_app)) THEN
       state:=((w.target->'_watch')-'token'-'leaseUntil')||state;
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
DECLARE w studio.studio_knowledge_watches%rowtype; state jsonb; failures integer; changed boolean;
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
 failures:=CASE WHEN p_error IS NULL THEN 0 ELSE least(8,coalesce((w.target#>>'{_watch,failures}')::integer,0)+1) END;
 changed:=p_error IS NULL AND p_fingerprint IS DISTINCT FROM w.last_fingerprint;
 state:=((w.target->'_watch')-'token'-'leaseUntil')||jsonb_build_object('failures',failures);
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
   next_run_at=clock_timestamp()+CASE
     WHEN source_type='agent_conversations' AND p_cursor='more' THEN interval '5 minutes'
     WHEN failures=0 AND source_type='repository_docs' AND coalesce(p_cursor,'')<>'' THEN interval '5 minutes'
     WHEN failures=0 THEN make_interval(hours=>cadence_hours)
     ELSE make_interval(mins=>least(cadence_hours*60,5*(1<<(failures-1)))) END
 WHERE location_id=p_location AND id=p_watch;
 RETURN jsonb_build_object('accepted',true,'changed',changed);
END $$;

-- Use the repository collection lease for both deterministic local readers.
CREATE OR REPLACE FUNCTION studio.studio_knowledge_watch_companion_job(
 p_location text,p_watch uuid,p_token uuid,p_worker_lease uuid,p_record uuid,p_url text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w studio.studio_knowledge_watches%rowtype; d studio.studio_devices%rowtype; j studio.studio_jobs%rowtype;
 key text; actor text; actor_app text;
BEGIN
 w:=studio.studio_lock_knowledge_watch(p_location,p_watch,p_token,p_worker_lease);
 IF w.id IS NULL OR p_worker_lease IS NULL THEN RETURN NULL; END IF;
 actor:=w.target#>>'{_watch,actor}'; actor_app:=w.target#>>'{_watch,app}';
 IF w.source_type NOT IN ('youtube_comments','repository_docs','agent_conversations') THEN RAISE EXCEPTION 'Invalid companion watch' USING ERRCODE='22023'; END IF;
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
     'positions',coalesce(w.target#>'{_watch,frontier,0}','{}'),
     'since',to_char((clock_timestamp()-make_interval(days=>(w.target->>'backfillDays')::integer)) AT TIME ZONE 'UTC',
       'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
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

-- Keep one evidence unit per turn so a citation retains its speaker and observation time.
ALTER FUNCTION studio.studio_outline_input(text,uuid,bigint,text,text) RENAME TO studio_outline_input_before_conversations;
CREATE FUNCTION studio.studio_outline_input(p_location text,p_source uuid,p_version bigint,p_mode text,p_input text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE evidence jsonb; meta jsonb; body text; units jsonb;
BEGIN
 evidence:=studio.studio_outline_input_before_conversations(p_location,p_source,p_version,p_mode,p_input);
 IF p_mode<>'record_text' OR p_input<>'description' THEN RETURN evidence; END IF;
 SELECT payload->'importEvidence',payload->>'description' INTO meta,body FROM studio.studio_records
 WHERE location_id=p_location AND id=p_source AND payload#>>'{knowledgeWatch,key}' LIKE 'conversation:%';
 IF meta->>'sourceType' IS DISTINCT FROM 'agent_conversations' OR jsonb_typeof(meta->'conversationTurns') IS DISTINCT FROM 'array'
 THEN RETURN evidence; END IF;
 SELECT jsonb_agg(jsonb_build_object('id','conversation:'||(n-1),'unitIndex',n-1,'evidenceType','text',
   'text',substring(body FROM (span->>'start')::int+1 FOR (span->>'end')::int-(span->>'start')::int),
   'startChar',span->'start','endChar',span->'end','startSeconds',NULL,'endSeconds',NULL,
   'conversationId',meta->'conversation','conversationRole',span->'role','observedAt',span->'timestamp') ORDER BY n)
 INTO units FROM jsonb_array_elements(meta->'conversationTurns') WITH ORDINALITY a(span,n);
 IF units IS NULL THEN RETURN evidence; END IF;
 RETURN evidence||jsonb_build_object('units',units,'fingerprint',
   encode(sha256(convert_to(jsonb_build_array(evidence#>'{source,url}',units)::text,'UTF8')),'hex'));
END $$;
REVOKE ALL ON FUNCTION studio.studio_outline_input(text,uuid,bigint,text,text) FROM PUBLIC;

ALTER FUNCTION studio.studio_build_knowledge_snapshot(text,uuid,bigint,text,text,integer,integer,text)
 RENAME TO studio_build_knowledge_snapshot_before_conversations;
CREATE FUNCTION studio.studio_build_knowledge_snapshot(p_location_id text,p_source_id uuid,p_expected_version bigint,p_mode text,
 p_input_id text,p_start_unit integer,p_unit_count integer,p_focus text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE snapshot jsonb;
BEGIN
 snapshot:=studio.studio_build_knowledge_snapshot_before_conversations(p_location_id,p_source_id,p_expected_version,p_mode,p_input_id,p_start_unit,p_unit_count,p_focus);
 IF snapshot->>'mode'='outline' AND snapshot->>'evidenceVersion'='2' AND snapshot->>'curationVersion'='1'
   AND EXISTS(SELECT 1 FROM studio.studio_records r WHERE r.location_id=p_location_id AND r.id=p_source_id
     AND r.payload#>>'{importEvidence,sourceType}'='agent_conversations'
     AND r.payload#>>'{knowledgeWatch,key}' LIKE 'conversation:%') THEN
   RETURN snapshot||'{"knowledgeConversationsVersion":1}'::jsonb;
 END IF;
 RETURN snapshot;
END $$;

CREATE FUNCTION studio.studio_stamp_conversation_prompt() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF NEW.workflow='knowledge_extract' AND NEW.snapshot->>'knowledgeConversationsVersion'='1' THEN
   NEW.prompt_version:='studio.knowledge-conversations.v1';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER studio_text_prompt_version_zzz_conversations BEFORE INSERT ON studio.studio_idea_reviews
FOR EACH ROW EXECUTE FUNCTION studio.studio_stamp_conversation_prompt();

ALTER FUNCTION studio.studio_pick_text_device(text,text,text,text,jsonb,jsonb,text,uuid)
 RENAME TO studio_pick_text_device_before_conversations;
CREATE FUNCTION studio.studio_pick_text_device(p_location text,p_app text,p_user text,p_workflow text,p_command jsonb,p_snapshot jsonb,p_provider text,p_device uuid)
RETURNS studio.studio_devices LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT d.* FROM studio.studio_pick_text_device_before_conversations(p_location,p_app,p_user,p_workflow,p_command,p_snapshot,p_provider,p_device) d
 WHERE p_snapshot->>'knowledgeConversationsVersion' IS DISTINCT FROM '1' OR d.report->>'knowledgeConversationsVersion'='1'
$$;

REVOKE ALL ON FUNCTION studio.studio_build_knowledge_snapshot(text,uuid,bigint,text,text,integer,integer,text),
 studio.studio_pick_text_device(text,text,text,text,jsonb,jsonb,text,uuid),studio.studio_stamp_conversation_prompt() FROM PUBLIC;

CREATE OR REPLACE FUNCTION studio.studio_prepare_knowledge_curator(p_job uuid,p_worker text,p_lease uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j studio.studio_jobs%rowtype:=studio.studio_lock_knowledge_curator_job(p_job,p_worker,p_lease);
 o studio.studio_knowledge_outlines%rowtype; r studio.studio_idea_reviews%rowtype;
 subject studio.studio_knowledge_topics%rowtype;
 f jsonb; u jsonb; citation jsonb; topics jsonb; candidates jsonb; finding_id text; offset_chars integer;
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
   findings:=findings||jsonb_build_array(jsonb_build_object('id',finding_id,'kind',f->>'kind','statement',f->>'statement',
     'suggestedTopic',f->>'suggestedTopic','basis',f#>>'{curation,basis}','citation',citation,'candidates',candidates));
  END LOOP;
 END LOOP;
 RETURN jsonb_build_object('actorId',j.created_by_clerk_user_id,'snapshot',jsonb_build_object('mode','knowledge_curate','outlineId',o.id,'source',o.source_snapshot,'subject',
   jsonb_build_object('id',subject.id,'name',subject.payload->>'name','topics',topics),'totalUnits',total_units,
   'provenance',jsonb_strip_nulls(jsonb_build_object('authority',j.payload->>'authority','watchId',j.payload->>'watchId','applyNow',j.payload->'applyNow')),
   'findings',findings));
END $$;

CREATE TABLE studio.studio_knowledge_public_drafts (
 location_id text NOT NULL,
 subject_id uuid NOT NULL,
 version integer NOT NULL DEFAULT 1 CHECK(version>0),
 content text NOT NULL CHECK(length(content) BETWEEN 1 AND 16000),
 takeaway_ids uuid[] NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_by text NOT NULL,
 PRIMARY KEY (location_id,subject_id),
 FOREIGN KEY (location_id,subject_id) REFERENCES studio.studio_knowledge_topics(location_id,id) ON DELETE CASCADE
);
REVOKE ALL ON TABLE studio.studio_knowledge_public_drafts FROM PUBLIC;
GRANT SELECT ON studio.studio_knowledge_public_drafts TO service_role;

CREATE FUNCTION studio.studio_save_knowledge_public_draft(p_location text,p_app text,p_user text,p_subject uuid,
 p_version integer,p_content text,p_takeaways uuid[]) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE saved studio.studio_knowledge_public_drafts%rowtype;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
 PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0));
 PERFORM 1 FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=p_subject AND subject_id=id FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Subject unavailable' USING ERRCODE='P0002'; END IF;
 IF length(btrim(p_content)) NOT BETWEEN 1 AND 16000 THEN
   RAISE EXCEPTION 'Invalid public draft' USING ERRCODE='22023';
 END IF;
 IF p_version=0 THEN
   IF cardinality(p_takeaways) NOT BETWEEN 1 AND 30 OR EXISTS (
     SELECT 1 FROM unnest(p_takeaways) ids(id) WHERE NOT EXISTS (
       SELECT 1 FROM studio.studio_knowledge_insights i WHERE i.location_id=p_location AND i.subject_id=p_subject
         AND i.id=ids.id AND i.status='approved' AND i.superseded_by IS NULL))
   THEN RAISE EXCEPTION 'Draft takeaways changed' USING ERRCODE='40001'; END IF;
   INSERT INTO studio.studio_knowledge_public_drafts(location_id,subject_id,content,takeaway_ids,updated_by)
   VALUES(p_location,p_subject,p_content,p_takeaways,p_user)
   ON CONFLICT(location_id,subject_id) DO NOTHING RETURNING * INTO saved;
 ELSE
   UPDATE studio.studio_knowledge_public_drafts SET content=p_content,version=version+1,updated_by=p_user,updated_at=clock_timestamp()
   WHERE location_id=p_location AND subject_id=p_subject AND version=p_version RETURNING * INTO saved;
 END IF;
 IF saved.version IS NULL THEN RAISE EXCEPTION 'Draft changed' USING ERRCODE='40001'; END IF;
 RETURN jsonb_build_object('content',saved.content,'version',saved.version);
END $$;
REVOKE ALL ON FUNCTION studio.studio_save_knowledge_public_draft(text,text,text,uuid,integer,text,uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.studio_save_knowledge_public_draft(text,text,text,uuid,integer,text,uuid[]) TO service_role;

COMMIT;
