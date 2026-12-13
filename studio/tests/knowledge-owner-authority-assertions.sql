-- Slice 1.12. A Location owner is a decision-maker by default and other members need a designation. The paste section read
-- tells the agent who pasted and whether the same bytes were learned before. Everything runs in one rolled-back transaction.
BEGIN;
\ir knowledge-atomic-apply-fixture.sql

CREATE TEMP TABLE kb_owner_auth(k text PRIMARY KEY, v jsonb NOT NULL);
GRANT ALL ON kb_owner_auth TO PUBLIC;

-- Earlier suites leave the gate on. Close it while the legacy fixture is written, inside this rolled-back transaction.
CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$ SELECT false $$;

DO $$
DECLARE
  loc text := 'kb-owner-authority'; actor text := 'kb-oa-owner'; token text := repeat('b8',32);
  setup jsonb; topic uuid; source_id uuid; confirmed uuid := gen_random_uuid();
BEGIN
  setup := public.test_knowledge_agent_fixture(loc,actor,'codex',token,'KBAUQTXR');
  topic := (setup->>'alerts')::uuid;
  SELECT i.source_id INTO STRICT source_id FROM studio.studio_knowledge_insights i WHERE i.location_id=loc AND i.id=(setup->>'takeaway')::uuid;
  UPDATE studio.studio_devices SET report=report||'{"knowledgeAgentPasteVersion":2}' WHERE id=(setup->>'device')::uuid;
  INSERT INTO studio.studio_knowledge_insights(location_id,id,source_id,topic_id,status,statement,payload,authority)
  VALUES (loc,confirmed,source_id,topic,'approved','Estio editions share the same Location rules.','{}','internal');
  INSERT INTO studio.studio_location_members(location_id,location_app,clerk_user_id,role)
  VALUES (loc,'substo','kb-oa-admin','member'),(loc,'substo','kb-oa-member','member');
  PERFORM public.test_copy_statement_baseline(loc);
  INSERT INTO kb_owner_auth VALUES ('loc',to_jsonb(loc)),('actor',to_jsonb(actor)),('token',to_jsonb(token)),
    ('subject',to_jsonb((setup->>'subject')::uuid)),('topic',to_jsonb(topic)),('confirmed',to_jsonb(confirmed));
END $$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$ SELECT true $$;

-- 1. Authority: the owner by default, everyone else by designation.
DO $$
DECLARE
  loc text; actor text; subject uuid;
BEGIN
  SELECT (v#>>'{}') INTO loc FROM kb_owner_auth WHERE k='loc';
  SELECT (v#>>'{}') INTO actor FROM kb_owner_auth WHERE k='actor';
  SELECT (v#>>'{}')::uuid INTO subject FROM kb_owner_auth WHERE k='subject';
  ASSERT (SELECT role FROM studio.studio_location_members WHERE location_id=loc AND clerk_user_id=actor)='owner';
  ASSERT studio.studio_knowledge_is_decision_maker(loc,'substo',actor), 'The Location owner is a decision-maker by default';
  ASSERT NOT studio.studio_knowledge_is_decision_maker(loc,'substo','kb-oa-admin'), 'A member needs a designation';
  ASSERT NOT studio.studio_knowledge_is_decision_maker(loc,'substo','kb-oa-member');
  ASSERT NOT studio.studio_knowledge_is_decision_maker(loc,'estio',actor), 'The same user in another app is not the owner here';
  ASSERT NOT studio.studio_knowledge_is_decision_maker('other-location','substo',actor);
  ASSERT NOT studio.studio_knowledge_is_decision_maker(loc,'substo','kb-oa-ghost');
  PERFORM studio.studio_set_knowledge_decision_maker(loc,'substo',actor,'substo','kb-oa-member',true);
  ASSERT studio.studio_knowledge_is_decision_maker(loc,'substo','kb-oa-member');
  PERFORM studio.studio_set_knowledge_decision_maker(loc,'substo',actor,'substo','kb-oa-member',false);
  ASSERT NOT studio.studio_knowledge_is_decision_maker(loc,'substo','kb-oa-member');
  -- Revoking an owner's designation does not remove the owner's authority.
  PERFORM studio.studio_set_knowledge_decision_maker(loc,'substo',actor,'substo',actor,false);
  ASSERT studio.studio_knowledge_is_decision_maker(loc,'substo',actor);
  -- Authority ends with membership.
  PERFORM studio.studio_set_knowledge_decision_maker(loc,'substo',actor,'substo','kb-oa-admin',true);
  ASSERT studio.studio_knowledge_is_decision_maker(loc,'substo','kb-oa-admin');
  DELETE FROM studio.studio_location_members WHERE location_id=loc AND clerk_user_id='kb-oa-admin';
  ASSERT NOT studio.studio_knowledge_is_decision_maker(loc,'substo','kb-oa-admin');
  INSERT INTO studio.studio_location_members(location_id,location_app,clerk_user_id,role) VALUES (loc,'substo','kb-oa-admin','member');
  PERFORM studio.studio_set_knowledge_decision_maker(loc,'substo',actor,'substo','kb-oa-admin',false);
END $$;

-- 2. The owner decides a pending conflict without any designation: Skip (dismiss) and Keep (apply) both work.
DO $$
DECLARE
  loc text; actor text; token text; subject uuid; topic uuid; confirmed uuid; staged jsonb; rcpt uuid; r jsonb;
  forum text := 'A forum comment says Estio editions never share Location rules.';
  owner_text text := 'Estio editions share the same Location rules, and each edition adds its own settings.';
BEGIN
  SELECT (v#>>'{}') INTO loc FROM kb_owner_auth WHERE k='loc';
  SELECT (v#>>'{}') INTO actor FROM kb_owner_auth WHERE k='actor';
  SELECT (v#>>'{}') INTO token FROM kb_owner_auth WHERE k='token';
  SELECT (v#>>'{}')::uuid INTO subject FROM kb_owner_auth WHERE k='subject';
  SELECT (v#>>'{}')::uuid INTO topic FROM kb_owner_auth WHERE k='topic';
  SELECT (v#>>'{}')::uuid INTO confirmed FROM kb_owner_auth WHERE k='confirmed';
  ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_decision_makers WHERE location_id=loc AND revoked_at IS NULL);
  staged := pg_temp.stage(loc,actor,token,subject,topic,forum,jsonb_build_object('reads',jsonb_build_array(confirmed),'changes',jsonb_build_array(
    jsonb_build_object('key','forum','op','revise','quote',forum,'text',forum,'targets',jsonb_build_array(confirmed),
      'base',jsonb_build_object(confirmed,1),'conflict','true'::jsonb))));
  rcpt := pg_temp.receipt(loc,staged,'forum');
  ASSERT (SELECT status FROM studio.studio_knowledge_changes WHERE location_id=loc AND idempotency_key=rcpt::text)='pending';
  r := studio.studio_dismiss_knowledge_update(loc,'substo',actor,gen_random_uuid(),rcpt);
  ASSERT r->>'outcome'='dismissed', r::text;
  ASSERT (SELECT head_revision FROM studio.studio_knowledge_statements WHERE location_id=loc AND id=confirmed)=1;

  staged := pg_temp.stage(loc,actor,token,subject,topic,owner_text,jsonb_build_object('reads',jsonb_build_array(confirmed),'changes',jsonb_build_array(
    jsonb_build_object('key','owner','op','revise','quote',owner_text,'text',owner_text,'targets',jsonb_build_array(confirmed),
      'base',jsonb_build_object(confirmed,1),'conflict','true'::jsonb))));
  rcpt := pg_temp.receipt(loc,staged,'owner');
  r := studio.studio_apply_knowledge_update(loc,'substo',actor,gen_random_uuid(),rcpt,'owner','{}');
  ASSERT r->>'outcome'='applied', r::text;
  ASSERT (SELECT head_revision FROM studio.studio_knowledge_statements WHERE location_id=loc AND id=confirmed)=2;
  -- A member who is not a decision-maker is still refused.
  staged := pg_temp.stage(loc,actor,token,subject,topic,forum||' again',jsonb_build_object('reads',jsonb_build_array(confirmed),'changes',jsonb_build_array(
    jsonb_build_object('key','forum2','op','revise','quote',forum,'text',forum,'targets',jsonb_build_array(confirmed),
      'base',jsonb_build_object(confirmed,2),'conflict','true'::jsonb))));
  rcpt := pg_temp.receipt(loc,staged,'forum2');
  BEGIN
    PERFORM studio.studio_dismiss_knowledge_update(loc,'substo','kb-oa-member',gen_random_uuid(),rcpt);
    RAISE EXCEPTION 'A plain member dismissed a conflict';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  ASSERT (SELECT status FROM studio.studio_knowledge_changes WHERE location_id=loc AND idempotency_key=rcpt::text)='pending';
END $$;

-- 3. The section read says who pasted and whether the same bytes were learned before.
DO $$
DECLARE
  loc text; actor text; token text; subject uuid; topic uuid; confirmed uuid; staged jsonb; text_a text := 'Zircon clockwork archives retain hourly copies.';
  submission uuid; job uuid; version uuid; claim jsonb; body jsonb; result jsonb;
BEGIN
  SELECT (v#>>'{}') INTO loc FROM kb_owner_auth WHERE k='loc';
  SELECT (v#>>'{}') INTO actor FROM kb_owner_auth WHERE k='actor';
  SELECT (v#>>'{}') INTO token FROM kb_owner_auth WHERE k='token';
  SELECT (v#>>'{}')::uuid INTO subject FROM kb_owner_auth WHERE k='subject';
  SELECT (v#>>'{}')::uuid INTO topic FROM kb_owner_auth WHERE k='topic';
  SELECT (v#>>'{}')::uuid INTO confirmed FROM kb_owner_auth WHERE k='confirmed';
  -- First time: the owner pasted, nothing identical was learned.
  UPDATE studio.studio_devices SET seen_at=statement_timestamp() WHERE location_id=loc;
  staged := pg_temp.stage(loc,actor,token,subject,topic,text_a,jsonb_build_object('reads','[]'::jsonb,'changes','[]'::jsonb));
  -- Same bytes again, read through the leased tool as the companion does.
  FOR submission,version IN
    SELECT gen_random_uuid(), NULL::uuid FROM generate_series(1,1) LOOP
    PERFORM studio.studio_queue_knowledge_intake(loc,'substo',actor,subject,topic,submission,convert_to(text_a,'UTF8'),text_a);
    SELECT r.version_id,r.job_id INTO STRICT version,job FROM studio.studio_knowledge_paste_runs r WHERE r.location_id=loc AND r.submission_id=submission;
    UPDATE studio.studio_devices SET seen_at=statement_timestamp() WHERE location_id=loc;
    claim := studio.studio_priority_device_command(token,'substo','claim','{"workerId":"kb-oa","limit":1,"leaseSeconds":90,"knowledgeAgentReady":true}')->0;
    ASSERT claim->>'id'=job::text, claim::text;
    body := jsonb_build_object('workerId','kb-oa','jobId',job,'leaseToken',claim->'lease_token','capability',claim#>'{payload,capability}');
    result := studio.studio_priority_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object(
      'tool','read_source_chunk','input',jsonb_build_object('sourceRevisionId',version)));
    ASSERT result->>'pastedBy'='decision_maker' AND (result->>'sameAsEarlierPaste')::boolean, result::text;
    ASSERT result ? 'partId' AND result->>'text'=text_a, result::text;
    UPDATE studio.studio_jobs SET status='failed',lease_owner=NULL,lease_token=NULL,lease_expires_at=NULL,finished_at=clock_timestamp(),
      last_error_code='test_done',last_error_message='Finished by the test.' WHERE id=job;
  END LOOP;
  -- Different bytes are not the same paste.
  submission := gen_random_uuid();
  PERFORM studio.studio_queue_knowledge_intake(loc,'substo',actor,subject,topic,submission,convert_to(text_a||' More.','UTF8'),text_a||' More.');
  SELECT r.version_id,r.job_id INTO STRICT version,job FROM studio.studio_knowledge_paste_runs r WHERE r.location_id=loc AND r.submission_id=submission;
  UPDATE studio.studio_devices SET seen_at=statement_timestamp() WHERE location_id=loc;
  claim := studio.studio_priority_device_command(token,'substo','claim','{"workerId":"kb-oa","limit":1,"leaseSeconds":90,"knowledgeAgentReady":true}')->0;
  ASSERT claim->>'id'=job::text, claim::text;
  body := jsonb_build_object('workerId','kb-oa','jobId',job,'leaseToken',claim->'lease_token','capability',claim#>'{payload,capability}');
  result := studio.studio_priority_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object(
    'tool','read_source_chunk','input',jsonb_build_object('sourceRevisionId',version)));
  ASSERT result->>'pastedBy'='decision_maker' AND NOT (result->>'sameAsEarlierPaste')::boolean, result::text;
  -- A member's paste reports the member, and a designation changes the report.
  submission := gen_random_uuid();
  PERFORM studio.studio_queue_knowledge_intake(loc,'substo','kb-oa-member',subject,topic,submission,convert_to('A member note.','UTF8'),'A member note.');
  SELECT v.id INTO STRICT version FROM studio.studio_knowledge_paste_versions v WHERE v.location_id=loc AND v.submission_id=submission;
  ASSERT studio.studio_knowledge_paste_read_context(loc,version,0)->>'pastedBy'='member';
  PERFORM studio.studio_set_knowledge_decision_maker(loc,'substo',actor,'substo','kb-oa-member',true);
  ASSERT studio.studio_knowledge_paste_read_context(loc,version,0)->>'pastedBy'='decision_maker';
  ASSERT NOT has_function_privilege('service_role','studio.studio_knowledge_paste_read_context(text,uuid,integer)','EXECUTE');
END $$;

ROLLBACK;
