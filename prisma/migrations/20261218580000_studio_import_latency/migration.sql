-- A pending transcript keeps its hosted handoff queued without occupying a worker or spending retry attempts.
DO $migration$
DECLARE definition text; patched text;
BEGIN
 definition:=pg_get_functiondef('studio.studio_claim_jobs(text,integer,integer)'::regprocedure);
 patched:=replace(definition,
  $old$select id from studio.studio_jobs where execution_target='hosted' and status='queued' and run_after <= pg_catalog.clock_timestamp()$old$,
  $new$select job.id from studio.studio_jobs job where execution_target='hosted' and status='queued' and run_after <= pg_catalog.clock_timestamp()
        and case when job.kind='studio.import_knowledge' then not exists (
          select 1 from studio.studio_video_transcriptions video
          where video.id=(job.payload->>'transcriptionId')::uuid and video.location_id=job.location_id
            and video.status in ('queued','running')) else true end$new$);
 IF patched=definition THEN RAISE EXCEPTION 'Missing hosted claim filter'; END IF;
 EXECUTE patched;
END $migration$;

-- A second slot is exclusive to explicit full transcription and can overlap one bounded, non-model job.
-- The inner claim checks this after acquiring the existing device lock.
DO $migration$
DECLARE definition text; patched text;
BEGIN
 definition:=pg_get_functiondef('studio.studio_video_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
 patched:=replace(definition,
  $old$if exists(select 1 from studio.studio_jobs where device_id=d.id and status='running' and lease_expires_at>clock_timestamp()) then return '[]'::jsonb; end if;$old$,
  $new$if exists(select 1 from studio.studio_jobs where device_id=d.id and status='running' and lease_expires_at>clock_timestamp()
     and (p_body->>'ownerVideoOnly' is distinct from 'true'
       or kind not in ('studio.source_details','studio.knowledge_repository')
       or lease_owner is distinct from p_body->>'workerId')) then return '[]'::jsonb; end if;$new$);
 IF patched=definition THEN RAISE EXCEPTION 'Missing serialized video claim'; END IF;
 definition:=patched;
 patched:=replace(definition,
  $old$and kind='studio.video_transcribe' and execution_target='device' and status='queued' and run_after<=clock_timestamp() order by (jsonb_typeof(payload->'gate')='object'),created_at$old$,
  $new$and kind='studio.video_transcribe' and execution_target='device' and status='queued' and run_after<=clock_timestamp()
     and (p_body->>'ownerVideoOnly' is distinct from 'true' or (jsonb_typeof(payload->'gate') is distinct from 'object' and coalesce(payload->>'pass','full')='full'))
     order by (jsonb_typeof(payload->'gate')='object'),created_at$new$);
 IF patched=definition THEN RAISE EXCEPTION 'Missing owner video selector'; END IF;
 definition:=patched;
 patched:=replace(definition,
  $old$return studio.studio_text_device_command(p_token_hash,p_app,p_operation,p_body,p_estio_authorized_by);
 end if;

 if p_operation in$old$,
  $new$if p_body->>'ownerVideoOnly'='true' then return '[]'::jsonb; end if;
  return studio.studio_text_device_command(p_token_hash,p_app,p_operation,p_body,p_estio_authorized_by);
 end if;

 if p_operation in$new$);
 IF patched=definition THEN RAISE EXCEPTION 'Missing video claim fallthrough'; END IF;
 definition:=patched;
 patched:=replace(definition,
  $old$update studio.studio_video_transcriptions set status='running',error_code=null,error_message=null,updated_at=clock_timestamp() where job_id=j.id and status='queued';$old$,
  $new$if coalesce(j.payload->>'pass','full')='full' then
     delete from studio.studio_video_transcript_chunks c using studio.studio_video_transcriptions run
       where run.job_id=j.id and run.location_id=j.location_id and c.transcription_id=run.id and c.location_id=run.location_id;
    end if;
    update studio.studio_video_transcriptions set status='running',error_code=null,error_message=null,progress=null,updated_at=clock_timestamp() where job_id=j.id and status='queued';$new$);
 IF patched=definition THEN RAISE EXCEPTION 'Missing transcript retry boundary'; END IF;
 EXECUTE patched;
END $migration$;

DO $migration$
DECLARE definition text; patched text;
BEGIN
 definition:=pg_get_functiondef('studio.studio_priority_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
 patched:=replace(definition,
  $old$ if p_operation='claim' and jsonb_typeof(p_body)='object' and p_body->>'videoReady'='true' then$old$,
  $new$ if p_operation='claim' and p_body->>'ownerVideoOnly'='true' then
  return studio.studio_video_device_command(p_token_hash,p_app,p_operation,p_body,p_estio_authorized_by,p_observed);
 end if;
 if p_operation='claim' and jsonb_typeof(p_body)='object' and p_body->>'videoReady'='true' then$new$);
 IF patched=definition THEN RAISE EXCEPTION 'Missing priority claim'; END IF;
 EXECUTE patched;
END $migration$;
