CREATE TABLE studio.studio_knowledge_learn_projects (
 location_id text NOT NULL,
 subject_id uuid NOT NULL,
 run_id uuid NOT NULL,
 app text NOT NULL CHECK (app IN ('estio','substo')),
 actor_id text NOT NULL,
 target jsonb NOT NULL CHECK (jsonb_typeof(target)='object' AND octet_length(target::text)<=2400),
 state jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(state)='object' AND octet_length(state::text)<=620000),
 status text NOT NULL CHECK (status IN ('estimating','estimated','running','paused','complete','cancelled')),
 job_id uuid REFERENCES studio.studio_jobs(id) ON DELETE SET NULL,
 next_check_at timestamptz,
 started_at timestamptz,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(location_id,subject_id),
 FOREIGN KEY(location_id,subject_id) REFERENCES studio.studio_knowledge_topics(location_id,id) ON DELETE CASCADE
);
CREATE INDEX studio_knowledge_learn_due ON studio.studio_knowledge_learn_projects(status,next_check_at,updated_at);

CREATE TABLE studio.studio_knowledge_learn_areas (
 location_id text NOT NULL,
 subject_id uuid NOT NULL,
 topic_id uuid NOT NULL,
 name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
 result jsonb NOT NULL CHECK (jsonb_typeof(result)='object' AND octet_length(result::text)<=46000),
 commit_sha text CHECK (commit_sha ~ '^[a-f0-9]{40}([a-f0-9]{24})?$'),
 stale boolean NOT NULL DEFAULT false,
 PRIMARY KEY(location_id,topic_id),
 FOREIGN KEY(location_id,topic_id,subject_id) REFERENCES studio.studio_knowledge_topics(location_id,id,subject_id) ON DELETE CASCADE
);

CREATE TABLE studio.studio_knowledge_learn_questions (
 location_id text NOT NULL,
 subject_id uuid NOT NULL,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 identity text NOT NULL,
 topic_id uuid NOT NULL,
 area text,
 body jsonb NOT NULL CHECK (jsonb_typeof(body)='object' AND octet_length(body::text)<=5000),
 status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','answered','skipped')),
 answer text CHECK (char_length(answer) BETWEEN 1 AND 1200),
 answered_by text,
 profile_update jsonb,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(location_id,id),
 UNIQUE(location_id,subject_id,identity),
 FOREIGN KEY(location_id,topic_id,subject_id) REFERENCES studio.studio_knowledge_topics(location_id,id,subject_id) ON DELETE CASCADE
);

CREATE TABLE studio.studio_knowledge_learn_core (
 location_id text NOT NULL,
 subject_id uuid NOT NULL,
 run_id uuid NOT NULL,
 core jsonb NOT NULL CHECK (jsonb_typeof(core)='object' AND octet_length(core::text)<=14000),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(location_id,subject_id,run_id),
 FOREIGN KEY(location_id,subject_id) REFERENCES studio.studio_knowledge_topics(location_id,id) ON DELETE CASCADE
);

ALTER TABLE studio.studio_jobs DROP CONSTRAINT studio_jobs_payload_check,
 ADD CONSTRAINT studio_jobs_payload_check CHECK (jsonb_typeof(payload)='object' AND octet_length(payload::text)<=CASE
   WHEN kind='studio.knowledge_repository' AND payload->>'knowledgeLearnProject'='true' THEN 320000
   WHEN kind='studio.knowledge_repository' AND payload->>'knowledgeLocalProject'='true' THEN 320000
   WHEN kind='studio.knowledge_feature_card' THEN 64000 WHEN payload#>>'{snapshot,knowledgeConversationsVersion}'='1' THEN 450000 ELSE 65536 END),
 DROP CONSTRAINT studio_jobs_result_check,
 ADD CONSTRAINT studio_jobs_result_check CHECK (result IS NULL OR (jsonb_typeof(result)='object' AND octet_length(result::text)<=CASE
   WHEN kind='studio.knowledge_repository' AND payload->>'knowledgeLearnProject'='true' THEN 650000
   WHEN kind='studio.knowledge_repository' AND payload->>'knowledgeLocalProject'='true' THEN 55000
   WHEN kind='studio.knowledge_feature_card' THEN 52000 WHEN jsonb_typeof(result->'turns')='array' AND jsonb_typeof(result->'positions')='object' THEN 650000
   WHEN result->>'codeChanges'='true' THEN 115000 ELSE 65536 END));

ALTER TABLE studio.studio_knowledge_learn_projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio.studio_knowledge_learn_areas ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio.studio_knowledge_learn_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio.studio_knowledge_learn_core ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION studio.studio_ensure_learn_source(p_location text,p_topic uuid,p_app text,p_actor text,p_title text)
RETURNS uuid LANGUAGE plpgsql SET search_path='' AS $$
DECLARE source_id uuid:=md5('learn-project-evidence:'||p_location||':'||p_topic||':'||p_title)::uuid;
BEGIN
 INSERT INTO studio.studio_records(location_id,id,kind,title,payload,created_by_clerk_user_id)
 VALUES(p_location,source_id,'reference',p_title,jsonb_build_object('origin','learn_project'),p_actor)
 ON CONFLICT(location_id,id) DO NOTHING;
 INSERT INTO studio.studio_knowledge_sources(location_id,id,payload,total_units,covered_units)
 VALUES(p_location,source_id,jsonb_build_object('id',source_id,'title',p_title,'origin','learn_project'),1,1)
 ON CONFLICT(location_id,id) DO NOTHING;
 RETURN source_id;
END $$;

CREATE FUNCTION studio.studio_record_learn_takeaway(
 p_location text,p_topic uuid,p_app text,p_actor text,p_statement text,p_citation jsonb,p_lens text
) RETURNS uuid LANGUAGE plpgsql SET search_path='' AS $$
DECLARE evidence_source uuid; takeaway_id uuid; evidence_title text;
BEGIN
 SELECT id INTO takeaway_id FROM studio.studio_knowledge_insights
 WHERE location_id=p_location AND topic_id=p_topic AND status='approved' AND statement=p_statement LIMIT 1;
 evidence_title:=CASE p_citation->>'type' WHEN 'profile' THEN 'Business profile' ELSE 'Owner answer' END;
 evidence_source:=studio.studio_ensure_learn_source(p_location,p_topic,p_app,p_actor,evidence_title);
 IF takeaway_id IS NULL THEN
   takeaway_id:=gen_random_uuid();
   INSERT INTO studio.studio_knowledge_insights(location_id,id,source_id,topic_id,status,statement,payload,lens,authority,valid_from)
   VALUES(p_location,takeaway_id,evidence_source,p_topic,'approved',p_statement,
     jsonb_build_object('id',takeaway_id,'kind','claim','origin','learn_project','created_by_clerk_user_id',p_actor,'created_at',clock_timestamp()),
     p_lens,'internal',clock_timestamp());
 END IF;
 IF NOT EXISTS(SELECT 1 FROM studio.studio_knowledge_evidence e WHERE e.location_id=p_location AND e.insight_id=takeaway_id
   AND e.source_id=evidence_source AND e.payload=p_citation||jsonb_build_object('quote',p_statement)) THEN
   INSERT INTO studio.studio_knowledge_evidence(location_id,id,insight_id,source_id,payload,authority)
   VALUES(p_location,gen_random_uuid(),takeaway_id,evidence_source,p_citation||jsonb_build_object('quote',p_statement),'internal');
   PERFORM studio.studio_mark_knowledge_briefs_stale(p_location,ARRAY[p_topic]);
 END IF;
 RETURN takeaway_id;
END $$;

CREATE FUNCTION studio.studio_record_learn_effects(
 p_run studio.studio_knowledge_learn_projects,p_job uuid,p_effects jsonb
) RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE item jsonb; area_id uuid; source_id uuid; target studio.studio_knowledge_insights%rowtype;
 question_limit integer; proposed_action text; area_result jsonb; key text;
BEGIN
 IF jsonb_typeof(p_effects) IS DISTINCT FROM 'object' OR octet_length(p_effects::text)>105000 THEN
   RAISE EXCEPTION 'Invalid Learn project checkpoint' USING ERRCODE='22023'; END IF;
 IF p_effects ? 'core' THEN
   INSERT INTO studio.studio_knowledge_learn_core(location_id,subject_id,run_id,core)
   VALUES(p_run.location_id,p_run.subject_id,p_run.run_id,p_effects->'core') ON CONFLICT DO NOTHING;
 END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(coalesce(p_effects->'areas','[]')) LOOP
   area_id:=studio.studio_knowledge_child_topic(p_run.location_id,p_run.subject_id,p_run.subject_id,item->>'name',p_run.app,p_run.actor_id);
   INSERT INTO studio.studio_knowledge_learn_areas(location_id,subject_id,topic_id,name,result)
   VALUES(p_run.location_id,p_run.subject_id,area_id,item->>'name',jsonb_build_object('area',item))
   ON CONFLICT(location_id,topic_id) DO UPDATE SET result=studio_knowledge_learn_areas.result||excluded.result,name=excluded.name;
 END LOOP;
 UPDATE studio.studio_knowledge_learn_areas SET stale=true
 WHERE location_id=p_run.location_id AND subject_id=p_run.subject_id AND (p_effects->'stale') ? name;
 IF p_effects ? 'card' THEN
   area_result:=p_effects->'card';
   UPDATE studio.studio_knowledge_learn_areas
   SET result=result||jsonb_build_object('card',area_result->'card','partial',area_result->'partial','reason',area_result->'reason'),
     stale=coalesce((area_result->>'partial')::boolean,true),commit_sha=area_result->>'commit'
   WHERE location_id=p_run.location_id AND subject_id=p_run.subject_id AND name=area_result->>'name'
   RETURNING topic_id INTO area_id;
 END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(coalesce(p_effects->'facts','[]')) LOOP
   IF char_length(item->>'statement') BETWEEN 1 AND 1200 AND item->>'path' ~ '^(identity|offer|audienceMarket|brandVoice)\.[A-Za-z0-9.]{1,140}$' THEN
     PERFORM studio.studio_record_learn_takeaway(p_run.location_id,p_run.subject_id,p_run.app,p_run.actor_id,item->>'statement',
       jsonb_build_object('type','profile','path',item->>'path','version',item->'version'),
       CASE split_part(item->>'path','.',1) WHEN 'audienceMarket' THEN 'audience' WHEN 'offer' THEN 'offer' ELSE 'positioning' END);
   END IF;
 END LOOP;
 SELECT 15-count(*) FILTER (WHERE body->>'runId'=p_run.run_id::text)
 INTO question_limit FROM studio.studio_knowledge_learn_questions WHERE location_id=p_run.location_id AND subject_id=p_run.subject_id;
 IF question_limit>0 THEN
   INSERT INTO studio.studio_knowledge_learn_questions(location_id,subject_id,topic_id,area,identity,body)
   SELECT p_run.location_id,p_run.subject_id,coalesce(area_id,p_run.subject_id),area_result->>'name',
     md5(coalesce(q.value->>'profilePath',lower(btrim(q.value->>'text')))),q.value||jsonb_build_object('runId',p_run.run_id)
   FROM jsonb_array_elements(coalesce(p_effects->'questions','[]')) AS q(value)
   WHERE char_length(q.value->>'text') BETWEEN 1 AND 300 AND char_length(q.value->>'why') BETWEEN 1 AND 400
   LIMIT question_limit
   ON CONFLICT(location_id,subject_id,identity) DO NOTHING;
 END IF;
 IF area_id IS NULL OR NOT p_effects ? 'updates' THEN RETURN; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p_effects->'updates') LOOP
   proposed_action:=item->>'action';
   IF proposed_action NOT IN ('add','corroborate','revise','contradict') OR
      coalesce(char_length(item->>'statement'),0) NOT BETWEEN 1 AND 1200 OR
      coalesce(char_length(item#>>'{citation,quote}'),0) NOT BETWEEN 1 AND 2000 THEN CONTINUE; END IF;
   target:=NULL;
   IF proposed_action<>'add' THEN
     SELECT * INTO target FROM studio.studio_knowledge_insights
     WHERE location_id=p_run.location_id AND subject_id=p_run.subject_id AND status='approved'
       AND id=(item->>'existingId')::uuid AND version=(item->>'version')::bigint;
     IF NOT FOUND THEN CONTINUE; END IF;
   ELSIF EXISTS(SELECT 1 FROM studio.studio_knowledge_insights WHERE location_id=p_run.location_id
      AND subject_id=p_run.subject_id AND status='approved' AND lower(statement)=lower(item->>'statement')) THEN CONTINUE;
   END IF;
   key:='learn-project:'||p_run.subject_id||':'||md5((item->>'statement')||':'||coalesce(target.id::text,''));
   IF EXISTS(SELECT 1 FROM studio.studio_knowledge_updates WHERE location_id=p_run.location_id AND idempotency_key=key) THEN CONTINUE; END IF;
   source_id:=studio.studio_ensure_learn_source(p_run.location_id,area_id,p_run.app,p_run.actor_id,'Local project');
   INSERT INTO studio.studio_knowledge_updates(location_id,subject_id,topic_id,action,target_insight_id,target_version,
     proposed_statement,proposed_kind,proposed_lens,evidence_refs,reasoning,authority,produced_by_job_id,idempotency_key,unconfirmed)
   VALUES(p_run.location_id,p_run.subject_id,area_id,proposed_action,target.id,target.version,item->>'statement',
     'claim',item->>'lens',jsonb_build_array(jsonb_build_object('sourceId',source_id,'authority','internal','citation',item->'citation')),
     item->>'reason','internal',p_job,key,coalesce((item->>'unconfirmed')::boolean,false)) ON CONFLICT DO NOTHING;
 END LOOP;
END $$;

ALTER TABLE studio.studio_knowledge_updates ADD COLUMN unconfirmed boolean NOT NULL DEFAULT false,
 ADD CONSTRAINT studio_knowledge_updates_unconfirmed_review CHECK (NOT unconfirmed OR status<>'auto_applied');
ALTER TABLE studio.studio_knowledge_insights ADD COLUMN unconfirmed boolean NOT NULL DEFAULT false;

CREATE FUNCTION studio.studio_learn_project_command(
 p_location text,p_subject uuid,p_app text,p_user text,p_action text,p_run uuid,p_expected_job uuid,
 p_target jsonb,p_state jsonb,p_stage text,p_input jsonb,p_route jsonb,p_effects jsonb DEFAULT '{}'
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r studio.studio_knowledge_learn_projects%rowtype; j studio.studio_jobs%rowtype; d studio.studio_devices%rowtype;
 route jsonb; payload jsonb; target jsonb; next_status text; attempt uuid:=gen_random_uuid();
BEGIN
 PERFORM studio.studio_lock_ai_manager(p_location,p_app,p_user);
 PERFORM pg_advisory_xact_lock(hashtextextended('studio-learn:'||p_location||':'||p_subject,0));
 IF NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=p_subject AND subject_id=id) THEN
   RAISE EXCEPTION 'Subject unavailable' USING ERRCODE='P0002'; END IF;
 SELECT * INTO r FROM studio.studio_knowledge_learn_projects WHERE location_id=p_location AND subject_id=p_subject;
 IF p_action='prepare' THEN
   IF r.status IN ('estimating','running','paused') OR r.run_id=p_run THEN RETURN false; END IF;
   IF p_stage<>'preflight' THEN RAISE EXCEPTION 'Preflight required' USING ERRCODE='22023'; END IF;
   target:=p_target;
   next_status:='estimating';
 ELSE
   IF r.run_id IS DISTINCT FROM p_run OR r.actor_id IS DISTINCT FROM p_user OR r.app IS DISTINCT FROM p_app
      OR r.job_id IS DISTINCT FROM p_expected_job THEN RETURN false; END IF;
   SELECT * INTO j FROM studio.studio_jobs WHERE id=r.job_id FOR UPDATE;
   target:=r.target;
   CASE p_action
     WHEN 'start' THEN
       IF r.status<>'estimated' OR p_stage<>'core' THEN RETURN false; END IF;
       next_status:='running';
       -- Stop the old full-backfill path for this project and retain its data and cursors.
       UPDATE studio.studio_knowledge_watches SET enabled=false WHERE location_id=p_location AND subject_id=p_subject
         AND source_type IN ('agent_conversations','code_changes') AND studio_knowledge_watches.target->>'repoPath'=r.target->>'repoPath';
     WHEN 'advance' THEN
       IF r.status NOT IN ('estimating','running') OR j.status IS DISTINCT FROM 'succeeded' THEN RETURN false; END IF;
       next_status:=CASE WHEN r.status='estimating' THEN 'estimated' WHEN p_stage IS NULL THEN 'complete' ELSE 'running' END;
     WHEN 'pause' THEN
       IF r.status NOT IN ('estimating','running') OR NOT (j.status IN ('failed','cancelled') OR (j.status='running' AND j.lease_expires_at<=clock_timestamp())) THEN RETURN false; END IF;
       UPDATE studio.studio_jobs SET status='failed',lease_token=NULL,lease_owner=NULL,lease_expires_at=NULL,finished_at=clock_timestamp(),updated_at=clock_timestamp()
       WHERE id=r.job_id AND status='running';
       next_status:='paused';
     WHEN 'resume' THEN
       IF r.status<>'paused' OR p_stage IS DISTINCT FROM j.payload->>'stage' THEN RETURN false; END IF;
       next_status:=CASE WHEN p_stage='preflight' THEN 'estimating' ELSE 'running' END;
       p_input:=j.payload->'input';
     WHEN 'check' THEN
       IF r.status<>'complete' OR r.next_check_at>clock_timestamp() OR p_stage<>'conversations' THEN RETURN false; END IF;
       next_status:='running';
     WHEN 'cancel' THEN
       IF r.status NOT IN ('estimating','estimated','running','paused','complete') THEN RETURN false; END IF;
       UPDATE studio.studio_jobs SET status='cancelled',lease_token=NULL,lease_owner=NULL,lease_expires_at=NULL,finished_at=clock_timestamp(),updated_at=clock_timestamp()
       WHERE id=r.job_id AND status IN ('queued','running');
       UPDATE studio.studio_knowledge_learn_projects SET status='cancelled',next_check_at=NULL,updated_at=clock_timestamp()
       WHERE location_id=p_location AND subject_id=p_subject;
       RETURN true;
     ELSE RAISE EXCEPTION 'Unknown Learn project command' USING ERRCODE='22023';
   END CASE;
 END IF;
 IF p_stage IS NOT NULL THEN
   IF p_stage NOT IN ('preflight','core','surface','map','conversations','assign','extract','compare','verify','write')
      OR jsonb_typeof(p_input) IS DISTINCT FROM 'object' OR jsonb_typeof(target) IS DISTINCT FROM 'object'
      OR left(coalesce(target->>'repoPath',''),1)<>'/' OR char_length(target->>'repoPath')>1000
      OR coalesce(target->>'branch','') !~ '^([a-zA-Z0-9][a-zA-Z0-9._/-]{0,99})?$'
      OR jsonb_typeof(target->'includeCommits') IS DISTINCT FROM 'boolean'
      OR studio.studio_valid_text_route(p_route) IS NOT TRUE
      OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_route->'candidates') AS s(step) WHERE step->>'kind' NOT IN ('device_codex','device_claude'))
   THEN RAISE EXCEPTION 'Invalid Learn project stage' USING ERRCODE='22023'; END IF;
   SELECT x.* INTO d FROM jsonb_array_elements(p_route->'candidates') WITH ORDINALITY AS s(step,pos)
   JOIN studio.studio_devices x ON x.id::text=s.step->>'deviceId' AND x.location_id=p_location
   WHERE x.app=p_app AND x.created_by=p_user AND x.revoked_at IS NULL AND x.processing_enabled AND NOT x.paused
     AND x.seen_at>clock_timestamp()-interval '2 minutes' AND x.report->>'knowledgeLearnProjectVersion'='1'
     AND (x.report->'knowledgeConversationCheckouts') ? (target->>'repoPath') AND 'studio.text_run'=ANY(x.allowed_kinds)
   ORDER BY s.pos LIMIT 1;
   IF NOT FOUND THEN RAISE EXCEPTION 'No ready Learn project companion' USING ERRCODE='KW004'; END IF;
   SELECT jsonb_build_object('candidates',jsonb_agg(step ORDER BY pos)) INTO route
   FROM jsonb_array_elements(p_route->'candidates') WITH ORDINALITY AS s(step,pos) WHERE step->>'deviceId'=d.id::text;
   payload:=target||jsonb_build_object('knowledgeLearnProject',true,'stage',p_stage,'input',p_input,'route',route,'subjectId',p_subject,'runId',p_run);
   j:=studio.studio_enqueue_job(p_location,'studio.knowledge_repository',payload,'learn-project:'||p_run||':'||attempt,p_user,1);
   UPDATE studio.studio_jobs SET execution_target='device',device_id=d.id WHERE id=j.id;
 ELSE
   j:=NULL;
 END IF;
 IF p_action='prepare' THEN
   INSERT INTO studio.studio_knowledge_learn_projects(location_id,subject_id,run_id,app,actor_id,target,state,status,job_id)
   VALUES(p_location,p_subject,p_run,p_app,p_user,target,p_state,next_status,j.id)
   ON CONFLICT(location_id,subject_id) DO UPDATE SET run_id=excluded.run_id,app=excluded.app,actor_id=excluded.actor_id,target=excluded.target,
     state=excluded.state,status=excluded.status,job_id=excluded.job_id,next_check_at=NULL,started_at=NULL,updated_at=clock_timestamp();
 ELSE
   PERFORM studio.studio_record_learn_effects(r,p_expected_job,p_effects);
   UPDATE studio.studio_knowledge_learn_projects SET state=p_state,status=next_status,
     job_id=CASE WHEN p_action='pause' THEN r.job_id ELSE j.id END,updated_at=clock_timestamp(),
     next_check_at=CASE WHEN next_status='complete' THEN clock_timestamp()+interval '24 hours'
       WHEN next_status='paused' AND EXISTS (SELECT 1 FROM studio.studio_jobs x WHERE x.id=r.job_id AND x.last_error_code='subscription_capacity') THEN clock_timestamp()+interval '30 minutes'
       ELSE NULL END,
     started_at=CASE WHEN p_action='start' THEN clock_timestamp() ELSE started_at END
   WHERE location_id=p_location AND subject_id=p_subject;
 END IF;
 RETURN true;
END $$;

CREATE FUNCTION studio.studio_learn_project_answer(
 p_location text,p_subject uuid,p_app text,p_user text,p_id uuid,p_action text,p_answer text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE q studio.studio_knowledge_learn_questions%rowtype; chosen text; profile_path text;
BEGIN
 PERFORM studio.studio_lock_ai_manager(p_location,p_app,p_user);
 PERFORM pg_advisory_xact_lock(hashtextextended('studio-learn:'||p_location||':'||p_subject,0));
 SELECT * INTO q FROM studio.studio_knowledge_learn_questions WHERE location_id=p_location AND subject_id=p_subject AND id=p_id FOR UPDATE;
 IF NOT FOUND OR q.status<>'open' THEN RETURN false; END IF;
 IF p_action='skip' THEN
   UPDATE studio.studio_knowledge_learn_questions SET status='skipped',answered_by=p_user WHERE location_id=p_location AND id=p_id;
   RETURN true;
 END IF;
 chosen:=btrim(CASE p_action WHEN 'accept' THEN q.body->>'guess' WHEN 'edit' THEN p_answer END);
 IF coalesce(char_length(chosen),0) NOT BETWEEN 1 AND 1200 THEN RAISE EXCEPTION 'An answer is required' USING ERRCODE='22023'; END IF;
 profile_path:=q.body->>'profilePath';
 PERFORM studio.studio_record_learn_takeaway(p_location,q.topic_id,p_app,p_user,chosen,
   jsonb_build_object('type','owner_answer','questionId',q.id,'question',q.body->>'text','role','owner'),'positioning');
 UPDATE studio.studio_knowledge_learn_questions SET status='answered',answered_by=p_user,answer=chosen,
   profile_update=CASE WHEN profile_path IS NOT NULL THEN jsonb_build_object('path',profile_path,'value',chosen,'status','proposed') END
 WHERE location_id=p_location AND id=p_id;
 RETURN true;
END $$;

CREATE FUNCTION studio.studio_learn_project_device_command(
 p_token_hash text,p_app text,p_operation text,p_body jsonb,p_estio_authorized_by text DEFAULT NULL,p_observed jsonb DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d studio.studio_devices%rowtype; j studio.studio_jobs%rowtype; r studio.studio_knowledge_learn_projects%rowtype;
 reply jsonb; failure text;
BEGIN
 IF p_operation IN ('claim','extend','complete','fail') THEN
   SELECT * INTO d FROM studio.studio_devices WHERE token_hash=p_token_hash AND app=p_app AND revoked_at IS NULL;
   IF NOT FOUND OR (d.app='estio' AND p_estio_authorized_by IS DISTINCT FROM d.created_by) THEN
     RAISE EXCEPTION 'Device authentication failed' USING ERRCODE='42501'; END IF;
   IF d.report->>'knowledgeLearnProjectVersion'='1' AND p_operation='claim' AND p_body->>'textReady'='true' AND p_body->>'knowledgeRepositoryReady'='true' THEN
     IF coalesce(p_body->>'workerId','') !~ '^[A-Za-z0-9:._-]{1,100}$' OR coalesce(p_body->>'leaseSeconds','') !~ '^[0-9]{2,4}$'
       OR (p_body->>'leaseSeconds')::integer NOT BETWEEN 10 AND 3600 THEN
       RAISE EXCEPTION 'Invalid lease' USING ERRCODE='22023'; END IF;
     PERFORM studio.studio_lock_ai_manager(d.location_id,d.app,d.created_by);
     SELECT * INTO d FROM studio.studio_devices WHERE id=d.id AND revoked_at IS NULL FOR UPDATE;
     IF FOUND AND d.processing_enabled AND NOT d.paused AND 'studio.text_run'=ANY(d.allowed_kinds)
       AND NOT EXISTS(SELECT 1 FROM studio.studio_jobs WHERE device_id=d.id AND status='running' AND lease_expires_at>clock_timestamp()) THEN
       SELECT x.* INTO j FROM studio.studio_jobs x JOIN studio.studio_knowledge_learn_projects a
         ON a.location_id=x.location_id AND a.job_id=x.id AND a.actor_id=d.created_by AND a.status IN ('estimating','running')
       WHERE x.location_id=d.location_id AND x.device_id=d.id AND x.created_by_clerk_user_id=d.created_by
         AND x.execution_target='device' AND x.kind='studio.knowledge_repository' AND x.payload->>'knowledgeLearnProject'='true'
         AND x.status='queued' AND x.run_after<=clock_timestamp()
         AND (d.report->'knowledgeConversationCheckouts') ? (x.payload->>'repoPath')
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
       AND kind='studio.knowledge_repository' AND payload->>'knowledgeLearnProject'='true';
     IF FOUND THEN
       PERFORM studio.studio_lock_ai_manager(d.location_id,d.app,d.created_by);
       SELECT * INTO d FROM studio.studio_devices WHERE id=d.id AND revoked_at IS NULL FOR SHARE;
       SELECT * INTO j FROM studio.studio_jobs WHERE id=j.id FOR UPDATE;
       SELECT * INTO r FROM studio.studio_knowledge_learn_projects WHERE location_id=j.location_id AND job_id=j.id;
       IF d.id IS NULL OR NOT d.processing_enabled OR d.paused OR d.report->>'knowledgeLearnProjectVersion' IS DISTINCT FROM '1'
          OR NOT coalesce((d.report->'knowledgeConversationCheckouts') ? (j.payload->>'repoPath'),false)
          OR r.status IS NULL OR r.status NOT IN ('estimating','running') OR j.status<>'running'
          OR j.lease_owner IS DISTINCT FROM p_body->>'workerId' OR j.lease_token IS DISTINCT FROM (p_body->>'leaseToken')::uuid
          OR j.lease_expires_at<=clock_timestamp() THEN
         RETURN CASE WHEN p_operation='fail' THEN to_jsonb('lease_lost'::text) ELSE 'false'::jsonb END;
       END IF;
       IF p_operation='extend' THEN
         RETURN to_jsonb(studio.studio_extend_job_lease(j.id,j.lease_owner,j.lease_token,(p_body->>'leaseSeconds')::integer));
       END IF;
       IF p_operation='fail' THEN
         failure:=p_body#>>'{failure,code}';
         RETURN to_jsonb(studio.studio_fail_job(j.id,j.lease_owner,j.lease_token,failure,left(p_body#>>'{failure,message}',300),false,NULL));
       END IF;
       reply:=p_body->'result';
       IF coalesce(octet_length(reply::text),0) NOT BETWEEN 1 AND 380000
         OR reply->>'knowledgeLearnProject' IS DISTINCT FROM 'true'
         OR reply->>'stage' IS DISTINCT FROM j.payload->>'stage'
         OR jsonb_typeof(reply->'value') IS DISTINCT FROM 'object'
         OR (reply->'ai'<>'null' AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(j.payload#>'{route,candidates}') step
           WHERE step->>'kind'='device_'||(reply#>>'{ai,provider}') AND coalesce(step->>'model','native-default')=reply#>>'{ai,model}'))
       THEN RAISE EXCEPTION 'Invalid Learn project result' USING ERRCODE='22023'; END IF;
       RETURN to_jsonb(studio.studio_complete_job(j.id,j.lease_owner,j.lease_token,reply));
     END IF;
   END IF;
 END IF;
 RETURN studio.studio_knowledge_feature_card_device_command(p_token_hash,p_app,p_operation,p_body,p_estio_authorized_by,p_observed);
END $$;

REVOKE ALL ON studio.studio_knowledge_learn_projects,studio.studio_knowledge_learn_areas,
 studio.studio_knowledge_learn_questions,studio.studio_knowledge_learn_core FROM PUBLIC;
GRANT SELECT ON studio.studio_knowledge_learn_projects,studio.studio_knowledge_learn_areas,
 studio.studio_knowledge_learn_questions,studio.studio_knowledge_learn_core TO service_role;
REVOKE ALL ON FUNCTION studio.studio_ensure_learn_source(text,uuid,text,text,text),
 studio.studio_record_learn_takeaway(text,uuid,text,text,text,jsonb,text),
 studio.studio_record_learn_effects(studio.studio_knowledge_learn_projects,uuid,jsonb),
 studio.studio_learn_project_command(text,uuid,text,text,text,uuid,uuid,jsonb,jsonb,text,jsonb,jsonb,jsonb),
 studio.studio_learn_project_answer(text,uuid,text,text,uuid,text,text),
 studio.studio_learn_project_device_command(text,text,text,jsonb,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.studio_learn_project_command(text,uuid,text,text,text,uuid,uuid,jsonb,jsonb,text,jsonb,jsonb,jsonb),
 studio.studio_learn_project_answer(text,uuid,text,text,uuid,text,text),
 studio.studio_learn_project_device_command(text,text,text,jsonb,text,jsonb) TO service_role;

-- The legacy per-conversation verifier reads only a rolling recent window outside Quick test.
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
     'since',CASE WHEN coalesce(w.target#>>'{_watch,quickTest}','')='true' THEN '1970-01-01T00:00:00.000Z'
       ELSE to_char((clock_timestamp()-make_interval(days=>7)) AT TIME ZONE 'UTC',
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

