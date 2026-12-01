BEGIN;

CREATE OR REPLACE FUNCTION studio.studio_mark_knowledge_briefs_stale(p_location text,p_topic_ids uuid[]) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
 -- Serialize edits with lazy creation, including edits that begin before a brief exists.
 PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0));
 WITH RECURSIVE ancestors AS (
   SELECT id,parent_id FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=ANY(p_topic_ids)
   UNION
   SELECT t.id,t.parent_id FROM studio.studio_knowledge_topics t JOIN ancestors a ON a.parent_id=t.id WHERE t.location_id=p_location
 )
 UPDATE studio.studio_knowledge_briefs b SET stale=true,stale_since=coalesce(b.stale_since,clock_timestamp()),updated_at=clock_timestamp()
 WHERE b.location_id=p_location AND b.topic_id IN (SELECT id FROM ancestors);
END $$;


-- The reserved model marker stores an owner pin without changing the Phase 1 schema.
CREATE FUNCTION studio.studio_knowledge_brief_pinned(b studio.studio_knowledge_briefs)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
 SELECT coalesce(b.model=':owner-pinned',false);
$$;

CREATE FUNCTION studio.studio_knowledge_synthesis_key(p_topic uuid,p_version bigint,p_updated_at timestamptz)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
 SELECT 'knowledge-synthesis:'||p_topic||':'||p_version||':'||extract(epoch FROM p_updated_at);
$$;

-- Include ancestor-only topics, and stale briefs whose last takeaway has been retired.
CREATE FUNCTION studio.studio_knowledge_synthesis_candidates(p_location text)
RETURNS TABLE(topic_id uuid,depth integer,stale_since timestamptz,ready boolean)
LANGUAGE sql STABLE SET search_path TO '' AS $$
 WITH RECURSIVE relevant(id,parent_id,depth) AS (
   SELECT t.id,t.parent_id,t.depth FROM studio.studio_knowledge_topics t
   WHERE t.location_id=p_location AND (
     EXISTS (SELECT 1 FROM studio.studio_knowledge_insights i WHERE i.location_id=p_location AND i.topic_id=t.id
       AND i.status='approved' AND i.superseded_by IS NULL)
     OR EXISTS (SELECT 1 FROM studio.studio_knowledge_briefs b WHERE b.location_id=p_location AND b.topic_id=t.id
       AND (b.stale OR studio.studio_knowledge_brief_pinned(b)))
   )
   UNION
   SELECT t.id,t.parent_id,t.depth FROM studio.studio_knowledge_topics t JOIN relevant r ON r.parent_id=t.id
   WHERE t.location_id=p_location
 ), dirty AS (
   SELECT r.id,r.parent_id,r.depth,b.stale_since,b.version,b.updated_at
   FROM relevant r LEFT JOIN studio.studio_knowledge_briefs b ON b.location_id=p_location AND b.topic_id=r.id
   WHERE (b.topic_id IS NULL OR b.stale) AND NOT studio.studio_knowledge_brief_pinned(b)
 )
 SELECT d.id,d.depth,d.stale_since,NOT EXISTS (SELECT 1 FROM dirty c WHERE c.parent_id=d.id)
 FROM dirty d
 WHERE NOT EXISTS (SELECT 1 FROM studio.studio_jobs j WHERE j.location_id=p_location AND
   (j.idempotency_key=studio.studio_knowledge_synthesis_key(d.id,d.version,d.updated_at)
    OR (j.status IN ('queued','running') AND j.idempotency_key LIKE 'knowledge-synthesis:'||d.id||':%')));
$$;

CREATE FUNCTION studio.studio_knowledge_synthesis_locations(p_limit integer)
RETURNS TABLE(location_id text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
 SELECT l.id FROM public."Location" l
 WHERE EXISTS (SELECT 1 FROM studio.studio_knowledge_synthesis_candidates(l.id) c WHERE c.ready)
 -- Vary the window so Locations without a ready AI connection don't monopolize a bounded sweep.
 ORDER BY md5(l.id||floor(extract(epoch FROM statement_timestamp())/300)::text),l.id
 LIMIT least(greatest(coalesce(p_limit,0),0),25);
$$;

CREATE FUNCTION studio.studio_knowledge_synthesis_snapshot(p_location text,p_topic uuid)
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
   ) e
   WHERE i.location_id=p_location AND i.topic_id=p_topic AND i.status='approved' AND i.superseded_by IS NULL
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
 ), children AS (
   SELECT c.id,cardinality(c.cited_insight_ids) AS total_ids,jsonb_build_object(
     'id',c.id,'name',left(c.name,120),'headline',left(c.headline,120),'summary',left(c.summary,600),
     'citedInsightIds',coalesce((
       SELECT jsonb_agg(id ORDER BY ord) FROM (
         SELECT i.id,ref.ord FROM unnest(c.cited_insight_ids) WITH ORDINALITY ref(id,ord)
         JOIN studio.studio_knowledge_insights i ON i.location_id=p_location AND i.id=ref.id
         JOIN descendants d ON d.id=i.topic_id AND d.child_id=c.id
         WHERE i.status='approved' AND i.superseded_by IS NULL ORDER BY ref.ord LIMIT 16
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

CREATE FUNCTION studio.studio_knowledge_synthesis_has_evidence(p_snapshot jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
 SELECT jsonb_array_length(p_snapshot->'takeaways')>0 OR EXISTS (
   SELECT 1 FROM jsonb_array_elements(p_snapshot->'children') c WHERE jsonb_array_length(c->'citedInsightIds')>0);
$$;

-- Both initial admission and pre-generation device fallback use the same route.
CREATE FUNCTION studio.studio_admit_knowledge_synthesis(p_location text,p_app text,p_user text,p_job uuid,
 p_review uuid,p_route jsonb,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SET search_path TO '' AS $$
DECLARE admitted jsonb; step jsonb; candidates jsonb; ordinal bigint;
 skipped jsonb:=coalesce(p_route->'skipped','[]');
 chain text[]:=studio.studio_location_ai_chain(p_location);
BEGIN
 FOR step,ordinal IN SELECT value,ord FROM jsonb_array_elements(p_route->'candidates') WITH ORDINALITY a(value,ord) LOOP
   IF NOT (step->>'kind'=ANY(chain)) THEN CONTINUE; END IF;
   IF p_review IS NOT NULL AND step->>'kind' IN ('device_codex','device_claude') THEN
     admitted:=studio.studio_admit_text_route_before_synthesis(p_location,p_app,p_user,p_review,'{}',
       p_route||jsonb_build_object('candidates',jsonb_build_array(step),'skipped',skipped),p_reason);
     IF admitted ? 'rejected' THEN
       skipped:=admitted->'rejected';
       p_reason:=coalesce(p_reason,skipped->(-1)->>'reason');
       CONTINUE;
     END IF;
     SELECT coalesce(jsonb_agg(value ORDER BY ord),'[]') INTO candidates
     FROM jsonb_array_elements(p_route->'candidates') WITH ORDINALITY a(value,ord) WHERE ord>ordinal;
   ELSIF step->>'kind'='chatgpt_subscription' OR
     (step->>'kind'='openai_key' AND studio.studio_openai_route_reason(p_location) IS NULL) THEN
     SELECT jsonb_agg(value ORDER BY ord) INTO candidates
     FROM jsonb_array_elements(p_route->'candidates') WITH ORDINALITY a(value,ord)
     WHERE ord>=ordinal AND value->>'kind' IN ('chatgpt_subscription','openai_key') AND value->>'kind'=ANY(chain);
     admitted:=jsonb_build_object('requested',p_route->'requested','actual',step-'deviceId','skipped',skipped,
       'reason',left(p_reason||' → '||studio.studio_route_label(step->>'kind'),300));
     UPDATE studio.studio_jobs SET kind='studio.knowledge_synthesize',execution_target='hosted',device_id=NULL,max_attempts=1,
       payload=payload-ARRAY['reviewId','workflow','provider','model','configVersion'] WHERE location_id=p_location AND id=p_job;
     DELETE FROM studio.studio_idea_reviews WHERE location_id=p_location AND id=p_review;
   ELSE CONTINUE;
   END IF;
   admitted:=admitted||jsonb_build_object('candidates',candidates);
   UPDATE studio.studio_jobs SET route=admitted WHERE location_id=p_location AND id=p_job;
   RETURN admitted;
 END LOOP;
 RETURN jsonb_build_object('rejected',skipped);
END $$;

ALTER FUNCTION studio.studio_admit_text_route(text,text,text,uuid,jsonb,jsonb,text)
 RENAME TO studio_admit_text_route_before_synthesis;
CREATE FUNCTION studio.studio_admit_text_route(p_location text,p_app text,p_user text,p_review uuid,p_command jsonb,p_route jsonb,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE job_id uuid;
BEGIN
 IF p_command->>'mode' IS DISTINCT FROM 'knowledge_synthesis' THEN
   RETURN studio.studio_admit_text_route_before_synthesis(p_location,p_app,p_user,p_review,p_command,p_route,p_reason);
 END IF;
 SELECT r.job_id INTO job_id FROM studio.studio_idea_reviews r WHERE r.location_id=p_location AND r.id=p_review
   AND r.snapshot->>'mode'='knowledge_synthesis' FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('rejected',coalesce(p_route->'skipped','[]')); END IF;
 RETURN studio.studio_admit_knowledge_synthesis(p_location,p_app,p_user,job_id,p_review,p_route,p_reason);
END $$;

CREATE FUNCTION studio.studio_enqueue_knowledge_synthesis_job(
 p_location text,p_topic uuid,p_app text,p_user text,p_route jsonb,p_refresh boolean
) RETURNS jsonb LANGUAGE plpgsql SET search_path TO '' AS $$
DECLARE b studio.studio_knowledge_briefs%rowtype; j studio.studio_jobs%rowtype;
 snap jsonb; routed jsonb; v_review uuid; v_key text;
BEGIN
 IF NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=p_topic) THEN
   RAISE EXCEPTION 'Topic unavailable' USING ERRCODE='P0002';
 END IF;
 SELECT * INTO b FROM studio.studio_knowledge_briefs WHERE location_id=p_location AND topic_id=p_topic FOR UPDATE;
 IF studio.studio_knowledge_brief_pinned(b) THEN RETURN jsonb_build_object('outcome','pinned'); END IF;
 IF EXISTS (SELECT 1 FROM studio.studio_knowledge_synthesis_candidates(p_location) c WHERE c.topic_id=p_topic AND NOT c.ready)
 OR EXISTS (
   SELECT 1 FROM studio.studio_knowledge_topics t JOIN studio.studio_knowledge_briefs child
     ON child.location_id=t.location_id AND child.topic_id=t.id
   WHERE t.location_id=p_location AND t.parent_id=p_topic AND child.stale AND NOT studio.studio_knowledge_brief_pinned(child)
 ) THEN RETURN jsonb_build_object('outcome','waiting_for_children'); END IF;

 SELECT * INTO j FROM studio.studio_jobs WHERE location_id=p_location AND status IN ('queued','running')
  AND idempotency_key LIKE 'knowledge-synthesis:'||p_topic||':%' LIMIT 1;
 IF FOUND THEN RETURN jsonb_build_object('outcome','already_queued','jobId',j.id); END IF;

 snap:=studio.studio_knowledge_synthesis_snapshot(p_location,p_topic);
 IF NOT studio.studio_knowledge_synthesis_has_evidence(snap) AND b.topic_id IS NULL THEN
   RETURN jsonb_build_object('outcome','empty');
 END IF;
 IF b.topic_id IS NULL THEN
   INSERT INTO studio.studio_knowledge_briefs(location_id,topic_id,headline,summary,brief)
   VALUES(p_location,p_topic,'','','') RETURNING * INTO b;
 END IF;
 IF coalesce(jsonb_array_length(p_route->'candidates'),0)=0
    AND studio.studio_knowledge_synthesis_has_evidence(snap) THEN
   RETURN jsonb_build_object('outcome','route_unavailable');
 END IF;
 BEGIN
   IF p_refresh THEN
     UPDATE studio.studio_knowledge_briefs SET version=version+1,stale=true,
       stale_since=coalesce(stale_since,clock_timestamp()),updated_at=clock_timestamp()
     WHERE location_id=p_location AND topic_id=p_topic RETURNING * INTO b;
   END IF;
   v_key:=studio.studio_knowledge_synthesis_key(p_topic,b.version,b.updated_at);
   INSERT INTO studio.studio_jobs(location_id,kind,idempotency_key,payload,created_by_clerk_user_id,max_attempts)
   VALUES(p_location,'studio.knowledge_synthesize',v_key,
     jsonb_build_object('topicId',p_topic,'briefVersion',b.version::text,'briefUpdatedAt',b.updated_at,
       'promptVersion','studio.knowledge-synthesize.v1','snapshot',snap),p_user,1)
   ON CONFLICT(location_id,idempotency_key) DO NOTHING RETURNING * INTO j;
   IF NOT FOUND THEN
     SELECT * INTO j FROM studio.studio_jobs WHERE location_id=p_location AND idempotency_key=v_key;
     RETURN jsonb_build_object('outcome','already_queued','jobId',j.id);
   END IF;

   IF studio.studio_knowledge_synthesis_has_evidence(snap) THEN
     IF p_user IS NOT NULL AND EXISTS (SELECT 1 FROM jsonb_array_elements(p_route->'candidates') c
        WHERE c->>'kind' IN ('device_codex','device_claude')) THEN
       -- brand_profile is the internal slot permitted by the closed text-run ledger.
       -- Synthesis is distinguished by its snapshot mode and exact prompt version.
       INSERT INTO studio.studio_idea_reviews(location_id,request_id,created_by_clerk_user_id,actor_app,
         request,snapshot,prompt_version,job_id,workflow)
       VALUES(p_location,j.id,p_user,p_app,'{}',snap,'studio.knowledge-synthesize.v1',j.id,'brand_profile')
       RETURNING id INTO v_review;
       UPDATE studio.studio_jobs SET payload=payload||jsonb_build_object('reviewId',v_review) WHERE id=j.id;
     END IF;
     routed:=studio.studio_admit_knowledge_synthesis(p_location,p_app,p_user,j.id,v_review,p_route,NULL);
     IF routed ? 'rejected' THEN
       RAISE EXCEPTION 'No Knowledge synthesis route ready' USING ERRCODE='P2020';
     END IF;
   END IF;
   INSERT INTO studio.studio_job_events(job_id,location_id,attempt,event) VALUES(j.id,p_location,0,'queued');
   RETURN jsonb_build_object('outcome','queued','jobId',j.id);
 EXCEPTION WHEN SQLSTATE 'P2020' THEN
   RETURN jsonb_build_object('outcome','route_unavailable');
 END;
END $$;

CREATE FUNCTION studio.studio_claim_knowledge_synthesis(p_location text,p_limit integer,p_route jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE c record; outcome jsonb; results jsonb:='[]';
BEGIN
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 10 OR jsonb_typeof(p_route->'candidates') IS DISTINCT FROM 'array'
   OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_route->'candidates') s
     WHERE coalesce(s->>'kind','') NOT IN ('chatgpt_subscription','openai_key')) THEN
   RAISE EXCEPTION 'Invalid background Knowledge synthesis route or limit' USING ERRCODE='22023';
 END IF;
 -- Claim and queue atomically. Concurrent cron invocations skip an active Location sweep.
 IF NOT pg_try_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0)) THEN RETURN results; END IF;
 FOR c IN SELECT * FROM studio.studio_knowledge_synthesis_candidates(p_location) WHERE ready
   ORDER BY depth DESC,stale_since NULLS FIRST,topic_id LIMIT p_limit LOOP
   outcome:=studio.studio_enqueue_knowledge_synthesis_job(p_location,c.topic_id,NULL,NULL,p_route,false);
   results:=results||jsonb_build_array(outcome||jsonb_build_object('topicId',c.topic_id));
 END LOOP;
 RETURN results;
END $$;

CREATE FUNCTION studio.studio_request_knowledge_synthesis(p_location text,p_app text,p_user text,p_request uuid,p_topic uuid,p_route jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path TO '' AS $$
DECLARE command jsonb:=jsonb_build_object('action','refreshBrief','actor',p_user,'app',p_app,'topicId',p_topic); result jsonb;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,false);
 result:=studio.studio_knowledge_request_replay(p_location,p_request,command);
 IF result IS NOT NULL THEN RETURN result; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0));
 result:=studio.studio_enqueue_knowledge_synthesis_job(p_location,p_topic,p_app,p_user,p_route,true);
 IF result->>'outcome' IN ('queued','already_queued','pinned') THEN
   INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result) VALUES(p_location,p_request,command,result);
 END IF;
 RETURN result;
END $$;

CREATE FUNCTION studio.studio_edit_knowledge_brief(p_location text,p_app text,p_user text,p_request uuid,p_topic uuid,p_layers jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE command jsonb:=jsonb_build_object('action','editBrief','actor',p_user,'app',p_app,'topicId',p_topic,'layers',p_layers);
 result jsonb; parent uuid; ids uuid[];
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
 result:=studio.studio_knowledge_request_replay(p_location,p_request,command);
 IF result IS NOT NULL THEN RETURN result; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0));
 SELECT parent_id INTO parent FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=p_topic;
 IF NOT FOUND THEN RAISE EXCEPTION 'Topic unavailable' USING ERRCODE='P0002'; END IF;

 IF p_layers IS NULL THEN
   UPDATE studio.studio_knowledge_briefs b SET model=NULL,stale=true,
     stale_since=coalesce(b.stale_since,clock_timestamp()),updated_at=clock_timestamp(),version=version+1
   WHERE b.location_id=p_location AND b.topic_id=p_topic AND studio.studio_knowledge_brief_pinned(b);
   IF FOUND THEN PERFORM studio.studio_mark_knowledge_briefs_stale(p_location,ARRAY[parent]); END IF;
 ELSE
   IF jsonb_typeof(p_layers) IS DISTINCT FROM 'object' OR p_layers-ARRAY['headline','summary','brief']<>'{}'
     OR jsonb_typeof(p_layers->'headline') IS DISTINCT FROM 'string' OR char_length(btrim(p_layers->>'headline')) NOT BETWEEN 1 AND 120
     OR jsonb_typeof(p_layers->'summary') IS DISTINCT FROM 'string' OR char_length(btrim(p_layers->>'summary')) NOT BETWEEN 1 AND 600
     OR jsonb_typeof(p_layers->'brief') IS DISTINCT FROM 'string' OR char_length(btrim(p_layers->>'brief')) NOT BETWEEN 1 AND 12500
     OR (p_layers->>'headline') ~ '[\r\n]' OR (p_layers->>'summary') ~ '[\r\n]' THEN
     RAISE EXCEPTION 'Invalid owner brief layers' USING ERRCODE='22023';
   END IF;
   SELECT coalesce(array_agg(DISTINCT m[1]::uuid ORDER BY m[1]::uuid),'{}') INTO ids
   FROM regexp_matches(p_layers->>'brief','\[t:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\]','g') m;
   IF EXISTS (
     WITH RECURSIVE tree(id) AS (
       SELECT p_topic UNION ALL SELECT t.id FROM studio.studio_knowledge_topics t JOIN tree ON t.parent_id=tree.id
       WHERE t.location_id=p_location
     )
     SELECT 1 FROM unnest(ids) ref(id) WHERE NOT EXISTS (
       SELECT 1 FROM studio.studio_knowledge_insights i JOIN tree t ON t.id=i.topic_id
       WHERE i.location_id=p_location AND i.id=ref.id AND i.status='approved' AND i.superseded_by IS NULL
     )
   ) THEN RAISE EXCEPTION 'Invalid owner brief citation' USING ERRCODE='22023'; END IF;
   INSERT INTO studio.studio_knowledge_briefs(location_id,topic_id,headline,summary,brief,cited_insight_ids,model,stale,stale_since)
   VALUES(p_location,p_topic,p_layers->>'headline',p_layers->>'summary',p_layers->>'brief',ids,':owner-pinned',false,NULL)
   ON CONFLICT(location_id,topic_id) DO UPDATE SET headline=excluded.headline,summary=excluded.summary,brief=excluded.brief,
     cited_insight_ids=excluded.cited_insight_ids,model=excluded.model,generated_by_job_id=NULL,stale=false,stale_since=NULL,
     updated_at=clock_timestamp(),version=studio_knowledge_briefs.version+1;
   PERFORM studio.studio_mark_knowledge_briefs_stale(p_location,ARRAY[parent]);
 END IF;
 result:=jsonb_build_object('topicId',p_topic,'pinned',p_layers IS NOT NULL);
 INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result) VALUES(p_location,p_request,command,result);
 RETURN result;
END $$;

CREATE FUNCTION studio.studio_validate_knowledge_synthesis(p_result jsonb,p_snapshot jsonb)
RETURNS void LANGUAGE plpgsql SET search_path TO '' AS $$
DECLARE marker text:='\[t:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\]';
 line text; claim text; section boolean:=false; bullet boolean:=false;
 used text[]; listed text[];
BEGIN
 IF jsonb_typeof(p_result) IS DISTINCT FROM 'object'
   OR p_result-ARRAY['headline','summary','brief','cited_insight_ids']<>'{}'
   OR jsonb_typeof(p_result->'headline') IS DISTINCT FROM 'string'
   OR jsonb_typeof(p_result->'summary') IS DISTINCT FROM 'string'
   OR jsonb_typeof(p_result->'brief') IS DISTINCT FROM 'string'
   OR jsonb_typeof(p_result->'cited_insight_ids') IS DISTINCT FROM 'array' THEN
   RAISE EXCEPTION 'Invalid Knowledge synthesis result' USING ERRCODE='22023';
 END IF;
 IF NOT studio.studio_knowledge_synthesis_has_evidence(p_snapshot)
   AND p_result='{"headline":"","summary":"","brief":"","cited_insight_ids":[]}' THEN RETURN; END IF;
 IF char_length(p_result->>'headline') NOT BETWEEN 1 AND 120 OR char_length(p_result->>'summary') NOT BETWEEN 1 AND 600
   OR char_length(p_result->>'brief') NOT BETWEEN 1 AND 12500
   OR EXISTS (SELECT 1 FROM jsonb_each_text(p_result) f WHERE f.key<>'cited_insight_ids' AND f.value ~ '(^[[:space:]]|[[:space:]]$)')
   OR concat(p_result->>'headline',p_result->>'summary') ~* '[\r\n]|\[t[[:space:]]*:'
   OR (SELECT count(*) FROM regexp_matches(regexp_replace(p_result->>'brief',marker,'','g'),'\S+','g'))>800 THEN
   RAISE EXCEPTION 'Invalid Knowledge synthesis layer lengths or format' USING ERRCODE='22023';
 END IF;
 FOR line IN SELECT value FROM unnest(string_to_array(p_result->>'brief',E'\n')) value LOOP
   IF line='' THEN CONTINUE; END IF;
   IF left(line,3)='## ' AND lower(substr(line,4))=ANY(studio.studio_knowledge_lenses()||ARRAY['overview']) THEN
     IF section AND NOT bullet THEN RAISE EXCEPTION 'Empty Knowledge synthesis section' USING ERRCODE='22023'; END IF;
     section:=true;
     bullet:=false;
     CONTINUE;
   END IF;
   claim:=regexp_replace(substr(line,3),'(?: +'||marker||')+\.$','');
   IF NOT section OR left(line,2)<>'- ' OR claim=substr(line,3) OR claim=''
     OR claim ~* '\[t[[:space:]]*:|[.!?]([[:space:]]|$)' THEN
     RAISE EXCEPTION 'Knowledge synthesis sentences need takeaway citations' USING ERRCODE='22023';
   END IF;
   bullet:=true;
 END LOOP;
 SELECT array_agg(DISTINCT m[1] ORDER BY m[1]) INTO used FROM regexp_matches(p_result->>'brief',marker,'g') m;
 SELECT array_agg(value ORDER BY value) INTO listed FROM jsonb_array_elements_text(p_result->'cited_insight_ids');
 IF NOT bullet OR used IS DISTINCT FROM listed OR EXISTS (
   SELECT id FROM unnest(used) id
   EXCEPT
   (SELECT t->>'id' FROM jsonb_array_elements(p_snapshot->'takeaways') t
    UNION ALL SELECT id FROM jsonb_array_elements(p_snapshot->'children') c,jsonb_array_elements_text(c->'citedInsightIds') id)
 ) THEN RAISE EXCEPTION 'Invalid Knowledge synthesis citations' USING ERRCODE='22023'; END IF;
END $$;

-- Existing text-run admission, readiness, lease checks and completion remain authoritative.
ALTER FUNCTION studio.studio_enqueue_routed_text_run(text,text,text,text,jsonb) RENAME TO studio_enqueue_text_before_synthesis;
CREATE FUNCTION studio.studio_enqueue_routed_text_run(p_location_id text,p_actor_app text,p_clerk_user_id text,p_workflow text,p_command jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
 IF p_workflow='knowledge_synthesis' THEN
   RETURN studio.studio_request_knowledge_synthesis(p_location_id,p_actor_app,p_clerk_user_id,
     (p_command->>'requestId')::uuid,(p_command->>'topicId')::uuid,p_command->'route');
 END IF;
 RETURN studio.studio_enqueue_text_before_synthesis(p_location_id,p_actor_app,p_clerk_user_id,p_workflow,p_command);
END $$;

ALTER FUNCTION studio.studio_pick_text_device(text,text,text,text,jsonb,jsonb,text,uuid) RENAME TO studio_pick_text_device_before_synthesis;
CREATE FUNCTION studio.studio_pick_text_device(p_location text,p_app text,p_user text,p_workflow text,p_command jsonb,p_snapshot jsonb,p_provider text,p_device uuid)
RETURNS studio.studio_devices LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE d studio.studio_devices;
BEGIN
 d:=studio.studio_pick_text_device_before_synthesis(p_location,p_app,p_user,p_workflow,p_command,p_snapshot,p_provider,p_device);
 IF p_snapshot->>'mode'='knowledge_synthesis' AND d.report->>'knowledgeSynthesisVersion' IS DISTINCT FROM '1' THEN RETURN NULL; END IF;
 RETURN d;
END $$;

ALTER FUNCTION studio.studio_validate_text_run_result(text,jsonb,jsonb) RENAME TO studio_validate_text_before_synthesis;
CREATE FUNCTION studio.studio_validate_text_run_result(p_workflow text,p_result jsonb,snapshot jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
 IF p_workflow='brand_profile' AND snapshot->>'mode'='knowledge_synthesis' THEN
   PERFORM studio.studio_validate_knowledge_synthesis(p_result,snapshot);
 ELSE
   PERFORM studio.studio_validate_text_before_synthesis(p_workflow,p_result,snapshot);
 END IF;
END $$;

CREATE FUNCTION studio.studio_save_knowledge_synthesis(j studio.studio_jobs,p_output jsonb,p_model text)
RETURNS boolean LANGUAGE plpgsql SET search_path TO '' AS $$
DECLARE b studio.studio_knowledge_briefs%rowtype; parent uuid; ids uuid[];
 topic uuid:=(j.payload->>'topicId')::uuid;
BEGIN
 PERFORM studio.studio_validate_knowledge_synthesis(p_output,j.payload->'snapshot');
 PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||j.location_id,0));
 SELECT * INTO b FROM studio.studio_knowledge_briefs WHERE location_id=j.location_id AND topic_id=topic FOR UPDATE;
 IF NOT FOUND OR studio.studio_knowledge_brief_pinned(b)
   OR b.version::text IS DISTINCT FROM j.payload->>'briefVersion'
   OR b.updated_at IS DISTINCT FROM (j.payload->>'briefUpdatedAt')::timestamptz THEN RETURN false; END IF;
 IF (studio.studio_knowledge_synthesis_has_evidence(j.payload->'snapshot') AND (
   p_model IS NULL OR p_model=':owner-pinned' OR char_length(p_model) NOT BETWEEN 1 AND 180
 )) THEN RAISE EXCEPTION 'Invalid synthesis model' USING ERRCODE='22023'; END IF;
 SELECT coalesce(array_agg(value::uuid ORDER BY ord),'{}') INTO ids
 FROM jsonb_array_elements_text(p_output->'cited_insight_ids') WITH ORDINALITY AS x(value,ord);
 UPDATE studio.studio_knowledge_briefs SET headline=p_output->>'headline',summary=p_output->>'summary',
   brief=p_output->>'brief',cited_insight_ids=ids,model=p_model,generated_by_job_id=j.id,
   stale=false,stale_since=NULL,version=version+1,updated_at=clock_timestamp()
 WHERE location_id=j.location_id AND topic_id=topic;
 IF (b.headline,b.summary,b.cited_insight_ids) IS DISTINCT FROM (p_output->>'headline',p_output->>'summary',ids) THEN
   SELECT parent_id INTO parent FROM studio.studio_knowledge_topics WHERE location_id=j.location_id AND id=topic;
   PERFORM studio.studio_mark_knowledge_briefs_stale(j.location_id,ARRAY[parent]);
 END IF;
 RETURN true;
END $$;

-- Publish in the same transaction that completes either executor's existing queue lease.
ALTER FUNCTION studio.studio_complete_job(uuid,text,uuid,jsonb) RENAME TO studio_complete_job_before_synthesis;
CREATE FUNCTION studio.studio_complete_job(p_job_id uuid,p_worker_id text,p_lease_token uuid,p_result jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE j studio.studio_jobs%rowtype; saved boolean; model text;
BEGIN
 SELECT * INTO j FROM studio.studio_jobs WHERE id=p_job_id AND status='running'
  AND lease_owner=p_worker_id AND lease_token=p_lease_token AND lease_expires_at>clock_timestamp()
  AND kind IN ('studio.knowledge_synthesize','studio.text_run')
  AND payload->>'promptVersion'='studio.knowledge-synthesize.v1' FOR UPDATE;
 IF NOT FOUND THEN RETURN studio.studio_complete_job_before_synthesis(p_job_id,p_worker_id,p_lease_token,p_result); END IF;
 IF p_result->>'skippedStale'='true' AND j.kind='studio.knowledge_synthesize' THEN
   saved:=false;
 ELSE
   model:=CASE WHEN j.kind='studio.text_run' THEN 'mac_'||(p_result->>'provider')||':'||(p_result->>'model') ELSE p_result->>'model' END;
   saved:=studio.studio_save_knowledge_synthesis(j,p_result->'output',model);
 END IF;
 IF j.kind='studio.knowledge_synthesize' AND jsonb_typeof(p_result->'route')='object' THEN
   UPDATE studio.studio_jobs SET route=route||jsonb_build_object(
     'actual',p_result#>'{route,actual}','reason',p_result#>'{route,switchReason}') WHERE id=j.id;
 END IF;
 IF j.kind='studio.text_run' THEN
   UPDATE studio.studio_idea_reviews SET stale_at_completion=NOT saved
   WHERE location_id=j.location_id AND id=(j.payload->>'reviewId')::uuid AND job_id=j.id;
 END IF;
 IF NOT studio.studio_complete_job_before_synthesis(p_job_id,p_worker_id,p_lease_token,
   p_result||jsonb_build_object('staleAtCompletion',NOT saved,'coverage',j.payload#>'{snapshot,coverage}')) THEN
   RAISE EXCEPTION 'Synthesis lease expired before publication' USING ERRCODE='40001';
 END IF;
 RETURN true;
END $$;

-- Use the shared server-side budget lock and its existing settlement/release functions.
ALTER FUNCTION studio.studio_reserve_crm_ai_spend(text,text,text,bigint,jsonb) RENAME TO studio_reserve_crm_ai_spend_before_synthesis;
CREATE FUNCTION studio.studio_reserve_crm_ai_spend(p_location_id text,p_kind text,p_operation text,p_estimated_micros bigint,p_route jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE reservation uuid;
BEGIN
 IF p_operation IS DISTINCT FROM 'knowledge_synthesis' THEN
   RETURN studio.studio_reserve_crm_ai_spend_before_synthesis(p_location_id,p_kind,p_operation,p_estimated_micros,p_route);
 END IF;
 IF p_kind IS DISTINCT FROM 'openai_key' THEN RAISE EXCEPTION 'Invalid paid Knowledge route' USING ERRCODE='22023'; END IF;
 reservation:=studio.studio_reserve_crm_ai_spend_before_synthesis(p_location_id,p_kind,'crm_summary',p_estimated_micros,p_route);
 UPDATE studio.studio_ai_usage SET operation='crm.knowledge_synthesis' WHERE location_id=p_location_id AND id=reservation;
 RETURN reservation;
END $$;
REVOKE ALL ON FUNCTION studio.studio_reserve_crm_ai_spend_before_synthesis(text,text,text,bigint,jsonb) FROM PUBLIC,service_role;
REVOKE ALL ON FUNCTION studio.studio_reserve_crm_ai_spend(text,text,text,bigint,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.studio_reserve_crm_ai_spend(text,text,text,bigint,jsonb) TO service_role;

REVOKE ALL ON FUNCTION
 studio.studio_admit_knowledge_synthesis(text,text,text,uuid,uuid,jsonb,text),
 studio.studio_admit_text_route_before_synthesis(text,text,text,uuid,jsonb,jsonb,text),
 studio.studio_admit_text_route(text,text,text,uuid,jsonb,jsonb,text),
 studio.studio_knowledge_brief_pinned(studio.studio_knowledge_briefs),
 studio.studio_knowledge_synthesis_key(uuid,bigint,timestamptz),
 studio.studio_knowledge_synthesis_candidates(text),
 studio.studio_knowledge_synthesis_snapshot(text,uuid),
 studio.studio_knowledge_synthesis_has_evidence(jsonb),
 studio.studio_enqueue_knowledge_synthesis_job(text,uuid,text,text,jsonb,boolean),
 studio.studio_request_knowledge_synthesis(text,text,text,uuid,uuid,jsonb),
 studio.studio_validate_knowledge_synthesis(jsonb,jsonb),
 studio.studio_save_knowledge_synthesis(studio.studio_jobs,jsonb,text),
 studio.studio_enqueue_text_before_synthesis(text,text,text,text,jsonb),
 studio.studio_pick_text_device_before_synthesis(text,text,text,text,jsonb,jsonb,text,uuid),
 studio.studio_validate_text_before_synthesis(text,jsonb,jsonb),
 studio.studio_complete_job_before_synthesis(uuid,text,uuid,jsonb)
 FROM PUBLIC,service_role;

REVOKE ALL ON FUNCTION studio.studio_knowledge_synthesis_locations(integer),
 studio.studio_claim_knowledge_synthesis(text,integer,jsonb),studio.studio_edit_knowledge_brief(text,text,text,uuid,uuid,jsonb),
 studio.studio_enqueue_routed_text_run(text,text,text,text,jsonb),
 studio.studio_pick_text_device(text,text,text,text,jsonb,jsonb,text,uuid),
 studio.studio_validate_text_run_result(text,jsonb,jsonb),
 studio.studio_complete_job(uuid,text,uuid,jsonb) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION studio.studio_knowledge_synthesis_locations(integer),
 studio.studio_claim_knowledge_synthesis(text,integer,jsonb),studio.studio_edit_knowledge_brief(text,text,text,uuid,uuid,jsonb),
 studio.studio_enqueue_routed_text_run(text,text,text,text,jsonb),
 studio.studio_complete_job(uuid,text,uuid,jsonb) TO service_role;

COMMIT;
