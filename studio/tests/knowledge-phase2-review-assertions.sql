BEGIN;
\ir knowledge-atomic-apply-fixture.sql

CREATE FUNCTION pg_temp.ask(p_loc text,p_user text,p_subject uuid,p_turn uuid,p_prompt text,p_discussion uuid DEFAULT NULL)
RETURNS uuid LANGUAGE sql AS $$
  SELECT (studio.studio_ask_knowledge(p_loc,'substo',p_user,p_turn,p_subject,NULL,p_prompt,'subject',p_discussion,2)->>'jobId')::uuid
$$;
CREATE FUNCTION pg_temp.claim(p_token text,p_job uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE j jsonb;
BEGIN
  j:=studio.studio_priority_device_command(p_token,'substo','claim',
    '{"workerId":"review-test","limit":1,"leaseSeconds":90,"knowledgeAgentReady":true}')->0;
  ASSERT j->>'id'=p_job::text AND j#>>'{payload,answerVersion}'='2',coalesce(j::text,'No claimed job');
  RETURN jsonb_build_object('workerId','review-test','jobId',p_job,'leaseToken',j->'lease_token','capability',j#>'{payload,capability}');
END $$;
CREATE FUNCTION pg_temp.complete(p_token text,p_claim jsonb,p_answer jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT studio.studio_priority_device_command(p_token,'substo','complete',p_claim||
    jsonb_build_object('result',jsonb_build_object('capability',p_claim->'capability','provider','codex','model','native-default',
      'knowledgeAgent',true,'usage','{"input":0,"cached":0,"output":0}'::jsonb,'wallMs',0,'answer',p_answer)))
$$;
CREATE FUNCTION pg_temp.decision(p_quote text,p_text text,p_target jsonb DEFAULT NULL,p_conflict boolean DEFAULT false)
RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('outcome','unknown','claims','[]'::jsonb,'decision',jsonb_build_object(
    'quote',p_quote,'text',p_text,'target',p_target,'conflict',p_conflict,
    'levels',jsonb_build_object('headline',p_text,'bullets',jsonb_build_array(
      jsonb_build_object('text','**Source detail:** '||p_text,'citations','[0]'::jsonb),
      jsonb_build_object('text','**Confirmed detail:** '||p_text,'citations','[0]'::jsonb),
      jsonb_build_object('text','**Subject detail:** '||p_text,'citations','[0]'::jsonb)),
      'sentenceSpans',jsonb_build_array(jsonb_build_object('start',0,'end',char_length(p_text),'citations','[0]'::jsonb)))))
$$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$ SELECT true $$;

DO $$
DECLARE
  loc text:='kb-phase2-eval'; actor text:='kb-phase2-eval-owner'; member text:='kb-review-member';
  token text:=repeat('e8',32); mate_token text:=repeat('e9',32); device uuid; mate_device uuid;
  st uuid:=md5('kb-phase2-eval:statement:retention')::uuid;
  subject uuid; topic uuid; turn uuid; job uuid; lease jsonb; answer jsonb; fact jsonb; d jsonb;
  now_quote text:='We have decided that each reader may borrow one lantern.';
  revised text:='Each reader may borrow one lantern.';
  q text; source uuid; decision_receipt uuid; review_id uuid; race_id uuid; edit_id uuid; edit_req uuid:=gen_random_uuid(); edited text:='Borrowed maps come in blue sleeves.';
  saved_statement uuid; saved_evidence uuid; saved jsonb; staging jsonb; section uuid;
  original_report jsonb:='{"knowledgeAgentVersion":1,"knowledgeAgentProviders":["codex"],"deviceAiRouteVersion":1,"handlers":["studio.text_run","studio.knowledge_agent"],"knowledgeAgentPasteVersion":2}';
  counter_quote text:='Cedar Archive keeps deleted production folders for 30 days.';
  no_claims jsonb:='{"outcome":"unknown","claims":[]}';
BEGIN
  SELECT subject_id,topic_id INTO STRICT subject,topic FROM studio.studio_knowledge_statements WHERE (location_id,id)=(loc,st);
  INSERT INTO studio.studio_location_members(location_id,location_app,clerk_user_id,role) VALUES(loc,'substo',member,'admin');
  INSERT INTO studio.studio_knowledge_agent_locations VALUES(loc);
  device:=public.test_knowledge_agent_pair(loc,actor,'KBREVWRA',token);
  mate_device:=public.test_knowledge_agent_pair(loc,member,'KBREVWRB',mate_token);
  UPDATE studio.studio_location_members SET role='member' WHERE (location_id,location_app,clerk_user_id)=(loc,'substo',member);
  UPDATE studio.studio_devices SET seen_at=statement_timestamp(),report=report||original_report||'{"knowledgeAgentAnswerVersion":1}' WHERE id IN (device,mate_device);

  turn:=gen_random_uuid();
  job:=pg_temp.ask(loc,actor,subject,turn,'How long are production folders kept, and what is the late fee?');
  ASSERT studio.studio_priority_device_command(token,'substo','claim',
    '{"workerId":"review-test","limit":1,"leaseSeconds":90,"knowledgeAgentReady":true}')='[]';
  UPDATE studio.studio_devices SET report=report||'{"knowledgeAgentAnswerVersion":2}' WHERE id IN (device,mate_device);
  lease:=pg_temp.claim(token,job);
  fact:=studio.studio_priority_device_command(token,'substo','knowledge_agent_tool',lease||jsonb_build_object(
    'tool','read_section','input',jsonb_build_object('id',st)))#>'{claims,0}';
  ASSERT fact->>'text' LIKE '%14 days%';
  answer:=jsonb_build_object('outcome','uncertain','claims',jsonb_build_array(fact),'missing','the late fee');
  BEGIN
    PERFORM pg_temp.complete(token,lease,answer||jsonb_build_object('missing','How long are production folders kept, and what is the late fee?'));
    RAISE EXCEPTION 'A claim and a whole-question gap were accepted together';
  EXCEPTION WHEN SQLSTATE 'KA004' THEN NULL; END;
  BEGIN
    PERFORM pg_temp.complete(token,lease,answer||'{"missing":"the visitor charge"}');
    RAISE EXCEPTION 'Invented missing part accepted';
  EXCEPTION WHEN SQLSTATE 'KA004' THEN NULL; END;
  ASSERT pg_temp.complete(token,lease,answer)='true';
  saved:=studio.studio_read_knowledge_answer(loc,'substo',actor,job);
  ASSERT saved->>'missing'='the late fee' AND saved#>'{claims,0}'=fact AND saved->'disputes'='[]';

  -- A real pending citation is shown only while both the comparison and its source are accessible.
  turn:=gen_random_uuid();
  q:='We have decided Cedar Archive keeps deleted production folders for 30 days.';
  job:=pg_temp.ask(loc,actor,subject,turn,q);
  lease:=pg_temp.claim(token,job);
  ASSERT pg_temp.complete(token,lease,pg_temp.decision(q,counter_quote,fact,true))='true';
  saved:=studio.studio_read_knowledge_answer(loc,'substo',actor,job);
  ASSERT saved#>>'{decision,status}'='pending';
  decision_receipt:=(saved#>>'{decision,receiptId}')::uuid;
  SELECT id INTO STRICT review_id FROM studio.studio_knowledge_changes WHERE location_id=loc AND idempotency_key=decision_receipt::text;
  ASSERT pg_temp.complete(token,lease,pg_temp.decision(q,counter_quote,fact,true))='true';
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_change_notices n
    WHERE (n.location_id,n.job_id,n.receipt_id,n.pending)=(loc,job,decision_receipt,1))=1;
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_owner_decisions WHERE (location_id,turn_id)=(loc,turn))=1;

  turn:=gen_random_uuid();
  job:=pg_temp.ask(loc,member,subject,turn,'How long are production folders kept?');
  lease:=pg_temp.claim(mate_token,job);
  ASSERT pg_temp.complete(mate_token,lease,jsonb_build_object('outcome','known','claims',jsonb_build_array(fact)))='true';
  saved:=studio.studio_read_knowledge_answer(loc,'substo',member,job);
  ASSERT saved->>'outcome'='uncertain' AND saved#>>'{disputes,0,quotes,0}'=q AND saved#>'{claims,0}'=fact;
  SELECT x.source_id INTO STRICT source FROM studio.studio_knowledge_excerpts x
  JOIN studio.studio_knowledge_owner_decisions o ON (o.location_id,o.proposal#>>'{evidence,0,excerptId}')=(x.location_id,x.id::text)
  WHERE (o.location_id,o.receipt_id)=(loc,decision_receipt);
  UPDATE studio.studio_knowledge_subject_sources SET visibility='restricted' WHERE (location_id,id)=(loc,source);
  saved:=studio.studio_read_knowledge_answer(loc,'substo',member,job);
  ASSERT saved->>'outcome'='known' AND saved->'disputes'='[]' AND saved::text NOT LIKE '%30 days%';
  UPDATE studio.studio_knowledge_subject_sources SET visibility='location' WHERE (location_id,id)=(loc,source);
  ASSERT studio.studio_read_knowledge_answer(loc,'substo',member,job)#>>'{disputes,0,quotes,0}'=q;

  -- Questions, hypotheticals, reported speech and suggestions carry no decision result from the classifier.
  FOREACH q IN ARRAY ARRAY['What is the loan limit?','What if loans lasted nine days?',
    'A visitor said “Loans last nine days.”','I suggest a ten day loan.'] LOOP
    job:=pg_temp.ask(loc,actor,subject,gen_random_uuid(),q);
    lease:=pg_temp.claim(token,job);
    ASSERT pg_temp.complete(token,lease,no_claims)='true';
  END LOOP;
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_owner_decisions WHERE location_id=loc)=1;

  d:=pg_temp.decision(now_quote,revised);
  job:=pg_temp.ask(loc,member,subject,gen_random_uuid(),now_quote);
  lease:=pg_temp.claim(mate_token,job);
  ASSERT pg_temp.complete(mate_token,lease,d)='true';
  ASSERT studio.studio_read_knowledge_answer(loc,'substo',member,job)#>>'{decision,status}'='authority_required';
  PERFORM studio.studio_set_knowledge_decision_maker(loc,'substo',actor,'substo',member,true);
  job:=pg_temp.ask(loc,member,subject,gen_random_uuid(),now_quote);
  lease:=pg_temp.claim(mate_token,job);
  PERFORM studio.studio_set_knowledge_decision_maker(loc,'substo',actor,'substo',member,false);
  ASSERT pg_temp.complete(mate_token,lease,d)='true';
  ASSERT studio.studio_read_knowledge_answer(loc,'substo',member,job)#>>'{decision,status}'='authority_required';
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_owner_decisions WHERE location_id=loc)=1;

  PERFORM studio.studio_set_knowledge_decision_maker(loc,'substo',actor,'substo',member,true);
  turn:=gen_random_uuid();
  job:=pg_temp.ask(loc,member,subject,turn,now_quote);
  lease:=pg_temp.claim(mate_token,job);
  BEGIN
    PERFORM pg_temp.complete(mate_token,lease,jsonb_set(d,'{decision,quote}',to_jsonb(now_quote||' Invented.')));
    RAISE EXCEPTION 'Invented decision quote accepted';
  EXCEPTION WHEN SQLSTATE 'KA003' THEN NULL; END;
  ASSERT pg_temp.complete(mate_token,lease,d)='true';
  ASSERT pg_temp.complete(mate_token,lease,d)='true';
  saved:=studio.studio_read_knowledge_answer(loc,'substo',member,job);
  ASSERT saved#>>'{decision,status}'='applied';
  SELECT e.statement_id,e.evidence_id INTO STRICT saved_statement,saved_evidence FROM studio.studio_knowledge_statement_evidence e
    WHERE location_id=loc AND e.payload->>'turnId'=turn::text AND e.actor_clerk_user_id=member AND e.payload->>'quote'=now_quote
      AND e.captured_at=(SELECT created_at FROM studio.studio_knowledge_answer_turns WHERE (location_id,request_id)=(loc,turn));
  ASSERT studio.studio_knowledge_resolve_evidence(loc,'substo',member,saved_statement,1,saved_evidence)->>'conversationTurnId'=turn::text;
  ASSERT NOT studio.studio_knowledge_resolve_evidence(loc,'substo',actor,saved_statement,1,saved_evidence) ? 'conversationTurnId';
  BEGIN
    UPDATE studio.studio_knowledge_answer_turns SET question='Changed' WHERE (location_id,request_id)=(loc,turn);
    RAISE EXCEPTION 'Saved user text was mutable';
  EXCEPTION WHEN check_violation THEN NULL; END;

  -- Discuss the selected proposal. The model receives only its accessible evidence and the accepted comparison.
  turn:=gen_random_uuid();
  job:=pg_temp.ask(loc,actor,subject,turn,'Which passage supports the proposed duration?',decision_receipt);
  lease:=pg_temp.claim(token,job);
  saved:=studio.studio_priority_device_command(token,'substo','knowledge_agent_tool',lease||jsonb_build_object(
    'tool','read_section','input',jsonb_build_object('id',review_id)));
  ASSERT saved->>'proposal'=counter_quote AND saved#>'{accepted,0}'=fact;
  BEGIN
    PERFORM studio.studio_priority_device_command(token,'substo','knowledge_agent_tool',lease||jsonb_build_object(
      'tool','read_section','input',jsonb_build_object('id',st)));
    RAISE EXCEPTION 'Discussion read an arbitrary Statement';
  EXCEPTION WHEN SQLSTATE 'KA004' THEN NULL; END;
  BEGIN
    PERFORM pg_temp.complete(token,lease,d);
    RAISE EXCEPTION 'Discussion could record a decision';
  EXCEPTION WHEN SQLSTATE 'KA004' THEN NULL; END;
  ASSERT pg_temp.complete(token,lease,jsonb_build_object('outcome','known','claims','[]'::jsonb,'discussionQuotes',saved->'quotes'))='true';
  answer:=studio.studio_read_knowledge_answers(loc,'substo',actor,subject,NULL,decision_receipt)->0;
  ASSERT answer->>'outcome'='known' AND answer->'claims'='[]' AND answer->'discussionQuotes'=saved->'quotes'
    AND answer->>'missing' IS NULL;

  -- Approved policy questions keep a pending counterclaim separate from the accepted evidence.
  job:=pg_temp.ask(loc,actor,subject,gen_random_uuid(),'Is the proposed duration the approved retention policy?',decision_receipt);
  lease:=pg_temp.claim(token,job);
  BEGIN
    PERFORM pg_temp.complete(token,lease,jsonb_build_object('outcome','known','claims',
      jsonb_build_array(fact||jsonb_build_object('text',counter_quote)),'discussionQuotes','[]'::jsonb));
    RAISE EXCEPTION 'A proposed duration appeared as accepted evidence';
  EXCEPTION WHEN SQLSTATE 'KA003' THEN NULL; END;
  BEGIN
    PERFORM pg_temp.complete(token,lease,jsonb_build_object('outcome','known','claims','[]'::jsonb,
      'discussionQuotes',jsonb_build_array(counter_quote||' Invented.')));
    RAISE EXCEPTION 'An altered proposal quote appeared in a receipt';
  EXCEPTION WHEN SQLSTATE 'KA003' THEN NULL; END;
  ASSERT pg_temp.complete(token,lease,jsonb_build_object('outcome','uncertain','claims',jsonb_build_array(fact),
    'discussionQuotes',saved->'quotes'))='true';
  answer:=studio.studio_read_knowledge_answer(loc,'substo',actor,job);
  ASSERT answer->>'outcome'='uncertain' AND answer#>'{claims,0}'=fact AND answer->'discussionQuotes'=saved->'quotes'
    AND answer->>'missing' IS NULL;
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_owner_decisions WHERE location_id=loc)=2;
  ASSERT (SELECT head_revision FROM studio.studio_knowledge_statements WHERE (location_id,id)=(loc,st))=1;

  -- Keep, Edit and Skip all run through normal admission. This fixture leaves one pending change for a two-session race.
  PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,NULL,'ask');
  q:='Each borrowed map comes in a blue sleeve.';
  staging:=jsonb_build_object('reads','[]'::jsonb,'changes',jsonb_build_array(
    jsonb_build_object('key','map-sleeve','op','add','quote',q,'text',q,'base','{}'::jsonb)));
  saved:=pg_temp.stage(loc,actor,token,subject,topic,q,staging);
  edit_id:=pg_temp.receipt(loc,saved,'map-sleeve');
  ASSERT studio.studio_apply_knowledge_update(loc,'substo',actor,edit_req,edit_id,'owner',jsonb_build_object('text',edited))->>'outcome'='applied';
  ASSERT studio.studio_apply_knowledge_update(loc,'substo',actor,edit_req,edit_id,'owner',jsonb_build_object('text',edited))->>'replayed'='true';
  SELECT e.statement_id,e.evidence_id INTO STRICT saved_statement,saved_evidence FROM studio.studio_knowledge_statement_evidence e
    WHERE location_id=loc AND e.payload->>'requestId'=edit_req::text AND e.actor_clerk_user_id=actor;
  ASSERT (SELECT h.levels#>>'{bullets,0,text}'=edited AND h.levels#>>'{sentenceSpans,0,citations,0}'=saved_evidence::text
    FROM studio.studio_knowledge_statement_heads h WHERE (h.location_id,h.id)=(loc,saved_statement));
  ASSERT studio.studio_undo_knowledge_update(loc,'substo',actor,gen_random_uuid(),edit_id)->>'outcome'='undone';
  ASSERT (SELECT status FROM studio.studio_knowledge_statement_heads h WHERE (h.location_id,h.id)=(loc,saved_statement))='superseded';

  ASSERT studio.studio_dismiss_knowledge_update(loc,'substo',actor,gen_random_uuid(),decision_receipt)->>'outcome'='dismissed';
  q:='The reading room uses green curtains.';
  staging:=jsonb_build_object('reads','[]'::jsonb,'changes',jsonb_build_array(
    jsonb_build_object('key','green-curtains','op','add','quote',q,'text',q,'base','{}'::jsonb)));
  saved:=pg_temp.stage(loc,actor,token,subject,topic,q,staging);
  section:=(saved->>'version')::uuid;
  edit_id:=pg_temp.receipt(loc,saved,'green-curtains');
  ASSERT studio.studio_dismiss_knowledge_update(loc,'substo',actor,gen_random_uuid(),edit_id)->>'outcome'='dismissed';
  saved:=pg_temp.stage(loc,actor,token,subject,topic,q,jsonb_set(staging,'{changes,0,key}','"same-input"'));
  race_id:=pg_temp.receipt(loc,saved,'same-input');
  ASSERT race_id<>edit_id AND NOT EXISTS (SELECT FROM studio.studio_knowledge_changes WHERE location_id=loc AND idempotency_key=race_id::text);
  ASSERT studio.studio_knowledge_admit_proposal(loc,'substo',actor,gen_random_uuid(),race_id)->>'outcome'='dismissed';

  PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,NULL,'auto');
  q:='We have decided to keep deleted production folders for 16 days.';
  job:=pg_temp.ask(loc,actor,subject,gen_random_uuid(),q);
  lease:=pg_temp.claim(token,job);
  d:=pg_temp.decision(q,'Cedar Archive keeps deleted production folders for 16 days.',fact);
  BEGIN
    PERFORM studio.studio_priority_device_command(token,'substo','complete',lease||jsonb_build_object('result',
      jsonb_build_object('capability',lease->'capability','provider','codex','model','native-default',
        'reply',q,'answer',d)));
    RAISE EXCEPTION 'Assistant text became a decision source';
  EXCEPTION WHEN SQLSTATE 'KA004' THEN NULL; END;
  ASSERT pg_temp.complete(token,lease,d)='true';
  saved:=studio.studio_read_knowledge_answer(loc,'substo',actor,job);
  ASSERT saved#>>'{decision,status}'='applied';
  edit_id:=(saved#>>'{decision,receiptId}')::uuid;
  ASSERT (SELECT head_revision=2 FROM studio.studio_knowledge_statements WHERE (location_id,id)=(loc,st));
  ASSERT (SELECT h.levels->>'headline' LIKE '%16 days%' FROM studio.studio_knowledge_statement_heads h WHERE (h.location_id,h.id)=(loc,st));
  ASSERT studio.studio_knowledge_resolve_evidence(loc,'substo',actor,st,1,(fact->>'evidenceId')::uuid)->>'quote'=fact->>'text';

  q:='We have decided to keep deleted production folders for 18 days.';
  job:=pg_temp.ask(loc,actor,subject,gen_random_uuid(),q);
  lease:=pg_temp.claim(token,job);
  fact:=studio.studio_priority_device_command(token,'substo','knowledge_agent_tool',lease||jsonb_build_object(
    'tool','read_section','input',jsonb_build_object('id',st)))#>'{claims,0}';
  ASSERT fact->>'text' LIKE '%16 days%' AND fact->>'revision'='2';
  ASSERT pg_temp.complete(token,lease,pg_temp.decision(q,'Cedar Archive keeps deleted production folders for 18 days.',fact))='true';
  ASSERT studio.studio_undo_knowledge_update(loc,'substo',actor,gen_random_uuid(),edit_id)->>'outcome'='stale';
  ASSERT (SELECT head_revision=3 FROM studio.studio_knowledge_statements WHERE (location_id,id)=(loc,st));
  PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,NULL,'ask');

  q:='The reading room uses ceiling lights.';
  staging:=jsonb_build_object('reads','[]'::jsonb,'changes',jsonb_build_array(
    jsonb_build_object('key','ceiling-lights','op','add','quote',q,'text',q,'base','{}'::jsonb)));
  saved:=pg_temp.stage(loc,actor,token,subject,topic,q,staging);
  race_id:=pg_temp.receipt(loc,saved,'ceiling-lights');
  ASSERT (SELECT status FROM studio.studio_knowledge_changes WHERE location_id=loc AND idempotency_key=race_id::text)='pending';
  RAISE NOTICE 'EDIT_RACE % % %',loc,actor,race_id;
  ASSERT NOT has_function_privilege('service_role','studio.studio_record_owner_statement(studio.studio_knowledge_answer_turns,jsonb)','EXECUTE');
END $$;
-- This database is disposable. The committed pending fixture is used by the concurrent edit/keep test.
COMMIT;
