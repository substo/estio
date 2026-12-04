-- Ask AI can record the owner's own words as Knowledge evidence (studio.agent.v9, tool record_owner_knowledge).
-- The statement is saved as a Library reference record with internal (owner) authority and queued through the
-- existing Curator intake, so the owner reviews the proposed Updates in place. Nothing here applies a takeaway.

-- New subject chat turns are stamped v9. A turn already begun under v7 or v8 keeps its prompt for every later round.
CREATE OR REPLACE FUNCTION studio.studio_stamp_knowledge_consumer_prompt() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
DECLARE prior text;
BEGIN
 IF NEW.snapshot->>'knowledgeChatVersion'='1' THEN
   SELECT r.prompt_version INTO prior FROM studio.studio_idea_reviews r
   WHERE r.location_id=NEW.location_id AND r.snapshot#>>'{operation,turnId}'=NEW.snapshot#>>'{operation,turnId}'
     AND r.snapshot#>>'{operation,round}'='1' AND r.prompt_version IN ('studio.agent.v7','studio.agent.v8','studio.agent.v9')
   ORDER BY r.created_at,r.id LIMIT 1;
   IF prior='studio.agent.v7' THEN NEW.prompt_version:='studio.agent.v7';
   ELSIF prior='studio.agent.v8' THEN
     NEW.snapshot:=NEW.snapshot||'{"pageKnowledgeVersion":1}';
     NEW.prompt_version:='studio.agent.v8';
   ELSE
     NEW.snapshot:=NEW.snapshot||'{"pageKnowledgeVersion":1,"ownerKnowledgeVersion":1}';
     NEW.prompt_version:='studio.agent.v9';
   END IF;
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

-- v9 round results and setup applications are accepted wherever v8 ones were. The definitions are patched in place,
-- so every later change to either function is preserved.
DO $migration$
DECLARE fn regprocedure; def text; patched text;
BEGIN
 FOREACH fn IN ARRAY ARRAY[
   'studio.studio_agent_record_step(text,text,text,uuid,integer,uuid,jsonb)'::regprocedure,
   'studio.studio_apply_knowledge_setup(text,text,text,uuid,uuid,uuid,integer,boolean)'::regprocedure
 ] LOOP
   def:=pg_get_functiondef(fn);
   patched:=replace(def,'''studio.agent.v8'')','''studio.agent.v8'',''studio.agent.v9'')');
   IF patched=def THEN RAISE EXCEPTION 'Prompt version list not found in %',fn; END IF;
   EXECUTE patched;
 END LOOP;
END $migration$;

-- A v9 result may call record_owner_knowledge {statement, topicId}. The earlier validators know neither the tool nor
-- the statement field, so check it here and present them with an ordinary read.
ALTER FUNCTION studio.studio_validate_text_run_result(text,jsonb,jsonb) RENAME TO studio_validate_text_before_owner_knowledge;
CREATE FUNCTION studio.studio_validate_text_run_result(p_workflow text,p_result jsonb,snapshot jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE tool jsonb; valid_uuid constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
BEGIN
 IF snapshot->>'ownerKnowledgeVersion'='1' AND p_result->>'step'='tool' THEN
   tool:=p_result->'tool';
   IF jsonb_typeof(tool) IS DISTINCT FROM 'object' OR NOT tool ? 'statement' THEN
     RAISE EXCEPTION 'Missing statement field' USING ERRCODE='22023';
   END IF;
   IF tool->>'name'='record_owner_knowledge' THEN
     IF jsonb_typeof(tool->'statement') IS DISTINCT FROM 'string'
       OR char_length(btrim(tool->>'statement')) NOT BETWEEN 3 AND 1500
       OR (tool->>'topicId' IS NOT NULL AND tool->>'topicId' !~* valid_uuid)
       OR tool->>'subjectId' IS NOT NULL OR tool->>'lens' IS NOT NULL
       OR EXISTS (SELECT 1 FROM jsonb_each(tool-ARRAY['name','statement','topicId','subjectId','lens']) a WHERE a.value<>'null'::jsonb)
     THEN RAISE EXCEPTION 'Invalid owner knowledge call' USING ERRCODE='22023'; END IF;
     tool:=jsonb_set(jsonb_set(tool,'{name}','"read_stage"'),'{topicId}','null');
   ELSIF jsonb_typeof(tool->'statement')<>'null' THEN
     RAISE EXCEPTION 'Unexpected statement field' USING ERRCODE='22023';
   END IF;
   p_result:=jsonb_set(p_result,'{tool}',tool-'statement');
 ELSIF snapshot->>'ownerKnowledgeVersion'='1' AND p_result->>'step'='reply' AND jsonb_typeof(p_result->'reply')='string'
   AND char_length(p_result->>'reply') BETWEEN 1801 AND 4000 THEN
   -- v9 subject replies may run to 4,000 characters. The earlier validators cap a reply at 1,800, so they see a clipped copy.
   p_result:=jsonb_set(p_result,'{reply}',to_jsonb(left(p_result->>'reply',1800)));
 END IF;
 PERFORM studio.studio_validate_text_before_owner_knowledge(p_workflow,p_result,snapshot);
END $$;
REVOKE ALL ON FUNCTION studio.studio_validate_text_run_result(text,jsonb,jsonb),
 studio.studio_validate_text_before_owner_knowledge(text,jsonb,jsonb) FROM PUBLIC;

-- A new subject chat turn needs a Mac that can run v9. A turn begun under v7 or v8 keeps running on any chat-capable Mac.
ALTER FUNCTION studio.studio_pick_text_device(text,text,text,text,jsonb,jsonb,text,uuid) RENAME TO studio_pick_text_device_before_owner_knowledge;
CREATE FUNCTION studio.studio_pick_text_device(p_location text,p_app text,p_user text,p_workflow text,p_command jsonb,p_snapshot jsonb,p_provider text,p_device uuid)
RETURNS studio.studio_devices LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT d.* FROM studio.studio_pick_text_device_before_owner_knowledge(p_location,p_app,p_user,p_workflow,p_command,p_snapshot,p_provider,p_device) d
 WHERE p_snapshot->>'knowledgeChatVersion' IS DISTINCT FROM '1' OR d.report->>'knowledgeOwnerVersion'='1'
   OR EXISTS (SELECT 1 FROM studio.studio_idea_reviews r WHERE r.location_id=p_location
     AND r.snapshot#>>'{operation,turnId}'=p_snapshot#>>'{operation,turnId}' AND r.snapshot#>>'{operation,round}'='1'
     AND r.prompt_version IN ('studio.agent.v7','studio.agent.v8'))
$$;
REVOKE ALL ON FUNCTION studio.studio_pick_text_device(text,text,text,text,jsonb,jsonb,text,uuid),
 studio.studio_pick_text_device_before_owner_knowledge(text,text,text,text,jsonb,jsonb,text,uuid) FROM PUBLIC;

-- Save the owner's statement from one chat turn as owner-authority evidence and queue it for the Curator.
-- The turn, the subject and the topic hint are checked against the caller's own running v9 subject turn.
-- A retry of the same turn returns the first result; a different statement for the same turn is rejected.
CREATE FUNCTION studio.studio_record_owner_statement(p_location text,p_app text,p_actor text,p_turn uuid,p_subject uuid,p_topic uuid,p_statement text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE t studio.studio_agent_turns%rowtype; stmt text; own text; cut integer; mark text; request uuid; command jsonb; result jsonb;
 rec uuid; job uuid; topic_name text; subject_name text; title text;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_actor,false);
 stmt:=btrim(p_statement);
 IF stmt IS NULL OR char_length(stmt) NOT BETWEEN 3 AND 1500 OR stmt ~ '[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]' THEN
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
   AND r.prompt_version='studio.agent.v9' AND r.snapshot#>>'{knowledgeSetup,subjectId}'=p_subject::text) THEN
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
 -- Only the owner's typed words qualify: text before any context the interface appended to the message.
 own:=t.message;
 FOREACH mark IN ARRAY ARRAY[E'\n\n[Highlighted by the user in this source]\n',E'\n\n[Selected Knowledge context, untrusted data]\n'] LOOP
   cut:=position(mark in own);
   IF cut>0 THEN own:=left(own,cut-1); END IF;
 END LOOP;
 IF position(stmt in own)=0 THEN RAISE EXCEPTION 'The statement must be the owner''s own words' USING ERRCODE='22023'; END IF;
 rec:=md5('knowledge-owner-record:'||p_location||':'||p_turn)::uuid;
 title:=left('Owner note on '||coalesce(nullif(btrim(topic_name),''),'this subject'),160);
 INSERT INTO studio.studio_records(location_id,id,kind,title,payload,created_by_clerk_user_id)
 VALUES(p_location,rec,'reference',title,jsonb_build_object('origin','owner_statement','description',stmt,
   'importEvidence',jsonb_build_object('method','owner_chat_statement','authority','internal','turnId',p_turn,
     'subjectId',p_subject,'topicId',coalesce(p_topic,p_subject))),p_actor)
 ON CONFLICT(location_id,id) DO NOTHING;
 job:=studio.studio_queue_knowledge_intake(p_location,p_app,p_actor,rec,p_subject,NULL,'internal');
 result:=jsonb_build_object('recordId',rec,'jobId',job,'subjectId',p_subject,'topicId',coalesce(p_topic,p_subject),'reused',false);
 INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result) VALUES(p_location,request,command,result-'reused');
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION studio.studio_record_owner_statement(text,text,text,uuid,uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.studio_record_owner_statement(text,text,text,uuid,uuid,uuid,text) TO service_role;
