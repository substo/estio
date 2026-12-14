BEGIN;
\ir knowledge-phase6-paste-fixture.sql
CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$ SELECT true $$;

CREATE FUNCTION pg_temp.editorial_stage(loc text,actor text,token text,subject uuid,passage text)
RETURNS jsonb LANGUAGE sql AS $$
 SELECT pg_temp.stage(loc,actor,token,subject,subject,passage,jsonb_build_object('reads','[]'::jsonb,
   'changes',jsonb_build_array(jsonb_build_object('key','orchard-editorial','op','add','quote',passage,'text',passage,'base','{}'::jsonb))))
$$;

CREATE FUNCTION pg_temp.editorial_claim(loc text,actor text,token text,subject uuid,caps jsonb,passage text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE submission uuid:=gen_random_uuid(); job uuid; claim jsonb;
BEGIN
 PERFORM studio.studio_queue_knowledge_intake(loc,'substo',actor,subject,subject,submission,convert_to(passage,'UTF8'),passage);
 SELECT job_id INTO STRICT job FROM studio.studio_knowledge_paste_runs WHERE location_id=loc AND submission_id=submission;
 UPDATE studio.studio_jobs SET run_after=statement_timestamp() WHERE id=job;
 claim:=studio.studio_priority_device_command(token,'substo','claim',caps)->0;
 ASSERT claim->>'id'=job::text,coalesce(claim::text,'No lease');
 -- Close this synthetic inspection job. Every Review input uses real completion.
 UPDATE studio.studio_jobs SET status='failed',finished_at=clock_timestamp(),lease_token=NULL,lease_owner=NULL,lease_expires_at=NULL
 WHERE location_id=loc AND id=job;
 RETURN claim;
END $$;

DO $$
<<editorial_check>>
DECLARE
 loc text:='phase6-editorial'; actor text:='phase6-editorial-owner'; token text:=repeat('95',32);
 peer text:='phase6-editorial-peer'; peer_token text:=repeat('96',32); mac uuid; peer_mac uuid;
 outside text:='phase6-editorial-outside'; subject uuid; other uuid; foreign_subject uuid;
 staged jsonb; receipt uuid; undo_receipt uuid; seed uuid; old_request uuid; old_receipt uuid; memory jsonb;
 erase_plan jsonb; erase_request uuid; decision jsonb; proposal jsonb; snap jsonb; rule jsonb; claim jsonb; triage jsonb;
 explicit_rule jsonb;
 spring text:='The orchard office regularly opens on Mondays.'; summer text:='The orchard gate normally opens on Fridays.';
 autumn text:='The south orchard entrance usually opens on Tuesdays.';
 caps jsonb:='{"workerId":"editorial-lease","limit":1,"leaseSeconds":90,"knowledgeAgentReady":true,
    "knowledgeProjectAccessVersion":1,"knowledgeAgentBudgetVersion":1,"knowledgeProjectTopicVersion":1,"knowledgeProjectOverviewVersion":1,"knowledgeProjectContinuationVersion":1}';
BEGIN
 PERFORM studio.studio_create_substo_location(loc,'Orchard editorial fixture',actor);
 PERFORM studio.studio_create_substo_location(outside,'Other orchard editorial fixture',actor);
 subject:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Orchard editorial','product',ARRAY['feature'])->>'topicId')::uuid;
 other:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Other orchard','product',ARRAY['feature'])->>'topicId')::uuid;
 foreign_subject:=(studio.studio_create_knowledge_subject(outside,'substo',actor,gen_random_uuid(),'Foreign orchard','product',ARRAY['feature'])->>'topicId')::uuid;
 PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,NULL,'ask');
 INSERT INTO studio.studio_knowledge_agent_locations VALUES(loc);
 mac:=public.test_knowledge_agent_pair(loc,actor,'KBPREFRX',token);
 INSERT INTO studio.studio_location_members(location_id,location_app,clerk_user_id,role) VALUES(loc,'substo',peer,'admin');
 peer_mac:=public.test_knowledge_agent_pair(loc,peer,'KBPREFRY',peer_token);
 UPDATE studio.studio_devices SET seen_at=statement_timestamp(),report=report||
   '{"knowledgeAgentVersion":1,"knowledgeProjectAccessVersion":1,"knowledgeProjectTopicVersion":1,"knowledgeProjectOverviewVersion":1,"knowledgeProjectContinuationVersion":1,"knowledgeAgentPasteVersion":2,"deviceAiRouteVersion":1,"knowledgeAgentBudgetVersion":1,
     "knowledgeAgentProviders":["codex"],"handlers":["studio.text_run","studio.knowledge_agent"]}'
 WHERE id IN (mac,peer_mac);
 ASSERT studio.studio_knowledge_editorial_memory(loc,'substo',actor,subject)='{"rules":[],"suggestions":[],"observations":[]}';
 ASSERT NOT has_function_privilege('authenticated','studio.studio_knowledge_editorial_memory(text,text,text,uuid,text,jsonb)','EXECUTE');
 ASSERT NOT has_table_privilege('service_role','studio.studio_knowledge_editorial_rules','SELECT');

 staged:=pg_temp.editorial_stage(loc,actor,token,subject,spring);
 old_receipt:=pg_temp.receipt(loc,staged,'orchard-editorial');
 old_request:=gen_random_uuid();
 decision:=studio.studio_apply_knowledge_update(loc,'substo',actor,old_request,old_receipt,'owner',jsonb_build_object('text',replace(spring,' regularly','')));
 ASSERT decision->>'outcome'='applied',decision::text;
 ASSERT studio.studio_apply_knowledge_update(loc,'substo',actor,old_request,old_receipt,'owner',jsonb_build_object('text',replace(spring,' regularly','')))->>'replayed'='true';
 memory:=studio.studio_knowledge_editorial_memory(loc,'substo',actor,subject);
 ASSERT jsonb_array_length(memory->'observations')=1 AND memory->'suggestions'='[]',memory::text;
 ASSERT memory#>>'{observations,0,pattern}'='concise',memory::text;
 ASSERT NOT memory::text LIKE '%regularly%';

 staged:=pg_temp.editorial_stage(loc,actor,token,subject,summer);
 undo_receipt:=pg_temp.receipt(loc,staged,'orchard-editorial');
 ASSERT studio.studio_apply_knowledge_update(loc,'substo',actor,gen_random_uuid(),undo_receipt,'owner',jsonb_build_object('text',replace(summer,' normally','')))->>'outcome'='applied';
 memory:=studio.studio_knowledge_editorial_memory(loc,'substo',actor,subject);
 proposal:=memory#>'{suggestions,0}';
 ASSERT proposal->>'count'='2' AND proposal->>'pattern'='concise' AND jsonb_array_length(proposal->'receipts')=2,memory::text;
 ASSERT NOT proposal::text LIKE '%on Fridays%';

 old_request:=gen_random_uuid();
 ASSERT studio.studio_undo_knowledge_update(loc,'substo',actor,old_request,undo_receipt)->>'outcome'='undone';
 ASSERT studio.studio_undo_knowledge_update(loc,'substo',actor,old_request,undo_receipt)->>'replayed'='true';
 memory:=studio.studio_knowledge_editorial_memory(loc,'substo',actor,subject);
 ASSERT memory->'suggestions'='[]' AND jsonb_array_length(memory->'observations')=3,memory::text;
 ASSERT memory->'observations' @> '[{"signal":"undo"},{"signal":"edit","active":false}]';
 BEGIN
   PERFORM studio.studio_knowledge_editorial_memory(loc,'substo',actor,subject,'confirm',proposal);
   RAISE EXCEPTION 'Stale suggestion was confirmed after Undo';
 EXCEPTION WHEN serialization_failure THEN NULL;
 END;

 staged:=pg_temp.editorial_stage(loc,actor,token,subject,autumn);
 receipt:=pg_temp.receipt(loc,staged,'orchard-editorial');
 SELECT submission_id INTO STRICT seed FROM studio.studio_knowledge_paste_versions WHERE location_id=loc AND id=(staged->>'version')::uuid;
 ASSERT studio.studio_apply_knowledge_update(loc,'substo',actor,gen_random_uuid(),receipt,'owner',jsonb_build_object('text',replace(autumn,' usually','')))->>'outcome'='applied';
 proposal:=studio.studio_knowledge_editorial_memory(loc,'substo',actor,subject)#>'{suggestions,0}';
 ASSERT proposal->>'pattern'='concise' AND proposal->>'count'='2';
 memory:=studio.studio_knowledge_editorial_memory(loc,'substo',actor,subject,'confirm',proposal);
 rule:=memory#>'{rules,0}';
 ASSERT rule->'active'='true' AND jsonb_array_length(rule->'receipts')=2 AND memory->'suggestions'='[]',memory::text;

 -- Read the rule through the real claimed job, with normal routing and Ask first intact.
 triage:=jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'text','Prioritize orchard permit changes for Review.'));
 PERFORM studio.studio_save_knowledge_triage_preferences(loc,'substo',actor,gen_random_uuid(),subject,triage);
 claim:=pg_temp.editorial_claim(loc,actor,token,subject,caps,'An orchard has a north fence.');
 ASSERT claim#>'{payload,editorialPreferences}'=jsonb_build_array(rule->>'instruction'),coalesce(claim::text,'No lease');
 ASSERT claim#>>'{route,candidates,0,kind}'='device_codex';
 ASSERT NOT claim::text LIKE '%Prioritize orchard permit changes%';
 ASSERT (SELECT rules=triage FROM studio.studio_knowledge_triage_preferences WHERE location_id=loc AND subject_id=subject);
 ASSERT (SELECT NOT j.payload ? 'editorialPreferences' FROM studio.studio_jobs j WHERE j.id=(claim->>'id')::uuid);
 ASSERT studio.studio_knowledge_resolve_learning_mode(loc,subject,'{}')->>'mode'='ask';

 memory:=studio.studio_knowledge_editorial_memory(loc,'substo',actor,subject,'edit',rule||'{"instruction":"Use one concise sentence for each orchard fact."}');
 snap:=memory#>'{rules,0}';
 ASSERT snap->>'version'='2' AND snap->>'instruction'='Use one concise sentence for each orchard fact.';
 claim:=pg_temp.editorial_claim(loc,actor,token,subject,caps,'An orchard has a south fence.');
 ASSERT claim#>'{payload,editorialPreferences}'=jsonb_build_array(snap->>'instruction');
 claim:=pg_temp.editorial_claim(loc,peer,peer_token,subject,caps,'An orchard has an east fence.');
 ASSERT NOT (claim->'payload') ? 'editorialPreferences';
 claim:=pg_temp.editorial_claim(loc,actor,token,other,caps,'An orchard has a west fence.');
 ASSERT NOT (claim->'payload') ? 'editorialPreferences';
 ASSERT studio.studio_knowledge_editorial_memory(loc,'substo',peer,subject)='{"rules":[],"suggestions":[],"observations":[]}';
 ASSERT studio.studio_knowledge_editorial_memory(loc,'substo',actor,other)->'rules'='[]';
 ASSERT studio.studio_knowledge_editorial_memory(outside,'substo',actor,foreign_subject)->'rules'='[]';
 staged:=pg_temp.editorial_stage(loc,peer,peer_token,subject,'The orchard reserves one plot for training.');
 decision:=studio.studio_dismiss_knowledge_update(loc,'substo',actor,gen_random_uuid(),
   pg_temp.receipt(loc,staged,'orchard-editorial'));
 ASSERT decision->>'outcome'='dismissed';
 ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_editorial_observations
   WHERE location_id=loc AND change_id=(decision->>'changeId')::uuid);
 BEGIN
   PERFORM studio.studio_knowledge_editorial_memory(outside,'substo',actor,subject);
   RAISE EXCEPTION 'Cross-Location subject was accepted';
 EXCEPTION WHEN no_data_found THEN NULL;
 END;
 UPDATE studio.studio_location_members SET role='member'
 WHERE (location_id,location_app,clerk_user_id)=(loc,'substo',peer);
 BEGIN
   PERFORM studio.studio_knowledge_editorial_memory(loc,'substo',peer,subject,'add','{"instruction":"Turn on automatic approval."}');
   RAISE EXCEPTION 'Member changed editorial memory';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;

 erase_plan:=studio.studio_preview_knowledge_erasure(loc,'substo',actor,'paste',seed);
 erase_request:=gen_random_uuid();
 decision:=studio.studio_request_knowledge_erasure(loc,'substo',actor,erase_request,'paste',seed,1,erase_plan->>'stamp');
 ASSERT decision->>'outcome'='accepted',decision::text;
 memory:=studio.studio_knowledge_editorial_memory(loc,'substo',actor,subject);
 ASSERT memory->'rules'='[]' AND memory->'suggestions'='[]' AND NOT memory::text LIKE '%'||receipt||'%',memory::text;
 ASSERT (SELECT c.result->>'outcome'='erased' AND c.receipt IS NULL FROM studio.studio_knowledge_changes c
   WHERE (c.location_id,c.idempotency_key)=(loc,editorial_check.receipt::text));

 claim:=pg_temp.editorial_claim(loc,actor,token,subject,caps,'The orchard fence has three gates.');
 ASSERT NOT (claim->'payload') ? 'editorialPreferences';

 -- The Undo above produced one independent recheck observation for an Add.
 -- One explicit skip adds the second. The duplicate import cannot add a third.
 FOR i IN 1..3 LOOP
   autumn:=CASE WHEN i<3 THEN 'An orchard has a visitor kiosk.' ELSE 'An orchard has a visitor trail.' END;
   staged:=pg_temp.editorial_stage(loc,actor,token,subject,autumn);
   receipt:=pg_temp.receipt(loc,staged,'orchard-editorial');
   IF i<>2 THEN
     old_request:=gen_random_uuid();
     ASSERT studio.studio_dismiss_knowledge_update(loc,'substo',actor,old_request,receipt)->>'outcome'='dismissed';
     ASSERT studio.studio_dismiss_knowledge_update(loc,'substo',actor,old_request,receipt)->>'replayed'='true';
   END IF;
   memory:=studio.studio_knowledge_editorial_memory(loc,'substo',actor,subject);
   ASSERT memory#>>'{suggestions,0,count}'=CASE WHEN i<3 THEN '2' ELSE '3' END,memory::text;
   ASSERT (SELECT count(*) FROM jsonb_array_elements(memory->'observations') x WHERE x->>'signal'='skip')
     =CASE WHEN i<3 THEN 1 ELSE 2 END,memory::text;
 END LOOP;
 proposal:=memory#>'{suggestions,0}';
 ASSERT proposal->>'pattern'='check_add';
 memory:=studio.studio_knowledge_editorial_memory(loc,'substo',actor,subject,'confirm',proposal);
 rule:=memory#>'{rules,0}';
 memory:=studio.studio_knowledge_editorial_memory(loc,'substo',actor,subject,'forget',rule);
 ASSERT memory->'rules'='[]' AND memory->'suggestions'='[]',memory::text;
 claim:=pg_temp.editorial_claim(loc,actor,token,subject,caps,'Five volunteers maintain the orchard grounds.');
 ASSERT NOT (claim->'payload') ? 'editorialPreferences';
 staged:=pg_temp.editorial_stage(loc,actor,token,subject,'An orchard has a visitor kiosk.');
 staged:=pg_temp.editorial_stage(loc,actor,token,subject,'An orchard has a visitor map.');
 ASSERT studio.studio_dismiss_knowledge_update(loc,'substo',actor,gen_random_uuid(),
   pg_temp.receipt(loc,staged,'orchard-editorial'))->>'outcome'='dismissed';
 ASSERT studio.studio_knowledge_editorial_memory(loc,'substo',actor,subject)->'suggestions'='[]';

 -- A fresh instruction has independent provenance and remains after source erasure.
 explicit_rule:=jsonb_build_object('id',gen_random_uuid(),'instruction','Keep future plans separate from current orchard rules.');
 memory:=studio.studio_knowledge_editorial_memory(loc,'substo',actor,subject,'add',explicit_rule);
 ASSERT studio.studio_knowledge_editorial_memory(loc,'substo',actor,subject,'add',explicit_rule)=memory;
 ASSERT memory#>'{rules,0,pattern}'='null' AND memory#>'{rules,0,receipts}'='[]';
 claim:=pg_temp.editorial_claim(loc,actor,token,subject,caps,'The orchard opens in February.');
 ASSERT claim#>'{payload,editorialPreferences}'=jsonb_build_array(memory#>>'{rules,0,instruction}');
 ASSERT studio.studio_knowledge_editorial_memory(loc,'substo',actor,subject,'forget',memory#>'{rules,0}')->'rules'='[]';
 RAISE NOTICE 'Editorial Review replay, independent evidence, Undo, claim, authority, erasure and forget passed.';
END $$;
ROLLBACK;
