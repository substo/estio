BEGIN;

ALTER TABLE studio.studio_source_details_comments
  ADD COLUMN location_id text,
  ADD COLUMN record_id uuid,
  ADD COLUMN video_id text;

-- Keep every historical job row. Give the first copy of each actual YouTube ID record scope.
WITH earliest AS (
  SELECT DISTINCT ON (j.location_id,j.payload->>'recordId',right(j.payload->>'url',11),c.item_key)
    c.job_id,c.item_key,j.location_id,(j.payload->>'recordId')::uuid AS record_id,right(j.payload->>'url',11) AS video_id
  FROM studio.studio_source_details_comments c JOIN studio.studio_jobs j ON j.id=c.job_id
  WHERE j.kind='studio.source_details' AND j.payload->>'url' ~ '^https://www[.]youtube[.]com/watch[?]v=[A-Za-z0-9_-]{11}$'
    AND c.item_key ~ '^[A-Za-z0-9_.-]{1,200}$' AND c.item_key !~ '^thread-[0-9]+$'
    AND (c.data->>'parentId' IS NULL OR c.data->>'parentId' !~ '^thread-[0-9]+$')
  ORDER BY j.location_id,j.payload->>'recordId',right(j.payload->>'url',11),c.item_key,c.position
)
UPDATE studio.studio_source_details_comments c SET location_id=e.location_id,record_id=e.record_id,video_id=e.video_id
FROM earliest e WHERE (c.job_id,c.item_key)=(e.job_id,e.item_key);

CREATE UNIQUE INDEX studio_source_comment_identity
  ON studio.studio_source_details_comments(location_id,record_id,video_id,item_key);
CREATE INDEX studio_source_comment_order
  ON studio.studio_source_details_comments(location_id,record_id,video_id,position);

CREATE FUNCTION studio.studio_add_source_comments(p_job uuid,p_location text,p_record uuid,p_video text,p_rows jsonb) RETURNS void
LANGUAGE sql SET search_path='' AS $$
  INSERT INTO studio.studio_source_details_comments(job_id,item_key,data,location_id,record_id,video_id)
  SELECT p_job,row->>'id',row,p_location,p_record,p_video
  FROM jsonb_array_elements(p_rows) WITH ORDINALITY AS t(row,ordinal)
  WHERE row->>'id' ~ '^[A-Za-z0-9_.-]{1,200}$' AND row->>'id' !~ '^thread-[0-9]+$'
    AND (row->>'parentId' IS NULL OR row->>'parentId' ~ '^[A-Za-z0-9_.-]{1,200}$' AND row->>'parentId' !~ '^thread-[0-9]+$')
    AND length(btrim(row->>'text'))>0
  ORDER BY ordinal
  ON CONFLICT DO NOTHING
$$;
REVOKE ALL ON FUNCTION studio.studio_add_source_comments(uuid,text,uuid,text,jsonb) FROM PUBLIC;

DROP FUNCTION studio.studio_request_source_details(text,text,text,uuid,text,text,uuid);
CREATE FUNCTION studio.studio_request_source_details(p_location_id text,p_app text,p_user text,p_record_id uuid,p_source_url text,p_url text,p_request_id uuid,p_mode text DEFAULT 'details') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
declare d studio.studio_devices%rowtype; j studio.studio_jobs%rowtype;
begin
 if p_mode is null or p_mode not in ('details','comments') then raise exception 'Invalid mode' using errcode='22023'; end if;
 perform studio.studio_lock_ai_manager(p_location_id,p_app,p_user);
 if p_url is null or p_url !~ '^https://www[.]youtube[.]com/watch[?]v=[A-Za-z0-9_-]{11}$' then raise exception 'Invalid URL' using errcode='22023'; end if;
 -- Serializes requests for the same record and fences source changes during admission.
 perform 1 from studio.studio_records where location_id=p_location_id and id=p_record_id and kind='reference' and not archived and source_url=p_source_url for update;
 if not found then raise exception 'Source unavailable' using errcode='P0002'; end if;
 select * into j from studio.studio_jobs where location_id=p_location_id and kind='studio.source_details' and payload->>'recordId'=p_record_id::text
  and payload->>'sourceUrl'=p_source_url and (
   (status='queued' or status='running' and lease_expires_at>clock_timestamp())
   or (created_by_clerk_user_id=p_user and idempotency_key='source-details:'||p_record_id::text||':'||p_request_id::text))
  order by created_at desc limit 1;
 if found then
  if coalesce(j.payload->>'mode','details')<>p_mode then raise exception 'Source fetch in progress' using errcode='SD002'; end if;
  return jsonb_build_object('jobId',j.id);
 end if;
 select * into d from studio.studio_devices x where x.location_id=p_location_id and x.app=p_app and x.created_by=p_user and x.revoked_at is null
   and x.processing_enabled and 'studio.source_details'=any(x.allowed_kinds) and x.report->'handlers' ? 'studio.source_details'
   and x.report->>'sourceDetailsReady'='true'
   and (p_mode='details' or x.report->>'sourceCommentsVersion'='1') order by x.seen_at desc nulls last limit 1 for share;
 if not found then raise exception 'No ready Mac' using errcode='SD001'; end if;
 j:=studio.studio_enqueue_job(p_location_id,'studio.source_details',jsonb_build_object('recordId',p_record_id,'sourceUrl',p_source_url,'url',p_url,'mode',p_mode),
  'source-details:'||p_record_id::text||':'||p_request_id::text,p_user,1);
 update studio.studio_jobs set execution_target='device',device_id=d.id where id=j.id and execution_target<>'device';
 return jsonb_build_object('jobId',j.id);
end $$;

REVOKE ALL ON FUNCTION studio.studio_request_source_details(text,text,text,uuid,text,text,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.studio_request_source_details(text,text,text,uuid,text,text,uuid,text) TO service_role;

CREATE OR REPLACE FUNCTION studio.studio_source_details_device_command(p_token_hash text,p_app text,p_operation text,p_body jsonb,p_estio_authorized_by text DEFAULT NULL,p_observed jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
declare d studio.studio_devices%rowtype; j studio.studio_jobs%rowtype; snapshot jsonb;
begin
 if p_operation not in ('claim','extend','complete','fail','source_details_batch') then
  return studio.studio_character_sheet_device_command(p_token_hash,p_app,p_operation,p_body,p_estio_authorized_by,p_observed);
 end if;
 if p_body is null or jsonb_typeof(p_body)<>'object' or octet_length(p_body::text)>(case when p_operation='source_details_batch' then 64000 else 32768 end)
   or coalesce(p_body->>'workerId','') !~ '^[A-Za-z0-9:._-]{1,100}$' then raise exception 'Invalid command' using errcode='22023'; end if;
 select * into d from studio.studio_devices where token_hash=p_token_hash and app=p_app and revoked_at is null;
 if not found or (d.app='estio' and p_estio_authorized_by is distinct from d.created_by) then raise exception 'Device authentication failed' using errcode='42501'; end if;
 if p_operation='claim' then
  if p_body->>'sourceDetailsReady'='true' then
   if coalesce(p_body->>'leaseSeconds','') !~ '^[0-9]{2,4}$' or (p_body->>'leaseSeconds')::integer not between 10 and 3600 then raise exception 'Invalid lease' using errcode='22023'; end if;
   perform studio.studio_lock_ai_manager(d.location_id,d.app,d.created_by);
   select * into d from studio.studio_devices where id=d.id and revoked_at is null for update;
   if not found then raise exception 'Device authentication failed' using errcode='42501'; end if;
   update studio.studio_jobs set status='failed',lease_owner=null,lease_expires_at=null,finished_at=clock_timestamp(),updated_at=clock_timestamp(),
      last_error_code='worker_lease_expired',last_error_message='The Mac stopped before finishing. Any saved comments are still available.'
    where device_id=d.id and kind='studio.source_details' and status='running' and lease_expires_at<=clock_timestamp();
   if d.processing_enabled and not d.paused and 'studio.source_details'=any(d.allowed_kinds)
     and not exists(select 1 from studio.studio_jobs where device_id=d.id and status='running' and lease_expires_at>clock_timestamp()) then
    select x.* into j from studio.studio_jobs x join studio.studio_records r on r.location_id=x.location_id and r.id=(x.payload->>'recordId')::uuid
      where x.location_id=d.location_id and x.device_id=d.id and x.created_by_clerk_user_id=d.created_by and x.execution_target='device'
        and x.kind='studio.source_details' and (x.payload->>'mode' is distinct from 'comments' or d.report->>'sourceCommentsVersion'='1')
        and x.status='queued' and x.run_after<=clock_timestamp()
        and r.kind='reference' and not r.archived and r.source_url=x.payload->>'sourceUrl'
      order by x.created_at limit 1 for update of x skip locked;
    if found then
     update studio.studio_jobs set status='running',attempts=attempts+1,lease_owner=p_body->>'workerId',lease_token=gen_random_uuid(),
       lease_expires_at=clock_timestamp()+make_interval(secs=>(p_body->>'leaseSeconds')::integer),updated_at=clock_timestamp() where id=j.id returning * into j;
     insert into studio.studio_job_events(job_id,location_id,attempt,event,worker_id) values(j.id,j.location_id,j.attempts,'started',j.lease_owner);
     return jsonb_build_array(to_jsonb(j));
    end if;
   end if;
  end if;
  return studio.studio_character_sheet_device_command(p_token_hash,p_app,p_operation,p_body,p_estio_authorized_by,p_observed);
 end if;
 select * into j from studio.studio_jobs where id=(p_body->>'jobId')::uuid and location_id=d.location_id and device_id=d.id
   and created_by_clerk_user_id=d.created_by and execution_target='device' and kind='studio.source_details' for update;
 if not found then
  if p_operation='source_details_batch' then return 'false'::jsonb; end if;
  return studio.studio_character_sheet_device_command(p_token_hash,p_app,p_operation,p_body,p_estio_authorized_by,p_observed);
 end if;
 if j.status<>'running' or j.lease_owner is distinct from p_body->>'workerId' or j.lease_token is distinct from (p_body->>'leaseToken')::uuid
   or j.lease_expires_at<=clock_timestamp() then
  return case when p_operation='fail' then to_jsonb('lease_lost'::text) else 'false'::jsonb end;
 end if;
 if p_operation='fail' then
  return to_jsonb(studio.studio_fail_job(j.id,j.lease_owner,j.lease_token,p_body#>>'{failure,code}',left(p_body#>>'{failure,message}',300),false,null));
 end if;
 if not d.processing_enabled or not exists(select 1 from studio.studio_records where location_id=j.location_id
    and id=(j.payload->>'recordId')::uuid and kind='reference' and not archived and source_url=j.payload->>'sourceUrl') then return 'false'::jsonb; end if;
 if p_operation='extend' then return to_jsonb(studio.studio_extend_job_lease(j.id,j.lease_owner,j.lease_token,(p_body->>'leaseSeconds')::integer)); end if;
 if p_operation='complete' then
  if p_body#>'{result,sourceDetailsDone}' is distinct from 'true'::jsonb or j.result->>'outcome' is null then raise exception 'Incomplete source details' using errcode='22023'; end if;
  return to_jsonb(studio.studio_complete_job(j.id,j.lease_owner,j.lease_token,j.result));
 end if;
 snapshot:=coalesce(j.result,'{}'::jsonb);
 if p_body ? 'meta' and j.payload->>'mode' is distinct from 'comments' then snapshot:=snapshot||jsonb_build_object('meta',p_body->'meta'); end if;
 if p_body ? 'rows' then
  perform studio.studio_add_source_comments(j.id,j.location_id,(j.payload->>'recordId')::uuid,
    right(j.payload->>'url',11),p_body->'rows');
  select snapshot||jsonb_build_object(
    'comments',count(*) filter (where data->>'parentId' is null),
    'replies',count(*) filter (where data->>'parentId' is not null)) into snapshot
   from studio.studio_source_details_comments where job_id=j.id;
  if (snapshot->>'comments')::integer+(snapshot->>'replies')::integer>250 then raise exception 'Too many comments' using errcode='22023'; end if;
 end if;
 if p_body ? 'outcome' then snapshot:=snapshot||(p_body-'workerId'-'leaseToken'-'jobId'-'meta'-'rows'); end if;
 update studio.studio_jobs set result=snapshot,updated_at=clock_timestamp() where id=j.id;
 return 'true'::jsonb;
end $$;

CREATE OR REPLACE FUNCTION studio.studio_video_save_meta(p_token_hash text,p_app text,p_body jsonb,p_estio_authorized_by text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
declare d studio.studio_devices%rowtype; j studio.studio_jobs%rowtype; t studio.studio_video_transcriptions%rowtype;
begin
 select * into d from studio.studio_devices where token_hash=p_token_hash and app=p_app and revoked_at is null;
 if not found or (d.app='estio' and p_estio_authorized_by is distinct from d.created_by) then raise exception 'Device authentication failed' using errcode='42501'; end if;
 if jsonb_typeof(p_body->'meta') is distinct from 'object' or octet_length((p_body->'meta')::text)>120000 then raise exception 'Invalid source details' using errcode='22023'; end if;
 select * into j from studio.studio_jobs where id=(p_body->>'jobId')::uuid and location_id=d.location_id and device_id=d.id and kind='studio.video_transcribe' and status='running'
  and lease_owner=p_body->>'workerId' and lease_token=(p_body->>'leaseToken')::uuid and lease_expires_at>clock_timestamp() for update;
 if not found then return 'false'::jsonb; end if;
 select * into t from studio.studio_video_transcriptions where location_id=d.location_id and id=(j.payload->>'transcriptionId')::uuid and job_id=j.id for update;
 if not found then return 'false'::jsonb; end if;
 if t.record_id is not null and t.video_id is not null and jsonb_typeof(p_body#>'{meta,comments}')='array' then
  perform studio.studio_add_source_comments(j.id,j.location_id,t.record_id,t.video_id,p_body#>'{meta,comments}');
 end if;
 update studio.studio_video_transcriptions set source_meta=p_body->'meta' where id=t.id;
 return 'true'::jsonb;
end $$;
COMMIT;
