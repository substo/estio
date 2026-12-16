-- Run after the Library unlink migration in a disposable database.
BEGIN;
\ir knowledge-phase4-source-fixture.sql

CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$ SELECT true $$;

DO $$
DECLARE loc text:='library-unlink-fixture'; actor text:='library-unlink-owner';
  token text:=encode(sha256(uuid_send(gen_random_uuid())),'hex'); config jsonb; subject uuid; topic uuid;
  video uuid:=gen_random_uuid(); capture uuid:=gen_random_uuid();
  first uuid:=gen_random_uuid(); second uuid:=gen_random_uuid(); third uuid:=gen_random_uuid(); other uuid:=gen_random_uuid();
  first_choice jsonb; second_choice jsonb; consent jsonb; preview jsonb; source uuid;
  completed uuid; running uuid; queued uuid; unrelated uuid; claim jsonb; evidence jsonb; proposal jsonb;
  accepted bigint; citations bigint;
BEGIN
  ASSERT has_function_privilege('service_role','studio.studio_revoke_video_destination(text,text,text,uuid,uuid,uuid)','EXECUTE');
  ASSERT NOT has_function_privilege('service_role','studio.studio_revoke_video_destination(text,text,text,uuid,uuid)','EXECUTE');
  ASSERT NOT has_function_privilege('authenticated','studio.studio_revoke_video_destination(text,text,text,uuid,uuid,uuid)','EXECUTE');
  config:=pg_temp.phase4_source_fixture(loc,actor,'VDDEST49',token);
  subject:=(config->>'subject')::uuid; topic:=(config->>'topic')::uuid;
  UPDATE studio.studio_devices SET report=report||'{"knowledgeLibrarySectionsVersion":1}'
    WHERE id=(config->>'device')::uuid;
  PERFORM studio.studio_save_record(loc,video,'reference','Seed video',
    '{"url":"https://www.youtube.com/watch?v=fixture0001","format":"video","description":"Dry the seeds."}',0,actor);
  PERFORM pg_temp.phase4_video(loc,actor,video,capture,10,14,'Keep the cabinet dry.','Label each tray.',false);
  first_choice:=jsonb_build_object('kind','existing','id',topic,'expectedPath','Seed library / Seed storage');
  second_choice:=jsonb_build_object('kind','existing','id',subject,'expectedPath','Seed library');

  consent:=studio.studio_confirm_video_destination(loc,'substo',actor,video,first,first_choice,'auto',capture,NULL);
  SELECT body_job_id INTO STRICT completed FROM studio.studio_knowledge_imports WHERE id=first;
  claim:=pg_temp.phase4_claim(token,completed);
  evidence:=pg_temp.phase4_tool(token,claim,'read_thread','{}');
  proposal:=pg_temp.phase4_tool(token,claim,'propose_change',jsonb_build_object(
    'requestKey','fact','operation','insert','targetTopicId',topic,'baseVersions','{}'::jsonb,
    'text','Keep the cabinet dry.','reason','The fixture source specifies this.',
    'evidenceRefs',jsonb_build_array(jsonb_build_object('chunkId',evidence#>'{parts,0,partId}','quote','Keep the cabinet dry.'))));
  ASSERT proposal ? 'proposalId',proposal::text;
  IF NOT evidence ? 'section' THEN
    PERFORM pg_temp.phase4_tool(token,claim,'complete_intake',jsonb_build_object(
      'processedPartIds',jsonb_build_array(evidence#>'{parts,0,partId}'),
      'proposalIds',jsonb_build_array(proposal->'proposalId')));
  END IF;
  ASSERT pg_temp.phase4_complete(token,claim||jsonb_build_object('result',jsonb_build_object(
    'capability',claim->'capability','provider','codex','model','native-default','knowledgeAgent',true,
    'usage','{"input":1100,"cached":0,"output":125}'::jsonb,'wallMs',5,
    'sourceCheckpoint',jsonb_build_object('processedPartIds',jsonb_build_array(evidence#>'{parts,0,partId}'),
      'proposalIds',jsonb_build_array(proposal->'proposalId')))));
  SELECT count(*) INTO accepted FROM studio.studio_knowledge_statements WHERE location_id=loc;
  SELECT count(*) INTO citations FROM studio.studio_knowledge_statement_evidence WHERE location_id=loc;
  ASSERT accepted>0 AND citations>0;

  PERFORM studio.studio_confirm_video_destination(loc,'substo',actor,video,second,second_choice,'auto',capture,NULL);
  SELECT body_job_id INTO STRICT running FROM studio.studio_knowledge_imports WHERE id=second;
  ASSERT running IS NOT NULL;
  -- Retry a still-authorized stopped job through the same command Jobs uses.
  PERFORM studio.studio_member_job_action(loc,'substo',actor,running,'cancel');
  ASSERT (studio.studio_member_job_action(loc,'substo',actor,running,'retry')).status='queued';
  claim:=pg_temp.phase4_claim(token,running);
  PERFORM studio.studio_confirm_video_destination(loc,'substo',actor,video,third,
    jsonb_build_object('kind','topic','parentId',subject,'expectedParentPath','Seed library','name','Third topic'),
    'auto',capture,NULL);
  PERFORM studio.studio_confirm_video_destination(loc,'substo',actor,video,other,
    '{"kind":"subject","name":"Other subject","template":"blank"}','auto',capture,NULL);
  SELECT body_job_id INTO STRICT queued FROM studio.studio_knowledge_imports WHERE id=third;
  SELECT body_job_id INTO STRICT unrelated FROM studio.studio_knowledge_imports WHERE id=other;
  ASSERT queued IS NOT NULL AND unrelated IS NOT NULL;

  SELECT id INTO STRICT source FROM studio.studio_knowledge_subject_sources
    WHERE (location_id,subject_id,library_record_id)=(loc,subject,video);
  preview:=studio.studio_preview_knowledge_library_link(loc,'substo',actor,subject,source);
  ASSERT (preview->>'linked')::boolean;
  ASSERT studio.studio_change_knowledge_library_link(loc,'substo',actor,subject,source,repeat('0',64),false)
    ->>'outcome'='stale';
  ASSERT (SELECT lease_token IS NOT NULL FROM studio.studio_jobs WHERE id=running);
  ASSERT studio.studio_change_knowledge_library_link(loc,'substo',actor,subject,source,preview->>'stamp',false)
    ->>'outcome'='ok';
  ASSERT (SELECT NOT enabled AND detached_at IS NOT NULL FROM studio.studio_knowledge_subject_sources WHERE id=source);
  ASSERT (SELECT count(*)=3 FROM studio.studio_knowledge_imports WHERE id IN (first,second,third) AND revoked_at IS NOT NULL);
  ASSERT (SELECT status='cancelled' AND lease_owner IS NULL AND lease_token IS NULL AND lease_expires_at IS NULL
    FROM studio.studio_jobs WHERE id=running);
  ASSERT (SELECT status='cancelled' AND attempts=0 FROM studio.studio_jobs WHERE id=queued);
  ASSERT (SELECT status='queued' FROM studio.studio_jobs WHERE id=unrelated);
  ASSERT (SELECT studio.studio_video_destination_current(i) FROM studio.studio_knowledge_imports i WHERE id=other);
  ASSERT (SELECT count(*)=accepted FROM studio.studio_knowledge_statements WHERE location_id=loc);
  ASSERT (SELECT count(*)=citations FROM studio.studio_knowledge_statement_evidence WHERE location_id=loc);
  ASSERT EXISTS (SELECT FROM studio.studio_records WHERE (location_id,id)=(loc,video));
  BEGIN
    PERFORM studio.studio_member_job_action(loc,'substo',actor,running,'retry');
    RAISE EXCEPTION 'A revoked job could retry';
  EXCEPTION WHEN SQLSTATE 'KA008' THEN NULL; END;

  -- Old confirmation receipts, transcription callbacks and legacy intake
  -- cannot restore authority. Only the newly confirmed path becomes current.
  ASSERT studio.studio_confirm_video_destination(loc,'substo',actor,video,first,first_choice,'auto',capture,NULL)
    =consent||'{"state":"unlinked"}'::jsonb;
  PERFORM studio.studio_import_knowledge_advance(loc,video);
  ASSERT studio.studio_request_import_knowledge(loc,'substo',actor,video,capture,subject)->>'state'='library_only';
  preview:=studio.studio_preview_knowledge_library_link(loc,'substo',actor,subject,source);
  ASSERT studio.studio_change_knowledge_library_link(loc,'substo',actor,subject,source,preview->>'stamp',true)
    ->>'outcome'='unavailable';
  ASSERT (SELECT NOT studio.studio_video_destination_current(i) FROM studio.studio_knowledge_imports i WHERE id=first);
  PERFORM studio.studio_confirm_video_destination(loc,'substo',actor,video,gen_random_uuid(),first_choice,'auto',capture,NULL);
  ASSERT (SELECT studio.studio_video_destination_current(i) FROM studio.studio_knowledge_imports i WHERE id=first);
  ASSERT (SELECT NOT studio.studio_video_destination_current(i) FROM studio.studio_knowledge_imports i WHERE id=second);
  ASSERT (SELECT enabled AND detached_at IS NULL FROM studio.studio_knowledge_subject_sources WHERE id=source);
  PERFORM studio.studio_revoke_video_destination(loc,'substo',actor,video,first);
  ASSERT (SELECT NOT enabled AND detached_at IS NOT NULL FROM studio.studio_knowledge_subject_sources WHERE id=source);
  ASSERT (SELECT status='queued' FROM studio.studio_jobs WHERE id=unrelated);
END $$;
ROLLBACK;
