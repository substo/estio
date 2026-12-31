-- Explicit subscription requests use the Studio queue but have their own single-use lease.
-- Generic claims cannot take these jobs (no allowed kind, infinite run_after), even on an older server.
CREATE FUNCTION studio.studio_reply_job_guard() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF (NEW.status='queued' AND OLD.status<>'queued') OR NEW.attempts>1 OR NEW.max_attempts<>1 THEN
    RAISE EXCEPTION 'A reply setup request cannot be retried' USING ERRCODE='22023';
  END IF;
  IF NEW.status IN ('failed','cancelled','succeeded') THEN NEW.payload:=NEW.payload-'profile'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER studio_reply_job_guard BEFORE UPDATE ON studio.studio_jobs
 FOR EACH ROW WHEN (OLD.kind='studio.reply_setup') EXECUTE FUNCTION studio.studio_reply_job_guard();

-- Check the CRM identity as well as Studio authority in both editions, including Estio.
CREATE FUNCTION studio.studio_reply_admin(p_location text,p_app text,p_user text,p_local_user text)
RETURNS boolean LANGUAGE sql SET search_path='' AS $$
  SELECT EXISTS (SELECT FROM studio.studio_location_members m
    JOIN public."User" u ON u."clerkId"=m.clerk_user_id AND u."authRealm"::text=m.location_app
    WHERE (m.location_id,m.location_app,m.clerk_user_id,u.id)=(p_location,p_app,p_user,p_local_user)
      AND m.role IN ('owner','admin') FOR SHARE)
$$;

CREATE FUNCTION studio.studio_reply_current(d studio.studio_devices,p jsonb,enabled jsonb,dispatch boolean)
RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
DECLARE versions jsonb;
BEGIN
  IF (d.id=(p->>'deviceId')::uuid AND d.app=p->>'app' AND d.revoked_at IS NULL AND d.processing_enabled AND NOT d.paused
    AND d.config_version>0 AND d.config_version=d.applied_config_version AND d.config_status='applied'
    AND d.config_version=(p->>'configVersion')::int AND 'studio.text_run'=ANY(d.allowed_kinds)
    AND d.desired_config#>>'{features,text}'='true' AND d.desired_config->>'textProvider' IN ('codex','claude')
    AND d.report @> '{"replySetupVersion":1,"textRouteVersion":1,"nativeSubscriptionVersion":1,"handlers":["studio.text_run","studio.reply_setup"]}'
    AND p->>'promptVersion'='conversations.setup.v1' AND p->'consent'='true'::jsonb
    AND p->>'operation' IN ('style','rehearsal') AND enabled ? (p->>'operation')
    AND p->>'provider' IN ('codex','claude') AND ('device_'||(p->>'provider'))=ANY(studio.studio_location_ai_chain(d.location_id))
    AND (p->>'expiresAt')::timestamptz>clock_timestamp()) IS NOT TRUE THEN RETURN false; END IF;
  -- A role removed and later restored is a different authorization, even if the same person is an admin again.
  IF NOT EXISTS (SELECT FROM studio.studio_location_members m
    WHERE (m.location_id,m.location_app,m.clerk_user_id)=(d.location_id,d.app,d.created_by)
      AND m.role IN ('owner','admin') AND p->'membership'=jsonb_build_array(m.id,extract(epoch from m.updated_at))) THEN
    RETURN false;
  END IF;
  SELECT jsonb_object_agg(domain,version) INTO versions FROM (
    SELECT domain,version FROM public.settings_documents WHERE scope_type::text='LOCATION' AND scope_id=d.location_id
      AND domain IN ('location.business','location.replies','location.ai') ORDER BY domain FOR SHARE
  ) v;
  IF coalesce(versions->'location.business','0') IS DISTINCT FROM p->'profileVersion'
    OR coalesce(versions->'location.replies','0') IS DISTINCT FROM p->'rulesVersion'
    OR coalesce(versions->'location.ai','0') IS DISTINCT FROM p->'routingVersion' THEN RETURN false; END IF;
  IF dispatch THEN
    RETURN EXISTS (SELECT FROM studio.studio_pick_text_device(d.location_id,d.app,d.created_by,
      'reply_device_'||(p->>'operation'),'{}','{}',p->>'provider',d.id) chosen WHERE chosen.id=d.id);
  END IF;
  RETURN true;
END $$;

CREATE FUNCTION studio.studio_reply_request(p_location text,p_app text,p_user text,p_local_user text,
 p_request uuid,p_action text,p_payload jsonb,p_enabled jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j studio.studio_jobs; d studio.studio_devices; k text:='reply-setup:'||p_request; stamp timestamptz:=clock_timestamp();
BEGIN
  PERFORM studio.studio_lock_ai_manager(p_location,p_app,p_user);
  IF p_request IS NULL OR NOT studio.studio_reply_admin(p_location,p_app,p_user,p_local_user)
    OR p_action NOT IN ('enqueue','read','cancel') THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO j FROM studio.studio_jobs WHERE location_id=p_location AND idempotency_key=k;
  IF j.id IS NOT NULL AND (j.kind<>'studio.reply_setup' OR j.created_by_clerk_user_id IS DISTINCT FROM p_user
      OR j.payload->>'app' IS DISTINCT FROM p_app OR j.payload->>'localUserId' IS DISTINCT FROM p_local_user)
    THEN RAISE insufficient_privilege; END IF;
  -- Cancel can beat Start during a reconnect. Reserve its idempotency key under the same Location lock.
  -- This terminal receipt has no device, routing information, input or executable lease.
  IF j.id IS NULL AND p_action='cancel' THEN
    INSERT INTO studio.studio_jobs(location_id,kind,idempotency_key,created_by_clerk_user_id,payload,status,finished_at,max_attempts)
      VALUES(p_location,'studio.reply_setup',k,p_user,jsonb_build_object('app',p_app,'localUserId',p_local_user),'cancelled',stamp,1);
    RETURN '{"status":"cancelled"}';
  END IF;
  IF j.status='cancelled' THEN RETURN '{"status":"cancelled"}'; END IF;
  IF j.id IS NULL AND p_action<>'enqueue' THEN RETURN '{"status":"unknown"}'; END IF;
  SELECT * INTO d FROM studio.studio_devices WHERE id=coalesce(j.device_id,(p_payload->>'deviceId')::uuid)
    AND location_id=p_location AND app=p_app AND created_by=p_user FOR UPDATE;
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  IF j.id IS NULL THEN
    IF p_payload->>'requestId' IS DISTINCT FROM p_request::text OR p_payload->>'app' IS DISTINCT FROM p_app
      OR jsonb_typeof(p_payload->'profile') IS DISTINCT FROM 'object'
      OR (p_payload->'profile')-ARRAY['business','audience','tone','savedStyle']::text[] <> '{}'::jsonb
      OR p_payload-ARRAY['requestId','operation','consent','promptVersion','app','deviceId','configVersion','profileVersion',
        'rulesVersion','routingVersion','profile','sampleId','provider','model']::text[] <> '{}'::jsonb
      THEN RAISE invalid_parameter_value; END IF;
    SELECT p_payload||jsonb_build_object('localUserId',p_local_user,'expiresAt',stamp+interval '4 minutes',
      'membership',jsonb_build_array(m.id,extract(epoch from m.updated_at))) INTO STRICT p_payload
    FROM studio.studio_location_members m WHERE (m.location_id,m.location_app,m.clerk_user_id)=(p_location,p_app,p_user);
    IF NOT studio.studio_reply_current(d,p_payload,p_enabled,true) THEN RETURN '{"status":"failed"}'; END IF;
    UPDATE studio.studio_jobs SET status='failed',finished_at=stamp,lease_owner=NULL,lease_token=NULL,lease_expires_at=NULL
      WHERE kind='studio.reply_setup' AND device_id=d.id AND status IN ('queued','running')
        AND ((payload->>'expiresAt')::timestamptz<=stamp OR lease_expires_at<=stamp);
    IF EXISTS (SELECT FROM studio.studio_jobs WHERE device_id=d.id AND
      (status='running' AND lease_expires_at>stamp OR kind='studio.reply_setup' AND status='queued')) THEN
      RETURN '{"status":"failed","reason":"reply_unavailable"}';
    END IF;
    INSERT INTO studio.studio_jobs(location_id,kind,payload,idempotency_key,created_by_clerk_user_id,
      max_attempts,execution_target,device_id,run_after)
    VALUES(p_location,'studio.reply_setup',p_payload,k,p_user,1,'device',d.id,'infinity') RETURNING * INTO j;
  ELSE
    SELECT * INTO STRICT j FROM studio.studio_jobs WHERE id=j.id FOR UPDATE;
    IF p_action='enqueue' AND j.payload-ARRAY['expiresAt','localUserId','profile','membership']::text[] IS DISTINCT FROM p_payload-'profile'
      THEN RAISE invalid_parameter_value; END IF;
  END IF;
  IF j.status IN ('queued','running') AND (p_action='cancel' OR NOT studio.studio_reply_current(d,j.payload,p_enabled,false)
      OR j.lease_expires_at<=clock_timestamp()) THEN
    UPDATE studio.studio_jobs SET status=CASE WHEN p_action='cancel' THEN 'cancelled' ELSE 'failed' END,
      finished_at=clock_timestamp(),lease_token=NULL,lease_owner=NULL,lease_expires_at=NULL WHERE id=j.id RETURNING * INTO j;
  END IF;
  IF j.status='succeeded' AND NOT studio.studio_reply_current(d,j.payload,p_enabled,false) THEN RETURN '{"status":"failed"}'; END IF;
  IF j.status='failed' AND j.attempts>0 AND j.last_error_code IS DISTINCT FROM 'reply_unavailable' THEN RETURN '{"status":"unknown"}'; END IF;
  RETURN jsonb_build_object('status',j.status,'reason',j.last_error_code,'result',j.result);
END $$;

CREATE FUNCTION studio.studio_reply_device_command(p_token_hash text,p_app text,p_operation text,p_body jsonb,
 p_estio_authorized_by text,p_enabled jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d studio.studio_devices; j studio.studio_jobs; worker text:=p_body->>'workerId'; r jsonb:=p_body->'result';
  scheduled jsonb; lost jsonb:=CASE WHEN p_operation='fail' THEN '"lease_lost"'::jsonb ELSE 'false'::jsonb END;
BEGIN
  IF p_body->'replySetupVersion' IS DISTINCT FROM '1'::jsonb OR worker IS NULL OR worker !~ '^[A-Za-z0-9:._-]{1,100}$'
    OR p_operation NOT IN ('claim_scheduled','extend','complete','fail') THEN RAISE invalid_parameter_value; END IF;
  IF p_operation='claim_scheduled' THEN
    -- Preserve the existing queue priorities and resource lock. Use only a free normal slot.
    scheduled:=studio.studio_claim_scheduled_device(p_token_hash,p_app,p_body,p_estio_authorized_by,NULL);
    IF scheduled->'maintenanceAllowed' IS DISTINCT FROM 'true'::jsonb OR scheduled->'jobs' IS DISTINCT FROM '[]'::jsonb
      OR p_body->>'resourceMode' IS DISTINCT FROM 'normal' OR p_body->'textReady' IS DISTINCT FROM 'true'::jsonb
      THEN RETURN scheduled; END IF;
  END IF;
  SELECT * INTO d FROM studio.studio_devices WHERE token_hash=p_token_hash AND app=p_app AND revoked_at IS NULL;
  IF NOT FOUND OR (p_app='estio' AND d.created_by IS DISTINCT FROM p_estio_authorized_by) THEN RAISE insufficient_privilege; END IF;
  BEGIN
    PERFORM studio.studio_lock_ai_manager(d.location_id,d.app,d.created_by);
  EXCEPTION WHEN insufficient_privilege THEN
    -- A revoked manager cannot recover an old lease by regaining access later.
    IF p_operation='claim_scheduled' THEN RAISE; END IF;
    UPDATE studio.studio_jobs SET status='failed',finished_at=clock_timestamp(),lease_token=NULL,lease_owner=NULL,lease_expires_at=NULL
      WHERE id=(p_body->>'jobId')::uuid AND kind='studio.reply_setup' AND location_id=d.location_id AND device_id=d.id
        AND created_by_clerk_user_id=d.created_by AND status='running' AND lease_owner=worker AND lease_token=(p_body->>'leaseToken')::uuid;
    RETURN lost;
  END;
  SELECT * INTO d FROM studio.studio_devices WHERE id=d.id AND token_hash=p_token_hash AND app=p_app AND revoked_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  IF p_operation='claim_scheduled' THEN
    SELECT * INTO j FROM studio.studio_jobs WHERE kind='studio.reply_setup' AND device_id=d.id AND location_id=d.location_id
      AND created_by_clerk_user_id=d.created_by AND status='queued' AND attempts=0 AND max_attempts=1
      ORDER BY created_at LIMIT 1 FOR UPDATE;
    IF NOT FOUND THEN RETURN scheduled; END IF;
    IF NOT studio.studio_reply_admin(d.location_id,d.app,d.created_by,j.payload->>'localUserId')
       OR NOT studio.studio_reply_current(d,j.payload,p_enabled,true) THEN
      UPDATE studio.studio_jobs SET status='failed',finished_at=clock_timestamp() WHERE id=j.id;
      RETURN scheduled;
    END IF;
    UPDATE studio.studio_jobs SET status='running',attempts=1,lease_owner=worker,lease_token=gen_random_uuid(),
      lease_expires_at=least(clock_timestamp()+make_interval(secs=>(p_body->>'leaseSeconds')::int),(payload->>'expiresAt')::timestamptz)
      WHERE id=j.id RETURNING * INTO j;
    RETURN jsonb_build_object('maintenanceAllowed',false,'jobs',jsonb_build_array(jsonb_build_object(
      'id',j.id,'kind',j.kind,'location_id',j.location_id,'device_id',j.device_id,'created_by_clerk_user_id',j.created_by_clerk_user_id,
      'payload',j.payload-ARRAY['localUserId','membership']::text[],'lease_expires_at',j.lease_expires_at,'lease_token',j.lease_token,'attempts',1,'max_attempts',1)));
  END IF;

  SELECT * INTO j FROM studio.studio_jobs WHERE id=(p_body->>'jobId')::uuid AND kind='studio.reply_setup'
    AND location_id=d.location_id AND device_id=d.id AND created_by_clerk_user_id=d.created_by
    AND status='running' AND lease_owner=worker AND lease_token=(p_body->>'leaseToken')::uuid FOR UPDATE;
  IF NOT FOUND THEN RETURN lost; END IF;
  IF j.lease_expires_at<=clock_timestamp() OR NOT studio.studio_reply_admin(d.location_id,d.app,d.created_by,j.payload->>'localUserId')
    OR NOT studio.studio_reply_current(d,j.payload,p_enabled,false) THEN
    UPDATE studio.studio_jobs SET status='failed',finished_at=clock_timestamp(),lease_token=NULL,lease_owner=NULL,lease_expires_at=NULL WHERE id=j.id;
    RETURN lost;
  END IF;
  IF p_operation='extend' THEN
    IF coalesce((p_body->>'leaseSeconds')::int,0) NOT BETWEEN 10 AND 3600 THEN RAISE invalid_parameter_value; END IF;
    UPDATE studio.studio_jobs SET lease_expires_at=least(clock_timestamp()+make_interval(secs=>(p_body->>'leaseSeconds')::int),
      (payload->>'expiresAt')::timestamptz) WHERE id=j.id;
    RETURN 'true';
  END IF;
  IF p_operation='fail' THEN
    UPDATE studio.studio_jobs SET status='failed',finished_at=clock_timestamp(),lease_token=NULL,lease_owner=NULL,lease_expires_at=NULL,
      last_error_code=CASE WHEN p_body#>>'{failure,code}'='reply_unavailable' THEN 'reply_unavailable' ELSE 'reply_outcome_unknown' END
      WHERE id=j.id;
    RETURN '"failed"';
  END IF;
  -- The HTTP boundary validates the complete structured result. Fence its identity again under the lease lock.
  IF r->'replySetupVersion' IS DISTINCT FROM '1'::jsonb OR r->'requestId' IS DISTINCT FROM j.payload->'requestId'
    OR r->'operation' IS DISTINCT FROM j.payload->'operation' OR r->'promptVersion' IS DISTINCT FROM j.payload->'promptVersion'
    OR r#>>'{executionUsage,provider}' IS DISTINCT FROM j.payload->>'provider'
    OR r#>>'{executionUsage,funding}' IS DISTINCT FROM 'subscription'
    OR coalesce(length(r#>>'{output,example}'),0) NOT BETWEEN 1 AND 500
    OR (j.payload->>'operation'='style') IS DISTINCT FROM (coalesce(length(r#>>'{output,style}'),0) BETWEEN 1 AND 650)
    THEN RETURN 'false'; END IF;
  UPDATE studio.studio_jobs SET status='succeeded',result=r,finished_at=clock_timestamp(),lease_token=NULL,lease_owner=NULL,
    lease_expires_at=NULL WHERE id=j.id;
  RETURN 'true';
END $$;

REVOKE ALL ON FUNCTION studio.studio_reply_job_guard(),studio.studio_reply_admin(text,text,text,text),
 studio.studio_reply_current(studio.studio_devices,jsonb,jsonb,boolean),
 studio.studio_reply_request(text,text,text,text,uuid,text,jsonb,jsonb),
 studio.studio_reply_device_command(text,text,text,jsonb,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_reply_request(text,text,text,text,uuid,text,jsonb,jsonb),
 studio.studio_reply_device_command(text,text,text,jsonb,text,jsonb) TO service_role;
