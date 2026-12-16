ALTER TABLE studio.studio_knowledge_imports ADD COLUMN confirmation_id uuid;

-- Revocation also reaches comparison jobs whose body or slide pointer moved.
-- Never skip a locked job and report success. The caller can retry the unlink.
CREATE FUNCTION studio.studio_cancel_revoked_video_jobs() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtextextended('knowledge-budget:'||NEW.location_id||':import:'||NEW.record_id,0)) THEN
    RAISE EXCEPTION 'A Library comparison is settling. Check again.' USING ERRCODE='55P03';
  END IF;
  WITH active AS MATERIALIZED (
    SELECT j.id FROM studio.studio_jobs j
    WHERE j.location_id=NEW.location_id AND j.status IN ('queued','running')
      AND (j.id IN (NEW.body_job_id,NEW.slides_job_id) OR EXISTS (
        SELECT FROM studio.studio_knowledge_agent_intakes a
        WHERE (a.location_id,a.job_id,a.source_id)=(NEW.location_id,j.id,NEW.record_id)
          AND a.source_item->>'videoDestinationId'=NEW.id::text
      ))
    ORDER BY j.id FOR UPDATE NOWAIT
  )
  UPDATE studio.studio_jobs j SET status='cancelled',lease_token=NULL,lease_owner=NULL,lease_expires_at=NULL,
    finished_at=clock_timestamp(),updated_at=clock_timestamp(),last_error_code='knowledge_source_inactive'
    FROM active WHERE j.id=active.id;
  RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION studio.studio_cancel_revoked_video_jobs() FROM PUBLIC,anon,authenticated,service_role;

CREATE TRIGGER studio_cancel_revoked_video_jobs AFTER UPDATE OF revoked_at ON studio.studio_knowledge_imports
  FOR EACH ROW WHEN (NEW.destination_id IS NOT NULL AND OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL)
  EXECUTE FUNCTION studio.studio_cancel_revoked_video_jobs();

-- Preserve earlier subject unlinks. A future confirmation must authorize each
-- destination independently, even when they share the same source registration.
UPDATE studio.studio_knowledge_imports i SET revoked_at=s.detached_at
FROM studio.studio_knowledge_subject_sources s
WHERE (i.location_id,i.subject_id,i.record_id)=(s.location_id,s.subject_id,s.library_record_id)
  AND i.destination_id IS NOT NULL AND i.revoked_at IS NULL AND s.detached_at IS NOT NULL;

CREATE OR REPLACE FUNCTION studio.studio_revoke_video_destination(p_location text,p_app text,p_actor text,p_source uuid,p_binding uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE revoked studio.studio_knowledge_imports;
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_actor,false);
  PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0));
  UPDATE studio.studio_knowledge_imports i SET revoked_at=coalesce(i.revoked_at,clock_timestamp())
    WHERE (i.location_id,i.app,i.record_id,i.id)=(p_location,p_app,p_source,p_binding)
      AND i.destination_id IS NOT NULL AND (i.actor=p_actor OR EXISTS (
        SELECT FROM studio.studio_location_members m
        WHERE (m.location_id,m.location_app,m.clerk_user_id)=(p_location,p_app,p_actor) AND m.role IN ('owner','admin')
      ))
    RETURNING * INTO revoked;
  IF NOT FOUND THEN RAISE EXCEPTION 'Destination link unavailable' USING ERRCODE='P0002'; END IF;

  UPDATE studio.studio_knowledge_subject_sources s
    SET detached_at=revoked.revoked_at,enabled=false,resume_enabled=false
    WHERE (s.location_id,s.subject_id,s.library_record_id)=(p_location,revoked.subject_id,p_source)
      AND s.kind='library_item' AND s.watch_id IS NULL AND s.detached_at IS NULL
      AND s.binned_at IS NULL AND s.retired_at IS NULL AND NOT EXISTS (
        SELECT FROM studio.studio_knowledge_imports i
        WHERE (i.location_id,i.subject_id,i.record_id)=(p_location,revoked.subject_id,p_source)
          AND i.destination_id IS NOT NULL AND i.revoked_at IS NULL
      );
END $$;

-- A confirmation can reuse the binding ID. Require the confirmation observed
-- by the caller so an old dialog cannot revoke a newly linked destination.
CREATE FUNCTION studio.studio_revoke_video_destination(p_location text,p_app text,p_actor text,p_source uuid,
  p_binding uuid,p_confirmation uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE link studio.studio_knowledge_imports;
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_actor,false);
  PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0));
  SELECT * INTO link FROM studio.studio_knowledge_imports i
    WHERE (i.location_id,i.app,i.record_id,i.id)=(p_location,p_app,p_source,p_binding)
      AND i.destination_id IS NOT NULL AND (i.actor=p_actor OR EXISTS (
        SELECT FROM studio.studio_location_members m
        WHERE (m.location_id,m.location_app,m.clerk_user_id)=(p_location,p_app,p_actor) AND m.role IN ('owner','admin')
      ));
  IF NOT FOUND THEN RAISE EXCEPTION 'Destination link unavailable' USING ERRCODE='P0002'; END IF;
  IF coalesce(link.confirmation_id,link.id) IS DISTINCT FROM p_confirmation THEN
    RAISE EXCEPTION 'Destination link changed' USING ERRCODE='40001';
  END IF;
  IF link.revoked_at IS NULL THEN
    PERFORM studio.studio_revoke_video_destination(p_location,p_app,p_actor,p_source,p_binding);
  END IF;
END $$;

REVOKE ALL ON FUNCTION studio.studio_revoke_video_destination(text,text,text,uuid,uuid),
  studio.studio_revoke_video_destination(text,text,text,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_revoke_video_destination(text,text,text,uuid,uuid,uuid) TO service_role;

DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_knowledge_library_link_impact(text,uuid,uuid)'::regprocedure);
  patched:=replace(def,'j.lease_token,j.updated_at','j.lease_token');
  patched:=replace(patched,'original.archived,jobs,citations)::text',$new$
    original.archived,jobs,citations,(SELECT jsonb_agg(jsonb_build_array(i.id,i.confirmation_id,i.destination_path,i.confirmed_mode) ORDER BY i.id)
      FROM studio.studio_knowledge_imports i
      WHERE (i.location_id,i.subject_id,i.record_id)=(p_location,p_subject,binding.library_record_id)
        AND i.destination_id IS NOT NULL AND i.revoked_at IS NULL))::text$new$);
  IF patched=def OR patched NOT LIKE '%AND i.destination_id IS NOT NULL AND i.revoked_at IS NULL%'
    THEN RAISE EXCEPTION 'Missing destination impact'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_change_knowledge_library_link(text,text,text,uuid,uuid,text,boolean)'::regprocedure);
  patched:=replace(def,'  SELECT library_record_id INTO library_id',$new$
  PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0));
  SELECT library_record_id INTO library_id$new$);
  patched:=replace(patched,'  UPDATE studio.studio_knowledge_subject_sources',$new$
  IF p_link AND EXISTS (
    SELECT FROM studio.studio_records r WHERE (r.location_id,r.id)=(p_location,library_id)
      AND studio.studio_knowledge_is_library_video(r)
  ) THEN RETURN '{"outcome":"unavailable"}'; END IF;

  UPDATE studio.studio_knowledge_subject_sources$new$);
  patched:=replace(patched,'  IF NOT p_link THEN',$new$
  IF NOT p_link THEN
    UPDATE studio.studio_knowledge_imports SET revoked_at=clock_timestamp()
      WHERE (location_id,app,subject_id,record_id)=(p_location,p_app,p_subject,library_id)
        AND destination_id IS NOT NULL AND revoked_at IS NULL;
    PERFORM FROM studio.studio_jobs j
      JOIN studio.studio_knowledge_library_link_jobs(p_location,p_subject,p_source,library_id) active_job ON j.id=active_job.id
      ORDER BY j.id FOR UPDATE OF j NOWAIT;$new$);
  IF patched=def OR patched NOT LIKE '%AND destination_id IS NOT NULL AND revoked_at IS NULL%'
    THEN RAISE EXCEPTION 'Missing subject unlink fence'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_confirm_video_destination(text,text,text,uuid,uuid,jsonb,text,uuid,text)'::regprocedure);
  patched:=replace(def,$old$    RETURN result;
  END IF;
  SELECT m.role$old$,$new$    IF EXISTS (
      SELECT FROM studio.studio_knowledge_imports existing
      WHERE (existing.location_id,existing.app,existing.record_id,existing.id::text)=
        (p_location,p_app,p_source,result->>'bindingId') AND existing.revoked_at IS NOT NULL
    ) THEN RETURN result || '{"state":"unlinked"}'::jsonb; END IF;
    RETURN result;
  END IF;
  SELECT m.role$new$);
  patched:=replace(patched,'UPDATE studio.studio_knowledge_imports SET revoked_at=NULL,confirmed_mode=p_mode',
    'UPDATE studio.studio_knowledge_imports SET revoked_at=NULL,confirmation_id=p_request,confirmed_mode=p_mode');
  patched:=replace(patched,'  IF NOT studio.studio_video_destination_current(i) THEN',$new$
  -- Only a fresh confirmation by the destination requester may restore an
  -- unlinked registration. A replay returns above without changing authority.
  IF i.actor=p_actor AND i.app=p_app THEN
    PERFORM studio.studio_knowledge_ensure_source(p_location,destination.subject_id,'library_item',r.title,
      jsonb_strip_nulls(jsonb_build_object('recordId',r.id,'url',r.source_url)),NULL,r.id);
    UPDATE studio.studio_knowledge_subject_sources SET detached_at=NULL,enabled=true,resume_enabled=false
      WHERE (location_id,subject_id,library_record_id)=(p_location,destination.subject_id,r.id)
        AND kind='library_item' AND watch_id IS NULL AND detached_at IS NOT NULL AND binned_at IS NULL AND retired_at IS NULL;
  END IF;
  IF NOT studio.studio_video_destination_current(i) THEN$new$);
  IF patched NOT LIKE '%confirmation_id=p_request%' OR patched NOT LIKE '%"state":"unlinked"%'
    OR patched NOT LIKE '%AND watch_id IS NULL AND detached_at IS NOT NULL%' THEN
    RAISE EXCEPTION 'Missing explicit Library reauthorization';
  END IF;
  EXECUTE patched;
END $migration$;

-- Register waiting destinations created before this change. Only confirmed,
-- current links qualify. Past jobs and citation records confer no authority.
SELECT studio.studio_knowledge_ensure_source(i.location_id,i.subject_id,'library_item',r.title,
  jsonb_strip_nulls(jsonb_build_object('recordId',r.id,'url',r.source_url)),NULL,r.id)
FROM studio.studio_knowledge_imports i
JOIN studio.studio_records r ON (r.location_id,r.id)=(i.location_id,i.record_id)
WHERE studio.studio_video_destination_current(i)
  AND NOT EXISTS (SELECT FROM studio.studio_knowledge_subject_sources s
    WHERE (s.location_id,s.subject_id,s.library_record_id)=(i.location_id,i.subject_id,i.record_id));

-- Use the Jobs retry path for the current video pass, including jobs stopped
-- through Jobs. A revoked, superseded or stale pass cannot be retried.
DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_member_job_action_before_recovery(text,text,text,uuid,text)'::regprocedure);
  patched:=replace(def,$old$  if p_action = 'retry' and v_job.status = 'failed' then$old$,$new$
  if p_action='retry' and v_job.payload ? 'videoDestinationId' and (
    v_job.last_error_code IS NOT DISTINCT FROM 'knowledge_source_inactive'
    OR NOT studio.studio_video_job_destination_allowed(v_job)
    OR NOT studio.studio_knowledge_video_claim_current(v_job)
    OR NOT EXISTS (SELECT FROM studio.studio_knowledge_imports i
      WHERE i.location_id=v_job.location_id AND i.id::text=v_job.payload->>'videoDestinationId'
        AND v_job.id IN (i.body_job_id,i.slides_job_id))
  ) then
    raise exception 'Video comparison is no longer current' using errcode='40001';
  end if;
  if p_action = 'retry' and (v_job.status = 'failed' or
    v_job.payload ? 'videoDestinationId' and v_job.status IN ('cancelled','dead')) then$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing current video retry check'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_video_allowance_status(studio.studio_knowledge_imports,text)'::regprocedure);
  patched:=replace(def,$old$'queued','failed','dead'$old$,$new$'queued','failed','dead','cancelled'$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing stopped video allowance status'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_video_job_allowance_status(studio.studio_jobs,text,text)'::regprocedure);
  patched:=replace(def,$old$'queued','failed','dead'$old$,$new$'queued','failed','dead','cancelled'$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing stopped job allowance status'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_authorize_video_allowance(text,text,text,uuid,uuid,text,uuid)'::regprocedure);
  patched:=replace(def,$old$'queued','failed','dead'$old$,$new$'queued','failed','dead','cancelled'$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing stopped video allowance renewal'; END IF;
  EXECUTE patched;
END $migration$;
