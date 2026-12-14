CREATE FUNCTION studio.studio_project_learning_cursor(saved jsonb, p jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT CASE WHEN NOT p ? 'projectTopic' THEN saved
   WHEN saved#>>ARRAY['projectTopics',p->>'topicId','registration']=p#>>'{projectAccess,registration}'
   THEN saved#>ARRAY['projectTopics',p->>'topicId'] END
$$;

CREATE FUNCTION studio.studio_start_knowledge_project_topic(p_location text,p_app text,p_user text,p_request uuid,p_subject uuid,p_topic uuid,p_source uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d studio.studio_devices; src studio.studio_knowledge_subject_sources; job studio.studio_jobs;
  g jsonb; plan jsonb; command jsonb; result jsonb; scope jsonb; topic_name text; rec uuid;
  body text:='Learn this topic from the registered project and approved Knowledge.';
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
 command:=jsonb_build_object('actor',p_user,'app',p_app,'action','knowledge.learn_project_topic',
   'subject',p_subject,'topic',p_topic,'source',p_source);
 result:=studio.studio_knowledge_request_replay(p_location,p_request,command);
 IF result IS NOT NULL THEN RETURN result; END IF;
 SELECT left(t.payload->>'name',500) INTO topic_name FROM studio.studio_knowledge_topics t
   WHERE (t.location_id,t.subject_id,t.id)=(p_location,p_subject,p_topic) AND t.id<>t.subject_id;
 IF topic_name IS NULL THEN RAISE EXCEPTION 'Topic unavailable' USING ERRCODE='P0002'; END IF;
 SELECT * INTO src FROM studio.studio_knowledge_subject_sources s
   WHERE (s.location_id,s.subject_id,s.id)=(p_location,p_subject,p_source) AND s.kind='local_project'
     AND s.enabled AND s.binned_at IS NULL AND s.retired_at IS NULL AND s.detached_at IS NULL FOR UPDATE;
 g:=src.locator->'grant';
 SELECT * INTO d FROM studio.studio_devices WHERE id::text=g->>'deviceId' AND
   (location_id,app,created_by)=(p_location,p_app,p_user) AND revoked_at IS NULL;
 IF NOT FOUND OR g->>'requester' IS DISTINCT FROM p_user OR g->>'app' IS DISTINCT FROM p_app
   OR d.report->>'knowledgeProjectTopicVersion' IS DISTINCT FROM '1'
   OR d.report->>'knowledgeProjectOverviewVersion' IS DISTINCT FROM '1' THEN
   RETURN '{"outcome":"unavailable"}';
 END IF;
 IF g#>>'{policy,localOnly}'='true' THEN RETURN '{"outcome":"local_only"}'; END IF;
 scope:=jsonb_build_object('name',topic_name,'terms',jsonb_build_array(topic_name)||coalesce((
   SELECT jsonb_agg(left(statement,500) ORDER BY valid_from DESC NULLS LAST,id)
   FROM (SELECT id,statement,valid_from FROM studio.studio_knowledge_statement_heads
     WHERE (location_id,subject_id,topic_id)=(p_location,p_subject,p_topic) AND status='approved' AND superseded_by IS NULL
     ORDER BY valid_from DESC NULLS LAST,id LIMIT 10) s),'[]'::jsonb));
 job.location_id:=p_location; job.device_id:=d.id; job.created_by_clerk_user_id:=p_user;
 job.payload:=jsonb_build_object('subjectId',p_subject,'topicId',p_topic,'projectTopic',scope,'projectAccess',g,
   'sourceRevisionId',p_request,'learn',true,'answerOnly',true,'promptVersion','studio.knowledge-agent.v1');
 plan:=studio.studio_knowledge_project_route(d,g);
 IF NOT studio.studio_knowledge_project_current(job,d) OR plan->'candidates'='[]'::jsonb THEN
   RETURN '{"outcome":"unavailable"}';
 END IF;
 IF EXISTS (SELECT FROM studio.studio_jobs j WHERE j.location_id=p_location AND j.kind='studio.knowledge_agent'
   AND j.status IN ('queued','running') AND j.payload#>>'{projectAccess,registration}'=g->>'registration'
   AND j.payload ? 'projectTopic' AND j.payload->>'topicId'=p_topic::text) THEN RETURN '{"outcome":"busy"}'; END IF;
 rec:=studio.studio_knowledge_save_excerpt(p_location,p_subject,
   studio.studio_knowledge_ensure_source(p_location,p_subject,'pasted_notes','Project topic request'),body,
   jsonb_build_object('pastedAt',clock_timestamp(),'chat',true,'learnProject',true),
   jsonb_build_object('origin','learn_project','_title','Project topic request'),p_request);
 job:=studio.studio_enqueue_job(p_location,'studio.knowledge_agent',job.payload,'knowledge-project-topic:'||p_request,p_user,1);
 UPDATE studio.studio_jobs SET execution_target='device',device_id=d.id,route=plan WHERE id=job.id;
 INSERT INTO studio.studio_knowledge_agent_intakes(location_id,id,source_id,source_version,body_hash,job_id)
 SELECT p_location,p_request,rec,version,encode(sha256(convert_to(body,'UTF8')),'hex'),job.id
 FROM studio.studio_knowledge_source_record(p_location,rec);
 result:=jsonb_build_object('outcome','queued','jobId',job.id);
 INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result) VALUES(p_location,p_request,command,result);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION studio.studio_start_knowledge_project_topic(text,text,text,uuid,uuid,uuid,uuid),
 studio.studio_project_learning_cursor(jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_start_knowledge_project_topic(text,text,text,uuid,uuid,uuid,uuid) TO service_role;

DO $migration$
DECLARE def text; patched text;
BEGIN
 def:=pg_get_functiondef('studio.studio_knowledge_project_current(studio.studio_jobs,studio.studio_devices)'::regprocedure);
 patched:=replace(def,$old$AND g#>>'{policy,localOnly}'='false'$old$,
   $new$AND (NOT j.payload ? 'projectTopic' OR EXISTS (
     SELECT FROM studio.studio_knowledge_topics t WHERE t.location_id=j.location_id
      AND t.id::text=j.payload->>'topicId' AND t.subject_id::text=g->>'subjectId' AND t.id<>t.subject_id))
   AND g#>>'{policy,localOnly}'='false'$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing current topic fence'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_knowledge_agent_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
 patched:=replace(def,$old$AND studio.studio_knowledge_project_current(studio_jobs,d)$old$,
   $new$AND (NOT payload ? 'projectTopic' OR p_body->>'knowledgeProjectTopicVersion'='1' AND d.report->>'knowledgeProjectTopicVersion'='1')
           AND studio.studio_knowledge_project_current(studio_jobs,d)$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing project topic claim fence'; END IF;
 def:=patched;
 patched:=replace(def,$old$CASE WHEN j.payload ? 'projectAccess' THEN '{"knowledgeProjectOverviewVersion":1}'::jsonb ELSE '{}'::jsonb END,$old$,
   $new$CASE WHEN j.payload ? 'projectAccess' THEN '{"knowledgeProjectOverviewVersion":1}'::jsonb ELSE '{}'::jsonb END||
             CASE WHEN j.payload ? 'projectTopic' THEN '{"knowledgeProjectTopicVersion":1}'::jsonb ELSE '{}'::jsonb END,$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing project topic lease stamp'; END IF;
 def:=patched;
 patched:=replace(def,$old$OR d.report->>'knowledgeProjectOverviewVersion' IS DISTINCT FROM '1')$old$,
   $new$OR d.report->>'knowledgeProjectOverviewVersion' IS DISTINCT FROM '1'
             OR j.payload ? 'projectTopic' AND (j.route->>'knowledgeProjectTopicVersion' IS DISTINCT FROM '1'
                 OR d.report->>'knowledgeProjectTopicVersion' IS DISTINCT FROM '1'))$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing project topic lease fence'; END IF;
 def:=patched;
 patched:=replace(def,$old$'read_project_details','project_overview_checkpoint')$old$,
   $new$'read_project_details','project_overview_checkpoint','project_topic_checkpoint','read_project_exchange')$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing project topic tool fence'; END IF;
 def:=patched;
 patched:=replace(def,$old$IN ('read_code','read_project_details')$old$,$new$IN ('read_code','read_project_details','read_project_exchange')$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing local-only exchange tool fence'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_knowledge_project_tool(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)'::regprocedure);
 patched:=replace(def,$old$SELECT cursor INTO saved FROM$old$,$new$SELECT studio.studio_project_learning_cursor(cursor,j.payload) INTO saved FROM$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing scoped project cursor'; END IF;
 def:=patched;
 patched:=replace(def,$old$'projectHistory',saved->'projectHistory');$old$,$new$'projectHistory',saved->'projectHistory',
     'selection',saved->'selection','exchanges',coalesce(saved->'exchanges','{}'),'exchangeIndex',coalesce(saved->'exchangeIndex','{}'));$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing exchange position read'; END IF;
 def:=patched;
 patched:=replace(def,$old$IF p_tool='project_overview_checkpoint' THEN$old$,$new$IF p_tool IN ('project_overview_checkpoint','project_topic_checkpoint') THEN
   IF (p_tool='project_topic_checkpoint') IS DISTINCT FROM (j.payload ? 'projectTopic') OR p_tool='project_topic_checkpoint' AND (
     coalesce(a->>'selection','') !~ '^[a-f0-9]{64}$' OR jsonb_typeof(a->'exchangesPending') IS DISTINCT FROM 'boolean'
     OR jsonb_typeof(a->'exchanges') IS DISTINCT FROM 'object' OR octet_length((a->'exchanges')::text)>26000
     OR jsonb_typeof(a->'exchangeIndex') IS DISTINCT FROM 'object' OR octet_length((a->'exchangeIndex')::text)>26000
     OR jsonb_typeof(a->'awaitingReply') IS DISTINCT FROM 'boolean'
     OR EXISTS (SELECT FROM jsonb_each_text((a->'exchanges')||(a->'exchangeIndex')) c WHERE c.key !~ '^[a-f0-9]{32}$' OR c.value !~ '^[a-f0-9]{64}$')
   ) THEN RAISE EXCEPTION 'Invalid scoped conversation position' USING ERRCODE='KA004'; END IF;$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing topic checkpoint validation'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_start_knowledge_learn_project(text,text,text,uuid,uuid,jsonb,uuid)'::regprocedure);
 patched:=replace(def,$old$'conversationFingerprint','projectHistory']$old$,$new$'conversationFingerprint','projectHistory','projectTopics']$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing scope reset for project topics'; END IF;
 EXECUTE patched;

 -- Preview-based topic cursors did not prove whole-exchange coverage.
 -- Keep explicit thread cursors and revisit older topic scans once.
 def:=pg_get_functiondef('studio.studio_request_conversation_learning(text,text,text,uuid,uuid,uuid,text)'::regprocedure);
 patched:=replace(def,$old$'topicId',p_topic,'terms',terms)$old$,$new$'topicId',p_topic,'terms',terms,'selectionVersion',2)$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing complete-exchange selection stamp'; END IF;
 def:=patched;
 patched:=replace(def,$old$AND last_checked_at IS NOT NULL ORDER BY last_checked_at DESC LIMIT 1;$old$,
   $new$AND target#>>'{_learning,selectionVersion}'='2'
     AND last_checked_at IS NOT NULL ORDER BY last_checked_at DESC LIMIT 1;$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing preview cursor recovery'; END IF;
 EXECUTE patched;
END $migration$;

CREATE FUNCTION studio.studio_project_topic_proposal_allowed(j studio.studio_jobs,a jsonb)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 WITH RECURSIVE topic_scope(id) AS (
   SELECT (j.payload->>'topicId')::uuid
   UNION
   SELECT t.id FROM studio.studio_knowledge_topics t JOIN topic_scope s ON t.parent_id=s.id
   WHERE t.location_id=j.location_id AND t.subject_id::text=j.payload->>'subjectId'
 ), refs AS (SELECT value AS r FROM jsonb_array_elements(a->'evidenceRefs'))
 SELECT coalesce(j.payload ? 'projectTopic' AND a->>'projectClaim' IN
     ('current_behavior','change','rationale','participant_decision','proposal','unresolved','unimplemented_plan')
   AND a->>'operation' IN ('insert','revise','merge','corroborate')
   AND (NOT a ? 'conflict' OR a->'conflict'='true' AND a->>'operation'='revise')
   AND EXISTS (SELECT FROM topic_scope WHERE id::text=a->>'targetTopicId')
   AND NOT EXISTS (SELECT FROM jsonb_array_elements_text(coalesce(a->'targetIds','[]')) x(id)
     WHERE NOT EXISTS (SELECT FROM studio.studio_knowledge_statement_heads h JOIN topic_scope t ON t.id=h.topic_id
      WHERE h.location_id=j.location_id AND h.subject_id::text=j.payload->>'subjectId' AND h.id::text=x.id))
   AND NOT EXISTS (SELECT FROM refs WHERE NOT r ?| ARRAY['codePath','turnId'])
   AND CASE
     WHEN a->>'operation'='corroborate' OR a->>'projectClaim'='current_behavior'
       THEN EXISTS (SELECT FROM refs WHERE r ? 'codePath' AND NOT r ? 'removedFrom')
     WHEN a->>'projectClaim'='change' THEN EXISTS (SELECT FROM refs WHERE r ? 'codePath')
     WHEN a->>'projectClaim'='unimplemented_plan' THEN EXISTS (SELECT FROM refs WHERE r ? 'codePath')
       AND EXISTS (SELECT FROM refs WHERE r ? 'turnId')
     WHEN a->>'projectClaim'='participant_decision' THEN EXISTS (SELECT FROM refs WHERE r#>>'{anchor,role}'='user')
     ELSE true
   END,false)
$$;
REVOKE ALL ON FUNCTION studio.studio_project_topic_proposal_allowed(studio.studio_jobs,jsonb) FROM PUBLIC,anon,authenticated,service_role;

DO $migration$
DECLARE def text; patched text;
BEGIN
 def:=pg_get_functiondef('studio.studio_knowledge_agent_proposal(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)'::regprocedure);
 patched:=replace(def,$old$FOR ref IN SELECT value FROM jsonb_array_elements(p_input->'evidenceRefs') LOOP
   IF ref ? 'codePath' THEN$old$,$new$IF j.payload ? 'projectTopic' AND NOT studio.studio_project_topic_proposal_allowed(j,p_input)
   OR NOT j.payload ? 'projectTopic' AND p_input ?| ARRAY['projectClaim','conflict'] THEN
   RAISE EXCEPTION 'The evidence does not support this scoped project claim type' USING ERRCODE='KA003';
 END IF;
 FOR ref IN SELECT value FROM jsonb_array_elements(p_input->'evidenceRefs') LOOP
   IF ref ? 'turnId' THEN
     DECLARE a jsonb:=ref->'anchor'; q text:=ref->>'quote'; pos jsonb; ex uuid;
       src uuid:=(j.payload#>>'{projectAccess,id}')::uuid;
     BEGIN
       IF NOT j.payload ? 'projectTopic' OR src IS NULL OR p_intake.project_commit IS NULL
         OR coalesce(ref->>'turnId','') !~ '^[a-f0-9]{32}$' OR coalesce(a->>'conversation','') !~ '^[a-f0-9]{32}$'
         OR coalesce(a->>'role','') NOT IN ('user','assistant','tool')
         OR coalesce(a->>'agent','') NOT IN ('t3_code','codex','claude_code')
         OR coalesce(a->>'at','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z$'
         OR coalesce(ref->>'start','') !~ '^[0-9]{1,8}$' OR coalesce(ref->>'end','') !~ '^[0-9]{1,8}$'
         OR char_length(q) NOT BETWEEN 1 AND 1200 OR nullif(btrim(q),'') IS NULL
         OR (ref->>'end')::integer-(ref->>'start')::integer<>char_length(q) THEN
         RAISE EXCEPTION 'Use a verified local exchange quote and position' USING ERRCODE='KA003';
       END IF;
       pos:=a||jsonb_build_object('type','project_exchange','turnId',ref->'turnId','startChar',ref->'start','endChar',ref->'end',
         'sourceCapturedAt',a->'at');
       ex:=studio.studio_knowledge_save_excerpt(j.location_id,subject,src,q,pos,
         jsonb_build_object('_title','Project conversation','origin','knowledge_agent_conversation'),NULL,
         jsonb_build_array('project_exchange',src,a->'conversation',ref->'turnId',ref->'start',ref->'end')::text);
       citations:=citations||jsonb_build_array(jsonb_build_object('sourceId',ex,'authority','internal',
         'citation',pos||jsonb_build_object('quote',q,'origin','knowledge_agent_conversation')));
       anchored:=true;
     END;
   ELSIF ref ? 'codePath' THEN$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing project exchange citation anchor'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_knowledge_admit_proposal(text,text,text,uuid,uuid)'::regprocedure);
 patched:=replace(def,$old$IF proposal ? 'projectRegistration' THEN$old$,$new$IF proposal->>'projectNeedsReview'='true' THEN$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing project learning policy override'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_knowledge_apply_proposal(text,text,text,uuid,uuid,text,text)'::regprocedure);
 patched:=replace(def,$old$'kind','claim','origin',CASE WHEN proposal ? 'sourceIntakeJobId'$old$,
   $new$'kind',coalesce(input->>'projectClaim','claim'),'origin',CASE WHEN proposal ? 'sourceIntakeJobId'$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing classified project Statement'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_knowledge_save_receipt_evidence(text,uuid,bigint,jsonb,uuid[],text,text,uuid,integer,uuid)'::regprocedure);
 patched:=replace(def,$old$'title',item->>'title'),item->>'authority','supports',p_app,p_user,$old$,
   $new$'title',item->>'title'),item->>'authority','supports',p_app,
      CASE WHEN x.position->>'type' IS DISTINCT FROM 'project_exchange' THEN p_user END,$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing independent exchange speaker attribution'; END IF;
 def:=patched;
 patched:=replace(def,$old$OR x.position->>'type'='project_removal'$old$,
   $new$OR x.position->>'type'='project_exchange' AND x.position ?& ARRAY['conversation','turnId','startChar','endChar','role','agent']
        OR x.position->>'type'='project_removal'$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing native exchange position'; END IF;
 EXECUTE patched;
END $migration$;

DO $migration$
DECLARE def text; patched text;
BEGIN
 def:=pg_get_functiondef('studio.studio_finish_project_overview(studio.studio_jobs,studio.studio_knowledge_agent_intakes,jsonb)'::regprocedure);
 patched:=replace(def,$old$n integer:=0; evidence_ids uuid[];$old$,
   $new$n integer:=0; applied integer:=0; evidence_ids uuid[]; next_cursor jsonb;
   topic boolean:=j.payload ? 'projectTopic'; needs_review boolean;$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing project outcome counters'; END IF;
 def:=patched;
 patched:=replace(def,$old$SELECT cursor INTO saved FROM$old$,$new$SELECT studio.studio_project_learning_cursor(cursor,j.payload) INTO saved FROM$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing scoped final cursor'; END IF;
 def:=patched;
 patched:=replace(def,$old$OR mark->>'conversationFingerprint' IS DISTINCT FROM saved->>'conversationFingerprint'$old$,
   $new$OR NOT topic AND mark->>'conversationFingerprint' IS DISTINCT FROM saved->>'conversationFingerprint'
      OR topic AND mark->>'exchangesPending' IS DISTINCT FROM 'false'$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing topic no-op validation'; END IF;
 def:=patched;
 patched:=replace(def,$old$IF NOT studio.studio_complete_knowledge_agent(j,i,p_result) THEN RETURN false; END IF;$old$,
   $new$IF topic THEN RAISE EXCEPTION 'Project topic learning requires Statements' USING ERRCODE='KW002'; END IF;
     IF NOT studio.studio_complete_knowledge_agent(j,i,p_result) THEN RETURN false; END IF;$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing Statement gate for project topics'; END IF;
 def:=patched;
 patched:=replace(def,$old$OR EXISTS (
         SELECT FROM jsonb_array_elements(a->'evidenceRefs') e WHERE NOT e ? 'codePath') THEN$old$,
   $new$OR (CASE WHEN topic THEN NOT studio.studio_project_topic_proposal_allowed(j,a)
         ELSE EXISTS (SELECT FROM jsonb_array_elements(a->'evidenceRefs') e WHERE NOT e ? 'codePath') END) THEN$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing scoped proposal validation'; END IF;
 def:=patched;
 patched:=replace(def,$old$'title',x.position->>'path','citation',x.position||jsonb_build_object('quote',x.content,'origin','knowledge_agent_code')$old$,
   $new$'title',coalesce(x.position->>'path',x.meta->>'_title'),'citation',x.position||jsonb_build_object(
           'quote',x.content,'origin',x.meta->>'origin','projectClaim',a->>'projectClaim')$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing exact project citation payload'; END IF;
 def:=patched;
 patched:=replace(def,$old$jsonb_build_array(e->'codePath',e->'quote')$old$,
   $new$CASE WHEN e ? 'turnId' THEN jsonb_build_array(e->'turnId',e->'start',e->'end',e->'quote') ELSE
           jsonb_build_array(e->'codePath',e->'quote') END$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing stable exchange proposal key'; END IF;
 def:=patched;
 patched:=replace(def,$old$proposal:=proposal||jsonb_build_object('input',a,$old$,
   $new$needs_review:=topic AND op<>'insert' AND a->>'projectClaim' NOT IN ('current_behavior','change');
       proposal:=proposal||jsonb_build_object('projectNeedsReview',needs_review,'input',a,$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing project authority review safeguard'; END IF;
 def:=patched;
 patched:=replace(def,$old$IF result->>'outcome' IS DISTINCT FROM 'pending' THEN
         RAISE EXCEPTION 'Project proposal needs owner review' USING ERRCODE='KA002';
       END IF;
       n:=n+1;$old$,
   $new$CASE result->>'outcome'
         WHEN 'pending' THEN n:=n+1;
         WHEN 'applied' THEN applied:=applied+1;
         ELSE RAISE EXCEPTION 'The project change could not be admitted' USING ERRCODE='KA002';
       END CASE;$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing applied project proposal outcome'; END IF;
 def:=patched;
 patched:=replace(def,$old$jsonb_build_object('proposed',n,'projectOverview',mark-ARRAY['base','conversationFingerprint','history'])$old$,
   $new$jsonb_build_object('proposed',n,'applied',applied,'projectOverview',mark-ARRAY['base','conversationFingerprint','history','selection','exchanges','exchangeIndex'])$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing content-free project result'; END IF;
 def:=patched;
 patched:=replace(def,$old$IF NOT checkpoint_only THEN
   UPDATE studio.studio_knowledge_subject_sources SET cursor=coalesce(cursor,'{}')||jsonb_strip_nulls(jsonb_build_object(
     'areas',coalesce(cursor->'areas','{}')||i.project_progress,$old$,
   $new$IF NOT checkpoint_only OR topic AND (mark->'selection' IS DISTINCT FROM saved->'selection'
       OR mark->'exchanges' IS DISTINCT FROM saved->'exchanges' OR mark->'exchangeIndex' IS DISTINCT FROM saved->'exchangeIndex') THEN
   next_cursor:=coalesce(saved,'{}')||jsonb_strip_nulls(jsonb_build_object(
     'areas',coalesce(saved->'areas','{}')||i.project_progress,$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing topic cursor publication'; END IF;
 def:=patched;
 patched:=replace(def,$old$||CASE WHEN mark ? 'history' THEN jsonb_build_object('projectHistory',mark->'history') ELSE '{}'::jsonb END
   WHERE location_id=j.location_id AND id=src;$old$,
   $new$||CASE WHEN mark ? 'history' THEN jsonb_build_object('projectHistory',mark->'history') ELSE '{}'::jsonb END;
   IF topic THEN
     next_cursor:=next_cursor||jsonb_build_object('registration',g->'registration','selection',mark->'selection','exchanges',mark->'exchanges','exchangeIndex',mark->'exchangeIndex',
       'projectOverview',mark-ARRAY['base','conversationFingerprint','history','selection','exchanges','exchangeIndex']);
   END IF;
   UPDATE studio.studio_knowledge_subject_sources SET cursor=CASE WHEN topic THEN
     coalesce(cursor,'{}')||jsonb_build_object('projectTopics',coalesce(cursor->'projectTopics','{}')||jsonb_build_object(j.payload->>'topicId',next_cursor))
     ELSE next_cursor END WHERE location_id=j.location_id AND id=src;$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing atomic scoped cursor write'; END IF;
 EXECUTE patched;
END $migration$;
