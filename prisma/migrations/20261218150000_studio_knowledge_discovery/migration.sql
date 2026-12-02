BEGIN;

ALTER TABLE studio.studio_knowledge_topics
 ADD COLUMN discovery_enabled boolean NOT NULL DEFAULT true,
 ADD COLUMN discovery_due_at timestamptz NOT NULL DEFAULT (now()+interval '7 days'),
 ADD COLUMN discovery_authorizer jsonb;
CREATE INDEX studio_knowledge_discovery_due ON studio.studio_knowledge_topics(discovery_due_at,location_id,id)
 WHERE subject_id=id AND discovery_enabled;

CREATE TABLE studio.studio_knowledge_source_suggestions (
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 location_id text NOT NULL,
 subject_id uuid NOT NULL,
 platform text NOT NULL CHECK (platform IN ('youtube','website','docs','blog','changelog','podcast','forum','community','facebook','x','instagram','tiktok','linkedin','reddit','other')),
 url text NOT NULL CHECK (char_length(url)<=2048 AND url ~ '^https?://'),
 handle text,
 title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 180),
 why_relevant text NOT NULL CHECK (char_length(why_relevant) BETWEEN 1 AND 600),
 sample_evidence jsonb NOT NULL CHECK (jsonb_typeof(sample_evidence)='object'),
 activity_hint text,
 authority text NOT NULL CHECK (authority IN ('official','internal','expert','community')),
 source_type text CHECK (source_type IN ('youtube_channel','web_page','web_section','rss')),
 watchable boolean GENERATED ALWAYS AS (source_type IS NOT NULL) STORED,
 status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','accepted','dismissed','saved_reference')),
 decided_by text,
 decided_at timestamptz,
 created_watch_id uuid,
 discovered_by_job_id uuid,
 normalized_key text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (location_id,id),
 UNIQUE (location_id,subject_id,normalized_key),
 FOREIGN KEY (location_id,subject_id) REFERENCES studio.studio_knowledge_topics(location_id,id) ON DELETE CASCADE,
 FOREIGN KEY (location_id,created_watch_id) REFERENCES studio.studio_knowledge_watches(location_id,id) ON DELETE SET NULL (created_watch_id),
 FOREIGN KEY (discovered_by_job_id) REFERENCES studio.studio_jobs(id) ON DELETE SET NULL
);
ALTER TABLE studio.studio_knowledge_source_suggestions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON studio.studio_knowledge_source_suggestions FROM PUBLIC;
GRANT SELECT ON studio.studio_knowledge_source_suggestions TO service_role;
CREATE INDEX studio_knowledge_suggestions_new ON studio.studio_knowledge_source_suggestions(location_id,subject_id,platform,created_at) WHERE status='new';

-- Normalize the origin, trailing slash and fragment. Preserve case-sensitive paths and meaningful query parameters.
CREATE FUNCTION studio.studio_knowledge_source_key(p_url text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
 SELECT lower(regexp_replace(parts[1],'^www\.','','i'))||rtrim(coalesce(parts[2],''),'/')||coalesce(parts[3],'')
 FROM regexp_match(p_url,'^https?://([^/?#]+)([^?#]*)(\?[^#]*)?', 'i') parts
$$;

CREATE FUNCTION studio.studio_match_knowledge_suggestion_watch(p_location text,p_subject uuid,p_key text)
RETURNS uuid LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT id FROM studio.studio_knowledge_watches
 WHERE location_id=p_location AND subject_id=p_subject AND (CASE
  WHEN source_type='youtube_channel' AND target ? 'channelId' THEN 'youtube.com/channel/'||(target->>'channelId')
  ELSE studio.studio_knowledge_source_key(target->>'url') END)=p_key
 ORDER BY id LIMIT 1
$$;

CREATE FUNCTION studio.studio_record_knowledge_suggestions(p_location text,p_subject uuid,p_job uuid,p_sources jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE item jsonb; k text; added integer:=0; inserted integer;
BEGIN
 PERFORM 1 FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=p_subject AND subject_id=id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Subject unavailable' USING ERRCODE='P0002'; END IF;
 IF p_job IS NOT NULL AND NOT EXISTS (SELECT 1 FROM studio.studio_jobs WHERE location_id=p_location AND id=p_job
    AND kind='studio.knowledge_discover' AND payload->>'subjectId'=p_subject::text AND status IN ('running','succeeded')) THEN
   RAISE EXCEPTION 'Discovery job unavailable' USING ERRCODE='P0002';
 END IF;
 IF jsonb_typeof(p_sources) IS DISTINCT FROM 'array' OR jsonb_array_length(p_sources)>25 OR octet_length(p_sources::text)>28000
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_sources) x GROUP BY x->>'platform' HAVING count(*)>5) THEN
   RAISE EXCEPTION 'Invalid source suggestions' USING ERRCODE='22023';
 END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p_sources) LOOP
   k:=studio.studio_knowledge_source_key(item->>'url');
   IF studio.studio_match_knowledge_suggestion_watch(p_location,p_subject,k) IS NOT NULL THEN CONTINUE; END IF;
   IF EXISTS (SELECT 1 FROM studio.studio_knowledge_source_suggestions WHERE location_id=p_location AND subject_id=p_subject
     AND platform=item->>'platform' AND handle IS NOT NULL AND lower(ltrim(handle,'@'))=lower(ltrim(item->>'handle','@'))) THEN CONTINUE; END IF;
   INSERT INTO studio.studio_knowledge_source_suggestions(location_id,subject_id,platform,url,handle,title,why_relevant,
     sample_evidence,activity_hint,authority,source_type,normalized_key,discovered_by_job_id)
   VALUES(p_location,p_subject,item->>'platform',item->>'url',item->>'handle',item->>'title',item->>'whyRelevant',
     item->'sampleEvidence',item->>'activityHint',item->>'authority',item->>'sourceType',k,p_job)
   ON CONFLICT(location_id,subject_id,normalized_key) DO NOTHING;
   GET DIAGNOSTICS inserted=ROW_COUNT;
   added:=added+inserted;
 END LOOP;
 RETURN added;
END $$;

CREATE FUNCTION studio.studio_knowledge_suggestion_command(p_location text,p_app text,p_user text,p_request uuid,p_subject uuid,p_action text,p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s studio.studio_knowledge_source_suggestions%rowtype; command jsonb; result jsonb; watch uuid; target jsonb;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
 command:=jsonb_build_object('actor',p_user,'app',p_app,'action','suggestion.'||p_action,'subject',p_subject,'input',p_input);
 result:=studio.studio_knowledge_request_replay(p_location,p_request,command);
 IF result IS NOT NULL THEN RETURN result; END IF;
 PERFORM 1 FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=p_subject AND subject_id=id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Subject unavailable' USING ERRCODE='P0002'; END IF;
 IF p_action='paste' THEN
   result:=jsonb_build_object('added',studio.studio_record_knowledge_suggestions(p_location,p_subject,NULL,p_input->'sources'));
 ELSIF p_action='weekly' AND jsonb_typeof(p_input->'enabled')='boolean' THEN
   UPDATE studio.studio_knowledge_topics SET discovery_enabled=(p_input->>'enabled')::boolean,
    discovery_authorizer=jsonb_build_object('app',p_app,'actor',p_user)
    WHERE location_id=p_location AND id=p_subject;
   result:=p_input;
 ELSE
   SELECT * INTO s FROM studio.studio_knowledge_source_suggestions WHERE location_id=p_location AND subject_id=p_subject
     AND id=(p_input->>'id')::uuid FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Suggestion unavailable' USING ERRCODE='P0002'; END IF;
   IF s.status<>'new' THEN RAISE EXCEPTION 'Suggestion already decided' USING ERRCODE='40001'; END IF;
   IF p_action='dismiss' THEN s.status:='dismissed';
   ELSIF p_action='reference' AND NOT s.watchable THEN s.status:='saved_reference';
   ELSIF p_action IN ('auto','ask') AND s.watchable THEN
     watch:=studio.studio_match_knowledge_suggestion_watch(p_location,p_subject,s.normalized_key);
     IF watch IS NOT NULL THEN RAISE EXCEPTION 'Source already watched' USING ERRCODE='23505'; END IF;
     target:=jsonb_build_object('url',s.url);
     IF s.source_type='youtube_channel' THEN
       target:=target||jsonb_build_object('channelId',substring(s.url from '/channel/(UC[A-Za-z0-9_-]{22})$'));
       IF NOT EXISTS (SELECT 1 FROM studio.studio_youtube_channels WHERE location_id=p_location AND channel_id=target->>'channelId') THEN
         PERFORM studio.studio_youtube_channel(p_location,p_app,p_user,target->>'channelId',s.title,false);
       END IF;
     ELSIF s.source_type='web_section' THEN
       target:=target||jsonb_build_object('includePathPrefix',coalesce(nullif(rtrim(substring(s.url from '^https?://[^/]+(/[^?]*)'),'/'),''),'/'));
     END IF;
     result:=studio.studio_knowledge_watch_command(p_location,p_app,p_user,gen_random_uuid(),'create',
       jsonb_build_object('subjectId',p_subject,'sourceType',s.source_type,'target',target,'authority',s.authority,
       'cadenceHours',168,'trustAutoApply',p_action='auto'));
     watch:=(result->>'id')::uuid;
     s.status:='accepted';
   ELSE RAISE EXCEPTION 'Invalid source decision' USING ERRCODE='22023';
   END IF;
   UPDATE studio.studio_knowledge_source_suggestions SET status=s.status,decided_by=p_user,decided_at=clock_timestamp(),
     created_watch_id=watch WHERE location_id=p_location AND id=s.id;
   result:=jsonb_build_object('id',s.id,'status',s.status,'watchId',watch);
 END IF;
 INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result) VALUES(p_location,p_request,command,result);
 RETURN result;
END $$;

-- Uses the same restricted subscription route and Location research model defaults as onboarding.
CREATE FUNCTION studio.studio_knowledge_discovery_route(d studio.studio_devices) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object('requested',plan->'requested','candidates',coalesce((
   SELECT jsonb_agg(step ORDER BY n) FROM jsonb_array_elements(plan->'candidates') WITH ORDINALITY a(step,n)
   CROSS JOIN LATERAL (SELECT substring(step->>'kind' from 8) AS provider) p
   WHERE d.report#>>ARRAY[provider,'ready']='true' AND d.report#>>ARRAY[provider,'authenticated']='true'
     AND d.report#>>ARRAY[provider,'loginMethod']=CASE provider WHEN 'codex' THEN 'chatgpt' ELSE 'claudeai' END
     AND d.report#>>ARRAY['capacity',provider]='true'
 ),'[]'))
 FROM studio.studio_device_local_ai_route(d,'research') plan
 WHERE d.revoked_at IS NULL AND NOT d.paused AND d.processing_enabled
   AND 'studio.onboarding_research'=ANY(d.allowed_kinds)
   AND d.seen_at BETWEEN statement_timestamp()-interval '90 seconds' AND statement_timestamp()
   AND coalesce(d.report->>'draining','false')='false'
   AND coalesce(d.report->'processingBlocked','[]')='[]' AND d.report->>'knowledgeDiscoveryVersion'='1'
   AND d.report->'handlers' ? 'studio.knowledge_discover'
$$;

CREATE FUNCTION studio.studio_due_knowledge_discovery(p_limit integer)
RETURNS TABLE(location_id text,subject_id uuid,app text,actor text)
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT t.location_id,t.id,m.location_app,m.clerk_user_id
 FROM studio.studio_knowledge_topics t JOIN studio.studio_location_members m
 ON m.location_id=t.location_id AND m.location_app=coalesce(t.discovery_authorizer->>'app',t.payload->>'actor_app')
   AND m.clerk_user_id=coalesce(t.discovery_authorizer->>'actor',t.payload->>'created_by_clerk_user_id')
   AND m.role IN ('owner','admin')
 WHERE t.subject_id=t.id AND t.discovery_enabled AND t.discovery_due_at<=statement_timestamp()
 AND EXISTS (SELECT 1 FROM studio.studio_devices d WHERE d.location_id=t.location_id AND d.app=m.location_app
   AND d.created_by=m.clerk_user_id AND jsonb_array_length(studio.studio_knowledge_discovery_route(d)->'candidates')>0)
 ORDER BY t.discovery_due_at,t.location_id,t.id LIMIT greatest(0,least(p_limit,25))
$$;

CREATE FUNCTION studio.studio_request_knowledge_discovery(p_location text,p_app text,p_user text,p_subject uuid,p_request uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE t studio.studio_knowledge_topics%rowtype; device uuid; plan jsonb; j studio.studio_jobs%rowtype;
 command jsonb; result jsonb; snapshot jsonb;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
 command:=jsonb_build_object('actor',p_user,'app',p_app,'action','discovery.run','subject',p_subject);
 IF p_request IS NOT NULL THEN
   result:=studio.studio_knowledge_request_replay(p_location,p_request,command);
   IF result IS NOT NULL THEN RETURN result; END IF;
 END IF;
 SELECT * INTO t FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=p_subject AND subject_id=id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Subject unavailable' USING ERRCODE='P0002'; END IF;
 IF p_request IS NULL AND (NOT t.discovery_enabled OR t.discovery_due_at>clock_timestamp()
   OR p_app IS DISTINCT FROM coalesce(t.discovery_authorizer->>'app',t.payload->>'actor_app')
   OR p_user IS DISTINCT FROM coalesce(t.discovery_authorizer->>'actor',t.payload->>'created_by_clerk_user_id')) THEN
   RETURN jsonb_build_object('outcome','not_due');
 END IF;
 UPDATE studio.studio_jobs SET status='cancelled',finished_at=clock_timestamp(),updated_at=clock_timestamp()
 WHERE location_id=p_location AND kind='studio.knowledge_discover' AND payload->>'subjectId'=p_subject::text
 AND status='queued' AND created_at<clock_timestamp()-interval '1 day';
 SELECT * INTO j FROM studio.studio_jobs WHERE location_id=p_location AND kind='studio.knowledge_discover'
 AND payload->>'subjectId'=p_subject::text AND status IN ('queued','running') ORDER BY created_at DESC LIMIT 1;
 IF FOUND THEN
   result:=jsonb_build_object('outcome','already_queued','jobId',j.id);
 ELSE
   SELECT d.id,r.plan INTO device,plan FROM studio.studio_devices d
   CROSS JOIN LATERAL (SELECT studio.studio_knowledge_discovery_route(d) AS plan) r
   WHERE d.location_id=p_location AND d.app=p_app AND d.created_by=p_user AND jsonb_array_length(r.plan->'candidates')>0
   ORDER BY d.seen_at DESC,d.id LIMIT 1;
   IF device IS NULL THEN RETURN jsonb_build_object('outcome','route_unavailable'); END IF;
   snapshot:=jsonb_build_object('name',t.payload->>'name','goal',left(t.payload#>>'{subject,goal}',800),
     'lenses',coalesce(t.payload#>'{subject,lenses}','[]'),
     'watches',coalesce((SELECT jsonb_agg(w) FROM (
       SELECT source_type AS "sourceType",left(coalesce(target->>'url',target->>'channelId','Repository docs'),300) AS source
       FROM studio.studio_knowledge_watches WHERE location_id=p_location AND subject_id=p_subject ORDER BY id LIMIT 30
     ) w),'[]'),
     'knownKeys',coalesce((SELECT jsonb_agg(k.normalized_key) FROM (
       SELECT left(normalized_key,200) AS normalized_key FROM studio.studio_knowledge_source_suggestions
       WHERE location_id=p_location AND subject_id=p_subject ORDER BY (status='dismissed') DESC,created_at DESC LIMIT 30
     ) k),'[]'));
   j:=studio.studio_enqueue_job(p_location,'studio.knowledge_discover',
     jsonb_build_object('subjectId',p_subject,'snapshot',snapshot,'promptVersion','studio.knowledge-discover.v1'),
     'knowledge-discover:'||coalesce(p_request,gen_random_uuid()),p_user,1);
   UPDATE studio.studio_jobs SET execution_target='device',device_id=device,route=plan WHERE id=j.id;
   result:=jsonb_build_object('outcome','queued','jobId',j.id);
 END IF;
 UPDATE studio.studio_knowledge_topics SET discovery_due_at=clock_timestamp()+interval '7 days'
 WHERE location_id=p_location AND id=p_subject;
 IF p_request IS NOT NULL THEN
   INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result) VALUES(p_location,p_request,command,result);
 END IF;
 RETURN result;
END $$;

CREATE INDEX studio_knowledge_discover_subject_jobs ON studio.studio_jobs(location_id,(payload->>'subjectId'),created_at DESC)
 WHERE kind='studio.knowledge_discover';

CREATE FUNCTION studio.studio_knowledge_discovery_device_command(
 p_token_hash text,p_app text,p_operation text,p_body jsonb,p_estio_authorized_by text DEFAULT NULL,p_observed jsonb DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d studio.studio_devices%rowtype; j studio.studio_jobs%rowtype; reply jsonb; step jsonb; added integer; completed boolean;
BEGIN
 IF p_operation IN ('claim','extend','complete','fail') THEN
   SELECT * INTO d FROM studio.studio_devices WHERE token_hash=p_token_hash AND app=p_app AND revoked_at IS NULL;
   IF NOT FOUND OR (d.app='estio' AND p_estio_authorized_by IS DISTINCT FROM d.created_by) THEN
     RAISE EXCEPTION 'Device authentication failed' USING ERRCODE='42501';
   END IF;
   IF p_operation='claim' AND p_body->>'knowledgeDiscoveryReady'='true' THEN
     IF coalesce(p_body->>'workerId','') !~ '^[A-Za-z0-9:._-]{1,100}$' OR
       coalesce(p_body->>'leaseSeconds','') !~ '^[0-9]{2,4}$' OR (p_body->>'leaseSeconds')::integer NOT BETWEEN 10 AND 3600 THEN
       RAISE EXCEPTION 'Invalid lease' USING ERRCODE='22023';
     END IF;
     PERFORM studio.studio_lock_knowledge_actor(d.location_id,d.app,d.created_by,true);
     SELECT * INTO d FROM studio.studio_devices WHERE id=d.id AND revoked_at IS NULL FOR UPDATE;
     IF d.processing_enabled AND NOT d.paused AND d.report->>'knowledgeDiscoveryVersion'='1'
       AND 'studio.onboarding_research'=ANY(d.allowed_kinds)
       AND NOT EXISTS (SELECT 1 FROM studio.studio_jobs WHERE device_id=d.id AND status='running' AND lease_expires_at>clock_timestamp()) THEN
       SELECT * INTO j FROM studio.studio_jobs WHERE location_id=d.location_id AND device_id=d.id
         AND created_by_clerk_user_id=d.created_by AND execution_target='device' AND kind='studio.knowledge_discover'
         AND status='queued' AND run_after<=clock_timestamp() AND created_at>=clock_timestamp()-interval '1 day'
       ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED;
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
       AND device_id=d.id AND created_by_clerk_user_id=d.created_by AND execution_target='device' AND kind='studio.knowledge_discover';
     IF FOUND THEN
       PERFORM studio.studio_lock_knowledge_actor(d.location_id,d.app,d.created_by,true);
       SELECT * INTO d FROM studio.studio_devices WHERE id=d.id AND revoked_at IS NULL FOR SHARE;
       -- Lock subject before job, as enqueue and suggestion decisions do.
       PERFORM 1 FROM studio.studio_knowledge_topics WHERE location_id=j.location_id AND id=(j.payload->>'subjectId')::uuid AND subject_id=id FOR UPDATE;
       IF NOT FOUND OR d.id IS NULL OR NOT d.processing_enabled OR d.paused
         OR NOT ('studio.onboarding_research'=ANY(d.allowed_kinds)) THEN
         RETURN CASE WHEN p_operation='fail' THEN to_jsonb('lease_lost'::text) ELSE 'false'::jsonb END;
       END IF;
       SELECT * INTO j FROM studio.studio_jobs WHERE id=j.id FOR UPDATE;
       IF j.status<>'running' OR j.lease_owner IS DISTINCT FROM p_body->>'workerId' OR
          j.lease_token IS DISTINCT FROM (p_body->>'leaseToken')::uuid OR j.lease_expires_at<=clock_timestamp() THEN
         RETURN CASE WHEN p_operation='fail' THEN to_jsonb('lease_lost'::text) ELSE 'false'::jsonb END;
       END IF;
       IF p_operation='extend' THEN
         RETURN to_jsonb(studio.studio_extend_job_lease(j.id,j.lease_owner,j.lease_token,(p_body->>'leaseSeconds')::integer));
       ELSIF p_operation='fail' THEN
         RETURN to_jsonb(studio.studio_fail_job(j.id,j.lease_owner,j.lease_token,p_body#>>'{failure,code}',
           left(p_body#>>'{failure,message}',300),false,NULL));
       END IF;
       reply:=p_body->'result';
       SELECT value INTO step FROM jsonb_array_elements(j.route->'candidates') WHERE value->>'kind'='device_'||(reply->>'provider')
         AND coalesce(value->>'model','native-default')=reply->>'model';
       IF step IS NULL OR octet_length(reply::text)>28000 OR jsonb_typeof(reply->'sources') IS DISTINCT FROM 'array' THEN
         RAISE EXCEPTION 'Invalid Discovery result' USING ERRCODE='22023';
       END IF;
       completed:=studio.studio_complete_job(j.id,j.lease_owner,j.lease_token,reply-'sources'||jsonb_build_object('count',jsonb_array_length(reply->'sources')));
       IF completed THEN
         added:=studio.studio_record_knowledge_suggestions(j.location_id,(j.payload->>'subjectId')::uuid,j.id,reply->'sources');
         UPDATE studio.studio_jobs SET result=result||jsonb_build_object('added',added) WHERE id=j.id;
       END IF;
       RETURN to_jsonb(completed);
     END IF;
   END IF;
 END IF;
 RETURN studio.studio_knowledge_repository_device_command(p_token_hash,p_app,p_operation,p_body,p_estio_authorized_by,p_observed);
END $$;

REVOKE ALL ON FUNCTION studio.studio_knowledge_source_key(text),studio.studio_match_knowledge_suggestion_watch(text,uuid,text),
 studio.studio_knowledge_discovery_route(studio.studio_devices),studio.studio_record_knowledge_suggestions(text,uuid,uuid,jsonb),
 studio.studio_knowledge_suggestion_command(text,text,text,uuid,uuid,text,jsonb),studio.studio_due_knowledge_discovery(integer),
 studio.studio_request_knowledge_discovery(text,text,text,uuid,uuid),studio.studio_knowledge_discovery_device_command(text,text,text,jsonb,text,jsonb)
 FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.studio_record_knowledge_suggestions(text,uuid,uuid,jsonb),
 studio.studio_knowledge_suggestion_command(text,text,text,uuid,uuid,text,jsonb),studio.studio_due_knowledge_discovery(integer),
 studio.studio_request_knowledge_discovery(text,text,text,uuid,uuid),studio.studio_knowledge_discovery_device_command(text,text,text,jsonb,text,jsonb)
 TO service_role;

ALTER TABLE studio.studio_knowledge_topics ADD COLUMN setup_application jsonb;

-- Use the existing agent thread/turn foreign key and runner. This backing record has no pipeline content.
CREATE FUNCTION studio.studio_prepare_knowledge_setup(p_location text,p_app text,p_user text,p_subject uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE title text;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
 SELECT payload->>'name' INTO title FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=p_subject AND subject_id=id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Subject unavailable' USING ERRCODE='P0002'; END IF;
 INSERT INTO studio.studio_records(location_id,id,kind,title,payload,created_by_clerk_user_id)
 VALUES(p_location,p_subject,'content',title,
   '{"knowledgeSetup":true,"creation":{"schema":1,"source":null,"brief":"","direction":{"choice":"conversation","publisher":"","viewer":"","goal":"","angle":"","rationale":""},"stages":{},"history":[]}}',p_user)
 ON CONFLICT(location_id,id) DO NOTHING;
END $$;

ALTER FUNCTION studio.studio_build_selected_text_snapshot(text,jsonb,text,text) RENAME TO studio_build_snapshot_before_setup;
CREATE FUNCTION studio.studio_build_selected_text_snapshot(p_location_id text,p_selection jsonb,p_focus text,p_workflow text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE snap jsonb; root studio.studio_knowledge_topics%rowtype;
BEGIN
 snap:=studio.studio_build_snapshot_before_setup(p_location_id,p_selection,p_focus,p_workflow);
 IF snap->>'mode' IS DISTINCT FROM 'studio_agent' THEN RETURN snap; END IF;
 SELECT t.* INTO root FROM studio.studio_knowledge_topics t JOIN studio.studio_records r USING(location_id,id)
 WHERE t.location_id=p_location_id AND t.id::text=snap#>>'{ideas,0,id}' AND t.subject_id=t.id AND r.payload->'knowledgeSetup'='true';
 IF NOT FOUND THEN RETURN snap; END IF;
 RETURN (snap-ARRAY['ourBusiness','profile','template','sources','audience','observations','researchScope','researchTopics','webSources','length'])
   ||jsonb_build_object('knowledgeConsumerVersion',1,'contract',4,'sources','[]'::jsonb,'observations','[]'::jsonb,
     'knowledgeSetup',jsonb_build_object('subjectId',root.id,'name',root.payload->>'name','savedPlan',root.setup_application->'plan'));
END $$;

ALTER FUNCTION studio.studio_pick_text_device(text,text,text,text,jsonb,jsonb,text,uuid) RENAME TO studio_pick_text_device_before_setup;
CREATE FUNCTION studio.studio_pick_text_device(p_location text,p_app text,p_user text,p_workflow text,p_command jsonb,p_snapshot jsonb,p_provider text,p_device uuid)
RETURNS studio.studio_devices LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT d.* FROM studio.studio_pick_text_device_before_setup(p_location,p_app,p_user,p_workflow,p_command,p_snapshot,p_provider,p_device) d
 WHERE NOT p_snapshot ? 'knowledgeSetup' OR d.report->>'knowledgeDiscoveryVersion'='1'
$$;

CREATE FUNCTION studio.studio_apply_knowledge_setup(p_location text,p_app text,p_user text,p_request uuid,p_subject uuid,p_turn uuid,p_index integer,p_undo boolean)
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
   AND r.snapshot#>>'{knowledgeSetup,subjectId}'=p_subject::text AND r.prompt_version='studio.agent.v5';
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

REVOKE ALL ON FUNCTION studio.studio_prepare_knowledge_setup(text,text,text,uuid),studio.studio_apply_knowledge_setup(text,text,text,uuid,uuid,uuid,integer,boolean),
 studio.studio_build_selected_text_snapshot(text,jsonb,text,text),studio.studio_pick_text_device(text,text,text,text,jsonb,jsonb,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.studio_prepare_knowledge_setup(text,text,text,uuid),studio.studio_apply_knowledge_setup(text,text,text,uuid,uuid,uuid,integer,boolean),
 studio.studio_build_selected_text_snapshot(text,jsonb,text,text) TO service_role;
COMMIT;
