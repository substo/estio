-- Phase 15: deterministic code areas and grounded, whole-card review on the paired Mac.
BEGIN;

ALTER TABLE studio.studio_knowledge_briefs
 ADD COLUMN feature_card jsonb,
 ADD COLUMN feature_card_proposal jsonb,
 ADD COLUMN feature_card_status text CHECK(feature_card_status IN ('building','ready_for_review','verified','stale')),
 ADD COLUMN feature_card_commit text CHECK(feature_card_commit IS NULL OR feature_card_commit ~ '^[a-f0-9]{40}([a-f0-9]{24})?$'),
 ADD COLUMN feature_card_anchors jsonb NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(feature_card_anchors)='array' AND jsonb_array_length(feature_card_anchors)<=240),
 ADD COLUMN feature_card_job_id uuid REFERENCES studio.studio_jobs(id) ON DELETE SET NULL,
 ADD COLUMN feature_card_model text CHECK(feature_card_model IS NULL OR char_length(feature_card_model)<=140);

-- Older Phase 13 rows receive the same deterministic route backbone. New collectors send the richer shared-prefix grouping.
UPDATE studio.studio_knowledge_code_features f SET feature=jsonb_set(feature,'{area}',jsonb_build_object(
 'key',CASE
   WHEN feature->>'route' ~ '^/(api/)?studio/knowledge(/|$)' OR feature::text LIKE '%studio_knowledge_%' THEN 'studio/knowledge'
   WHEN feature->>'route' ~ '^/(api/)?studio/[^/]+' THEN regexp_replace(feature->>'route','^/(?:api/)?(studio/[^/]+).*$','\1')
   WHEN feature->>'route' ~ '^/(api/)?settings/[^/]+' THEN regexp_replace(feature->>'route','^/(?:api/)?(settings/[^/]+).*$','\1')
   ELSE coalesce(nullif(split_part(regexp_replace(feature->>'route','^/(?:api/)?',''), '/', 1),''),'home') END,
 'name',CASE
   WHEN feature->>'route' ~ '^/(api/)?studio/knowledge(/|$)' OR feature::text LIKE '%studio_knowledge_%' THEN 'Knowledge Base'
   WHEN feature->>'route' ~ '^/(api/)?studio/[^/]+' THEN 'Studio · '||initcap(replace(split_part(regexp_replace(feature->>'route','^/(?:api/)?studio/',''), '/', 1),'-',' '))
   WHEN feature->>'route' ~ '^/(api/)?settings/[^/]+' THEN 'Settings · '||initcap(replace(split_part(regexp_replace(feature->>'route','^/(?:api/)?settings/',''), '/', 1),'-',' '))
   ELSE initcap(replace(coalesce(nullif(split_part(regexp_replace(feature->>'route','^/(?:api/)?',''), '/', 1),''),'home'),'-',' ')) END
)) WHERE NOT feature ? 'area';

CREATE FUNCTION studio.studio_sync_knowledge_feature_area() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE subject uuid; area_key text; area_name text; area_id uuid;
BEGIN
 IF NEW.removed OR jsonb_typeof(NEW.feature->'area') IS DISTINCT FROM 'object' THEN RETURN NEW; END IF;
 area_key:=NEW.feature#>>'{area,key}'; area_name:=NEW.feature#>>'{area,name}';
 SELECT subject_id INTO subject FROM studio.studio_knowledge_watches WHERE location_id=NEW.location_id AND id=NEW.watch_id AND source_type='code_changes';
 IF subject IS NULL OR coalesce(area_key,'') !~ '^[a-z0-9][a-z0-9_/-]{0,99}$'
   OR char_length(btrim(coalesce(area_name,''))) NOT BETWEEN 1 AND 120 THEN RETURN NEW; END IF;
 SELECT id INTO area_id FROM studio.studio_knowledge_topics WHERE location_id=NEW.location_id AND subject_id=subject
   AND payload#>>'{featureArea,key}'=area_key LIMIT 1;
 IF area_id IS NULL THEN
   INSERT INTO studio.studio_knowledge_topics(location_id,id,payload,parent_id,subject_id,depth)
   VALUES(NEW.location_id,gen_random_uuid(),jsonb_build_object('name',area_name,'featureArea',jsonb_build_object('key',area_key,'watchId',NEW.watch_id)),subject,subject,1)
   ON CONFLICT DO NOTHING RETURNING id INTO area_id;
  IF area_id IS NULL THEN
    SELECT id INTO area_id FROM studio.studio_knowledge_topics WHERE location_id=NEW.location_id AND parent_id=subject
      AND studio.studio_knowledge_topic_key(payload->>'name')=studio.studio_knowledge_topic_key(area_name) LIMIT 1;
    UPDATE studio.studio_knowledge_topics SET payload=payload||jsonb_build_object('featureArea',jsonb_build_object('key',area_key,'watchId',NEW.watch_id))
      WHERE location_id=NEW.location_id AND id=area_id AND NOT payload ? 'featureArea';
  END IF;
 END IF;
 RETURN NEW;
END $$;

CREATE TRIGGER studio_sync_knowledge_feature_area AFTER INSERT OR UPDATE OF feature,removed
 ON studio.studio_knowledge_code_features FOR EACH ROW EXECUTE FUNCTION studio.studio_sync_knowledge_feature_area();

-- Seed area topics for the already collected map.
UPDATE studio.studio_knowledge_code_features SET removed=removed;

CREATE FUNCTION studio.studio_knowledge_feature_card_route(d studio.studio_devices) RETURNS jsonb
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
   AND coalesce(d.report->>'draining','false')='false' AND coalesce(d.report->'processingBlocked','[]')='[]'
   AND d.report->>'knowledgeFeatureCardVersion'='1' AND d.report->'handlers' ? 'studio.knowledge_feature_card'
$$;

CREATE FUNCTION studio.studio_request_knowledge_feature_card(p_location text,p_app text,p_user text,p_area uuid,p_context jsonb,p_nonce uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE t studio.studio_knowledge_topics%rowtype; w studio.studio_knowledge_watches%rowtype; device uuid; plan jsonb;
 j studio.studio_jobs%rowtype; commit text; payload jsonb; job_key text;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,false);
 SELECT topic.* INTO t FROM studio.studio_knowledge_topics topic WHERE topic.location_id=p_location AND topic.id=p_area
   AND topic.subject_id IS NOT NULL AND topic.payload ? 'featureArea' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Feature area unavailable' USING ERRCODE='P0002'; END IF;
 SELECT * INTO w FROM studio.studio_knowledge_watches WHERE location_id=p_location AND subject_id=t.subject_id
   AND source_type='code_changes' AND id::text=t.payload#>>'{featureArea,watchId}' AND enabled FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Code source unavailable' USING ERRCODE='P0002'; END IF;
 IF jsonb_typeof(p_context) IS DISTINCT FROM 'object' OR octet_length(p_context::text)>58000
   OR jsonb_typeof(p_context->'allowedFiles') IS DISTINCT FROM 'array' OR jsonb_array_length(p_context->'allowedFiles') NOT BETWEEN 1 AND 240
   OR jsonb_typeof(p_context->'codeMap') IS DISTINCT FROM 'array' OR jsonb_array_length(p_context->'codeMap') NOT BETWEEN 1 AND 160
   OR coalesce(p_context->>'areaKey','') IS DISTINCT FROM t.payload#>>'{featureArea,key}' THEN
   RAISE EXCEPTION 'Invalid feature-card context' USING ERRCODE='22023';
 END IF;
 SELECT f.commit_sha INTO commit FROM studio.studio_knowledge_code_features f WHERE f.location_id=p_location AND f.watch_id=w.id
   AND NOT f.removed AND f.feature#>>'{area,key}'=t.payload#>>'{featureArea,key}' ORDER BY f.committed_at DESC LIMIT 1;
 IF commit IS NULL THEN RAISE EXCEPTION 'Feature area has no current code' USING ERRCODE='P0002'; END IF;
 SELECT jobs.* INTO j FROM studio.studio_jobs jobs WHERE jobs.location_id=p_location AND jobs.kind='studio.knowledge_feature_card'
   AND jobs.payload->>'areaId'=p_area::text AND jobs.status IN ('queued','running') ORDER BY jobs.created_at DESC LIMIT 1;
 IF FOUND THEN RETURN jsonb_build_object('outcome','already_queued','jobId',j.id); END IF;
 SELECT d.id,r.plan INTO device,plan FROM studio.studio_devices d
 CROSS JOIN LATERAL (SELECT studio.studio_knowledge_feature_card_route(d) AS plan) r
 WHERE d.location_id=p_location AND d.app=p_app AND d.created_by=p_user AND jsonb_array_length(r.plan->'candidates')>0
   AND (d.report->'knowledgeConversationCheckouts') ? (w.target->>'repoPath')
 ORDER BY d.seen_at DESC,d.id LIMIT 1;
 IF device IS NULL THEN RETURN jsonb_build_object('outcome','route_unavailable'); END IF;
 payload:=jsonb_build_object('promptVersion','studio.knowledge-feature-card.v1','repoPath',w.target->>'repoPath','areaId',p_area,
   'areaKey',t.payload#>>'{featureArea,key}','areaName',t.payload->>'name','commit',commit,'context',p_context);
 IF octet_length(payload::text)>64000 THEN RAISE EXCEPTION 'Feature-card request too large' USING ERRCODE='22023'; END IF;
 job_key:='knowledge-feature-card:'||p_area||':'||commit||':'||coalesce(p_nonce::text,'auto');
 j:=studio.studio_enqueue_job(p_location,'studio.knowledge_feature_card',payload,job_key,p_user,1);
 IF j.status<>'queued' OR j.device_id IS NOT NULL THEN RETURN jsonb_build_object('outcome','already_attempted','jobId',j.id); END IF;
 UPDATE studio.studio_jobs SET execution_target='device',device_id=device,route=plan WHERE id=j.id;
 INSERT INTO studio.studio_knowledge_briefs(location_id,topic_id,headline,summary,brief,feature_card_status,feature_card_job_id)
 VALUES(p_location,p_area,'','','','building',j.id)
 ON CONFLICT(location_id,topic_id) DO UPDATE SET feature_card_status='building',feature_card_job_id=j.id,updated_at=clock_timestamp();
 RETURN jsonb_build_object('outcome','queued','jobId',j.id,'model',plan#>>'{candidates,0,model}','provider',plan#>>'{candidates,0,kind}');
END $$;

CREATE FUNCTION studio.studio_validate_knowledge_feature_card(j studio.studio_jobs,p_card jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE item jsonb; citation jsonb; anchor jsonb; anchors jsonb:='[]'; found boolean; context jsonb:=j.payload->'context';
BEGIN
 IF jsonb_typeof(p_card) IS DISTINCT FROM 'object' OR octet_length(p_card::text)>48000
   OR p_card-ARRAY['headline','summary','howItWorks','implementation','decisions','ownerQuotes','history','openItems']<>'{}'::jsonb
   OR jsonb_typeof(p_card->'headline') IS DISTINCT FROM 'object' OR char_length(btrim(coalesce(p_card#>>'{headline,text}',''))) NOT BETWEEN 1 AND 160
   OR jsonb_typeof(p_card#>'{headline,citations}') IS DISTINCT FROM 'array' OR jsonb_array_length(p_card#>'{headline,citations}')<1
   OR jsonb_typeof(p_card->'summary') IS DISTINCT FROM 'object' OR char_length(btrim(coalesce(p_card#>>'{summary,text}',''))) NOT BETWEEN 1 AND 1200
   OR jsonb_typeof(p_card#>'{summary,citations}') IS DISTINCT FROM 'array' OR jsonb_array_length(p_card#>'{summary,citations}')<1
   OR jsonb_typeof(p_card->'howItWorks') IS DISTINCT FROM 'array' OR jsonb_array_length(p_card->'howItWorks') NOT BETWEEN 1 AND 10
   OR jsonb_typeof(p_card->'implementation') IS DISTINCT FROM 'object'
   OR jsonb_typeof(p_card#>'{implementation,files}') IS DISTINCT FROM 'array' OR jsonb_array_length(p_card#>'{implementation,files}') NOT BETWEEN 1 AND 24
   OR jsonb_typeof(p_card#>'{implementation,dataModels}') IS DISTINCT FROM 'array' OR jsonb_array_length(p_card#>'{implementation,dataModels}')>20
   OR jsonb_typeof(p_card#>'{implementation,jobs}') IS DISTINCT FROM 'array' OR jsonb_array_length(p_card#>'{implementation,jobs}')>20
   OR jsonb_typeof(p_card->'decisions') IS DISTINCT FROM 'array' OR jsonb_array_length(p_card->'decisions')>20
   OR jsonb_typeof(p_card->'ownerQuotes') IS DISTINCT FROM 'array' OR jsonb_array_length(p_card->'ownerQuotes')>12
   OR jsonb_typeof(p_card->'history') IS DISTINCT FROM 'array' OR jsonb_array_length(p_card->'history')>20
   OR jsonb_typeof(p_card->'openItems') IS DISTINCT FROM 'array' OR jsonb_array_length(p_card->'openItems')>20 THEN
   RAISE EXCEPTION 'Invalid feature card' USING ERRCODE='22023'; END IF;
 FOR item IN
   SELECT value FROM jsonb_array_elements(p_card->'howItWorks')
   UNION ALL SELECT value FROM jsonb_array_elements(p_card#>'{implementation,files}')
   UNION ALL SELECT value FROM jsonb_array_elements(p_card#>'{implementation,dataModels}')
   UNION ALL SELECT value FROM jsonb_array_elements(p_card#>'{implementation,jobs}')
   UNION ALL SELECT value FROM jsonb_array_elements(p_card->'decisions')
   UNION ALL SELECT value FROM jsonb_array_elements(p_card->'ownerQuotes')
   UNION ALL SELECT value FROM jsonb_array_elements(p_card->'history')
   UNION ALL SELECT value FROM jsonb_array_elements(p_card->'openItems')
 LOOP
   IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR jsonb_typeof(item->'citations') IS DISTINCT FROM 'array'
     OR jsonb_array_length(item->'citations')<1 THEN
     RAISE EXCEPTION 'Every feature-card statement needs a citation' USING ERRCODE='22023';
   END IF;
 END LOOP;
 FOR item IN SELECT value FROM jsonb_array_elements(p_card->'ownerQuotes') LOOP
   IF EXISTS(SELECT 1 FROM jsonb_array_elements(item->'citations') c WHERE c->>'type'<>'conversation' OR c->>'role'<>'user') THEN
     RAISE EXCEPTION 'Owner wording must cite a user message' USING ERRCODE='22023';
   END IF;
 END LOOP;
 FOR citation IN SELECT value FROM jsonb_path_query(p_card,'$.**.citations[*]') AS q(value) LOOP
   IF citation->>'type'='code' THEN
     SELECT value INTO anchor FROM jsonb_array_elements(context->'allowedFiles')
       WHERE value->>'path'=citation->>'path' AND value->>'blob'=citation->>'blob' LIMIT 1;
     IF anchor IS NULL OR coalesce(citation->>'line','') !~ '^[0-9]{1,7}$' OR (citation->>'line')::integer<1 THEN
       RAISE EXCEPTION 'Feature-card code citation is not current' USING ERRCODE='40001'; END IF;
     IF NOT anchors @> jsonb_build_array(jsonb_build_object('path',citation->>'path','blob',citation->>'blob')) THEN
       anchors:=anchors||jsonb_build_array(jsonb_build_object('path',citation->>'path','blob',citation->>'blob'));
     END IF;
   ELSIF citation->>'type'='conversation' THEN
     SELECT true INTO found FROM jsonb_path_query(context,'$.linkedExchanges[*].messages[*]') AS q(value)
       WHERE value->>'recordId'=citation->>'recordId' AND value->>'timestamp'=citation->>'timestamp'
         AND value->>'role'=citation->>'role' LIMIT 1;
     IF found IS DISTINCT FROM true THEN RAISE EXCEPTION 'Feature-card conversation citation is unavailable' USING ERRCODE='40001'; END IF;
     found:=false;
   ELSE RAISE EXCEPTION 'Feature-card citation type is invalid' USING ERRCODE='22023'; END IF;
 END LOOP;
 IF jsonb_array_length(anchors)=0 THEN RAISE EXCEPTION 'Feature card needs code citations' USING ERRCODE='22023'; END IF;
 RETURN anchors;
END $$;

CREATE FUNCTION studio.studio_record_knowledge_feature_card_result(j studio.studio_jobs,p_card jsonb,p_model text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE anchors jsonb;
BEGIN
 anchors:=studio.studio_validate_knowledge_feature_card(j,p_card);
 UPDATE studio.studio_knowledge_briefs SET feature_card_proposal=p_card,feature_card_status='ready_for_review',
   feature_card_commit=j.payload->>'commit',feature_card_anchors=anchors,feature_card_model=left(p_model,140),
   feature_card_job_id=j.id,updated_at=clock_timestamp()
 WHERE location_id=j.location_id AND topic_id=(j.payload->>'areaId')::uuid;
END $$;

CREATE FUNCTION studio.studio_knowledge_feature_card_command(p_location text,p_app text,p_user text,p_request uuid,p_area uuid,p_action text,p_card jsonb,p_brief text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b studio.studio_knowledge_briefs%rowtype; j studio.studio_jobs%rowtype; card jsonb; anchors jsonb; result jsonb; request jsonb;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
 request:=jsonb_build_object('actor',p_user,'app',p_app,'action','feature_card.'||p_action,'area',p_area,'card',p_card,'brief',p_brief);
 result:=studio.studio_knowledge_request_replay(p_location,p_request,request); IF result IS NOT NULL THEN RETURN result; END IF;
 SELECT * INTO b FROM studio.studio_knowledge_briefs WHERE location_id=p_location AND topic_id=p_area FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Feature card unavailable' USING ERRCODE='P0002'; END IF;
 IF p_action='skip' THEN
   UPDATE studio.studio_knowledge_briefs SET feature_card_proposal=NULL,feature_card_status=CASE WHEN feature_card IS NULL THEN NULL ELSE feature_card_status END,updated_at=clock_timestamp()
   WHERE location_id=p_location AND topic_id=p_area;
 ELSIF p_action='keep' THEN
   card:=coalesce(p_card,b.feature_card_proposal);
   SELECT * INTO j FROM studio.studio_jobs WHERE id=b.feature_card_job_id AND location_id=p_location AND kind='studio.knowledge_feature_card';
   IF j.id IS NULL OR char_length(coalesce(p_brief,'')) NOT BETWEEN 1 AND 12500 THEN RAISE EXCEPTION 'Feature card unavailable' USING ERRCODE='P0002'; END IF;
   anchors:=studio.studio_validate_knowledge_feature_card(j,card);
   UPDATE studio.studio_knowledge_briefs SET headline=card#>>'{headline,text}',summary=card#>>'{summary,text}',brief=p_brief,
     feature_card=card,feature_card_proposal=NULL,feature_card_status='verified',feature_card_anchors=anchors,
     feature_card_commit=j.payload->>'commit',stale=false,stale_since=NULL,model=':feature-card',version=version+1,updated_at=clock_timestamp()
   WHERE location_id=p_location AND topic_id=p_area;
 ELSE RAISE EXCEPTION 'Invalid feature-card action' USING ERRCODE='22023'; END IF;
 result:=jsonb_build_object('areaId',p_area,'status',CASE WHEN p_action='keep' THEN 'verified' ELSE 'skipped' END);
 INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result) VALUES(p_location,p_request,request,result);
 RETURN result;
END $$;

CREATE FUNCTION studio.studio_mark_stale_feature_cards() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.feature IS DISTINCT FROM OLD.feature OR NEW.removed IS DISTINCT FROM OLD.removed THEN
   UPDATE studio.studio_knowledge_briefs b SET feature_card_status='stale',stale=true,stale_since=coalesce(stale_since,clock_timestamp()),updated_at=clock_timestamp()
   FROM studio.studio_knowledge_topics t
   WHERE b.location_id=NEW.location_id AND b.topic_id=t.id AND b.feature_card IS NOT NULL
     AND t.location_id=NEW.location_id AND t.subject_id=(SELECT subject_id FROM studio.studio_knowledge_watches WHERE location_id=NEW.location_id AND id=NEW.watch_id)
     AND t.payload#>>'{featureArea,key}'=NEW.feature#>>'{area,key}'
     AND (NEW.removed OR EXISTS(SELECT 1 FROM jsonb_array_elements(b.feature_card_anchors) a JOIN jsonb_array_elements(NEW.feature->'files') f ON f->>'path'=a->>'path'
       WHERE f->>'blob' IS DISTINCT FROM a->>'blob'));
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER studio_mark_stale_feature_cards AFTER UPDATE OF feature,removed ON studio.studio_knowledge_code_features
 FOR EACH ROW EXECUTE FUNCTION studio.studio_mark_stale_feature_cards();

CREATE FUNCTION studio.studio_cancel_knowledge_feature_cards(p_location text,p_app text,p_user text,p_subject uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE cancelled integer;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
 UPDATE studio.studio_jobs j SET status='cancelled',finished_at=clock_timestamp(),updated_at=clock_timestamp()
 WHERE j.location_id=p_location AND j.kind='studio.knowledge_feature_card' AND j.status='queued'
   AND EXISTS(SELECT 1 FROM studio.studio_knowledge_topics t WHERE t.location_id=p_location AND t.subject_id=p_subject
     AND t.id::text=j.payload->>'areaId' AND t.payload ? 'featureArea');
 GET DIAGNOSTICS cancelled=ROW_COUNT;
 UPDATE studio.studio_knowledge_briefs b SET feature_card_status=CASE WHEN b.feature_card IS NULL THEN NULL ELSE b.feature_card_status END,updated_at=clock_timestamp()
 WHERE b.location_id=p_location AND b.feature_card_status='building' AND EXISTS(
   SELECT 1 FROM studio.studio_jobs j WHERE j.id=b.feature_card_job_id AND j.status='cancelled');
 RETURN cancelled;
END $$;

CREATE FUNCTION studio.studio_knowledge_feature_card_device_command(
 p_token_hash text,p_app text,p_operation text,p_body jsonb,p_estio_authorized_by text DEFAULT NULL,p_observed jsonb DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d studio.studio_devices%rowtype; j studio.studio_jobs%rowtype; reply jsonb; step jsonb; completed boolean;
BEGIN
 IF p_operation IN ('claim','extend','complete','fail') THEN
   SELECT * INTO d FROM studio.studio_devices WHERE token_hash=p_token_hash AND app=p_app AND revoked_at IS NULL;
   IF NOT FOUND OR (d.app='estio' AND p_estio_authorized_by IS DISTINCT FROM d.created_by) THEN RAISE EXCEPTION 'Device authentication failed' USING ERRCODE='42501'; END IF;
   IF p_operation='claim' AND p_body->>'researchReady'='true' THEN
     IF coalesce(p_body->>'workerId','') !~ '^[A-Za-z0-9:._-]{1,100}$' OR coalesce(p_body->>'leaseSeconds','') !~ '^[0-9]{2,4}$'
       OR (p_body->>'leaseSeconds')::integer NOT BETWEEN 10 AND 3600 THEN RAISE EXCEPTION 'Invalid lease' USING ERRCODE='22023'; END IF;
     PERFORM studio.studio_lock_knowledge_actor(d.location_id,d.app,d.created_by,false);
     SELECT * INTO d FROM studio.studio_devices WHERE id=d.id AND revoked_at IS NULL FOR UPDATE;
     IF d.processing_enabled AND NOT d.paused AND d.report->>'knowledgeFeatureCardVersion'='1' AND 'studio.onboarding_research'=ANY(d.allowed_kinds)
       AND NOT EXISTS(SELECT 1 FROM studio.studio_jobs WHERE device_id=d.id AND status='running' AND lease_expires_at>clock_timestamp()) THEN
       SELECT * INTO j FROM studio.studio_jobs WHERE location_id=d.location_id AND device_id=d.id AND created_by_clerk_user_id=d.created_by
         AND execution_target='device' AND kind='studio.knowledge_feature_card' AND status='queued' AND run_after<=clock_timestamp()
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
     SELECT * INTO j FROM studio.studio_jobs WHERE id=(p_body->>'jobId')::uuid AND location_id=d.location_id AND device_id=d.id
       AND created_by_clerk_user_id=d.created_by AND execution_target='device' AND kind='studio.knowledge_feature_card';
     IF FOUND THEN
       PERFORM studio.studio_lock_knowledge_actor(d.location_id,d.app,d.created_by,false);
       SELECT * INTO j FROM studio.studio_jobs WHERE id=j.id FOR UPDATE;
       IF j.status<>'running' OR j.lease_owner IS DISTINCT FROM p_body->>'workerId' OR j.lease_token IS DISTINCT FROM (p_body->>'leaseToken')::uuid
         OR j.lease_expires_at<=clock_timestamp() OR NOT d.processing_enabled OR d.paused THEN
         RETURN CASE WHEN p_operation='fail' THEN to_jsonb('lease_lost'::text) ELSE 'false'::jsonb END; END IF;
       IF p_operation='extend' THEN RETURN to_jsonb(studio.studio_extend_job_lease(j.id,j.lease_owner,j.lease_token,(p_body->>'leaseSeconds')::integer)); END IF;
       IF p_operation='fail' THEN
         UPDATE studio.studio_knowledge_briefs SET feature_card_status=CASE WHEN feature_card IS NULL THEN NULL ELSE feature_card_status END,updated_at=clock_timestamp()
           WHERE location_id=j.location_id AND topic_id=(j.payload->>'areaId')::uuid;
         RETURN to_jsonb(studio.studio_fail_job(j.id,j.lease_owner,j.lease_token,p_body#>>'{failure,code}',left(p_body#>>'{failure,message}',300),false,NULL));
       END IF;
       reply:=p_body->'result';
       SELECT value INTO step FROM jsonb_array_elements(j.route->'candidates') WHERE value->>'kind'='device_'||(reply->>'provider')
         AND coalesce(value->>'model','native-default')=reply->>'model';
       IF step IS NULL OR octet_length(reply::text)>52000 OR jsonb_typeof(reply->'featureCard') IS DISTINCT FROM 'object'
         OR reply->>'commit' IS DISTINCT FROM j.payload->>'commit' THEN RAISE EXCEPTION 'Invalid feature-card result' USING ERRCODE='22023'; END IF;
       PERFORM studio.studio_validate_knowledge_feature_card(j,reply->'featureCard');
       completed:=studio.studio_complete_job(j.id,j.lease_owner,j.lease_token,reply);
       IF completed THEN PERFORM studio.studio_record_knowledge_feature_card_result(j,reply->'featureCard',(reply->>'provider')||':'||(reply->>'model')); END IF;
       RETURN to_jsonb(completed);
     END IF;
   END IF;
 END IF;
 RETURN studio.studio_knowledge_triage_device_command(p_token_hash,p_app,p_operation,p_body,p_estio_authorized_by,p_observed);
END $$;

-- Explicit per-kind bounds: feature cards remain below the global defaults; whole conversations retain their Phase 14 exception.
ALTER TABLE studio.studio_jobs DROP CONSTRAINT studio_jobs_payload_check,
 ADD CONSTRAINT studio_jobs_payload_check CHECK(jsonb_typeof(payload)='object' AND octet_length(payload::text)<=CASE
   WHEN kind='studio.knowledge_feature_card' THEN 64000 WHEN payload#>>'{snapshot,knowledgeConversationsVersion}'='1' THEN 450000 ELSE 65536 END),
 DROP CONSTRAINT studio_jobs_result_check,
 ADD CONSTRAINT studio_jobs_result_check CHECK(result IS NULL OR (jsonb_typeof(result)='object' AND octet_length(result::text)<=CASE
   WHEN kind='studio.knowledge_feature_card' THEN 52000 WHEN jsonb_typeof(result->'turns')='array' AND jsonb_typeof(result->'positions')='object' THEN 650000
   WHEN result->>'codeChanges'='true' THEN 115000 ELSE 65536 END));

REVOKE ALL ON FUNCTION studio.studio_sync_knowledge_feature_area(),studio.studio_knowledge_feature_card_route(studio.studio_devices),
 studio.studio_request_knowledge_feature_card(text,text,text,uuid,jsonb,uuid),studio.studio_validate_knowledge_feature_card(studio.studio_jobs,jsonb),
 studio.studio_record_knowledge_feature_card_result(studio.studio_jobs,jsonb,text),studio.studio_knowledge_feature_card_command(text,text,text,uuid,uuid,text,jsonb,text),
 studio.studio_mark_stale_feature_cards(),studio.studio_cancel_knowledge_feature_cards(text,text,text,uuid),
 studio.studio_knowledge_feature_card_device_command(text,text,text,jsonb,text,jsonb) FROM PUBLIC,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_request_knowledge_feature_card(text,text,text,uuid,jsonb,uuid),
 studio.studio_knowledge_feature_card_command(text,text,text,uuid,uuid,text,jsonb,text),
 studio.studio_cancel_knowledge_feature_cards(text,text,text,uuid),
 studio.studio_knowledge_feature_card_device_command(text,text,text,jsonb,text,jsonb) TO service_role;

COMMIT;
