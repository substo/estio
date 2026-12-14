BEGIN;
CREATE FUNCTION pg_temp.expire_while_checkpointing() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('studio.fixture_expire_paste',true)='yes' THEN
    UPDATE studio.studio_jobs SET lease_expires_at=clock_timestamp()-interval '1 second'
    WHERE id=(SELECT job_id FROM studio.studio_knowledge_paste_runs WHERE (location_id,version_id)=(NEW.location_id,NEW.version_id));
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fixture_expire_paste BEFORE INSERT ON studio.studio_knowledge_paste_sections
  FOR EACH ROW EXECUTE FUNCTION pg_temp.expire_while_checkpointing();
DO $$
DECLARE
  loc text:='kb-budget-fixture'; actor text:='kb-budget-owner'; token text:=repeat('ac',32);
  mac uuid; subject uuid; submission uuid:=gen_random_uuid(); job uuid; version uuid;
  claim jsonb; body jsonb; part jsonb; receipt jsonb;
  passage text:=repeat(E'An orchard export contains dates.\n\n',2100);
  args jsonb:='{"workerId":"kb-budget","limit":1,"leaseSeconds":90,"knowledgeAgentReady":true}';
BEGIN
  PERFORM studio.studio_create_substo_location(loc,'Budget fixture',actor);
  subject:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Budget fixture','product',ARRAY['feature'])->>'topicId')::uuid;
  INSERT INTO studio.studio_knowledge_agent_locations VALUES(loc);
  mac:=public.test_knowledge_agent_pair(loc,actor,'KBBUDGET',token);
  UPDATE studio.studio_devices SET seen_at=statement_timestamp(),report=report||
    '{"knowledgeAgentVersion":1,"knowledgeAgentPasteVersion":2,"deviceAiRouteVersion":1,
      "knowledgeAgentProviders":["codex"],"handlers":["studio.text_run","studio.knowledge_agent"]}'
  WHERE id=mac;
  PERFORM studio.studio_queue_knowledge_intake(loc,'substo',actor,subject,subject,submission,convert_to(passage,'UTF8'),passage);
  SELECT r.job_id,r.version_id INTO STRICT job,version FROM studio.studio_knowledge_paste_runs r WHERE r.submission_id=submission;
  ASSERT studio.studio_priority_device_command(token,'substo','claim',args)='[]'::jsonb, 'Old clients cannot claim a metered run';
  UPDATE studio.studio_devices SET report=report||'{"knowledgeAgentBudgetVersion":1}' WHERE id=mac;
  UPDATE studio.studio_jobs SET knowledge_ms_left=10000, knowledge_tokens_left=500 WHERE id=job;
  claim:=studio.studio_priority_device_command(token,'substo','claim',args)->0;
  ASSERT claim#>>'{payload,runBudget,unitTokens}'='500' AND claim#>>'{payload,runBudget,paidMicros}'='0', claim::text;
  body:=jsonb_build_object('workerId','kb-budget','jobId',job,'leaseToken',claim->'lease_token','capability',claim#>'{payload,capability}');
  part:=studio.studio_priority_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object(
    'tool','read_source_chunk','input',jsonb_build_object('sourceRevisionId',version)));
  receipt:=jsonb_build_object('capability',body->'capability','provider','codex','model','native-default',
    'knowledgeAgent',true,'usage','{"input":401,"cached":5,"output":100}'::jsonb,'wallMs',5,
    'pasteCheckpoint',jsonb_build_object('processedPartIds',jsonb_build_array(part->'partId'),
      'proposalIds','[]'::jsonb,'skipReason','Synthetic scope fixture.'));
  BEGIN
    PERFORM studio.studio_priority_device_command(token,'substo','complete',body||jsonb_build_object('result',receipt));
    RAISE EXCEPTION 'A unit exceeding its allowance was committed';
  EXCEPTION WHEN SQLSTATE 'KA010' THEN NULL; END;
  ASSERT (SELECT next_ordinal=0 FROM studio.studio_knowledge_paste_runs WHERE job_id=job);
  receipt:=jsonb_set(receipt,'{usage,input}','100');
  ASSERT studio.studio_priority_device_command(token,'substo','complete',body||jsonb_build_object('result',receipt))='true'::jsonb;
  ASSERT studio.studio_priority_device_command(token,'substo','complete',body||jsonb_build_object('result',receipt))='true'::jsonb,
    'Lost completion response must be safe to acknowledge again';
  ASSERT studio.studio_priority_device_command(token,'substo','complete',body||jsonb_build_object(
    'result',jsonb_set(receipt,'{wallMs}','6')))='false'::jsonb, 'A changed response must not replay';
  ASSERT (SELECT next_ordinal=1 FROM studio.studio_knowledge_paste_runs WHERE job_id=job);
  ASSERT (SELECT knowledge_tokens_left=300 AND knowledge_ms_left<10000 FROM studio.studio_jobs WHERE id=job),
    'Cached input is included once';
  ASSERT (SELECT count(*)=1 FROM studio.studio_knowledge_run_usage WHERE job_id=job);
  claim:=studio.studio_priority_device_command(token,'substo','claim',args)->0;
  ASSERT claim#>>'{payload,runBudget,remainingTokens}'='300';
  body:=jsonb_build_object('workerId','kb-budget','jobId',job,'leaseToken',claim->'lease_token','capability',claim#>'{payload,capability}');
  part:=studio.studio_priority_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object(
    'tool','read_source_chunk','input',jsonb_build_object('sourceRevisionId',version)));
  receipt:=receipt||jsonb_build_object('capability',body->'capability','pasteCheckpoint',jsonb_build_object(
    'processedPartIds',jsonb_build_array(part->'partId'),'proposalIds','[]'::jsonb,'skipReason','Lease expiry fixture.'));
  PERFORM set_config('studio.fixture_expire_paste','yes',true);
  ASSERT studio.studio_priority_device_command(token,'substo','complete',body||jsonb_build_object('result',receipt))='false'::jsonb;
  PERFORM set_config('studio.fixture_expire_paste','no',true);
  ASSERT (SELECT next_ordinal=1 FROM studio.studio_knowledge_paste_runs WHERE job_id=job);
  ASSERT (SELECT completion_hash IS NULL FROM studio.studio_knowledge_run_usage
    WHERE job_id=job AND lease_token=(claim->>'lease_token')::uuid);
  UPDATE studio.studio_knowledge_run_usage SET started_at=clock_timestamp()-interval '10 seconds', deadline=clock_timestamp()-interval '1 second'
    WHERE job_id=job AND lease_token=(claim->>'lease_token')::uuid;
  BEGIN
    PERFORM studio.studio_priority_device_command(token,'substo','complete',body||jsonb_build_object('result',receipt||jsonb_build_object('capability',body->'capability')));
    RAISE EXCEPTION 'A late unit was committed';
  EXCEPTION WHEN SQLSTATE 'KA009' THEN NULL; END;
  PERFORM studio.studio_priority_device_command(token,'substo','fail',body||'{"failure":{"code":"knowledge_time_limit","message":"Knowledge time limit reached.","retryable":false}}');
  ASSERT (SELECT knowledge_tokens_left=0 AND status='failed' FROM studio.studio_jobs WHERE id=job);
  ASSERT (SELECT next_ordinal=1 FROM studio.studio_knowledge_paste_runs WHERE job_id=job);
  ASSERT (SELECT count(*)=1 AND max(reason)='knowledge_budget_exhausted'
    FROM studio.studio_knowledge_stop_notices WHERE job_id=job);
  BEGIN
    PERFORM studio.studio_member_job_action(loc,'substo',actor,job,'retry');
    RAISE EXCEPTION 'Manual retry reset an exhausted run';
  EXCEPTION WHEN SQLSTATE 'KA012' THEN NULL; END;
  ASSERT studio.studio_priority_device_command(token,'substo','claim',args)='[]'::jsonb;
  ASSERT (SELECT input_tokens IS NULL AND output_tokens IS NULL FROM studio.studio_knowledge_run_usage
    WHERE job_id=job AND lease_token=(claim->>'lease_token')::uuid);
END $$;
DO $$
DECLARE loc text:='kb-budget-fixture'; actor text:='kb-budget-owner'; mac uuid;
  watch uuid:=gen_random_uuid(); watch_run uuid:=gen_random_uuid(); collector studio.studio_jobs; unit studio.studio_jobs; later studio.studio_jobs;
BEGIN
  SELECT id INTO STRICT mac FROM studio.studio_devices WHERE location_id=loc;
  collector:=studio.studio_enqueue_job(loc,'studio.knowledge_repository',
    jsonb_build_object('token',watch_run,'watchId',watch),'budget-collector',actor);
  unit:=studio.studio_enqueue_job(loc,'studio.knowledge_agent',
    jsonb_build_object('collectionId',collector.id,'watchId',watch),'budget-conversation-first',actor);
  UPDATE studio.studio_jobs SET execution_target='device',device_id=mac,status='running',lease_token=gen_random_uuid(),
    lease_owner='kb-budget',lease_expires_at=clock_timestamp()+interval '60 seconds'
  WHERE id=unit.id RETURNING * INTO unit;
  PERFORM studio.studio_finish_knowledge_usage(unit,'{"provider":"codex","usage":{"input":115,"cached":15,"output":40}}');
  PERFORM studio.studio_fail_job(unit.id,'kb-budget',unit.lease_token,'fixture_done','Synthetic usage sample.',false,NULL);

  collector:=studio.studio_enqueue_job(loc,'studio.knowledge_repository',
    jsonb_build_object('token',watch_run,'watchId',watch),'budget-collector-next',actor);
  later:=studio.studio_enqueue_job(loc,'studio.knowledge_agent',
    jsonb_build_object('collectionId',collector.id,'watchId',watch),'budget-conversation-next',actor);
  UPDATE studio.studio_jobs SET execution_target='device',device_id=mac,status='running',lease_token=gen_random_uuid(),
    lease_owner='kb-budget',lease_expires_at=clock_timestamp()+interval '60 seconds'
  WHERE id=later.id RETURNING * INTO later;
  ASSERT later.knowledge_tokens_left=12000000-155, 'A continuation received a fresh budget';
END $$;
ROLLBACK;
