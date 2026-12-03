DO $$
DECLARE loc text:='learn-project'; actor text:='learn-owner'; mac uuid; subject uuid; run uuid:=gen_random_uuid(); job uuid;
 secret text:=repeat('73',32); route jsonb; claim jsonb; question_id uuid; update_id uuid; effects jsonb;
 fixture_report jsonb:='{"knowledgeLearnProjectVersion":1,"knowledgeConversationCheckouts":["/Users/owner/project"]}';
 target jsonb:='{"repoPath":"/Users/owner/project","branch":"","includeCommits":false}';
 claim_body jsonb:='{"workerId":"learn-fixture","leaseSeconds":90,"knowledgeRepositoryReady":true,"textReady":true}';
 completion jsonb;
BEGIN
 PERFORM studio.studio_create_substo_location(loc,'Learn project',actor);
 mac:=pg_temp.pair_route_device(loc,actor,'MPRJCAAA',secret,fixture_report);
 UPDATE studio.studio_devices SET report=fixture_report||'{"knowledgeLearnProjectVersion":1}',
   allowed_kinds=array_append(allowed_kinds,'studio.text_run'),seen_at=clock_timestamp() WHERE id=mac;
 subject:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Product','product',ARRAY['feature'])->>'topicId')::uuid;
 route:=jsonb_build_object('candidates',jsonb_build_array(jsonb_build_object('kind','device_codex','deviceId',mac,'model','gpt-5.5')));
 BEGIN
   PERFORM studio.studio_learn_project_command(loc,subject,'substo',actor,'prepare',run,NULL,target,'{}','preflight','{}',
     '{"candidates":[{"kind":"openai_key","model":"test"}]}');
   RAISE EXCEPTION 'Learn project accepted a paid route';
 EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
 UPDATE studio.studio_devices d SET report=d.report-'knowledgeLearnProjectVersion' WHERE id=mac;
 BEGIN
   PERFORM studio.studio_learn_project_command(loc,subject,'substo',actor,'prepare',run,NULL,target,'{}','preflight','{}',route);
   RAISE EXCEPTION 'Learn project accepted an old companion';
 EXCEPTION WHEN SQLSTATE 'KW004' THEN NULL; END;
 UPDATE studio.studio_devices d SET report=fixture_report||'{"knowledgeLearnProjectVersion":1}' WHERE id=mac;
 ASSERT studio.studio_learn_project_command(loc,subject,'substo',actor,'prepare',run,NULL,target,'{}','preflight','{}',route);
 ASSERT NOT studio.studio_learn_project_command(loc,subject,'substo',actor,'prepare',run,NULL,target,'{}','preflight','{}',route);
 SELECT job_id INTO STRICT job FROM studio.studio_knowledge_learn_projects WHERE location_id=loc AND subject_id=subject;
 BEGIN
   PERFORM studio.studio_learn_project_device_command(repeat('00',32),'substo','claim',claim_body);
   RAISE EXCEPTION 'Learn project accepted unknown device';
 EXCEPTION WHEN SQLSTATE '42501' THEN NULL; END;
 claim:=studio.studio_learn_project_device_command(secret,'substo','claim',claim_body)->0;
 ASSERT claim->>'id'=job::text;
 completion:=jsonb_build_object('jobId',job,'workerId','learn-fixture','leaseToken',claim->>'lease_token');
 ASSERT studio.studio_learn_project_device_command(secret,'substo','extend',completion||'{"leaseSeconds":90}')='true';
 ASSERT studio.studio_learn_project_device_command(secret,'substo','complete',jsonb_set(completion,'{leaseToken}',to_jsonb(gen_random_uuid()))
  ||'{"result":{"knowledgeLearnProject":true,"stage":"preflight","value":{},"ai":null}}')='false';
 BEGIN
   PERFORM studio.studio_learn_project_device_command(secret,'substo','complete',completion||'{"result":{"knowledgeLearnProject":true,"stage":"core","value":{},"ai":null}}');
   RAISE EXCEPTION 'Learn project accepted the wrong stage';
 EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
 ASSERT studio.studio_learn_project_device_command(secret,'substo','complete',completion||'{"result":{"knowledgeLearnProject":true,"stage":"preflight","value":{},"ai":null}}')='true';
 ASSERT studio.studio_learn_project_command(loc,subject,'substo',actor,'advance',run,job,target,'{"estimate":{}}',NULL,'{}',NULL);
 ASSERT studio.studio_learn_project_command(loc,subject,'substo',actor,'start',run,NULL,target,'{"estimate":{}}','core','{}',route,
  '{"facts":[{"path":"offer.description","statement":"Make original videos.","version":1}],"questions":[{"text":"Who is this for?","guess":"Small teams","why":"It sets the audience.","profilePath":"audienceMarket.audience"},{"text":"What is public?","guess":"","why":"It defines public scope."}]}');
 ASSERT EXISTS(SELECT 1 FROM studio.studio_knowledge_evidence WHERE location_id=loc AND payload->>'type'='profile' AND payload->>'path'='offer.description');
 SELECT id INTO STRICT question_id FROM studio.studio_knowledge_learn_questions WHERE location_id=loc AND body->>'text'='Who is this for?';
 ASSERT studio.studio_learn_project_answer(loc,subject,'substo',actor,question_id,'accept',NULL);
 ASSERT NOT studio.studio_learn_project_answer(loc,subject,'substo',actor,question_id,'edit','A different audience');
 ASSERT EXISTS(SELECT 1 FROM studio.studio_knowledge_learn_questions WHERE id=question_id AND status='answered' AND profile_update->>'value'='Small teams');
 ASSERT EXISTS(SELECT 1 FROM studio.studio_knowledge_insights WHERE location_id=loc AND statement='Small teams' AND status='approved');
 SELECT id INTO STRICT question_id FROM studio.studio_knowledge_learn_questions WHERE location_id=loc AND body->>'text'='What is public?';
 ASSERT studio.studio_learn_project_answer(loc,subject,'substo',actor,question_id,'skip',NULL);
 claim:=studio.studio_learn_project_device_command(secret,'substo','claim',claim_body)->0;
 job:=(claim->>'id')::uuid;
 completion:=jsonb_build_object('jobId',job,'workerId','learn-fixture','leaseToken',claim->>'lease_token');
 ASSERT studio.studio_learn_project_device_command(secret,'substo','fail',completion||'{"failure":{"code":"subscription_capacity","message":"Wait for renewal"}}')='"failed"';
 ASSERT studio.studio_learn_project_command(loc,subject,'substo',actor,'pause',run,job,target,'{}',NULL,'{}',NULL);
 ASSERT EXISTS(SELECT 1 FROM studio.studio_knowledge_learn_projects WHERE subject_id=subject AND status='paused' AND next_check_at IS NOT NULL);
 ASSERT studio.studio_learn_project_command(loc,subject,'substo',actor,'resume',run,job,target,'{}','core','{}',route);
 claim:=studio.studio_learn_project_device_command(secret,'substo','claim',claim_body)->0;
 job:=(claim->>'id')::uuid;
 completion:=jsonb_build_object('jobId',job,'workerId','learn-fixture','leaseToken',claim->>'lease_token');
 BEGIN
   PERFORM studio.studio_learn_project_device_command(secret,'substo','complete',completion||'{"result":{"knowledgeLearnProject":true,"stage":"core","value":{},"ai":{"provider":"openai","model":"other"}}}');
   RAISE EXCEPTION 'Learn project accepted other provider';
 EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
 ASSERT studio.studio_learn_project_device_command(secret,'substo','complete',completion
   ||'{"result":{"knowledgeLearnProject":true,"stage":"core","value":{},"ai":{"provider":"codex","model":"gpt-5.5"}}}')='true';
 effects:='{"core":{"oneLine":{"text":"A video maker"}},"areas":[{"name":"Knowledge Base","kind":"page","pages":["/studio/knowledge"]},{"name":"Design & brand","kind":"aspect","pages":[],"sources":["documentation/ui-design-principles.md"]}],
   "card":{"name":"Knowledge Base","partial":false,"card":{"headline":"Organize knowledge"}},
   "updates":[{"action":"add","statement":"Use a draft first.","reason":"The owner requested review.","unconfirmed":true,"lens":"change","category":"Editorial workflow","citation":{"type":"conversation","quote":"Keep a draft first."}}],
   "questions":[{"text":"Which label is right?","guess":"Knowledge","why":"It sets navigation.","findings":[0]}]}';
 ASSERT studio.studio_learn_project_command(loc,subject,'substo',actor,'advance',run,job,target,'{}',NULL,'{}',NULL,effects);
 ASSERT EXISTS(SELECT 1 FROM studio.studio_knowledge_learn_areas WHERE subject_id=subject AND name='Knowledge Base' AND NOT stale);
 ASSERT EXISTS(SELECT 1 FROM studio.studio_knowledge_learn_core WHERE subject_id=subject AND run_id=run);
 SELECT id INTO STRICT update_id FROM studio.studio_knowledge_updates WHERE location_id=loc AND subject_id=subject AND unconfirmed;
 ASSERT (SELECT proposed_category FROM studio.studio_knowledge_updates WHERE id=update_id)='Editorial workflow';
 ASSERT EXISTS(SELECT 1 FROM studio.studio_knowledge_learn_areas
   WHERE subject_id=subject AND name='Design & brand' AND result#>>'{area,kind}'='aspect');
 BEGIN
   PERFORM studio.studio_apply_knowledge_update(loc,'substo',actor,gen_random_uuid(),update_id,'auto','{}');
   RAISE EXCEPTION 'Unconfirmed takeaway auto-applied';
 EXCEPTION WHEN SQLSTATE '42501' THEN NULL; END;
 SELECT id INTO STRICT question_id FROM studio.studio_knowledge_learn_questions WHERE location_id=loc AND body->>'text'='Which label is right?';
 ASSERT studio.studio_learn_project_answer(loc,subject,'substo',actor,question_id,'edit','Project notes');
 UPDATE studio.studio_knowledge_learn_projects SET next_check_at=clock_timestamp()-interval '1 second' WHERE subject_id=subject;
 ASSERT studio.studio_learn_project_command(loc,subject,'substo',actor,'check',run,NULL,target,'{}','conversations','{}',route);
 claim:=studio.studio_learn_project_device_command(secret,'substo','claim',claim_body)->0;
 job:=(claim->>'id')::uuid;
 ASSERT studio.studio_learn_project_command(loc,subject,'substo',actor,'cancel',run,job,target,'{}',NULL,'{}',NULL);
 ASSERT studio.studio_learn_project_device_command(secret,'substo','complete',jsonb_build_object('jobId',job,'workerId','learn-fixture','leaseToken',claim->>'lease_token',
   'result','{"knowledgeLearnProject":true,"stage":"conversations","value":{},"ai":null}'::jsonb))='false';
 ASSERT NOT has_function_privilege('authenticated','studio.studio_learn_project_answer(text,uuid,text,text,uuid,text,text)','EXECUTE');
END $$;
