BEGIN;
\ir knowledge-phase4-source-fixture.sql
CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$ SELECT true $$;

CREATE FUNCTION pg_temp.quality_claim(p_token text,p_job uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE claim jsonb;
BEGIN
  claim:=studio.studio_priority_device_command(p_token,'substo','claim',
    '{"workerId":"quality-fixture","limit":1,"leaseSeconds":90,"knowledgeAgentReady":true,"knowledgeAgentBudgetVersion":1,
      "knowledgeProjectAccessVersion":1,"knowledgeProjectTopicVersion":1,"knowledgeProjectOverviewVersion":1,
      "knowledgeProjectContinuationVersion":1}')->0;
  ASSERT claim->>'id'=p_job::text,'Expected the source job to lease';
  ASSERT claim#>>'{payload,runBudget,paidMicros}'='0','Source lease must have no paid budget';
  RETURN jsonb_build_object('workerId','quality-fixture','jobId',p_job,'leaseToken',claim->'lease_token',
    'capability',claim#>'{payload,capability}');
END $$;

CREATE FUNCTION pg_temp.assert_source_quality(loc text, actor text, code text, token text, recover boolean, reject boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE device uuid; request jsonb;
  setup jsonb; subject uuid; topic uuid; video uuid:=gen_random_uuid(); capture uuid:=gen_random_uuid();
  body_job uuid; slide_job uuid; command jsonb; quality jsonb; debit integer;
BEGIN
  setup:=pg_temp.phase4_source_fixture(loc,actor,code,token);
  subject:=(setup->>'subject')::uuid;
  topic:=(setup->>'topic')::uuid;
  device:=(setup->>'device')::uuid;
  UPDATE studio.studio_devices SET report=report||'{"knowledgeProjectAccessVersion":1,"knowledgeProjectTopicVersion":1,
    "knowledgeProjectOverviewVersion":1,"knowledgeProjectContinuationVersion":1}' WHERE id=device;
  PERFORM studio.studio_save_record(loc,video,'reference','Demonstration',
    '{"url":"https://www.youtube.com/watch?v=ZZZZZZZZZ41","platform":"youtube","format":"video"}',0,actor);
  PERFORM pg_temp.phase4_video(loc,actor,video,capture,12.25,15.75,'Dry seeds rest before packing.','Label each bin with its date.');
  UPDATE studio.studio_video_transcriptions SET duration_seconds=60 WHERE (location_id,id)=(loc,capture);
  IF recover THEN
    UPDATE studio.studio_devices SET seen_at=statement_timestamp()-interval '3 days',
      report=report-'knowledgeAgentConversationVersion' WHERE id=device;
  END IF;
  IF to_regprocedure('studio.studio_confirm_video_destination(text,text,text,uuid,uuid,jsonb,text,uuid,text)') IS NOT NULL THEN
    request:=studio.studio_confirm_video_destination(loc,'substo',actor,video,gen_random_uuid(),
      jsonb_build_object('kind','existing','id',topic,'expectedPath','Seed library / Seed storage'),'auto',capture,NULL);
  ELSE
    request:=studio.studio_request_import_knowledge(loc,'substo',actor,video,capture,subject);
  END IF;
  IF recover THEN
    ASSERT request->>'state' IN ('waiting','blocked'),request::text;
    PERFORM studio.studio_import_knowledge_nudge(loc);
    PERFORM studio.studio_import_knowledge_nudge(loc);
    ASSERT (SELECT count(*)=1 AND bool_and(kind='blocked' AND ref='mac')
      FROM studio.studio_knowledge_import_notices WHERE (location_id,record_id)=(loc,video)),
      'Repeated offline sweeps must leave one blocked notice';

    UPDATE studio.studio_devices SET seen_at=statement_timestamp(),
      report=report||'{"knowledgeAgentConversationVersion":1}' WHERE id=device;
    PERFORM studio.studio_import_knowledge_nudge(loc);
    ASSERT (SELECT body_job_id IS NULL AND slides_job_id IS NULL AND retry_count=1
        AND retry_after>statement_timestamp()
      FROM studio.studio_knowledge_imports WHERE (location_id,record_id)=(loc,video)),
      'Reconnect must respect the import backoff';
    ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_jobs WHERE location_id=loc),
      'No job should dispatch before the retry is due';

    -- Move only the retry deadline. The sweep must resume the original request.
    UPDATE studio.studio_knowledge_imports SET retry_after=statement_timestamp()
      WHERE (location_id,record_id)=(loc,video);
    PERFORM studio.studio_import_knowledge_nudge(loc);
    PERFORM studio.studio_import_knowledge_nudge(loc);
    ASSERT (SELECT body_job_id IS NOT NULL AND slides_job_id IS NULL
      FROM studio.studio_knowledge_imports WHERE (location_id,record_id)=(loc,video)),
      'The due sweep must queue the transcript first';
  ELSE
    ASSERT request->>'state'='started',request::text;
  END IF;
  SELECT body_job_id INTO STRICT body_job FROM studio.studio_knowledge_imports WHERE (location_id,record_id)=(loc,video);
  IF reject THEN
    command:=pg_temp.quality_claim(token,body_job);
    ASSERT studio.studio_priority_device_command(token,'substo','fail',command||
      '{"failure":{"code":"knowledge_token_limit","message":"Synthetic refusal","retryable":false,
       "knowledgeUsage":{"provider":"codex","actualModel":"fixture-model",
       "usage":{"input":95501,"cached":86000,"output":500}}}}')='"failed"'::jsonb;
    SELECT failed_token_debit INTO STRICT debit FROM studio.studio_knowledge_run_usage WHERE job_id=body_job;
    quality:=studio.studio_knowledge_subject_quality(loc,'substo',actor,subject);
    ASSERT quality @> '{"jobs":{"total":1,"failed":1},"usage":{"leases":1,"measured":1,"tokens":96001,
      "input":95501,"cached":86000,"output":500},"videos":{"matched":0}}',quality::text;
    ASSERT (quality#>>'{usage,debitedTokens}')::integer=debit AND debit>=96000,quality::text;
    RETURN;
  END IF;
  command:=pg_temp.phase4_stage(token,pg_temp.quality_claim(token,body_job),topic,
    'Dry seeds rest before packing.','Dry seeds rest before packing.');
  ASSERT pg_temp.phase4_complete(token,command);
  IF recover THEN
    ASSERT pg_temp.phase4_complete(token,command),'The transcript completion receipt must replay';
  END IF;

  SELECT slides_job_id INTO STRICT slide_job FROM studio.studio_knowledge_imports WHERE (location_id,record_id)=(loc,video);
  quality:=studio.studio_knowledge_subject_quality(loc,'substo',actor,subject);
  ASSERT quality @> '{"videos":{"total":1,"durationKnown":1,"matched":0,"matchedTokens":null}}',quality::text;
  command:=pg_temp.phase4_stage(token,pg_temp.quality_claim(token,slide_job),topic,
    'Label each bin with its date.','Each storage bin has a date label.');
  ASSERT pg_temp.phase4_complete(token,command);
  ASSERT pg_temp.phase4_complete(token,command);

  IF recover THEN
    UPDATE studio.studio_knowledge_imports SET retry_after=statement_timestamp()
      WHERE (location_id,record_id)=(loc,video);
    PERFORM studio.studio_import_knowledge_nudge(loc);
    PERFORM studio.studio_import_knowledge_nudge(loc);
    ASSERT (SELECT count(*)=2 AND bool_and(id IN (body_job,slide_job) AND status='succeeded' AND attempts=1)
      FROM studio.studio_jobs WHERE location_id=loc AND kind='studio.knowledge_agent'),
      'Sweeps and duplicate receipts must leave exactly one successful job per source part';
    ASSERT (SELECT count(*)=1 AND bool_and(outcome='resolved')
      FROM studio.studio_knowledge_import_notices WHERE (location_id,record_id)=(loc,video) AND kind='blocked'),
      'The original blocked notice must resolve once';
    ASSERT (SELECT count(*)=1 AND bool_and(kind IN ('done','review'))
      FROM studio.studio_knowledge_import_notices WHERE (location_id,record_id)=(loc,video) AND kind<>'blocked'),
      'Completion must leave one final notice';
    ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_jobs WHERE location_id=loc AND kind='studio.knowledge_agent'
      AND (execution_target IS DISTINCT FROM 'device' OR route::text ~* '(openai|gemini)_key'))
      AND NOT EXISTS (SELECT 1 FROM studio.studio_ai_usage WHERE location_id=loc),
      'Recovery must not dispatch paid work';
  END IF;

  quality:=studio.studio_knowledge_subject_quality(loc,'substo',actor,subject);
  ASSERT quality @> '{"jobs":{"total":2,"succeeded":2},"usage":{"leases":2,"measured":2,"tokens":250,"debitedTokens":250},
    "videos":{"total":1,"durationKnown":1,"matched":1,"matchedTokens":250,"matchedSeconds":60},
    "coverage":{"units":2,"checked":2,"unknownSourceRuns":0},"citations":{"total":2,"verified":2}}',quality::text;
  ASSERT quality#>>'{videos,seconds}'=quality#>>'{videos,matchedSeconds}',quality::text;

  UPDATE studio.studio_knowledge_subject_sources SET visibility='restricted'
    WHERE (location_id,subject_id,library_record_id)=(loc,subject,video);
  quality:=studio.studio_knowledge_subject_quality(loc,'substo',actor,subject);
  ASSERT quality @> '{"jobs":{"total":0},"usage":{"input":null,"tokens":null,"debitedTokens":null},
    "coverage":{"units":0},"videos":{"total":0},"citations":{"total":0},
    "maintenance":null,"structure":null,"spending":null}',quality::text;
END $$;

SELECT pg_temp.assert_source_quality('phase6-quality-source','quality-source-owner','KBQVRXTY',repeat('53',32),false);
SELECT pg_temp.assert_source_quality('library-import-recovery','library-import-recovery-owner','KBRCVRTX',repeat('5e',32),true);
SELECT pg_temp.assert_source_quality('phase6-quality-failure','quality-failure-owner','KBQVRXTZ',repeat('54',32),false,true);
ROLLBACK;
