BEGIN;
\ir knowledge-phase6-maintenance-fixture.sql

DO $$
DECLARE loc text:='phase6-maintenance'; actor text:='phase6-maintenance-owner'; token text:=repeat('93',32);
  member text:='phase6-maintenance-member'; outsider text:='not-the-maintenance-owner';
  subject uuid; other uuid; a uuid; b uuid; child uuid; local_device uuid; split_id uuid; moved uuid;
  grant_id uuid; other_grant uuid; paste_grant timestamptz;
  request uuid:=gen_random_uuid(); job uuid; ask_job uuid; claim jsonb; lease jsonb; old_lease jsonb; context jsonb;
  result jsonb; change jsonb; proposal jsonb; body jsonb; saved jsonb; evidence jsonb; edit jsonb; item text; quality jsonb;
  fact_day text:=(statement_timestamp() AT TIME ZONE 'UTC')::date::text;
BEGIN
 PERFORM studio.studio_create_substo_location(loc,'Orchard maintenance fixture',actor);
 INSERT INTO studio.studio_knowledge_agent_locations VALUES(loc);
 INSERT INTO studio.studio_location_members(location_id,location_app,clerk_user_id,role) VALUES(loc,'substo',member,'member');
 local_device:=public.test_knowledge_agent_pair(loc,actor,'KBVRDXAK',token);
 UPDATE studio.studio_devices SET seen_at=statement_timestamp(),report=report||
   '{"knowledgeAgentVersion":1,"knowledgeAgentPasteVersion":2,"deviceAiRouteVersion":1,"knowledgeAgentBudgetVersion":1,
     "knowledgeProjectAccessVersion":1,"knowledgeProjectTopicVersion":1,"knowledgeProjectOverviewVersion":1,"knowledgeProjectContinuationVersion":1,
     "knowledgeAgentAnswerVersion":2,"knowledgeAgentProviders":["codex"],"knowledgeMaintenanceVersion":1,"handlers":["studio.text_run","studio.knowledge_agent"]}'
 WHERE id=local_device;

 subject:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Orchard permits','product',ARRAY['feature'])->>'topicId')::uuid;
 other:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Foreign orchard','product',ARRAY['feature'])->>'topicId')::uuid;
 a:=(studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,subject,'Permits')->>'topicId')::uuid;
 b:=(studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,subject,'Orchard access')->>'topicId')::uuid;
 child:=(studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,a,'Entry routes')->>'topicId')::uuid;
 FOREACH item IN ARRAY ARRAY['Permit applications close on Mondays.','The permit office accepts postal applications.',
   'Visitors must show a permit at the east orchard gate.','The gate opens at noon for permit holders.'] LOOP
   PERFORM pg_temp.stage(loc,actor,token,subject,CASE WHEN item LIKE '%gate%' THEN b ELSE a END,item,
     jsonb_build_object('reads','[]'::jsonb,'changes',jsonb_build_array(jsonb_build_object('key','fact','op','add','quote',item,
       'text',item,'base','{}'::jsonb,'extra',jsonb_build_object('effectiveDate',fact_day)))));
 END LOOP;
 ASSERT NOT has_table_privilege('service_role','studio.studio_knowledge_maintenance_subscriptions','SELECT');
 ASSERT NOT has_function_privilege('authenticated','studio.studio_set_knowledge_maintenance_subscription(text,text,text,boolean)','EXECUTE');
 ASSERT pg_temp.maintain(loc,actor,subject,'schedule')->>'outcome'='unchanged';
 ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_maintenance_candidates(8) c WHERE c.subject_id=subject AND c.work='outline');
 ASSERT NOT studio.studio_knowledge_subscription_admits(loc,'substo',actor,'substo',member);
 PERFORM studio.studio_set_knowledge_subscription_optin(loc,'substo',actor,true);
 ASSERT pg_temp.maintenance_grant(loc,actor) IS NULL;
 ASSERT studio.studio_knowledge_subscription_admits(loc,'substo',actor,'substo',member);
 ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_maintenance_candidates(8) c WHERE c.subject_id=subject AND c.work='outline');
 ASSERT pg_temp.maintain(loc,actor,subject,'schedule')->>'outcome'='unchanged';
 PERFORM studio.studio_set_knowledge_subscription_optin(loc,'substo',actor,false);
 PERFORM studio.studio_set_knowledge_maintenance_subscription(loc,'substo',actor,true);
 grant_id:=pg_temp.maintenance_grant(loc,actor);
 ASSERT grant_id IS NOT NULL;
 ASSERT NOT studio.studio_knowledge_subscription_admits(loc,'substo',actor,'substo',member);
 ASSERT EXISTS (SELECT FROM studio.studio_knowledge_maintenance_candidates(8) c WHERE c.subject_id=subject AND c.work='outline');
 PERFORM studio.studio_set_knowledge_subscription_optin(loc,'substo',actor,true);
 ASSERT studio.studio_knowledge_subscription_admits(loc,'substo',actor,'substo',member);
 PERFORM studio.studio_set_knowledge_maintenance_subscription(loc,'substo',actor,true);
 ASSERT pg_temp.maintenance_grant(loc,actor)=grant_id;
 ASSERT EXISTS (SELECT FROM studio.studio_knowledge_maintenance_candidates(8) c WHERE c.subject_id=subject AND c.work='outline');
 ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_maintenance_candidates(8) c WHERE c.subject_id=other);
 ASSERT pg_temp.maintain(loc,actor,subject,'schedule')->>'outcome'='unchanged';
 ASSERT pg_temp.maintain(loc,actor,subject,'schedule',gen_random_uuid())->>'outcome'='unchanged';
 BEGIN
   PERFORM studio.studio_set_knowledge_maintenance_subscription(loc,'substo',member,true);
   RAISE EXCEPTION 'A member granted scheduled comparisons';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
   PERFORM studio.studio_set_knowledge_maintenance_subscription(loc,'estio',actor,true);
   RAISE EXCEPTION 'The other edition granted scheduled comparisons';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM public.test_location(loc||'-estio','estio');
 PERFORM public.test_member(loc||'-estio',actor,'owner');
 PERFORM studio.studio_set_knowledge_maintenance_subscription(loc||'-estio','estio',actor,true);
 other_grant:=pg_temp.maintenance_grant(loc||'-estio',actor,'estio');
 ASSERT other_grant IS NOT NULL AND other_grant<>grant_id;
 ASSERT pg_temp.maintain(loc,actor,subject,'schedule',other_grant)->>'outcome'='unchanged';
 PERFORM studio.studio_set_knowledge_maintenance_subscription(loc||'-estio','estio',actor,false);
 ASSERT pg_temp.maintenance_grant(loc||'-estio',actor,'estio') IS NULL AND pg_temp.maintenance_grant(loc,actor)=grant_id;
 BEGIN
   PERFORM public.test_member(loc,member,'owner');
   PERFORM studio.studio_set_knowledge_maintenance_subscription(loc,'substo',member,true);
   ASSERT pg_temp.maintain(loc,member,subject,'schedule',pg_temp.maintenance_grant(loc,member))->>'outcome'='unchanged';
   RAISE SQLSTATE 'KTEST';
 EXCEPTION WHEN SQLSTATE 'KTEST' THEN NULL; END;
 BEGIN
   PERFORM pg_temp.maintain(loc,member,subject,'start');
   RAISE EXCEPTION 'A member started owner maintenance';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
   PERFORM pg_temp.maintain(loc,outsider,subject,'read');
   RAISE EXCEPTION 'A foreign actor read maintenance';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM studio.studio_set_knowledge_maintenance_subscription(loc,'substo',actor,false);
 PERFORM studio.studio_set_knowledge_maintenance_subscription(loc,'substo',actor,true);
 ASSERT pg_temp.maintain(loc,actor,subject,'schedule',grant_id,request)->>'outcome'='unchanged';
 grant_id:=pg_temp.maintenance_grant(loc,actor);
 result:=pg_temp.maintain(loc,actor,subject,'schedule',grant_id,request);
 ASSERT result->>'outcome'='queued',result::text;
 job:=(result->>'jobId')::uuid;
 ASSERT pg_temp.maintain(loc,actor,subject,'schedule',grant_id,request)=result;
 BEGIN
   PERFORM studio.studio_set_knowledge_maintenance_subscription(loc,'substo',actor,false);
   PERFORM studio.studio_set_knowledge_maintenance_subscription(loc,'substo',actor,true);
   ASSERT pg_temp.maintenance_claim(token) IS NULL;
   RAISE SQLSTATE 'KTEST';
 EXCEPTION WHEN SQLSTATE 'KTEST' THEN NULL; END;
 BEGIN
   SELECT opted_in_at INTO STRICT paste_grant FROM studio.studio_knowledge_subscription_optins
   WHERE location_id=loc AND clerk_user_id=actor;
   UPDATE studio.studio_knowledge_maintenance_runs SET consent_at=paste_grant,subscription_grant_id=NULL WHERE job_id=job;
   ASSERT pg_temp.maintain(loc,actor,subject,'read')->>'state'='stale';
   ASSERT pg_temp.maintenance_claim(token) IS NULL;
   RAISE SQLSTATE 'KTEST';
 EXCEPTION WHEN SQLSTATE 'KTEST' THEN NULL; END;
 ASSERT pg_temp.maintenance_claim(token,false) IS NULL;
 ask_job:=(studio.studio_ask_knowledge(loc,'substo',actor,gen_random_uuid(),subject,NULL,
   'When does the east gate open?','subject',NULL,2)->>'jobId')::uuid;
 claim:=pg_temp.maintenance_claim(token);
 ASSERT claim->>'id'=ask_job::text,claim::text;
 ASSERT studio.studio_priority_device_command(token,'substo','fail',pg_temp.maintenance_lease(claim)||
   '{"failure":{"code":"fixture","message":"Synthetic question ended","retryable":false}}')='"failed"';

 claim:=pg_temp.maintenance_claim(token);
 ASSERT claim->>'id'=job::text,claim::text;
 lease:=pg_temp.maintenance_lease(claim);
 ASSERT claim#>>'{payload,runBudget,paidMicros}'='0';
 context:=pg_temp.maintenance_context(token,lease);
 ASSERT jsonb_array_length(context->'outline')=4 AND jsonb_array_length(context->'facts')=4,context::text;
 ASSERT NOT context ? 'state';
 BEGIN
   PERFORM studio.studio_priority_device_command(token,'substo','knowledge_agent_tool',lease||'{"tool":"list_outline","input":{}}');
   RAISE EXCEPTION 'Maintenance work opened a different tool';
 EXCEPTION WHEN SQLSTATE 'KA001' THEN NULL; END;
 old_lease:=lease;
 UPDATE studio.studio_jobs SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=job;
 PERFORM studio.studio_claim_jobs('fixture-hosted-reaper',1,60);
 -- The next real device request has a new statement_timestamp.
 UPDATE studio.studio_jobs SET run_after=statement_timestamp() WHERE id=job AND status='queued';
 claim:=pg_temp.maintenance_claim(token);
 ASSERT claim->>'id'=job::text AND claim->>'attempts'='2',claim::text;
 lease:=pg_temp.maintenance_lease(claim);
 ASSERT lease->>'leaseToken'<>old_lease->>'leaseToken' AND (claim#>>'{payload,runBudget,unitTokens}')::int<96000;
 ASSERT studio.studio_priority_device_command(token,'substo','complete',pg_temp.maintenance_result(old_lease,NULL))='false';
 context:=pg_temp.maintenance_context(token,lease);
 BEGIN
   PERFORM studio.studio_priority_device_command(token,'substo','complete',pg_temp.maintenance_result(lease,NULL,96000));
   RAISE EXCEPTION 'Exceeded budget completed';
 EXCEPTION WHEN SQLSTATE 'KA010' THEN NULL; END;
 change:=jsonb_build_object('operation','merge','topicId',a,'destinationId',b,
   'reason','Permit applications and gate access belong under the same permit outline.');
 proposal:=pg_temp.maintenance_proposal(context,change,ARRAY[a,b]);
 body:=pg_temp.maintenance_result(lease,proposal);
 BEGIN
   ASSERT studio.studio_priority_device_command(token,'substo','fail',lease||
     '{"failure":{"code":"fixture","message":"Synthetic failure","knowledgeUsage":{"provider":"codex","usage":{"input":40,"output":2}}}}')='"failed"';
   ASSERT EXISTS (SELECT FROM studio.studio_knowledge_run_usage WHERE job_id=job AND failed_token_debit IS NOT NULL AND input_tokens=40);
   RAISE SQLSTATE 'KTEST';
 EXCEPTION WHEN SQLSTATE 'KTEST' THEN NULL; END;
 PERFORM studio.studio_set_knowledge_maintenance_subscription(loc,'substo',actor,false);
 ASSERT studio.studio_knowledge_subscription_admits(loc,'substo',actor,'substo',member);
 ASSERT studio.studio_priority_device_command(token,'substo','complete',body)='false';
 BEGIN
   PERFORM pg_temp.maintenance_context(token,lease);
   RAISE EXCEPTION 'A revoked lease read maintenance evidence';
 EXCEPTION WHEN SQLSTATE 'KA008' THEN NULL; END;
 ASSERT studio.studio_priority_device_command(token,'substo','extend',lease||'{"leaseSeconds":90}')='false';
 PERFORM studio.studio_set_knowledge_maintenance_subscription(loc,'substo',actor,true);
 ASSERT studio.studio_priority_device_command(token,'substo','complete',body)='false';
 ASSERT studio.studio_priority_device_command(token,'substo','fail',lease||
   '{"failure":{"code":"fixture","message":"Synthetic revoked lease","knowledgeUsage":{"provider":"codex","usage":{"input":10,"output":2}}}}')='"lease_lost"';
 ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_run_usage WHERE job_id=job AND failed_token_debit IS NOT NULL);
 -- Manual maintenance remains available while both permissions are off.
 PERFORM studio.studio_set_knowledge_maintenance_subscription(loc,'substo',actor,false);
 PERFORM studio.studio_set_knowledge_subscription_optin(loc,'substo',actor,false);

 result:=pg_temp.maintain(loc,actor,subject,'start');
 ASSERT result->>'outcome'='queued',result::text;
 job:=(result->>'jobId')::uuid;
 lease:=pg_temp.maintenance_lease(pg_temp.maintenance_claim(token));
 context:=pg_temp.maintenance_context(token,lease);
 proposal:=pg_temp.maintenance_proposal(context,change,ARRAY[a,b]);
 body:=pg_temp.maintenance_result(lease,proposal);
 ASSERT studio.studio_priority_device_command(token,'substo','complete',body)='true';
 ASSERT studio.studio_priority_device_command(token,'substo','complete',body)='true';
 ASSERT studio.studio_priority_device_command(token,'substo','complete',pg_temp.maintenance_result(lease,NULL))='false';
 ASSERT (SELECT outcome='applied' FROM studio.studio_knowledge_maintenance_runs WHERE job_id=job);
 ASSERT studio.studio_knowledge_current_topic(loc,subject,a)=b;
 ASSERT studio.studio_knowledge_current_topic(loc,other,a) IS NULL;
 evidence:=proposal#>'{evidence,0}';
 saved:=studio.studio_knowledge_resolve_evidence(loc,'substo',actor,(evidence->>'id')::uuid,
   (evidence->>'revision')::bigint,(evidence->>'evidenceId')::uuid);
 ASSERT nullif(saved->>'quote','') IS NOT NULL;
 PERFORM studio.studio_apply_knowledge_structure(loc,'substo',actor,gen_random_uuid(),subject,
   jsonb_build_object('operation','undo','historyId',job),NULL);
 ASSERT studio.studio_knowledge_current_topic(loc,subject,a)=a;
 ASSERT studio.studio_knowledge_resolve_evidence(loc,'substo',actor,(evidence->>'id')::uuid,
   (evidence->>'revision')::bigint,(evidence->>'evidenceId')::uuid)->>'quote'=saved->>'quote';

 -- A pinned descendant blocks an automatic move. A late preference edit
 -- makes the proposal stale, while its neighbour reads the same facts.
 UPDATE studio.studio_knowledge_topics SET position_pinned=true WHERE (location_id,id)=(loc,child);
 result:=pg_temp.maintain(loc,actor,subject,'start');
 job:=(result->>'jobId')::uuid;
 lease:=pg_temp.maintenance_lease(pg_temp.maintenance_claim(token));
 context:=pg_temp.maintenance_context(token,lease);
 change:=change||'{"operation":"move"}';
 proposal:=pg_temp.maintenance_proposal(context,change,ARRAY[a,b]);
 ASSERT studio.studio_priority_device_command(token,'substo','complete',pg_temp.maintenance_result(lease,proposal))='true';
 result:=pg_temp.maintain(loc,actor,subject,'read');
 ASSERT result->>'state'='pending' AND result->>'pinApproval'='true',result::text;
 ASSERT pg_temp.maintain(loc,actor,other,'read')->>'runId' IS NULL;
 edit:=studio.studio_knowledge_editorial_memory(loc,'substo',actor,subject,'add',
   '{"instruction":"Keep gate access and permit applications distinct."}');
 ASSERT pg_temp.maintain(loc,actor,subject,'approve',job)->>'outcome'='stale';
 ASSERT (SELECT parent_id=subject FROM studio.studio_knowledge_topics WHERE (location_id,id)=(loc,a));

 result:=pg_temp.maintain(loc,actor,subject,'start');
 job:=(result->>'jobId')::uuid;
 lease:=pg_temp.maintenance_lease(pg_temp.maintenance_claim(token));
 context:=pg_temp.maintenance_context(token,lease);
 ASSERT context#>>'{editorial,0,text}'='Keep gate access and permit applications distinct.',context::text;
 proposal:=pg_temp.maintenance_proposal(context,change,ARRAY[a,b]);
 ASSERT studio.studio_priority_device_command(token,'substo','complete',pg_temp.maintenance_result(lease,proposal))='true';
 request:=gen_random_uuid();
 result:=pg_temp.maintain(loc,actor,subject,'approve',job,request);
 ASSERT result->>'outcome'='applied' AND result=pg_temp.maintain(loc,actor,subject,'approve',job,request),result::text;
 ASSERT (SELECT parent_id=b FROM studio.studio_knowledge_topics WHERE (location_id,id)=(loc,a));
 ASSERT (SELECT position_pinned FROM studio.studio_knowledge_topics WHERE (location_id,id)=(loc,child));
 PERFORM studio.studio_apply_knowledge_structure(loc,'substo',actor,gen_random_uuid(),subject,
   jsonb_build_object('operation','undo','historyId',job),NULL);
 ASSERT (SELECT parent_id=subject FROM studio.studio_knowledge_topics WHERE (location_id,id)=(loc,a));

 -- Split needs accepted evidence on both sides and moves only selected facts.
 result:=pg_temp.maintain(loc,actor,subject,'start');
 job:=(result->>'jobId')::uuid;
 lease:=pg_temp.maintenance_lease(pg_temp.maintenance_claim(token));
 context:=pg_temp.maintenance_context(token,lease);
 SELECT (f->>'id')::uuid INTO STRICT moved FROM jsonb_array_elements(context->'facts') f
 WHERE f->>'topicId'=a::text AND f->>'text' LIKE '%postal%';
 change:=jsonb_build_object('operation','split','topicId',a,'name','Postal applications','statementIds',jsonb_build_array(moved),
   'reason','Postal applications have a distinct method while the other claim covers application hours.');
 SELECT jsonb_build_object('change',change,'evidence',jsonb_agg(f-ARRAY['topicId','quote','text'])) INTO proposal
 FROM jsonb_array_elements(context->'facts') f WHERE f->>'topicId'=a::text;
 ASSERT studio.studio_priority_device_command(token,'substo','complete',pg_temp.maintenance_result(lease,proposal))='true';
 SELECT topic_id INTO STRICT split_id FROM studio.studio_knowledge_statements WHERE (location_id,id)=(loc,moved);
 ASSERT split_id<>a AND (SELECT outcome='applied' FROM studio.studio_knowledge_maintenance_runs WHERE job_id=job);
 ASSERT (SELECT count(*)=1 FROM studio.studio_knowledge_statements WHERE (location_id,topic_id)=(loc,split_id));
 PERFORM studio.studio_apply_knowledge_structure(loc,'substo',actor,gen_random_uuid(),subject,
   jsonb_build_object('operation','undo','historyId',job),NULL);
 ASSERT studio.studio_knowledge_current_topic(loc,subject,split_id)=a;

 PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,NULL,'ask');
 result:=pg_temp.maintain(loc,actor,subject,'start');
 job:=(result->>'jobId')::uuid;
 lease:=pg_temp.maintenance_lease(pg_temp.maintenance_claim(token));
 context:=pg_temp.maintenance_context(token,lease);
 change:=jsonb_build_object('operation','rename','topicId',a,'name','Orchard applications',
   'reason','The accepted facts cover applying for an orchard permit.');
 proposal:=pg_temp.maintenance_proposal(context,change,ARRAY[a]);
 ASSERT studio.studio_priority_device_command(token,'substo','complete',pg_temp.maintenance_result(lease,proposal))='true';
 ASSERT (SELECT outcome='pending' FROM studio.studio_knowledge_maintenance_runs WHERE job_id=job);
 ASSERT pg_temp.maintain(loc,actor,subject,'dismiss',job)->>'outcome'='dismissed';
 ASSERT pg_temp.maintain(loc,actor,subject,'start')->>'outcome'='unchanged';

 PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,NULL,'auto');
 result:=pg_temp.maintain(loc,actor,subject,'start');
 job:=(result->>'jobId')::uuid;
 lease:=pg_temp.maintenance_lease(pg_temp.maintenance_claim(token));
 context:=pg_temp.maintenance_context(token,lease);
 UPDATE studio.studio_knowledge_topics SET name_pinned=true WHERE (location_id,id)=(loc,a);
 ASSERT studio.studio_priority_device_command(token,'substo','complete',pg_temp.maintenance_result(lease,NULL))='true';
 ASSERT (SELECT outcome='stale' FROM studio.studio_knowledge_maintenance_runs WHERE job_id=job);
 result:=pg_temp.maintain(loc,actor,subject,'start');
 job:=(result->>'jobId')::uuid;
 lease:=pg_temp.maintenance_lease(pg_temp.maintenance_claim(token));
 context:=pg_temp.maintenance_context(token,lease);
 ASSERT studio.studio_priority_device_command(token,'substo','complete',pg_temp.maintenance_result(lease,NULL))='true';
 ASSERT pg_temp.maintain(loc,actor,subject,'start')->>'outcome'='unchanged';

 quality:=studio.studio_knowledge_subject_quality(loc,'substo',actor,subject);
 ASSERT quality @> '{
   "jobs":{"retried":1,"recovered":0,"failed":0,"expired":1,"expiredRecovered":0},
   "maintenance":{"failed":0,"applied":3,"dismissed":1,"stale":3,"unchanged":1},
   "structure":{"automatic":2,"autoUndone":2,"approved":1,"undone":3}
 }',quality::text;
 ASSERT (quality#>>'{usage,leases}')::int>(quality#>>'{usage,measured}')::int,quality::text;
 UPDATE studio.studio_knowledge_topics SET payload=payload||'{"visibility":"private"}' WHERE (location_id,id)=(loc,child);
 ASSERT pg_temp.maintain(loc,actor,subject,'start')->>'outcome'='manual_only';
 ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_maintenance_candidates(8) WHERE subject_id=subject AND work='outline');

 RAISE NOTICE 'Maintenance claim, interactive priority, recovery, budget, authority, pins, editorial versions, links, Undo and replay passed.';
END $$;
ROLLBACK;
