BEGIN;
DO $$
DECLARE
  loc text:='kb-route-permission'; actor text:='kb-route-requester'; teammate text:='kb-route-teammate';
  token text:=md5(gen_random_uuid()::text)||md5(gen_random_uuid()::text);
  mate_token text:=md5(gen_random_uuid()::text)||md5(gen_random_uuid()::text);
  foreign_token text:=md5(gen_random_uuid()::text)||md5(gen_random_uuid()::text);
  own_id uuid; mate_id uuid; remote_id uuid; topic uuid; subject uuid; submission uuid:=gen_random_uuid(); job uuid; version uuid;
  claim jsonb; body jsonb; old_body jsonb; part jsonb; answer_job uuid;
  passage text:='Orchard records can be exported as a table.';
  claim_args jsonb:='{"workerId":"kb-route","limit":1,"leaseSeconds":90,"knowledgeAgentReady":true}';
BEGIN
  PERFORM studio.studio_create_substo_location(loc,'Routing fixture',actor);
  subject:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Routing fixture','product',ARRAY['feature'])->>'topicId')::uuid;
  topic:=(studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,subject,'Exports')->>'topicId')::uuid;
  INSERT INTO studio.studio_knowledge_agent_locations VALUES(loc);
  own_id:=public.test_knowledge_agent_pair(loc,actor,'KBRTPRNA',token);
  INSERT INTO studio.studio_location_members(location_id,location_app,clerk_user_id,role) VALUES(loc,'substo',teammate,'admin');
  mate_id:=public.test_knowledge_agent_pair(loc,teammate,'KBRTPRNB',mate_token);
  PERFORM studio.studio_create_substo_location('kb-route-foreign','Foreign routing fixture','kb-route-outsider');
  remote_id:=public.test_knowledge_agent_pair('kb-route-foreign','kb-route-outsider','KBRTPRNC',foreign_token);
  UPDATE studio.studio_devices SET seen_at=statement_timestamp(),report=report||
    '{"knowledgeAgentVersion":1,"knowledgeAgentPasteVersion":2,"knowledgeAgentAnswerVersion":2,"knowledgeAgentBudgetVersion":1,"deviceAiRouteVersion":1,
      "knowledgeAgentProviders":["codex"],"handlers":["studio.text_run","studio.knowledge_agent"]}'
  WHERE id IN (own_id,remote_id);
  UPDATE studio.studio_location_members SET role='member' WHERE location_id=loc AND clerk_user_id=actor;
  UPDATE studio.studio_devices SET seen_at=statement_timestamp(),
    report=(SELECT report FROM studio.studio_devices WHERE id=own_id)||'{"knowledgeAgentPasteVersion":1,"knowledgeAgentProviders":["claude"],
      "claude":{"ready":true,"authenticated":true,"loginMethod":"claudeai"},"capacity":{"claude":true}}'
  WHERE id=mate_id;
  INSERT INTO public.settings_documents(scope_type,scope_id,domain,payload) VALUES('LOCATION',loc,'location.ai',
    '{"aiRouting":{"chain":[{"kind":"openai_key"},{"kind":"device_claude"},{"kind":"device_codex"}]}}');
  PERFORM studio.studio_queue_knowledge_intake(loc,'substo',actor,subject,topic,submission,convert_to(passage,'UTF8'),passage);
  SELECT r.job_id,r.version_id INTO STRICT job,version FROM studio.studio_knowledge_paste_runs r WHERE r.submission_id=submission;
  ASSERT studio.studio_priority_device_command(mate_token,'substo','claim',claim_args)='[]'::jsonb;
  ASSERT (SELECT attempts=0 FROM studio.studio_jobs WHERE id=job);
  ASSERT NOT studio.studio_knowledge_subscription_admits(loc,'substo',teammate,'estio',actor);

  PERFORM studio.studio_set_knowledge_subscription_optin(loc,'substo',teammate,true);
  ASSERT studio.studio_pick_knowledge_paste_device(loc,'substo',actor)=own_id, 'old paste handler was selected';
  UPDATE studio.studio_devices SET report=report||'{"knowledgeAgentPasteVersion":2}' WHERE id=mate_id;
  ASSERT studio.studio_pick_knowledge_paste_device(loc,'substo',actor)=mate_id, 'first eligible provider must win across devices';
  ASSERT studio.studio_priority_device_command(token,'substo','claim',claim_args)='[]'::jsonb;
  claim:=studio.studio_priority_device_command(mate_token,'substo','claim',claim_args)->0;
  ASSERT claim->>'id'=job::text AND claim#>>'{route,candidates,0,kind}'='device_claude', coalesce(claim::text,'no claim');
  ASSERT claim->>'created_by_clerk_user_id'=actor AND claim->>'device_id'=mate_id::text;
  old_body:=jsonb_build_object('workerId','kb-route','jobId',job,'leaseToken',claim->'lease_token',
    'capability',claim#>'{payload,capability}','leaseSeconds',90);
  body:=old_body||jsonb_build_object('tool','read_source_chunk','input',jsonb_build_object('sourceRevisionId',version));
  part:=studio.studio_priority_device_command(mate_token,'substo','knowledge_agent_tool',body);
  ASSERT part->>'partId' IS NOT NULL, part::text;
  ASSERT part->>'pastedBy'='member', part::text;
  BEGIN
    PERFORM studio.studio_priority_device_command(foreign_token,'substo','knowledge_agent_tool',body);
    RAISE EXCEPTION 'A foreign Location could read the paste';
  EXCEPTION WHEN SQLSTATE 'KA001' THEN NULL; END;

  BEGIN
    PERFORM studio.studio_priority_device_command(mate_token,'substo','knowledge_agent_tool',body||jsonb_build_object(
      'input',jsonb_build_object('sourceRevisionId',gen_random_uuid())));
    RAISE EXCEPTION 'A paste grant opened a different source';
  EXCEPTION WHEN SQLSTATE 'KA001' THEN NULL; END;

  -- Repeating Enable preserves the current grant. Revoking closes all lease actions immediately.
  PERFORM studio.studio_set_knowledge_subscription_optin(loc,'substo',teammate,true);
  ASSERT studio.studio_priority_device_command(mate_token,'substo','extend',old_body)='true'::jsonb;
  PERFORM studio.studio_set_knowledge_subscription_optin(loc,'substo',teammate,false);
  ASSERT studio.studio_priority_device_command(mate_token,'substo','extend',old_body)='false'::jsonb;
  ASSERT studio.studio_priority_device_command(mate_token,'substo','complete',old_body)='false'::jsonb;
  ASSERT studio.studio_priority_device_command(mate_token,'substo','fail',old_body)='"lease_lost"'::jsonb;
  BEGIN
    PERFORM studio.studio_priority_device_command(mate_token,'substo','knowledge_agent_tool',body);
    RAISE EXCEPTION 'A revoked lease could read source evidence';
  EXCEPTION WHEN SQLSTATE 'KA008' THEN NULL; END;
  PERFORM studio.studio_set_knowledge_subscription_optin(loc,'substo',teammate,true);
  ASSERT studio.studio_priority_device_command(mate_token,'substo','complete',old_body)='false'::jsonb, 'regrant restored an old lease';

  -- The retry follows the changed order and does not change the job actor. A limit skips an eligible provider.
  UPDATE public.settings_documents SET payload='{"aiRouting":{"chain":[{"kind":"openai_key"},{"kind":"device_codex"},{"kind":"device_claude"}]}}'
  WHERE scope_id=loc AND domain='location.ai';
  UPDATE studio.studio_jobs SET lease_expires_at=statement_timestamp()-interval '1 second' WHERE id=job;
  ASSERT studio.studio_pick_knowledge_paste_device(loc,'substo',actor)=own_id;
  UPDATE studio.studio_devices SET report=jsonb_set(report,'{capacity,codex}','false') WHERE id=own_id;
  ASSERT studio.studio_pick_knowledge_paste_device(loc,'substo',actor)=mate_id, 'unavailable first subscription blocked the fallback';
  UPDATE studio.studio_devices SET report=jsonb_set(report,'{capacity,codex}','true') WHERE id=own_id;
  claim:=studio.studio_priority_device_command(token,'substo','claim',claim_args)->0;
  ASSERT claim->>'id'=job::text AND claim#>>'{route,candidates,0,kind}'='device_codex', coalesce(claim::text,'no retry');
  ASSERT claim->>'lease_token'<>old_body->>'leaseToken';
  body:=jsonb_build_object('workerId','kb-route','jobId',job,'leaseToken',claim->'lease_token','capability',claim#>'{payload,capability}');
  part:=studio.studio_priority_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object(
    'tool','read_source_chunk','input',jsonb_build_object('sourceRevisionId',version)));
  ASSERT studio.studio_priority_device_command(token,'substo','complete',body||jsonb_build_object(
    'result',jsonb_build_object('capability',body->'capability','provider','codex','model','native-default',
      'knowledgeAgent',true,'usage','{"input":0,"cached":0,"output":0}'::jsonb,'wallMs',0,
      'pasteCheckpoint',jsonb_build_object('processedPartIds',jsonb_build_array(part->'partId'),
        'proposalIds','[]'::jsonb,'skipReason','The sample only checks routing.'))))='true'::jsonb;
  ASSERT (SELECT status='succeeded' AND created_by_clerk_user_id=actor FROM studio.studio_jobs WHERE id=job);

  -- A team paste grant cannot delegate another source or a subject with Mac-bound evidence.
  INSERT INTO studio.studio_knowledge_subject_sources(location_id,subject_id,kind,name,visibility)
    VALUES(loc,subject,'local_project','Private checkout','restricted');
  UPDATE public.settings_documents SET payload='{"aiRouting":{"chain":[{"kind":"device_claude"},{"kind":"device_codex"}]}}'
  WHERE scope_id=loc AND domain='location.ai';
  ASSERT studio.studio_pick_scoped_paste_device(loc,'substo',actor,subject)=own_id;
  submission:=gen_random_uuid();
  PERFORM studio.studio_queue_knowledge_intake(loc,'substo',actor,subject,topic,submission,convert_to('A second export field.','UTF8'),'A second export field.');
  SELECT r.job_id INTO STRICT job FROM studio.studio_knowledge_paste_runs r WHERE r.submission_id=submission;
  ASSERT studio.studio_priority_device_command(mate_token,'substo','claim',claim_args)='[]'::jsonb;
  claim:=studio.studio_priority_device_command(token,'substo','claim',claim_args)->0;
  ASSERT claim->>'id'=job::text AND claim->>'device_id'=own_id::text;
  body:=jsonb_build_object('workerId','kb-route','jobId',job,'leaseToken',claim->'lease_token',
    'failure','{"code":"fixture_stop","message":"Stopped before generation","retryable":false}'::jsonb);
  ASSERT studio.studio_priority_device_command(token,'substo','fail',body)='"failed"'::jsonb;
  DELETE FROM studio.studio_knowledge_subject_sources WHERE location_id=loc AND kind='local_project';
  UPDATE public.settings_documents SET payload='{"aiRouting":{"chain":[{"kind":"device_codex"},{"kind":"device_claude"}]}}'
  WHERE scope_id=loc AND domain='location.ai';

  answer_job:=(studio.studio_ask_knowledge(loc,'substo',actor,gen_random_uuid(),subject,NULL,
    'How do I export these records?','subject',NULL,2)->>'jobId')::uuid;
  ASSERT studio.studio_priority_device_command(mate_token,'substo','claim',claim_args)='[]'::jsonb;
  claim:=studio.studio_priority_device_command(token,'substo','claim',claim_args)->0;
  ASSERT claim->>'id'=answer_job::text AND claim->>'device_id'=own_id::text, coalesce(claim::text,'no foreground claim');

  submission:=gen_random_uuid();
  passage:='An export contains the timestamps.';
  PERFORM studio.studio_queue_knowledge_intake(loc,'substo',actor,subject,topic,submission,convert_to(passage,'UTF8'),passage);
  SELECT r.job_id INTO STRICT job FROM studio.studio_knowledge_paste_runs r WHERE r.submission_id=submission;
  claim:=studio.studio_priority_device_command(mate_token,'substo','claim',claim_args)->0;
  ASSERT claim->>'id'=job::text, coalesce(claim::text,'no teammate claim while requester is busy');
  body:=jsonb_build_object('workerId','kb-route','jobId',job,'leaseToken',claim->'lease_token',
    'failure','{"code":"fixture_stop","message":"Stopped before generation","retryable":false}'::jsonb);
  ASSERT studio.studio_priority_device_command(mate_token,'substo','fail',body)='"failed"'::jsonb;
  PERFORM studio.studio_set_knowledge_subscription_optin(loc,'substo',teammate,false);
  BEGIN
    PERFORM studio.studio_member_job_action(loc,'substo',teammate,job,'retry');
    RAISE EXCEPTION 'The subscription owner retried somebody else’s job';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  ASSERT (studio.studio_member_job_action(loc,'substo',actor,job,'retry')).status='queued';
  ASSERT (SELECT route IS NULL AND run_after='infinity' FROM studio.studio_jobs WHERE id=job);
  ASSERT studio.studio_priority_device_command(mate_token,'substo','claim',claim_args)='[]'::jsonb;
  PERFORM studio.studio_set_knowledge_subscription_optin(loc,'substo',teammate,true);

  UPDATE public.settings_documents SET payload='{"aiRouting":{"chain":[{"kind":"openai_key"}]}}' WHERE scope_id=loc;
  ASSERT studio.studio_pick_knowledge_paste_device(loc,'substo',actor) IS NULL, 'paid-only order routed a paste';
  BEGIN
    PERFORM studio.studio_claim_topic_knowledge_synthesis(loc,topic,'substo',actor,'{"candidates":[{"kind":"openai_key"}]}');
    RAISE EXCEPTION 'Scheduled synthesis accepted a paid candidate';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  DELETE FROM studio.studio_location_members WHERE location_id=loc AND clerk_user_id=teammate;
  ASSERT NOT studio.studio_knowledge_subscription_admits(loc,'substo',teammate,'substo',actor);
  INSERT INTO studio.studio_location_members(location_id,location_app,clerk_user_id,role) VALUES(loc,'substo',teammate,'admin');
  ASSERT NOT studio.studio_knowledge_subscription_admits(loc,'substo',teammate,'substo',actor), 'rejoining restored the grant';
  DELETE FROM studio.studio_location_members WHERE location_id=loc AND clerk_user_id=actor;
  PERFORM studio.studio_set_knowledge_subscription_optin(loc,'substo',teammate,true);
  ASSERT NOT studio.studio_knowledge_subscription_admits(loc,'substo',teammate,'substo',actor), 'departed requester can dispatch work';
END $$;
ROLLBACK;
