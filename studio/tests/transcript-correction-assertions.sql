-- Synthetic evidence only. Run after the correction migration on the disposable Studio schema.
BEGIN;
CREATE TABLE IF NOT EXISTS public.settings_documents(scope_type text,scope_id text,domain text,payload jsonb);
CREATE TABLE IF NOT EXISTS public.settings_secrets(scope_type text,scope_id text,domain text,secret_key text);

DO $$
DECLARE loc text:='correction-fixture'; actor text:='correction-owner'; foreign_actor text:='foreign-correction-owner';
  token text:=encode(sha256(uuid_send(gen_random_uuid())),'hex'); pair_hash text:=repeat('e',64); device uuid; rec uuid:=gen_random_uuid(); capture uuid:=gen_random_uuid();
  redo uuid:=gen_random_uuid(); fresh uuid:=gen_random_uuid(); media uuid; frame_key text; first_job studio.studio_jobs; backfill jsonb;
  lease jsonb; snap jsonb; choice jsonb; second jsonb; checked jsonb; rev studio.studio_transcript_correction_revisions;
  prior uuid; before_asr jsonb; after_summary jsonb; retry jsonb;
BEGIN
  ASSERT current_setting('server_version_num')::integer/10000=17;
  ASSERT EXISTS (SELECT FROM pg_extension WHERE extname='vector');
  PERFORM studio.studio_create_substo_location(loc,'Transcript correction fixture',actor);
  PERFORM studio.studio_create_substo_location('other-correction-fixture','Other fixture',foreign_actor);
  PERFORM studio.studio_device_pair_start('substo','Test Mac','macOS',pair_hash,'CHECKASR');
  PERFORM studio.studio_device_pairing_action(loc,'substo',actor,'approve','CHECKASR',gen_random_uuid());
  SELECT result->>'deviceId' INTO device FROM (
    SELECT studio.studio_device_pair_poll('substo',id,pair_hash,token) result
    FROM studio.studio_device_pairings WHERE device_code_hash=pair_hash
  ) paired;
  UPDATE studio.studio_devices SET processing_enabled=true, allowed_kinds=ARRAY['studio.video_transcribe','studio.library_summary'],
    desired_config='{"features":{"text":true,"transcription":true},"textProvider":"codex"}',
    config_version=2,applied_config_version=2,config_status='applied',seen_at=clock_timestamp(),
    report='{"version":"studio-companion-98","deviceAiRouteVersion":1,"slidesVersion":1,"video":{"ready":true}}' WHERE id=device;

  PERFORM studio.studio_save_record(loc,rec,'reference','Synthetic demonstration',
    '{"url":"https://www.youtube.com/watch?v=ZZZZZZZZZ78","platform":"youtube","format":"video","description":"An independent exercise."}',0,actor);
  first_job:=studio.studio_enqueue_job(loc,'studio.video_transcribe',jsonb_build_object('transcriptionId',capture,'recordId',rec,
    'videoId','ZZZZZZZZZ78','origin','paste','gate',null),'correction-fixture-first',actor,3);
  UPDATE studio.studio_jobs SET execution_target='device',device_id=device WHERE id=first_job.id;
  INSERT INTO studio.studio_video_transcriptions(location_id,id,record_id,video_id,origin,actor_app,actor_id,request_key,status,device_id,job_id)
    VALUES(loc,capture,rec,'ZZZZZZZZZ78','paste','substo',actor,capture::text,'queued',device,first_job.id);

  retry:=studio.studio_video_device_command(token,'substo','claim','{"workerId":"fake-mac","limit":1,"leaseSeconds":90,"videoReady":true}')->0;
  ASSERT retry->>'id'=first_job.id::text;
  lease:=jsonb_build_object('jobId',first_job.id,'workerId','fake-mac','leaseToken',retry->'lease_token');
  before_asr:='[{"start":100,"end":103,"text":"🎬 Open Maubin now."},{"start":300,"end":303,"text":"Use Maubin for it."},{"start":500,"end":503,"text":"Find Mobbin here."},{"start":520,"end":523,"text":"Ask Brenley."}]';
  ASSERT studio.studio_video_device_command(token,'substo','video_transcript_chunk',
    lease||jsonb_build_object('chunkIndex',0,'segments',before_asr))='true';
  UPDATE studio.studio_records SET payload=payload||jsonb_build_object('transcriptOrigin','mac_local','transcriptionId',capture,
    'transcript',E'[00:01:40] 🎬 Open Maubin now.\n[00:05:00] Use Maubin for it.\n[00:08:20] Find Mobbin here.\n[00:08:40] Ask Brenley.') WHERE (location_id,id)=(loc,rec);
  UPDATE studio.studio_video_transcriptions SET transcript_applied=true WHERE (location_id,id)=(loc,capture);
  ASSERT studio.studio_request_library_summary(loc,'substo',actor,rec)->>'summaryStatus'='waiting_for_device';

  frame_key:=loc||'/video-frames/'||capture||'/0-'||repeat('a',64)||'.jpg';
  INSERT INTO studio.studio_media_objects(location_id,bucket_id,object_key,original_filename,content_type,byte_size,sha256,created_by_clerk_user_id)
    VALUES(loc,'frames-test',frame_key,'fixture-frame.jpg','image/jpeg',1,repeat('a',64),actor) RETURNING id INTO media;
  INSERT INTO studio.studio_video_frames(location_id,transcription_id,frame_index,time_seconds,scene_start,scene_end,
    ocr_text,selection,sha256,byte_size,content_type,object_key,status,bucket_id,media_object_id,occurrences)
    VALUES(loc,capture,0,500,500,502,'Mobbin reference','fixture',repeat('a',64),1,'image/jpeg',frame_key,'verified','frames-test',media,
      '[{"start":116,"end":118},{"start":330,"end":332},{"start":500,"end":502}]');
  snap:=studio.studio_read_transcript_correction(token,'substo',lease,NULL);
  ASSERT snap->>'capture'=capture::text AND snap#>>'{route,candidates,0,kind}'='device_codex',snap::text;
  choice:='{"line":0,"chunkIndex":0,"segment":1,"from":7,"through":13,"original":"Maubin","replacement":"Mobbin","id":"11111111111111111111111111111111","confidence":0.83}';
  choice:=choice||jsonb_build_object('evidence',(snap#>'{sources,1}')-'text'||'{"from":0,"through":6}'::jsonb);
  ASSERT choice#>>'{evidence,kind}'='slide',choice::text;
  second:=choice||'{"line":1,"segment":2,"from":4,"through":10,"id":"22222222222222222222222222222222"}'::jsonb;
  checked:=lease||jsonb_build_object('fingerprint',snap->>'fingerprint','ids',jsonb_build_array(choice->'id',second->'id'),'provider','codex','model','native-default');
  ASSERT NOT studio.studio_apply_transcript_correction(token,'substo',checked||'{"fingerprint":"stale"}',NULL,jsonb_build_array(choice,second));
  ASSERT studio.studio_read_transcript_correction(token,'substo',lease||jsonb_build_object('leaseToken',gen_random_uuid()),NULL) IS NULL;
  BEGIN
    PERFORM studio.studio_apply_transcript_correction(token,'substo',checked,NULL,jsonb_build_array(choice||'{"replacement":"Invented"}',second));
    RAISE EXCEPTION 'Invented text was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  ASSERT studio.studio_apply_transcript_correction(token,'substo',checked,NULL,jsonb_build_array(choice,second));
  ASSERT studio.studio_apply_transcript_correction(token,'substo',checked,NULL,'[]');
  ASSERT NOT studio.studio_apply_transcript_correction(token,'substo',checked||'{"ids":[]}',NULL,'[]');
  SELECT v.* INTO rev FROM studio.studio_records r CROSS JOIN LATERAL studio.studio_current_transcript_correction(r) v
  WHERE (r.location_id,r.id)=(loc,rec);
  ASSERT rev.transcript=E'[00:01:40] 🎬 Open Mobbin now.\n[00:05:00] Use Mobbin for it.\n[00:08:20] Find Mobbin here.\n[00:08:40] Ask Brenley.',rev.transcript;
  prior:=rev.id;
  ASSERT studio.studio_corrected_transcript_quote(loc,rec,prior,capture,0,1,7,13,'Mobbin');
  ASSERT NOT studio.studio_corrected_transcript_quote(loc,rec,prior,capture,0,1,7,13,'Maubin');
  ASSERT NOT studio.studio_corrected_transcript_quote('other-correction-fixture',rec,prior,capture,0,1,7,13,'Mobbin');
  ASSERT EXISTS (SELECT FROM studio.studio_search_docs WHERE record_id=rec AND scope='transcript' AND body LIKE '%Maubin%' AND transcript_correction IS NULL);
  ASSERT EXISTS (SELECT FROM studio.studio_search_docs WHERE record_id=rec AND scope='transcript' AND body LIKE '%Mobbin%' AND transcript_correction=prior);
  ASSERT (SELECT segments=before_asr FROM studio.studio_video_transcript_chunks WHERE (location_id,transcription_id,chunk_index)=(loc,capture,0));
  BEGIN
    UPDATE studio.studio_video_transcript_chunks SET segments='[{"text":"changed"}]' WHERE (location_id,transcription_id)=(loc,capture);
    RAISE EXCEPTION 'Original text changed';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  ASSERT studio.studio_library_device_command(token,'substo','claim','{"workerId":"fake-mac","limit":1,"leaseSeconds":90,"summaryReady":true}')='[]';
  ASSERT studio.studio_complete_job(first_job.id,'fake-mac',(lease->>'leaseToken')::uuid,'{}');
  UPDATE studio.studio_video_transcriptions SET status='ready',visual_status='ready' WHERE (location_id,id)=(loc,capture);
  after_summary:=studio.studio_library_device_command(token,'substo','claim','{"workerId":"fake-mac","limit":1,"leaseSeconds":90,"summaryReady":true}')->0;
  ASSERT after_summary#>>'{payload,transcript}'=rev.transcript,after_summary::text;
  ASSERT studio.studio_library_device_command(token,'substo','complete',jsonb_build_object('jobId',after_summary->'id','workerId','fake-mac',
    'leaseToken',after_summary->'lease_token','result','{"summary":"Synthetic summary","provider":"codex","model":"native-default"}'::jsonb))='true';

  BEGIN
    PERFORM studio.studio_undo_transcript_correction(loc,'substo',foreign_actor,rec,prior,choice->>'id');
    RAISE EXCEPTION 'Foreign Undo was accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  ASSERT studio.studio_undo_transcript_correction(loc,'substo',actor,rec,prior,choice->>'id');
  ASSERT NOT studio.studio_undo_transcript_correction(loc,'substo',actor,rec,prior,second->>'id');
  ASSERT studio.studio_corrected_transcript_quote(loc,rec,prior,capture,0,1,7,13,'Mobbin');

  INSERT INTO studio.studio_video_transcriptions(location_id,id,record_id,video_id,origin,actor_app,actor_id,request_key,status,pass,visual_status,transcript_applied)
    VALUES(loc,redo,rec,'ZZZZZZZZZ78','suggestion','substo',actor,redo::text,'ready','slides','ready',true);
  INSERT INTO studio.studio_video_transcript_chunks VALUES(loc,redo,0,before_asr);
  frame_key:=loc||'/video-frames/'||redo||'/0-'||repeat('a',64)||'.jpg';
  INSERT INTO studio.studio_media_objects(location_id,bucket_id,object_key,original_filename,content_type,byte_size,sha256,created_by_clerk_user_id)
    VALUES(loc,'frames-test',frame_key,'redo-frame.jpg','image/jpeg',1,repeat('a',64),actor) RETURNING id INTO media;
  INSERT INTO studio.studio_video_frames(location_id,transcription_id,frame_index,time_seconds,scene_start,scene_end,
    ocr_text,selection,sha256,byte_size,content_type,object_key,status,bucket_id,media_object_id)
    VALUES(loc,redo,0,521,521,523,'Brinley reference','fixture',repeat('a',64),1,'image/jpeg',frame_key,'verified','frames-test',media);
  ASSERT studio.studio_request_transcript_correction(loc,'substo',actor,rec,true)->>'state'='eligible';
  ASSERT NOT EXISTS (SELECT FROM studio.studio_jobs WHERE location_id=loc AND payload ? 'correctionOnly');
  backfill:=studio.studio_request_transcript_correction(loc,'substo',actor,rec,false);
  ASSERT backfill->>'state'='queued' AND backfill->>'slides'=redo::text,backfill::text;
  ASSERT studio.studio_request_transcript_correction(loc,'substo',actor,rec,false)=backfill;
  retry:=studio.studio_video_device_command(token,'substo','claim','{"workerId":"fake-mac","limit":1,"leaseSeconds":90,"videoReady":true}')->0;
  ASSERT retry->>'id'=backfill->>'jobId',retry::text;
  lease:=jsonb_build_object('jobId',retry->'id','workerId','fake-mac','leaseToken',retry->'lease_token');
  snap:=studio.studio_read_transcript_correction(token,'substo',lease,NULL);
  ASSERT snap->>'sourceCapture'=redo::text AND snap->>'capture'=capture::text AND jsonb_array_length(snap->'excluded')=2,snap::text;
  second:='{"line":3,"chunkIndex":0,"segment":4,"from":4,"through":11,"original":"Brenley","replacement":"Brinley",
    "id":"33333333333333333333333333333333","confidence":0.86}';
  second:=second||jsonb_build_object('evidence',(snap#>'{sources,1}')-'text'||'{"from":0,"through":7}'::jsonb);
  checked:=lease||jsonb_build_object('fingerprint',snap->>'fingerprint','ids',jsonb_build_array(second->'id'),'provider','codex','model','native-default');
  ASSERT studio.studio_apply_transcript_correction(token,'substo',checked,NULL,jsonb_build_array(second));
  SELECT v.* INTO rev FROM studio.studio_records r CROSS JOIN LATERAL studio.studio_current_transcript_correction(r) v
  WHERE (r.location_id,r.id)=(loc,rec);
  ASSERT rev.transcript LIKE '%Open Maubin now.%Ask Brinley.%',rev.transcript;
  ASSERT studio.studio_corrected_transcript_quote(loc,rec,rev.id,capture,0,4,4,11,'Brinley');
  ASSERT studio.studio_corrected_transcript_quote(loc,rec,prior,capture,0,1,7,13,'Mobbin');
  ASSERT studio.studio_video_device_command(token,'substo','complete',lease||'{"result":{"transcriptCorrection":true}}')='true';
  ASSERT studio.studio_request_transcript_correction(loc,'substo',actor,rec,false)->>'state'='succeeded';

  first_job:=studio.studio_enqueue_job(loc,'studio.video_transcribe',jsonb_build_object('transcriptionId',fresh,'recordId',rec,
    'videoId','ZZZZZZZZZ78','origin','paste','gate',null),'correction-fixture-fresh',actor,3);
  UPDATE studio.studio_jobs SET execution_target='device',device_id=device WHERE id=first_job.id;
  INSERT INTO studio.studio_video_transcriptions(location_id,id,record_id,video_id,origin,actor_app,actor_id,request_key,status,device_id,job_id)
  VALUES(loc,fresh,rec,'ZZZZZZZZZ78','paste','substo',actor,fresh::text,'queued',device,first_job.id);
  retry:=studio.studio_video_device_command(token,'substo','claim','{"workerId":"fake-mac","limit":1,"leaseSeconds":90,"videoReady":true}')->0;
  ASSERT retry->>'id'=first_job.id::text;
  lease:=jsonb_build_object('jobId',first_job.id,'workerId','fake-mac','leaseToken',retry->'lease_token');
  ASSERT studio.studio_video_device_command(token,'substo','video_transcript_chunk',
    lease||jsonb_build_object('chunkIndex',0,'segments',before_asr))='true';
  UPDATE studio.studio_records SET payload=jsonb_set(payload,'{transcriptionId}',to_jsonb(fresh)) WHERE (location_id,id)=(loc,rec);
  UPDATE studio.studio_video_transcriptions SET transcript_applied=true WHERE (location_id,id)=(loc,fresh);
  snap:=studio.studio_read_transcript_correction(token,'substo',lease,NULL);
  ASSERT snap->>'capture'=fresh::text AND snap->'excluded'='[{"chunkIndex":0,"segment":1,"from":7,"through":13}]'::jsonb,snap::text;
  ASSERT studio.studio_complete_job(first_job.id,'fake-mac',(lease->>'leaseToken')::uuid,'{}');
  UPDATE studio.studio_video_transcriptions SET status='ready',visual_status='ready' WHERE (location_id,id)=(loc,fresh);

  UPDATE studio.studio_records SET deleted_at=clock_timestamp() WHERE (location_id,id)=(loc,rec);
  ASSERT studio.studio_request_transcript_correction(loc,'substo',actor,rec,false)->>'state'='unavailable';
  DELETE FROM studio.studio_records WHERE (location_id,id)=(loc,rec);
  ASSERT NOT EXISTS (SELECT FROM studio.studio_transcript_correction_revisions WHERE record_id=rec);
  ASSERT NOT EXISTS (SELECT FROM studio.studio_transcript_correction_undos WHERE capture_id=capture);
  ASSERT NOT EXISTS (SELECT FROM studio.studio_transcript_correction_receipts WHERE capture_id=capture);

  rec:=gen_random_uuid(); capture:=gen_random_uuid();
  PERFORM studio.studio_save_record(loc,rec,'reference','No OCR',
    '{"url":"https://www.youtube.com/watch?v=ZZZZZZZZZ79","platform":"youtube","format":"video"}',0,actor);
  INSERT INTO studio.studio_video_transcriptions(location_id,id,record_id,video_id,origin,actor_app,actor_id,request_key,status,transcript_applied)
    VALUES(loc,capture,rec,'ZZZZZZZZZ79','paste','substo',actor,capture::text,'running',true);
  UPDATE studio.studio_records SET payload=payload||jsonb_build_object('transcriptOrigin','mac_local','transcriptionId',capture,
    'transcript','[00:00:00] Keep the original speech.') WHERE (location_id,id)=(loc,rec);
  UPDATE studio.studio_video_transcriptions SET status='partial',visual_status='failed' WHERE (location_id,id)=(loc,capture);
  after_summary:=studio.studio_library_device_command(token,'substo','claim','{"workerId":"fake-mac","limit":1,"leaseSeconds":90,"summaryReady":true}')->0;
  ASSERT after_summary#>>'{payload,transcript}'='[00:00:00] Keep the original speech.',after_summary::text;
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_imports WHERE location_id=loc);
  ASSERT NOT EXISTS (SELECT FROM studio.studio_jobs WHERE location_id=loc AND kind='studio.knowledge_agent');

END $$;
ROLLBACK;
