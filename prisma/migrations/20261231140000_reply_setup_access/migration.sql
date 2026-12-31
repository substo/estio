-- Bind the reviewed setup request to one active platform grant. Preserve the existing
-- lease, retry and cancellation paths. Never forward the grant to the companion.
DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_reply_request(text,text,text,text,uuid,text,jsonb,jsonb)'::regprocedure);
  patched:=replace(def,$old$'profile','sampleId','provider','model']$old$,
                       $new$'profile','sampleId','provider','model','access']$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing reply setup input allowlist'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_reply_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
  patched:=replace(def,$old$j.payload-ARRAY['localUserId','membership']$old$,
                       $new$j.payload-ARRAY['localUserId','membership','access']$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing reply setup device projection'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_reply_current(studio.studio_devices,jsonb,jsonb,boolean)'::regprocedure);
  patched:=replace(def,$old$AND enabled ? (p->>'operation')$old$,
    $new$AND jsonb_typeof(enabled->'operations')='array' AND enabled->'operations' ? (p->>'operation')
    AND jsonb_typeof(enabled->'adapters')='array' AND enabled->'adapters' ? (d.app||'/'||(p->>'provider'))
    AND EXISTS (SELECT FROM public.access_request a
      WHERE a.realm=d.app AND a.subject=d.created_by AND a.state='active'
        AND p->'access'=jsonb_build_array(a.id,a.version) FOR SHARE)$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing reply setup rollout check'; END IF;
  EXECUTE patched;
END $migration$;
