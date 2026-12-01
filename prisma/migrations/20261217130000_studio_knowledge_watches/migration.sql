-- _watch is reserved for server state. Phase 1 owns the watch table.
CREATE OR REPLACE FUNCTION studio.studio_queue_knowledge_watch(w studio.studio_knowledge_watches)
RETURNS uuid LANGUAGE plpgsql SET search_path='' AS $$
DECLARE token uuid:=gen_random_uuid(); j studio.studio_jobs%rowtype;
BEGIN
 j:=studio.studio_enqueue_job(w.location_id,'studio.knowledge_watch',
   jsonb_build_object('watchId',w.id,'token',token),'knowledge-watch:'||token,
   w.target#>>'{_watch,actor}',20);
 UPDATE studio.studio_knowledge_watches SET target=jsonb_set(target,'{_watch}',
   ((target->'_watch')-'deviceJobs'-'videos')||jsonb_build_object('token',token,'leaseUntil',clock_timestamp()+interval '90 minutes')),
   next_run_at=least(next_run_at,clock_timestamp())
 WHERE location_id=w.location_id AND id=w.id;
 RETURN j.id;
END $$;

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
 IF p_action IN ('update','enable','delete','run') THEN
   SELECT * INTO w FROM studio.studio_knowledge_watches WHERE location_id=p_location AND id=(p_input->>'id')::uuid
     AND subject_id=(p_input->>'subjectId')::uuid FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Watch unavailable' USING ERRCODE='P0002'; END IF;
 END IF;
 IF p_action IN ('create','update') THEN
   subject:=(p_input->>'subjectId')::uuid;
   src:=coalesce(p_input->>'sourceType',w.source_type);
   auth:=p_input->>'authority';
   cadence:=(p_input->>'cadenceHours')::integer;
   trust:=(p_input->>'trustAutoApply')::boolean;
   cfg:=p_input->'target';
   IF src IS NULL OR src NOT IN ('youtube_channel','web_page','web_section','rss','youtube_comments','repository_docs')
     OR auth IS NULL OR NOT auth=ANY(studio.studio_knowledge_authorities())
     OR (src='youtube_comments' AND auth<>'community') OR (src='repository_docs' AND auth<>'internal')
     OR cadence IS NULL OR cadence NOT IN (6,24,168)
     OR jsonb_typeof(cfg) IS DISTINCT FROM 'object' OR cfg ? '_watch' OR octet_length(cfg::text)>8192
   THEN RAISE EXCEPTION 'Invalid watch configuration' USING ERRCODE='22023'; END IF;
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
     IF w.source_type=src AND w.target-'_watch'=cfg THEN
       state:=((w.target->'_watch')-'token'-'leaseUntil')||state;
     END IF;
     UPDATE studio.studio_knowledge_watches SET source_type=src,target=cfg||jsonb_build_object('_watch',state),
       authority=auth,cadence_hours=cadence,trust_auto_apply=trust,next_run_at=clock_timestamp(),last_error=NULL,
       last_fingerprint=CASE WHEN state ? 'items' THEN last_fingerprint END
     WHERE location_id=p_location AND id=w.id RETURNING * INTO w;
   END IF;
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

CREATE OR REPLACE FUNCTION studio.studio_claim_due_knowledge_watches(p_limit integer)
RETURNS SETOF uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w studio.studio_knowledge_watches%rowtype;
BEGIN
 FOR w IN SELECT * FROM studio.studio_knowledge_watches WHERE enabled AND target ? '_watch'
   AND next_run_at<=clock_timestamp()
   AND coalesce((target#>>'{_watch,leaseUntil}')::timestamptz,'-infinity')<=clock_timestamp()
   ORDER BY next_run_at,location_id,id LIMIT greatest(0,least(p_limit,25)) FOR UPDATE SKIP LOCKED
 LOOP
   RETURN NEXT studio.studio_queue_knowledge_watch(w);
 END LOOP;
END $$;

-- Fence every mutation by the watch configuration lease and, for hosted work, its short worker lease.
CREATE OR REPLACE FUNCTION studio.studio_lock_knowledge_watch(
 p_location text,p_watch uuid,p_token uuid,p_worker_lease uuid
) RETURNS studio.studio_knowledge_watches LANGUAGE plpgsql SET search_path='' AS $$
DECLARE w studio.studio_knowledge_watches%rowtype; actor text; app text;
BEGIN
 SELECT target#>>'{_watch,actor}',target#>>'{_watch,app}' INTO actor,app FROM studio.studio_knowledge_watches
 WHERE location_id=p_location AND id=p_watch AND target#>>'{_watch,token}'=p_token::text;
 IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM studio.studio_lock_knowledge_actor(p_location,app,actor,true);
 SELECT * INTO w FROM studio.studio_knowledge_watches
 WHERE location_id=p_location AND id=p_watch AND enabled AND target#>>'{_watch,token}'=p_token::text
   AND (target#>>'{_watch,leaseUntil}')::timestamptz>clock_timestamp() FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF p_worker_lease IS NOT NULL THEN
   PERFORM 1 FROM studio.studio_jobs WHERE location_id=p_location AND kind='studio.knowledge_watch'
     AND idempotency_key='knowledge-watch:'||p_token AND status='running'
     AND lease_token=p_worker_lease AND lease_expires_at>clock_timestamp() FOR SHARE;
   IF NOT FOUND THEN RETURN NULL; END IF;
 END IF;
 RETURN w;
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
     WHEN failures=0 AND source_type='repository_docs' AND coalesce(p_cursor,'')<>'' THEN interval '5 minutes'
     WHEN failures=0 THEN make_interval(hours=>cadence_hours)
     ELSE make_interval(mins=>least(cadence_hours*60,5*(1<<(failures-1)))) END
 WHERE location_id=p_location AND id=p_watch;
 RETURN jsonb_build_object('accepted',true,'changed',changed);
END $$;

CREATE OR REPLACE FUNCTION studio.studio_checkpoint_knowledge_watch(
 p_location text,p_watch uuid,p_token uuid,p_worker_lease uuid,p_key text,p_fingerprint text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w studio.studio_knowledge_watches%rowtype; items jsonb; ordered jsonb;
BEGIN
 w:=studio.studio_lock_knowledge_watch(p_location,p_watch,p_token,p_worker_lease);
 IF w.id IS NULL OR p_worker_lease IS NULL THEN RETURN false; END IF;
 IF p_key IS NULL OR length(p_key)>2048 OR coalesce(p_fingerprint,'') !~ '^[a-f0-9]{64}$' THEN
   RAISE EXCEPTION 'Invalid checkpoint' USING ERRCODE='22023';
 END IF;
 items:=coalesce(w.target#>'{_watch,items}','{}')||jsonb_build_object(p_key,p_fingerprint);
 ordered:=(coalesce(w.target#>'{_watch,order}','[]')-p_key)||jsonb_build_array(p_key);
 IF jsonb_array_length(ordered)>200 THEN
   items:=items-(ordered->>0);
   ordered:=ordered-0;
 END IF;
 UPDATE studio.studio_knowledge_watches SET target=jsonb_set(target,'{_watch}',
   (target->'_watch')||jsonb_build_object('items',items,'order',ordered))
 WHERE location_id=p_location AND id=p_watch;
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_begin_knowledge_watch(
 p_location text,p_watch uuid,p_token uuid,p_worker_lease uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w studio.studio_knowledge_watches%rowtype;
BEGIN
 w:=studio.studio_lock_knowledge_watch(p_location,p_watch,p_token,p_worker_lease);
 IF w.id IS NULL OR p_worker_lease IS NULL THEN RETURN NULL; END IF;
 IF w.target ? 'channelId' THEN
   PERFORM 1 FROM studio.studio_youtube_channels WHERE location_id=p_location AND channel_id=w.target->>'channelId' FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Channel approval removed' USING ERRCODE='KW001'; END IF;
 END IF;
 RETURN to_jsonb(w);
END $$;

CREATE OR REPLACE FUNCTION studio.studio_pin_knowledge_watch_videos(
 p_location text,p_watch uuid,p_token uuid,p_worker_lease uuid,p_videos jsonb
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w studio.studio_knowledge_watches%rowtype;
BEGIN
 w:=studio.studio_lock_knowledge_watch(p_location,p_watch,p_token,p_worker_lease);
 IF w.id IS NULL OR p_worker_lease IS NULL OR NOT w.target ? 'channelId' THEN RETURN false; END IF;
 IF jsonb_typeof(p_videos) IS DISTINCT FROM 'array' OR jsonb_array_length(p_videos)>10
   OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(p_videos) AS v(id) WHERE id !~ '^[A-Za-z0-9_-]{11}$')
 THEN RAISE EXCEPTION 'Invalid channel videos' USING ERRCODE='22023'; END IF;
 UPDATE studio.studio_knowledge_watches SET target=jsonb_set(target,'{_watch,videos}',p_videos)
 WHERE location_id=p_location AND id=p_watch;
 RETURN true;
END $$;

-- Background Library imports use the same record lock and versioned save as interactive imports.
-- Watch-owned text has its own record so that an existing Library source's notes remain editable.
CREATE OR REPLACE FUNCTION studio.studio_save_knowledge_watch_evidence(
 p_location text,p_watch uuid,p_token uuid,p_worker_lease uuid,p_key text,p_fingerprint text,p_title text,p_patch jsonb,p_youtube boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w studio.studio_knowledge_watches%rowtype; r studio.studio_records%rowtype; meta jsonb; saved jsonb;
BEGIN
 w:=studio.studio_lock_knowledge_watch(p_location,p_watch,p_token,p_worker_lease);
 IF w.id IS NULL OR p_worker_lease IS NULL THEN RETURN NULL; END IF;
 IF p_key IS NULL OR length(p_key)>2048 OR coalesce(p_fingerprint,'') !~ '^[a-f0-9]{64}$'
   OR jsonb_typeof(p_patch) IS DISTINCT FROM 'object' OR octet_length(p_patch::text)>260000
   OR (p_youtube AND studio.studio_video_id_of(p_patch->>'url') IS NULL)
 THEN RAISE EXCEPTION 'Invalid evidence' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('library-import:'||p_location,0));
 SELECT * INTO r FROM studio.studio_records WHERE location_id=p_location AND kind='reference'
   AND (CASE WHEN p_youtube THEN source_url=p_patch->>'url' ELSE
     payload#>>'{knowledgeWatch,id}'=p_watch::text AND payload#>>'{knowledgeWatch,key}'=p_key END)
   ORDER BY archived,created_at,id LIMIT 1 FOR UPDATE;
 IF r.archived THEN RAISE EXCEPTION 'Library source archived' USING ERRCODE='KW003'; END IF;
 IF r.id IS NOT NULL AND (p_youtube OR r.payload#>>'{knowledgeWatch,fingerprint}'=p_fingerprint) THEN
   RETURN jsonb_build_object('id',r.id,'version',r.version);
 END IF;
 meta:=jsonb_build_object('id',p_watch,'key',p_key,'fingerprint',p_fingerprint);
 saved:=studio.studio_save_record(p_location,coalesce(r.id,gen_random_uuid()),'reference',
   coalesce(r.title,left(p_title,180)),(p_patch-'linkedIds')||jsonb_build_object('knowledgeWatch',meta),
   coalesce(r.version,0),w.target#>>'{_watch,actor}');
 RETURN jsonb_build_object('id',saved->'id','version',saved->'version');
END $$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_watch_video(
 p_location text,p_watch uuid,p_token uuid,p_worker_lease uuid,p_record uuid,p_context jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w studio.studio_knowledge_watches%rowtype; actor text; app text; prior studio.studio_video_transcriptions%rowtype; gate jsonb;
BEGIN
 w:=studio.studio_lock_knowledge_watch(p_location,p_watch,p_token,p_worker_lease);
 IF w.id IS NULL OR p_worker_lease IS NULL OR w.source_type<>'youtube_channel' THEN RETURN NULL; END IF;
 actor:=w.target#>>'{_watch,actor}'; app:=w.target#>>'{_watch,app}';
 PERFORM studio.studio_lock_ai_manager(p_location,app,actor);
 PERFORM 1 FROM studio.studio_youtube_channels WHERE location_id=p_location AND channel_id=w.target->>'channelId' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Channel approval removed' USING ERRCODE='KW001'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('video:'||p_location,0));
 IF EXISTS(SELECT 1 FROM studio.studio_records WHERE location_id=p_location AND id=p_record
   AND kind='reference' AND NOT archived AND btrim(coalesce(payload->>'transcript',''))<>'') THEN
   RETURN '{"status":"ready"}'::jsonb;
 END IF;
 SELECT * INTO prior FROM studio.studio_video_transcriptions WHERE location_id=p_location AND record_id=p_record
   AND (status IN ('queued','running','ready','partial','suggested') OR error_code='relevance_low'
     OR request_key='watch:'||p_token||':'||p_record)
   ORDER BY created_at DESC LIMIT 1;
 IF FOUND THEN
   RETURN jsonb_build_object('status',CASE WHEN prior.error_code='relevance_low' THEN 'irrelevant' ELSE prior.status END);
 END IF;
 gate:=studio.studio_video_gate(p_context);
 RETURN studio.studio_video_enqueue_core(p_location,app,actor,p_record,'approved_channel',
   'watch:'||p_token||':'||p_record,gate,false);
END $$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_watch_companion_job(
 p_location text,p_watch uuid,p_token uuid,p_worker_lease uuid,p_record uuid,p_url text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w studio.studio_knowledge_watches%rowtype; d studio.studio_devices%rowtype; j studio.studio_jobs%rowtype;
 key text; actor text; app text;
BEGIN
 w:=studio.studio_lock_knowledge_watch(p_location,p_watch,p_token,p_worker_lease);
 IF w.id IS NULL OR p_worker_lease IS NULL THEN RETURN NULL; END IF;
 actor:=w.target#>>'{_watch,actor}'; app:=w.target#>>'{_watch,app}';
 IF w.source_type NOT IN ('youtube_comments','repository_docs') THEN RAISE EXCEPTION 'Invalid companion watch' USING ERRCODE='22023'; END IF;
 key:='knowledge-watch-device:'||p_token||':'||coalesce(p_record::text,'repo');
 SELECT * INTO j FROM studio.studio_jobs WHERE location_id=p_location AND (idempotency_key=key
   OR id::text=w.target#>>ARRAY['_watch','deviceJobs',p_record::text]);
 IF FOUND THEN RETURN to_jsonb(j); END IF;
 IF w.source_type='youtube_comments' THEN
   -- The source-details request reuses the existing browser, comment batching and device approval path.
   SELECT * INTO j FROM studio.studio_jobs WHERE id=(studio.studio_request_source_details(
     p_location,app,actor,p_record,p_url,p_url,md5(p_token::text||p_record::text)::uuid)->>'jobId')::uuid;
   -- An already-active Source Details request can be shared. Persist its ID for this check.
   UPDATE studio.studio_knowledge_watches SET target=jsonb_set(target,'{_watch,deviceJobs}',
      coalesce(target#>'{_watch,deviceJobs}','{}'::jsonb)||jsonb_build_object(p_record::text,j.id))
      WHERE location_id=p_location AND id=p_watch;
   RETURN to_jsonb(j);
 END IF;
 PERFORM studio.studio_lock_ai_manager(p_location,app,actor);
 SELECT * INTO d FROM studio.studio_devices x WHERE x.location_id=p_location AND x.app=app
   AND x.created_by=actor AND x.revoked_at IS NULL AND x.processing_enabled AND NOT x.paused
   AND x.report->>'knowledgeRepositoryVersion'='1' AND x.report->>'knowledgeRepositoryReady'='true'
   AND x.report->'handlers' ? 'studio.knowledge_repository'
   AND x.seen_at>clock_timestamp()-interval '2 minutes'
   ORDER BY x.seen_at DESC LIMIT 1 FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'No ready repository companion' USING ERRCODE='KW004'; END IF;
 j:=studio.studio_enqueue_job(p_location,'studio.knowledge_repository',
   jsonb_build_object('watchId',p_watch,'token',p_token,'repoPath',w.target->'repoPath',
     'includeGlobs',w.target->'includeGlobs','items',coalesce(w.target#>'{_watch,items}','{}'),
     'cursor',w.target#>>'{_watch,cursor}','since',coalesce(w.target#>>'{_watch,repoSince}',w.last_checked_at::text)),key,actor,1);
 UPDATE studio.studio_jobs SET execution_target='device',device_id=d.id WHERE id=j.id RETURNING * INTO j;
 RETURN to_jsonb(j);
END $$;

-- Repository reads are a deterministic device job. All other device calls continue through the existing chain.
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
       ELSIF jsonb_typeof(p_body#>'{result,repositoryFiles}')='array' AND octet_length((p_body->'result')::text)<=30000 THEN
         RETURN to_jsonb(studio.studio_complete_job(j.id,p_body->>'workerId',(p_body->>'leaseToken')::uuid,p_body->'result'));
       END IF;
       RAISE EXCEPTION 'Invalid repository result' USING ERRCODE='22023';
     END IF;
   END IF;
 END IF;
 RETURN studio.studio_source_details_device_command(p_token_hash,p_app,p_operation,p_body,p_estio_authorized_by,p_observed);
END $$;

REVOKE ALL ON FUNCTION
 studio.studio_queue_knowledge_watch(studio.studio_knowledge_watches),
 studio.studio_lock_knowledge_watch(text,uuid,uuid,uuid),
 studio.studio_knowledge_watch_command(text,text,text,uuid,text,jsonb),
 studio.studio_claim_due_knowledge_watches(integer),
 studio.studio_record_knowledge_watch_check(text,uuid,uuid,uuid,text,text,text,jsonb),
 studio.studio_checkpoint_knowledge_watch(text,uuid,uuid,uuid,text,text),
 studio.studio_begin_knowledge_watch(text,uuid,uuid,uuid),
 studio.studio_pin_knowledge_watch_videos(text,uuid,uuid,uuid,jsonb),
 studio.studio_save_knowledge_watch_evidence(text,uuid,uuid,uuid,text,text,text,jsonb,boolean),
 studio.studio_knowledge_watch_video(text,uuid,uuid,uuid,uuid,jsonb),
 studio.studio_knowledge_watch_companion_job(text,uuid,uuid,uuid,uuid,text),
 studio.studio_knowledge_repository_device_command(text,text,text,jsonb,text,jsonb)
 FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
 studio.studio_knowledge_watch_command(text,text,text,uuid,text,jsonb),
 studio.studio_claim_due_knowledge_watches(integer),
 studio.studio_record_knowledge_watch_check(text,uuid,uuid,uuid,text,text,text,jsonb),
 studio.studio_checkpoint_knowledge_watch(text,uuid,uuid,uuid,text,text),
 studio.studio_begin_knowledge_watch(text,uuid,uuid,uuid),
 studio.studio_pin_knowledge_watch_videos(text,uuid,uuid,uuid,jsonb),
 studio.studio_save_knowledge_watch_evidence(text,uuid,uuid,uuid,text,text,text,jsonb,boolean),
 studio.studio_knowledge_watch_video(text,uuid,uuid,uuid,uuid,jsonb),
 studio.studio_knowledge_watch_companion_job(text,uuid,uuid,uuid,uuid,text),
 studio.studio_knowledge_repository_device_command(text,text,text,jsonb,text,jsonb)
 TO service_role;
