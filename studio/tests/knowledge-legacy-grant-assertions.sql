BEGIN;
DO $$
DECLARE loc text := 'kb-legacy-grants'; actor text:='legacy-requester'; member text:='legacy-rejoined';
  token text:=repeat('b7',32); mac uuid; subject uuid; submission uuid:=gen_random_uuid(); job uuid; claim jsonb; body jsonb;
  args jsonb:='{"workerId":"legacy","limit":1,"leaseSeconds":90,"knowledgeAgentReady":true}';
BEGIN
  ASSERT (SELECT count(*)=4 AND count(membership_id)=0 AND count(revoked_at)=1
    FROM studio.studio_knowledge_subscription_optins WHERE location_id=loc);
  ASSERT studio.studio_knowledge_subscription_optin_owners(loc)='[]'::jsonb;
  ASSERT NOT studio.studio_knowledge_subscription_admits(loc,'substo','legacy-kept','substo',actor);
  ASSERT NOT studio.studio_knowledge_subscription_admits(loc,'substo','legacy-revoked','substo',actor);
  ASSERT NOT studio.studio_knowledge_subscription_admits(loc,'substo','legacy-left','substo',actor);
  ASSERT studio.studio_knowledge_subscription_admits(loc,'substo',actor,'substo',actor);
  mac:=public.test_knowledge_agent_pair(loc,member,'KBREGACY',token);
  UPDATE studio.studio_devices SET seen_at=statement_timestamp(),report=report||
    '{"knowledgeAgentVersion":1,"knowledgeAgentPasteVersion":2,"knowledgeAgentBudgetVersion":1,"deviceAiRouteVersion":1,
      "knowledgeAgentProviders":["codex"],"handlers":["studio.text_run","studio.knowledge_agent"]}'
    WHERE id=mac;
  subject:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Legacy grants','product',ARRAY['feature'])->>'topicId')::uuid;
  INSERT INTO studio.studio_knowledge_agent_locations VALUES(loc);
  PERFORM studio.studio_queue_knowledge_intake(loc,'substo',actor,subject,subject,submission,convert_to('An export contains dates.','UTF8'),'An export contains dates.');
  SELECT job_id INTO STRICT job FROM studio.studio_knowledge_paste_runs WHERE submission_id=submission;
  ASSERT studio.studio_priority_device_command(token,'substo','claim',args)='[]'::jsonb;
  INSERT INTO studio.studio_location_members(location_id,location_app,clerk_user_id,role) VALUES(loc,'substo','legacy-left','admin');
  ASSERT NOT studio.studio_knowledge_subscription_admits(loc,'substo','legacy-left','substo',actor);
  PERFORM studio.studio_set_knowledge_subscription_optin(loc,'substo',member,true);
  ASSERT studio.studio_knowledge_subscription_optin_owners(loc)=jsonb_build_array(member);
  claim:=studio.studio_priority_device_command(token,'substo','claim',args)->0;
  ASSERT claim->>'id'=job::text AND claim->>'created_by_clerk_user_id'=actor AND claim->>'device_id'=mac::text;
  body:=jsonb_build_object('workerId','legacy','jobId',job,'leaseToken',claim->'lease_token','leaseSeconds',90);
  DELETE FROM studio.studio_location_members WHERE location_id=loc AND clerk_user_id=actor;
  INSERT INTO studio.studio_location_members(location_id,location_app,clerk_user_id,role) VALUES(loc,'substo',actor,'admin');
  ASSERT studio.studio_priority_device_command(token,'substo','extend',body)='false'::jsonb,
    'The requester rejoining restored an old lease';
  UPDATE studio.studio_jobs SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=job;
  claim:=studio.studio_priority_device_command(token,'substo','claim',args)->0;
  ASSERT claim->>'id'=job::text AND claim->>'created_by_clerk_user_id'=actor AND claim->>'lease_token'<>body->>'leaseToken';
  PERFORM studio.studio_set_knowledge_subscription_optin(loc,'substo',member,false);
  ASSERT studio.studio_knowledge_subscription_optin_owners(loc)='[]'::jsonb;
  body:=jsonb_build_object('workerId','legacy','jobId',job,'leaseToken',claim->'lease_token','leaseSeconds',90);
  ASSERT studio.studio_priority_device_command(token,'substo','extend',body)='false'::jsonb;
END $$;
ROLLBACK;
