BEGIN;

-- The drawing device can report bounded progress only for a shot in its currently leased job.
CREATE FUNCTION studio.studio_report_storyboard_progress(p_token_hash text,p_app text,p_body jsonb,p_estio_authorized_by text DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d studio.studio_devices%rowtype; j studio.studio_jobs%rowtype; p jsonb; shots jsonb;
  beat text:=p_body->>'beat'; phase text:=p_body->>'phase'; elapsed integer;
BEGIN
  SELECT * INTO d FROM studio.studio_devices WHERE token_hash=p_token_hash AND app=p_app AND revoked_at IS NULL;
  IF NOT FOUND OR (d.app='estio' AND p_estio_authorized_by IS DISTINCT FROM d.created_by) THEN
    RAISE EXCEPTION 'Device authentication failed' USING ERRCODE='42501';
  END IF;
  IF beat IS NULL OR beat !~ '^([1-9]|[1-3][0-9]|40)$' OR phase IS NULL OR phase NOT IN ('drawing','ready','failed')
    OR coalesce(p_body->>'elapsedMs','') !~ '^[0-9]{1,7}$' THEN RAISE EXCEPTION 'Invalid drawing progress' USING ERRCODE='22023'; END IF;
  elapsed:=least((p_body->>'elapsedMs')::integer,3600000);
  SELECT * INTO j FROM studio.studio_jobs
    WHERE id=(p_body->>'jobId')::uuid AND location_id=d.location_id AND device_id=d.id AND created_by_clerk_user_id=d.created_by
    AND kind='studio.character_sheet' AND execution_target='device' AND payload->>'sheet'='storyboard'
    AND status='running' AND lease_owner=p_body->>'workerId' AND lease_token=(p_body->>'leaseToken')::uuid
    AND lease_expires_at>clock_timestamp() FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(j.payload->'beats') b WHERE b->>'n'=beat) THEN RETURN false; END IF;
  p:=CASE WHEN j.result#>>'{storyboardProgress,attempt}'=j.attempts::text THEN j.result->'storyboardProgress' ELSE '{}'::jsonb END;
  shots:=coalesce(p->'shots','{}'::jsonb);
  IF shots#>>ARRAY[beat,'phase'] IN ('ready','failed') THEN RETURN true; END IF;
  IF phase='drawing' AND shots ? beat THEN RETURN true; END IF;
  shots:=jsonb_set(shots,ARRAY[beat],jsonb_build_object('phase',phase,'at',clock_timestamp(),'elapsedMs',elapsed),true);
  UPDATE studio.studio_jobs SET result=coalesce(result,'{}'::jsonb)||jsonb_build_object('storyboardProgress',
    jsonb_build_object('attempt',j.attempts,'shots',shots)) WHERE id=j.id;
  RETURN true;
END $$;

CREATE FUNCTION studio.studio_keep_storyboard_progress() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  NEW.result:=coalesce(NEW.result,'{}'::jsonb)||jsonb_build_object('storyboardProgress',OLD.result->'storyboardProgress');
  RETURN NEW;
END $$;
CREATE TRIGGER studio_storyboard_complete_progress BEFORE UPDATE OF status ON studio.studio_jobs FOR EACH ROW
  WHEN (OLD.status='running' AND NEW.status='succeeded' AND OLD.kind='studio.character_sheet'
    AND OLD.payload->>'sheet'='storyboard' AND OLD.result ? 'storyboardProgress')
  EXECUTE FUNCTION studio.studio_keep_storyboard_progress();

CREATE OR REPLACE FUNCTION studio.studio_storyboard_for(p_location_id text,p_clerk_user_id text,p_record_id uuid) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object(
  'latest',(SELECT jsonb_build_object('jobId',x.id,'status',x.status,
    'error',CASE WHEN x.status='failed' AND x.last_error_code='worker_lease_expired'
      THEN 'The Mac stopped checking in with Studio during this drawing. Reconnect it, then redraw any missing previews.'
      WHEN x.status IN ('failed','cancelled') THEN left(coalesce(x.last_error_message,''),300) END,
    'createdAt',x.created_at,'finishedAt',x.finished_at,'leaseExpiresAt',x.lease_expires_at,
    'startedAt',(SELECT max(e.at) FROM studio.studio_job_events e WHERE e.job_id=x.id AND e.event='started'),
    'macName',d.name,'macSeenAt',d.seen_at,'macPaused',coalesce(d.paused OR NOT d.processing_enabled,false),'files',x.result->'files',
    'shots',CASE WHEN x.result#>>'{storyboardProgress,attempt}'=x.attempts::text THEN x.result#>'{storyboardProgress,shots}' END,
    'beats',(SELECT jsonb_agg(jsonb_build_object('n',(b->>'n')::integer,'h',b->>'h') ORDER BY i) FROM jsonb_array_elements(x.payload->'beats') WITH ORDINALITY AS b(b,i)))
    FROM studio.studio_jobs x LEFT JOIN studio.studio_devices d ON d.id=x.device_id AND d.location_id=x.location_id
    WHERE x.location_id=p_location_id AND x.kind='studio.character_sheet' AND x.payload->>'sheet'='storyboard'
      AND x.payload->>'recordId'=p_record_id::text AND x.created_by_clerk_user_id=p_clerk_user_id ORDER BY x.created_at DESC,x.id DESC LIMIT 1),
  'ready',coalesce((SELECT jsonb_agg(jsonb_build_object('jobId',y.id,'files',CASE WHEN y.status='succeeded' THEN y.result->'files' ELSE
       (SELECT jsonb_agg('frame-'||entry.key||'.png') FROM jsonb_each(y.result#>'{storyboardProgress,shots}') entry
        WHERE entry.value->>'phase'='ready') END,'beats',y.payload->'beats','finishedAt',y.finished_at) ORDER BY y.finished_at DESC)
    FROM (SELECT * FROM studio.studio_jobs x WHERE x.location_id=p_location_id AND x.kind='studio.character_sheet'
      AND x.payload->>'sheet'='storyboard' AND x.payload->>'recordId'=p_record_id::text AND x.created_by_clerk_user_id=p_clerk_user_id
      AND (x.status='succeeded' OR (x.status='failed' AND x.result#>>'{storyboardProgress,attempt}'=x.attempts::text
        AND jsonb_path_exists(x.result,'$.storyboardProgress.shots.* ? (@.phase == "ready")')))
      ORDER BY x.finished_at DESC LIMIT 12) y),'[]'::jsonb));
$$;

REVOKE ALL ON FUNCTION studio.studio_report_storyboard_progress(text,text,jsonb,text),studio.studio_keep_storyboard_progress() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.studio_report_storyboard_progress(text,text,jsonb,text) TO service_role;
COMMIT;
