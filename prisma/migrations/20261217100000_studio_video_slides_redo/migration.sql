-- Redo only the slide/frame stage of a Mac transcription. The new run is its own history row that borrows the saved transcript
-- (copied chunks); it never touches the earlier run, so a failure leaves the saved transcript exactly as it was.
ALTER TABLE studio.studio_video_transcriptions ADD COLUMN pass text NOT NULL DEFAULT 'full' CHECK (pass IN ('full','slides'));

CREATE FUNCTION studio.studio_enqueue_video_pass(p_location_id text, p_actor_app text, p_clerk_user_id text, p_command jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
declare k text:=p_command->>'requestKey'; rec uuid; r studio.studio_records%rowtype; vid text; prior studio.studio_video_transcriptions%rowtype; parent studio.studio_video_transcriptions%rowtype;
 dev uuid; why text; t studio.studio_video_transcriptions%rowtype; j studio.studio_jobs%rowtype; chunks integer;
begin
 if jsonb_typeof(p_command) is distinct from 'object' or p_command->>'pass' is distinct from 'slides' or k is null or k !~ '^[A-Za-z0-9:._-]{1,120}$'
  or coalesce(p_command->>'recordId','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'Invalid redo request' using errcode='22023'; end if;
 rec:=(p_command->>'recordId')::uuid;
 perform studio.studio_lock_location_member(p_location_id,p_actor_app,p_clerk_user_id);
 perform studio.studio_lock_ai_manager(p_location_id,p_actor_app,p_clerk_user_id);
 perform pg_advisory_xact_lock(hashtextextended('video:'||p_location_id,0));
 select * into r from studio.studio_records where location_id=p_location_id and id=rec and kind='reference' for share;
 if not found or r.archived then raise exception 'Source unavailable' using errcode='22023'; end if;
 vid:=studio.studio_video_id_of(r.source_url);
 if vid is null then raise exception 'Only a canonical YouTube video source can be transcribed' using errcode='22023'; end if;
 select * into prior from studio.studio_video_transcriptions where location_id=p_location_id and request_key=k;
 if found then
  if prior.record_id<>rec or prior.pass<>'slides' then raise exception 'Request key reused' using errcode='23505'; end if;
  return jsonb_build_object('transcriptionId',prior.id,'status',prior.status,'reused',true);
 end if;
 select * into prior from studio.studio_video_transcriptions where location_id=p_location_id and record_id=rec and status in ('queued','running') limit 1;
 if found then return jsonb_build_object('transcriptionId',prior.id,'status',prior.status,'reused',true); end if;
 -- The newest saved run must have a transcript but no slides; otherwise there is nothing to redo.
 select * into parent from studio.studio_video_transcriptions where location_id=p_location_id and record_id=rec and status in ('ready','partial') order by created_at desc, id desc limit 1;
 if not found or parent.segment_count<1 or parent.visual_status not in ('failed','skipped') then raise exception 'Nothing to redo' using errcode='VT005'; end if;
 select count(*) into chunks from studio.studio_video_transcript_chunks where location_id=p_location_id and transcription_id=parent.id;
 if chunks<1 then raise exception 'Nothing to redo' using errcode='VT005'; end if;
 select x.device_id,x.reason into dev,why from studio.studio_video_pick_device(p_location_id,p_actor_app,p_clerk_user_id) x;
 if dev is null then
  raise exception 'No ready Mac (%)',why using errcode=case why when 'no_mac' then 'VT001' when 'processing_off' then 'VT002' when 'transcription_off' then 'VT002' when 'companion_outdated' then 'VT004' else 'VT003' end;
 end if;
 insert into studio.studio_video_transcriptions(location_id,record_id,video_id,origin,actor_app,actor_id,request_key,device_id,status,gated,pass,method,language,duration_seconds,segment_count,transcript_chars,transcript_applied)
  values(p_location_id,rec,vid,'suggestion',p_actor_app,p_clerk_user_id,k,dev,'queued',false,'slides',parent.method,parent.language,parent.duration_seconds,parent.segment_count,parent.transcript_chars,true) returning * into t;
 insert into studio.studio_video_transcript_chunks(location_id,transcription_id,chunk_index,segments)
  select location_id,t.id,chunk_index,segments from studio.studio_video_transcript_chunks where location_id=p_location_id and transcription_id=parent.id;
 j:=studio.studio_enqueue_job(p_location_id,'studio.video_transcribe',jsonb_build_object('transcriptionId',t.id,'recordId',rec,'videoId',vid,'url','https://www.youtube.com/watch?v='||vid,
   'origin','suggestion','gate',null,'pass','slides','limits',jsonb_build_object('maxSeconds',7200,'maxMediaMb',500,'maxFrames',120),
   'saved',jsonb_build_object('method',parent.method,'language',parent.language,'durationSeconds',parent.duration_seconds,'chunks',chunks,'segments',parent.segment_count)),'video:'||k,p_clerk_user_id,3);
 update studio.studio_jobs set execution_target='device',device_id=dev where id=j.id;
 update studio.studio_video_transcriptions set job_id=j.id where location_id=p_location_id and id=t.id;
 return jsonb_build_object('transcriptionId',t.id,'status','queued','jobId',j.id);
end $$;
REVOKE ALL ON FUNCTION studio.studio_enqueue_video_pass(text,text,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.studio_enqueue_video_pass(text,text,text,jsonb) TO service_role;

-- The Mac sends no spoken context for a slides-only run; the server fills it from the saved transcript (±15 s around each slide).
CREATE FUNCTION studio.studio_video_pass_audio_context() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
begin
 if new.pass='slides' and new.status in ('ready','partial') and old.status in ('queued','running') then
  update studio.studio_video_frames f set audio_context=left(coalesce((
   select string_agg(btrim(s.v->>'text'),' ' order by c.chunk_index,s.o) from studio.studio_video_transcript_chunks c cross join lateral jsonb_array_elements(c.segments) with ordinality as s(v,o)
   where c.location_id=f.location_id and c.transcription_id=f.transcription_id
    and (s.v->>'end')::numeric>=f.time_seconds-15 and (s.v->>'start')::numeric<=f.time_seconds+15),''),1000)
  where f.location_id=new.location_id and f.transcription_id=new.id;
 end if;
 return null;
end $$;
REVOKE ALL ON FUNCTION studio.studio_video_pass_audio_context() FROM PUBLIC;
CREATE TRIGGER studio_video_pass_audio_context AFTER UPDATE OF status ON studio.studio_video_transcriptions FOR EACH ROW EXECUTE FUNCTION studio.studio_video_pass_audio_context();
