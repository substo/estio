DO $$
DECLARE loc text:='conversation-learning-fixture'; actor text:='conversation-fixture-owner';
 subject uuid; topic uuid; watch uuid; code_watch uuid; scoped uuid:=gen_random_uuid(); token uuid; collection uuid;
 lease uuid:=gen_random_uuid(); job uuid; first jsonb; second jsonb;
 checksum text:=repeat('a',64); baseline jsonb; payload jsonb;
 device uuid; secret text:=encode(sha256(convert_to('conversation-learning-fixture-device','UTF8')),'hex');
 fixture_report jsonb:='{"handlers":["studio.knowledge_repository"],"knowledgeRepositoryVersion":1,"knowledgeRepositoryReady":true,"knowledgeConversationsVersion":1,"knowledgeLocalProjectVersion":1,"knowledgeConversationLearningVersion":1,"knowledgeConversationCheckouts":["/fixture/estio"]}';
BEGIN
 PERFORM studio.studio_create_substo_location(loc,'Conversation Learning',actor);
 subject:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Substo','product',ARRAY['feature'])->>'topicId')::uuid;
 topic:=(studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,subject,'Knowledge reviews')->>'topicId')::uuid;
 device:=pg_temp.pair_route_device(loc,actor,'FWDCTAAA',secret,fixture_report);
 UPDATE studio.studio_devices d SET report=fixture_report WHERE d.id=device;
 watch:=(studio.studio_knowledge_watch_command(loc,'substo',actor,gen_random_uuid(),'create',jsonb_build_object(
   'sourceType','agent_conversations','subjectId',subject,'authority','internal','cadenceHours',24,'trustAutoApply',true,
   'target','{"repoPath":"/fixture/estio","agents":["t3_code"],"backfillDays":"all"}'::jsonb))->>'id')::uuid;
 UPDATE studio.studio_knowledge_watches SET enabled=false WHERE location_id=loc AND id=watch;
 INSERT INTO studio.studio_knowledge_watches(location_id,subject_id,source_type,enabled,authority,cadence_hours,target)
 VALUES(loc,subject,'code_changes',true,'internal',24,'{}') RETURNING id INTO code_watch;
 baseline:=jsonb_build_object('cutoff','2026-12-04T10:00:00.000Z','positions',jsonb_build_object(repeat('b',32),42));
 first:=studio.studio_enable_substo_conversation_learning(watch,loc,baseline,repeat('c',40));
 second:=studio.studio_enable_substo_conversation_learning(watch,loc,'null',repeat('c',40));
 ASSERT first->>'queued'='true' AND second->>'queued'='false' AND second->>'positions'='1';
 ASSERT (SELECT enabled AND NOT trust_auto_apply AND target#>'{_watch,frontier,0}'=baseline->'positions'
   FROM studio.studio_knowledge_watches WHERE location_id=loc AND id=watch);
 ASSERT NOT (SELECT enabled FROM studio.studio_knowledge_watches WHERE location_id=loc AND id=code_watch);

 SELECT (target#>>'{_watch,token}')::uuid INTO token FROM studio.studio_knowledge_watches WHERE location_id=loc AND id=watch;
 UPDATE studio.studio_jobs SET status='running',lease_token=lease,lease_owner='fixture-host',lease_expires_at=clock_timestamp()+interval '10 minutes'
 WHERE location_id=loc AND idempotency_key='knowledge-watch:'||token;
 payload:=studio.studio_knowledge_watch_companion_job(loc,watch,token,lease,NULL,NULL)->'payload';
 ASSERT payload->>'since'=baseline->>'cutoff' AND payload->'positions'=baseline->'positions';
 ASSERT payload->>'conversationIndex'='true';
 ASSERT studio.studio_wake_conversation_learning(repeat('d',40))=0,'An active watch must keep its lease';
 PERFORM studio.studio_record_knowledge_watch_check(loc,watch,token,lease,checksum,NULL,'',NULL);
 ASSERT studio.studio_wake_conversation_learning(repeat('d',40))=1;
 ASSERT studio.studio_wake_conversation_learning(repeat('d',40))=0;

 ASSERT studio.studio_request_conversation_learning(loc,'substo',actor,subject,scoped,topic,NULL)=scoped;
 ASSERT studio.studio_request_conversation_learning(loc,'substo',actor,subject,scoped,topic,NULL)=scoped;
 SELECT (target#>>'{_watch,token}')::uuid INTO token FROM studio.studio_knowledge_watches WHERE location_id=loc AND id=scoped;
 UPDATE studio.studio_jobs SET status='running',lease_token=lease,lease_owner='fixture-host',lease_expires_at=clock_timestamp()+interval '10 minutes'
 WHERE location_id=loc AND idempotency_key='knowledge-watch:'||token RETURNING id INTO job;
 payload:=studio.studio_knowledge_watch_companion_job(loc,scoped,token,lease,NULL,NULL)->'payload';
 ASSERT payload#>>'{conversationLearning,topicId}'=topic::text AND payload#>>'{conversationLearning,terms,0}'='Knowledge reviews';
 ASSERT payload->>'conversationIndex'='false';
 PERFORM studio.studio_record_knowledge_watch_check(loc,scoped,token,lease,checksum,NULL,'',jsonb_build_array(baseline->'positions'));
 ASSERT NOT (SELECT enabled FROM studio.studio_knowledge_watches WHERE location_id=loc AND id=scoped);
 scoped:=gen_random_uuid();
 PERFORM studio.studio_request_conversation_learning(loc,'substo',actor,subject,scoped,topic,NULL);
 ASSERT (SELECT target#>'{_watch,frontier,0}'=baseline->'positions' FROM studio.studio_knowledge_watches WHERE location_id=loc AND id=scoped);

 -- A pinned thread uses the ref-only Mac contract; the server keeps its explicit topic target.
 UPDATE studio.studio_knowledge_watches SET target=jsonb_set(target,'{_learning}',
   jsonb_build_object('kind','thread','ref','Fixture title','topicId',topic)) WHERE location_id=loc AND id=scoped;
 SELECT (target#>>'{_watch,token}')::uuid INTO token FROM studio.studio_knowledge_watches WHERE location_id=loc AND id=scoped;
 UPDATE studio.studio_jobs SET status='running',lease_token=lease,lease_owner='fixture-host',lease_expires_at=clock_timestamp()+interval '10 minutes'
 WHERE location_id=loc AND idempotency_key='knowledge-watch:'||token;
 payload:=studio.studio_knowledge_watch_companion_job(loc,scoped,token,lease,NULL,NULL)->'payload';
 ASSERT payload->'conversationLearning'='{"kind":"thread","ref":"Fixture title"}'::jsonb;
 ASSERT payload->'positions'='{}'::jsonb, 'Topic and automatic frontiers cannot feed explicit learning';
 ASSERT (SELECT target#>>'{_learning,topicId}'=topic::text FROM studio.studio_knowledge_watches WHERE location_id=loc AND id=scoped);

 ASSERT NOT has_function_privilege('authenticated','studio.studio_request_conversation_learning(text,text,text,uuid,uuid,uuid,text)','execute');
 BEGIN
   PERFORM studio.studio_request_conversation_learning(loc,'substo',actor,subject,gen_random_uuid(),NULL,'private fixture');
   RAISE EXCEPTION 'Thread read without matching chat turn';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END $$;
