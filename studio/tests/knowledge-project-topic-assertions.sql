BEGIN;
CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$ SELECT current_setting('fixture.phase5_legacy',true) IS DISTINCT FROM 'yes' $$;

DO $$
DECLARE loc text:='kv2-project-topic-sql'; actor text:='kv2-topic-owner'; token text:=encode(sha256(convert_to('fixture-project-topic-token','UTF8')),'hex');
  fixture jsonb; device uuid; subject uuid; src uuid; topic uuid; other uuid; local_src uuid;
  job jsonb; claimed jsonb; lease jsonb; req uuid; result jsonb; mark jsonb; saved jsonb; before_cursor jsonb;
  part uuid; wanted jsonb; body jsonb; ref jsonb; item record; change uuid; current_statement uuid; evidence uuid; first_evidence uuid;
  tip text:=repeat('a',40); next_tip text:=repeat('b',40); pin text; root text:='/fixture/topic/orchard';
  policy jsonb:='{"root":"/fixture/topic/orchard","ref":"refs/heads/main","include":[],"exclude":[],"localOnly":false,"providers":["codex"],"preferences":"Keep rationale attributed.","conversationProviders":["t3"],"conversationRoots":["/fixture/.t3"]}';
  admission jsonb:='{"workerId":"topic-fixture","limit":1,"leaseSeconds":90,"knowledgeAgentReady":true,"knowledgeProjectAccessVersion":1,"knowledgeProjectOverviewVersion":1,"knowledgeProjectTopicVersion":1}';
  exchange_ref jsonb:=jsonb_build_object('turnId',repeat('c',32),'start',6,'end',32,'quote','For safe orchard draining.',
    'anchor',jsonb_build_object('agent','t3_code','role','user','at','2026-12-01T10:00:00.000Z','conversation',repeat('f',32)));
  code_ref jsonb:=jsonb_build_object('codePath','app/orchard/page.ts','from',3,'to',3,'blob',repeat('d',40),'quote','export const orchardLimit = 12;');
  anchor jsonb; answer jsonb;
BEGIN
 PERFORM set_config('fixture.phase5_legacy','yes',true);
 fixture:=public.test_knowledge_agent_fixture(loc,actor,'codex',token,'KVKPRJ89');
 PERFORM set_config('fixture.phase5_legacy','no',true);
 device:=(fixture->>'device')::uuid; subject:=(fixture->>'subject')::uuid;
 PERFORM studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,subject,'Orchard');
 PERFORM studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,subject,'Transport');
 SELECT id INTO STRICT topic FROM studio.studio_knowledge_topics WHERE location_id=loc AND payload->>'name'='Orchard';
 SELECT id INTO STRICT other FROM studio.studio_knowledge_topics WHERE location_id=loc AND payload->>'name'='Transport';
 UPDATE studio.studio_devices SET seen_at=statement_timestamp(),report=report||jsonb_build_object(
   'knowledgeConversationCheckouts',jsonb_build_array(root),'knowledgeProjectAccessVersion',1,'knowledgeAgentBudgetVersion',1,
   'knowledgeProjectTopicVersion',1,'knowledgeProjectOverviewVersion',1,'knowledgeAgentConversationVersion',1,
   'knowledgeProjectRoots',jsonb_build_object(root,repeat('a',64))) WHERE id=device;
 job:=studio.studio_start_knowledge_learn_project(loc,'substo',actor,gen_random_uuid(),subject,policy,device);
 ASSERT job->>'outcome'='queued',job::text;
 SELECT (payload#>>'{projectAccess,id}')::uuid INTO STRICT src FROM studio.studio_jobs WHERE id=(job->>'jobId')::uuid;
 UPDATE studio.studio_jobs SET status='cancelled',finished_at=clock_timestamp() WHERE id=(job->>'jobId')::uuid;
 UPDATE studio.studio_knowledge_subject_sources SET cursor=jsonb_build_object('commit',repeat('e',40),'overviewRevision',gen_random_uuid())
   WHERE id=src AND location_id=loc;
 ASSERT studio.studio_start_knowledge_learn_project(loc,'substo',actor,gen_random_uuid(),subject,
   policy||'{"localOnly":true,"ref":"refs/heads/local"}',device)->>'outcome'='local_only';
 SELECT id INTO STRICT local_src FROM studio.studio_knowledge_subject_sources
   WHERE location_id=loc AND locator#>>'{grant,policy,ref}'='refs/heads/local';
 result:=studio.studio_start_knowledge_project_topic(loc,'substo',actor,gen_random_uuid(),subject,topic,local_src);
 ASSERT result->>'outcome'='local_only',result::text;
 PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,src,'ask');

 FOR step IN 1..5 LOOP
   req:=gen_random_uuid();
   job:=studio.studio_start_knowledge_project_topic(loc,'substo',actor,req,subject,CASE WHEN step=5 THEN other ELSE topic END,src);
   ASSERT job->>'outcome'='queued',job::text;
   ASSERT studio.studio_start_knowledge_project_topic(loc,'substo',actor,req,subject,CASE WHEN step=5 THEN other ELSE topic END,src)=job;
   ASSERT studio.studio_knowledge_agent_device_command(token,'substo','claim',admission-'knowledgeProjectTopicVersion')='[]';
   claimed:=studio.studio_knowledge_agent_device_command(token,'substo','claim',admission)->0;
   ASSERT claimed#>>'{route,knowledgeProjectTopicVersion}'='1' AND claimed->>'id'=job->>'jobId',claimed::text;
   lease:=jsonb_build_object('workerId','topic-fixture','jobId',claimed->'id','leaseToken',claimed->'lease_token',
     'capability',claimed#>'{payload,capability}');
   pin:=CASE WHEN step<3 THEN tip ELSE next_tip END;
   PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||
     jsonb_build_object('tool','project_access','input',jsonb_build_object('commit',pin)));
   saved:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||'{"tool":"read_project_map","input":{}}');
   ASSERT saved->>'savedCommit' IS NOT DISTINCT FROM CASE WHEN step IN (2,3) THEN tip WHEN step=4 THEN next_tip END;
   SELECT cursor INTO before_cursor FROM studio.studio_knowledge_subject_sources WHERE id=src;
   mark:=jsonb_build_object('base',saved->'overviewRevision','complete',true,'remaining',0,'completed',0,
     'conversationState','ready','conversationCount',1,'historyPending',false,'metadataPending',false,'rebuilt',false,
     'selection',repeat('e',64),'exchanges',jsonb_build_object(repeat('f',32),repeat(CASE WHEN step<3 THEN 'a' ELSE 'b' END,64)),
     'exchangesPending',false,'awaitingReply',false,'exchangeIndex','{}'::jsonb);
   result:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||
      jsonb_build_object('tool','project_topic_checkpoint','input',mark));
   ASSERT result->>'ready'='true',result::text;
   ASSERT (SELECT cursor FROM studio.studio_knowledge_subject_sources WHERE id=src)=before_cursor;
   body:=jsonb_build_object('knowledgeAgent',true,'capability',lease->'capability','provider','codex','model','native-default',
     'usage',NULL,'wallMs',1);
   IF step=2 THEN
     body:=(body-ARRAY['provider','model','usage','wallMs'])||'{"checkpointOnly":true,"projectUnchanged":true,"reply":"No new topic evidence."}';
   ELSIF step=4 THEN
     UPDATE studio.studio_devices SET desired_config='{"knowledgeRepositories":[]}' WHERE id=device;
     ASSERT studio.studio_knowledge_agent_device_command(token,'substo','complete',lease||jsonb_build_object('result',body))='false';
     ASSERT (SELECT cursor FROM studio.studio_knowledge_subject_sources WHERE id=src)=before_cursor;
     PERFORM studio.studio_knowledge_agent_device_command(token,'substo','fail',lease||'{"failure":{"code":"fixture_stop","message":"Fixture stopped."}}');
     UPDATE studio.studio_devices SET desired_config=jsonb_build_object('knowledgeRepositories',jsonb_build_array(root)) WHERE id=device;
     CONTINUE;
   ELSE
     IF step=3 THEN PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,src,'auto'); END IF;
     result:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||
       jsonb_build_object('tool','read_source_chunk','input',jsonb_build_object('sourceRevisionId',req)));
     part:=(result->>'partId')::uuid; wanted:='[]';
     FOR item IN SELECT * FROM (VALUES
       (1,'current_behavior','Orchard accepts twelve entries.',jsonb_build_array(code_ref)),
       (1,'rationale','The participant chose the limit for safe orchard draining.',jsonb_build_array(exchange_ref)),
       (1,'unimplemented_plan','A thirty-entry orchard limit was proposed and remains unimplemented.',
         jsonb_build_array(code_ref,exchange_ref||jsonb_build_object('turnId',repeat('a',32),'start',0,'end',19,'quote','Proposed limit: 30.'))),
       (1,'unresolved','The length of the orchard queue window remains open.',
         jsonb_build_array(exchange_ref||jsonb_build_object('turnId',repeat('b',32),'start',0,'end',21,'quote','Queue window is open.'))),
       (3,'current_behavior','Orchard accepts sixteen entries.',
         jsonb_build_array(code_ref||jsonb_build_object('blob',repeat('e',40),'quote','export const orchardLimit = 16;'))),
       (3,'change','The orchard limit changed from twelve to sixteen.',
         jsonb_build_array(code_ref||jsonb_build_object('blob',repeat('e',40),'quote','export const orchardLimit = 16;'))),
       (5,'current_behavior','Transport processes one branch at a time.',
         jsonb_build_array(code_ref||jsonb_build_object('codePath','lib/transport/worker.ts','quote','const concurrency = 1;')))
     ) f(run,kind,claim,refs) WHERE run=step LOOP
       ref:=jsonb_build_object('requestKey',item.kind,'operation',CASE WHEN step=3 AND item.kind='current_behavior' THEN 'revise' ELSE 'insert' END,
         'targetTopicId',CASE WHEN step=5 THEN other ELSE topic END,'projectClaim',item.kind,
         'reason','The fixture evidence supports this claim.','text',item.claim,'levels',jsonb_build_object(
           'headline',item.claim,'bullets',(SELECT jsonb_agg(jsonb_build_object('text','**'||label||':** '||item.claim,'citations','[0]'::jsonb))
              FROM unnest(ARRAY['Project scope','Recorded evidence','Observed effect']) label),
           'sentenceSpans',jsonb_build_array(jsonb_build_object('start',0,'end',length(item.claim),'citations','[0]'::jsonb))),
         'evidenceRefs',item.refs);
       IF step=3 AND item.kind='current_behavior' THEN
         ref:=ref||jsonb_build_object('targetIds',jsonb_build_array(current_statement),'baseVersions',jsonb_build_object(current_statement::text,1));
       END IF;
       IF step=1 AND item.kind='current_behavior' THEN
         BEGIN
           PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||
             jsonb_build_object('tool','propose_change','input',ref||jsonb_build_object('evidenceRefs',
               jsonb_build_array(exchange_ref||'{"anchor":{"agent":"t3_code","role":"assistant"}}'))));
           RAISE EXCEPTION 'Agent conversation promoted to current behavior';
         EXCEPTION WHEN SQLSTATE 'KA003' THEN NULL; END;
       END IF;
       result:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||
         jsonb_build_object('tool','propose_change','input',ref));
       ASSERT result ? 'proposalId',result::text;
       wanted:=wanted||jsonb_build_array(result->'proposalId');
     END LOOP;
     result:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||
       jsonb_build_object('tool','complete_intake','input',jsonb_build_object('processedPartIds',jsonb_build_array(part),
         'proposalIds',wanted,'skipReason','Compared with pinned evidence.')));
     ASSERT result->>'completeRequested'='true',result::text;
   END IF;
   ASSERT studio.studio_knowledge_agent_device_command(token,'substo','complete',lease||jsonb_build_object('result',body))='true';
   ASSERT studio.studio_knowledge_agent_device_command(token,'substo','complete',lease||jsonb_build_object('result',body))='true';
   IF step=1 THEN
     ASSERT (SELECT count(*) FROM studio.studio_knowledge_changes WHERE location_id=loc AND status='pending')=4;
     FOR change IN SELECT idempotency_key::uuid FROM studio.studio_knowledge_changes WHERE location_id=loc AND status='pending' LOOP
       result:=studio.studio_apply_knowledge_update(loc,'substo',actor,gen_random_uuid(),change,'owner','{}');
       ASSERT result->>'outcome'='applied',result::text;
     END LOOP;
     SELECT id INTO STRICT current_statement FROM studio.studio_knowledge_statement_heads
       WHERE (location_id,topic_id)=(loc,topic) AND statement='Orchard accepts twelve entries.';
     SELECT evidence_id INTO STRICT first_evidence FROM studio.studio_knowledge_statement_evidence
       WHERE (location_id,statement_id,revision_no)=(loc,current_statement,1);
   ELSIF step=2 THEN
     ASSERT (SELECT cursor FROM studio.studio_knowledge_subject_sources WHERE id=src)=before_cursor;
   ELSIF step=3 THEN
     ASSERT (SELECT head_revision FROM studio.studio_knowledge_statements WHERE location_id=loc AND id=current_statement)=2;
     ASSERT (SELECT j.result->>'applied' FROM studio.studio_jobs j WHERE j.id=(job->>'jobId')::uuid)='2';
   END IF;
 END LOOP;

 FOR item IN SELECT * FROM (VALUES
   ('orchard accepts sixteen','Orchard accepts sixteen entries.'),
   ('safe orchard draining','The participant chose the limit for safe orchard draining.'),
   ('thirty-entry orchard','A thirty-entry orchard limit was proposed and remains unimplemented.'),
   ('orchard limit changed','The orchard limit changed from twelve to sixteen.'),
   ('queue window remains','The length of the orchard queue window remains open.')
 ) question(query,expected) LOOP
   answer:=studio.studio_search_knowledge_hybrid(loc,subject,jsonb_build_object('query',item.query,'limit',8),NULL,false);
   ASSERT strpos(answer::text,item.expected)>0,item.query||': '||answer::text;
 END LOOP;
 anchor:=studio.studio_knowledge_resolve_evidence(loc,'substo',actor,current_statement,1,first_evidence);
 ASSERT anchor->>'status'='ok' AND anchor->>'quote'='export const orchardLimit = 12;' AND anchor->>'positionStatus'='verified_native',anchor::text;
 SELECT e.evidence_id,e.statement_id INTO STRICT evidence,change FROM studio.studio_knowledge_statement_evidence e
   WHERE e.location_id=loc AND e.payload->>'quote'=exchange_ref->>'quote' AND e.actor_clerk_user_id IS NULL;
 anchor:=studio.studio_knowledge_resolve_evidence(loc,'substo',actor,change,1,evidence);
 ASSERT anchor->>'quote'=exchange_ref->>'quote' AND anchor#>>'{position,startChar}'='6' AND anchor#>>'{position,role}'='user',anchor::text;
 ASSERT (SELECT cursor->>'commit' FROM studio.studio_knowledge_subject_sources WHERE id=src)=repeat('e',40);
 ASSERT (SELECT count(*) FROM studio.studio_knowledge_changes WHERE location_id=loc AND receipt ? 'projectRegistration')=7;
END $$;
ROLLBACK;
