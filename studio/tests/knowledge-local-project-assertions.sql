DO $$
DECLARE loc text:='local-project'; actor text:='local-project-owner'; mac uuid; subject uuid; watch uuid; token uuid; host_lease uuid:=gen_random_uuid();
 secret text:=repeat('1b',32); fingerprint text:=repeat('a',64); user_quote text:='Keep the review queue on the subject.';
 rep jsonb:='{"handlers":["studio.knowledge_repository"],"knowledgeRepositoryVersion":1,"knowledgeRepositoryReady":true,"knowledgeConversationsVersion":1,"knowledgeLocalProjectVersion":1,"knowledgeConversationCheckouts":["/Users/owner/project"]}';
 turns jsonb; ctx jsonb:='{"subject":"Product","topics":[],"current":[]}'; collection uuid; evidence uuid; extraction uuid; compare uuid;
 response jsonb; claim jsonb; result jsonb; candidate jsonb; route jsonb; claim_body jsonb:='{"workerId":"kb-pilot","leaseSeconds":90,"knowledgeRepositoryReady":true}';
BEGIN
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_watches WHERE source_type='code_changes' AND enabled);
 ASSERT NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='studio_mark_stale_feature_cards');
 PERFORM studio.studio_create_substo_location(loc,'Local project',actor);
 mac:=pg_temp.pair_route_device(loc,actor,'PRJCTAAA',secret,rep);
 UPDATE studio.studio_devices SET report=rep,allowed_kinds=array_append(allowed_kinds,'studio.text_run'),seen_at=clock_timestamp() WHERE id=mac;
 subject:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Product','product',ARRAY['feature'])->>'topicId')::uuid;
 watch:=(studio.studio_knowledge_watch_command(loc,'substo',actor,gen_random_uuid(),'create',jsonb_build_object(
   'sourceType','agent_conversations','subjectId',subject,'authority','internal','cadenceHours',24,'trustAutoApply',true,
   'target','{"repoPath":"/Users/owner/project","agents":["t3_code"],"backfillDays":"all","branch":"main","includeCommits":false}'::jsonb))->>'id')::uuid;
 ASSERT (SELECT count(*)=1 FROM studio.studio_knowledge_watches WHERE location_id=loc AND subject_id=subject);
 PERFORM studio.studio_knowledge_watch_command(loc,'substo',actor,gen_random_uuid(),'run',jsonb_build_object('id',watch,'subjectId',subject));
 SELECT (target#>>'{_watch,token}')::uuid INTO STRICT token FROM studio.studio_knowledge_watches WHERE id=watch;
 UPDATE studio.studio_jobs SET status='running',lease_token=host_lease,lease_owner='knowledge-host',lease_expires_at=clock_timestamp()+interval '10 minutes'
 WHERE location_id=loc AND idempotency_key='knowledge-watch:'||token;
 UPDATE studio.studio_devices SET report=rep-'knowledgeLocalProjectVersion' WHERE id=mac;
 BEGIN
   PERFORM studio.studio_knowledge_watch_companion_job(loc,watch,token,host_lease,NULL,NULL);
   RAISE EXCEPTION 'Old companion should not collect phase 16';
 EXCEPTION WHEN SQLSTATE 'KW004' THEN NULL; END;
 UPDATE studio.studio_devices SET report=rep WHERE id=mac;
 collection:=(studio.studio_knowledge_watch_companion_job(loc,watch,token,host_lease,NULL,NULL)->>'id')::uuid;
 claim:=studio.studio_knowledge_repository_device_command(secret,'substo','claim',claim_body)->0;
 ASSERT claim->>'id'=collection::text;
 turns:=jsonb_build_array(jsonb_build_object('agent','t3_code','conversation',repeat('c',32),'role','user','text',user_quote,'timestamp','2026-12-03T10:00:00.000Z'));
 ASSERT studio.studio_knowledge_repository_device_command(secret,'substo','complete',jsonb_build_object(
   'jobId',collection,'workerId','kb-pilot','leaseToken',claim->>'lease_token','result',jsonb_build_object('turns',turns,'positions','{}'::jsonb,'redactions',0,'more',false)))='true';
 evidence:=(studio.studio_save_knowledge_watch_evidence(loc,watch,token,host_lease,'conversation:test',fingerprint,'Coding conversation',
   jsonb_build_object('description',user_quote),false)->>'id')::uuid;
 route:=jsonb_build_object('candidates',jsonb_build_array(jsonb_build_object('kind','device_codex','deviceId',mac,'model','gpt-5.5')));
 BEGIN
   PERFORM studio.studio_knowledge_local_project_job(loc,watch,token,host_lease,collection,evidence,NULL,fingerprint,turns,ctx,
     '{"candidates":[{"kind":"openai_key","model":"test"}]}');
   RAISE EXCEPTION 'Local project accepted paid route';
 EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
 ASSERT studio.studio_knowledge_local_project_job(loc,watch,token,gen_random_uuid(),collection,evidence,NULL,fingerprint,turns,ctx,route) IS NULL;
 response:=studio.studio_knowledge_local_project_job(loc,watch,token,host_lease,collection,evidence,NULL,fingerprint,turns,ctx,route);
 extraction:=(response->>'id')::uuid;
 ASSERT extraction IS NOT NULL AND response->>'status'='queued';
 claim:=studio.studio_knowledge_repository_device_command(secret,'substo','claim',claim_body)->0;
 ASSERT claim->>'id'=extraction::text;
 candidate:=jsonb_build_object('action','add','kind','decision','topic',jsonb_build_array('Knowledge Base','Updates'),
   'statement','Keep the review queue on the subject.','lens','change','targetId',NULL,'targetVersion',NULL,'message',0,'quote',user_quote,
   'code',NULL,'reason','The owner chose this placement.','conversation',repeat('c',32),'timestamp','2026-12-03T10:00:00.000Z','speaker','user');
 result:=jsonb_build_object('knowledgeLocalProject',true,'items',jsonb_build_array(candidate),'commit',repeat('d',40),'provider','codex','model','gpt-5.5');
 ASSERT studio.studio_knowledge_repository_device_command(secret,'substo','complete',jsonb_build_object(
   'jobId',extraction,'workerId','kb-pilot','leaseToken',claim->>'lease_token','result',result))='true';
 compare:=(studio.studio_knowledge_local_project_job(loc,watch,token,host_lease,collection,evidence,extraction,fingerprint,NULL,ctx,route)->>'id')::uuid;
 claim:=studio.studio_knowledge_repository_device_command(secret,'substo','claim',claim_body)->0;
 ASSERT claim->>'id'=compare::text;
 ASSERT studio.studio_knowledge_repository_device_command(secret,'substo','complete',jsonb_build_object(
   'jobId',compare,'workerId','kb-pilot','leaseToken',claim->>'lease_token','result',result))='true';
 ASSERT studio.studio_save_knowledge_local_project(loc,watch,token,host_lease,compare);
 ASSERT studio.studio_save_knowledge_local_project(loc,watch,token,host_lease,compare);
 ASSERT (SELECT count(*)=1 AND bool_and(status='auto_applied') FROM studio.studio_knowledge_updates WHERE location_id=loc AND subject_id=subject);
 ASSERT (studio.studio_search_knowledge(loc,'review queue',subject,NULL)#>>'{takeaways,0,statement}')='Keep the review queue on the subject.';
 PERFORM studio.studio_knowledge_watch_command(loc,'substo',actor,gen_random_uuid(),'enable',jsonb_build_object('id',watch,'subjectId',subject,'enabled',false));
 ASSERT NOT studio.studio_save_knowledge_local_project(loc,watch,token,host_lease,compare);
 ASSERT NOT has_function_privilege('authenticated','studio.studio_save_knowledge_local_project(text,uuid,uuid,uuid,uuid)','EXECUTE');
END $$;
