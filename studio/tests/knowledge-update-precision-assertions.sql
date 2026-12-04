-- Thread learning with a topic hint compares with the whole topic subtree, revises a subtopic takeaway in full,
-- places an addition in the named subtopic, and keeps every change inside the focused topic.
DO $$
DECLARE loc text:='update-precision'; actor text:='precision-owner'; mac uuid; subject uuid; focus uuid; review uuid; sources uuid; outside uuid;
 watch uuid; token uuid; host_lease uuid:=gen_random_uuid(); secret text:=repeat('2c',32); fingerprint text:=repeat('b',64);
 quote text:='Proposed changes are reviewed in place on the subject.'; src uuid:=gen_random_uuid();
 i_review uuid:=gen_random_uuid(); i_sources uuid:=gen_random_uuid(); i_outside uuid:=gen_random_uuid();
 rep jsonb:='{"handlers":["studio.knowledge_repository"],"knowledgeRepositoryVersion":1,"knowledgeRepositoryReady":true,"knowledgeConversationsVersion":1,"knowledgeLocalProjectVersion":1,"knowledgeConversationLearningVersion":1,"knowledgeConversationCheckouts":["/Users/owner/project"]}';
 turns jsonb; ctx jsonb; collection uuid; evidence uuid; extraction uuid; compare uuid; response jsonb; claim jsonb; route jsonb;
 base jsonb; cands jsonb; decisions jsonb; revised text; u record; applied jsonb; claim_body jsonb:='{"workerId":"kb-precision","leaseSeconds":90,"knowledgeRepositoryReady":true}';
BEGIN
 PERFORM studio.studio_create_substo_location(loc,'Precision',actor);
 mac:=pg_temp.pair_route_device(loc,actor,'PRCSNAAA',secret,rep);
 -- A companion that does not report the precision capability is never given a comparison job.
 UPDATE studio.studio_devices SET report=rep,allowed_kinds=array_append(allowed_kinds,'studio.text_run'),seen_at=clock_timestamp() WHERE id=mac;
 subject:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Product','product',ARRAY['feature'])->>'topicId')::uuid;
 focus:=(studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,subject,'Knowledge')->>'topicId')::uuid;
 review:=(studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,focus,'Review and control')->>'topicId')::uuid;
 sources:=(studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,focus,'Sources')->>'topicId')::uuid;
 outside:=(studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,subject,'Pricing')->>'topicId')::uuid;
 INSERT INTO studio.studio_records(location_id,id,kind,title,payload,created_by_clerk_user_id) VALUES (loc,src,'reference','Fixture','{}',actor);
 INSERT INTO studio.studio_knowledge_sources(location_id,id,payload,total_units,covered_units) VALUES (loc,src,'{"id":"x","title":"Fixture"}',1,1);
 INSERT INTO studio.studio_knowledge_insights(location_id,id,source_id,topic_id,subject_id,status,statement,payload,lens,authority) VALUES
  (loc,i_review,src,review,subject,'approved','Proposed changes arrive in Updates, where you keep, edit or skip each one.','{"kind":"claim"}','how_to','internal'),
  (loc,i_sources,src,sources,subject,'approved','A subject learns only from the sources you add.','{"kind":"claim"}','feature','internal'),
  (loc,i_outside,src,outside,subject,'approved','Pricing is shown per seat.','{"kind":"claim"}','feature','internal');
 ASSERT studio.studio_knowledge_topic_within(loc,subject,focus,review) AND studio.studio_knowledge_topic_within(loc,subject,focus,focus);
 ASSERT NOT studio.studio_knowledge_topic_within(loc,subject,focus,outside) AND NOT studio.studio_knowledge_topic_within(loc,subject,focus,subject);
 watch:=(studio.studio_knowledge_watch_command(loc,'substo',actor,gen_random_uuid(),'create',jsonb_build_object(
   'sourceType','agent_conversations','subjectId',subject,'authority','internal','cadenceHours',24,'trustAutoApply',false,
   'target','{"repoPath":"/Users/owner/project","agents":["t3_code"],"backfillDays":"all","branch":"main","includeCommits":false}'::jsonb))->>'id')::uuid;
 PERFORM studio.studio_knowledge_watch_command(loc,'substo',actor,gen_random_uuid(),'run',jsonb_build_object('id',watch,'subjectId',subject));
 SELECT (target#>>'{_watch,token}')::uuid INTO STRICT token FROM studio.studio_knowledge_watches WHERE id=watch;
 UPDATE studio.studio_knowledge_watches SET target=jsonb_set(target,'{_learning}',jsonb_build_object('kind','topic','topicId',focus)) WHERE id=watch;
 UPDATE studio.studio_jobs SET status='running',lease_token=host_lease,lease_owner='knowledge-host',lease_expires_at=clock_timestamp()+interval '10 minutes'
 WHERE location_id=loc AND idempotency_key='knowledge-watch:'||token;
 collection:=(studio.studio_knowledge_watch_companion_job(loc,watch,token,host_lease,NULL,NULL)->>'id')::uuid;
 claim:=studio.studio_knowledge_repository_device_command(secret,'substo','claim',claim_body)->0;
 turns:=jsonb_build_array(jsonb_build_object('agent','t3_code','conversation',repeat('c',32),'role','user','text',quote,'timestamp','2026-12-04T10:00:00.000Z'));
 ASSERT studio.studio_knowledge_repository_device_command(secret,'substo','complete',jsonb_build_object(
   'jobId',collection,'workerId','kb-precision','leaseToken',claim->>'lease_token','result',jsonb_build_object('turns',turns,'positions','{}'::jsonb,'redactions',0,'more',false)))='true';
 evidence:=(studio.studio_save_knowledge_watch_evidence(loc,watch,token,host_lease,'conversation:precision',fingerprint,'Coding conversation',
   jsonb_build_object('description',quote),false)->>'id')::uuid;
 route:=jsonb_build_object('candidates',jsonb_build_array(jsonb_build_object('kind','device_codex','deviceId',mac,'model','gpt-5.5')));
 ctx:=jsonb_build_object('subject','Product','topics','[]'::jsonb,'current','[]'::jsonb);
 BEGIN
   PERFORM studio.studio_knowledge_local_project_job(loc,watch,token,host_lease,collection,evidence,NULL,fingerprint,turns,ctx,route);
   RAISE EXCEPTION 'A companion without the precision capability got a Local project job';
 EXCEPTION WHEN SQLSTATE 'KW004' THEN NULL; END;
 UPDATE studio.studio_devices SET report=rep||'{"knowledgeUpdatePrecisionVersion":1}' WHERE id=mac;
 -- The context now carries the subtree, topics and overview, within the larger bound.
 ctx:=jsonb_build_object('subject','Product','overview','Subject: Product. What it is.','topics','[]'::jsonb,
   'subtopics',jsonb_build_array(jsonb_build_object('id',review,'path',jsonb_build_array('Knowledge','Review and control')),jsonb_build_object('id',sources,'path',jsonb_build_array('Knowledge','Sources'))),
   'current',jsonb_build_array(
     jsonb_build_object('id',i_review,'statement','Proposed changes arrive in Updates, where you keep, edit or skip each one.','version','1','topicId',review,'topic',jsonb_build_array('Knowledge','Review and control')),
     jsonb_build_object('id',i_sources,'statement','A subject learns only from the sources you add.','version','1','topicId',sources,'topic',jsonb_build_array('Knowledge','Sources')),
     jsonb_build_object('id',i_outside,'statement','Pricing is shown per seat.','version','1','topicId',outside,'topic',jsonb_build_array('Pricing'))));
 response:=studio.studio_knowledge_local_project_job(loc,watch,token,host_lease,collection,evidence,NULL,fingerprint,turns,ctx,route);
 extraction:=(response->>'id')::uuid;
 claim:=studio.studio_knowledge_repository_device_command(secret,'substo','claim',claim_body)->0;
 ASSERT claim->>'id'=extraction::text;
 base:=jsonb_build_object('action','add','kind','decision','topic',jsonb_build_array('Knowledge','Review and control'),'lens','change','targetId',NULL,
   'targetVersion',NULL,'message',0,'quote',quote,'code',NULL,'reason','Seen in the conversation.','conversation',repeat('c',32),'timestamp','2026-12-04T10:00:00.000Z','speaker','user');
 cands:=jsonb_build_array(base||'{"statement":"Updates are reviewed in place with a word diff."}',
   base||'{"statement":"Sources can be added by pasting text into Ask AI."}',
   base||'{"statement":"Pricing now has an annual option."}',
   base||'{"statement":"A takeaway outside the topic gets a new section."}');
 ASSERT studio.studio_knowledge_repository_device_command(secret,'substo','complete',jsonb_build_object(
   'jobId',extraction,'workerId','kb-precision','leaseToken',claim->>'lease_token','result',jsonb_build_object(
     'knowledgeLocalProject',true,'items',cands,'commit',repeat('d',40),'provider','codex','model','gpt-5.5')))='true';
 compare:=(studio.studio_knowledge_local_project_job(loc,watch,token,host_lease,collection,evidence,extraction,fingerprint,NULL,ctx,route)->>'id')::uuid;
 claim:=studio.studio_knowledge_repository_device_command(secret,'substo','claim',claim_body)->0;
 ASSERT claim->>'id'=compare::text;
 revised:='Proposed changes arrive in Updates, where you keep, edit or skip each one. Each change is shown in place with a word diff against the saved text.';
 decisions:=jsonb_build_array(
   (cands->0)||jsonb_build_object('action','update','targetId',i_review,'targetVersion','1','topicId',NULL,'revised',revised,'summary','Updates are reviewed in place','reason','Updates are now reviewed where they land, so this extends the review description.'),
   (cands->1)||jsonb_build_object('action','add','topicId',sources,'summary','Pasting text into Ask AI adds a source','reason','A new way to add a source.'),
   (cands->2)||jsonb_build_object('action','update','targetId',i_outside,'targetVersion','1','topicId',NULL,'revised','Pricing is shown per seat, with an annual option.','summary','Annual pricing','reason','Outside the focused topic.'),
   (cands->3)||jsonb_build_object('action','add','topicId',outside,'summary','A section outside the topic','reason','Tries to place outside the focus.'));
 ASSERT studio.studio_knowledge_repository_device_command(secret,'substo','complete',jsonb_build_object(
   'jobId',compare,'workerId','kb-precision','leaseToken',claim->>'lease_token','result',jsonb_build_object(
     'knowledgeLocalProject',true,'items',decisions,'commit',repeat('d',40),'provider','codex','model','gpt-5.5')))='true';
 ASSERT studio.studio_save_knowledge_local_project(loc,watch,token,host_lease,compare);
 -- A revision of a takeaway outside the focused topic is not proposed.
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_updates WHERE location_id=loc AND target_insight_id=i_outside);
 ASSERT (SELECT count(*)=3 AND bool_and(status='proposed') FROM studio.studio_knowledge_updates WHERE location_id=loc AND subject_id=subject);
 -- An update of a subtopic takeaway: the target's subtopic, the whole revised text, a summary and a plain reason.
 SELECT * INTO STRICT u FROM studio.studio_knowledge_updates WHERE location_id=loc AND target_insight_id=i_review;
 ASSERT u.action='revise' AND u.topic_id=review AND u.proposed_statement=revised AND u.proposed_summary='Updates are reviewed in place'
   AND u.proposed_topic_path='[]'::jsonb AND u.reasoning LIKE 'Updates are now reviewed%';
 -- An addition lands in the named subtopic, and one that names a topic outside the focus falls back to the focused topic.
 ASSERT (SELECT topic_id=sources AND proposed_topic_path='[]'::jsonb AND proposed_summary='Pasting text into Ask AI adds a source'
   FROM studio.studio_knowledge_updates WHERE location_id=loc AND action='add' AND proposed_statement LIKE 'Sources can be added%');
 ASSERT (SELECT topic_id=focus FROM studio.studio_knowledge_updates WHERE location_id=loc AND action='add' AND proposed_statement LIKE 'A takeaway outside%');
 -- Keeping the update replaces the saved text with the revised text in the same subtopic and supersedes the old version.
 applied:=studio.studio_apply_knowledge_update(loc,'substo',actor,u.id,u.id,'owner','{}');
 ASSERT (SELECT status='superseded' FROM studio.studio_knowledge_insights WHERE location_id=loc AND id=i_review);
 ASSERT (SELECT count(*)=1 FROM studio.studio_knowledge_insights WHERE location_id=loc AND topic_id=review AND status='approved' AND statement=revised);
 ASSERT NOT has_function_privilege('authenticated','studio.studio_knowledge_topic_within(text,uuid,uuid,uuid)','EXECUTE');
END $$;
