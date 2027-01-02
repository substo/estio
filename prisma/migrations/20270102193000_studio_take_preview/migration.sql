-- "original" is the worker's byte-for-byte playback mode. A separate original
-- means that the user already auditioned and selected the finished WAV.
alter table studio.studio_voice_takes drop constraint studio_voice_takes_check,
 add constraint studio_voice_takes_check check (finish='original' or (finish='isolated')=(upload_id<>original));

create function studio.studio_request_take_preview(p_location_id text,p_actor_app text,p_clerk_user_id text,
 p_record uuid,p_source uuid,p_mode text,p_bucket text)
returns uuid language plpgsql security definer set search_path='' as $$
declare d uuid; src studio.studio_uploads%rowtype; dest uuid:=gen_random_uuid(); j studio.studio_jobs%rowtype;
begin
 perform studio.studio_lock_location_member(p_location_id,p_actor_app,p_clerk_user_id);
 perform studio.studio_lock_ai_manager(p_location_id,p_actor_app,p_clerk_user_id);
 if p_mode is null or p_mode not in ('restore','level') then raise exception 'Invalid model' using errcode='22023'; end if;
 select * into src from studio.studio_uploads where id=p_source and location_id=p_location_id
  and record_id=p_record and created_by_clerk_user_id=p_clerk_user_id and bucket_id=p_bucket
  and status='uploaded' and deleted_at is null and voice_take and media_object_id is not null for update;
 if not found then raise exception 'Take unavailable' using errcode='42501'; end if;
 select id into d from studio.studio_devices where location_id=p_location_id and app=p_actor_app
  and created_by=p_clerk_user_id and revoked_at is null and processing_enabled and not paused
  and 'studio.voice_preview'=any(allowed_kinds) and 'studio.video_assemble'=any(allowed_kinds)
  and report->'handlers' ? 'studio.video_assemble' and report#>>'{videoAssembly,enhance}'='1'
  and (p_mode='level' or report#>>'{videoAssembly,reuse}'='1')
  and coalesce(report->>'subscriptionProfile','false')='false' and coalesce(report->>'draining','false')='false'
  and seen_at between clock_timestamp()-interval '90 seconds' and clock_timestamp() order by seen_at desc limit 1 for share;
 if not found then raise exception 'No paired Mac' using errcode='VA018'; end if;
 select * into j from studio.studio_jobs where location_id=p_location_id and device_id=d
  and created_by_clerk_user_id=p_clerk_user_id and kind='studio.voice_preview'
  and payload->>'sourceId'=p_source::text and payload->>'enhance'=p_mode
  and (status='running' and lease_expires_at>now() or status='queued' and created_at>now()-interval '10 minutes')
  order by created_at desc limit 1;
 if found then return j.id; end if;
 perform studio.studio_create_voice_upload(p_location_id,p_actor_app,p_clerk_user_id,dest,p_record,
  'Narration take.wav','audio/wav',src.byte_size,p_bucket);
 j:=studio.studio_enqueue_job(p_location_id,'studio.voice_preview',
  jsonb_build_object('enhance',p_mode,'recordId',p_record,'sourceId',p_source,'outputId',dest,'bytes',src.byte_size),
  'enhance:'||dest::text,p_clerk_user_id,1);
 update studio.studio_jobs set execution_target='device',device_id=d where id=j.id;
 return j.id;
end $$;
revoke all on function studio.studio_request_take_preview(text,text,text,uuid,uuid,text,text) from public;
grant execute on function studio.studio_request_take_preview(text,text,text,uuid,uuid,text,text) to service_role;

CREATE OR REPLACE FUNCTION studio.studio_voice_preview_device_command(p_token_hash text,p_app text,p_operation text,p_body jsonb,p_estio_authorized_by text DEFAULT NULL,p_observed jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
declare d studio.studio_devices%rowtype; j studio.studio_jobs%rowtype; r jsonb;
begin
 select * into d from studio.studio_devices where token_hash=p_token_hash and app=p_app and revoked_at is null;
 if not found or (d.app='estio' and p_estio_authorized_by is distinct from d.created_by) then raise exception 'Device authentication failed' using errcode='42501'; end if;
 if p_operation not in ('claim','extend','complete','fail') then
  return studio.studio_video_assembly_device_command(p_token_hash,p_app,p_operation,p_body,p_estio_authorized_by,p_observed); end if;
 if p_body is null or jsonb_typeof(p_body)<>'object' or octet_length(p_body::text)>32768 or coalesce(p_body->>'workerId','') !~ '^[A-Za-z0-9:._-]{1,100}$' then raise exception 'Invalid command' using errcode='22023'; end if;

 if p_operation='claim' then
  if coalesce(p_body->>'leaseSeconds','') !~ '^[0-9]{2,4}$' or (p_body->>'leaseSeconds')::integer not between 10 and 3600 then raise exception 'Invalid lease' using errcode='22023'; end if;
  perform studio.studio_lock_ai_manager(d.location_id,d.app,d.created_by);
  select * into d from studio.studio_devices where id=d.id and revoked_at is null for update;
  if not found then raise exception 'Device authentication failed' using errcode='42501'; end if;
  update studio.studio_jobs set status='failed',lease_owner=null,lease_expires_at=null,last_error_code='worker_lease_expired',last_error_message='The Mac stopped before finishing this preview.',finished_at=clock_timestamp(),updated_at=clock_timestamp()
   where device_id=d.id and kind='studio.voice_preview' and status='running' and lease_expires_at<=clock_timestamp();
  update studio.studio_jobs set status='failed',last_error_code='preview_expired',finished_at=clock_timestamp(),updated_at=clock_timestamp()
   where device_id=d.id and kind='studio.voice_preview' and payload ? 'enhance' and status='queued' and created_at<=now()-interval '10 minutes';
  if not d.paused and d.processing_enabled and 'studio.voice_preview'=any(d.allowed_kinds) and (p_body->>'previewReady'='true' or p_body->>'enhanceReady'='true')
   and not exists(select 1 from studio.studio_jobs where device_id=d.id and status='running' and lease_expires_at>clock_timestamp()) then
   select * into j from studio.studio_jobs where location_id=d.location_id and device_id=d.id and created_by_clerk_user_id=d.created_by and kind='studio.voice_preview' and execution_target='device' and status='queued' and run_after<=clock_timestamp()
    and case when payload ? 'enhance' then p_body->>'enhanceReady'='true' and 'studio.video_assemble'=any(d.allowed_kinds)
     and coalesce(d.report->>'subscriptionProfile','false')='false' and d.report#>>'{videoAssembly,enhance}'='1'
     and (payload->>'enhance'='level' or d.report#>>'{videoAssembly,reuse}'='1')
    else p_body->>'previewReady'='true' end
    order by created_at limit 1 for update skip locked;
   if found then
    update studio.studio_jobs set status='running',attempts=attempts+1,lease_owner=p_body->>'workerId',lease_token=gen_random_uuid(),lease_expires_at=clock_timestamp()+make_interval(secs=>(p_body->>'leaseSeconds')::integer),updated_at=clock_timestamp() where id=j.id returning * into j;
    insert into studio.studio_job_events(job_id,location_id,attempt,event,worker_id) values(j.id,j.location_id,j.attempts,'started',j.lease_owner);
    return jsonb_build_array(to_jsonb(j));
   end if;
  end if;
  return studio.studio_video_assembly_device_command(p_token_hash,p_app,p_operation,p_body,p_estio_authorized_by,p_observed);
 end if;

 if coalesce(p_body->>'jobId','') !~ '^[0-9a-f-]{36}$' then raise exception 'Invalid command' using errcode='22023'; end if;
 select * into j from studio.studio_jobs where id=(p_body->>'jobId')::uuid and location_id=d.location_id and device_id=d.id and created_by_clerk_user_id=d.created_by and execution_target='device' and kind='studio.voice_preview' for update;
 if not found then return studio.studio_video_assembly_device_command(p_token_hash,p_app,p_operation,p_body,p_estio_authorized_by,p_observed); end if;
 if j.status<>'running' or j.lease_owner is distinct from p_body->>'workerId' or j.lease_token is distinct from (p_body->>'leaseToken')::uuid or j.lease_expires_at<=clock_timestamp() then
  return case when p_operation='fail' then to_jsonb('lease_lost'::text) else 'false'::jsonb end;
 end if;
 if p_operation='extend' then return to_jsonb(studio.studio_extend_job_lease(j.id,j.lease_owner,j.lease_token,(p_body->>'leaseSeconds')::integer)); end if;
 if p_operation='fail' then
  return to_jsonb(studio.studio_fail_job(j.id,j.lease_owner,j.lease_token,coalesce(nullif(p_body#>>'{failure,code}',''),'voice_preview_failed'),left(coalesce(p_body#>>'{failure,message}','The Mac could not generate the preview.'),300),false,null));
 end if;
 r:=p_body->'result';
 if j.payload ? 'enhance' then
  if r is distinct from jsonb_build_object('preview',jsonb_build_object('outputId',j.payload->>'outputId')) then
   raise exception 'Invalid take result' using errcode='22023'; end if;
  return to_jsonb(studio.studio_complete_job(j.id,j.lease_owner,j.lease_token,r));
 end if;
 if jsonb_typeof(r) is distinct from 'object' or exists(select 1 from jsonb_object_keys(r) k where k<>'preview') or jsonb_typeof(r->'preview') is distinct from 'object'
  or exists(select 1 from jsonb_object_keys(r->'preview') k where k not in ('audioBase64','bytes','seconds','speaker'))
  or jsonb_typeof(r#>'{preview,audioBase64}') is distinct from 'string' or char_length(r#>>'{preview,audioBase64}') not between 400 and 24000 or (r#>>'{preview,audioBase64}') !~ '^[A-Za-z0-9+/=]+$'
  or coalesce(r#>>'{preview,speaker}','') !~ '^[A-Za-z0-9_-]{2,64}$' then raise exception 'Invalid voice preview result' using errcode='22023'; end if;
 return to_jsonb(studio.studio_complete_job(j.id,j.lease_owner,j.lease_token,r));
end $$;
