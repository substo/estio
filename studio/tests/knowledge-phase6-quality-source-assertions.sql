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
  RETURN jsonb_build_object('workerId','quality-fixture','jobId',p_job,'leaseToken',claim->'lease_token',
    'capability',claim#>'{payload,capability}');
END $$;

DO $$
DECLARE loc text:='phase6-quality-source'; actor text:='quality-source-owner'; token text:=repeat('53',32);
  setup jsonb; subject uuid; topic uuid; video uuid:=gen_random_uuid(); capture uuid:=gen_random_uuid();
  body_job uuid; slide_job uuid; command jsonb; quality jsonb;
BEGIN
  setup:=pg_temp.phase4_source_fixture(loc,actor,'KBQVRXTY',token);
  subject:=(setup->>'subject')::uuid;
  topic:=(setup->>'topic')::uuid;
  UPDATE studio.studio_devices SET report=report||'{"knowledgeProjectAccessVersion":1,"knowledgeProjectTopicVersion":1,
    "knowledgeProjectOverviewVersion":1,"knowledgeProjectContinuationVersion":1}' WHERE id=(setup->>'device')::uuid;
  PERFORM studio.studio_save_record(loc,video,'reference','Demonstration',
    '{"url":"https://www.youtube.com/watch?v=ZZZZZZZZZ41","platform":"youtube","format":"video"}',0,actor);
  PERFORM pg_temp.phase4_video(loc,actor,video,capture,12.25,15.75,'Dry seeds rest before packing.','Label each bin with its date.');
  UPDATE studio.studio_video_transcriptions SET duration_seconds=60 WHERE (location_id,id)=(loc,capture);
  ASSERT studio.studio_request_import_knowledge(loc,'substo',actor,video,capture,subject)->>'state'='started';
  SELECT body_job_id INTO STRICT body_job FROM studio.studio_knowledge_imports WHERE (location_id,record_id)=(loc,video);
  command:=pg_temp.phase4_stage(token,pg_temp.quality_claim(token,body_job),topic,
    'Dry seeds rest before packing.','Dry seeds rest before packing.');
  ASSERT pg_temp.phase4_complete(token,command);

  SELECT slides_job_id INTO STRICT slide_job FROM studio.studio_knowledge_imports WHERE (location_id,record_id)=(loc,video);
  quality:=studio.studio_knowledge_subject_quality(loc,'substo',actor,subject);
  ASSERT quality @> '{"videos":{"total":1,"durationKnown":1,"matched":0,"matchedTokens":null}}',quality::text;
  command:=pg_temp.phase4_stage(token,pg_temp.quality_claim(token,slide_job),topic,
    'Label each bin with its date.','Each storage bin has a date label.');
  ASSERT pg_temp.phase4_complete(token,command);
  ASSERT pg_temp.phase4_complete(token,command);

  quality:=studio.studio_knowledge_subject_quality(loc,'substo',actor,subject);
  ASSERT quality @> '{"jobs":{"total":2,"succeeded":2},"usage":{"leases":2,"measured":2,"tokens":250},
    "videos":{"total":1,"durationKnown":1,"matched":1,"matchedTokens":250,"matchedSeconds":60},
    "coverage":{"units":2,"checked":2,"unknownSourceRuns":0},"citations":{"total":2,"verified":2}}',quality::text;
  ASSERT quality#>>'{videos,seconds}'=quality#>>'{videos,matchedSeconds}',quality::text;

  UPDATE studio.studio_knowledge_subject_sources SET visibility='restricted'
    WHERE (location_id,subject_id,library_record_id)=(loc,subject,video);
  quality:=studio.studio_knowledge_subject_quality(loc,'substo',actor,subject);
  ASSERT quality @> '{"jobs":{"total":0},"usage":{"input":null,"tokens":null},
    "coverage":{"units":0},"videos":{"total":0},"citations":{"total":0},
    "maintenance":null,"structure":null,"spending":null}',quality::text;
END $$;
ROLLBACK;
