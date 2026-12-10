-- Owner-initiated Mac video transcription (a pasted link or chosen search result) now runs ahead of background work,
-- and the Library page can show the exact steps of an import with how long each one took.
--
-- 1. The progress report keeps a trail of finished phases (phase, from, to) next to the live phase.
-- 2. A Mac that is not busy claims an interactive transcription first, before any Knowledge or other background kind.
--    Approved-channel discovery runs carry a relevance gate and stay background.

-- 1. Phase trail. The live phase keeps its shape; `trail` lists the phases that already finished, oldest first, capped at 12.
DO $migration$
DECLARE def text; patched text;
BEGIN
 def:=pg_get_functiondef('studio.studio_video_report_progress(text,text,jsonb,text)'::regprocedure);
 patched:=replace(def,$old$ update studio.studio_video_transcriptions set updated_at=clock_timestamp(),progress=jsonb_build_object('phase',ph,'percent',pct,'detail',det,'at',clock_timestamp(),
   'since',case when t.progress->>'phase'=ph then coalesce(t.progress->>'since',clock_timestamp()::text) else clock_timestamp()::text end) where id=t.id;$old$,$new$ update studio.studio_video_transcriptions set updated_at=clock_timestamp(),progress=jsonb_build_object('phase',ph,'percent',pct,'detail',det,'at',clock_timestamp(),
   'since',case when t.progress->>'phase'=ph then coalesce(t.progress->>'since',clock_timestamp()::text) else clock_timestamp()::text end,
   'trail',case when t.progress->>'phase'=ph or t.progress->>'phase' is null then coalesce(t.progress->'trail','[]'::jsonb)
     else (select coalesce(jsonb_agg(e order by ord),'[]'::jsonb) from (
       select e,ord from jsonb_array_elements(coalesce(t.progress->'trail','[]'::jsonb) || jsonb_build_array(jsonb_build_object('phase',t.progress->>'phase','from',t.progress->>'since','to',clock_timestamp()))) with ordinality x(e,ord)
       order by ord desc limit 12) last_twelve) end) where id=t.id;$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing video progress update'; END IF;
 EXECUTE patched;
END $migration$;

-- 2a. Inside the video claim, an interactive run is taken before a gated (background) one.
DO $migration$
DECLARE def text; patched text;
BEGIN
 def:=pg_get_functiondef('studio.studio_video_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
 patched:=replace(def,$old$and kind='studio.video_transcribe' and execution_target='device' and status='queued' and run_after<=clock_timestamp() order by created_at limit 1 for update skip locked;$old$,$new$and kind='studio.video_transcribe' and execution_target='device' and status='queued' and run_after<=clock_timestamp() order by (jsonb_typeof(payload->'gate')='object'),created_at limit 1 for update skip locked;$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing video claim order'; END IF;
 EXECUTE patched;
END $migration$;

-- 2b. The outermost device command. While this Mac is idle and an interactive transcription is queued for it, the claim goes
-- straight to the video claim instead of walking the Knowledge kinds first. Every other operation is unchanged.
CREATE FUNCTION studio.studio_priority_device_command(p_token_hash text, p_app text, p_operation text, p_body jsonb, p_estio_authorized_by text DEFAULT NULL::text, p_observed jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare d studio.studio_devices%rowtype;
begin
 if p_operation='claim' and jsonb_typeof(p_body)='object' and p_body->>'videoReady'='true' then
  select * into d from studio.studio_devices where token_hash=p_token_hash and app=p_app and revoked_at is null and not paused;
  if found and (d.app<>'estio' or p_estio_authorized_by is not distinct from d.created_by)
   and not exists(select 1 from studio.studio_jobs where device_id=d.id and status='running' and lease_expires_at>clock_timestamp())
   and exists(select 1 from studio.studio_jobs where location_id=d.location_id and device_id=d.id and kind='studio.video_transcribe' and execution_target='device'
     and status='queued' and run_after<=clock_timestamp() and jsonb_typeof(payload->'gate') is distinct from 'object') then
   return studio.studio_video_device_command(p_token_hash,p_app,p_operation,p_body,p_estio_authorized_by,p_observed);
  end if;
 end if;
 return studio.studio_knowledge_agent_device_command(p_token_hash,p_app,p_operation,p_body,p_estio_authorized_by,p_observed);
end $function$;

REVOKE ALL ON FUNCTION studio.studio_priority_device_command(text,text,text,jsonb,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.studio_priority_device_command(text,text,text,jsonb,text,jsonb) TO service_role;
