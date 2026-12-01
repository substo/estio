-- _watch is reserved for server state. Phase 1 owns the watch table.
CREATE OR REPLACE FUNCTION studio.studio_queue_knowledge_watch(w studio.studio_knowledge_watches)
RETURNS uuid LANGUAGE plpgsql SET search_path='' AS $$
DECLARE token uuid:=gen_random_uuid(); j studio.studio_jobs%rowtype;
BEGIN
 j:=studio.studio_enqueue_job(w.location_id,'studio.knowledge_watch',
   jsonb_build_object('watchId',w.id,'token',token),'knowledge-watch:'||token,
   w.target#>>'{_watch,actor}',20);
 UPDATE studio.studio_knowledge_watches SET target=jsonb_set(target,'{_watch}',
   ((target->'_watch')-'deviceJobs'-'videos'-'discoveryJob')||jsonb_build_object('token',token,'leaseUntil',clock_timestamp()+interval '90 minutes')),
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

-- A stable internal definition supplies the existing discovery run's schedule foreign key.
-- Watches retain their own due time and recorded account. They never activate a recurring schedule.
CREATE OR REPLACE FUNCTION studio.studio_knowledge_watch_discovery(
 p_location text,p_watch uuid,p_token uuid,p_worker_lease uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w studio.studio_knowledge_watches%rowtype; j studio.studio_jobs%rowtype;
 actor text; actor_app text; connection uuid; schedule_id constant uuid:='00000000-0000-4000-8000-000000000004';
 run jsonb;
BEGIN
 w:=studio.studio_lock_knowledge_watch(p_location,p_watch,p_token,p_worker_lease);
 IF w.id IS NULL OR p_worker_lease IS NULL OR w.source_type<>'youtube_channel' THEN RETURN NULL; END IF;
 IF w.target#>>'{_watch,discoveryJob}' IS NOT NULL THEN
   SELECT * INTO STRICT j FROM studio.studio_jobs
     WHERE location_id=p_location AND id=(w.target#>>'{_watch,discoveryJob}')::uuid;
 ELSE
   actor:=w.target#>>'{_watch,actor}'; actor_app:=w.target#>>'{_watch,app}';
   SELECT version INTO connection FROM studio.platform_google_youtube_connections
     WHERE clerk_user_id=actor AND platform_google_youtube_connections.app=actor_app;
   IF connection IS NULL THEN RAISE EXCEPTION 'Connect YouTube in the authorizing account' USING ERRCODE='KW005'; END IF;
   INSERT INTO studio.studio_schedules(location_id,id,preset_id,focus,interval_hours,daily_time,updated_by)
   VALUES(p_location,schedule_id,'youtube-discovery','',24,'00:00',actor)
   ON CONFLICT(location_id,id) DO NOTHING;
   run:=studio.studio_run_youtube_schedule_now(p_location,actor_app,actor,schedule_id,1,p_token,connection,
     'approved_channel',w.target->>'channelId','Watched channel',true);
   UPDATE studio.studio_jobs SET payload=payload||jsonb_build_object('knowledgeWatchId',p_watch,'knowledgeWatchToken',p_token)
     WHERE location_id=p_location AND id=(run->>'jobId')::uuid RETURNING * INTO j;
   UPDATE studio.studio_knowledge_watches SET target=jsonb_set(target,'{_watch,discoveryJob}',to_jsonb(j.id))
     WHERE location_id=p_location AND id=p_watch;
 END IF;
 RETURN jsonb_build_object('id',j.id,'status',j.status);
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
 IF w.source_type NOT IN ('youtube_comments','repository_docs') THEN RAISE EXCEPTION 'Invalid companion watch' USING ERRCODE='22023'; END IF;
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
 studio.studio_knowledge_watch_discovery(text,uuid,uuid,uuid),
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
 studio.studio_knowledge_watch_discovery(text,uuid,uuid,uuid),
 studio.studio_knowledge_watch_companion_job(text,uuid,uuid,uuid,uuid,text),
 studio.studio_knowledge_repository_device_command(text,text,text,jsonb,text,jsonb)
 TO service_role;

CREATE OR REPLACE FUNCTION studio.studio_lock_youtube_source(p_location text, p_run uuid) RETURNS studio.platform_youtube_schedule_authorizations
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare run studio.studio_youtube_schedule_runs%rowtype; g studio.platform_youtube_schedule_authorizations%rowtype; s studio.studio_schedules%rowtype;
begin
 select * into run from studio.studio_youtube_schedule_runs where location_id=p_location and id=p_run;
 if run.id is null then raise exception 'Discovery run missing' using errcode='22023'; end if;
 if not run.manual then return studio.studio_lock_youtube_schedule(p_location,run.schedule_id,run.activation_token); end if;
 if run.schedule_id='00000000-0000-4000-8000-000000000004'::uuid AND NOT EXISTS (
   SELECT 1 FROM studio.studio_jobs j JOIN studio.studio_knowledge_watches w
     ON w.location_id=j.location_id AND w.id::text=j.payload->>'knowledgeWatchId'
   WHERE j.location_id=p_location AND j.id=run.job_id AND w.enabled
     AND w.source_type='youtube_channel' AND w.target->>'channelId'=run.channel_id
     AND w.target#>>'{_watch,actor}'=run.created_by_clerk_user_id AND w.target#>>'{_watch,app}'=run.actor_app
     AND w.target#>>'{_watch,token}'=j.payload->>'knowledgeWatchToken'
     AND (w.target#>>'{_watch,leaseUntil}')::timestamptz>clock_timestamp()
 ) THEN RAISE EXCEPTION 'Watch authorization changed' USING ERRCODE='42501'; END IF;
 if run.connection_version is null then raise exception 'Manual source authorization removed' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('platform-youtube:'||run.actor_app||':'||run.created_by_clerk_user_id,0));
 select * into run from studio.studio_youtube_schedule_runs where location_id=p_location and id=p_run;
 if run.connection_version is null then raise exception 'Manual source authorization removed' using errcode='42501'; end if;
 perform studio.studio_lock_location_member(p_location,run.actor_app,run.created_by_clerk_user_id);
 select * into s from studio.studio_schedules where location_id=p_location and id=run.schedule_id for share;
 if s.id is null or s.version<>run.schedule_version or s.preset_id<>'youtube-discovery' then raise exception 'Discovery definition changed' using errcode='42501'; end if;
 perform 1 from studio.platform_google_youtube_connections where app=run.actor_app and clerk_user_id=run.created_by_clerk_user_id
 and version=run.connection_version and 'https://www.googleapis.com/auth/youtube.readonly'=any(granted_scopes) for share;
 if not found then raise exception 'Profile grant changed' using errcode='42501'; end if;
 if run.source_mode='approved_channel' then
  perform 1 from studio.studio_youtube_channels where location_id=p_location and channel_id=run.channel_id for share;
  if not found then raise exception 'Channel approval removed' using errcode='42501'; end if;
 end if;
 g.location_id:=p_location; g.schedule_id:=run.schedule_id; g.app:=run.actor_app; g.clerk_user_id:=run.created_by_clerk_user_id;
 g.connection_version:=run.connection_version; g.activation_token:=run.activation_token; g.source_mode:=run.source_mode;
 g.channel_id:=run.channel_id; g.title_prefix:=run.title_prefix; g.expires_at:=run.created_at+interval '1 day';
 return g;
end; $$;

CREATE OR REPLACE FUNCTION studio.studio_attach_youtube_knowledge_intake(p_location text,p_run uuid,p_job uuid,p_worker text,p_lease uuid,p_videos jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE run studio.studio_youtube_schedule_runs%rowtype; g studio.platform_youtube_schedule_authorizations%rowtype;
 watch studio.studio_knowledge_watches%rowtype; t studio.studio_video_transcriptions%rowtype;
 v jsonb; j studio.studio_jobs%rowtype; source_record_id uuid; matches jsonb; specific_watch text;
BEGIN
 run:=studio.studio_lock_youtube_run(p_location,p_run,p_job,p_worker,p_lease);
 g:=studio.studio_lock_youtube_source(p_location,p_run);
 SELECT payload->>'knowledgeWatchId' INTO specific_watch FROM studio.studio_jobs WHERE location_id=p_location AND id=p_job;
 IF g.source_mode IS DISTINCT FROM 'approved_channel' OR run.result IS NULL THEN RETURN; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('watchId',w.id,'subjectId',w.subject_id,'authority',w.authority,'app',g.app,'actor',g.clerk_user_id) ORDER BY w.id),'[]')
 INTO matches FROM studio.studio_knowledge_watches w
 WHERE w.location_id=p_location AND w.source_type='youtube_channel' AND w.enabled
   AND w.target->>'channelId'=g.channel_id
   AND (specific_watch IS NULL OR w.id::text=specific_watch)
   AND (NOT (w.target ? '_watch') OR (w.target#>>'{_watch,actor}'=g.clerk_user_id AND w.target#>>'{_watch,app}'=g.app));
 IF matches='[]' THEN RETURN; END IF;
 FOR v IN SELECT value FROM jsonb_array_elements(p_videos) LIMIT 10 LOOP
  source_record_id:=(v->>'recordId')::uuid;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(run.result->'links') x
    WHERE x->>'recordId'=source_record_id::text AND x->>'videoId'=v->>'videoId') THEN CONTINUE; END IF;
  SELECT * INTO t FROM studio.studio_video_transcriptions x WHERE x.location_id=p_location AND x.record_id=source_record_id
   AND x.id=(v->>'transcriptionId')::uuid;
  IF t.job_id IS NOT NULL THEN
   SELECT * INTO j FROM studio.studio_jobs WHERE location_id=p_location AND id=t.job_id FOR UPDATE;
   SELECT * INTO t FROM studio.studio_video_transcriptions WHERE location_id=p_location AND id=t.id;
   IF NOT t.transcript_applied THEN
    UPDATE studio.studio_jobs SET payload=payload||jsonb_build_object('knowledgeIntake',
      (SELECT jsonb_agg(DISTINCT x) FROM jsonb_array_elements(coalesce(j.payload->'knowledgeIntake','[]')||matches) x)) WHERE id=j.id;
    CONTINUE;
   END IF;
  END IF;
  IF t.transcript_applied OR (v->>'status'='skipped_existing' AND EXISTS (
    SELECT 1 FROM studio.studio_records r WHERE r.location_id=p_location AND r.id=source_record_id AND NOT r.archived
      AND r.payload->>'transcript' ~ '[^[:space:]]'
  )) THEN
   FOR watch IN SELECT * FROM studio.studio_knowledge_watches w WHERE w.location_id=p_location
     AND EXISTS (SELECT 1 FROM jsonb_array_elements(matches) m WHERE (m->>'watchId')::uuid=w.id)
   LOOP
    PERFORM studio.studio_queue_knowledge_intake(p_location,g.app,g.clerk_user_id,source_record_id,watch.subject_id,watch.id,watch.authority);
   END LOOP;
  END IF;
 END LOOP;
END $$;


-- The subject creation command records the account that authorized the subject.
-- Use the command even when an existing flat topic was promoted into this subject.
CREATE OR REPLACE FUNCTION studio.studio_knowledge_synthesis_authorizer(p_location text,p_topic uuid)
RETURNS TABLE(app text,actor text) LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT cmd.request->>'app',cmd.request->>'actor'
 FROM studio.studio_knowledge_topics t
 JOIN studio.studio_knowledge_commands cmd ON cmd.location_id=t.location_id
   AND cmd.request->>'action'='create_subject' AND cmd.result->>'topicId'=t.subject_id::text
 JOIN studio.studio_location_members m ON m.location_id=t.location_id
   AND m.location_app=cmd.request->>'app' AND m.clerk_user_id=cmd.request->>'actor'
 WHERE t.location_id=p_location AND t.id=p_topic
 LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION studio.studio_due_knowledge_synthesis(p_location text)
RETURNS TABLE(topic_id uuid,app text,actor text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT c.topic_id,a.app,a.actor FROM studio.studio_knowledge_synthesis_candidates(p_location) c
 LEFT JOIN LATERAL studio.studio_knowledge_synthesis_authorizer(p_location,c.topic_id) a ON true
 WHERE c.ready ORDER BY c.depth DESC,c.stale_since NULLS FIRST,c.topic_id LIMIT 5;
$$;

CREATE OR REPLACE FUNCTION studio.studio_claim_topic_knowledge_synthesis(
 p_location text,p_topic uuid,p_app text,p_actor text,p_route jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF jsonb_typeof(p_route->'candidates') IS DISTINCT FROM 'array'
   OR jsonb_array_length(p_route->'candidates')>5
   OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_route->'candidates') s
     WHERE coalesce(s->>'kind','') NOT IN ('chatgpt_subscription','openai_key','device_codex','device_claude')
       OR (s->>'kind' IN ('device_codex','device_claude') AND p_actor IS NULL))
 THEN RAISE EXCEPTION 'Invalid background Knowledge synthesis route' USING ERRCODE='22023'; END IF;
 IF p_actor IS NOT NULL THEN
   PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_actor,false);
   IF NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_synthesis_authorizer(p_location,p_topic) a
     WHERE a.app=p_app AND a.actor=p_actor)
   THEN RAISE EXCEPTION 'Subject authorizer changed' USING ERRCODE='42501'; END IF;
 END IF;
 IF NOT pg_try_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0))
   OR NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_synthesis_candidates(p_location) c
     WHERE c.topic_id=p_topic AND c.ready)
 THEN RETURN NULL; END IF;
 RETURN studio.studio_enqueue_knowledge_synthesis_job(p_location,p_topic,p_app,p_actor,p_route,false);
END $$;

REVOKE ALL ON FUNCTION studio.studio_knowledge_synthesis_authorizer(text,uuid),
 studio.studio_due_knowledge_synthesis(text),studio.studio_claim_topic_knowledge_synthesis(text,uuid,text,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.studio_due_knowledge_synthesis(text),
 studio.studio_claim_topic_knowledge_synthesis(text,uuid,text,text,jsonb) TO service_role;

CREATE OR REPLACE FUNCTION studio.studio_queue_knowledge_intake(p_location text,p_app text,p_actor text,p_source uuid,
 p_subject uuid,p_watch uuid,p_authority text,p_transcription uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r studio.studio_records%rowtype; j studio.studio_jobs%rowtype; evidence_key text;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_actor,false);
 PERFORM studio.studio_check_knowledge_intake(p_location,p_subject,p_watch,p_authority);
 IF p_watch IS NOT NULL AND EXISTS (
   SELECT 1 FROM studio.studio_knowledge_watches WHERE location_id=p_location AND id=p_watch AND target ? '_watch'
     AND (target#>>'{_watch,actor}' IS DISTINCT FROM p_actor OR target#>>'{_watch,app}' IS DISTINCT FROM p_app)
 ) THEN RAISE EXCEPTION 'Watch authorizer changed' USING ERRCODE='42501'; END IF;
 SELECT * INTO r FROM studio.studio_records WHERE location_id=p_location AND id=p_source AND kind='reference' AND NOT archived;
 IF NOT FOUND OR (p_transcription IS NOT NULL AND NOT EXISTS (
   SELECT 1 FROM studio.studio_video_transcriptions WHERE location_id=p_location AND id=p_transcription AND record_id=p_source AND transcript_applied
 )) THEN RAISE EXCEPTION 'Saved source evidence unavailable' USING ERRCODE='P0002'; END IF;
 evidence_key:=encode(sha256(convert_to(jsonb_build_array(r.source_url,studio.studio_knowledge_intake_evidence(r.payload))::text,'UTF8')),'hex');
 j:=studio.studio_enqueue_job(p_location,'studio.import_knowledge',jsonb_strip_nulls(jsonb_build_object(
    'app',p_app,'recordId',p_source,'sourceUrl',r.source_url,'subjectId',p_subject,'watchId',p_watch,
    'authority',p_authority,'evidenceKey',evidence_key)),
    'knowledge-intake:'||encode(sha256(convert_to(jsonb_build_array(p_source,p_subject,p_watch,p_authority,evidence_key)::text,'UTF8')),'hex'),
    p_actor,20);
 RETURN j.id;
END $$;


CREATE OR REPLACE FUNCTION studio.studio_start_import_knowledge(p_job_id uuid,p_worker_id text,p_lease_token uuid,p_route jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j studio.studio_jobs%rowtype; r studio.studio_records%rowtype; input_name text; existing uuid; input jsonb;
 subject uuid; watch uuid; v_authority text; app text; actor text;
BEGIN
 SELECT * INTO j FROM studio.studio_jobs WHERE id=p_job_id AND kind='studio.import_knowledge' AND execution_target='hosted'
  AND status='running' AND lease_owner=p_worker_id AND lease_token=p_lease_token AND lease_expires_at>clock_timestamp() FOR UPDATE;
 IF NOT FOUND THEN RETURN '{"state":"lease_lost"}'; END IF;
 IF NOT j.payload ? 'subjectId' THEN
  RETURN studio.studio_start_import_knowledge_before_curator(p_job_id,p_worker_id,p_lease_token);
 END IF;
 subject:=(j.payload->>'subjectId')::uuid; watch:=(j.payload->>'watchId')::uuid; v_authority:=j.payload->>'authority';
 app:=j.payload->>'app'; actor:=j.created_by_clerk_user_id;
 PERFORM studio.studio_lock_knowledge_actor(j.location_id,app,actor,false);
 PERFORM studio.studio_check_knowledge_intake(j.location_id,subject,watch,v_authority);
 IF watch IS NOT NULL THEN
  PERFORM 1 FROM studio.studio_knowledge_watches w
   WHERE w.location_id=j.location_id AND w.id=watch AND w.enabled AND w.authority=v_authority
     AND (NOT (w.target ? '_watch') OR (w.target#>>'{_watch,actor}'=actor AND w.target#>>'{_watch,app}'=app)) FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Watch authorization changed' USING ERRCODE='42501'; END IF;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('idea-review:'||j.location_id,0));
 SELECT * INTO r FROM studio.studio_records WHERE location_id=j.location_id AND id=(j.payload->>'recordId')::uuid
   AND kind='reference' AND NOT archived
   AND encode(sha256(convert_to(jsonb_build_array(source_url,studio.studio_knowledge_intake_evidence(payload))::text,'UTF8')),'hex')=j.payload->>'evidenceKey'
   AND source_url IS NOT DISTINCT FROM (j.payload->>'sourceUrl') FOR SHARE;
 IF NOT FOUND THEN RETURN '{"state":"source_changed"}'; END IF;
 SELECT id INTO existing FROM studio.studio_knowledge_outlines WHERE location_id=j.location_id AND request_id=j.id;
 IF FOUND THEN RETURN jsonb_build_object('state','started','outlineId',existing); END IF;
 input_name:=studio.studio_knowledge_intake_evidence(r.payload)->>0;
 IF input_name IS NULL THEN RETURN '{"state":"no_evidence"}'; END IF;
 input:=studio.studio_outline_input(j.location_id,r.id,r.version,'record_text',input_name);
 SELECT o.id INTO existing FROM studio.studio_knowledge_outlines o
  WHERE o.location_id=j.location_id AND o.source_id=r.id AND o.actor_app=app
   AND o.input_mode='record_text' AND o.input_id=input_name AND o.fingerprint=input->>'fingerprint'
   AND studio.studio_curator_outline_complete(o.location_id,o.id)
  ORDER BY o.created_at DESC,o.id LIMIT 1;
 IF FOUND THEN
  PERFORM studio.studio_queue_knowledge_curate(j.location_id,app,actor,existing,subject,watch,v_authority);
  RETURN jsonb_build_object('state','started','outlineId',existing);
 END IF;
 IF watch IS NOT NULL AND p_route IS NOT NULL AND p_route->'candidates'='[]'::jsonb THEN
  RAISE EXCEPTION 'No watched extraction route available' USING ERRCODE='P2020';
 END IF;
 RETURN '{"state":"started"}'::jsonb||studio.studio_enqueue_knowledge_outline(j.location_id,app,actor,
   jsonb_strip_nulls(jsonb_build_object('requestId',j.id,'sourceId',r.id,'expectedVersion',r.version,'mode','record_text','inputId',input_name,
     'curationVersion',1,'subjectId',subject,'watchId',watch,'authority',v_authority)) || CASE
       WHEN watch IS NOT NULL AND p_route IS NOT NULL
       THEN jsonb_build_object('provider','location_order','route',p_route)
       ELSE '{"provider":"subscription","confirmSubscription":true,"confirmPaid":false}'::jsonb END);
END $$;


CREATE OR REPLACE FUNCTION studio.studio_start_import_knowledge(p_job_id uuid,p_worker_id text,p_lease_token uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT studio.studio_start_import_knowledge(p_job_id,p_worker_id,p_lease_token,NULL);
$$;

REVOKE ALL ON FUNCTION studio.studio_start_import_knowledge(uuid,text,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.studio_start_import_knowledge(uuid,text,uuid,jsonb) TO service_role;

CREATE OR REPLACE FUNCTION studio.studio_enqueue_discovered_video_transcriptions(p_location text,p_run uuid,p_job uuid,p_worker text,p_lease uuid,p_context jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
declare run studio.studio_youtube_schedule_runs%rowtype; g studio.platform_youtube_schedule_authorizations%rowtype; link jsonb; v_out jsonb:='[]'; gate jsonb; rec uuid; vid text; r jsonb; sug studio.studio_video_transcriptions%rowtype; k text;
begin
 run:=studio.studio_lock_youtube_run(p_location,p_run,p_job,p_worker,p_lease);
 if run.result is null then raise exception 'Discovery result required' using errcode='22023'; end if;
 g:=studio.studio_lock_youtube_source(p_location,p_run);
 perform studio.studio_lock_ai_manager(p_location,g.app,g.clerk_user_id);
 perform pg_advisory_xact_lock(hashtextextended('video:'||p_location,0));
 gate:=studio.studio_video_gate(coalesce(p_context,'{}'::jsonb));
 for link in select value from jsonb_array_elements(coalesce(run.result->'links','[]'::jsonb)) limit 10 loop
  rec:=(link->>'recordId')::uuid; vid:=link->>'videoId'; k:='discovery:'||p_run::text||':'||vid;
  if vid is null or vid !~ '^[A-Za-z0-9_-]{11}$' or not exists(select 1 from studio.studio_records x where x.location_id=p_location and x.id=rec and x.kind='reference' and x.source_url='https://www.youtube.com/watch?v='||vid) then continue; end if;
  if exists (select 1 from studio.studio_jobs j where j.location_id=p_location and j.id=p_job and j.payload ? 'knowledgeWatchId')
   and not exists (select 1 from studio.studio_records x where x.location_id=p_location and x.id=rec
     and coalesce(btrim(x.payload->>'transcript'),'')<>'')
   and exists (select 1 from studio.studio_video_transcriptions t where t.location_id=p_location and t.record_id=rec
     and t.origin='approved_channel' and (t.error_code='relevance_low' or t.status='failed')) then
   -- Keep unchanged failed or irrelevant videos from repeatedly running the paid-free relevance model.
   r:=jsonb_build_object('status','skipped_existing','reused',true);
  elsif g.source_mode='approved_channel' and exists(select 1 from studio.studio_youtube_channels where location_id=p_location and channel_id=g.channel_id) then
   r:=studio.studio_video_enqueue_core(p_location,g.app,g.clerk_user_id,rec,'approved_channel',k,gate,false);
  else
   -- Unapproved channels (search/subscription) are suggestions only: no job, no download.
   if exists(select 1 from studio.studio_video_transcriptions where location_id=p_location and request_key=k)
    or exists(select 1 from studio.studio_video_transcriptions where location_id=p_location and record_id=rec and status in ('queued','running','ready','partial','suggested'))
    or exists(select 1 from studio.studio_records x where x.location_id=p_location and x.id=rec and coalesce(btrim(x.payload->>'transcript'),'')<>'') then
    r:=jsonb_build_object('status','skipped_existing');
   else
    insert into studio.studio_video_transcriptions(location_id,record_id,video_id,origin,actor_app,actor_id,request_key,status,gated,error_code,error_message)
     values(p_location,rec,vid,'discovery_suggestion',g.app,g.clerk_user_id,k,'suggested',false,'channel_not_approved','Suggested only: this channel is not approved for automatic transcription.') returning * into sug;
    r:=jsonb_build_object('transcriptionId',sug.id,'status','suggested');
   end if;
  end if;
  v_out:=v_out||jsonb_build_array(r||jsonb_build_object('recordId',rec,'videoId',vid));
 end loop;
 return jsonb_build_object('videos',v_out);
end $$;
