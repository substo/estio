BEGIN;
SELECT set_config('studio.test_answer_groups', :'phase2_retrieval', true) IS NOT NULL AS grouped_fixture_loaded;
DO $$
DECLARE
  loc text:='kb-phase2-eval'; actor text:='kb-phase2-eval-owner'; member text:='kb-answer-member';
  token text:=repeat('e2',32); member_token text:=repeat('e3',32); device uuid; member_device uuid;
  st uuid:=md5('kb-phase2-eval:statement:retention')::uuid; ev uuid:=md5('kb-phase2-eval:evidence:retention')::uuid;
  wrong uuid:=md5('kb-phase2-eval:evidence:staging-retention')::uuid;
  other uuid:=md5('kb-phase2-eval:statement:juniper-retention')::uuid;
  foreign_st uuid:=md5('kb-phase2-eval:statement:foreign-retention')::uuid;
  subject uuid; empty_topic uuid; src uuid; excerpt uuid; restricted_evidence uuid:=gen_random_uuid(); request uuid:=gen_random_uuid();
  saved jsonb; claimed jsonb; body jsonb; receipt jsonb; fact jsonb; res jsonb; bad jsonb; ask uuid;
  question text:='How long does Cedar Archive keep deleted production folders?';
  test_group jsonb; phrasing jsonb; selected_claims jsonb; expected_passage text;
  claim_input jsonb:='{"workerId":"kb-answer","limit":1,"leaseSeconds":90,"knowledgeAgentReady":true}';
BEGIN
  SELECT subject_id INTO STRICT subject FROM studio.studio_knowledge_statements WHERE (location_id,id)=(loc,st);
  INSERT INTO studio.studio_location_members(location_id,location_app,clerk_user_id,role) VALUES(loc,'substo',member,'admin');
  INSERT INTO studio.studio_knowledge_agent_locations VALUES(loc);
  device:=public.test_knowledge_agent_pair(loc,actor,'KBANSWRA',token);
  member_device:=public.test_knowledge_agent_pair(loc,member,'KBANSWRB',member_token);
  UPDATE studio.studio_devices SET report=report||'{"knowledgeAgentVersion":1,"knowledgeAgentProviders":["codex"],
    "deviceAiRouteVersion":1,"handlers":["studio.text_run","studio.knowledge_agent"]}' WHERE id IN (device,member_device);

  UPDATE studio.studio_devices SET seen_at=clock_timestamp()-interval '10 minutes' WHERE id=device;
  saved:=studio.studio_ask_knowledge(loc,'substo',actor,request,subject,NULL,question,'subject');
  ask:=(saved->>'jobId')::uuid;
  ASSERT ask IS NOT NULL AND studio.studio_read_knowledge_answers(loc,'substo',actor,subject)#>>'{0,status}'='queued';
  ASSERT (SELECT device_id IS NULL AND run_after='infinity' FROM studio.studio_jobs WHERE id=ask);
  ASSERT studio.studio_ask_knowledge(loc,'substo',actor,request,subject,NULL,question,'subject')->>'jobId'=ask::text;
  ASSERT studio.studio_read_knowledge_answers(loc,'substo',member,subject)='[]';
  ASSERT studio.studio_read_knowledge_answers(loc||'-foreign','substo',actor,subject)='[]';
  BEGIN
    PERFORM studio.studio_read_knowledge_answer(loc,'substo',member,ask);
    RAISE EXCEPTION 'a different member reopened a turn';
  EXCEPTION WHEN no_data_found THEN NULL; END;
  ASSERT studio.studio_priority_device_command(member_token,'substo','claim',claim_input)='[]';
  UPDATE studio.studio_devices SET seen_at=statement_timestamp() WHERE id IN (device,member_device);
  ASSERT studio.studio_priority_device_command(token,'substo','claim',claim_input)='[]';
  UPDATE studio.studio_devices SET report=report||'{"knowledgeAgentAnswerVersion":1}' WHERE id IN (device,member_device);
  claimed:=studio.studio_priority_device_command(token,'substo','claim',claim_input)->0;
  ASSERT claimed->>'id'=ask::text AND claimed#>>'{payload,question}'=question
    AND claimed#>>'{payload,answerScope}'='subject',claimed::text;
  body:=jsonb_build_object('workerId','kb-answer','jobId',ask,'leaseToken',claimed->'lease_token',
    'capability',claimed#>'{payload,capability}');
  res:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',
    body||jsonb_build_object('tool','search_knowledge','input','{"query":"production folders"}'::jsonb));
  ASSERT res->'items' @> jsonb_build_array(jsonb_build_object('id',st));
  ASSERT NOT res->'items' @> jsonb_build_array(jsonb_build_object('id',other));
  FOR bad IN SELECT jsonb_build_object('tool',name,'input','{}'::jsonb)
    FROM unnest(ARRAY['propose_change','propose_paste_change','complete_intake','link','propose_setup','read_code','read_source_chunk']) name LOOP
    BEGIN
      PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',body||bad);
      RAISE EXCEPTION 'answer-only tool passed';
    EXCEPTION WHEN SQLSTATE 'KA004' THEN NULL; END;
  END LOOP;
  BEGIN
    PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',
      body||jsonb_build_object('tool','read_section','input',jsonb_build_object('id',other)));
    RAISE EXCEPTION 'other subject read';
  EXCEPTION WHEN SQLSTATE 'KA001' THEN NULL; END;
  fact:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',
    body||jsonb_build_object('tool','read_section','input',jsonb_build_object('id',st)))#>'{claims,0}';
  ASSERT fact->>'evidenceId'=ev::text AND fact->>'text' LIKE '%14 days%';
  receipt:=jsonb_build_object('capability',body->'capability','provider','codex','model','native-default',
    'knowledgeAgent',true,'usage','{"input":0,"cached":0,"output":0}'::jsonb,'wallMs',0);
  FOR bad IN SELECT value FROM jsonb_array_elements(jsonb_build_array(
    fact||jsonb_build_object('evidenceId',gen_random_uuid()),
    fact||jsonb_build_object('evidenceId',wrong),
    fact||jsonb_build_object('text',replace(fact->>'text','14 days','30 days')),
    fact||jsonb_build_object('text','Cedar Archive sends invoices by email.'),
    fact||jsonb_build_object('statementId',foreign_st),
    fact||jsonb_build_object('quote',fact->>'text')
  )) LOOP
    BEGIN
      PERFORM studio.studio_knowledge_agent_device_command(token,'substo','complete',body||jsonb_build_object('result',
        receipt||jsonb_build_object('answer',jsonb_build_object('outcome','known','claims',jsonb_build_array(bad)))));
      RAISE EXCEPTION 'unsupported answer accepted';
    EXCEPTION WHEN SQLSTATE 'KA003' THEN NULL; END;
  END LOOP;

  -- An accessible contradictory citation makes a proposed Known answer Uncertain.
  INSERT INTO studio.studio_knowledge_changes(location_id,idempotency_key,request_id,kind,status,subject_id,mode,
    actor_app,actor_clerk_user_id,reason,conflict,receipt,result)
  VALUES(loc,'kb-answer-conflict',gen_random_uuid(),'revise','pending',subject,'auto','substo',actor,'Conflicting evidence',
    true,jsonb_build_object('input',jsonb_build_object('targetIds',jsonb_build_array(st))),'{}');
  res:=body||jsonb_build_object('result',receipt||jsonb_build_object('answer',jsonb_build_object('outcome','known','claims',jsonb_build_array(fact))));
  ASSERT studio.studio_knowledge_agent_device_command(token,'substo','complete',res)='true';
  ASSERT studio.studio_knowledge_agent_device_command(token,'substo','complete',res)='true';
  ASSERT studio.studio_read_knowledge_answer(loc,'substo',actor,ask)->>'outcome'='uncertain';
  ASSERT studio.studio_read_knowledge_answers(loc,'substo',actor,subject)#>'{0,claims,0}'=fact;
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_updates WHERE produced_by_job_id=ask);

  UPDATE studio.studio_knowledge_changes SET status='dismissed' WHERE location_id=loc AND idempotency_key='kb-answer-conflict';
  -- Deterministic receipt replay over all twelve phrasings. The fixture supplies selected passages instead of a provider call.
  FOR test_group IN SELECT value FROM jsonb_array_elements(current_setting('studio.test_answer_groups')::jsonb->'groups') LOOP
    FOR phrasing IN SELECT value FROM jsonb_array_elements(test_group->'phrasings') LOOP
      saved:=studio.studio_ask_knowledge(loc,'substo',actor,gen_random_uuid(),subject,NULL,phrasing->>'query','subject');
      ask:=(saved->>'jobId')::uuid;
      claimed:=studio.studio_priority_device_command(token,'substo','claim',claim_input)->0;
      ASSERT claimed->>'id'=ask::text;
      body:=jsonb_build_object('workerId','kb-answer','jobId',ask,'leaseToken',claimed->'lease_token',
        'capability',claimed#>'{payload,capability}');
      selected_claims:='[]';
      FOR expected_passage IN SELECT DISTINCT f.value#>>'{allowedPassages,0}' FROM jsonb_array_elements(test_group->'facts') f LOOP
        res:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',
          body||jsonb_build_object('tool','read_section','input',
            jsonb_build_object('id',md5('kb-phase2-eval:statement:'||expected_passage)::uuid)));
        ASSERT jsonb_array_length(res->'claims')=1;
        selected_claims:=selected_claims||(res->'claims');
      END LOOP;
      res:=body||jsonb_build_object('result',receipt||jsonb_build_object('capability',body->'capability','answer',
        jsonb_build_object('outcome',test_group->>'status','claims',selected_claims)));
      ASSERT studio.studio_knowledge_agent_device_command(token,'substo','complete',res)='true';
      res:=studio.studio_read_knowledge_answer(loc,'substo',actor,ask);
      ASSERT res->>'outcome'=test_group->>'status' AND res->'claims'=selected_claims;
    END LOOP;
  END LOOP;

  -- Advance the head, then reopen the exact historical citation from the conversation.
  src:=studio.studio_knowledge_ensure_source(loc,subject,'pasted_notes','Fixture source');
  excerpt:=studio.studio_knowledge_save_excerpt(loc,subject,src,'Cedar Archive keeps deleted production folders for 21 days.',
    '{}','{"_sourceUrl":"https://example.test/guide"}');
  SET CONSTRAINTS ALL DEFERRED;
  INSERT INTO studio.studio_knowledge_statement_revisions(location_id,statement_id,revision_no,full_text,levels,level_state,reason,original_status)
    SELECT loc,st,2,replace(full_text,'14 days','21 days'),
      replace(replace(levels::text,'14 days','21 days'),ev::text,restricted_evidence::text)::jsonb,'current','Maintenance','approved'
    FROM studio.studio_knowledge_statement_revisions WHERE (location_id,statement_id,revision_no)=(loc,st,1);
  INSERT INTO studio.studio_knowledge_statement_evidence(location_id,statement_id,revision_no,evidence_id,excerpt_id,payload,authority,relation)
    VALUES(loc,st,2,restricted_evidence,excerpt,'{"quote":"Cedar Archive keeps deleted production folders for 21 days."}','internal','supports');
  UPDATE studio.studio_knowledge_statements SET head_revision=2 WHERE (location_id,id)=(loc,st);
  SET CONSTRAINTS ALL IMMEDIATE;
  ASSERT EXISTS (SELECT FROM jsonb_array_elements(studio.studio_read_knowledge_answers(loc,'substo',actor,subject)) t
    WHERE t.value->>'id'=request::text AND t.value#>'{claims,0}'=fact);
  ASSERT studio.studio_knowledge_resolve_evidence(loc,'substo',actor,st,1,ev)->>'historical'='true';

  -- All subjects is an explicit run choice. A member can read a shared source until its access changes.
  saved:=studio.studio_ask_knowledge(loc,'substo',member,gen_random_uuid(),subject,NULL,question,'all');
  ask:=(saved->>'jobId')::uuid;
  claimed:=studio.studio_priority_device_command(member_token,'substo','claim',claim_input)->0;
  ASSERT claimed->>'id'=ask::text AND claimed#>>'{payload,answerScope}'='all';
  UPDATE studio.studio_location_members SET role='member' WHERE location_id=loc AND clerk_user_id=member;
  body:=jsonb_build_object('workerId','kb-answer','jobId',ask,'leaseToken',claimed->'lease_token',
    'capability',claimed#>'{payload,capability}');
  ASSERT studio.studio_knowledge_agent_device_command(member_token,'substo','knowledge_agent_tool',
    body||jsonb_build_object('tool','read_section','input',jsonb_build_object('id',other)))#>>'{claims,0,statementId}'=other::text;
  fact:=studio.studio_knowledge_agent_device_command(member_token,'substo','knowledge_agent_tool',
    body||jsonb_build_object('tool','read_section','input',jsonb_build_object('id',st)))#>'{claims,0}';
  ASSERT fact->>'revision'='2';
  UPDATE studio.studio_knowledge_subject_sources SET visibility='restricted' WHERE (location_id,id)=(loc,src);
  ASSERT studio.studio_knowledge_resolve_evidence(loc,'substo',member,st,2,restricted_evidence)='{"status":"unavailable"}';
  ASSERT studio.studio_knowledge_resolve_evidence(loc,'substo',actor,st,2,restricted_evidence)->>'status'='ok';
  receipt:=receipt||jsonb_build_object('capability',body->'capability');
  res:=body||jsonb_build_object('result',receipt||jsonb_build_object('answer',jsonb_build_object('outcome','known','claims',jsonb_build_array(fact))));
  BEGIN
    PERFORM studio.studio_knowledge_agent_device_command(member_token,'substo','complete',res);
    RAISE EXCEPTION 'restricted citation was saved';
  EXCEPTION WHEN SQLSTATE 'KA003' THEN NULL; END;
  UPDATE studio.studio_knowledge_subject_sources SET visibility='location' WHERE (location_id,id)=(loc,src);
  ASSERT studio.studio_knowledge_agent_device_command(member_token,'substo','complete',res)='true';
  UPDATE studio.studio_knowledge_subject_sources SET visibility='restricted' WHERE (location_id,id)=(loc,src);
  res:=studio.studio_read_knowledge_answer(loc,'substo',member,ask);
  ASSERT res->>'outcome'='unknown' AND res->'claims'='[]' AND res::text NOT LIKE '%21 days%';
  UPDATE studio.studio_knowledge_subject_sources SET visibility='location' WHERE (location_id,id)=(loc,src);
  ASSERT studio.studio_read_knowledge_answer(loc,'substo',member,ask)#>'{claims,0}'=fact;
  UPDATE studio.studio_knowledge_subject_sources SET visibility='restricted' WHERE (location_id,id)=(loc,src);
  -- Simulate a missing original in this rolled-back fixture; the snapshot binding still fences access.
  SET LOCAL session_replication_role=replica;
  DELETE FROM studio.studio_knowledge_excerpts WHERE (location_id,id)=(loc,excerpt);
  SET LOCAL session_replication_role=origin;
  ASSERT studio.studio_knowledge_resolve_evidence(loc,'substo',member,st,2,restricted_evidence)='{"status":"unavailable"}';
  ASSERT studio.studio_knowledge_resolve_evidence(loc,'substo',actor,st,2,restricted_evidence)->>'fromSnapshot'='true';
  DELETE FROM studio.studio_location_members WHERE location_id=loc AND clerk_user_id=member;
  BEGIN
    PERFORM studio.studio_read_knowledge_answer(loc,'substo',member,ask);
    RAISE EXCEPTION 'revoked member read answer';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  empty_topic:=(studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,subject,'Empty branch')->>'topicId')::uuid;
  saved:=studio.studio_ask_knowledge(loc,'substo',actor,gen_random_uuid(),subject,empty_topic,question,'topic');
  ask:=(saved->>'jobId')::uuid;
  claimed:=studio.studio_priority_device_command(token,'substo','claim',claim_input)->0;
  ASSERT claimed->>'id'=ask::text AND claimed#>>'{payload,answerScope}'='topic';
  body:=jsonb_build_object('workerId','kb-answer','jobId',ask,'leaseToken',claimed->'lease_token',
    'capability',claimed#>'{payload,capability}');
  BEGIN
    PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',
      body||jsonb_build_object('tool','read_section','input',jsonb_build_object('id',st)));
    RAISE EXCEPTION 'topic scope allowed a Statement from the subject root';
  EXCEPTION WHEN SQLSTATE 'KA001' THEN NULL; END;
  ASSERT studio.studio_knowledge_agent_device_command(token,'substo','fail',
    body||'{"failure":{"code":"fixture","message":"Fixture stopped"}}'::jsonb)='"failed"';
  ASSERT studio.studio_read_knowledge_answer(loc,'substo',actor,ask)->>'status'='failed';
  ASSERT NOT has_function_privilege('authenticated','studio.studio_read_knowledge_answers(text,text,text,uuid)','EXECUTE');
  ASSERT NOT has_table_privilege('service_role','studio.studio_knowledge_answer_turns','SELECT');
END $$;
ROLLBACK;
