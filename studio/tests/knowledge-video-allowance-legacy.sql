-- Run only on a disposable PG17/pgvector database through migration 276000.
\ir knowledge-phase4-source-fixture.sql

CREATE TABLE public.test_video_allowance_seed (
  record_id uuid, capture_id uuid, subject_id uuid, topic_id uuid, device_id uuid, token text,
  first_job uuid, retry_job uuid
);

DO $$
DECLARE loc text:='video-allowance-fixture'; actor text:='video-allowance-owner';
  token text:=encode(sha256(uuid_send(gen_random_uuid())),'hex'); setup jsonb;
  video uuid:=gen_random_uuid(); capture uuid:=gen_random_uuid(); subject uuid; topic uuid;
  job uuid; first_job uuid; claim jsonb; source_text text;
BEGIN
  ASSERT current_setting('server_version_num')::integer/10000=17;
  ASSERT EXISTS (SELECT FROM pg_extension WHERE extname='vector');
  ASSERT to_regprocedure('studio.studio_confirm_video_destination(text,text,text,uuid,uuid,jsonb,text,uuid,text)') IS NULL;
  setup:=pg_temp.phase4_source_fixture(loc,actor,'KBRBGT46',token);
  subject:=(setup->>'subject')::uuid; topic:=(setup->>'topic')::uuid;
  PERFORM studio.studio_save_record(loc,video,'reference','Synthetic 18:45 allowance regression',
    '{"url":"https://www.youtube.com/watch?v=ZZZZZZZZZ6a","platform":"youtube","format":"video"}',0,actor);
  PERFORM pg_temp.phase4_video(loc,actor,video,capture,0.25,8,'Seed trays have a serial plate.',
    'Display panel spacing is four millimeters.',true);
  WITH files AS (
    INSERT INTO studio.studio_media_objects(location_id,bucket_id,object_key,original_filename,content_type,byte_size,sha256,created_by_clerk_user_id)
    SELECT loc,'frames-test',loc||'/video-frames/'||capture||'/'||f||'-'||repeat('a',64)||'.jpg',
      'fixture-frame.jpg','image/jpeg',1,repeat('a',64),actor FROM generate_series(1,3) f
    RETURNING *
  ), numbered AS (
    SELECT files.*,split_part(split_part(object_key,'/',4),'-',1)::integer AS f FROM files
  )
  INSERT INTO studio.studio_video_frames(location_id,transcription_id,frame_index,time_seconds,scene_start,scene_end,
    ocr_text,selection,sha256,byte_size,content_type,object_key,status,bucket_id,media_object_id)
  SELECT loc,capture,f,f*250,f*250,f*250+15,
    format('Slide %s. The orchard equipment needs a label.',f),'fixture',sha256,1,'image/jpeg',object_key,'verified','frames-test',id
  FROM numbered;
  DELETE FROM studio.studio_video_transcript_chunks WHERE (location_id,transcription_id)=(loc,capture);
  INSERT INTO studio.studio_video_transcript_chunks(location_id,transcription_id,chunk_index,segments)
  SELECT loc,capture,(s-1)/100,jsonb_agg(jsonb_build_object(
    'start',round((s-1)*1125::numeric/299+0.25,3),'end',round(s*1125::numeric/299,3),
    'text',CASE WHEN s=1 THEN 'Seed trays have a serial plate.'
      ELSE format('Synthetic passage %s. The orchard fixture describes equipment use and storage.',s) END) ORDER BY s)
  FROM generate_series(1,299) s GROUP BY (s-1)/100;
  SELECT m.body INTO STRICT source_text FROM studio.studio_records r
    CROSS JOIN LATERAL studio.studio_knowledge_source_media(r,'body') m WHERE (r.location_id,r.id)=(loc,video);
  UPDATE studio.studio_records SET payload=jsonb_set(payload,'{transcript}',to_jsonb(source_text)),version=version+1
    WHERE (location_id,id)=(loc,video);

  ASSERT studio.studio_request_import_knowledge(loc,'substo',actor,video,capture,subject)->>'state'='started';
  SELECT body_job_id INTO STRICT first_job FROM studio.studio_knowledge_imports WHERE (location_id,record_id)=(loc,video);
  claim:=pg_temp.phase4_claim(token,first_job);
  ASSERT (SELECT token_allowance=96000 AND continuation_key='import:'||video
    FROM studio.studio_knowledge_run_usage WHERE job_id=first_job);
  ASSERT studio.studio_priority_device_command(token,'substo','fail',claim||
    '{"failure":{"code":"knowledge_token_limit","message":"Synthetic measured lease overage.","retryable":false,
    "knowledgeUsage":{"provider":"codex","actualModel":"native-default","usage":{"input":123148,"output":434}}}}')='"failed"';
  ASSERT (SELECT failed_token_debit=12000000 AND input_tokens=123148 AND output_tokens=434
    FROM studio.studio_knowledge_run_usage WHERE job_id=first_job);

  ASSERT studio.studio_request_import_knowledge(loc,'substo',actor,video,capture,subject)->>'state'='started';
  SELECT body_job_id INTO STRICT job FROM studio.studio_knowledge_imports WHERE (location_id,record_id)=(loc,video);
  ASSERT job<>first_job;
  claim:=pg_temp.phase4_claim(token,job);
  ASSERT (SELECT token_allowance=0 AND continuation_key='import:'||video
    FROM studio.studio_knowledge_run_usage WHERE job_id=job);
  ASSERT studio.studio_priority_device_command(token,'substo','fail',claim||
    '{"failure":{"code":"knowledge_context_limit","message":"Synthetic zero-budget context label.","retryable":false}}')='"failed"';
  ASSERT (SELECT last_error_code='knowledge_context_limit' AND knowledge_tokens_left=0 FROM studio.studio_jobs WHERE id=job);
  INSERT INTO public.test_video_allowance_seed
  VALUES(video,capture,subject,topic,(setup->>'device')::uuid,token,first_job,job);
  RAISE NOTICE 'Legacy: both jobs share import scope. The 96000-token lease debited 12000000, then the retry claimed zero.';
END $$;
