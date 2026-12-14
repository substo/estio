BEGIN;
CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$ SELECT current_setting('fixture.phase5_legacy',true) IS DISTINCT FROM 'yes' $$;

DO $$
DECLARE loc text:='kv2-project-ollama'; actor text:='kv2-project-ollama-owner';
  token text:=encode(sha256(convert_to('fixture-project-ollama-token','UTF8')),'hex');
  fixture jsonb; device uuid; subject uuid; src uuid; topic uuid; run_id uuid;
  claimed jsonb; lease jsonb; body jsonb; saved jsonb; mark jsonb; part jsonb;
  pin text:=repeat('a',40); root text:='/fixture/ollama/orchard'; result jsonb;
  policy jsonb:='{"root":"/fixture/ollama/orchard","ref":"refs/heads/main","include":[],"exclude":[],"localOnly":true,"providers":["codex"],"preferences":"","conversationProviders":["t3"],"conversationRoots":["/fixture/.t3"]}';
  admission jsonb:='{"workerId":"local-project-fixture","limit":1,"leaseSeconds":90,"knowledgeAgentReady":true,"knowledgeProjectAccessVersion":1,"knowledgeProjectOverviewVersion":1,"knowledgeProjectTopicVersion":1,"knowledgeProjectContinuationVersion":1,"knowledgeProjectOllamaVersion":1}';
  models jsonb:=jsonb_build_array(jsonb_build_object('name','orchard:4b','digest',repeat('b',64),'context',16384));
  submission uuid:=gen_random_uuid(); original bytea;
  long_paste text:=repeat(E'One paragraph. 🌱 A second sentence.\n\n',350);
  quote text:='export const orchardLimit = 12;'; claim text:='The orchard limit is twelve.';
  proposal_id uuid; change_id uuid; discussion studio.studio_knowledge_answer_turns;
  base_mark jsonb:='{"complete":true,"remaining":0,"completed":0,"conversationState":"ready","conversationCount":1,"historyPending":false,"metadataPending":false,"rebuilt":false}';
BEGIN
 PERFORM set_config('fixture.phase5_legacy','yes',true);
 fixture:=public.test_knowledge_agent_fixture(loc,actor,'codex',token,'KVPJRAK9');
 PERFORM set_config('fixture.phase5_legacy','no',true);
 device:=(fixture->>'device')::uuid; subject:=(fixture->>'subject')::uuid;
 PERFORM studio.studio_knowledge_editorial_memory(loc,'substo',actor,subject,'add',
   '{"instruction":"Keep plans separate from current orchard rules."}');
 PERFORM studio.studio_save_knowledge_triage_preferences(loc,'substo',actor,gen_random_uuid(),subject,
   jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'text','Prioritize irrigation for triage.')));
 PERFORM studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,subject,'Orchard');
 SELECT id INTO STRICT topic FROM studio.studio_knowledge_topics WHERE location_id=loc AND payload->>'name'='Orchard';
 UPDATE studio.studio_devices SET seen_at=statement_timestamp(),report=report||jsonb_build_object(
   'knowledgeConversationCheckouts',jsonb_build_array(root),'knowledgeProjectAccessVersion',1,'knowledgeAgentBudgetVersion',1,
   'knowledgeProjectTopicVersion',1,'knowledgeProjectOverviewVersion',1,'knowledgeProjectContinuationVersion',1,
   'knowledgeAgentPasteVersion',2,'knowledgeProjectRoots',jsonb_build_object(root,repeat('a',64))) WHERE id=device;
 INSERT INTO public.settings_documents(scope_type,scope_id,domain,payload) VALUES('LOCATION',loc,'location.ai',
   '{"aiRouting":{"chain":[{"kind":"device_codex"},{"kind":"device_ollama","model":"orchard:default"},{"kind":"openai_key"}],"taskDefaults":{"research":{"device_ollama":"orchard:4b"}}}}');

 result:=studio.studio_start_knowledge_learn_project(loc,'substo',actor,gen_random_uuid(),subject,policy,device);
 ASSERT result->>'outcome'='local_only',result::text;
 UPDATE studio.studio_devices SET report=report||'{"knowledgeProjectOllamaVersion":1,"knowledgeOllamaModels":[]}'
   WHERE id=device;
 result:=studio.studio_start_knowledge_learn_project(loc,'substo',actor,gen_random_uuid(),subject,policy,device);
 ASSERT result->>'outcome'='queued',result::text;
 run_id:=(result->>'jobId')::uuid;
 SELECT (payload#>>'{projectAccess,id}')::uuid INTO STRICT src FROM studio.studio_jobs WHERE id=run_id;
 ASSERT studio.studio_project_learning_status(loc,'substo',actor,run_id)->>'reason'='provider_wait';
 ASSERT studio.studio_knowledge_agent_device_command(token,'substo','claim',admission)='[]';

 -- A Mac with only the local adapter can claim both tasks, and old companions
 -- cannot claim them even when a subscription is also in the Research order.
 UPDATE studio.studio_devices SET report=(report-'knowledgeAgentProviders')||jsonb_build_object('knowledgeOllamaModels',models) WHERE id=device;
 ASSERT studio.studio_knowledge_agent_device_command(token,'substo','claim',admission-'knowledgeProjectOllamaVersion')='[]';
 FOR scope IN 1..2 LOOP
   IF scope=2 THEN
     result:=studio.studio_start_knowledge_project_topic(loc,'substo',actor,gen_random_uuid(),subject,topic,src);
     ASSERT result->>'outcome'='queued',result::text;
     run_id:=(result->>'jobId')::uuid;
   END IF;
   IF scope=2 THEN PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,src,'ask'); END IF;
   ASSERT studio.studio_claim_scheduled_device(token,'substo',admission||'{"resourceMode":"light"}',NULL,NULL)->'jobs'='[]';
   FOR pass IN 1..2 LOOP
     -- The fixture runs in one DO statement. Model the next HTTP claim,
     -- whose statement timestamp follows the enqueue or previous completion.
     UPDATE studio.studio_jobs SET run_after=statement_timestamp() WHERE id=run_id AND status='queued';
     claimed:=studio.studio_claim_scheduled_device(token,'substo',admission||'{"resourceMode":"normal"}',NULL,NULL)#>'{jobs,0}';
     ASSERT claimed->>'id'=run_id::text,coalesce(claimed::text,'no project claim');
     ASSERT claimed#>'{payload,editorialPreferences}'='["Keep plans separate from current orchard rules."]';
     ASSERT NOT claimed::text LIKE '%Prioritize irrigation for triage%';
     ASSERT claimed#>'{route,candidates}'=jsonb_build_array(jsonb_build_object(
       'kind','device_ollama','deviceId',device,'model','orchard:4b','digest',repeat('b',64),'context',16384)),claimed::text;
     IF pass=2 THEN
       ASSERT claimed#>>'{payload,projectRunCommit}'=pin;
       ASSERT (claimed#>>'{payload,runBudget,remainingTokens}')::int < 12000000;
     END IF;
     lease:=jsonb_build_object('workerId','local-project-fixture','jobId',claimed->'id','leaseToken',claimed->'lease_token',
       'capability',claimed#>'{payload,capability}');
     ASSERT studio.studio_knowledge_agent_device_command(token,'substo','extend',lease||'{"leaseSeconds":90}')='true';
     PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||
       jsonb_build_object('tool','project_access','input',jsonb_build_object('commit',pin)));
     saved:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||'{"tool":"read_project_map","input":{}}');
     mark:=base_mark||jsonb_build_object('base',saved->'overviewRevision',
       'history',jsonb_build_object('tip',pin,'base',NULL,'nextOffset',CASE WHEN pass=1 THEN 3 END));
     IF pass=1 THEN mark:=mark||'{"complete":false,"historyPending":true}'; END IF;
     IF scope=2 THEN
       mark:=mark||jsonb_build_object('selection',repeat('c',64),'exchanges',jsonb_build_object(repeat('e',32),repeat('c',64)),
         'exchangeIndex','{}'::jsonb,'exchangesPending',false,'awaitingReply',false);
     END IF;
     PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||
       jsonb_build_object('tool',CASE scope WHEN 1 THEN 'project_overview_checkpoint' ELSE 'project_topic_checkpoint' END,'input',mark));
     part:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||
       jsonb_build_object('tool','read_source_chunk','input',jsonb_build_object('sourceRevisionId',claimed#>>'{payload,sourceRevisionId}')));
     proposal_id:=NULL;
     IF scope=2 AND pass=1 THEN
       result:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||
         jsonb_build_object('tool','propose_change','input',jsonb_build_object('requestKey','local-code','operation','insert',
           'targetTopicId',topic,'projectClaim','current_behavior','text',claim,'reason','Pinned code.',
           'levels',jsonb_build_object('headline',claim,'bullets',(SELECT jsonb_agg(jsonb_build_object(
             'text','**'||label||':** '||claim,'citations','[0]'::jsonb)) FROM unnest(ARRAY['Project scope','Recorded evidence','Observed effect']) label),
             'sentenceSpans',jsonb_build_array(jsonb_build_object('start',0,'end',length(claim),'citations','[0]'::jsonb))),
           'evidenceRefs',jsonb_build_array(jsonb_build_object('codePath','lib/orchard/settings.ts','from',2,'to',2,
             'blob',repeat('c',40),'quote',quote)))));
       proposal_id:=(result->>'proposalId')::uuid;
       ASSERT proposal_id IS NOT NULL,result::text;
     END IF;
     PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',lease||
       jsonb_build_object('tool','complete_intake','input',jsonb_build_object('processedPartIds',jsonb_build_array(part->'partId'),
       'proposalIds',CASE WHEN proposal_id IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(proposal_id) END,'skipReason','Compared with pinned evidence.')));
     body:=jsonb_build_object('knowledgeAgent',true,'capability',lease->'capability','provider','ollama','model','orchard:4b',
       'actualModel','orchard:4b','usage','{"input":110,"cached":0,"output":30}'::jsonb,'wallMs',2);
     BEGIN
       PERFORM studio.studio_knowledge_agent_device_command(token,'substo','complete',lease||
         jsonb_build_object('result',body||'{"provider":"codex","model":"native-default","actualModel":"native-default"}'));
       RAISE EXCEPTION 'Vendor completion was accepted';
     EXCEPTION WHEN SQLSTATE 'KA007' THEN NULL;
     END;
     ASSERT studio.studio_knowledge_agent_device_command(token,'substo','complete',lease||jsonb_build_object('result',body))='true';
     ASSERT studio.studio_knowledge_agent_device_command(token,'substo','complete',lease||jsonb_build_object('result',body))='true';
     IF proposal_id IS NOT NULL THEN
       SELECT c.id,c.idempotency_key::uuid INTO STRICT change_id,proposal_id FROM studio.studio_knowledge_changes c
         WHERE c.location_id=loc AND c.receipt->>'sourceIntakeJobId'=run_id::text AND c.status='pending';
       discussion.location_id:=loc; discussion.app:='substo'; discussion.actor:=actor; discussion.subject_id:=subject; discussion.discussion_id:=change_id;
       ASSERT studio.studio_knowledge_discussion_context(discussion) IS NULL;
       BEGIN
         PERFORM studio.studio_ask_knowledge(loc,'substo',actor,gen_random_uuid(),subject,NULL,
           'Explain the proposed orchard limit.','subject',proposal_id,2);
         RAISE EXCEPTION 'Local-only discussion queued a model job';
       EXCEPTION WHEN SQLSTATE 'P0002' THEN NULL;
       END;
       ASSERT studio.studio_apply_knowledge_update(loc,'substo',actor,gen_random_uuid(),proposal_id,'owner','{}')->>'outcome'='applied';
       ASSERT EXISTS (SELECT FROM studio.studio_knowledge_statement_heads h
         JOIN studio.studio_knowledge_statement_evidence se ON (se.location_id,se.statement_id)=(h.location_id,h.id)
         WHERE (h.location_id,h.topic_id,h.statement)=(loc,topic,claim) AND
         studio.studio_knowledge_resolve_evidence(loc,'substo',actor,h.id,se.revision_no,se.evidence_id)->>'quote'=quote);
     END IF;
     ASSERT (SELECT provider='ollama' AND model='orchard:4b' AND input_tokens=110 AND output_tokens=30
       FROM studio.studio_knowledge_run_usage WHERE job_id=run_id AND lease_token=(claimed->>'lease_token')::uuid);
   END LOOP;
   ASSERT studio.studio_project_learning_status(loc,'substo',actor,run_id)->>'passes'='2';
 END LOOP;
 ASSERT (SELECT cursor->>'commit' FROM studio.studio_knowledge_subject_sources WHERE id=src)=pin;
 ASSERT (SELECT cursor#>>ARRAY['projectTopics',topic::text,'exchanges',repeat('e',32)] FROM studio.studio_knowledge_subject_sources WHERE id=src)=repeat('c',64);
 SELECT c.idempotency_key::uuid INTO STRICT proposal_id FROM studio.studio_knowledge_changes c
   WHERE (c.location_id,c.id)=(loc,change_id);
 ASSERT studio.studio_undo_knowledge_update(loc,'substo',actor,gen_random_uuid(),proposal_id)->>'outcome'='undone';
 ASSERT studio.studio_knowledge_editorial_memory(loc,'substo',actor,subject)->'observations'='[]';
 original:=convert_to(long_paste,'UTF8');
 ASSERT studio.studio_queue_knowledge_intake(loc,'substo',actor,subject,topic,submission,original,long_paste,true)=submission;
 ASSERT studio.studio_queue_knowledge_intake(loc,'substo',actor,subject,topic,submission,original,long_paste,true)=submission;
 ASSERT (SELECT count(*)>1 AND max(octet_length(u.body))<=4096
    AND string_agg(convert_from(u.body,'UTF8'),'' ORDER BY u.ordinal)=long_paste
   FROM studio.studio_knowledge_paste_units u
   JOIN studio.studio_knowledge_paste_runs r ON (u.location_id,u.version_id)=(r.location_id,r.version_id)
   WHERE (r.location_id,r.submission_id)=(loc,submission) AND r.local_only);
END $$;
ROLLBACK;
