-- A summary request is converted into a job by the Library claim handler.
-- The idle fast path must admit it even when the jobs table has no work.
DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_priority_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
  patched:=replace(def,
    $old$   and not exists (select 1 from studio.studio_jobs where device_id=d.id and status='running' and lease_expires_at<=statement_timestamp()) then$old$,
    $new$   and not exists (select 1 from studio.studio_jobs where device_id=d.id and status='running' and lease_expires_at<=statement_timestamp())
   and not (
     p_body->>'summaryReady' IS NOT DISTINCT FROM 'true'
     and not d.paused and d.processing_enabled and 'studio.library_summary'=any(d.allowed_kinds)
     and d.desired_config#>>'{features,text}' IS NOT DISTINCT FROM 'true'
     and p_body->>'ownerVideoOnly' IS DISTINCT FROM 'true'
     and p_body->>'importKnowledgeOnly' IS DISTINCT FROM 'true'
     and exists (
       select 1 from studio.studio_library_summary_requests q
       join studio.studio_records r on (r.location_id,r.id)=(q.location_id,q.record_id)
       where q.location_id=d.location_id and q.actor_app=d.app and q.actor_id=d.created_by and q.job_id is null
         and (q.record_version=r.version or r.payload->>'summaryStatus'='waiting_for_device')
     )
   ) then$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing idle device claim guard'; END IF;
  EXECUTE patched;
END $migration$;
