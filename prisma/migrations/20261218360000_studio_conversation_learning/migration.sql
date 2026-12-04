-- Keep large messages scoped to subject chat and keep the existing bounds on its ancillary context.
ALTER TABLE studio.studio_agent_turns DROP CONSTRAINT studio_agent_turns_message_check,
 ADD CONSTRAINT studio_agent_turns_message_check CHECK (char_length(btrim(message)) BETWEEN 1 AND 20800);

DO $migration$
DECLARE fn regprocedure; def text; patched text;
BEGIN
 fn:='studio.studio_agent_begin_turn(text,text,text,uuid,uuid,text,text,integer,jsonb)'::regprocedure;
 def:=pg_get_functiondef(fn);
 patched:=replace(def,'BETWEEN 1 AND 2000', $sql$BETWEEN 1 AND (CASE WHEN EXISTS (
    SELECT 1 FROM studio.studio_records r JOIN studio.studio_knowledge_topics t USING(location_id,id)
    WHERE r.location_id=p_location AND r.id=p_record AND r.payload->'knowledgeSetup'='true' AND t.subject_id=t.id
  ) THEN 20800 ELSE 2000 END)$sql$);
 IF patched=def THEN RAISE EXCEPTION 'Missing agent message bound'; END IF;
 EXECUTE patched;

 fn:='studio.studio_build_selected_snapshot_before_agent_length(text,jsonb,text,text)'::regprocedure;
 def:=pg_get_functiondef(fn);
 patched:=replace(def,$sql$'message',turn.message$sql$, $sql$'message',left(turn.message,2000)$sql$);
 IF patched=def THEN RAISE EXCEPTION 'Missing base agent snapshot message'; END IF;
 EXECUTE patched;

 fn:='studio.studio_build_selected_text_snapshot(text,jsonb,text,text)'::regprocedure;
 def:=pg_get_functiondef(fn);
 patched:=replace(def,' RETURN snap;'||chr(10)||'END', $sql$
 RETURN jsonb_set(snap,'{message}',to_jsonb((SELECT message FROM studio.studio_agent_turns
   WHERE location_id=p_location_id AND id=(snap#>>'{operation,turnId}')::uuid)));
END$sql$);
 IF patched=def THEN RAISE EXCEPTION 'Missing subject snapshot return'; END IF;
 EXECUTE patched;

 FOREACH fn IN ARRAY ARRAY[
   'studio.studio_agent_record_step(text,text,text,uuid,integer,uuid,jsonb)'::regprocedure,
   'studio.studio_apply_knowledge_setup(text,text,text,uuid,uuid,uuid,integer,boolean)'::regprocedure
 ] LOOP
   def:=pg_get_functiondef(fn);
   patched:=replace(def,$sql$'studio.agent.v9')$sql$,$sql$'studio.agent.v9','studio.agent.v10')$sql$);
   IF patched=def THEN RAISE EXCEPTION 'Missing v9 prompt list in %',fn; END IF;
   IF fn='studio.studio_agent_record_step(text,text,text,uuid,integer,uuid,jsonb)'::regprocedure THEN
     patched:=replace(patched,$sql$'tool',run.result->'tool'$sql$, $sql$'tool',CASE
       WHEN run.prompt_version='studio.agent.v10' AND run.result#>>'{tool,name}'='record_owner_knowledge'
       THEN jsonb_set(run.result->'tool','{statement}','null') ELSE run.result->'tool' END$sql$);
   END IF;
   EXECUTE patched;
 END LOOP;
END $migration$;

ALTER TABLE studio.studio_idea_reviews DROP CONSTRAINT studio_idea_reviews_snapshot_check,
 ADD CONSTRAINT studio_idea_reviews_snapshot_check CHECK (jsonb_typeof(snapshot)='object' AND octet_length(snapshot::text)<=CASE
  WHEN snapshot->>'knowledgeConversationsVersion'='1' THEN 400000
  WHEN snapshot->>'conversationLearningVersion'='1' THEN 100000 ELSE 24000 END);

ALTER TABLE studio.studio_jobs DROP CONSTRAINT studio_jobs_payload_check,
 ADD CONSTRAINT studio_jobs_payload_check CHECK (jsonb_typeof(payload)='object' AND octet_length(payload::text)<=CASE
  WHEN kind='studio.knowledge_repository' AND payload->>'knowledgeLocalProject'='true' THEN 320000
  WHEN kind='studio.knowledge_repository' AND payload->>'knowledgeLearnProject'='true' THEN 320000
  WHEN kind='studio.knowledge_feature_card' THEN 64000
  WHEN payload#>>'{snapshot,knowledgeConversationsVersion}'='1' THEN 450000
  WHEN payload#>>'{snapshot,conversationLearningVersion}'='1' THEN 105000
  WHEN kind='studio.knowledge_repository' AND payload->>'localProjectCollection'='true' THEN 450000 ELSE 65536 END);

CREATE OR REPLACE FUNCTION studio.studio_stamp_knowledge_consumer_prompt() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
DECLARE prior text;
BEGIN
 IF NEW.snapshot->>'knowledgeChatVersion'='1' THEN
   SELECT r.prompt_version INTO prior FROM studio.studio_idea_reviews r
   WHERE r.location_id=NEW.location_id AND r.snapshot#>>'{operation,turnId}'=NEW.snapshot#>>'{operation,turnId}'
     AND r.snapshot#>>'{operation,round}'='1' AND r.prompt_version IN ('studio.agent.v7','studio.agent.v8','studio.agent.v9','studio.agent.v10')
   ORDER BY r.created_at,r.id LIMIT 1;
   IF prior='studio.agent.v7' THEN NEW.prompt_version:='studio.agent.v7';
   ELSIF prior='studio.agent.v8' THEN
     NEW.snapshot:=NEW.snapshot||'{"pageKnowledgeVersion":1}';
     NEW.prompt_version:='studio.agent.v8';
   ELSIF prior='studio.agent.v9' THEN
     NEW.snapshot:=NEW.snapshot||'{"pageKnowledgeVersion":1,"ownerKnowledgeVersion":1}';
     NEW.prompt_version:='studio.agent.v9';
   ELSE
     NEW.snapshot:=NEW.snapshot||'{"pageKnowledgeVersion":1,"ownerKnowledgeVersion":1,"conversationLearningVersion":1}';
     NEW.prompt_version:='studio.agent.v10';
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

CREATE OR REPLACE FUNCTION studio.studio_record_owner_statement(p_location text,p_app text,p_actor text,p_turn uuid,p_subject uuid,p_topic uuid,p_statement text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE t studio.studio_agent_turns%rowtype; stmt text; own text; cut integer; mark text; request uuid; command jsonb; result jsonb;
 rec uuid; job uuid; topic_name text; subject_name text; title text;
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
 rec:=md5('knowledge-owner-record:'||p_location||':'||p_turn)::uuid;
 title:=left('Knowledge note on '||coalesce(nullif(btrim(topic_name),''),'this subject'),160);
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

ALTER FUNCTION studio.studio_validate_text_run_result(text,jsonb,jsonb) RENAME TO studio_validate_text_before_conversation_learning;
CREATE FUNCTION studio.studio_validate_text_run_result(p_workflow text,p_result jsonb,snapshot jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE tool jsonb;
BEGIN
 IF snapshot->>'conversationLearningVersion'='1' AND p_result->>'step'='tool' THEN
   tool:=p_result->'tool';
   IF jsonb_typeof(tool) IS DISTINCT FROM 'object' OR NOT tool ?& ARRAY['ref','statement'] THEN
     RAISE EXCEPTION 'Missing Knowledge tool fields' USING ERRCODE='22023';
   END IF;
   IF tool->>'name'='learn_from_conversation' THEN
     IF jsonb_typeof(tool->'ref') IS DISTINCT FROM 'string' OR length(btrim(tool->>'ref')) NOT BETWEEN 1 AND 512
       OR EXISTS (SELECT 1 FROM jsonb_each(tool-ARRAY['name','ref']) a WHERE a.value<>'null'::jsonb) THEN
       RAISE EXCEPTION 'Invalid conversation lookup' USING ERRCODE='22023';
     END IF;
     tool:=jsonb_set(tool,'{name}','"read_stage"');
   ELSIF tool->'ref'<>'null' THEN
     RAISE EXCEPTION 'Unexpected conversation reference' USING ERRCODE='22023';
   ELSIF tool->>'name'='record_owner_knowledge' THEN
     IF tool->'statement'<>'null' AND (jsonb_typeof(tool->'statement') IS DISTINCT FROM 'string'
       OR length(btrim(tool->>'statement')) NOT BETWEEN 3 AND 20000) THEN
       RAISE EXCEPTION 'Invalid Knowledge passage' USING ERRCODE='22023';
     END IF;
     tool:=jsonb_set(tool,'{statement}','"validated passage"');
   END IF;
   p_result:=jsonb_set(p_result,'{tool}',tool-'ref');
 END IF;
 PERFORM studio.studio_validate_text_before_conversation_learning(p_workflow,p_result,snapshot);
END $$;
REVOKE ALL ON FUNCTION studio.studio_validate_text_run_result(text,jsonb,jsonb),
 studio.studio_validate_text_before_conversation_learning(text,jsonb,jsonb) FROM PUBLIC;

ALTER FUNCTION studio.studio_pick_text_device(text,text,text,text,jsonb,jsonb,text,uuid) RENAME TO studio_pick_text_device_before_conversation_learning;
CREATE FUNCTION studio.studio_pick_text_device(p_location text,p_app text,p_user text,p_workflow text,p_command jsonb,p_snapshot jsonb,p_provider text,p_device uuid)
RETURNS studio.studio_devices LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT d.* FROM studio.studio_pick_text_device_before_conversation_learning(p_location,p_app,p_user,p_workflow,p_command,p_snapshot,p_provider,p_device) d
 WHERE p_snapshot->>'conversationLearningVersion' IS DISTINCT FROM '1' OR d.report->>'knowledgeConversationLearningVersion'='1'
$$;
REVOKE ALL ON FUNCTION studio.studio_pick_text_device(text,text,text,text,jsonb,jsonb,text,uuid),
 studio.studio_pick_text_device_before_conversation_learning(text,text,text,text,jsonb,jsonb,text,uuid) FROM PUBLIC;

-- Manual requests are scoped watch runs and reuse the existing leases, evidence and comparison jobs.
CREATE FUNCTION studio.studio_request_conversation_learning(p_location text,p_app text,p_actor text,p_subject uuid,p_request uuid,p_topic uuid,p_ref text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE source studio.studio_knowledge_watches%rowtype; w studio.studio_knowledge_watches%rowtype;
 scope jsonb; state jsonb; terms jsonb; previous jsonb; user_message text;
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
 IF (p_topic IS NULL)=(p_ref IS NULL) THEN RAISE EXCEPTION 'Choose a topic or conversation' USING ERRCODE='22023'; END IF;
 IF p_topic IS NULL THEN
   SELECT t.message INTO user_message FROM studio.studio_agent_turns t
   WHERE t.location_id=p_location AND t.record_id=p_subject AND t.id=p_request AND t.status='running'
     AND t.actor_app=p_app AND t.created_by_clerk_user_id=p_actor
     AND EXISTS (SELECT 1 FROM studio.studio_idea_reviews r WHERE r.location_id=p_location
       AND r.prompt_version='studio.agent.v10' AND r.snapshot#>>'{operation,turnId}'=p_request::text
       AND r.result#>>'{tool,name}'='learn_from_conversation' AND btrim(r.result#>>'{tool,ref}')=p_ref);
   IF NOT FOUND OR length(p_ref) NOT BETWEEN 1 AND 512 OR
      position(lower(p_ref) in lower(split_part(user_message,E'\n\n[Selected Knowledge context, untrusted data]\n',1)))=0 THEN
      RAISE EXCEPTION 'Conversation request unavailable' USING ERRCODE='22023';
   END IF;
   scope:=jsonb_build_object('kind','thread','ref',p_ref);
   SELECT coalesce(jsonb_object_agg(k,v ORDER BY h.last_checked_at),'{}') INTO previous
   FROM (SELECT * FROM studio.studio_knowledge_watches WHERE location_id=p_location AND subject_id=p_subject
     AND target#>>'{_learning,kind}'='thread' AND target#>>'{_watch,actor}'=p_actor AND target#>>'{_watch,app}'=p_app
     AND target->>'repoPath'=source.target->>'repoPath' ORDER BY last_checked_at DESC NULLS LAST LIMIT 50) h
   CROSS JOIN LATERAL jsonb_each(coalesce(h.target#>'{_watch,frontier,0}','{}')) e(k,v);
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
   WHERE location_id=p_location AND subject_id=p_subject AND target#>>'{_learning,topicId}'=p_topic::text
     AND target#>>'{_watch,actor}'=p_actor AND target#>>'{_watch,app}'=p_app AND target->>'repoPath'=source.target->>'repoPath'
     AND last_checked_at IS NOT NULL ORDER BY last_checked_at DESC LIMIT 1;
 END IF;
 IF EXISTS (SELECT 1 FROM studio.studio_knowledge_watches
   WHERE location_id=p_location AND subject_id=p_subject AND enabled AND target ? '_learning'
     AND target#>>'{_watch,actor}'=p_actor AND target#>>'{_watch,app}'=p_app
     AND (target#>>'{_learning,topicId}'=p_topic::text OR p_topic IS NULL AND target#>>'{_learning,kind}'='thread')
     AND coalesce((target#>>'{_watch,leaseUntil}')::timestamptz,'-infinity')>clock_timestamp()) THEN
   RAISE EXCEPTION 'Learning is already running' USING ERRCODE='P2015';
 END IF;
 state:=jsonb_build_object('app',p_app,'actor',p_actor,'frontier',jsonb_build_array(coalesce(previous,'{}')));
 INSERT INTO studio.studio_knowledge_watches(location_id,id,subject_id,source_type,target,authority,cadence_hours,trust_auto_apply)
 VALUES(p_location,p_request,p_subject,'agent_conversations',
   (source.target-ARRAY['_watch','_conversationBaseline','_conversationRelease'])||jsonb_build_object('_learning',scope,'_watch',state),
   'internal',24,false) RETURNING * INTO w;
 PERFORM studio.studio_queue_knowledge_watch(w);
 RETURN w.id;
END $$;
REVOKE ALL ON FUNCTION studio.studio_request_conversation_learning(text,text,text,uuid,uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.studio_request_conversation_learning(text,text,text,uuid,uuid,uuid,text) TO service_role;

CREATE TABLE studio.studio_conversation_exchange_heads (
 location_id text NOT NULL,
 subject_id uuid NOT NULL,
 id text NOT NULL,
 conversation text NOT NULL,
 at timestamptz NOT NULL,
 head text NOT NULL CHECK (length(head)<=1600),
 PRIMARY KEY(location_id,subject_id,id),
 FOREIGN KEY(location_id,subject_id) REFERENCES studio.studio_knowledge_topics(location_id,id) ON DELETE CASCADE
);
CREATE INDEX studio_conversation_exchange_heads_recent ON studio.studio_conversation_exchange_heads(location_id,subject_id,at DESC);
ALTER TABLE studio.studio_conversation_exchange_heads ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON studio.studio_conversation_exchange_heads TO service_role;

CREATE FUNCTION studio.studio_checkpoint_conversation_learning(
 p_location text,p_watch uuid,p_token uuid,p_worker_lease uuid,p_collection uuid
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w studio.studio_knowledge_watches%rowtype; collected jsonb;
BEGIN
 w:=studio.studio_lock_knowledge_watch(p_location,p_watch,p_token,p_worker_lease);
 IF w.id IS NULL OR p_worker_lease IS NULL OR w.source_type<>'agent_conversations' THEN RETURN false; END IF;
 SELECT result INTO collected FROM studio.studio_jobs WHERE location_id=p_location AND id=p_collection
   AND kind='studio.knowledge_repository' AND status='succeeded' AND payload->>'watchId'=p_watch::text AND payload->>'token'=p_token::text;
 IF NOT FOUND THEN RETURN false; END IF;
 IF w.target#>>'{_learning,kind}'='thread' AND collected ? 'resolution' THEN
   UPDATE studio.studio_knowledge_watches SET target=target||jsonb_build_object('_learningResolution',collected->'resolution')
   WHERE location_id=p_location AND id=p_watch;
 ELSIF NOT w.target ? '_learning' AND collected ? 'heads' THEN
   INSERT INTO studio.studio_conversation_exchange_heads(location_id,subject_id,id,conversation,at,head)
   SELECT p_location,w.subject_id,e->>'id',e->>'conversation',(e->>'at')::timestamptz,e->>'text'
   FROM jsonb_array_elements(collected->'heads') e
   WHERE e->>'id' ~ '^[a-f0-9]{32}$' AND e->>'conversation' ~ '^[a-f0-9]{32}$'
   ON CONFLICT DO NOTHING;
   DELETE FROM studio.studio_conversation_exchange_heads WHERE location_id=p_location AND subject_id=w.subject_id
     AND at<clock_timestamp()-interval '90 days';
 END IF;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION studio.studio_checkpoint_conversation_learning(text,uuid,uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.studio_checkpoint_conversation_learning(text,uuid,uuid,uuid,uuid) TO service_role;

DO $migration$
DECLARE def text; patched text;
BEGIN
 def:=pg_get_functiondef('studio.studio_knowledge_watch_companion_job(text,uuid,uuid,uuid,uuid,text)'::regprocedure);
 patched:=replace(def,$sql$'quickTest',coalesce(w.target#>>'{_watch,quickTest}','')='true',
     'progress'$sql$,$sql$'quickTest',coalesce(w.target#>>'{_watch,quickTest}','')='true',
     'conversationLearning',CASE WHEN w.target#>>'{_learningResolution,status}'='matched'
       THEN jsonb_set(w.target->'_learning','{ref}',w.target#>'{_learningResolution,choices,0,ref}') ELSE w.target->'_learning' END,
     'conversationIndex',NOT w.target ? '_learning' AND coalesce(w.target#>>'{_watch,quickTest}','')<>'true',
     'progress'$sql$);
 patched:=replace(patched,$sql$THEN '1970-01-01T00:00:00.000Z'
       ELSE to_char((clock_timestamp()-make_interval(days=>7))$sql$,$sql$THEN '1970-01-01T00:00:00.000Z'
       WHEN w.target ? '_learning' THEN '1970-01-01T00:00:00.000Z'
       WHEN w.target ? '_conversationBaseline' THEN w.target->>'_conversationBaseline'
       ELSE to_char((clock_timestamp()-make_interval(days=>7))$sql$);
 patched:=replace(patched,$sql$AND x.report->'handlers' ? 'studio.knowledge_repository'$sql$,$sql$
   AND (NOT (w.target ? '_learning' OR w.target ? '_conversationBaseline') OR x.report->>'knowledgeConversationLearningVersion'='1')
   AND x.report->'handlers' ? 'studio.knowledge_repository'$sql$);
 IF patched=def OR patched NOT LIKE '%conversationLearning%_conversationBaseline%' THEN RAISE EXCEPTION 'Missing conversation collection envelope'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_record_knowledge_watch_check(text,uuid,uuid,uuid,text,text,text,jsonb)'::regprocedure);
 patched:=replace(def,$sql$target=jsonb_set(target,'{_watch}',state),last_checked_at=clock_timestamp(),$sql$,$sql$
   target=jsonb_set(target,'{_watch}',state),last_checked_at=clock_timestamp(),
   enabled=CASE WHEN target ? '_learning' AND (p_error IS NOT NULL OR p_cursor IS DISTINCT FROM 'more') THEN false ELSE enabled END,$sql$);
 IF patched=def THEN RAISE EXCEPTION 'Missing watch completion'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_save_knowledge_local_project(text,uuid,uuid,uuid,uuid)'::regprocedure);
 patched:=replace(def,$sql$target uuid; pinned_version$sql$,$sql$target uuid; topic uuid; pinned_version$sql$);
 patched:=replace(patched,$sql$target:=(item->>'targetId')::uuid;$sql$,$sql$
   target:=(item->>'targetId')::uuid;
   topic:=(w.target#>>'{_learning,topicId}')::uuid;
   IF topic IS NOT NULL AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_topics t
      WHERE t.location_id=p_location AND t.subject_id=w.subject_id AND t.id=topic) THEN
     CONTINUE;
   END IF;$sql$);
 patched:=replace(patched,$sql$item->>'kind' IN ('decision','owner_quote')$sql$,$sql$item->>'kind'='owner_quote'$sql$);
 patched:=replace(patched,$sql$AND id=target AND subject_id=w.subject_id AND status='approved' AND version=pinned_version$sql$,$sql$
       AND id=target AND subject_id=w.subject_id AND status='approved' AND version=pinned_version AND (topic IS NULL OR topic_id=topic)$sql$);
 patched:=replace(patched,$sql$location_id,subject_id,action,target_insight_id$sql$,$sql$location_id,subject_id,topic_id,action,target_insight_id$sql$);
 patched:=replace(patched,$sql$VALUES (p_location,w.subject_id,mode,target$sql$,$sql$VALUES (p_location,w.subject_id,topic,mode,target$sql$);
 patched:=replace(patched,$sql$item->>'lens',item->'topic',$sql$,$sql$item->>'lens',CASE WHEN topic IS NULL THEN item->'topic' ELSE '[]'::jsonb END,$sql$);
 IF patched=def OR patched NOT LIKE '%w.target#>>''{_learning,topicId}''%' THEN RAISE EXCEPTION 'Missing scoped comparison'; END IF;
 EXECUTE patched;
END $migration$;

-- The host's schedule sweep notices changes to the guarded serving manifest.
CREATE FUNCTION studio.studio_wake_conversation_learning(p_revision text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE affected integer;
BEGIN
 IF p_revision IS NULL OR p_revision !~ '^[a-f0-9]{40,64}$' THEN RETURN 0; END IF;
 UPDATE studio.studio_knowledge_watches SET
   target=target||jsonb_build_object('_conversationRelease',p_revision),
   next_run_at=least(next_run_at,clock_timestamp())
 WHERE source_type='agent_conversations' AND enabled AND target ? '_conversationBaseline'
   AND NOT target ? '_learning' AND target->>'_conversationRelease' IS DISTINCT FROM p_revision
   AND coalesce((target#>>'{_watch,leaseUntil}')::timestamptz,'-infinity')<=clock_timestamp();
 GET DIAGNOSTICS affected=ROW_COUNT;
 RETURN affected;
END $$;
REVOKE ALL ON FUNCTION studio.studio_wake_conversation_learning(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.studio_wake_conversation_learning(text) TO service_role;

CREATE FUNCTION studio.studio_enable_substo_conversation_learning(p_watch uuid,p_location text,p_baseline jsonb,p_revision text)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE w studio.studio_knowledge_watches%rowtype; cursors integer; cutoff text; first_run boolean; queued boolean:=false;
BEGIN
 SELECT v.* INTO w FROM studio.studio_knowledge_watches v JOIN studio.studio_knowledge_topics t
   ON t.location_id=v.location_id AND t.id=v.subject_id
 WHERE v.location_id=p_location AND v.id=p_watch AND v.source_type='agent_conversations' AND NOT v.target ? '_learning'
   AND v.target#>>'{_watch,app}'='substo' AND t.id=t.subject_id AND lower(t.payload->>'name')='substo' FOR UPDATE OF v;
 IF NOT FOUND THEN RAISE EXCEPTION 'Substo conversation watch unavailable'; END IF;
 first_run:=NOT w.target ? '_conversationBaseline';
 IF first_run THEN
   cutoff:=p_baseline->>'cutoff';
   IF cutoff IS NULL OR cutoff !~ '^\d{4}-\d\d-\d\dT[0-9:.]+Z$' OR jsonb_typeof(p_baseline->'positions') IS DISTINCT FROM 'object'
      OR octet_length((p_baseline->'positions')::text)>400000
      OR p_revision !~ '^[a-f0-9]{40,64}$' THEN RAISE EXCEPTION 'A bounded forward-only checkpoint is required'; END IF;
   IF coalesce((w.target#>>'{_watch,leaseUntil}')::timestamptz,'-infinity')>clock_timestamp() THEN
     RAISE EXCEPTION 'Wait for the existing conversation check to finish';
   END IF;
   w.target:=jsonb_set(w.target,'{_watch}',(w.target->'_watch')-ARRAY['token','leaseUntil','cursor','quickTest','failures']||
     jsonb_build_object('frontier',jsonb_build_array(p_baseline->'positions','{"read":0,"total":0,"complete":true}'::jsonb)))||
     jsonb_build_object('_conversationBaseline',cutoff,'_conversationRelease',p_revision);
 END IF;
 SELECT count(*) INTO cursors FROM jsonb_object_keys(coalesce(w.target#>'{_watch,frontier,0}','{}'));
 UPDATE studio.studio_knowledge_watches SET enabled=true,trust_auto_apply=false,cadence_hours=24,target=w.target,
   last_error=CASE WHEN first_run THEN NULL ELSE last_error END
 WHERE location_id=p_location AND id=p_watch RETURNING * INTO w;
 IF first_run THEN
   PERFORM studio.studio_queue_knowledge_watch(w);
   queued:=true;
 END IF;
 UPDATE studio.studio_knowledge_watches SET enabled=false WHERE location_id=p_location AND subject_id=w.subject_id AND source_type='code_changes';
 RETURN jsonb_build_object('enabled',true,'approval','ask','cadenceHours',24,'positions',cursors,
   'forwardOnlySince',w.target->>'_conversationBaseline','queued',queued,'codeChangesEnabled',false);
END $$;
REVOKE ALL ON FUNCTION studio.studio_enable_substo_conversation_learning(uuid,text,jsonb,text) FROM PUBLIC;

DO $migration$
DECLARE fn regprocedure:='studio.studio_learn_project_command(text,uuid,text,text,text,uuid,uuid,jsonb,jsonb,text,jsonb,jsonb,jsonb)'::regprocedure;
 def text; patched text;
BEGIN
 def:=pg_get_functiondef(fn);
 patched:=replace(def,$sql$AND source_type IN ('agent_conversations','code_changes') AND studio_knowledge_watches.target->>'repoPath'=r.target->>'repoPath'$sql$,
   $sql$AND source_type='code_changes' AND studio_knowledge_watches.target->>'repoPath'=r.target->>'repoPath'$sql$);
 IF patched=def THEN RAISE EXCEPTION 'Missing project watch transition'; END IF;
 EXECUTE patched;
END $migration$;
