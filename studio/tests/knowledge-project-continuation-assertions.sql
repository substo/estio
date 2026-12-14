BEGIN;
CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$ SELECT current_setting('fixture.phase5_legacy',true) IS DISTINCT FROM 'yes' $$;

DO $$
DECLARE loc text:='kv2-project-continuation'; actor text:='kv2-continuation-owner';
  token text:=encode(sha256(convert_to('fixture-project-continuation-token','UTF8')),'hex');
  fixture jsonb; device uuid; subject uuid; src uuid; topic uuid; req uuid; run_id uuid;
  claimed jsonb; lease jsonb; previous_lease jsonb; body jsonb; previous_body jsonb; saved jsonb; mark jsonb; part jsonb;
  pin text:=repeat('a',40); root text:='/fixture/continuation/orchard'; result jsonb;
  policy jsonb:='{"root":"/fixture/continuation/orchard","ref":"refs/heads/main","include":[],"exclude":[],"localOnly":false,"providers":["codex"],"preferences":"","conversationProviders":["t3"],"conversationRoots":["/fixture/.t3"]}';
  admission jsonb:='{"workerId":"continuation-fixture","limit":1,"leaseSeconds":90,"knowledgeAgentReady":true,"knowledgeProjectAccessVersion":1,"knowledgeProjectOverviewVersion":1,"knowledgeProjectTopicVersion":1,"knowledgeProjectContinuationVersion":1}';
  base_mark jsonb:='{"complete":true,"remaining":0,"completed":0,"conversationState":"ready","conversationCount":2,"historyPending":false,"metadataPending":false,"rebuilt":false}';
BEGIN
 PERFORM set_config('fixture.phase5_legacy','yes',true);
 fixture:=public.test_knowledge_agent_fixture(loc,actor,'codex',token,'KVKPRJ99');
 PERFORM set_config('fixture.phase5_legacy','no',true);
 device:=(fixture->>'device')::uuid; subject:=(fixture->>'subject')::uuid;
 PERFORM studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,subject,'Orchard');
 SELECT id INTO STRICT topic FROM studio.studio_knowledge_topics WHERE location_id=loc AND payload->>'name'='Orchard';
 UPDATE studio.studio_devices SET seen_at=statement_timestamp(),report=report||jsonb_build_object(
   'knowledgeConversationCheckouts',jsonb_build_array(root),'knowledgeProjectAccessVersion',1,'knowledgeAgentBudgetVersion',1,
   'knowledgeProjectTopicVersion',1,'knowledgeProjectOverviewVersion',1,'knowledgeProjectContinuationVersion',1,
   'knowledgeProjectRoots',jsonb_build_object(root,repeat('a',64))) WHERE id=device;
 INSERT INTO studio.studio_location_ai_settings(location_id,updated_by_clerk_user_id,knowledge_run_tokens,knowledge_run_seconds)
 VALUES(loc,actor,20000,60) ON CONFLICT (location_id) DO UPDATE SET knowledge_run_tokens=20000,knowledge_run_seconds=60;

 -- Interrupted overview: a committed first page survives a lost completion reply
 -- and a failed second lease. Retry gets the same job, history position and budget.
 req:=gen_random_uuid();
 result:=studio.studio_start_knowledge_learn_project(loc,'substo',actor,req,subject,policy,device);
 ASSERT result->>'outcome'='queued',result::text;
 run_id:=(result->>'jobId')::uuid;
 SELECT (payload#>>'{projectAccess,id}')::uuid INTO STRICT src FROM studio.studio_jobs WHERE id=run_id;
 ASSERT studio.studio_start_knowledge_learn_project(loc,'substo',actor,gen_random_uuid(),subject,policy,device)->>'outcome'='busy';
 ASSERT studio.studio_knowledge_agent_device_command(token,'substo','claim',admission-'knowledgeProjectContinuationVersion')='[]';
 FOR step IN 1..3 LOOP
   claimed:=studio.studio_knowledge_agent_device_command(token,'substo','claim',admission)->0;
   ASSERT claimed->>'id'=run_id::text,claimed::text;
   lease:=jsonb_build_object('workerId','continuation-fixture','jobId',claimed->'id','leaseToken',claimed->'lease_token',
     'capability',claimed#>'{payload,capability}');
   IF step>1 THEN
     ASSERT claimed#>>'{payload,projectRunCommit}'=pin;
     ASSERT (claimed#>>'{payload,runBudget,remainingTokens}')::int<20000;
     ASSERT studio.studio_knowledge_agent_device_command(token,'substo','complete',previous_lease||jsonb_build_object('result',previous_body))='true';
   END IF;
   PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||
     jsonb_build_object('tool','project_access','input',jsonb_build_object('commit',pin)));
   saved:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||'{"tool":"read_project_map","input":{}}');
   IF step>1 THEN ASSERT saved#>>'{projectHistory,nextOffset}'='24',saved::text; END IF;
   IF step=2 THEN
     UPDATE studio.studio_knowledge_run_usage SET token_allowance=500
       WHERE (job_id,lease_token)=(run_id,(claimed->>'lease_token')::uuid);
     PERFORM studio.studio_knowledge_agent_device_command(token,'substo','fail',lease||'{"failure":{"code":"fixture_interrupt","message":"Fixture interrupted."}}');
     PERFORM studio.studio_member_job_action(loc,'substo',actor,run_id,'retry');
     CONTINUE;
   END IF;
   mark:=base_mark||jsonb_build_object('base',saved->'overviewRevision',
      'history',jsonb_build_object('tip',pin,'base',NULL,'nextOffset',CASE WHEN step=1 THEN 24 END));
   IF step=1 THEN mark:=mark||'{"complete":false,"historyPending":true,"metadataPending":true}'||
     jsonb_build_object('metadata',jsonb_build_object('fingerprint',repeat('c',64),'nextOffset',16));
   ELSE
     ASSERT saved#>>'{projectMetadata,nextOffset}'='16',saved::text;
     mark:=mark||jsonb_build_object('conversationFingerprint',repeat('c',64));
   END IF;
   PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||
     jsonb_build_object('tool','project_overview_checkpoint','input',mark));
   part:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||
     jsonb_build_object('tool','read_source_chunk','input',jsonb_build_object('sourceRevisionId',claimed#>>'{payload,sourceRevisionId}')));
   PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||
     jsonb_build_object('tool','complete_intake','input',jsonb_build_object('processedPartIds',jsonb_build_array(part->'partId'),
     'proposalIds','[]'::jsonb,'skipReason','Compared with pinned evidence.')));
   body:=jsonb_build_object('knowledgeAgent',true,'capability',lease->'capability','provider','codex','model','native-default',
       'usage','{"input":110,"cached":0,"output":30}'::jsonb,'wallMs',2);
   ASSERT studio.studio_knowledge_agent_device_command(token,'substo','complete',lease||jsonb_build_object('result',body))='true';
   previous_lease:=lease; previous_body:=body;
   IF step=1 THEN
     ASSERT studio.studio_project_learning_status(loc,'substo',actor,run_id)->>'state'='preparing';
     ASSERT (SELECT status FROM studio.studio_jobs WHERE id=run_id)='queued';
   END IF;
 END LOOP;
 ASSERT studio.studio_project_learning_status(loc,'substo',actor,run_id)->>'passes'='2';
 ASSERT (SELECT cursor->>'commit' FROM studio.studio_knowledge_subject_sources WHERE id=src)=pin;

 -- One start drives two successful topic passes. The source mode is checked
 -- when publishing each pass. The run reports both pending and applied changes.
 PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,src,'ask');
 result:=studio.studio_start_knowledge_project_topic(loc,'substo',actor,gen_random_uuid(),subject,topic,src);
 run_id:=(result->>'jobId')::uuid;
 FOR step IN 1..2 LOOP
   claimed:=studio.studio_knowledge_agent_device_command(token,'substo','claim',admission)->0;
   ASSERT claimed->>'id'=run_id::text,claimed::text;
   lease:=jsonb_build_object('workerId','continuation-fixture','jobId',claimed->'id','leaseToken',claimed->'lease_token',
     'capability',claimed#>'{payload,capability}');
   IF step=2 THEN
     ASSERT studio.studio_knowledge_agent_device_command(token,'substo','complete',previous_lease||jsonb_build_object('result',previous_body))='true';
     ASSERT (claimed#>>'{payload,runBudget,remainingTokens}')::int=19860;
     ASSERT studio.studio_project_learning_status(loc,'substo',actor,run_id)->>'proposed'='1';
     PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,src,'auto');
   END IF;
   PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||
     jsonb_build_object('tool','project_access','input',jsonb_build_object('commit',pin)));
   saved:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||'{"tool":"read_project_map","input":{}}');
   part:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||
     jsonb_build_object('tool','read_source_chunk','input',jsonb_build_object('sourceRevisionId',claimed#>>'{payload,sourceRevisionId}')));
   DECLARE statement text:=CASE WHEN step=1 THEN 'Orchard accepts twelve entries.' ELSE 'Drain interval is three seconds.' END;
     quote text:=CASE WHEN step=1 THEN 'const limit = 12;' ELSE 'const interval = 3;' END;
     proposal jsonb;
   BEGIN
     proposal:=jsonb_build_object('requestKey','fixture-project','operation','insert','targetTopicId',topic,
       'projectClaim','current_behavior','text',statement,'reason','The pinned code proves this setting.',
       'levels',jsonb_build_object('headline',statement,'bullets',(SELECT jsonb_agg(jsonb_build_object(
           'text','**'||label||':** '||statement,'citations','[0]'::jsonb)) FROM unnest(ARRAY['Project scope','Recorded evidence','Observed effect']) label),
         'sentenceSpans',jsonb_build_array(jsonb_build_object('start',0,'end',length(statement),'citations','[0]'::jsonb))),
       'evidenceRefs',jsonb_build_array(jsonb_build_object('codePath','lib/orchard/settings.ts','from',step,'to',step,
         'blob',repeat('b',40),'quote',quote)));
     result:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||
       jsonb_build_object('tool','propose_change','input',proposal));
     ASSERT result ? 'proposalId',result::text;
   END;
   mark:=base_mark||jsonb_build_object('base',saved->'overviewRevision','selection',repeat('c',64),'exchangeIndex','{}'::jsonb,
     'exchanges',jsonb_build_object(repeat('e',32),lpad(step::text,64,'a')),'awaitingReply',false,
     'exchangesPending',step=1,'exchangesRead',3);
   PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||
     jsonb_build_object('tool','project_topic_checkpoint','input',mark));
   PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||
     jsonb_build_object('tool','complete_intake','input',jsonb_build_object('processedPartIds',jsonb_build_array(part->'partId'),
     'proposalIds',jsonb_build_array(result->'proposalId'),'skipReason','Compared with pinned evidence.')));
   body:=jsonb_build_object('knowledgeAgent',true,'capability',lease->'capability','provider','codex','model','native-default',
     'usage','{"input":110,"cached":0,"output":30}'::jsonb,'wallMs',2);
   ASSERT studio.studio_knowledge_agent_device_command(token,'substo','complete',lease||jsonb_build_object('result',body))='true';
   previous_lease:=lease; previous_body:=body;
 END LOOP;
 result:=studio.studio_project_learning_status(loc,'substo',actor,run_id);
 ASSERT result @> '{"state":"ready","proposed":1,"applied":1,"passes":2}',result::text;
 ASSERT studio.studio_project_learning_status(loc,'substo','another-account',run_id) IS NULL;

 -- Each topic run is independent of the completed overview and shares its own
 -- allowance across passes. Test cumulative exhaustion, cancellation and revocation.
 FOR scenario IN 1..4 LOOP
   result:=studio.studio_start_knowledge_project_topic(loc,'substo',actor,gen_random_uuid(),subject,topic,src);
   ASSERT result->>'outcome'='queued',result::text;
   run_id:=(result->>'jobId')::uuid;
   claimed:=studio.studio_knowledge_agent_device_command(token,'substo','claim',admission)->0;
   lease:=jsonb_build_object('workerId','continuation-fixture','jobId',claimed->'id','leaseToken',claimed->'lease_token',
     'capability',claimed#>'{payload,capability}');
   PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||
     jsonb_build_object('tool','project_access','input',jsonb_build_object('commit',pin)));
   saved:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||'{"tool":"read_project_map","input":{}}');
   part:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||
     jsonb_build_object('tool','read_source_chunk','input',jsonb_build_object('sourceRevisionId',claimed#>>'{payload,sourceRevisionId}')));
   mark:=base_mark||jsonb_build_object('base',saved->'overviewRevision','selection',repeat('d',64),
     'exchangeIndex','{}'::jsonb,'exchanges',jsonb_build_object(repeat('e',32),lpad(least(scenario,2)::text,64,'a')),
     'awaitingReply',false,'exchangesPending',true,'exchangesRead',1);
   PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||
     jsonb_build_object('tool','project_topic_checkpoint','input',mark));
   PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||
     jsonb_build_object('tool','complete_intake','input',jsonb_build_object('processedPartIds',jsonb_build_array(part->'partId'),
     'proposalIds','[]'::jsonb,'skipReason','Compared with pinned evidence.')));
   body:=jsonb_build_object('knowledgeAgent',true,'capability',lease->'capability','provider','codex','model','native-default',
     'usage',jsonb_build_object('input',CASE WHEN scenario=1 THEN 19999 ELSE 500 END,'output',1,'cached',0),'wallMs',2);
   IF scenario=4 THEN
     UPDATE studio.studio_devices SET desired_config='{"knowledgeRepositories":[]}' WHERE id=device;
     ASSERT studio.studio_knowledge_agent_device_command(token,'substo','complete',lease||jsonb_build_object('result',body))='false';
     ASSERT studio.studio_project_learning_status(loc,'substo',actor,run_id)->>'reason'='scope_changed';
     ASSERT (SELECT cursor#>>ARRAY['projectTopics',topic::text,'exchanges',repeat('e',32)]
       FROM studio.studio_knowledge_subject_sources WHERE id=src)=lpad('2',64,'a');
   ELSE
     ASSERT studio.studio_knowledge_agent_device_command(token,'substo','complete',lease||jsonb_build_object('result',body))='true';
     IF scenario=1 THEN
       ASSERT studio.studio_project_learning_status(loc,'substo',actor,run_id)->>'reason'='allowance';
       ASSERT studio.studio_knowledge_agent_device_command(token,'substo','claim',admission)='[]';
     ELSIF scenario=3 THEN
       ASSERT studio.studio_project_learning_status(loc,'substo',actor,run_id)->>'reason'='no_progress';
       ASSERT studio.studio_knowledge_agent_device_command(token,'substo','claim',admission)='[]';
     ELSE
       claimed:=studio.studio_knowledge_agent_device_command(token,'substo','claim',admission)->0;
       ASSERT claimed->>'id'=run_id::text;
       ASSERT (claimed#>>'{payload,runBudget,remainingTokens}')::int=19499;
       lease:=lease||jsonb_build_object('leaseToken',claimed->'lease_token');
       PERFORM studio.studio_member_job_action(loc,'substo',actor,run_id,'cancel');
       ASSERT studio.studio_knowledge_agent_device_command(token,'substo','extend',lease||'{"leaseSeconds":90}')='false';
       ASSERT studio.studio_project_learning_status(loc,'substo',actor,run_id)->>'reason'='cancelled';
     END IF;
   END IF;
 END LOOP;
END $$;
ROLLBACK;
