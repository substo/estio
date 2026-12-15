-- Run after the explicit destination migration in a disposable PG17 database.
BEGIN;
\ir knowledge-phase4-source-fixture.sql

CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$ SELECT true $$;

DO $$
DECLARE loc text:='video-destination-fixture'; actor text:='destination-owner'; outsider text:='other-destination-owner';
  token text:=encode(sha256(uuid_send(gen_random_uuid())),'hex'); config jsonb; subject uuid; root uuid; kitchen uuid; shed uuid;
  video uuid:=gen_random_uuid(); legacy uuid:=gen_random_uuid(); capture uuid:=gen_random_uuid(); dev uuid;
  request uuid:=gen_random_uuid(); second_request uuid:=gen_random_uuid(); create_request uuid:=gen_random_uuid();
  first_choice jsonb; second_choice jsonb; result jsonb; original_job uuid; second_job uuid; command jsonb;
BEGIN
  ASSERT current_setting('server_version_num')::int/10000=17;
  ASSERT EXISTS (SELECT FROM pg_extension WHERE extname='vector');
  config:=pg_temp.phase4_source_fixture(loc,actor,'VDDEST44',token);
  subject:=(config->>'subject')::uuid; root:=(config->>'topic')::uuid; dev:=(config->>'device')::uuid;
  kitchen:=(studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,root,'Cabinet')->>'topicId')::uuid;
  shed:=(studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,subject,'Cabinet')->>'topicId')::uuid;
  ASSERT (SELECT count(DISTINCT path)=2 FROM studio.studio_knowledge_destination_paths(loc) WHERE name='Cabinet');
  first_choice:=jsonb_build_object('kind','existing','id',kitchen,'expectedPath','Seed library / Seed storage / Cabinet');
  second_choice:=jsonb_build_object('kind','existing','id',shed,'expectedPath','Seed library / Cabinet');

  PERFORM studio.studio_save_record(loc,video,'reference','Cabinet demonstration',
    '{"url":"https://www.youtube.com/watch?v=fixture0001","format":"video","description":"A packing cabinet stores dry seeds."}',0,actor);
  PERFORM studio.studio_save_record(loc,legacy,'reference','Legacy cabinet video',
    '{"url":"https://www.youtube.com/watch?v=fixture0002","format":"video","description":"Old source description."}',0,actor);
  INSERT INTO studio.studio_knowledge_imports(location_id,record_id,actor,app,subject_id,transcription_wait)
    VALUES(loc,legacy,actor,'substo',subject,'no_mac');
  PERFORM studio.studio_wait_import_transcription(loc,'substo',actor,video,'no_mac',NULL);
  PERFORM studio.studio_wait_import_transcription(loc,'substo',actor,video,'no_mac',subject);
  ASSERT studio.studio_request_import_knowledge(loc,'substo',actor,video,NULL,NULL)->>'state'='library_only';
  ASSERT studio.studio_request_import_knowledge(loc,'substo',actor,video,NULL,subject)->>'state'='library_only';
  ASSERT studio.studio_queue_knowledge_intake(loc,'substo',actor,video,subject,NULL::uuid,'community',NULL::uuid,'body') IS NULL;
  ASSERT studio.studio_import_knowledge_nudge(loc)=0;
  ASSERT NOT EXISTS (SELECT FROM studio.studio_jobs WHERE location_id=loc AND kind='studio.knowledge_agent');
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_subject_sources WHERE (location_id,library_record_id) IN ((loc,video),(loc,legacy)));
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_changes WHERE location_id=loc);
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_embedding_work WHERE location_id=loc);

  PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,NULL,'ask');
  BEGIN
    PERFORM studio.studio_confirm_video_destination(loc,'substo',actor,video,gen_random_uuid(),first_choice,'auto',NULL,NULL);
    RAISE EXCEPTION 'A stale review mode was accepted';
  EXCEPTION WHEN serialization_failure THEN NULL; END;

  -- Save explicit consent before transcription is possible. A blocked notice is independent.
  result:=studio.studio_confirm_video_destination(loc,'substo',actor,video,request,first_choice,'ask',NULL,'no_mac');
  ASSERT result @> jsonb_build_object('state','waiting','bindingId',request,'destinationId',kitchen),result::text;
  ASSERT result=studio.studio_confirm_video_destination(loc,'substo',actor,video,request,first_choice,'ask',NULL,'no_mac');
  ASSERT NOT EXISTS (SELECT FROM studio.studio_jobs WHERE location_id=loc AND kind='studio.knowledge_agent');
  PERFORM pg_temp.phase4_video(loc,actor,video,capture,10,14,'Keep the cabinet dry.','Label each tray.',false);
  UPDATE studio.studio_video_transcriptions SET transcript_applied=false WHERE (location_id,id)=(loc,capture);
  UPDATE studio.studio_video_transcriptions SET transcript_applied=true WHERE (location_id,id)=(loc,capture);
  SELECT body_job_id INTO STRICT original_job FROM studio.studio_knowledge_imports WHERE id=request;
  ASSERT original_job IS NOT NULL;
  ASSERT (SELECT transcription_id=capture AND transcription_wait IS NULL FROM studio.studio_knowledge_imports WHERE id=request);
  ASSERT (SELECT studio.studio_video_job_destination_allowed(j) FROM studio.studio_jobs j WHERE j.id=original_job);
  command:=pg_temp.phase4_stage(token,pg_temp.phase4_claim(token,original_job),kitchen,
    'Keep the cabinet dry.','Keep the cabinet dry.');
  ASSERT pg_temp.phase4_complete(token,command) AND pg_temp.phase4_complete(token,command);
  ASSERT (SELECT count(*)=1 FROM studio.studio_knowledge_changes c WHERE c.location_id=loc AND c.status='pending'
    AND c.receipt#>>'{input,targetTopicId}'=kitchen::text AND c.receipt->>'sourceIntakeJobId'=original_job::text);
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_statements WHERE location_id=loc);

  PERFORM studio.studio_confirm_video_destination(loc,'substo',actor,video,second_request,second_choice,'ask',capture,NULL);
  SELECT body_job_id INTO STRICT second_job FROM studio.studio_knowledge_imports WHERE id=second_request;
  ASSERT second_job IS NOT NULL AND second_job<>original_job;
  ASSERT (SELECT count(*)=2 FROM studio.studio_knowledge_imports WHERE (location_id,record_id)=(loc,video));
  PERFORM studio.studio_confirm_video_destination(loc,'substo',actor,video,gen_random_uuid(),first_choice,'ask',capture,NULL);
  ASSERT (SELECT count(*)=2 FROM studio.studio_knowledge_agent_intakes WHERE (location_id,source_id)=(loc,video));

  PERFORM studio.studio_create_substo_location('other-video-destination-fixture','Other Business',outsider);
  BEGIN
    PERFORM studio.studio_confirm_video_destination(loc,'substo',outsider,video,gen_random_uuid(),first_choice,'ask',capture,NULL);
    RAISE EXCEPTION 'Another Account enrolled a video';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  ASSERT NOT EXISTS (SELECT FROM studio.studio_import_result_runs('other-video-destination-fixture','substo',outsider,video));
  BEGIN
    PERFORM studio.studio_confirm_video_destination(loc,'substo',actor,video,create_request,
      jsonb_build_object('kind','subject','name','Cabinet equipment','template','blank'),'ask',capture,NULL);
    RAISE EXCEPTION 'An incompatible new subject was saved';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_destination_paths(loc) WHERE path='Cabinet equipment');
  result:=studio.studio_confirm_video_destination(loc,'substo',actor,video,create_request,
    jsonb_build_object('kind','subject','name','Cabinet equipment','template','blank'),'auto',capture,NULL);
  ASSERT result->>'path'='Cabinet equipment';
  BEGIN
    PERFORM studio.studio_confirm_video_destination(loc,'substo',actor,video,gen_random_uuid(),
      jsonb_build_object('kind','topic','parentId',root,'expectedParentPath','Seed library / Seed storage','name','  cabinet  '),'ask',capture,NULL);
    RAISE EXCEPTION 'A duplicate child was created';
  EXCEPTION WHEN unique_violation THEN NULL; END;

  UPDATE studio.studio_records SET payload=payload||'{"visibility":"private"}'::jsonb WHERE (location_id,id)=(loc,video);
  ASSERT NOT (SELECT studio.studio_video_job_destination_allowed(j) FROM studio.studio_jobs j WHERE j.id=second_job);
  UPDATE studio.studio_records SET payload=payload-'visibility' WHERE (location_id,id)=(loc,video);
  PERFORM studio.studio_revoke_video_destination(loc,'substo',actor,video,request);
  ASSERT NOT (SELECT studio.studio_video_job_destination_allowed(j) FROM studio.studio_jobs j WHERE j.id=original_job);
  ASSERT studio.studio_confirm_video_destination(loc,'substo',actor,video,request,first_choice,'ask',NULL,'no_mac')->>'bindingId'=request::text;
  ASSERT (SELECT revoked_at IS NOT NULL FROM studio.studio_knowledge_imports WHERE id=request);
  BEGIN
    PERFORM studio.studio_member_job_action(loc,'substo',actor,original_job,'retry');
    RAISE EXCEPTION 'A revoked video restarted through Jobs';
  EXCEPTION WHEN SQLSTATE 'KA008' THEN NULL; END;
  BEGIN
    PERFORM studio.studio_move_knowledge_topic(loc,'substo',actor,gen_random_uuid(),shed,
      (studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,subject,'Overflow')->>'topicId')::uuid);
    ASSERT NOT (SELECT studio.studio_video_job_destination_allowed(j) FROM studio.studio_jobs j WHERE j.id=second_job);
    BEGIN
      PERFORM studio.studio_confirm_video_destination(loc,'substo',actor,video,gen_random_uuid(),second_choice,'ask',capture,NULL);
      RAISE EXCEPTION 'A moved path unexpectedly accepted old confirmation';
    EXCEPTION WHEN serialization_failure THEN NULL; END;
    RAISE EXCEPTION USING ERRCODE='PT001';
  EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL; END;
  DELETE FROM studio.studio_knowledge_topics WHERE (location_id,id)=(loc,shed);
  ASSERT NOT (SELECT studio.studio_video_job_destination_allowed(j) FROM studio.studio_jobs j WHERE j.id=second_job);
  ASSERT (SELECT body_job_id=original_job FROM studio.studio_knowledge_imports WHERE id=request);
  ASSERT (SELECT body_job_id=second_job FROM studio.studio_knowledge_imports WHERE id=second_request);
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_agent_intakes WHERE (location_id,source_id)=(loc,legacy));
END $$;
ROLLBACK;
