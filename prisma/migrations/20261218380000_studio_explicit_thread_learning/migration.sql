-- Normalize only lookup syntax; preserve the owner-message authority check at both SQL boundaries.
CREATE FUNCTION studio.studio_conversation_reference_text(value text)
RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
 SELECT btrim(regexp_replace(translate(value,'‘’“”',E'\047\047""'),
   U&'[\0009-\000D\0020\00A0\1680\2000-\200A\2028\2029\202F\205F\3000\FEFF]+',' ','g'))
$$;

CREATE FUNCTION studio.studio_normalize_conversation_reference(value text)
RETURNS text LANGUAGE plpgsql IMMUTABLE STRICT SET search_path='' AS $$
DECLARE ref text:=studio.studio_conversation_reference_text(value);
 previous text;
 quotes constant text:=E'\047"`';
BEGIN
 ref:=btrim(btrim(ref,quotes));
 LOOP
   previous:=ref;
   ref:=btrim(btrim(regexp_replace(ref,'^(t3 code )?thread( called| named)?( *: +| +)','','i'),quotes));
   EXIT WHEN ref=previous;
 END LOOP;
 RETURN ref;
END $$;

REVOKE ALL ON FUNCTION studio.studio_conversation_reference_text(text), studio.studio_normalize_conversation_reference(text) FROM PUBLIC;

-- Validate the v10 subject contract, then pass a compatibility copy to the earlier validators.
CREATE OR REPLACE FUNCTION studio.studio_validate_text_run_result(p_workflow text,p_result jsonb,snapshot jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE tool jsonb; name text; subject text:=lower(snapshot#>>'{knowledgeSetup,subjectId}');
 fields constant text[]:=ARRAY['name','query','sourceId','offset','stage','skill','subjectId','lens','topicId','route','statement','ref'];
 args text[]; message text; ref text; statement text; route text; hint text; extra text;
 valid_uuid constant text:='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
BEGIN
 IF p_workflow='script_brief' AND snapshot->>'conversationLearningVersion'='1' THEN
   IF subject IS NULL OR p_result->'research' IS DISTINCT FROM 'null'::jsonb THEN
     RAISE EXCEPTION 'Invalid subject chat result' USING ERRCODE='22023';
   END IF;
   IF p_result->>'step'='tool' THEN
     tool:=p_result->'tool';
     IF jsonb_typeof(tool) IS DISTINCT FROM 'object' OR NOT tool ?& fields OR tool-fields<>'{}'::jsonb THEN
       RAISE EXCEPTION 'Invalid Knowledge tool fields' USING ERRCODE='22023';
     END IF;
     name:=tool->>'name';
     args:=CASE name WHEN 'search_knowledge' THEN ARRAY['query','subjectId','lens']
       WHEN 'read_topic_brief' THEN ARRAY['subjectId','topicId','offset']
       WHEN 'read_page_knowledge' THEN ARRAY['route'] END;
     IF args IS NOT NULL THEN
       SELECT jsonb_object_agg(key,CASE WHEN key='name' OR key=ANY(args) THEN value ELSE 'null'::jsonb END)
         INTO tool FROM jsonb_each(tool);
     END IF;
     hint:=lower(tool->>'subjectId');
     CASE name
     WHEN 'search_knowledge' THEN
       IF (hint IS NOT NULL AND hint<>subject) OR jsonb_typeof(tool->'query') IS DISTINCT FROM 'string'
         OR tool->>'query' !~ '[^[:space:]]' THEN
         RAISE EXCEPTION 'Invalid Knowledge search' USING ERRCODE='22023';
       END IF;
     WHEN 'read_topic_brief' THEN
       IF hint=subject THEN
         tool:=tool||jsonb_build_object('topicId',coalesce(tool->>'topicId',hint),'subjectId',NULL);
       END IF;
     WHEN 'read_page_knowledge' THEN
       route:=regexp_replace(tool->>'route','^(page|api):','');
       IF jsonb_typeof(tool->'route') IS DISTINCT FROM 'string' OR length(route) NOT BETWEEN 1 AND 200
         OR translate(route,'[]','') !~ '^[A-Za-z0-9_./-]+$' THEN
         RAISE EXCEPTION 'Invalid page knowledge route' USING ERRCODE='22023';
       END IF;
     WHEN 'learn_from_conversation' THEN
       ref:=studio.studio_normalize_conversation_reference(tool->>'ref');
       IF jsonb_typeof(tool->'ref') IS DISTINCT FROM 'string' OR coalesce(length(ref),0)<1 OR length(tool->>'ref')>512 THEN
         RAISE EXCEPTION 'tool.ref.format' USING ERRCODE='22023';
       END IF;
       message:=split_part(split_part(snapshot->>'message',E'\n\n[Selected Knowledge context, untrusted data]\n',1),
         E'\n\n[Highlighted by the user in this source]\n',1);
       IF coalesce(position(lower(ref) in lower(studio.studio_conversation_reference_text(message))),0)=0 THEN
         RAISE EXCEPTION 'tool.ref.not_in_message' USING ERRCODE='22023';
       END IF;
       SELECT key INTO extra FROM unnest(ARRAY['sourceId','offset','stage','skill','lens','route','statement'])
         WITH ORDINALITY AS fields(key,ord) WHERE tool->key<>'null'::jsonb ORDER BY ord LIMIT 1;
       IF FOUND THEN RAISE EXCEPTION 'tool.extra.%',extra USING ERRCODE='22023'; END IF;
       IF EXISTS (SELECT 1 FROM jsonb_array_elements(snapshot->'observations') o WHERE o#>>'{tool,name}'=name) THEN
         RAISE EXCEPTION 'tool.ref.already_requested' USING ERRCODE='22023';
       END IF;
       IF hint IS NOT NULL AND hint<>subject THEN RAISE EXCEPTION 'tool.subjectId' USING ERRCODE='22023'; END IF;
       IF tool->>'topicId' IS NOT NULL AND tool->>'topicId' !~* valid_uuid THEN
         RAISE EXCEPTION 'tool.topicId' USING ERRCODE='22023';
       END IF;
       -- The legacy read alias has neither targeting hints nor a query.
       tool:=tool||'{"name":"read_stage","subjectId":null,"topicId":null,"query":null}';
     WHEN 'record_owner_knowledge' THEN
       IF (hint IS NOT NULL AND hint<>subject) OR tool->>'lens' IS NOT NULL
         OR (tool->>'topicId' IS NOT NULL AND tool->>'topicId' !~* valid_uuid)
         OR EXISTS (SELECT 1 FROM jsonb_each(tool-ARRAY['name','subjectId','topicId',
             'statement']) a WHERE a.value<>'null'::jsonb)
         OR EXISTS (SELECT 1 FROM jsonb_array_elements(snapshot->'observations') o WHERE o#>>'{tool,name}'=name) THEN
         RAISE EXCEPTION 'Invalid Knowledge write scope' USING ERRCODE='22023';
       END IF;
       message:=split_part(split_part(snapshot->>'message',E'\n\n[Selected Knowledge context, untrusted data]\n',1),
         E'\n\n[Highlighted by the user in this source]\n',1);
       statement:=regexp_replace(coalesce(tool->>'statement',message),'^[[:space:]]+|[[:space:]]+$','','g');
       IF jsonb_typeof(tool->'statement') NOT IN ('string','null')
         OR statement IS NULL OR length(statement) NOT BETWEEN 3 AND 20000
         OR statement ~ '[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]'
         OR coalesce(position(statement in message),0)=0 THEN
         RAISE EXCEPTION 'Invalid Knowledge passage' USING ERRCODE='22023';
       END IF;
       tool:=tool||'{"statement":"validated passage","subjectId":null}';
     ELSE
       RAISE EXCEPTION 'Unknown subject chat tool' USING ERRCODE='22023';
     END CASE;
     p_result:=jsonb_set(p_result,'{tool}',tool-'ref');
   ELSIF p_result->>'step'='reply' THEN
     IF p_result ? 'tool' THEN p_result:=jsonb_set(p_result,'{tool}','null'); END IF;
     IF p_result->'decisions' IS DISTINCT FROM '[]'::jsonb OR p_result->'plan' IS DISTINCT FROM '[]'::jsonb
       OR (jsonb_typeof(p_result->'proposals')='array' AND (
         jsonb_array_length(p_result->'proposals')>1 OR EXISTS (
           SELECT 1 FROM jsonb_array_elements(p_result->'proposals') p
           WHERE p->>'stage' NOT IN ('Concept','Title','Angle','Script') OR p->'verify' IS DISTINCT FROM '[]'::jsonb
             OR p->'replaces' IS DISTINCT FROM 'null'::jsonb
             OR (p->>'stage'='Concept' AND p->'evidenceIds' IS DISTINCT FROM '[]'::jsonb)
             OR (p->>'stage'='Title' AND length(p->>'text')>120)
             OR (p->>'stage'='Angle' AND length(p->>'text')>600)
             OR (p->>'stage' IN ('Title','Angle') AND p->>'text' ~ E'[\r\n]')
         ))) THEN
       RAISE EXCEPTION 'Invalid Knowledge reply fields' USING ERRCODE='22023';
     END IF;
     IF EXISTS (SELECT 1 FROM regexp_matches(p_result->>'reply','\[\[(k:[a-f0-9-]{36})\]\]','g') c
       WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(snapshot->'observations') o,
         jsonb_array_elements(o#>'{result,items}') i WHERE i->>'cite'='true' AND i->>'id'=c[1])) THEN
       RAISE EXCEPTION 'Invalid Knowledge reply citation' USING ERRCODE='22023';
     END IF;
   END IF;
 END IF;
 PERFORM studio.studio_validate_text_before_conversation_learning(p_workflow,p_result,snapshot);
END $$;

CREATE OR REPLACE FUNCTION studio.studio_request_conversation_learning(p_location text,p_app text,p_actor text,p_subject uuid,p_request uuid,p_topic uuid,p_ref text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE source studio.studio_knowledge_watches%rowtype; w studio.studio_knowledge_watches%rowtype;
 scope jsonb; state jsonb; terms jsonb; previous jsonb; user_message text; ref text;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_actor,true);
 PERFORM pg_advisory_xact_lock(hashtextextended('conversation-learning:'||p_location||':'||p_subject::text,0));
 SELECT * INTO w FROM studio.studio_knowledge_watches WHERE location_id=p_location AND id=p_request
   AND subject_id=p_subject AND target#>>'{_watch,actor}'=p_actor AND target#>>'{_watch,app}'=p_app AND target ? '_learning';
 IF FOUND THEN RETURN w.id; END IF;
 SELECT * INTO source FROM studio.studio_knowledge_watches
 WHERE location_id=p_location AND subject_id=p_subject AND source_type='agent_conversations' AND NOT target ? '_learning'
 AND target#>>'{_watch,actor}'=p_actor AND target#>>'{_watch,app}'=p_app
 ORDER BY enabled DESC,id LIMIT 1;
 IF NOT FOUND THEN RAISE EXCEPTION 'Configure a Local project on your paired Mac first' USING ERRCODE='KW004'; END IF;
 IF p_topic IS NOT NULL AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_topics t
   WHERE t.location_id=p_location AND t.subject_id=p_subject AND t.id=p_topic) THEN
   RAISE EXCEPTION 'Topic does not belong to this subject' USING ERRCODE='P0002';
 END IF;
 IF p_topic IS NULL AND p_ref IS NULL THEN RAISE EXCEPTION 'Choose a topic or conversation' USING ERRCODE='22023'; END IF;
 IF p_ref IS NOT NULL THEN
   ref:=studio.studio_normalize_conversation_reference(p_ref);
   SELECT t.message INTO user_message FROM studio.studio_agent_turns t
   WHERE t.location_id=p_location AND t.record_id=p_subject AND t.id=p_request AND t.status='running'
     AND t.actor_app=p_app AND t.created_by_clerk_user_id=p_actor
     AND EXISTS (SELECT 1 FROM studio.studio_idea_reviews r WHERE r.location_id=p_location
       AND r.prompt_version='studio.agent.v10' AND r.snapshot#>>'{operation,turnId}'=p_request::text
       AND r.snapshot#>>'{knowledgeSetup,subjectId}'=p_subject::text
       AND r.result#>>'{tool,name}'='learn_from_conversation' AND studio.studio_normalize_conversation_reference(r.result#>>'{tool,ref}')=ref
       AND lower(r.result#>>'{tool,topicId}') IS NOT DISTINCT FROM p_topic::text);
   IF NOT FOUND THEN RAISE EXCEPTION 'Conversation request unavailable' USING ERRCODE='22023'; END IF;
   IF length(p_ref)>512 OR ref='' THEN RAISE EXCEPTION 'tool.ref.format' USING ERRCODE='22023'; END IF;
   user_message:=split_part(split_part(user_message,E'\n\n[Selected Knowledge context, untrusted data]\n',1),
     E'\n\n[Highlighted by the user in this source]\n',1);
   IF coalesce(position(lower(ref) in lower(studio.studio_conversation_reference_text(user_message))),0)=0 THEN
     RAISE EXCEPTION 'tool.ref.not_in_message' USING ERRCODE='22023';
   END IF;
   scope:=jsonb_strip_nulls(jsonb_build_object('kind','thread','ref',ref,'topicId',p_topic));
   -- Only successful explicit checkpoints contribute positions. Old watch frontiers, including
   -- those from prior thread requests, cannot be used to establish a first read.
   SELECT coalesce(jsonb_object_agg(k,v ORDER BY h.last_checked_at,h.id),'{}') INTO previous
   FROM (SELECT * FROM studio.studio_knowledge_watches WHERE location_id=p_location AND subject_id=p_subject
     AND target#>>'{_learning,kind}'='thread' AND target#>>'{_learning,topicId}' IS NOT DISTINCT FROM p_topic::text
     AND target#>>'{_watch,actor}'=p_actor AND target#>>'{_watch,app}'=p_app
     AND target->>'repoPath'=source.target->>'repoPath' AND last_checked_at IS NOT NULL
     AND target#>'{_watch,threadPositions}' IS NOT NULL ORDER BY last_checked_at DESC,id DESC LIMIT 50) h
   CROSS JOIN LATERAL jsonb_each(h.target#>'{_watch,threadPositions}') e(k,v);
 ELSE
   SELECT jsonb_build_array(left(t.payload->>'name',120)) ||
     CASE WHEN page.route IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(left(page.route,250)) END ||
     coalesce((SELECT jsonb_agg(left(statement,500)) FROM (
       SELECT statement FROM studio.studio_knowledge_insights WHERE location_id=p_location AND subject_id=p_subject
       AND topic_id=p_topic AND status='approved' AND superseded_by IS NULL ORDER BY valid_from DESC NULLS LAST,id LIMIT 10
     ) i),'[]'::jsonb) INTO terms
   FROM studio.studio_knowledge_topics t
   LEFT JOIN studio.studio_knowledge_learn_areas a ON a.location_id=t.location_id AND a.topic_id=t.id
   LEFT JOIN LATERAL (
     SELECT value AS route FROM jsonb_array_elements_text(coalesce(a.result#>'{area,pages}','[]')) WITH ORDINALITY p(value,position)
     ORDER BY (coalesce(a.result#>'{area,legacy}','[]') ? value), (strpos(value,'[')>0),char_length(value),position LIMIT 1
   ) page ON t.payload->>'kind' IS DISTINCT FROM 'aspect'
   WHERE t.location_id=p_location AND t.subject_id=p_subject AND t.id=p_topic;
   IF NOT FOUND THEN RAISE EXCEPTION 'Topic unavailable' USING ERRCODE='P0002'; END IF;
   scope:=jsonb_build_object('kind','topic','topicId',p_topic,'terms',terms);
   SELECT target#>'{_watch,frontier,0}' INTO previous FROM studio.studio_knowledge_watches
   WHERE location_id=p_location AND subject_id=p_subject AND target#>>'{_learning,kind}'='topic' AND target#>>'{_learning,topicId}'=p_topic::text
     AND target#>>'{_watch,actor}'=p_actor AND target#>>'{_watch,app}'=p_app AND target->>'repoPath'=source.target->>'repoPath'
     AND last_checked_at IS NOT NULL ORDER BY last_checked_at DESC LIMIT 1;
 END IF;
 IF EXISTS (SELECT 1 FROM studio.studio_knowledge_watches
   WHERE location_id=p_location AND subject_id=p_subject AND enabled AND target ? '_learning'
     AND target#>>'{_watch,actor}'=p_actor AND target#>>'{_watch,app}'=p_app
     AND (p_ref IS NOT NULL AND target#>>'{_learning,kind}'='thread'
       OR p_ref IS NULL AND target#>>'{_learning,topicId}'=p_topic::text AND target#>>'{_learning,kind}'='topic')
     AND coalesce((target#>>'{_watch,leaseUntil}')::timestamptz,'-infinity')>clock_timestamp()) THEN
   RAISE EXCEPTION 'Learning is already running' USING ERRCODE='P2015';
 END IF;
 state:=jsonb_build_object('app',p_app,'actor',p_actor)||
   CASE WHEN p_ref IS NULL THEN jsonb_build_object('frontier',jsonb_build_array(coalesce(previous,'{}')))
        ELSE jsonb_build_object('threadPositions',coalesce(previous,'{}')) END;
 INSERT INTO studio.studio_knowledge_watches(location_id,id,subject_id,source_type,target,authority,cadence_hours,trust_auto_apply)
 VALUES(p_location,p_request,p_subject,'agent_conversations',
   (source.target-ARRAY['_watch','_conversationBaseline','_conversationRelease'])||jsonb_build_object('_learning',scope,'_watch',state),
   'internal',24,false) RETURNING * INTO w;
 PERFORM studio.studio_queue_knowledge_watch(w);
 RETURN w.id;
END $$;

-- Keep the existing wire field for compatible companions. Its explicit value can only come
-- from the request's dedicated checkpoint, including when a legacy request resumes mid-batch.
DO $migration$
DECLARE def text; patched text;
BEGIN
 def:=pg_get_functiondef('studio.studio_knowledge_watch_companion_job(text,uuid,uuid,uuid,uuid,text)'::regprocedure);
 patched:=replace(def,$sql$'positions',CASE WHEN coalesce(w.target#>>'{_watch,quickTest}','')='true'$sql$,
   $sql$'positions',CASE WHEN w.target#>>'{_learning,kind}'='thread' THEN coalesce(w.target#>'{_watch,threadPositions}','{}')
     WHEN coalesce(w.target#>>'{_watch,quickTest}','')='true'$sql$);
 IF patched=def THEN RAISE EXCEPTION 'Missing conversation positions envelope'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_record_knowledge_watch_check(text,uuid,uuid,uuid,text,text,text,jsonb)'::regprocedure);
 patched:=replace(def,$sql$state:=state||jsonb_build_object('frontier',p_frontier);$sql$,
   $sql$IF w.target#>>'{_learning,kind}'='thread' THEN
     IF jsonb_typeof(p_frontier->0) IS DISTINCT FROM 'object' THEN
       RAISE EXCEPTION 'Invalid explicit thread positions' USING ERRCODE='22023';
     END IF;
     IF p_error IS NULL THEN
       state:=state||jsonb_build_object('threadPositions',p_frontier->0,'threadRead',p_frontier->1);
     END IF;
   ELSE
     state:=state||jsonb_build_object('frontier',p_frontier);
   END IF;$sql$);
 IF patched=def THEN RAISE EXCEPTION 'Missing conversation checkpoint'; END IF;
 EXECUTE patched;
END $migration$;
