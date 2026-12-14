BEGIN;
CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$ SELECT current_setting('fixture.phase5_legacy',true) IS DISTINCT FROM 'yes' $$;

DO $$
DECLARE loc text:='kv2-project-overview-sql'; actor text:='kv2-overview-owner'; token text:=encode(sha256(uuid_send(gen_random_uuid())),'hex');
  fixture jsonb; device uuid; subject uuid; src uuid; job jsonb; claimed jsonb; lease jsonb; c jsonb;
  result jsonb; mark jsonb; cursor jsonb; change_receipt uuid; saved_evidence uuid; saved_statement uuid;
  part uuid; proposal uuid; tip text:=repeat('a',40); next_tip text:=repeat('b',40); root text:='/fixture/overview/orchard';
  passage text; claim text; ref jsonb; pending record;
  policy jsonb:='{"root":"/fixture/overview/orchard","ref":"refs/heads/main","include":[],"exclude":["internal"],"localOnly":false,"providers":["codex"],"preferences":"","conversationProviders":[],"conversationRoots":[]}';
  admission jsonb:='{"workerId":"overview-fixture","limit":1,"leaseSeconds":90,"knowledgeAgentReady":true,"knowledgeProjectAccessVersion":1,"knowledgeProjectOverviewVersion":1}';
BEGIN
 PERFORM set_config('fixture.phase5_legacy','yes',true);
 fixture:=public.test_knowledge_agent_fixture(loc,actor,'codex',token,'KVKPRJ88');
 PERFORM set_config('fixture.phase5_legacy','no',true);
 device:=(fixture->>'device')::uuid; subject:=(fixture->>'subject')::uuid;
 UPDATE studio.studio_devices SET seen_at=statement_timestamp(),report=report||jsonb_build_object(
   'knowledgeConversationCheckouts',jsonb_build_array(root),'knowledgeProjectAccessVersion',1,'knowledgeAgentBudgetVersion',1,
   'knowledgeAgentConversationVersion',1,'knowledgeProjectRoots',jsonb_build_object(root,repeat('a',64))) WHERE id=device;
 ASSERT studio.studio_start_knowledge_learn_project(loc,'substo',actor,gen_random_uuid(),subject,policy,device)->>'outcome'='unavailable';
 UPDATE studio.studio_devices SET report=report||'{"knowledgeProjectOverviewVersion":1}' WHERE id=device;

 FOR step IN 1..4 LOOP
   job:=studio.studio_start_knowledge_learn_project(loc,'substo',actor,gen_random_uuid(),subject,policy,device);
   ASSERT job->>'outcome'='queued',job::text;
   ASSERT studio.studio_knowledge_agent_device_command(token,'substo','claim',admission-'knowledgeProjectOverviewVersion')='[]';
   claimed:=studio.studio_knowledge_agent_device_command(token,'substo','claim',admission)->0;
   ASSERT claimed->>'id'=job->>'jobId',claimed::text;
   ASSERT claimed#>>'{route,knowledgeProjectOverviewVersion}'='1';
   src:=(claimed#>>'{payload,projectAccess,id}')::uuid;
   lease:=jsonb_build_object('workerId','overview-fixture','jobId',claimed->'id','leaseToken',claimed->'lease_token','capability',claimed#>'{payload,capability}');
   c:=jsonb_build_object('knowledgeAgent',true,'capability',lease->'capability','provider','codex','model','native-default',
     'usage','null'::jsonb,'wallMs',1,'reply','Fixture overview.');
   PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||
     jsonb_build_object('tool','project_access','input',jsonb_build_object('commit',CASE WHEN step<3 THEN tip ELSE next_tip END)));
   result:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||'{"tool":"read_project_map","input":{}}');
   IF step=1 THEN
     ASSERT result->'savedAreas'='{}' AND result->>'savedCommit' IS NULL;
     UPDATE studio.studio_knowledge_subject_sources SET cursor='{"topicFixture":{"position":8}}' WHERE location_id=loc AND id=src;
   ELSIF step=2 THEN
     ASSERT result->'savedAreas'='{}' AND result->>'savedCommit' IS NULL, 'Failed work moved an area';
   ELSIF step=3 THEN
     ASSERT result#>>'{savedAreas,app/orchard,commit}'=tip AND result->>'savedCommit' IS NULL, 'A partial pass moved the full-tree commit';
     ASSERT result#>>'{projectHistory,tip}'=tip AND result#>>'{projectHistory,nextOffset}'='12';
   ELSE
     ASSERT result#>>'{savedAreas,app/orchard,commit}'=tip AND result#>>'{savedAreas,lib/transport,commit}'=next_tip
       AND result->>'savedCommit'=next_tip;
     ASSERT result#>>'{projectHistory,tip}'=next_tip AND result#>'{projectHistory,nextOffset}'='null'::jsonb;
   END IF;
   mark:=jsonb_build_object('base',result->'overviewRevision','remaining',CASE WHEN step<3 THEN 1 ELSE 0 END,
     'completed',CASE WHEN step=4 THEN 0 ELSE 1 END,'complete',step>=3,'historyPending',step=2,
     'metadataPending',false,'conversationFingerprint',repeat('c',64),'conversationState','not_configured','conversationCount',0,'rebuilt',false);
   IF step IN (2,3) THEN
     mark:=mark||jsonb_build_object('history',jsonb_build_object('tip',CASE WHEN step=2 THEN tip ELSE next_tip END,
       'base',NULL,'nextOffset',CASE WHEN step=2 THEN 12 END));
   END IF;
   IF step<4 THEN
     result:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||
       jsonb_build_object('tool','save_project_progress','input',jsonb_build_object('commit',CASE WHEN step<3 THEN tip ELSE next_tip END,
         'areas',jsonb_build_object(CASE WHEN step<3 THEN 'app/orchard' ELSE 'lib/transport' END,repeat('e',16)))));
     ASSERT result->>'staged'='1';
   END IF;
   result:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||
     jsonb_build_object('tool','project_overview_checkpoint','input',mark));
   ASSERT result->>'ready'='true';
   IF step=4 THEN
     SELECT s.cursor INTO cursor FROM studio.studio_knowledge_subject_sources s WHERE location_id=loc AND id=src;
     c:=jsonb_build_object('knowledgeAgent',true,'capability',lease->'capability','checkpointOnly',true,'projectUnchanged',true,'reply','Current.');
     ASSERT studio.studio_knowledge_agent_device_command(token,'substo','complete',lease||jsonb_build_object('result',c))='true';
     ASSERT (SELECT s.cursor FROM studio.studio_knowledge_subject_sources s WHERE location_id=loc AND id=src)=cursor;
     CONTINUE;
   END IF;
   result:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||
     jsonb_build_object('tool','read_source_chunk','input',jsonb_build_object('sourceRevisionId',claimed#>'{payload,sourceRevisionId}')));
   part:=(result->>'partId')::uuid;
   IF step<3 THEN
     passage:='export const orchardLimit = 12;';
     claim:='The orchard accepts twelve entries.';
     ref:=jsonb_build_object('codePath','app/orchard/page.ts','from',3,'to',3,'blob',repeat('d',40),'quote',passage);
   ELSE
     passage:='Deleted from the committed tree: lib/transport/old.ts';
     claim:='The old transport module was removed.';
     ref:=jsonb_build_object('codePath','lib/transport/old.ts','removedFrom',tip,'blob',repeat('f',40),'quote',passage);
   END IF;
   result:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||jsonb_build_object(
     'tool','propose_change','input',jsonb_build_object('requestKey','overview-claim','operation','insert','targetTopicId',subject,
     'reason','The pinned project supports this statement.','text',claim,'levels',jsonb_build_object(
       'headline',claim,'bullets',(SELECT jsonb_agg(jsonb_build_object('text','**'||label||':** '||claim,'citations','[0]'::jsonb))
         FROM unnest(ARRAY['Project scope','Current implementation','Recorded state']) label),
       'sentenceSpans',jsonb_build_array(jsonb_build_object('start',0,'end',length(claim),'citations','[0]'::jsonb))),
     'evidenceRefs',jsonb_build_array(ref))));
   proposal:=(result->>'proposalId')::uuid;
   ASSERT proposal IS NOT NULL;
   result:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||jsonb_build_object(
     'tool','complete_intake','input',jsonb_build_object('processedPartIds',jsonb_build_array(part),
       'proposalIds',CASE WHEN proposal IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(proposal) END,'skipReason','Covered the fixture unit.')));
   ASSERT result->>'completeRequested'='true',result::text;
   IF step=1 THEN
     UPDATE studio.studio_devices SET desired_config='{"knowledgeRepositories":["/fixture/revoked"]}' WHERE id=device;
     ASSERT studio.studio_knowledge_agent_device_command(token,'substo','complete',lease||jsonb_build_object('result',c))='false';
     ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_changes WHERE location_id=loc AND receipt ? 'projectRegistration');
     PERFORM studio.studio_knowledge_agent_device_command(token,'substo','fail',lease||'{"failure":{"code":"fixture_stop","message":"Fixture stopped."}}');
     UPDATE studio.studio_devices SET desired_config=jsonb_build_object('knowledgeRepositories',jsonb_build_array(root)) WHERE id=device;
   ELSE
     ASSERT studio.studio_knowledge_agent_device_command(token,'substo','complete',lease||jsonb_build_object('result',c))='true';
     SELECT s.cursor INTO cursor FROM studio.studio_knowledge_subject_sources s WHERE location_id=loc AND id=src;
     ASSERT studio.studio_knowledge_agent_device_command(token,'substo','complete',lease||jsonb_build_object('result',c))='true';
     ASSERT (SELECT s.cursor FROM studio.studio_knowledge_subject_sources s WHERE location_id=loc AND id=src)=cursor;
   END IF;
 END LOOP;

 ASSERT (SELECT count(*)=2 FROM studio.studio_knowledge_changes WHERE location_id=loc AND receipt ? 'projectRegistration' AND status='pending');
 ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_statements WHERE location_id=loc AND subject_id=subject);
 FOR pending IN SELECT idempotency_key FROM studio.studio_knowledge_changes WHERE location_id=loc AND receipt ? 'projectRegistration' LOOP
   change_receipt:=pending.idempotency_key::uuid;
   UPDATE studio.studio_devices SET desired_config='{"knowledgeRepositories":["/fixture/revoked"]}' WHERE id=device;
   result:=studio.studio_apply_knowledge_update(loc,'substo',actor,gen_random_uuid(),change_receipt,'owner','{}');
   ASSERT result->>'outcome'='stale' AND result->>'reason'='source_unavailable', result::text;
   UPDATE studio.studio_devices SET desired_config=jsonb_build_object('knowledgeRepositories',jsonb_build_array(root)) WHERE id=device;
   result:=studio.studio_apply_knowledge_update(loc,'substo',actor,gen_random_uuid(),change_receipt,'owner','{}');
   ASSERT result->>'outcome'='applied', result::text;
 END LOOP;
 SELECT statement_id,evidence_id INTO STRICT saved_statement,saved_evidence FROM studio.studio_knowledge_statement_evidence e
   WHERE location_id=loc AND e.payload->>'path'='app/orchard/page.ts' AND revision_no=1;
 ASSERT EXISTS (SELECT FROM studio.studio_knowledge_quote_anchors a JOIN studio.studio_knowledge_excerpts x
   ON (x.location_id,x.id)=(a.location_id,a.excerpt_id)
   WHERE a.location_id=loc AND a.evidence_id=saved_evidence AND a.statement_id=saved_statement
   AND a.native_position_verified AND a.quote='export const orchardLimit = 12;'
   AND x.position->>'commit'=tip AND x.position->>'blob'=repeat('d',40) AND x.position->>'line_start'='3');
 ASSERT EXISTS (SELECT FROM studio.studio_knowledge_quote_anchors a JOIN studio.studio_knowledge_excerpts x
   ON (x.location_id,x.id)=(a.location_id,a.excerpt_id)
   WHERE a.location_id=loc AND a.native_position_verified AND a.quote='Deleted from the committed tree: lib/transport/old.ts'
   AND x.position->>'commit'=next_tip AND x.position->>'previousCommit'=tip AND x.position->>'previousBlob'=repeat('f',40));
 ASSERT (SELECT s.cursor#>>'{topicFixture,position}' FROM studio.studio_knowledge_subject_sources s WHERE location_id=loc AND id=src)='8';
END $$;
ROLLBACK;
