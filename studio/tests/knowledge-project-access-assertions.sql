BEGIN;
CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$ SELECT current_setting('fixture.phase5_legacy',true) IS DISTINCT FROM 'yes' $$;

DO $$
DECLARE loc text:='kv2-project-sql'; actor text:='kv2-project-owner'; token text:=encode(sha256(uuid_send(gen_random_uuid())),'hex');
  fixture jsonb; device uuid; subject uuid; src uuid; start_job jsonb; claimed jsonb; lease jsonb; admission jsonb;
  result jsonb; tool_name text; part uuid; proposal uuid; request uuid:=gen_random_uuid(); version bigint; commit text:=repeat('a',40);
  fixture_record uuid:=gen_random_uuid(); library_job uuid;
  root text:='/fixture/one/orchard'; key text:='app/alerts';
  policy jsonb:='{"root":"/fixture/one/orchard","ref":"refs/heads/main","include":["app"],"exclude":["app/internal"],"localOnly":false,"providers":["codex"],"preferences":"","conversationProviders":[],"conversationRoots":[]}';
  claim jsonb:='{"workerId":"project-fixture","limit":1,"leaseSeconds":90,"knowledgeAgentReady":true}';
BEGIN
 PERFORM set_config('fixture.phase5_legacy','yes',true);
 fixture:=public.test_knowledge_agent_fixture(loc,actor,'codex',token,'KVKPRJ99');
 PERFORM set_config('fixture.phase5_legacy','no',true);
 device:=(fixture->>'device')::uuid; subject:=(fixture->>'subject')::uuid;
 UPDATE studio.studio_devices SET seen_at=statement_timestamp(),report=report||jsonb_build_object(
   'knowledgeConversationCheckouts',jsonb_build_array(root,'/fixture/two/orchard')) WHERE id=device;
 ASSERT studio.studio_start_knowledge_learn_project(loc,'substo',actor,request,subject,policy,device)->>'outcome'='unavailable';
 UPDATE studio.studio_devices SET report=report||jsonb_build_object('knowledgeProjectAccessVersion',1,'knowledgeAgentBudgetVersion',1,'knowledgeAgentConversationVersion',1,'knowledgeProjectRoots',
   jsonb_build_object(root,repeat('a',64),'/fixture/two/orchard',repeat('b',64))) WHERE id=device;
 ASSERT studio.studio_start_knowledge_learn_project(loc,'substo',actor,request,subject,policy,gen_random_uuid())->>'outcome'='unavailable';
 ASSERT studio.studio_start_knowledge_learn_project(loc,'substo',actor,request,subject,
   jsonb_set(policy,'{root}','"/fixture/elsewhere/orchard"'),device)->>'outcome'='unavailable';
 start_job:=studio.studio_start_knowledge_learn_project(loc,'substo',actor,request,subject,policy,device);
 ASSERT start_job->>'outcome'='queued',start_job::text;
 ASSERT studio.studio_start_knowledge_learn_project(loc,'substo',actor,request,subject,policy,device)->>'jobId'=start_job->>'jobId';
 ASSERT studio.studio_knowledge_agent_device_command(token,'substo','claim',claim)='[]','A stale companion claimed a Knowledge agent job';
 admission:=claim||'{"knowledgeProjectAccessVersion":1}';
 claimed:=studio.studio_knowledge_agent_device_command(token,'substo','claim',admission)->0;
 ASSERT claimed->>'id'=start_job->>'jobId',claimed::text;
 ASSERT claimed#>>'{payload,projectAccess,policy,root}'=root;
 src:=(claimed#>>'{payload,projectAccess,id}')::uuid;
 lease:=jsonb_build_object('workerId','project-fixture','jobId',claimed->'id','leaseToken',claimed->'lease_token','capability',claimed#>'{payload,capability}');
 BEGIN
   PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||'{"tool":"read_project_map","input":{}}');
   RAISE EXCEPTION 'A map read before the snapshot was bound';
 EXCEPTION WHEN SQLSTATE 'KA004' THEN NULL; END;
 UPDATE studio.studio_jobs SET route=route-'knowledgeProjectAccessVersion' WHERE id=(claimed->>'id')::uuid;
 BEGIN
   PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||'{"tool":"project_access","input":{}}');
   RAISE EXCEPTION 'A legacy lease retained project access';
 EXCEPTION WHEN SQLSTATE 'KA008' THEN NULL; END;
 ASSERT studio.studio_knowledge_agent_device_command(token,'substo','complete',lease||'{"result":{}}')='false';
 UPDATE studio.studio_jobs SET route=claimed->'route' WHERE id=(claimed->>'id')::uuid;
 result:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||
   jsonb_build_object('tool','project_access','input',jsonb_build_object('commit',commit)));
 ASSERT result->'grant'=claimed#>'{payload,projectAccess}' AND result->>'commit'=commit;
 BEGIN
   PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',
     lease||jsonb_build_object('leaseToken',gen_random_uuid(),'tool','project_access','input','{}'::jsonb));
   RAISE EXCEPTION 'A mismatched lease obtained project access';
 EXCEPTION WHEN SQLSTATE 'KA008' THEN NULL; END;
 UPDATE studio.studio_jobs SET payload=jsonb_set(payload,'{projectAccess,subjectId}',to_jsonb(gen_random_uuid())) WHERE id=(claimed->>'id')::uuid;
 BEGIN
   PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||'{"tool":"project_access","input":{}}');
   RAISE EXCEPTION 'A mismatched subject obtained project access';
 EXCEPTION WHEN SQLSTATE 'KA008' THEN NULL; END;
 UPDATE studio.studio_jobs SET payload=payload||jsonb_build_object('projectAccess',claimed#>'{payload,projectAccess}') WHERE id=(claimed->>'id')::uuid;
 BEGIN
   PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||
     jsonb_build_object('tool','project_access','input',jsonb_build_object('commit',repeat('b',40))));
   RAISE EXCEPTION 'A lease changed its snapshot';
 EXCEPTION WHEN SQLSTATE 'KA008' THEN NULL; END;
 result:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||
   jsonb_build_object('tool','read_source_chunk','input',jsonb_build_object('sourceRevisionId',claimed#>'{payload,sourceRevisionId}')));
 part:=(result->>'partId')::uuid;
 SELECT studio.studio_knowledge_agent_topic_version(t) INTO version FROM studio.studio_knowledge_topics t WHERE location_id=loc AND id=subject;
 result:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||jsonb_build_object(
   'tool','propose_change','input',jsonb_build_object('requestKey','test-area','operation','create_topic','targetTopicId',subject,
   'baseVersions',jsonb_build_object(subject,version),'structure',jsonb_build_object('name','Alerts'),'reason','The fixture has alerts.',
   'evidenceRefs',jsonb_build_array(jsonb_build_object('codePath','app/alerts/page.ts','from',3,'to',3,'blob',repeat('d',40),'quote','const alerts = true;')))));
 proposal:=(result->>'proposalId')::uuid;
 ASSERT proposal IS NOT NULL AND EXISTS (SELECT FROM studio.studio_knowledge_excerpts x
   WHERE x.location_id=loc AND x.source_id=src AND x.position->>'commit'=commit AND x.position->>'blob'=repeat('d',40)
     AND x.position->>'line_start'='3' AND x.content='const alerts = true;');
 UPDATE studio.studio_knowledge_subject_sources SET cursor='{"topicFixture":{"position":8}}' WHERE location_id=loc AND id=src;
 result:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||
   jsonb_build_object('tool','save_project_progress','input',jsonb_build_object('commit',commit,'areas',jsonb_build_object(key,repeat('e',16)))));
 ASSERT result->>'staged'='1' AND (SELECT cursor->'areas' IS NULL FROM studio.studio_knowledge_subject_sources WHERE location_id=loc AND id=src);
 result:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||jsonb_build_object(
   'tool','complete_intake','input',jsonb_build_object('processedPartIds',jsonb_build_array(part),'proposalIds',jsonb_build_array(proposal),'skipReason','Processed fixture.')));
 ASSERT result->>'completeRequested'='true',result::text;
 lease:=lease||jsonb_build_object('result',jsonb_build_object('knowledgeAgent',true,'capability',lease->'capability',
   'provider','codex','model','native-default','usage','null'::jsonb,'wallMs',1,'reply','Completed the fixture.'));
 UPDATE studio.studio_devices SET desired_config='{"knowledgeRepositories":["/fixture/two/orchard"]}' WHERE id=device;
 BEGIN
   PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||'{"tool":"project_access","input":{}}');
   RAISE EXCEPTION 'A live lease read a removed root';
 EXCEPTION WHEN SQLSTATE 'KA008' THEN NULL; END;
 ASSERT studio.studio_knowledge_agent_device_command(token,'substo','complete',lease)='false';
 ASSERT (SELECT cursor->'areas' IS NULL FROM studio.studio_knowledge_subject_sources WHERE location_id=loc AND id=src);
 UPDATE studio.studio_devices SET desired_config='{"knowledgeRepositories":["/fixture/one/orchard"]}' WHERE id=device;
 ASSERT studio.studio_knowledge_agent_device_command(token,'substo','complete',lease)='true';
 ASSERT studio.studio_read_knowledge_answer(loc,'substo',actor,(claimed->>'id')::uuid)->>'provider'='codex';
 ASSERT (SELECT cursor#>>'{areas,app/alerts,fingerprint}'=repeat('e',16) AND cursor->>'commit'=commit AND cursor#>>'{topicFixture,position}'='8'
   FROM studio.studio_knowledge_subject_sources WHERE location_id=loc AND id=src);

 UPDATE studio.studio_devices SET desired_config='{"knowledgeRepositories":["/fixture/one/orchard","/fixture/two/orchard"]}' WHERE id=device;
 result:=studio.studio_start_knowledge_learn_project(loc,'substo',actor,gen_random_uuid(),subject,
   jsonb_set(jsonb_set(policy,'{root}','"/fixture/two/orchard"'),'{localOnly}','true'),device);
 ASSERT result->>'outcome'='local_only' AND NOT result ? 'jobId';
 ASSERT (SELECT count(*)=2 FROM studio.studio_knowledge_subject_sources WHERE location_id=loc AND subject_id=subject AND kind='local_project');

 PERFORM studio.studio_save_record(loc,fixture_record,'reference','Stored instructions',
   '{"description":"A fixture Library intake cannot access the Mac."}',0,actor);
 result:=studio.studio_request_import_knowledge(loc,'substo',actor,fixture_record,NULL,subject);
 ASSERT result->>'state'='started',result::text;
 SELECT body_job_id INTO STRICT library_job FROM studio.studio_knowledge_imports WHERE (location_id,studio_knowledge_imports.record_id)=(loc,fixture_record);
 claimed:=studio.studio_priority_device_command(token,'substo','claim',admission)->0;
 ASSERT (claimed->>'id')::uuid=library_job;
 lease:=jsonb_build_object('workerId','project-fixture','jobId',claimed->'id','leaseToken',claimed->'lease_token','capability',claimed#>'{payload,capability}');
 FOREACH tool_name IN ARRAY ARRAY['project_access','read_code','read_project_map','save_project_progress'] LOOP
   BEGIN
     PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||
       jsonb_build_object('tool',tool_name,'input','{}'::jsonb));
     RAISE EXCEPTION 'An unbound job obtained project access through %',tool_name;
   EXCEPTION WHEN SQLSTATE 'KA004' THEN NULL; END;
 END LOOP;
END $$;
ROLLBACK;
