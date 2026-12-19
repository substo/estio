BEGIN;

-- Old claim clients omit these flags. Saved-transcript correction never fetches YouTube.
CREATE FUNCTION studio.studio_video_pacing_ready(p_payload jsonb,p_body jsonb,p_report jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT CASE
  WHEN p_payload->>'correctionOnly'='true' THEN true
  ELSE coalesce((CASE
   WHEN jsonb_typeof(p_payload->'gate')='object' OR p_payload->>'origin'='paste' THEN p_body->>'backgroundAutomationReady'
   ELSE p_body->>'videoMediaReady'
  END)='true', p_report#>>'{automation,protocol}' IS DISTINCT FROM '2')
 END
$$;
REVOKE ALL ON FUNCTION studio.studio_video_pacing_ready(jsonb,jsonb,jsonb) FROM PUBLIC;

DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_request_source_details(text,text,text,uuid,text,text,uuid,text)'::regprocedure);
  -- The Library always passes an explicit mode. Knowledge watches use the existing
  -- seven-argument call and still run the details extractor.
  patched:=replace(def,$old$p_mode text DEFAULT 'details'::text$old$,$new$p_mode text DEFAULT 'background'::text$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing source-details default mode'; END IF;
  def:=patched;
  patched:=replace(def,$old$declare d studio.studio_devices%rowtype; j studio.studio_jobs%rowtype;
begin
 if p_mode is null or p_mode not in ('details','comments') then raise exception 'Invalid mode' using errcode='22023'; end if;$old$,
    $new$declare d studio.studio_devices%rowtype; j studio.studio_jobs%rowtype; bucket text;
begin
 if p_mode is null or p_mode not in ('details','comments','background') then raise exception 'Invalid mode' using errcode='22023'; end if;
 bucket:=case p_mode when 'comments' then 'comments' when 'background' then 'background' else 'media' end;
 if p_mode='background' then p_mode:='details'; end if;$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing source-details mode validation'; END IF;
  def:=patched;
  patched:=replace(def,$old$'url',p_url,'mode',p_mode),$old$,
    $new$'url',p_url,'mode',p_mode,'automationBucket',bucket),$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing source-details enqueue path'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_source_details_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
  patched:=replace(def,$old$and coalesce(case when x.payload->>'mode'='comments' then p_body->>'sourceCommentsReady' else p_body->>'sourceMetadataReady' end,'true')='true'$old$,
    $new$and coalesce(case when x.payload->>'automationBucket'='background' then coalesce(p_body->>'backgroundAutomationReady',
          case when d.report#>>'{automation,protocol}' is distinct from '2' then p_body->>'sourceMetadataReady' end)
          when x.payload->>'mode'='comments' and (x.payload->>'automationBucket'='comments'
          or starts_with(x.idempotency_key,'source-details:'||(x.payload->>'recordId')||':'))
          then p_body->>'sourceCommentsReady' else p_body->>'sourceMetadataReady' end,
          case when d.report#>>'{automation,protocol}'='2' then 'false' else 'true' end)='true'$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing source-details pacing predicate'; END IF;
  def:=patched;
  patched:=replace(def,$old$d.report#>>'{automation,protocol}'='1' then$old$,
    $new$d.report#>>'{automation,protocol}' in ('1','2') then$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing source-details lease deferral'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_video_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
  patched:=replace(def,$old$and kind='studio.video_transcribe' and execution_target='device' and status='queued' and run_after<=clock_timestamp()$old$,
    $new$and kind='studio.video_transcribe' and execution_target='device' and status='queued' and run_after<=clock_timestamp()
     and studio.studio_video_pacing_ready(payload,p_body,d.report)$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing video claim predicate'; END IF;
  -- Older owner-video clients could overlap a source fetch. A repository read is outside this guard.
  def:=replace(patched,$old$or kind not in ('studio.source_details','studio.knowledge_repository')$old$,
    $new$or kind<>'studio.knowledge_repository'$new$);
  IF def=patched THEN RAISE EXCEPTION 'Missing owner-video overlap predicate'; END IF;
  patched:=replace(def,$old$  if p_operation='fail' then
   -- Waits that happen before any media work$old$,
    $new$  if p_operation='fail' then
   if d.report#>>'{automation,protocol}'='2' and p_body#>>'{failure,code}' in (
     'automation_hourly_limit','automation_minimum_spacing','automation_rate_limit','automation_verification',
     'automation_storage','automation_busy','automation_interrupted') then
    update studio.studio_jobs set status='queued',attempts=greatest(attempts-1,0),
      lease_owner=null,lease_token=gen_random_uuid(),lease_expires_at=null,finished_at=null,updated_at=clock_timestamp(),
      last_error_code=null,last_error_message=null,run_after=clock_timestamp()+interval '5 seconds'
      where id=j.id;
    update studio.studio_video_transcriptions set status='queued',error_code=null,error_message=null,
      updated_at=clock_timestamp(),completed_at=null,progress=null where location_id=t.location_id and id=t.id;
    insert into studio.studio_job_events(job_id,location_id,attempt,event,worker_id,error_code)
      values(j.id,j.location_id,j.attempts,'requeued',j.lease_owner,p_body#>>'{failure,code}');
    return to_jsonb('deferred'::text);
   end if;
   -- Waits that happen before any media work$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing video lease deferral'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_priority_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
  patched:=replace(def,$old$and status='queued' and run_after<=clock_timestamp() and jsonb_typeof(payload->'gate') is distinct from 'object'$old$,
    $new$and status='queued' and run_after<=clock_timestamp() and jsonb_typeof(payload->'gate') is distinct from 'object'
     and studio.studio_video_pacing_ready(payload,p_body,d.report)$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing interactive video claim predicate'; END IF;
  EXECUTE patched;
END $migration$;

COMMIT;
