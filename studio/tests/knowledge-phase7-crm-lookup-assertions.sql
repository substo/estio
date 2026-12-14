BEGIN;
\ir knowledge-phase6-paste-fixture.sql
\ir knowledge-phase4-source-fixture.sql

CREATE FUNCTION pg_temp.add_crm_fact(loc text,actor text,token text,subject uuid,topic uuid,quote text,fact text,extra jsonb DEFAULT '{}')
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_temp.stage(loc,actor,token,subject,topic,quote,jsonb_build_object('reads','[]'::jsonb,
   'changes',jsonb_build_array(jsonb_build_object('key','crm-fact','op','add','quote',quote,
     'text',fact,'base','{}'::jsonb,'extra',extra))));
END $$;

DO $$
DECLARE loc text:='phase7-crm'; actor text:='phase7-crm-staff'; token text:=encode(sha256(convert_to('phase7-crm-test-only','UTF8')),'hex');
 mac uuid; subject uuid; hidden_subject uuid; private_topic uuid; local_subject uuid;
 quote text:='Airport does not permit transfers. '||repeat('x',310)||'💡 Only after June.';
 fact text:='Airport transfers follow CRM_STAFF_ONLY_MARKER rules.';
 found jsonb; pin jsonb; saved jsonb; stmt uuid; rev bigint; ev uuid; next_revision bigint;
 watch_subject uuid; watch uuid; watch_token uuid; watch_lease uuid:=gen_random_uuid(); job uuid; article uuid; binding uuid;
 watch_fact jsonb; claim jsonb; intake jsonb; lease jsonb; watched text:='Airport baggage desks open on Monday (CRM_SOURCE_MARKER).';
BEGIN
 PERFORM studio.studio_create_substo_location(loc,'Synthetic Substo CRM',actor);
 PERFORM studio.studio_create_substo_location('crm-neighbor','Synthetic other location',actor);
 INSERT INTO public."Location"(id,name,"updatedAt") VALUES('crm-estio','Synthetic Estio CRM',now());
 INSERT INTO public."User"(id,"clerkId",email)
 VALUES('crm-estio-staff','crm-estio-staff','crm-estio@example.test');
 INSERT INTO public."_LocationToUser"("A","B") VALUES('crm-estio','crm-estio-staff');
 INSERT INTO public."UserLocationRole"(id,"locationId","userId",role,"updatedAt")
 VALUES('crm-estio-role','crm-estio','crm-estio-staff','MEMBER',now());

 INSERT INTO studio.studio_knowledge_agent_locations VALUES(loc);
 mac:=public.test_knowledge_agent_pair(loc,actor,'SCRNCKCX',token);
 UPDATE studio.studio_devices SET seen_at=statement_timestamp(),report=report||
   '{"knowledgeAgentVersion":1,"knowledgeAgentPasteVersion":2,"deviceAiRouteVersion":1,"knowledgeAgentBudgetVersion":1,
     "knowledgeProjectAccessVersion":1,"knowledgeProjectTopicVersion":1,"knowledgeProjectOverviewVersion":1,
     "knowledgeProjectContinuationVersion":1,"knowledgeAgentAnswerVersion":2,"knowledgeAgentConversationVersion":1,
     "knowledgeAgentProviders":["codex"],"handlers":["studio.text_run","studio.knowledge_agent"]}'
 WHERE id=mac;
 subject:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Airport','product',ARRAY['feature'])->>'topicId')::uuid;
 hidden_subject:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'CRM_PRIVATE_SUBJECT','product',ARRAY['feature'])->>'topicId')::uuid;
 local_subject:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'CRM_LOCAL_SUBJECT','product',ARRAY['feature'])->>'topicId')::uuid;
 private_topic:=(studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,subject,'CRM_PRIVATE_TOPIC')->>'topicId')::uuid;
 PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,NULL,'auto');
 PERFORM pg_temp.add_crm_fact(loc,actor,token,subject,subject,quote,fact);
 PERFORM pg_temp.add_crm_fact(loc,actor,token,subject,subject,'Airport permits expired in 2024 (CRM_EXPIRED_MARKER).','Airport permits expired in 2024 (CRM_EXPIRED_MARKER).',
   '{"effectiveDate":"2024-01-01","effectiveUntil":"2025-01-01"}');
 PERFORM pg_temp.add_crm_fact(loc,actor,token,subject,subject,'Airport limits will rise in 2099 (CRM_FUTURE_MARKER).','Airport limits will rise in 2099 (CRM_FUTURE_MARKER).',
   '{"effectiveDate":"2099-01-01","claimScope":"Future rules"}');
 PERFORM pg_temp.add_crm_fact(loc,actor,token,subject,private_topic,'Airport staff badges have a separate limit (CRM_PRIVATE_MARKER).','Airport staff badges have a separate limit (CRM_PRIVATE_MARKER).');
 PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,NULL,'ask');
 PERFORM pg_temp.add_crm_fact(loc,actor,token,subject,subject,'Airport plans a different approval step (CRM_PENDING_MARKER).','Airport plans a different approval step (CRM_PENDING_MARKER).');
 UPDATE studio.studio_knowledge_topics SET payload=payload||'{"visibility":"private"}' WHERE (location_id,id)=(loc,hidden_subject);
 UPDATE studio.studio_knowledge_topics SET payload=payload||'{"visibility":"restricted"}' WHERE (location_id,id)=(loc,private_topic);
 PERFORM studio.studio_queue_knowledge_intake(loc,'substo',actor,local_subject,local_subject,gen_random_uuid(),
   convert_to('CRM_LOCAL_ONLY_MARKER','UTF8'),'CRM_LOCAL_ONLY_MARKER',true);

 ASSERT studio.studio_crm_knowledge_lookup(loc,'substo',actor,'subjects')=
   jsonb_build_object('subjects',jsonb_build_array(jsonb_build_object('id',subject,'name','Airport')));
 ASSERT studio.studio_crm_knowledge_lookup('crm-estio','estio','crm-estio-staff','subjects')='{"subjects":[]}';
 ASSERT studio.studio_crm_knowledge_lookup('crm-estio','estio','crm-estio-staff','confirm')='{"ok":true}';

 found:=studio.studio_crm_knowledge_lookup(loc,'substo',actor,'search',subject,'airport');
 ASSERT jsonb_array_length(found->'items')=1 AND found#>>'{items,0,text}'=fact,found::text;
 ASSERT found::text NOT LIKE '%💡%' AND found::text NOT LIKE '%CRM_PRIVATE%';
 pin:=found#>'{items,0}'; stmt:=(pin->>'statementId')::uuid; rev:=(pin->>'revision')::bigint; ev:=(pin->>'evidenceId')::uuid;
 ASSERT (pin-ARRAY['statementId','revision','evidenceId','text'])='{}';
 ASSERT studio.studio_crm_knowledge_lookup(loc,'substo',actor,'search',subject,'zoological unrelated')='{"items":[]}';
 saved:=studio.studio_crm_knowledge_lookup(loc,'substo',actor,'citation',subject,NULL,stmt,rev,ev);
 ASSERT saved->>'quote'=quote AND saved->>'statementText'=fact AND (saved->>'revision')::bigint=rev,saved::text;
 ASSERT saved->'byteRange'=jsonb_build_object('start',0,'end',octet_length(quote));
 ASSERT saved#>>'{source,url}' IS NULL AND saved#>>'{source,recordId}' IS NULL
   AND NOT (saved->'source' ? 'pasteId') AND NOT (saved ? 'retained');
 ASSERT studio.studio_crm_knowledge_lookup(loc,'substo',actor,'citation',subject,NULL,stmt,rev+1,ev) IS NULL;
 ASSERT studio.studio_crm_knowledge_lookup(loc,'substo',actor,'citation',subject,NULL,stmt,rev,gen_random_uuid()) IS NULL;
 ASSERT studio.studio_crm_knowledge_lookup('crm-neighbor','substo',actor,'citation',subject,NULL,stmt,rev,ev) IS NULL;

 -- Current evidence from an external source must disappear if its binding loses staff visibility or becomes local-only.
 watch_subject:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Airport desk','product',ARRAY['feature'])->>'topicId')::uuid;
 PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,watch_subject,NULL,'auto');
 intake:=jsonb_build_object('subjectId',watch_subject,'sourceType','web_page','authority','official','cadenceHours',24,
   'target','{"url":"https://example.test/airport-baggage"}'::jsonb);
 watch:=(studio.studio_knowledge_watch_command(loc,'substo',actor,gen_random_uuid(),'create',intake)->>'id')::uuid;
 PERFORM studio.studio_knowledge_watch_command(loc,'substo',actor,gen_random_uuid(),'run',intake||jsonb_build_object('id',watch));
 SELECT (target#>>'{_watch,token}')::uuid INTO STRICT watch_token FROM studio.studio_knowledge_watches WHERE id=watch;
 UPDATE studio.studio_jobs SET status='running',lease_owner='crm-watch',lease_token=watch_lease,
   lease_expires_at=clock_timestamp()+interval '60 seconds'
 WHERE location_id=loc AND idempotency_key='knowledge-watch:'||watch_token;
 article:=(studio.studio_save_knowledge_watch_evidence(loc,watch,watch_token,watch_lease,'https://example.test/airport-baggage',
   repeat('a',64),'Airport baggage',jsonb_build_object('description',watched),false)->>'id')::uuid;
 job:=studio.studio_offer_knowledge_watch_intake(loc,watch,watch_token,watch_lease,article);
 claim:=studio.studio_priority_device_command(token,'substo','claim',
   '{"workerId":"crm-fixture","limit":1,"leaseSeconds":90,"knowledgeAgentReady":true,"knowledgeAgentBudgetVersion":1,
     "knowledgeProjectAccessVersion":1,"knowledgeProjectTopicVersion":1,"knowledgeProjectOverviewVersion":1,"knowledgeProjectContinuationVersion":1}') -> 0;
 ASSERT claim->>'id'=job::text,coalesce(claim::text,'No source intake lease');
 lease:=jsonb_build_object('workerId','crm-fixture','jobId',job,'leaseToken',claim->'lease_token',
   'capability',claim#>'{payload,capability}');
 ASSERT pg_temp.phase4_complete(token,pg_temp.phase4_stage(token,lease,watch_subject,watched,watched));
 watch_fact:=studio.studio_crm_knowledge_lookup(loc,'substo',actor,'search',watch_subject,'baggage')#>'{items,0}';
 ASSERT watch_fact->>'text'=watched,coalesce(watch_fact::text,'Missing watched fact');
 SELECT id INTO STRICT binding FROM studio.studio_knowledge_subject_sources WHERE (location_id,watch_id)=(loc,watch);
 UPDATE studio.studio_knowledge_subject_sources SET visibility='restricted' WHERE (location_id,id)=(loc,binding);
 ASSERT studio.studio_crm_knowledge_lookup(loc,'substo',actor,'search',watch_subject,'baggage')='{"items":[]}';
 ASSERT studio.studio_crm_knowledge_lookup(loc,'substo',actor,'citation',watch_subject,NULL,
   (watch_fact->>'statementId')::uuid,(watch_fact->>'revision')::bigint,(watch_fact->>'evidenceId')::uuid) IS NULL;
 UPDATE studio.studio_knowledge_subject_sources SET visibility='location',locator=locator||'{"grant":{"policy":{"localOnly":true}}}'
 WHERE (location_id,id)=(loc,binding);
 ASSERT studio.studio_crm_knowledge_lookup(loc,'substo',actor,'search',watch_subject,'baggage')='{"items":[]}';
 ASSERT studio.studio_crm_knowledge_lookup(loc,'substo',actor,'citation',watch_subject,NULL,
   (watch_fact->>'statementId')::uuid,(watch_fact->>'revision')::bigint,(watch_fact->>'evidenceId')::uuid) IS NULL;

 -- A repeated quote on a newer effective revision never substitutes for the requested revision.
 next_revision:=rev+1;
 INSERT INTO studio.studio_knowledge_statement_revisions(location_id,statement_id,revision_no,full_text,level_state,reason,original_status)
 VALUES(loc,stmt,next_revision,fact,'derive','New fixture revision','approved');
 INSERT INTO studio.studio_knowledge_statement_evidence(location_id,statement_id,revision_no,evidence_id,payload,snapshot,authority,relation)
 SELECT location_id,statement_id,next_revision,evidence_id,payload,snapshot,authority,relation
 FROM studio.studio_knowledge_statement_evidence WHERE (location_id,statement_id,revision_no,evidence_id)=(loc,stmt,rev,ev);
 INSERT INTO studio.studio_knowledge_quote_anchors(location_id,statement_id,revision_no,evidence_id,status,unit_kind,unit_id,
   excerpt_id,unit_hash,start_byte,end_byte,quote,native_position_verified,reason,paste_version_id,paste_ordinal)
 SELECT location_id,statement_id,next_revision,evidence_id,status,unit_kind,unit_id,excerpt_id,unit_hash,start_byte,end_byte,
   studio.studio_knowledge_quote_anchors.quote,native_position_verified,reason,paste_version_id,paste_ordinal
 FROM studio.studio_knowledge_quote_anchors WHERE (location_id,statement_id,revision_no,evidence_id)=(loc,stmt,rev,ev);
 UPDATE studio.studio_knowledge_statements SET head_revision=next_revision WHERE (location_id,id)=(loc,stmt);
 ASSERT studio.studio_crm_knowledge_lookup(loc,'substo',actor,'citation',subject,NULL,stmt,rev,ev) IS NULL;
 ASSERT studio.studio_crm_knowledge_lookup(loc,'substo',actor,'search',subject,'airport')#>>'{items,0,revision}'=next_revision::text;
 ASSERT studio.studio_crm_knowledge_lookup(loc,'substo',actor,'citation',subject,NULL,stmt,next_revision,ev)->>'quote'=quote;

 UPDATE studio.studio_knowledge_topics SET payload=payload||'{"visibility":"restricted"}' WHERE (location_id,id)=(loc,subject);
 ASSERT studio.studio_crm_knowledge_lookup(loc,'substo',actor,'citation',subject,NULL,stmt,next_revision,ev) IS NULL;
 BEGIN
   PERFORM studio.studio_crm_knowledge_lookup(loc,'substo',actor,'search',local_subject,'airport');
   RAISE EXCEPTION 'Local-only subject reached staff lookup';
 EXCEPTION WHEN no_data_found THEN NULL; END;
 BEGIN
   PERFORM studio.studio_crm_knowledge_lookup(loc,'estio',actor,'subjects');
   RAISE EXCEPTION 'Wrong app accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
   PERFORM studio.studio_crm_knowledge_lookup(loc,'substo','crm-denied','subjects');
   RAISE EXCEPTION 'Denied Account accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;

 DELETE FROM public."UserLocationRole" WHERE "locationId"=loc;
 BEGIN
   PERFORM studio.studio_crm_knowledge_lookup(loc,'substo',actor,'confirm');
   RAISE EXCEPTION 'Revoked Account confirmed a late response';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 ASSERT NOT has_function_privilege('authenticated',
   'studio.studio_crm_knowledge_lookup(text,text,text,text,uuid,text,uuid,bigint,uuid)','EXECUTE');
 RAISE NOTICE 'PHASE7-CRM-HIT %',pin;
 RAISE NOTICE 'PHASE7-CRM-EVIDENCE %',saved;
END $$;
ROLLBACK;
