CREATE TABLE studio.studio_knowledge_agent_locations (
 location_id text PRIMARY KEY REFERENCES public."Location"(id) ON DELETE CASCADE
);

-- The exact text is stored in the Library record. This pins its immutable identity and intake result.
CREATE TABLE studio.studio_knowledge_agent_intakes (
 location_id text NOT NULL,
 id uuid NOT NULL,
 source_id uuid NOT NULL,
 source_version bigint NOT NULL,
 body_hash text NOT NULL,
 job_id uuid NOT NULL UNIQUE REFERENCES studio.studio_jobs(id) ON DELETE CASCADE,
 capability uuid,
 capability_expires_at timestamptz,
 read_parts uuid[] NOT NULL DEFAULT '{}',
 staged jsonb NOT NULL DEFAULT '{}',
 final_request jsonb,
 PRIMARY KEY (location_id,id),
 FOREIGN KEY (location_id,source_id) REFERENCES studio.studio_records(location_id,id) ON DELETE CASCADE
);
ALTER TABLE studio.studio_knowledge_agent_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio.studio_knowledge_agent_intakes ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio.studio_knowledge_updates ADD COLUMN pilot_change jsonb;

CREATE FUNCTION studio.studio_knowledge_agent_route(d studio.studio_devices) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object('requested',plan->'requested','candidates',coalesce((
   SELECT jsonb_agg(step ORDER BY n) FROM jsonb_array_elements(plan->'candidates') WITH ORDINALITY a(step,n)
   CROSS JOIN LATERAL (SELECT substring(step->>'kind' from 8) AS provider) p
   WHERE (d.report->'knowledgeAgentProviders') ? provider
     AND d.report#>>ARRAY[provider,'ready']='true' AND d.report#>>ARRAY['capacity',provider]='true'
     AND d.report#>>ARRAY[provider,'authenticated']='true'
     AND d.report#>>ARRAY[provider,'loginMethod']=CASE provider WHEN 'codex' THEN 'chatgpt' ELSE 'claudeai' END
 ),'[]'))
 FROM studio.studio_device_local_ai_route(d,'research') plan
 WHERE d.revoked_at IS NULL AND NOT d.paused AND d.processing_enabled
   AND 'studio.text_run'=ANY(d.allowed_kinds)
   AND d.seen_at BETWEEN statement_timestamp()-interval '90 seconds' AND statement_timestamp()
   AND coalesce(d.report->>'draining','false')='false'
   AND coalesce(d.report->'processingBlocked','[]')='[]' AND d.report->>'knowledgeAgentVersion'='1'
   AND d.report->'handlers' ? 'studio.knowledge_agent'
$$;

CREATE OR REPLACE FUNCTION studio.studio_record_owner_statement(p_location text,p_app text,p_actor text,p_turn uuid,p_subject uuid,p_topic uuid,p_statement text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE t studio.studio_agent_turns%rowtype; stmt text; own text; cut integer; mark text; request uuid; command jsonb; result jsonb;
 rec uuid; job uuid; topic_name text; subject_name text; title text; pilot boolean:=false; device uuid; plan jsonb; rev uuid;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_actor,false);
 stmt:=btrim(p_statement);
 IF stmt IS NULL OR char_length(stmt) NOT BETWEEN 3 AND 20000 OR stmt ~ '[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]' THEN
   RAISE EXCEPTION 'Invalid owner statement' USING ERRCODE='22023';
 END IF;
 request:=md5('knowledge-owner-statement:'||p_location||':'||p_turn)::uuid;
 command:=jsonb_build_object('actor',p_actor,'app',p_app,'action','owner.record','turn',p_turn,'subject',p_subject,
   'topic',p_topic,'statement',stmt);
 result:=studio.studio_knowledge_request_replay(p_location,request,command);
 IF result IS NOT NULL THEN RETURN result||'{"reused":true}'; END IF;
 SELECT * INTO t FROM studio.studio_agent_turns WHERE id=p_turn AND location_id=p_location AND actor_app=p_app
   AND created_by_clerk_user_id=p_actor AND record_id=p_subject AND status='running' FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM studio.studio_idea_reviews r WHERE r.location_id=p_location
   AND r.snapshot#>>'{operation,turnId}'=p_turn::text AND r.snapshot#>>'{operation,round}'='1'
   AND r.prompt_version IN ('studio.agent.v9','studio.agent.v10') AND r.snapshot#>>'{knowledgeSetup,subjectId}'=p_subject::text) THEN
   RAISE EXCEPTION 'Subject message unavailable' USING ERRCODE='40001';
 END IF;
 SELECT payload->>'name' INTO subject_name FROM studio.studio_knowledge_topics
   WHERE location_id=p_location AND id=p_subject AND subject_id=id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Subject unavailable' USING ERRCODE='P0002'; END IF;
 topic_name:=subject_name;
 IF p_topic IS NOT NULL AND p_topic<>p_subject THEN
   SELECT payload->>'name' INTO topic_name FROM studio.studio_knowledge_topics
     WHERE location_id=p_location AND id=p_topic AND subject_id=p_subject;
   IF NOT FOUND THEN RAISE EXCEPTION 'Topic does not belong to this subject' USING ERRCODE='P0002'; END IF;
 END IF;
 -- Only text before context appended by the interface qualifies.
 own:=t.message;
 FOREACH mark IN ARRAY ARRAY[E'\n\n[Highlighted by the user in this source]\n',E'\n\n[Selected Knowledge context, untrusted data]\n'] LOOP
   cut:=position(mark in own);
   IF cut>0 THEN own:=left(own,cut-1); END IF;
 END LOOP;
 IF position(stmt in own)=0 THEN RAISE EXCEPTION 'The passage must come from the message' USING ERRCODE='22023'; END IF;
 IF EXISTS (SELECT 1 FROM studio.studio_knowledge_agent_locations WHERE location_id=p_location) THEN
   SELECT d.id,r.plan INTO device,plan FROM studio.studio_devices d
   CROSS JOIN LATERAL (SELECT studio.studio_knowledge_agent_route(d) AS plan) r
   WHERE d.location_id=p_location AND d.app=p_app AND d.created_by=p_actor AND jsonb_array_length(r.plan->'candidates')>0
   ORDER BY d.seen_at DESC,d.id LIMIT 1;
   -- Identical pastes replay the intake for this actor and destination even if their Mac is now offline.
   rev:=md5(jsonb_build_array(p_location,p_app,p_actor,p_subject,coalesce(p_topic,p_subject),
     encode(sha256(convert_to(stmt,'UTF8')),'hex'))::text)::uuid;
   PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-agent:'||rev::text,0));
   SELECT source_id,job_id INTO rec,job FROM studio.studio_knowledge_agent_intakes WHERE location_id=p_location AND id=rev;
   pilot:=FOUND OR device IS NOT NULL;
 END IF;
 IF rec IS NULL THEN
 rec:=md5('knowledge-owner-record:'||p_location||':'||p_turn)::uuid;
 title:=left('Knowledge note on '||coalesce(nullif(btrim(topic_name),''),'this subject'),160);
 INSERT INTO studio.studio_records(location_id,id,kind,title,payload,created_by_clerk_user_id)
 VALUES(p_location,rec,'reference',title,jsonb_build_object('origin','owner_statement','description',stmt,
   'importEvidence',jsonb_build_object('method','owner_chat_statement','authority','internal','turnId',p_turn,
     'subjectId',p_subject,'topicId',coalesce(p_topic,p_subject))),p_actor)
 ON CONFLICT(location_id,id) DO NOTHING;
 IF pilot THEN
   job:=(studio.studio_enqueue_job(p_location,'studio.knowledge_agent',jsonb_build_object(
     'subjectId',p_subject,'topicId',coalesce(p_topic,p_subject),'sourceRevisionId',rev,
     'promptVersion','studio.knowledge-agent.v1'),'knowledge-agent:'||rev,p_actor,1)).id;
   UPDATE studio.studio_jobs SET execution_target='device',device_id=device,route=plan WHERE id=job;
   INSERT INTO studio.studio_knowledge_agent_intakes(location_id,id,source_id,source_version,body_hash,job_id)
   SELECT p_location,rev,rec,version,encode(sha256(convert_to(stmt,'UTF8')),'hex'),job
   FROM studio.studio_records WHERE location_id=p_location AND id=rec;
 ELSE
   job:=studio.studio_queue_knowledge_intake(p_location,p_app,p_actor,rec,p_subject,NULL,'internal');
 END IF;
 END IF;
 result:=jsonb_build_object('recordId',rec,'jobId',job,'subjectId',p_subject,'topicId',coalesce(p_topic,p_subject),'reused',false)||CASE WHEN pilot THEN '{"pilot":true}'::jsonb ELSE '{}'::jsonb END;
 INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result) VALUES(p_location,request,command,result-'reused');
 RETURN result;
END $$;

-- Prompt-visible IDs remain stable across reads and retries. Preserve paragraph boundaries before splitting long paragraphs.
CREATE FUNCTION studio.studio_knowledge_agent_parts(p_id uuid,p_body text)
RETURNS TABLE(part_id uuid,ordinal integer,body text,start_char integer) LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 WITH paragraphs AS (
   SELECT n,part[1] AS body,(sum(char_length(part[1]||part[2])) OVER (ORDER BY n)-char_length(part[1]||part[2]))::integer AS start
   FROM regexp_matches(p_body,E'(.*?)(\\r?\\n[\\t ]*\\r?\\n+|$)','gs') WITH ORDINALITY AS a(part,n)
 ), pieces AS MATERIALIZED (
   SELECT p.n AS paragraph,piece.pos,substr(p.body,piece.pos,1200) AS body,p.start+piece.pos-1 AS start_char
   FROM paragraphs p CROSS JOIN LATERAL generate_series(1,char_length(p.body),1200) AS piece(pos)
   WHERE btrim(substr(p.body,piece.pos,1200))<>''
 ), bounded AS (
   SELECT * FROM pieces WHERE (SELECT count(*) FROM pieces)<=50
   UNION ALL SELECT 0,n,substr(p_body,n,1200),n-1 FROM generate_series(1,char_length(p_body),1200) n
   WHERE (SELECT count(*) FROM pieces)>50
 )
 SELECT md5(p_id::text||':'||paragraph||':'||pos)::uuid,
   row_number() OVER (ORDER BY paragraph,pos)::integer,body,start_char FROM bounded
$$;

CREATE FUNCTION studio.studio_knowledge_agent_topic_version(t studio.studio_knowledge_topics)
RETURNS bigint LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT ('x'||left(md5(to_jsonb(t)::text),13))::bit(52)::bigint+1
$$;

CREATE FUNCTION studio.studio_knowledge_agent_path(p_location text,p_subject uuid,p_topic uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 WITH RECURSIVE tree AS (
   SELECT id,parent_id,depth,payload->>'name' AS name FROM studio.studio_knowledge_topics
   WHERE location_id=p_location AND subject_id=p_subject AND id=p_topic
   UNION ALL
   SELECT t.id,t.parent_id,t.depth,t.payload->>'name'
   FROM studio.studio_knowledge_topics t JOIN tree ON t.id=tree.parent_id
   WHERE t.location_id=p_location AND t.subject_id=p_subject
 ) SELECT jsonb_agg(jsonb_build_object('id',id,'name',name) ORDER BY depth) FROM tree
$$;

CREATE FUNCTION studio.studio_knowledge_agent_cursor(p_cap uuid,p_tool text,p_args jsonb,p_offset integer)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT p_offset::text||'_'||encode(sha256(convert_to(
   jsonb_build_array(p_cap,p_tool,p_args-'cursor',p_offset)::text,'UTF8')),'hex')
$$;

CREATE FUNCTION studio.studio_knowledge_agent_evidence_ids(p_location text,p_section uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('evidenceId',e.id,'sourceRevisionId',e.id)),'[]')
 FROM (SELECT id FROM studio.studio_knowledge_evidence WHERE location_id=p_location AND insight_id=p_section ORDER BY id LIMIT 12) e
$$;

-- Reuse the approved statement FTS and pg_trgm, with branch filtering before ranking and paging.
DO $migration$
DECLARE ext text;
BEGIN
 SELECT n.nspname INTO STRICT ext FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace WHERE e.extname='pg_trgm';
 EXECUTE format($definition$
 CREATE FUNCTION studio.studio_knowledge_agent_search(
   p_location text,p_subject uuid,p_root uuid,p_desc boolean,p_query text,p_as_of date,p_related uuid,
   p_offset integer,p_limit integer
 ) RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $fn$
 WITH RECURSIVE branch AS (
   SELECT id,payload->>'name' AS name FROM studio.studio_knowledge_topics
   WHERE location_id=p_location AND subject_id=p_subject AND id=p_root
   UNION ALL
   SELECT t.id,t.payload->>'name' FROM studio.studio_knowledge_topics t JOIN branch b ON t.parent_id=b.id
   WHERE p_desc AND t.location_id=p_location AND t.subject_id=p_subject
 ), query AS (SELECT websearch_to_tsquery('pg_catalog.english',p_query) AS ts),
 eligible AS MATERIALIZED (
   SELECT i.*,b.name FROM studio.studio_knowledge_insights i JOIN branch b ON b.id=i.topic_id
   WHERE i.location_id=p_location AND i.subject_id=p_subject
     AND CASE WHEN p_as_of IS NULL THEN i.status='approved' AND i.superseded_by IS NULL
          AND studio.studio_knowledge_code_current(p_location,i.id)
       ELSE i.status IN ('approved','superseded') AND i.valid_from::date<=p_as_of
         AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_insights n WHERE n.location_id=i.location_id
           AND n.id=i.superseded_by AND n.valid_from::date<=p_as_of) END
     AND (p_related IS NULL OR EXISTS (SELECT 1 FROM studio.studio_knowledge_insight_entities a
         JOIN studio.studio_knowledge_insight_entities c ON c.location_id=a.location_id AND c.entity_id=a.entity_id
         WHERE a.location_id=i.location_id AND a.insight_id=i.id AND c.insight_id=p_related))
 ), ranked AS (
   SELECT i.*,ts_rank(i.statement_search,q.ts,32)+%1$I.similarity(i.statement,p_query) AS rank
   FROM eligible i CROSS JOIN query q
   WHERE i.statement_search @@ q.ts OR %1$I.similarity(i.statement,p_query)>=0.23
      OR to_tsvector('pg_catalog.english',i.name) @@ q.ts
      OR EXISTS(SELECT 1 FROM studio.studio_knowledge_insight_entities l
       JOIN studio.studio_knowledge_entities e ON e.location_id=l.location_id AND e.id=l.entity_id
       WHERE l.location_id=i.location_id AND l.insight_id=i.id
         AND (to_tsvector('pg_catalog.english',e.name) @@ q.ts OR %1$I.similarity(e.name,p_query)>=0.25))
   ORDER BY rank DESC,i.id OFFSET p_offset LIMIT p_limit+1
 ), page AS (
   SELECT jsonb_build_object('id',i.id,'revision',i.version,'topicId',i.topic_id,
     'path',studio.studio_knowledge_agent_path(p_location,p_subject,i.topic_id),'snippet',i.statement,
     'validFrom',i.valid_from,'evidenceRefs',studio.studio_knowledge_agent_evidence_ids(p_location,i.id)) AS item
   FROM ranked i ORDER BY rank DESC,id LIMIT p_limit
 )
 SELECT jsonb_build_object('items',coalesce((SELECT jsonb_agg(item) FROM page),'[]'),
   'eligibleCount',(SELECT count(*) FROM eligible),'hasMore',(SELECT count(*)>p_limit FROM ranked),
   'mode','fts_trigram')
 $fn$;
 $definition$,ext);
END $migration$;

CREATE FUNCTION studio.studio_knowledge_agent_proposal(j studio.studio_jobs,
 p_intake studio.studio_knowledge_agent_intakes,p_body text,p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE subject uuid:=(j.payload->>'subjectId')::uuid; dest uuid:=(p_input->>'targetTopicId')::uuid;
 op text:=p_input->>'operation'; target_ids uuid[]; target_id uuid; version bigint; topic_version bigint;
 before_text text; after_text text; target_topic uuid; ref jsonb; part uuid; quote text; existing jsonb;
 citations jsonb:='[]'; anchored boolean:=false; path jsonb; source_anchor jsonb; victim jsonb;
BEGIN
 path:=studio.studio_knowledge_agent_path(j.location_id,subject,dest);
 IF path IS NULL THEN RAISE EXCEPTION 'Topic is outside this subject' USING ERRCODE='KA001'; END IF;
 SELECT studio.studio_knowledge_agent_topic_version(kt) INTO topic_version
 FROM studio.studio_knowledge_topics kt WHERE location_id=j.location_id AND id=dest;
 SELECT ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(coalesce(p_input->'targetIds','[]'))) INTO target_ids;
 IF cardinality(target_ids)<>(SELECT count(DISTINCT id) FROM unnest(target_ids) AS a(id))
   OR (CASE op WHEN 'insert' THEN cardinality(target_ids)<>0 WHEN 'create_topic' THEN cardinality(target_ids)<>0
        WHEN 'merge' THEN cardinality(target_ids)<2 WHEN 'revise' THEN cardinality(target_ids)<>1
        WHEN 'corroborate' THEN cardinality(target_ids)<>1 WHEN 'move' THEN cardinality(target_ids)<>1
        WHEN 'flag_conflict' THEN cardinality(target_ids)<>1 ELSE true END)
   OR (op IN ('insert','revise','merge','flag_conflict') AND nullif(btrim(p_input->>'text'),'') IS NULL)
   OR (op='create_topic' AND nullif(btrim(p_input#>>'{structure,name}'),'') IS NULL) THEN
   RAISE EXCEPTION 'Missing or invalid affected sections' USING ERRCODE='KA004';
 END IF;
 FOREACH target_id IN ARRAY target_ids LOOP
   SELECT i.version,i.statement,i.topic_id INTO version,before_text,target_topic
   FROM studio.studio_knowledge_insights i WHERE i.location_id=j.location_id AND i.subject_id=subject
     AND i.id=target_id AND i.status='approved' AND i.superseded_by IS NULL
     AND studio.studio_knowledge_code_current(j.location_id,i.id);
   IF NOT FOUND THEN RAISE EXCEPTION 'Takeaway is not available in this subject' USING ERRCODE='KA001'; END IF;
   IF version IS DISTINCT FROM (p_input->'baseVersions'->>target_id::text)::bigint THEN
     RAISE EXCEPTION 'Base version changed' USING ERRCODE='KA002';
   END IF;
   IF target_id=target_ids[1] THEN
     IF op IN ('revise','corroborate','flag_conflict','merge') AND target_topic<>dest THEN
       RAISE EXCEPTION 'Use the current home for this operation' USING ERRCODE='KA004';
     END IF;
     existing:=jsonb_build_object('text',before_text,'topicId',target_topic,'version',version);
   ELSE
     victim:=coalesce(victim,'[]')||jsonb_build_array(jsonb_build_object('id',target_id,'text',before_text,'topicId',target_topic,'version',version));
   END IF;
 END LOOP;
 IF op IN ('create_topic','move') AND topic_version IS DISTINCT FROM (p_input->'baseVersions'->>dest::text)::bigint THEN
   RAISE EXCEPTION 'Destination topic version changed' USING ERRCODE='KA002';
 END IF;
 IF op='create_topic' AND (EXISTS (SELECT 1 FROM studio.studio_knowledge_topics
   WHERE location_id=j.location_id AND parent_id=dest
     AND studio.studio_knowledge_topic_key(payload->>'name')=studio.studio_knowledge_topic_key(p_input#>>'{structure,name}'))
   OR jsonb_array_length(path)>=9) THEN RAISE EXCEPTION 'Topic already exists or has no room for children' USING ERRCODE='KA004'; END IF;
 IF op='move' AND existing->>'topicId'=dest::text THEN
   RAISE EXCEPTION 'Already in the selected topic' USING ERRCODE='KA004';
 END IF;
 FOR ref IN SELECT value FROM jsonb_array_elements(p_input->'evidenceRefs') LOOP
   IF ref ? 'chunkId' THEN
     part:=(ref->>'chunkId')::uuid;
     quote:=ref->>'quote';
     IF NOT part=ANY(p_intake.read_parts) OR NOT EXISTS (
       SELECT 1 FROM studio.studio_knowledge_agent_parts(p_intake.id,p_body) a
       WHERE a.part_id=part AND position(quote in a.body)>0) THEN
       RAISE EXCEPTION 'Read the cited part and copy an exact quote' USING ERRCODE='KA003';
     END IF;
     source_anchor:=jsonb_build_object('sourceRevisionId',p_intake.id,'partId',part,'quote',quote,
       'origin','knowledge_agent','source_version',p_intake.source_version);
     citations:=citations||jsonb_build_array(jsonb_build_object('sourceId',p_intake.source_id,'citation',source_anchor,'authority','internal'));
     anchored:=true;
   ELSE
     SELECT jsonb_build_object('evidenceId',e.id,'authority',coalesce(e.authority,i.authority,'internal')) INTO source_anchor
     FROM studio.studio_knowledge_evidence e JOIN studio.studio_knowledge_insights i
       ON i.location_id=e.location_id AND i.id=e.insight_id AND i.subject_id=subject AND i.status='approved'
     WHERE e.location_id=j.location_id AND e.id=(ref->>'evidenceId')::uuid
       AND e.payload->>'quote' IS NOT NULL AND char_length(e.payload->>'quote') BETWEEN 1 AND 2000;
     IF NOT FOUND THEN RAISE EXCEPTION 'Citation unavailable' USING ERRCODE='KA003'; END IF;
     citations:=citations||jsonb_build_array(source_anchor);
   END IF;
 END LOOP;
 IF NOT anchored THEN RAISE EXCEPTION 'Cite a part of the selected source' USING ERRCODE='KA003'; END IF;
 after_text:=CASE WHEN op IN ('move','corroborate') THEN existing->>'text'
   WHEN op='create_topic' THEN p_input#>>'{structure,name}' ELSE p_input->>'text' END;
 RETURN jsonb_build_object('input',p_input,'evidence',citations,'before',existing,'after',after_text,
   'destination',path,'retiring',coalesce(victim,'[]'));
END $$;

CREATE FUNCTION studio.studio_knowledge_agent_tool(j studio.studio_jobs,
 p_intake studio.studio_knowledge_agent_intakes,p_tool text,a jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE subject uuid:=(j.payload->>'subjectId')::uuid; root uuid; section uuid; offset_n integer:=0;
 page_size integer:=10; next_offset integer; cap uuid:=p_intake.capability; result jsonb; path jsonb;
 i studio.studio_knowledge_insights%rowtype; t studio.studio_knowledge_topics%rowtype;
 r studio.studio_records%rowtype; b studio.studio_knowledge_briefs%rowtype;
 levels studio.studio_knowledge_reading_levels%rowtype; part record; section_text text; level_name text; rev bigint;
 parts uuid[]; received uuid[]; staged_ids uuid[]; wanted uuid[]; skip_reason jsonb; receipt uuid; proposal jsonb;
BEGIN
 root:=coalesce((a->>'rootId')::uuid,subject);
 IF a ? 'cursor' THEN
   IF a->>'cursor' !~ '^[0-9]{1,6}_[a-f0-9]{64}$' THEN RAISE EXCEPTION 'Invalid cursor' USING ERRCODE='KA004'; END IF;
   offset_n:=split_part(a->>'cursor','_',1)::integer;
   IF studio.studio_knowledge_agent_cursor(cap,p_tool,a,offset_n)<>a->>'cursor' THEN
     RAISE EXCEPTION 'Cursor does not belong to this request' USING ERRCODE='KA004';
   END IF;
 END IF;
 SELECT * INTO r FROM studio.studio_records WHERE location_id=j.location_id AND id=p_intake.source_id
   AND kind='reference' AND NOT archived;
 IF NOT FOUND OR r.version<>p_intake.source_version OR
    encode(sha256(convert_to(r.payload->>'description','UTF8')),'hex') IS DISTINCT FROM p_intake.body_hash THEN
   RAISE EXCEPTION 'Pinned source revision is unavailable' USING ERRCODE='KA005';
 END IF;
 IF p_tool IN ('list_outline','search_knowledge') THEN
   path:=studio.studio_knowledge_agent_path(j.location_id,subject,root);
   IF path IS NULL THEN RAISE EXCEPTION 'Topic unavailable in this subject' USING ERRCODE='KA001'; END IF;
 END IF;
 CASE p_tool
 WHEN 'list_outline' THEN
   WITH RECURSIVE tree AS (
     SELECT kt.id,kt.parent_id,kt.payload,studio.studio_knowledge_agent_topic_version(kt) AS version,0 AS depth FROM studio.studio_knowledge_topics kt
     WHERE kt.location_id=j.location_id AND kt.subject_id=subject AND kt.id=root
     UNION ALL SELECT child.id,child.parent_id,child.payload,studio.studio_knowledge_agent_topic_version(child),tree.depth+1
     FROM studio.studio_knowledge_topics child JOIN tree ON child.parent_id=tree.id
     WHERE child.location_id=j.location_id AND child.subject_id=subject
   ), counts AS (
     SELECT ki.topic_id,count(*) AS total FROM studio.studio_knowledge_insights ki JOIN tree ON tree.id=ki.topic_id
     WHERE ki.location_id=j.location_id AND ki.status='approved' AND ki.superseded_by IS NULL
       AND studio.studio_knowledge_code_current(j.location_id,ki.id) GROUP BY ki.topic_id
   ), page AS (
     SELECT tree.id,tree.parent_id,tree.payload->>'name' AS name,tree.version,tree.depth,
       studio.studio_knowledge_agent_path(j.location_id,subject,tree.id) AS path,
       nullif(kb.headline,'') AS headline,coalesce(c.total,0) AS "directCount"
     FROM tree LEFT JOIN counts c ON c.topic_id=tree.id
     LEFT JOIN studio.studio_knowledge_briefs kb ON kb.location_id=j.location_id AND kb.topic_id=tree.id
     WHERE tree.depth<=coalesce((a->>'depth')::integer,8)
     ORDER BY tree.depth,tree.id OFFSET offset_n LIMIT page_size+1
   )
   SELECT jsonb_build_object('rootId',root,'path',path,'approvedCount',coalesce((SELECT sum(total) FROM counts),0),
     'topicCount',(SELECT count(*) FROM tree),'hasMore',(SELECT count(*)>page_size FROM page),
     'items',coalesce((SELECT jsonb_agg(to_jsonb(p)) FROM (SELECT * FROM page LIMIT page_size) p),'[]')) INTO result;
 WHEN 'search_knowledge' THEN
   section:=(a->>'relatedTo')::uuid;
   IF section IS NOT NULL AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_insights
      WHERE location_id=j.location_id AND subject_id=subject AND id=section AND status='approved') THEN
     RAISE EXCEPTION 'Related section unavailable' USING ERRCODE='KA001';
   END IF;
   page_size:=coalesce((a->>'limit')::int,8);
   result:=studio.studio_knowledge_agent_search(j.location_id,subject,root,
     coalesce((a->>'includeDescendants')::boolean,true),a->>'query',(a->>'asOf')::date,section,offset_n,page_size);
 WHEN 'read_section' THEN
   section:=(a->>'id')::uuid;
   level_name:=coalesce(a->>'level','full');
   IF offset_n<>0 THEN RAISE EXCEPTION 'There is no next section page' USING ERRCODE='KA004'; END IF;
   SELECT * INTO i FROM studio.studio_knowledge_insights WHERE location_id=j.location_id AND subject_id=subject AND id=section
     AND ((status='approved' AND superseded_by IS NULL AND studio.studio_knowledge_code_current(j.location_id,id))
       OR (status='superseded' AND a ? 'revision' AND version=(a->>'revision')::bigint));
   IF FOUND THEN
     rev:=i.version;
     path:=studio.studio_knowledge_agent_path(j.location_id,subject,i.topic_id);
     SELECT * INTO levels FROM studio.studio_knowledge_reading_levels
     WHERE location_id=j.location_id AND target_kind='takeaway' AND target_id=i.id;
     section_text:=CASE level_name WHEN 'headline' THEN levels.levels->>'headline' WHEN 'bullets' THEN (levels.levels->'bullets')::text ELSE i.statement END;
     result:=jsonb_build_object('topicId',i.topic_id,'qualifiers',jsonb_build_object('authority',i.authority,
       'lens',i.lens,'validFrom',i.valid_from,'kind',i.payload->>'kind'),
       'evidenceRefs',studio.studio_knowledge_agent_evidence_ids(j.location_id,i.id),
       'linkedSectionIds',coalesce((SELECT jsonb_agg(linked.id) FROM (
         SELECT DISTINCT other.id FROM studio.studio_knowledge_insight_entities l
         JOIN studio.studio_knowledge_insight_entities e ON e.location_id=l.location_id AND e.entity_id=l.entity_id
         JOIN studio.studio_knowledge_insights other ON other.location_id=e.location_id AND other.id=e.insight_id
         WHERE l.location_id=j.location_id AND l.insight_id=i.id AND other.subject_id=subject
           AND other.status='approved' AND other.id<>i.id ORDER BY other.id LIMIT 12) linked),'[]'));
   ELSE
     SELECT * INTO t FROM studio.studio_knowledge_topics WHERE location_id=j.location_id AND subject_id=subject AND id=section;
     IF NOT FOUND THEN RAISE EXCEPTION 'Section unavailable in this subject' USING ERRCODE='KA001'; END IF;
     SELECT * INTO b FROM studio.studio_knowledge_briefs WHERE location_id=j.location_id AND topic_id=t.id;
     SELECT * INTO levels FROM studio.studio_knowledge_reading_levels
     WHERE location_id=j.location_id AND target_kind='topic' AND target_id=t.id;
     section_text:=CASE level_name WHEN 'headline' THEN nullif(b.headline,'') WHEN 'bullets' THEN (levels.levels->'bullets')::text ELSE nullif(b.brief,'') END;
     rev:=studio.studio_knowledge_agent_topic_version(t);
     path:=studio.studio_knowledge_agent_path(j.location_id,subject,t.id);
     result:=jsonb_build_object('linkedSectionIds','[]'::jsonb,'evidenceRefs','[]'::jsonb);
   END IF;
   IF a ? 'revision' AND rev<>(a->>'revision')::bigint THEN
      RAISE EXCEPTION 'Requested version unavailable' USING ERRCODE='KA002';
   END IF;
   result:=result||jsonb_build_object('id',section,'revision',rev,'path',path,'level',level_name,'text',section_text,
     'derivationStatus',coalesce(levels.state,CASE WHEN section_text IS NULL THEN 'missing' ELSE 'ready' END),'hasMore',false);
 WHEN 'read_source_chunk' THEN
   IF (a->>'sourceRevisionId')::uuid=p_intake.id THEN
     IF a ? 'chunkId' AND a ? 'cursor' THEN RAISE EXCEPTION 'Choose a chunk or a cursor' USING ERRCODE='KA004'; END IF;
     SELECT * INTO part FROM studio.studio_knowledge_agent_parts(p_intake.id,r.payload->>'description') p
     WHERE (a ? 'chunkId' AND p.part_id=(a->>'chunkId')::uuid) OR (NOT a ? 'chunkId' AND p.ordinal=offset_n+1);
     IF NOT FOUND THEN RAISE EXCEPTION 'Source part unavailable' USING ERRCODE='KA005'; END IF;
     UPDATE studio.studio_knowledge_agent_intakes SET read_parts=array_append(read_parts,part.part_id)
     WHERE location_id=j.location_id AND id=p_intake.id AND NOT part.part_id=ANY(read_parts);
     next_offset:=part.ordinal;
     result:=jsonb_build_object('sourceRevisionId',p_intake.id,'chunkId',part.part_id,'partId',part.part_id,
       'text',part.body,'scanText',r.payload->>'description','startChar',part.start_char,'metadata',jsonb_build_object('title',r.title,'kind','pasted_text'),
       'hasMore',EXISTS(SELECT 1 FROM studio.studio_knowledge_agent_parts(p_intake.id,r.payload->>'description') p
         WHERE p.ordinal>part.ordinal));
   ELSE
     SELECT jsonb_build_object('sourceRevisionId',e.id,'chunkId',e.id,'text',e.payload->>'quote',
       'metadata',jsonb_build_object('title',rec.title,'kind','approved_citation'),'hasMore',false) INTO result
     FROM studio.studio_knowledge_evidence e JOIN studio.studio_knowledge_insights ki
       ON ki.location_id=e.location_id AND ki.id=e.insight_id AND ki.subject_id=subject AND ki.status IN ('approved','superseded')
     JOIN studio.studio_records rec ON rec.location_id=e.location_id AND rec.id=e.source_id AND NOT rec.archived
     WHERE e.location_id=j.location_id AND e.id=(a->>'sourceRevisionId')::uuid AND e.payload ? 'quote'
       AND (NOT a ? 'chunkId' OR e.id=(a->>'chunkId')::uuid) AND NOT a ? 'cursor';
     IF NOT FOUND THEN RAISE EXCEPTION 'Source revision unavailable for this run' USING ERRCODE='KA001'; END IF;
   END IF;
 WHEN 'propose_change' THEN
   IF p_intake.final_request IS NOT NULL THEN RAISE EXCEPTION 'Intake is already finalized' USING ERRCODE='KA004'; END IF;
   IF p_intake.staged ? (a->>'requestKey') THEN
     proposal:=p_intake.staged->(a->>'requestKey');
     IF proposal->'input' IS DISTINCT FROM a THEN RAISE EXCEPTION 'Request key was used for another change' USING ERRCODE='KA004'; END IF;
   ELSE
     IF (SELECT count(*) FROM jsonb_object_keys(p_intake.staged))>=20 THEN
       RAISE EXCEPTION 'Proposal limit reached' USING ERRCODE='KA006';
     END IF;
     receipt:=md5(p_intake.id::text||':'||(a->>'requestKey'))::uuid;
     proposal:=studio.studio_knowledge_agent_proposal(j,p_intake,r.payload->>'description',a)||jsonb_build_object('proposalId',receipt);
     UPDATE studio.studio_knowledge_agent_intakes SET staged=staged||jsonb_build_object(a->>'requestKey',proposal)
     WHERE location_id=j.location_id AND id=p_intake.id;
   END IF;
   RETURN jsonb_build_object('proposalId',proposal->'proposalId','affectedSections',
     to_jsonb(ARRAY[(a->>'targetTopicId')::uuid])||coalesce(a->'targetIds','[]'));
 WHEN 'complete_intake' THEN
   SELECT ARRAY(SELECT part_id FROM studio.studio_knowledge_agent_parts(p_intake.id,r.payload->>'description') ORDER BY part_id) INTO parts;
   SELECT ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(a->'processedPartIds') ORDER BY value::uuid),
     ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(a->'proposalIds') ORDER BY value::uuid),
     ARRAY(SELECT (value->>'proposalId')::uuid FROM jsonb_each(p_intake.staged) ORDER BY (value->>'proposalId')::uuid)
     INTO received,wanted,staged_ids;
   skip_reason:=coalesce(a->'skipReasons','{}');
   IF parts IS DISTINCT FROM received OR NOT parts<@p_intake.read_parts THEN
     RAISE EXCEPTION 'Read and include all source parts' USING ERRCODE='KA007';
   END IF;
   IF NOT wanted<@staged_ids OR cardinality(wanted)<>(SELECT count(DISTINCT k) FROM unnest(wanted) k)
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(skip_reason) k WHERE NOT k::uuid=ANY(parts))
     OR EXISTS (SELECT 1 FROM unnest(parts) p WHERE NOT skip_reason ? p::text AND NOT EXISTS (
       SELECT 1 FROM jsonb_each(p_intake.staged) s CROSS JOIN LATERAL jsonb_array_elements(s.value#>'{input,evidenceRefs}') e
       WHERE (s.value->>'proposalId')::uuid=ANY(wanted) AND e->>'chunkId'=p::text)) THEN
     RAISE EXCEPTION 'Include staged receipts and reasons for uncovered parts' USING ERRCODE='KA007';
   END IF;
   IF p_intake.final_request IS NOT NULL AND p_intake.final_request IS DISTINCT FROM a THEN
     RAISE EXCEPTION 'Intake already has a finalization request' USING ERRCODE='KA004';
   END IF;
   UPDATE studio.studio_knowledge_agent_intakes SET final_request=a WHERE location_id=j.location_id AND id=p_intake.id;
   RETURN jsonb_build_object('completeRequested',true,'processedParts',cardinality(received),
     'proposalCount',cardinality(wanted),'remainingCoverage',0);
 ELSE
   RAISE EXCEPTION 'Unknown tool' USING ERRCODE='KA004';
 END CASE;
 RETURN (result-'hasMore')||jsonb_build_object('nextCursor',CASE WHEN (result->>'hasMore')::boolean
   THEN studio.studio_knowledge_agent_cursor(cap,p_tool,a-'chunkId',coalesce(next_offset,offset_n+page_size)) END,
   'coverage',CASE WHEN (result->>'hasMore')::boolean THEN 'partial' ELSE 'complete' END);
END $$;
CREATE FUNCTION studio.studio_complete_knowledge_agent(j studio.studio_jobs,
 p_intake studio.studio_knowledge_agent_intakes,p_result jsonb)
RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
DECLARE rec studio.studio_records%rowtype; entry jsonb; change jsonb; a jsonb; op text; action text;
 subject uuid:=(j.payload->>'subjectId')::uuid; target uuid; dest uuid; claim_id uuid; n integer:=0; reasons text;
BEGIN
 IF p_intake.final_request IS NULL OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(j.route->'candidates') r
   WHERE r->>'kind'='device_'||(p_result->>'provider') AND coalesce(r->>'model','native-default')=p_result->>'model') THEN
   RAISE EXCEPTION 'Missing intake receipt or admitted native route' USING ERRCODE='KA007';
 END IF;
 SELECT * INTO rec FROM studio.studio_records WHERE location_id=j.location_id AND id=p_intake.source_id
   AND kind='reference' AND NOT archived FOR SHARE;
 IF NOT FOUND OR rec.version<>p_intake.source_version OR
    encode(sha256(convert_to(rec.payload->>'description','UTF8')),'hex') IS DISTINCT FROM p_intake.body_hash THEN
   RAISE EXCEPTION 'Source version unavailable' USING ERRCODE='KA005';
 END IF;
 INSERT INTO studio.studio_knowledge_sources(location_id,id,payload,total_units,covered_units)
 VALUES(j.location_id,rec.id,jsonb_build_object('id',rec.id,'title',rec.title,'origin','knowledge_agent'),
     cardinality(p_intake.read_parts),cardinality(p_intake.read_parts))
 ON CONFLICT(location_id,id) DO NOTHING;
 FOR entry IN SELECT value FROM jsonb_each(p_intake.staged)
   WHERE (p_intake.final_request->'proposalIds') ? (value->>'proposalId') ORDER BY key LOOP
   a:=entry->'input'; op:=a->>'operation'; claim_id:=(entry->>'proposalId')::uuid;
   change:=studio.studio_knowledge_agent_proposal(j,p_intake,rec.payload->>'description',a);
   action:=CASE op WHEN 'insert' THEN 'add' WHEN 'create_topic' THEN 'add' WHEN 'flag_conflict' THEN 'contradict'
     WHEN 'move' THEN 'revise' WHEN 'merge' THEN 'revise' ELSE op END;
   target:=(a#>>'{targetIds,0}')::uuid;
   dest:=(a->>'targetTopicId')::uuid;
   INSERT INTO studio.studio_knowledge_updates(location_id,id,subject_id,topic_id,action,target_insight_id,
     target_version,proposed_statement,proposed_kind,proposed_lens,evidence_refs,reasoning,authority,
     produced_by_job_id,model,idempotency_key,pilot_change)
   VALUES(j.location_id,claim_id,subject,dest,action,target,(change#>>'{before,version}')::bigint,
     change->>'after',CASE WHEN target IS NULL THEN 'claim' END,coalesce((SELECT lens FROM studio.studio_knowledge_insights
       WHERE location_id=j.location_id AND id=target),'feature'),change->'evidence',a->>'reason','internal',
     j.id,p_result->>'model','knowledge-agent:'||claim_id,change-'evidence');
   n:=n+1;
 END LOOP;
 SELECT left(string_agg(value,' ' ORDER BY key),600) INTO reasons FROM jsonb_each_text(p_intake.final_request->'skipReasons');
 IF NOT studio.studio_complete_job(j.id,j.lease_owner,j.lease_token,
   p_result-'capability'||jsonb_build_object('proposed',n,'skipReason',reasons)) THEN
   RAISE EXCEPTION 'Lease expired before finalization' USING ERRCODE='KA008';
 END IF;
 UPDATE studio.studio_knowledge_agent_intakes SET capability=NULL,capability_expires_at=NULL,staged='{}'
 WHERE location_id=j.location_id AND id=p_intake.id;
 RETURN true;
END $$;

CREATE FUNCTION studio.studio_knowledge_agent_device_command(
 p_token_hash text,p_app text,p_operation text,p_body jsonb,p_estio_authorized_by text DEFAULT NULL,p_observed jsonb DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d studio.studio_devices%rowtype; j studio.studio_jobs%rowtype; intake studio.studio_knowledge_agent_intakes%rowtype;
 result jsonb; tool_mode boolean:=p_operation='knowledge_agent_tool'; v_job_id uuid;
BEGIN
 IF p_operation IN ('claim','extend','complete','fail','knowledge_agent_tool') THEN
   SELECT * INTO d FROM studio.studio_devices WHERE token_hash=p_token_hash AND app=p_app AND revoked_at IS NULL;
   IF NOT FOUND OR (d.app='estio' AND p_estio_authorized_by IS DISTINCT FROM d.created_by) THEN
     RAISE EXCEPTION 'Device authentication failed' USING ERRCODE='42501';
   END IF;
   IF p_operation='claim' AND p_body->>'knowledgeAgentReady'='true' AND studio.studio_knowledge_agent_route(d) IS NOT NULL THEN
     PERFORM studio.studio_lock_knowledge_actor(d.location_id,d.app,d.created_by,false);
     SELECT * INTO d FROM studio.studio_devices WHERE id=d.id AND revoked_at IS NULL FOR UPDATE;
     IF studio.studio_knowledge_agent_route(d) IS NOT NULL AND EXISTS (
       SELECT 1 FROM studio.studio_knowledge_agent_locations WHERE location_id=d.location_id)
       AND NOT EXISTS (SELECT 1 FROM studio.studio_jobs WHERE device_id=d.id AND status='running' AND lease_expires_at>clock_timestamp()) THEN
       SELECT * INTO j FROM studio.studio_jobs WHERE location_id=d.location_id AND device_id=d.id
         AND created_by_clerk_user_id=d.created_by AND execution_target='device' AND kind='studio.knowledge_agent'
         AND status='queued' AND run_after<=clock_timestamp()
       ORDER BY created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED;
       IF FOUND THEN
         UPDATE studio.studio_jobs SET status='running',attempts=attempts+1,lease_owner=p_body->>'workerId',lease_token=gen_random_uuid(),
           lease_expires_at=clock_timestamp()+make_interval(secs=>(p_body->>'leaseSeconds')::integer),updated_at=clock_timestamp()
         WHERE id=j.id RETURNING * INTO j;
         UPDATE studio.studio_knowledge_agent_intakes SET capability=gen_random_uuid(),capability_expires_at=clock_timestamp()+interval '8 minutes',
           read_parts='{}',staged='{}',final_request=NULL WHERE location_id=j.location_id AND job_id=j.id RETURNING * INTO STRICT intake;
         INSERT INTO studio.studio_job_events(job_id,location_id,attempt,event,worker_id) VALUES(j.id,j.location_id,j.attempts,'started',j.lease_owner);
         RETURN jsonb_build_array(to_jsonb(j)||jsonb_build_object('payload',j.payload||jsonb_build_object('capability',intake.capability)));
       END IF;
     END IF;
   ELSIF p_operation<>'claim' THEN
     v_job_id:=(p_body->>'jobId')::uuid;
     IF EXISTS (SELECT 1 FROM studio.studio_jobs WHERE id=v_job_id AND location_id=d.location_id AND device_id=d.id
       AND created_by_clerk_user_id=d.created_by AND execution_target='device' AND kind='studio.knowledge_agent') THEN
       PERFORM studio.studio_lock_knowledge_actor(d.location_id,d.app,d.created_by,false);
       SELECT * INTO d FROM studio.studio_devices WHERE id=d.id AND revoked_at IS NULL FOR SHARE;
       -- Match the update command's lock ordering when completing a run.
       IF p_operation='complete' THEN PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||d.location_id,0)); END IF;
       SELECT * INTO j FROM studio.studio_jobs WHERE id=v_job_id FOR UPDATE;
       IF j.status='succeeded' AND p_operation='complete' AND j.lease_token=(p_body->>'leaseToken')::uuid THEN RETURN 'true'; END IF;
       IF NOT d.processing_enabled OR d.paused OR d.id IS NULL OR NOT 'studio.text_run'=ANY(d.allowed_kinds)
         OR j.status<>'running' OR j.lease_owner IS DISTINCT FROM p_body->>'workerId'
         OR j.lease_token IS DISTINCT FROM (p_body->>'leaseToken')::uuid OR j.lease_expires_at<=clock_timestamp() THEN
         IF tool_mode THEN RAISE EXCEPTION 'The run lease is no longer active' USING ERRCODE='KA008'; END IF;
         RETURN CASE WHEN p_operation='fail' THEN to_jsonb('lease_lost'::text) ELSE 'false'::jsonb END;
       END IF;
       IF p_operation='extend' THEN
         RETURN to_jsonb(studio.studio_extend_job_lease(j.id,j.lease_owner,j.lease_token,(p_body->>'leaseSeconds')::integer));
       END IF;
       SELECT * INTO STRICT intake FROM studio.studio_knowledge_agent_intakes WHERE location_id=j.location_id AND job_id=j.id FOR UPDATE;
       IF p_operation='fail' THEN
         UPDATE studio.studio_knowledge_agent_intakes SET capability=NULL,capability_expires_at=NULL,staged='{}',final_request=NULL
         WHERE location_id=j.location_id AND id=intake.id;
         RETURN to_jsonb(studio.studio_fail_job(j.id,j.lease_owner,j.lease_token,p_body#>>'{failure,code}',
           left(p_body#>>'{failure,message}',300),false,NULL));
       END IF;
       IF intake.capability IS NULL OR intake.capability_expires_at<=clock_timestamp() OR intake.capability IS DISTINCT FROM
         (CASE WHEN tool_mode THEN p_body->>'capability' ELSE p_body#>>'{result,capability}' END)::uuid
         OR NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_agent_locations WHERE location_id=d.location_id) THEN
         RAISE EXCEPTION 'Run capability unavailable' USING ERRCODE='KA008';
       END IF;
       IF tool_mode THEN RETURN studio.studio_knowledge_agent_tool(j,intake,p_body->>'tool',p_body->'input'); END IF;
       RETURN to_jsonb(studio.studio_complete_knowledge_agent(j,intake,p_body->'result'));
     END IF;
     IF tool_mode THEN RAISE EXCEPTION 'Run is outside device scope' USING ERRCODE='KA001'; END IF;
   END IF;
 END IF;
 RETURN studio.studio_learn_project_device_command(p_token_hash,p_app,p_operation,p_body,p_estio_authorized_by,p_observed);
END $$;

REVOKE ALL ON FUNCTION studio.studio_knowledge_agent_route(studio.studio_devices),
 studio.studio_knowledge_agent_parts(uuid,text),studio.studio_knowledge_agent_topic_version(studio.studio_knowledge_topics),
 studio.studio_knowledge_agent_path(text,uuid,uuid),studio.studio_knowledge_agent_cursor(uuid,text,jsonb,integer),
 studio.studio_knowledge_agent_evidence_ids(text,uuid),studio.studio_knowledge_agent_search(text,uuid,uuid,boolean,text,date,uuid,integer,integer),
 studio.studio_knowledge_agent_proposal(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb),
 studio.studio_knowledge_agent_tool(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb),
 studio.studio_complete_knowledge_agent(studio.studio_jobs,studio.studio_knowledge_agent_intakes,jsonb),
 studio.studio_knowledge_agent_device_command(text,text,text,jsonb,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.studio_knowledge_agent_device_command(text,text,text,jsonb,text,jsonb) TO service_role;

-- Structural proposals live in Updates and share the review ledger. Keep validates every
-- affected version again before changing placement, retiring merged IDs or creating a topic.
ALTER FUNCTION studio.studio_apply_knowledge_update(text,text,text,uuid,uuid,text,jsonb)
 RENAME TO studio_apply_knowledge_update_before_agent;
REVOKE ALL ON FUNCTION studio.studio_apply_knowledge_update_before_agent(text,text,text,uuid,uuid,text,jsonb) FROM service_role;

CREATE FUNCTION studio.studio_apply_knowledge_update(
 p_location text,p_app text,p_user text,p_request uuid,p_update uuid,p_mode text,p_edits jsonb DEFAULT '{}'
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE u studio.studio_knowledge_updates%rowtype; i studio.studio_knowledge_insights%rowtype;
 a jsonb; op text; cmd jsonb; result jsonb; effect jsonb; target uuid; dest uuid; previous_topic uuid;
 new_id uuid; ref record; ids uuid[]; name text; merged_text text; planned_version bigint;
BEGIN
 SELECT * INTO u FROM studio.studio_knowledge_updates WHERE location_id=p_location AND id=p_update;
 a:=u.pilot_change->'input'; op:=a->>'operation';
 IF op IS NULL OR op NOT IN ('move','merge','create_topic') THEN
   IF op IS NOT NULL AND p_mode IS DISTINCT FROM 'owner' THEN RAISE EXCEPTION 'Pilot updates require review' USING ERRCODE='42501'; END IF;
   RETURN studio.studio_apply_knowledge_update_before_agent(p_location,p_app,p_user,p_request,p_update,p_mode,p_edits);
 END IF;
 IF p_mode IS DISTINCT FROM 'owner' THEN RAISE EXCEPTION 'Pilot updates require review' USING ERRCODE='42501'; END IF;
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
 IF jsonb_typeof(p_edits) IS DISTINCT FROM 'object' OR p_edits-'statement'<>'{}'
   OR (op='move' AND p_edits<>'{}') THEN RAISE EXCEPTION 'Invalid structural edits' USING ERRCODE='22023'; END IF;
 cmd:=jsonb_build_object('actor',p_user,'app',p_app,'updateId',p_update,'mode',p_mode,'edits',p_edits);
 result:=studio.studio_knowledge_request_replay(p_location,p_request,cmd);
 IF result IS NOT NULL THEN RETURN result; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0));
 SELECT * INTO u FROM studio.studio_knowledge_updates WHERE location_id=p_location AND id=p_update FOR UPDATE;
 IF u.status IS DISTINCT FROM 'proposed' THEN RAISE EXCEPTION 'Update unavailable' USING ERRCODE='40001'; END IF;
 dest:=u.topic_id;
 IF op IN ('move','create_topic') THEN
   SELECT studio.studio_knowledge_agent_topic_version(t) INTO planned_version FROM studio.studio_knowledge_topics t
    WHERE location_id=p_location AND subject_id=u.subject_id AND id=dest;
   IF planned_version IS NULL OR planned_version IS DISTINCT FROM (a->'baseVersions'->>dest::text)::bigint THEN
     RAISE EXCEPTION 'Destination changed since proposal' USING ERRCODE='40001';
   END IF;
 END IF;
 IF op='create_topic' THEN
   name:=coalesce(p_edits->>'statement',a#>>'{structure,name}');
   IF char_length(btrim(name)) NOT BETWEEN 1 AND 100 OR name ~ '[[:cntrl:]]' THEN
     RAISE EXCEPTION 'Invalid topic name' USING ERRCODE='22023';
   END IF;
   IF EXISTS (SELECT 1 FROM studio.studio_knowledge_topics t WHERE t.location_id=p_location AND t.parent_id=dest
     AND studio.studio_knowledge_topic_key(t.payload->>'name')=studio.studio_knowledge_topic_key(name)) THEN
     RAISE EXCEPTION 'Topic already exists' USING ERRCODE='40001';
   END IF;
   effect:=jsonb_build_object('topicId',studio.studio_knowledge_child_topic(p_location,u.subject_id,dest,name,p_app,p_user),'edits',p_edits);
 ELSE
   SELECT ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(a->'targetIds')) INTO ids;
   FOREACH target IN ARRAY ids LOOP
     SELECT * INTO i FROM studio.studio_knowledge_insights WHERE location_id=p_location AND id=target
       AND subject_id=u.subject_id AND status='approved' AND superseded_by IS NULL FOR UPDATE;
     IF NOT FOUND OR i.version IS DISTINCT FROM (a->'baseVersions'->>target::text)::bigint THEN
       RAISE EXCEPTION 'An affected takeaway changed since proposal' USING ERRCODE='40001';
     END IF;
     IF target=ids[1] THEN previous_topic:=i.topic_id; END IF;
   END LOOP;
   target:=ids[1];
   IF op='merge' THEN
     merged_text:=btrim(coalesce(p_edits->>'statement',u.proposed_statement));
     IF char_length(merged_text) NOT BETWEEN 1 AND 4000 THEN RAISE EXCEPTION 'Invalid merged text' USING ERRCODE='22023'; END IF;
     INSERT INTO studio.studio_knowledge_evidence(location_id,id,insight_id,source_id,payload,authority)
     SELECT p_location,gen_random_uuid(),target,e.source_id,e.payload,e.authority
     FROM (SELECT DISTINCT source_id,payload,authority FROM studio.studio_knowledge_evidence
       WHERE location_id=p_location AND insight_id=ANY(ids[2:])) e
     WHERE NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_evidence s WHERE s.location_id=p_location AND s.insight_id=target
       AND s.source_id=e.source_id AND s.payload=e.payload AND s.authority IS NOT DISTINCT FROM e.authority);
     INSERT INTO studio.studio_knowledge_insight_entities(location_id,insight_id,entity_id,role)
     SELECT p_location,target,entity_id,role FROM studio.studio_knowledge_insight_entities
     WHERE location_id=p_location AND insight_id=ANY(ids[2:]) ON CONFLICT DO NOTHING;
     UPDATE studio.studio_knowledge_insights SET status='superseded',superseded_by=target,version=version+1
     WHERE location_id=p_location AND id=ANY(ids[2:]);
     UPDATE studio.studio_knowledge_insights SET statement=merged_text,version=version+1
     WHERE location_id=p_location AND id=target;
   ELSE
     UPDATE studio.studio_knowledge_insights SET topic_id=dest,version=version+1 WHERE location_id=p_location AND id=target;
     -- A moved takeaway keeps its wording and reading levels. Recheck both affected topic branches.
     PERFORM studio.studio_create_knowledge_cascade(p_location,p_app,p_user,NULL,previous_topic,u.proposed_statement,'');
     PERFORM studio.studio_create_knowledge_cascade(p_location,p_app,p_user,NULL,dest,'',u.proposed_statement);
   END IF;
   FOR ref IN SELECT * FROM jsonb_to_recordset(studio.studio_knowledge_update_evidence(p_location,u.subject_id,u.evidence_refs))
     AS e("sourceId" uuid,citation jsonb,authority text) LOOP
     INSERT INTO studio.studio_knowledge_evidence(location_id,id,insight_id,source_id,payload,authority)
     SELECT p_location,gen_random_uuid(),target,ref."sourceId",ref.citation,ref.authority
     WHERE NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_evidence e WHERE e.location_id=p_location AND e.insight_id=target
       AND e.source_id=ref."sourceId" AND e.payload=ref.citation AND e.authority IS NOT DISTINCT FROM ref.authority);
   END LOOP;
   new_id:=CASE WHEN op='merge' THEN target END;
   effect:=jsonb_build_object('edits',p_edits,'newInsightId',new_id,'targetInsightId',target,'destinationTopicId',dest,
     'targetVersion',(SELECT version FROM studio.studio_knowledge_insights WHERE location_id=p_location AND id=target),
     'evidenceIds','[]'::jsonb);
   FOREACH target IN ARRAY ids LOOP
     PERFORM studio.studio_knowledge_update_audit(p_location,p_app,p_user,p_request,u.id,target,op,'approved',effect);
   END LOOP;
 END IF;
 UPDATE studio.studio_knowledge_updates SET status='applied',decided_by=p_user,decided_at=clock_timestamp(),decision=effect
 WHERE location_id=p_location AND id=p_update;
 result:=jsonb_build_object('updateId',u.id,'status','applied','undone',false,'newInsightId',new_id,
   'targetInsightId',u.target_insight_id,'preferredInsightId',NULL);
 INSERT INTO studio.studio_knowledge_commands(location_id,request_id,insight_id,request,result)
 VALUES(p_location,p_request,u.target_insight_id,cmd,result);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION studio.studio_apply_knowledge_update(text,text,text,uuid,uuid,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.studio_apply_knowledge_update(text,text,text,uuid,uuid,text,jsonb) TO service_role;
