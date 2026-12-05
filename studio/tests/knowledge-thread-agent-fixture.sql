CREATE FUNCTION public.test_knowledge_thread_watch(loc text, actor text, subject uuid, repo text)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE watch uuid;
BEGIN
 UPDATE studio.studio_devices SET seen_at=statement_timestamp(),report=report||jsonb_build_object(
   'knowledgeAgentConversationVersion',1,'knowledgeRepositoryVersion',1,'knowledgeRepositoryReady',true,
   'knowledgeConversationLearningVersion',1,'knowledgeConversationsVersion',1,'knowledgeLocalProjectVersion',1,
   'knowledgeConversationCheckouts',jsonb_build_array(repo),
   'handlers',report->'handlers'||'["studio.knowledge_repository"]'::jsonb) WHERE location_id=loc;
 watch:=(studio.studio_knowledge_watch_command(loc,'substo',actor,gen_random_uuid(),'create',jsonb_build_object(
   'sourceType','agent_conversations','subjectId',subject,'authority','internal','cadenceHours',24,'trustAutoApply',false,
   'target',jsonb_build_object('repoPath',repo,'agents','["t3_code"]'::jsonb,'backfillDays','all')))->>'id')::uuid;
 UPDATE studio.studio_knowledge_watches SET target=target||jsonb_build_object(
   '_conversationBaseline','2026-12-01T10:00:00.000Z','_conversationRelease',repeat('a',40))
 WHERE location_id=loc AND id=watch;
 RETURN watch;
END $$;

CREATE FUNCTION public.test_knowledge_thread_request(loc text, actor text, subject uuid, focus uuid, ref text)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE turn_id uuid:=gen_random_uuid(); ver bigint; cmd jsonb;
BEGIN
 PERFORM studio.studio_prepare_knowledge_setup(loc,'substo',actor,subject);
 SELECT version INTO ver FROM studio.studio_records WHERE location_id=loc AND id=subject;
 PERFORM studio.studio_agent_begin_scoped_turn(loc,'substo',actor,subject,turn_id,
   'Learn from the thread "'||ref||'"','subscription',0,NULL,NULL,'internal');
 cmd:=jsonb_build_object('requestId',gen_random_uuid(),'provider','subscription','confirmSubscription',true,'focus','',
   'ideas',jsonb_build_array(jsonb_build_object('id',subject,'version',ver,'agent',jsonb_build_object('turnId',turn_id,'round',1))));
 PERFORM studio.studio_enqueue_routed_text_run(loc,'substo',actor,'script_brief',cmd);
 UPDATE studio.studio_idea_reviews SET prompt_version='studio.agent.v10',
   result=jsonb_build_object('tool',jsonb_build_object('name','learn_from_conversation','ref',ref,'topicId',focus))
 WHERE location_id=loc AND snapshot#>>'{operation,turnId}'=turn_id::text;
 PERFORM studio.studio_request_conversation_learning(loc,'substo',actor,subject,turn_id,focus,ref);
 UPDATE studio.studio_agent_turns SET status='done',result='{"reply":"Reading the thread."}' WHERE id=turn_id;
 UPDATE studio.studio_jobs SET status='cancelled',finished_at=clock_timestamp()
 WHERE id IN (SELECT job_id FROM studio.studio_idea_reviews WHERE location_id=loc AND snapshot#>>'{operation,turnId}'=turn_id::text);
 RETURN turn_id;
END $$;

DO $$
DECLARE loc text:='knowledge-thread-agent-sql'; actor text:='knowledge-thread-fixture'; auth text:=encode(sha256(convert_to('knowledge-thread-agent-sql-key','UTF8')),'hex');
 fixture jsonb; subject uuid; topic uuid; other uuid; watch uuid; token uuid; host_lease uuid:=gen_random_uuid();
 collection jsonb; saved jsonb; queued jsonb; claim jsonb; body jsonb; response jsonb; part_id uuid; ids jsonb:='[]';
 source_text text:=repeat('A recorded observation about frost alerts.'||E'\n\n',9)||'The final decision was 3°C.';
 proof text:='The final decision was 3°C.'; proposal uuid; linked uuid; related uuid; finish_args jsonb;
BEGIN
 fixture:=public.test_knowledge_agent_fixture(loc,actor,'codex',auth,'KBTASTRX');
 subject:=(fixture->>'subject')::uuid; topic:=(fixture->>'alerts')::uuid; other:=(fixture->>'empty')::uuid;
 PERFORM public.test_knowledge_thread_watch(loc,actor,subject,'/fixture/orchard');
 watch:=studio.studio_request_conversation_learning(loc,'substo',actor,subject,gen_random_uuid(),topic,NULL);
 SELECT (target#>>'{_watch,token}')::uuid INTO token FROM studio.studio_knowledge_watches WHERE location_id=loc AND id=watch;
 UPDATE studio.studio_jobs SET status='running',lease_token=host_lease,lease_owner='fixture-host',
   lease_expires_at=clock_timestamp()+interval '10 minutes' WHERE location_id=loc AND idempotency_key='knowledge-watch:'||token;
 collection:=studio.studio_knowledge_watch_companion_job(loc,watch,token,host_lease,NULL,NULL);
 ASSERT collection#>>'{payload,conversationAgent}'='true';
 ASSERT collection#>>'{payload,conversationLearning,kind}'='topic';
 UPDATE studio.studio_jobs SET status='succeeded',finished_at=clock_timestamp(),result='{"turns":[],"positions":{},"more":false,"redactions":0}'
 WHERE id=(collection->>'id')::uuid;
 saved:=studio.studio_save_knowledge_watch_evidence(loc,watch,token,host_lease,'conversation:fixture',
   encode(sha256(convert_to(source_text,'UTF8')),'hex'),'Frost alerts',jsonb_build_object(
     'description',source_text,'importEvidence',jsonb_build_object('sourceType','agent_conversations',
       'conversationReadHead',jsonb_build_object(repeat('b',32),'{"from":null,"through":42}'::jsonb))),false);
 queued:=studio.studio_queue_knowledge_thread_agent(loc,watch,token,host_lease,(collection->>'id')::uuid,(saved->>'id')::uuid);
 ASSERT queued->>'status'='queued',queued::text;
 ASSERT queued=studio.studio_queue_knowledge_thread_agent(loc,watch,token,host_lease,(collection->>'id')::uuid,(saved->>'id')::uuid);
 claim:=studio.studio_knowledge_agent_device_command(auth,'substo','claim',
   '{"workerId":"kb-thread-fixture","limit":1,"leaseSeconds":90,"knowledgeAgentReady":true}')->0;
 ASSERT claim->>'id'=queued->>'id';
 body:=jsonb_build_object('workerId','kb-thread-fixture','jobId',claim->'id','leaseToken',claim->'lease_token',
   'capability',claim#>'{payload,capability}');
 response:=studio.studio_knowledge_agent_device_command(auth,'substo','knowledge_agent_tool',
   body||'{"tool":"read_thread","input":{}}');
 ASSERT response->>'coverage'='partial' AND jsonb_array_length(response->'parts')=8;
 ASSERT response->'readHead'->repeat('b',32)->>'through'='42';
 SELECT jsonb_agg(p->'partId') INTO ids FROM jsonb_array_elements(response->'parts') p;
 response:=studio.studio_knowledge_agent_device_command(auth,'substo','knowledge_agent_tool',
   body||jsonb_build_object('tool','read_thread','input',jsonb_build_object('cursor',response->'nextCursor')));
 ASSERT response->>'coverage'='complete' AND jsonb_array_length(response->'parts')=2;
 ASSERT response#>>'{parts,1,text}'=proof;
 part_id:=(response#>>'{parts,1,partId}')::uuid;
 ids:=ids||jsonb_build_array(response#>'{parts,0,partId}',part_id);
 BEGIN
   PERFORM studio.studio_knowledge_agent_device_command(auth,'substo','knowledge_agent_tool',
     body||jsonb_build_object('tool','propose_change','input',jsonb_build_object('requestKey','escaped','operation','insert',
       'targetTopicId',other,'text','A wholly unrelated claim about tree density.','reason','Fixture',
       'evidenceRefs',jsonb_build_array(jsonb_build_object('chunkId',part_id,'quote',proof)))));
   RAISE EXCEPTION 'Topic scope did not restrict proposal';
 EXCEPTION WHEN SQLSTATE 'KA001' THEN NULL; END;
 response:=studio.studio_knowledge_agent_device_command(auth,'substo','knowledge_agent_tool',
   body||jsonb_build_object('tool','propose_change','input',jsonb_build_object('requestKey','threshold','operation','revise',
     'targetTopicId',topic,'targetIds',jsonb_build_array(fixture->'takeaway'),'baseVersions',jsonb_build_object(
       fixture->>'takeaway',(SELECT version FROM studio.studio_knowledge_insights WHERE id=(fixture->>'takeaway')::uuid)),
     'text','Orchard Guide sends frost alerts at 3°C by default. Growers can change the threshold in Alerts settings.',
     'reason','The later decision corrects the threshold.',
     'evidenceRefs',jsonb_build_array(jsonb_build_object('chunkId',part_id,'quote',proof)))));
 proposal:=(response->>'proposalId')::uuid;
 -- A proposed link between two takeaways is held behind Keep as well.
 UPDATE studio.studio_jobs SET payload=jsonb_set(payload,'{sourceKind}','"thread"') WHERE id=(claim->>'id')::uuid;
 UPDATE studio.studio_knowledge_watches SET target=jsonb_set(target,'{_learning,kind}','"thread"') WHERE id=watch;
 SELECT i.id INTO related FROM studio.studio_knowledge_insights i WHERE i.location_id=loc AND i.topic_id=(fixture->>'basics')::uuid;
 response:=studio.studio_knowledge_agent_device_command(auth,'substo','knowledge_agent_tool',
   body||jsonb_build_object('tool','link','input',jsonb_build_object('requestKey','connect','targetTopicId',topic,
     'targetIds',jsonb_build_array(fixture->'takeaway',related),'relation','related_to','baseVersions',(
       SELECT jsonb_object_agg(i.id,i.version) FROM studio.studio_knowledge_insights i
       WHERE i.id IN ((fixture->>'takeaway')::uuid,related)), 'reason','The alert decision connects these takeaways.',
     'evidenceRefs',jsonb_build_array(jsonb_build_object('chunkId',part_id,'quote',proof)))));
 linked:=(response->>'proposalId')::uuid;
 finish_args:=jsonb_build_object('processedPartIds',ids,'proposalIds',jsonb_build_array(proposal,linked),'skipReason','Intermediate discussion.');
 response:=studio.studio_knowledge_agent_device_command(auth,'substo','knowledge_agent_tool',
   body||jsonb_build_object('tool','complete_intake','input',finish_args));
 ASSERT response->>'proposalCount'='2';
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_updates WHERE id=proposal);
 body:=body||jsonb_build_object('result',jsonb_build_object('capability',body->'capability','provider','codex','model','native-default',
   'knowledgeAgent',true,'usage','{"input":0,"cached":0,"output":0}'::jsonb,'wallMs',0));
 ASSERT studio.studio_knowledge_agent_device_command(auth,'substo','complete',body)='true';
 ASSERT (SELECT status='staged' AND evidence_refs#>>'{0,watchId}'=watch::text
   FROM studio.studio_knowledge_updates WHERE id=proposal);
 ASSERT studio.studio_queue_knowledge_thread_agent(loc,watch,token,host_lease,(collection->>'id')::uuid,(saved->>'id')::uuid)->>'status'='succeeded';
 -- Simulate the following bounded collection under the same watch. Its agent can
 -- see the earlier draft and withdraw it before the complete history is published.
 INSERT INTO studio.studio_jobs(location_id,kind,status,execution_target,device_id,payload,result,created_by_clerk_user_id,finished_at)
 VALUES(loc,'studio.knowledge_repository','succeeded','device',(fixture->>'device')::uuid,collection->'payload',
   '{"turns":[],"positions":{},"more":false,"redactions":0}',actor,clock_timestamp()) RETURNING jsonb_build_object('id',id) INTO collection;
 source_text:='The 3°C decision was withdrawn before it took effect.';
 saved:=studio.studio_save_knowledge_watch_evidence(loc,watch,token,host_lease,'conversation:later',
   encode(sha256(convert_to(source_text,'UTF8')),'hex'),'Frost alerts, later',jsonb_build_object(
   'description',source_text,'importEvidence','{"sourceType":"agent_conversations"}'::jsonb),false);
 queued:=studio.studio_queue_knowledge_thread_agent(loc,watch,token,host_lease,(collection->>'id')::uuid,(saved->>'id')::uuid);
 claim:=studio.studio_knowledge_agent_device_command(auth,'substo','claim',
   '{"workerId":"kb-thread-fixture","limit":1,"leaseSeconds":90,"knowledgeAgentReady":true}')->0;
 ASSERT claim->>'id'=queued->>'id';
 body:=jsonb_build_object('workerId','kb-thread-fixture','jobId',claim->'id','leaseToken',claim->'lease_token',
   'capability',claim#>'{payload,capability}');
 response:=studio.studio_knowledge_agent_device_command(auth,'substo','knowledge_agent_tool',body||'{"tool":"read_thread","input":{}}');
 ASSERT response->'earlierProposals' @> jsonb_build_array(jsonb_build_object('id',proposal));
 response:=studio.studio_knowledge_agent_device_command(auth,'substo','knowledge_agent_tool',
   body||jsonb_build_object('tool','complete_intake','input',jsonb_build_object('processedPartIds',
     jsonb_build_array(response#>'{parts,0,partId}'),'proposalIds','[]'::jsonb,
     'skipReason','The later conversation withdraws the proposed change.',
     'supersededProposalIds',jsonb_build_array(proposal))));
 ASSERT response->>'proposalCount'='0';
 body:=body||jsonb_build_object('result',jsonb_build_object('capability',body->'capability','provider','codex','model','native-default',
   'knowledgeAgent',true,'usage','{"input":0,"cached":0,"output":0}'::jsonb,'wallMs',0));
 ASSERT studio.studio_knowledge_agent_device_command(auth,'substo','complete',body)='true';
 ASSERT (SELECT status='superseded' FROM studio.studio_knowledge_updates WHERE id=proposal);
 PERFORM studio.studio_record_knowledge_watch_check(loc,watch,token,host_lease,repeat('b',64),NULL,'',jsonb_build_array(jsonb_build_object(repeat('b',32),42)));
 ASSERT (SELECT status='proposed' FROM studio.studio_knowledge_updates WHERE id=linked);
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_takeaway_links WHERE location_id=loc);
 ASSERT studio.studio_apply_knowledge_update(loc,'substo',actor,gen_random_uuid(),linked,'owner','{}')->>'status'='applied';
 ASSERT EXISTS (SELECT 1 FROM studio.studio_knowledge_takeaway_links WHERE location_id=loc AND to_id=related);
 ASSERT (SELECT NOT enabled AND target#>>ARRAY['_watch','threadPositions',repeat('b',32)]='42' FROM studio.studio_knowledge_watches WHERE id=watch);
 -- Small Codex defaults are resolved only when the device advertises support and
 -- the operator has left the admitted model unset.
 UPDATE studio.studio_devices SET report=report||'{"knowledgeReadingLevelsVersion":3,"knowledgeTakeawayModelVersion":1,"textRouteVersion":1}'
   WHERE id=(fixture->>'device')::uuid;
 UPDATE studio.studio_devices SET report=jsonb_set(report,'{codex,models}','["gpt-6-luna","gpt-6.2-sol"]')
   WHERE id=(fixture->>'device')::uuid;
 queued:=studio.studio_queue_reading_levels(loc,'substo',actor,gen_random_uuid(),'takeaway',(fixture->>'takeaway')::uuid,
   '{"candidates":[{"kind":"device_codex"}]}',false);
 ASSERT (SELECT payload->>'model'='gpt-6-luna' AND payload#>>'{snapshot,cascade,step}'='levels'
   FROM studio.studio_jobs WHERE id=(queued->>'jobId')::uuid),queued::text;
 queued:=studio.studio_queue_reading_levels(loc,'substo',actor,gen_random_uuid(),'takeaway',related,
   '{"candidates":[{"kind":"device_codex","model":"gpt-6.2-sol"}]}',false);
 ASSERT (SELECT payload->>'model'='gpt-6.2-sol' FROM studio.studio_jobs WHERE id=(queued->>'jobId')::uuid),queued::text;

END $$;
