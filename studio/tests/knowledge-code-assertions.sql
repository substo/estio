DO $$
DECLARE loc text:='living-code'; owner text:='living-code-owner'; app text:='substo';
 rep jsonb:='{"handlers":["studio.knowledge_repository"],"knowledgeRepositoryVersion":1,"knowledgeRepositoryReady":true,"knowledgeCodeVersion":1,"knowledgeConversationCheckouts":["/Users/owner/Projects/Estio"]}';
 device uuid; subject uuid; watch uuid; input jsonb; token uuid; lease uuid; device_lease uuid; device_job uuid; record_id uuid;
 req uuid:=gen_random_uuid(); insight uuid:=gen_random_uuid(); sc text:=repeat('a',40);
 feature_key text:='page:/studio/knowledge'; tool jsonb; agent_snap jsonb; bump integer; feature jsonb; batch jsonb; anchors jsonb; completion jsonb;
BEGIN
 PERFORM studio.studio_create_substo_location(loc,'Living code',owner);
 device:=pg_temp.pair_route_device(loc,owner,'CKDEDEVQ',repeat('9c',32),rep);
 UPDATE studio.studio_devices SET report=rep,seen_at=clock_timestamp() WHERE id=device;
 subject:=(studio.studio_create_knowledge_subject(loc,app,owner,gen_random_uuid(),'Substo','product',ARRAY['feature'])->>'topicId')::uuid;
 input:=jsonb_build_object('sourceType','code_changes','subjectId',subject,'authority','internal','cadenceHours',24,
   'target','{"repoPath":"/Users/owner/Projects/Estio","ref":"release/studio-go-live","backfill":"all"}'::jsonb);
 BEGIN
   PERFORM studio.studio_knowledge_watch_command(loc,app,owner,gen_random_uuid(),'create',jsonb_set(input,'{target,repoPath}','"/tmp/other"'));
   RAISE EXCEPTION 'Unapproved checkout accepted';
 EXCEPTION WHEN SQLSTATE 'KW006' THEN NULL; END;
 BEGIN
   PERFORM studio.studio_knowledge_watch_command(loc,app,owner,gen_random_uuid(),'create',jsonb_set(input,'{target,ref}','"release/../private"'));
   RAISE EXCEPTION 'Invalid ref accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 watch:=(studio.studio_knowledge_watch_command(loc,app,owner,req,'create',input)->>'id')::uuid;
 ASSERT (studio.studio_knowledge_watch_command(loc,app,owner,req,'create',input)->>'id')::uuid=watch;
 ASSERT (SELECT NOT trust_auto_apply FROM studio.studio_knowledge_watches WHERE location_id=loc AND id=watch);
 input:=jsonb_build_object('id',watch,'subjectId',subject);
 ASSERT NOT has_function_privilege('authenticated','studio.studio_record_knowledge_code_batch(text,uuid,uuid,uuid,uuid)','EXECUTE');

 FOR bump IN 1..4 LOOP
   sc:=repeat(chr(96+bump),40);
   PERFORM studio.studio_knowledge_watch_command(loc,app,owner,gen_random_uuid(),CASE WHEN bump=4 THEN 'quick_test' ELSE 'run' END,input);
   SELECT (target#>>'{_watch,token}')::uuid INTO STRICT token FROM studio.studio_knowledge_watches WHERE id=watch;
   lease:=gen_random_uuid();
   UPDATE studio.studio_jobs SET status='running',lease_token=lease,lease_owner='code-hosted',lease_expires_at=clock_timestamp()+interval '10 minutes'
     WHERE location_id=loc AND idempotency_key='knowledge-watch:'||token;
   device_job:=(studio.studio_knowledge_watch_companion_job(loc,watch,token,lease,NULL,NULL)->>'id')::uuid;
   ASSERT device_job IS NOT NULL;
   ASSERT (SELECT payload->>'sourceType'='code_changes' AND payload->>'ref'='release/studio-go-live' FROM studio.studio_jobs WHERE id=device_job);
   completion:=studio.studio_knowledge_repository_device_command(repeat('9c',32),app,'claim',
     '{"workerId":"living-code-device","leaseSeconds":90,"knowledgeRepositoryReady":true}');
   ASSERT (completion#>>'{0,id}')::uuid=device_job, coalesce(completion::text,'null');
   device_lease:=(completion#>>'{0,lease_token}')::uuid;
   anchors:=jsonb_build_array(jsonb_build_object('path','app/studio/knowledge/page.tsx','blob',repeat(CASE WHEN bump=2 THEN 'a' ELSE 'b' END,40),'from',1,'to',8));
   feature:='{"actions":[],"apis":[],"functions":[],"history":[],"jobs":[],"open":[],"kind":"page","title":"Knowledge"}'::jsonb
     ||jsonb_build_object('key',feature_key,'route','/studio/knowledge','files',anchors);
   batch:=jsonb_build_object('codeChanges',true,'commit',sc,'committedAt','2026-12-01T10:00:00Z',
     'ref','release/studio-go-live','features',jsonb_build_array(feature),'history',null,'removed','[]'::jsonb,
     'changes',jsonb_build_array(jsonb_build_object('sha',sc,'at','2026-12-01T10:00:00Z','subject','Fixture change')),'more',false);
   ASSERT studio.studio_knowledge_repository_device_command(repeat('9c',32),app,'complete',
     jsonb_build_object('jobId',device_job,'workerId','living-code-device','leaseToken',device_lease,'result',batch))='true'::jsonb;
   ASSERT NOT studio.studio_record_knowledge_code_batch(loc,watch,token,gen_random_uuid(),device_job);
   ASSERT studio.studio_record_knowledge_code_batch(loc,watch,token,lease,device_job);
   ASSERT (SELECT change->>'subject'='Fixture change' FROM studio.studio_knowledge_code_commits WHERE location_id=loc AND commit_sha=sc);
   IF bump=1 THEN
     record_id:=(studio.studio_save_knowledge_watch_evidence(loc,watch,token,lease,'code:fixture',repeat('a',64),'Page fixture',
       jsonb_build_object('description','The Knowledge page uses Studio actions.',
         'importEvidence',jsonb_build_object('sourceType','code_changes','code',
           jsonb_build_object('key',feature_key,'commit',sc,'committedAt','2026-12-01T10:00:00Z','anchors',anchors))),false)->>'id')::uuid;
     INSERT INTO studio.studio_knowledge_sources(location_id,id,payload,total_units,covered_units) VALUES(loc,record_id,'{}',1,1);
     INSERT INTO studio.studio_knowledge_insights(location_id,id,source_id,topic_id,status,statement,payload,lens,authority)
       VALUES(loc,insight,record_id,subject,'approved','The Knowledge page uses Studio actions.','{}','feature','internal');
     INSERT INTO studio.studio_knowledge_evidence(location_id,id,insight_id,source_id,payload,authority)
       VALUES(loc,gen_random_uuid(),insight,record_id,'{"quote":"The Knowledge page uses Studio actions."}','internal');
     ASSERT (SELECT state='verified' AND commit_sha=sc FROM studio.studio_knowledge_code_freshness WHERE insight_id=insight);
   ELSIF bump=2 THEN
     ASSERT (SELECT state='stale' AND commit_sha=repeat('a',40) FROM studio.studio_knowledge_code_freshness WHERE insight_id=insight);
     ASSERT NOT studio.studio_knowledge_code_current(loc,insight);
     BEGIN
       INSERT INTO studio.studio_knowledge_evidence(location_id,id,insight_id,source_id,payload,authority)
         VALUES(loc,gen_random_uuid(),insight,record_id,'{"quote":"Old code"}','internal');
       RAISE EXCEPTION 'Stale approval accepted';
     EXCEPTION WHEN serialization_failure THEN NULL; END;
   ELSIF bump=3 THEN
     ASSERT (SELECT state='verified' AND commit_sha=sc FROM studio.studio_knowledge_code_freshness WHERE insight_id=insight);
     ASSERT studio.studio_knowledge_code_current(loc,insight);
   END IF;
   ASSERT (studio.studio_record_knowledge_watch_check(loc,watch,token,lease,repeat('b',64),NULL,
     CASE WHEN bump<4 THEN sc END,CASE WHEN bump<4 THEN jsonb_build_array('{}'::jsonb,NULL,sc) END)->>'accepted')::boolean;
   ASSERT NOT studio.studio_record_knowledge_code_batch(loc,watch,token,lease,device_job);
   ASSERT studio.studio_complete_job((SELECT id FROM studio.studio_jobs WHERE location_id=loc AND idempotency_key='knowledge-watch:'||token),
     'code-hosted',lease,'{"accepted":true}');
 END LOOP;
 tool:='{"step":"tool","reply":null,"choices":[],"proposals":[],"decisions":[],"plan":[],"research":null,
    "tool":{"name":"read_page_knowledge","route":"/studio/knowledge","query":null,"sourceId":null,"offset":null,
      "stage":null,"skill":null,"subjectId":null,"lens":null,"topicId":null}}';
 agent_snap:='{"mode":"studio_agent","contract":4,"knowledgeConsumerVersion":1,"pageKnowledgeVersion":1}';
 PERFORM studio.studio_validate_text_run_result('script_brief',tool,agent_snap);
 BEGIN
   PERFORM studio.studio_validate_text_run_result('script_brief',jsonb_set(tool,'{tool,route}','"https://other.invalid/private"'),agent_snap);
   RAISE EXCEPTION 'Invalid page route accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 ASSERT (SELECT target#>>'{_watch,frontier,2}'=repeat('c',40) AND target#>>'{_watch,quickTest}' IS NULL
   FROM studio.studio_knowledge_watches WHERE id=watch);
END $$;
