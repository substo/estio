BEGIN;

-- Preserve the existing source checks, row locks, completion, and batch writes.
-- The optional readiness flags are computed on the Mac at claim time.
DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_source_details_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
  patched:=replace(def,
    $old$and x.status='queued' and x.run_after<=clock_timestamp()$old$,
    $new$and x.status='queued' and x.run_after<=clock_timestamp()
        and coalesce(case when x.payload->>'mode'='comments' then p_body->>'sourceCommentsReady' else p_body->>'sourceMetadataReady' end,'true')='true'$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing source details admission'; END IF;
  def:=patched;

  -- A hold discovered after a claim releases that lease and restores its attempt.
  -- A short server-side delay also prevents immediate reclaim after a lost reply.
  -- The Mac reevaluates the exact eligibility at claim time with the current settings.
  patched:=replace(def,
    $old$ if p_operation='fail' then
  return to_jsonb(studio.studio_fail_job(j.id,j.lease_owner,j.lease_token,p_body#>>'{failure,code}',left(p_body#>>'{failure,message}',300),false,null));
 end if;$old$,
    $new$ if p_operation='fail' then
  if p_body#>>'{failure,code}' in ('local_policy','automation_hourly_limit','automation_minimum_spacing','automation_rate_limit',
     'automation_verification','automation_storage','automation_busy','automation_interrupted') and d.report#>>'{automation,protocol}'='1' then
   update studio.studio_jobs set status='queued',attempts=greatest(attempts-1,0),
     lease_owner=null,lease_token=gen_random_uuid(),lease_expires_at=null,finished_at=null,updated_at=clock_timestamp(),
     last_error_code=null,last_error_message=null,run_after=clock_timestamp()+interval '5 seconds'
     where id=j.id;
   insert into studio.studio_job_events(job_id,location_id,attempt,event,worker_id,error_code)
     values(j.id,j.location_id,j.attempts,'requeued',j.lease_owner,p_body#>>'{failure,code}');
   return to_jsonb('deferred'::text);
  end if;
  return to_jsonb(studio.studio_fail_job(j.id,j.lease_owner,j.lease_token,p_body#>>'{failure,code}',left(p_body#>>'{failure,message}',300),false,null));
 end if;$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing source details lease failure'; END IF;
  EXECUTE patched;
END $migration$;

COMMIT;
