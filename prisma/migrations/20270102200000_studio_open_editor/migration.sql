BEGIN;

-- Open on the Mac that kept the latest edit. A second paired Mac can be
-- newer or have a fully configured agent without having this project.
CREATE OR REPLACE FUNCTION studio.studio_request_open_editor(p_location_id text,p_actor_app text,p_clerk_user_id text,p_record_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 d studio.studio_devices%rowtype;
 j studio.studio_jobs%rowtype;
 kept studio.studio_jobs%rowtype;
BEGIN
 PERFORM studio.studio_lock_location_member(p_location_id,p_actor_app,p_clerk_user_id);
 PERFORM studio.studio_lock_ai_manager(p_location_id,p_actor_app,p_clerk_user_id);
 PERFORM 1 FROM studio.studio_records WHERE location_id=p_location_id AND id=p_record_id AND kind='content' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Content not found' USING errcode='VE001'; END IF;
 SELECT * INTO kept FROM studio.studio_jobs
 WHERE location_id=p_location_id AND kind IN ('studio.video_assemble','studio.video_edit')
   AND payload->>'recordId'=p_record_id::text AND status='succeeded'
 ORDER BY finished_at DESC NULLS LAST, created_at DESC, id LIMIT 1;
 IF NOT FOUND OR kept.result#>>'{assembly,projectKept}' IS DISTINCT FROM 'true' THEN
   RAISE EXCEPTION 'No kept edit' USING errcode='VE003';
 END IF;
 SELECT * INTO d FROM studio.studio_devices WHERE id=kept.device_id AND location_id=p_location_id
   AND app=p_actor_app AND created_by=p_clerk_user_id AND revoked_at IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'No paired Mac for this project' USING errcode='VE011'; END IF;
 IF NOT d.processing_enabled THEN RAISE EXCEPTION 'Processing off' USING errcode='VE012'; END IF;
 IF NOT ('studio.open_editor'=ANY(d.allowed_kinds)) OR (d.report->'handlers' ? 'studio.open_editor') IS NOT TRUE THEN
   RAISE EXCEPTION 'No editor handler' USING errcode='VE014';
 END IF;
 -- Older companions require the complete assembly toolchain.
 IF d.report#>>'{videoAssembly,editorReady}' IS DISTINCT FROM 'true' AND d.report#>>'{videoAssembly,ready}' IS DISTINCT FROM 'true' THEN
   RAISE EXCEPTION 'Editor unavailable' USING errcode='VE015';
 END IF;
 SELECT * INTO j FROM studio.studio_jobs WHERE location_id=p_location_id AND device_id=d.id AND created_by_clerk_user_id=p_clerk_user_id
   AND kind='studio.open_editor' AND payload->>'recordId'=p_record_id::text AND status IN ('queued','running') LIMIT 1;
 IF FOUND THEN RETURN jsonb_build_object('jobId',j.id,'reused',true); END IF;
 j:=studio.studio_enqueue_job(p_location_id,'studio.open_editor',jsonb_build_object('recordId',p_record_id),'vopen:'||p_record_id::text||':'||gen_random_uuid()::text,p_clerk_user_id,1);
 UPDATE studio.studio_jobs SET execution_target='device', device_id=d.id WHERE id=j.id;
 RETURN jsonb_build_object('jobId',j.id,'reused',false);
END $$;

-- The consumer wrapper delegates leasing to this function. Preserve its
-- existing permission, expiry, export and completion checks. Narrow the
-- claimable kinds only after expired leases for all three have been handled.
DO $migration$
DECLARE
 def text := pg_get_functiondef('studio.studio_assembly_device_before_consumers(text,text,text,jsonb,text,jsonb)'::regprocedure);
 old_gate text := $old$if not d.paused and d.processing_enabled and p_body->>'assembleReady'='true' then$old$;
 new_gate text := $new$if p_body->>'assembleReady' is distinct from 'true' then
    kinds := ARRAY['studio.open_editor'];
  end if;
  if not d.paused and d.processing_enabled and (p_body->>'assembleReady'='true' or p_body->>'editorReady'='true') then$new$;
BEGIN
 IF position(old_gate IN def)=0 THEN RAISE EXCEPTION 'Unexpected video claim gate'; END IF;
 EXECUTE replace(def,old_gate,new_gate);
END $migration$;

COMMIT;
