BEGIN;
\ir knowledge-phase6-maintenance-fixture.sql

DO $$
DECLARE loc text:='phase6-sections'; actor text:='phase6-sections-owner'; token text:=repeat('94',32);
  subject uuid; device uuid; topic uuid; early uuid; peer uuid; late uuid; nested uuid; parent uuid;
  job uuid; request uuid:=gen_random_uuid(); path uuid[]; i int; item text; grant_id uuid;
  result jsonb; ctx jsonb; lease jsonb; body jsonb; proposal jsonb; change jsonb;
BEGIN
 PERFORM studio.studio_create_substo_location(loc,'Orchard sections fixture',actor);
 INSERT INTO studio.studio_knowledge_agent_locations VALUES(loc);
 device:=public.test_knowledge_agent_pair(loc,actor,'KBVRDXAK',token);
 UPDATE studio.studio_devices SET seen_at=statement_timestamp(),report=report||
   '{"knowledgeAgentVersion":1,"knowledgeAgentPasteVersion":2,"deviceAiRouteVersion":1,"knowledgeAgentBudgetVersion":1,
     "knowledgeProjectAccessVersion":1,"knowledgeProjectTopicVersion":1,"knowledgeProjectOverviewVersion":1,"knowledgeProjectContinuationVersion":1,
     "knowledgeAgentAnswerVersion":2,"knowledgeAgentProviders":["codex"],"knowledgeMaintenanceVersion":1,"handlers":["studio.text_run","studio.knowledge_agent"]}'
 WHERE id=device;

 subject:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Orchard permits','product',ARRAY['feature'])->>'topicId')::uuid;
 PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,NULL,'auto');
 PERFORM studio.studio_set_knowledge_maintenance_subscription(loc,'substo',actor,true);
 grant_id:=pg_temp.maintenance_grant(loc,actor);
 FOR i IN 1..70 LOOP
   topic:=(studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,subject,'Sector '||i)->>'topicId')::uuid;
   CASE i WHEN 1 THEN early:=topic; WHEN 2 THEN peer:=topic; WHEN 70 THEN late:=topic; ELSE NULL; END CASE;
 END LOOP;
 parent:=early;
 path:=ARRAY[subject,early];
 FOR i IN 2..8 LOOP
   nested:=(studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,parent,'Nested sector '||i)->>'topicId')::uuid;
   path:=path||nested;
   parent:=nested;
 END LOOP;
 FOR i IN 1..7 LOOP
   topic:=(ARRAY[early,early,peer,peer,late,nested,subject])[i];
   item:=format('Orchard permit control %s costs six credits.',i);
   PERFORM pg_temp.stage(loc,actor,token,subject,topic,item,
     jsonb_build_object('reads','[]'::jsonb,'changes',jsonb_build_array(
       jsonb_build_object('key','orchard-base','op','add','quote',item,'text',item,'base','{}'::jsonb))));
 END LOOP;
 ASSERT pg_temp.maintain(loc,actor,subject,'read')->'coverage'='{"compared":0,"eligible":3}';
 ASSERT EXISTS (SELECT FROM studio.studio_knowledge_maintenance_candidates(8) c WHERE c.subject_id=subject AND c.work='outline');
 result:=pg_temp.maintain(loc,actor,subject,'schedule',grant_id,request);
 ASSERT result->>'outcome'='queued',result::text;
 ASSERT pg_temp.maintain(loc,actor,subject,'schedule',grant_id,request)=result;
 job:=(result->>'jobId')::uuid;
 lease:=pg_temp.maintenance_lease(pg_temp.maintenance_claim(token));
 ctx:=pg_temp.maintenance_context(token,lease);
 ASSERT jsonb_array_length(ctx->'outline')=33 AND jsonb_array_length(ctx->'facts')=5,ctx::text;
 ASSERT ctx#>'{section,incompleteBranches}' ? early::text;

 change:=jsonb_build_object('operation','merge','topicId',early,'destinationId',peer,
   'reason','These two areas share the same permit rules.');
 proposal:=pg_temp.maintenance_proposal(ctx,change,ARRAY[early,peer]);
 BEGIN
   PERFORM studio.studio_priority_device_command(token,'substo','complete',pg_temp.maintenance_result(lease,proposal));
   RAISE EXCEPTION 'A partial merge reached an unseen descendant';
 EXCEPTION WHEN SQLSTATE 'KA004' THEN NULL; END;
 change:=jsonb_build_object('operation','rename','topicId',early,'name','Orchard permit prices',
   'reason','The accepted permit evidence is about the price.');
 proposal:=pg_temp.maintenance_proposal(ctx,change,ARRAY[early]);
 body:=pg_temp.maintenance_result(lease,proposal);
 ASSERT studio.studio_priority_device_command(token,'substo','complete',body)='true';
 ASSERT studio.studio_priority_device_command(token,'substo','complete',body)='true';
 ASSERT (SELECT outcome='pending' AND history_id IS NULL FROM studio.studio_knowledge_maintenance_runs WHERE job_id=job);
 ASSERT pg_temp.maintain(loc,actor,subject,'read')->>'state'='pending';
 ASSERT (SELECT payload->>'name'='Sector 1' FROM studio.studio_knowledge_topics WHERE (location_id,id)=(loc,early));

 BEGIN
   UPDATE studio.studio_knowledge_maintenance_runs SET consent_at=statement_timestamp(),subscription_grant_id=NULL WHERE job_id=job;
   ASSERT pg_temp.maintain(loc,actor,subject,'read')->>'state'='stale';
   ASSERT pg_temp.maintain(loc,actor,subject,'approve',job)->>'outcome'='stale';
   ASSERT studio.studio_priority_device_command(token,'substo','complete',body)='true';
   ASSERT (SELECT payload->>'name'='Sector 1' FROM studio.studio_knowledge_topics WHERE (location_id,id)=(loc,early));
   RAISE SQLSTATE 'KTEST';
 EXCEPTION WHEN SQLSTATE 'KTEST' THEN NULL; END;
 BEGIN
   DELETE FROM studio.studio_location_members WHERE location_id=loc AND clerk_user_id=actor;
   ASSERT pg_temp.maintenance_grant(loc,actor) IS NULL;
   PERFORM public.test_member(loc,actor,'owner');
   ASSERT pg_temp.maintenance_grant(loc,actor) IS NULL;
   PERFORM studio.studio_set_knowledge_maintenance_subscription(loc,'substo',actor,true);
   ASSERT pg_temp.maintenance_grant(loc,actor)<>grant_id;
   ASSERT pg_temp.maintain(loc,actor,subject,'read')->>'state'='stale';
   ASSERT pg_temp.maintain(loc,actor,subject,'dismiss',job)->>'outcome'='stale';
   RAISE SQLSTATE 'KTEST';
 EXCEPTION WHEN SQLSTATE 'KTEST' THEN NULL; END;

 -- An unseen sibling can take the name. Approval must reject the stale proposal.
 PERFORM studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,subject,'Orchard permit prices');
 ASSERT pg_temp.maintain(loc,actor,subject,'read')->>'state'='stale';
 ASSERT pg_temp.maintain(loc,actor,subject,'approve',job)->>'outcome'='stale';

 -- Advance the schedule clock without introducing new evidence. Old proposal
 -- replay keeps its receipt. A stale completion consumes no coverage credit.
 UPDATE studio.studio_knowledge_maintenance_runs SET created_at=statement_timestamp()-interval '2 days' WHERE job_id=job;
 ASSERT EXISTS (SELECT FROM studio.studio_knowledge_maintenance_candidates(8) c WHERE c.subject_id=subject AND c.work='outline');
 result:=pg_temp.maintain(loc,actor,subject,'schedule',grant_id);
 ASSERT result->>'outcome'='queued',result::text;
 job:=(result->>'jobId')::uuid;
 lease:=pg_temp.maintenance_lease(pg_temp.maintenance_claim(token));
 ctx:=pg_temp.maintenance_context(token,lease);
 ASSERT jsonb_array_length(ctx->'facts')=1 AND ctx#>>'{facts,0,topicId}'=late::text,ctx::text;
 ASSERT ctx->'outline' @> jsonb_build_array(jsonb_build_object('id',late,'parentId',subject));
 UPDATE studio.studio_knowledge_topics SET name_pinned=true WHERE (location_id,id)=(loc,late);
 ASSERT studio.studio_priority_device_command(token,'substo','complete',pg_temp.maintenance_result(lease,NULL))='true';
 ASSERT (SELECT outcome='stale' FROM studio.studio_knowledge_maintenance_runs WHERE job_id=job);
 ASSERT pg_temp.maintain(loc,actor,subject,'read')->'coverage'='{"compared":0,"eligible":3}';

 FOR i IN 1..3 LOOP
   result:=pg_temp.maintain(loc,actor,subject,'start');
   ASSERT result->>'outcome'='queued',result::text;
   job:=(result->>'jobId')::uuid;
   lease:=pg_temp.maintenance_lease(pg_temp.maintenance_claim(token));
   ctx:=pg_temp.maintenance_context(token,lease);
   ASSERT jsonb_array_length(ctx->'outline')<=40 AND jsonb_array_length(ctx->'facts')<=48;
   ASSERT ctx->'outline' @> jsonb_build_array(jsonb_build_object('id',subject,'parentId',NULL));
   ASSERT NOT EXISTS (SELECT FROM jsonb_array_elements(ctx->'outline') node WHERE node->>'parentId' IS NOT NULL
     AND NOT ctx->'outline' @> jsonb_build_array(jsonb_build_object('id',node->>'parentId')));
   IF i=2 THEN
     ASSERT ctx#>>'{facts,0,topicId}'=nested::text AND jsonb_array_length(ctx->'outline')=cardinality(path),ctx::text;
     ASSERT NOT EXISTS (SELECT FROM unnest(path) id WHERE NOT ctx->'outline' @> jsonb_build_array(jsonb_build_object('id',id)));
   END IF;
   body:=pg_temp.maintenance_result(lease,NULL);
   ASSERT studio.studio_priority_device_command(token,'substo','complete',body)='true';
   ASSERT studio.studio_priority_device_command(token,'substo','complete',body)='true';
   ASSERT pg_temp.maintain(loc,actor,subject,'read')->'coverage'=jsonb_build_object('compared',i,'eligible',3);
 END LOOP;
 ASSERT pg_temp.maintain(loc,actor,subject,'start')->>'outcome'='unchanged';
 UPDATE studio.studio_knowledge_maintenance_runs SET created_at=statement_timestamp()-interval '2 days' WHERE location_id=loc;
 ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_maintenance_candidates(8) c WHERE c.subject_id=subject AND c.work='outline');
 ASSERT (SELECT count(*)=5 FROM studio.studio_knowledge_run_usage u
   JOIN studio.studio_knowledge_maintenance_runs r ON r.job_id=u.job_id WHERE r.location_id=loc);

 -- A local edit invalidates its section and leaves the other two current.
 UPDATE studio.studio_knowledge_topics SET name_pinned=true WHERE (location_id,id)=(loc,nested);
 ASSERT pg_temp.maintain(loc,actor,subject,'read')->'coverage'='{"compared":2,"eligible":3}';
 ASSERT EXISTS (SELECT FROM studio.studio_knowledge_maintenance_candidates(8) c WHERE c.subject_id=subject AND c.work='outline');
 ASSERT pg_temp.maintain(loc,actor,subject,'schedule',grant_id)->>'outcome'='queued';
 lease:=pg_temp.maintenance_lease(pg_temp.maintenance_claim(token));
 ctx:=pg_temp.maintenance_context(token,lease);
 ASSERT ctx#>>'{facts,0,topicId}'=nested::text;
 ASSERT studio.studio_priority_device_command(token,'substo','complete',pg_temp.maintenance_result(lease,NULL))='true';
 ASSERT pg_temp.maintain(loc,actor,subject,'start')->>'outcome'='unchanged';

 UPDATE studio.studio_knowledge_topics SET payload=payload||'{"visibility":"restricted"}' WHERE (location_id,id)=(loc,nested);
 ASSERT pg_temp.maintain(loc,actor,subject,'start')->>'outcome'='manual_only';
 ASSERT pg_temp.maintain(loc,actor,subject,'read')->'coverage'='null';
 UPDATE studio.studio_knowledge_topics SET payload=payload-'visibility' WHERE (location_id,id)=(loc,nested);
 UPDATE studio.studio_knowledge_paste_runs SET local_only=true WHERE location_id=loc;
 ASSERT pg_temp.maintain(loc,actor,subject,'start')->>'outcome'='manual_only';
 ASSERT pg_temp.maintain(loc,actor,subject,'read')->'coverage'='null';

 RAISE NOTICE 'Sections passed: 78 nodes, 3 evidence sections, depth 8, stale/replay fences and selective refresh.';
END $$;
ROLLBACK;
