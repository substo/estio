create table if not exists public.settings_documents(scope_type text,scope_id text,domain text,payload jsonb);
create table if not exists public.settings_secrets(scope_type text,scope_id text,domain text,secret_key text);
-- Owner-first claim and the phase trail. Real SQL against an isolated PostgreSQL cluster.
create function pg_temp.pair(w text,actor text,code text,hash text) returns uuid language plpgsql as $$
declare r jsonb; h text:=encode(sha256(convert_to(code,'UTF8')),'hex'); d uuid;
begin
 r:=studio.studio_device_pair_start('substo','Test Mac','macOS',h,code);
 perform studio.studio_device_pairing_action(w,'substo',actor,'approve',code,gen_random_uuid());
 r:=studio.studio_device_pair_poll('substo',(r->>'pairingId')::uuid,h,hash);d:=(r->>'deviceId')::uuid;
 update studio.studio_devices set processing_enabled=true,
  desired_config=jsonb_build_object('features',jsonb_build_object('text',true,'transcription',true),'textProvider','codex','textModel',null),
  config_version=2,applied_config_version=2,config_status='applied',seen_at=clock_timestamp(),
  report=jsonb_build_object('handlers',jsonb_build_array('studio.video_transcribe','studio.text_run'),'video',jsonb_build_object('ready',true),
   'codex',jsonb_build_object('ready',true,'authenticated',true,'loginMethod','chatgpt'),'capacity',jsonb_build_object('codex',true)) where id=d;
 return d;
end $$;
create function pg_temp.claim(hash text,worker text) returns jsonb language sql as $$
 select studio.studio_priority_device_command(hash,'substo','claim',jsonb_build_object('workerId',worker,'limit',1,'leaseSeconds',120,'textReady',true,'summaryReady',true,'researchReady',true,'videoReady',true,'youtubeReady',true,'assembleReady',true,'previewReady',true,'sheetReady',true,'sourceDetailsReady',true))
$$;
do $$
declare w text:='ad100000-0000-4000-8000-000000000001'; d uuid; hash text:=repeat('3',64); ra uuid:=gen_random_uuid(); rb uuid:=gen_random_uuid();
 background uuid; owner uuid; claim jsonb; p jsonb; j uuid; tid uuid; trail jsonb;
begin
 perform studio.studio_create_substo_location(w,'Priority fixture','pr-owner');
 d:=pg_temp.pair(w,'pr-owner','TPRAAAAA',hash);
 insert into studio.studio_records(location_id,id,kind,title,payload) values
  (w,ra,'reference','Owner talk','{"url":"https://www.youtube.com/watch?v=aaaaaaaaaaa","platform":"YouTube"}'),
  (w,rb,'reference','Discovered talk','{"url":"https://www.youtube.com/watch?v=bbbbbbbbbbb","platform":"YouTube"}');
 -- An older approved-channel (gated, background) run, then the owner's newer paste for the same Mac.
 insert into studio.studio_jobs(location_id,kind,status,payload,execution_target,device_id,created_by_clerk_user_id,created_at,run_after)
  values(w,'studio.video_transcribe','queued',jsonb_build_object('url','https://www.youtube.com/watch?v=bbbbbbbbbbb','videoId','bbbbbbbbbbb','recordId',rb,'origin','suggestion','gate',jsonb_build_object('context','x')),
   'device',d,'pr-owner',clock_timestamp()-interval '10 minutes',clock_timestamp()-interval '10 minutes') returning id into background;
 owner:=(studio.studio_enqueue_video_transcription(w,'substo','pr-owner',jsonb_build_object('requestKey','owner-first','recordId',ra,'origin','paste'))->>'jobId')::uuid;
 if owner is null then raise exception 'The owner run was not queued'; end if;
 claim:=pg_temp.claim(hash,'mac:1');
 if jsonb_array_length(claim)<>1 or (claim->0->>'id')::uuid is distinct from owner then raise exception 'The owner run did not jump ahead of the background run: %',claim; end if;
 -- Busy Mac: nothing else is handed out while the owner run holds the lease.
 if pg_temp.claim(hash,'mac:1')<>'[]'::jsonb then raise exception 'A busy Mac claimed a second job'; end if;
 -- Progress: phases leave a trail of finished phases.
 j:=owner; select (payload->>'transcriptionId')::uuid into tid from studio.studio_jobs where id=j;
 for p in select jsonb_build_object('workerId','mac:1','jobId',j,'leaseToken',lease_token,'phase',ph,'detail','step') from studio.studio_jobs, unnest(array['info','info','download','download','transcribe']) ph where id=j loop
  if studio.studio_video_report_progress(hash,'substo',p,null)<>'true'::jsonb then raise exception 'Progress refused: %',p; end if;
 end loop;
 select progress->'trail' into trail from studio.studio_video_transcriptions where id=tid;
 if jsonb_array_length(trail)<>2 or trail->0->>'phase'<>'info' or trail->1->>'phase'<>'download' or (select progress->>'phase' from studio.studio_video_transcriptions where id=tid)<>'transcribe' then raise exception 'Unexpected trail: %',trail; end if;
 -- Finish the owner run; the background run is then claimed as before.
 update studio.studio_jobs set status='succeeded',lease_owner=null,lease_expires_at=null,finished_at=clock_timestamp() where id=owner;

 -- With no interactive run waiting, the claim is exactly the ordinary chain's (the priority door only opens for the owner's run).
 claim:=pg_temp.claim(hash,'mac:1');
 if claim is distinct from studio.studio_knowledge_agent_device_command(hash,'substo','claim',jsonb_build_object('workerId','mac:1','limit',1,'leaseSeconds',120,'textReady',true,'summaryReady',true,'researchReady',true,'videoReady',true,'youtubeReady',true,'assembleReady',true,'previewReady',true,'sheetReady',true,'sourceDetailsReady',true)) then
  raise exception 'The priority claim changed the ordinary claim for a background-only queue'; end if;
 -- Other operations are untouched: the owner run still completes through the same entry point.
 if studio.studio_priority_device_command(hash,'substo','extend',jsonb_build_object('workerId','mac:1','jobId',owner,'leaseToken',gen_random_uuid(),'leaseSeconds',120)) is null then raise exception 'extend vanished'; end if;
 -- The video claim itself prefers the owner's run when the background one is older.
 update studio.studio_jobs set status='queued',lease_owner=null,lease_expires_at=null,finished_at=null,run_after=clock_timestamp() where id=owner;
 claim:=studio.studio_video_device_command(hash,'substo','claim',jsonb_build_object('workerId','mac:2','limit',1,'leaseSeconds',120,'videoReady',true));
 if (claim->0->>'id')::uuid is distinct from owner then raise exception 'Video claim ordering favoured the older background run: %',claim; end if;
end $$;

do $$
declare w text:='ad100000-0000-4000-8000-000000000001'; parent uuid; rec uuid; redo uuid; saved jsonb;
begin
 select id,record_id into strict parent,rec from studio.studio_video_transcriptions where location_id=w and request_key='owner-first';
 update studio.studio_jobs set status='succeeded',lease_owner=null,lease_expires_at=null,finished_at=clock_timestamp()
  where id=(select job_id from studio.studio_video_transcriptions where id=parent);
 update studio.studio_video_transcriptions set status='ready',visual_status='ready',method='local-parakeet-tdt-v3-4bit',
  duration_seconds=10,segment_count=1,transcript_chars=20,transcript_applied=true,frame_count=1 where id=parent;
 saved:='[{"start":0,"end":10,"text":"Previously saved text"}]';
 insert into studio.studio_video_transcript_chunks(location_id,transcription_id,chunk_index,segments) values(w,parent,0,saved);
 begin
  perform studio.studio_enqueue_video_pass(w,'substo','pr-owner',jsonb_build_object('requestKey','redo-ready','recordId',rec,'pass','slides'));
  raise exception 'An old companion was admitted for a new slide run';
 exception when sqlstate 'VT004' then null;
 end;
 update studio.studio_devices set report=report||'{"slidesVersion":1}'::jsonb where id=(select device_id from studio.studio_video_transcriptions where id=parent);
 redo:=(studio.studio_enqueue_video_pass(w,'substo','pr-owner',jsonb_build_object('requestKey','redo-ready','recordId',rec,'pass','slides'))->>'transcriptionId')::uuid;
 if not exists(select 1 from studio.studio_video_transcriptions where id=redo and id<>parent and status='queued' and pass='slides' and transcript_applied)
  or not exists(select 1 from studio.studio_video_transcript_chunks where transcription_id=redo and segments=saved)
  or not exists(select 1 from studio.studio_video_transcriptions where id=parent and status='ready' and frame_count=1)
 then raise exception 'Ready slide rerun must preserve the prior run and copy its transcript'; end if;
 if not exists(select 1 from studio.studio_jobs j join studio.studio_video_transcriptions t on t.job_id=j.id where t.id=redo and j.payload->>'slidesVersion'='1')
 then raise exception 'The slide contract was not pinned on the queued job'; end if;
 if not studio.studio_valid_slide_occurrences('[{"start":0,"end":10},{"start":14,"end":30}]',3)
   or studio.studio_valid_slide_occurrences('[{"start":0,"end":10},{"start":9,"end":30}]',3)
   or studio.studio_valid_slide_occurrences('[{"start":0,"end":10},{"start":14,"end":30}]',13)
 then raise exception 'Unexpected occurrence validation'; end if;

end $$;

DO $$
DECLARE loc text:='import-transcription-recovery'; actor text:='import-recovery-owner';
  rec uuid:=gen_random_uuid(); device uuid; subject uuid; run uuid; redo uuid; saved_segments jsonb;
BEGIN
 PERFORM studio.studio_create_substo_location(loc,'Recovery fixture',actor);
 subject:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Recovery subject','product',ARRAY['feature'])->>'topicId')::uuid;
 PERFORM studio.studio_save_record(loc,rec,'reference','Blocked video',
   '{"url":"https://www.youtube.com/watch?v=ccccccccccc","platform":"youtube","description":"Recovered evidence"}',0,actor);
 PERFORM studio.studio_wait_import_transcription(loc,'substo',actor,rec,'no_mac',subject);
 PERFORM studio.studio_import_knowledge_nudge(loc);
 ASSERT (SELECT transcription_id IS NULL AND retry_count=1 FROM studio.studio_knowledge_imports WHERE location_id=loc AND record_id=rec);
 device:=pg_temp.pair(loc,actor,'TPRAAAAB',repeat('7',64));
 UPDATE studio.studio_devices SET report=report||'{"slidesVersion":1}'::jsonb WHERE id=device;
 UPDATE studio.studio_knowledge_imports SET retry_after=statement_timestamp() WHERE location_id=loc AND record_id=rec;
 PERFORM studio.studio_import_knowledge_nudge(loc);
 SELECT transcription_id INTO STRICT run FROM studio.studio_knowledge_imports WHERE location_id=loc AND record_id=rec;
 ASSERT (SELECT status='queued' AND pass='full' FROM studio.studio_video_transcriptions WHERE id=run);

 saved_segments:='[{"start":0,"end":10,"text":"Previously saved transcript."}]';
 INSERT INTO studio.studio_video_transcript_chunks(location_id,transcription_id,chunk_index,segments) VALUES(loc,run,0,saved_segments);
 UPDATE studio.studio_video_transcriptions SET status='failed',visual_status='pending',transcript_applied=true,
   segment_count=1,method='local-parakeet-tdt-v3-4bit',error_code='worker_lease_expired' WHERE id=run;
 UPDATE studio.studio_jobs SET status='failed',finished_at=clock_timestamp(),last_error_code='worker_lease_expired'
   WHERE id=(SELECT job_id FROM studio.studio_video_transcriptions WHERE id=run);
 PERFORM studio.studio_import_knowledge_nudge(loc);
 SELECT transcription_id INTO STRICT redo FROM studio.studio_knowledge_imports WHERE location_id=loc AND record_id=rec;
 ASSERT redo<>run;
 ASSERT (SELECT status='queued' AND pass='slides' AND transcript_applied FROM studio.studio_video_transcriptions WHERE id=redo);
 ASSERT EXISTS (SELECT 1 FROM studio.studio_video_transcript_chunks c WHERE transcription_id=redo AND c.segments=saved_segments);
END $$;
