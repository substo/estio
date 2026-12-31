-- Single-message preview. Store the request binding and usage only, never provider text.
CREATE FUNCTION studio.studio_mac_reply_guard() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF (NEW.kind,NEW.payload,NEW.location_id,NEW.created_by_clerk_user_id,NEW.idempotency_key,NEW.device_id)
       IS DISTINCT FROM (OLD.kind,OLD.payload,OLD.location_id,OLD.created_by_clerk_user_id,OLD.idempotency_key,OLD.device_id)
     OR NEW.attempts<OLD.attempts OR NEW.attempts>1 OR NEW.max_attempts<>1
     OR (NEW.status='queued' AND OLD.status<>'queued')
     OR (NEW.status='running' AND OLD.status NOT IN ('running','queued'))
     OR (NEW.status='succeeded' AND OLD.status NOT IN ('running','succeeded')) THEN
    RAISE EXCEPTION 'A reviewed draft cannot be reassigned or retried' USING ERRCODE='22023';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION studio.studio_mac_reply_guard() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER studio_mac_reply_guard BEFORE UPDATE ON studio.studio_jobs
 FOR EACH ROW WHEN (OLD.kind='studio.reply_draft') EXECUTE FUNCTION studio.studio_mac_reply_guard();

CREATE FUNCTION studio.studio_mac_reply(p_action text, p_app text, p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  d studio.studio_devices; j studio.studio_jobs;
  target jsonb := p_data->'target'; loc text := target->>'locationId'; actor text := target->>'accountId';
  req uuid := (p_data->>'requestId')::uuid; k text := 'reply-draft:'||req;
  stamp timestamptz := clock_timestamp(); duration integer := (p_data->>'seconds')::integer;
  binding jsonb := jsonb_build_object('target',target,'app',p_app,'requestId',req);
BEGIN
  IF p_app NOT IN ('estio','substo') OR p_app IS NULL THEN RAISE insufficient_privilege; END IF;
  IF p_action IN ('start','read','cancel') THEN
    IF req IS NULL OR loc IS NULL OR actor IS NULL OR jsonb_typeof(target)<>'object'
       OR target-ARRAY['locationId','accountId','conversationId','contactId','latestMessageId','channel']::text[]<>'{}'::jsonb
       THEN RAISE invalid_parameter_value; END IF;
    IF p_action='start' THEN
      SELECT * INTO d FROM studio.studio_devices WHERE id=(p_data->>'deviceId')::uuid
        AND (location_id,app,created_by)=(loc,p_app,actor) AND revoked_at IS NULL AND processing_enabled AND NOT paused FOR UPDATE;
      IF NOT FOUND OR p_data->'consent' IS DISTINCT FROM 'true'::jsonb OR coalesce(p_data->>'token','') !~ '^[0-9a-f]{64}$'
        THEN RETURN NULL; END IF;
      -- Bound active work to one operation on this device. Expired requests never run.
      UPDATE studio.studio_jobs SET status='failed',finished_at=stamp,lease_owner=NULL,lease_token=NULL,lease_expires_at=NULL
        WHERE device_id=d.id AND kind='studio.reply_draft' AND status IN ('queued','running')
          AND ((payload->>'expiresAt')::timestamptz<=stamp OR lease_expires_at<=stamp);
      IF EXISTS(SELECT FROM studio.studio_jobs WHERE device_id=d.id AND kind='studio.reply_draft'
        AND status IN ('queued','running') AND idempotency_key<>k) THEN RETURN NULL; END IF;
      INSERT INTO studio.studio_jobs(location_id,kind,idempotency_key,created_by_clerk_user_id,payload,max_attempts,execution_target,device_id,run_after)
        VALUES(loc,'studio.reply_draft',k,actor,binding||jsonb_build_object('token',p_data->>'token',
          'consent',true,'expiresAt',stamp+interval '4 minutes'),1,'device',d.id,'infinity')
        ON CONFLICT(location_id,idempotency_key) DO NOTHING;
    ELSIF p_action='cancel' THEN
      INSERT INTO studio.studio_jobs AS old(location_id,kind,idempotency_key,created_by_clerk_user_id,payload,max_attempts,status,finished_at)
        VALUES(loc,'studio.reply_draft',k,actor,binding,1,'cancelled',stamp)
        ON CONFLICT(location_id,idempotency_key) DO UPDATE SET status='cancelled',finished_at=stamp,
          lease_owner=NULL,lease_token=NULL,lease_expires_at=NULL
        WHERE old.kind='studio.reply_draft' AND old.created_by_clerk_user_id=actor AND old.payload @> binding;
    END IF;
    SELECT * INTO j FROM studio.studio_jobs WHERE location_id=loc AND created_by_clerk_user_id=actor
      AND idempotency_key=k AND kind='studio.reply_draft' AND payload @> binding AND payload->'target'=target;
  ELSIF p_action='invalidate' THEN
    UPDATE studio.studio_jobs SET status='failed',finished_at=stamp,lease_owner=NULL,lease_token=NULL,lease_expires_at=NULL
      WHERE id=(p_data->>'id')::uuid AND kind='studio.reply_draft' AND status IN ('queued','running','succeeded')
      AND payload->>'app'=p_app AND payload->>'token'=p_data->>'token' RETURNING * INTO j;
  ELSE
    SELECT * INTO d FROM studio.studio_devices WHERE token_hash=p_data->>'hash' AND app=p_app AND revoked_at IS NULL
      AND processing_enabled AND NOT paused FOR UPDATE;
    IF NOT FOUND OR coalesce(p_data->>'worker','') !~ '^[a-zA-Z0-9._:-]{1,100}$' THEN RETURN NULL; END IF;
    IF p_action='claim' THEN
      PERFORM pg_advisory_xact_lock(hashtextextended('studio-device-resources:'||d.id,0));
      stamp:=clock_timestamp();
      IF EXISTS (SELECT FROM studio.studio_knowledge_embedding_work WHERE location_id=d.location_id
        AND device_id=d.id AND state='leased' AND lease_expires_at>stamp) THEN RETURN NULL; END IF;
      IF coalesce(duration,0) NOT BETWEEN 10 AND 3600 OR EXISTS (SELECT FROM studio.studio_jobs
        WHERE device_id=d.id AND status='running' AND lease_expires_at>stamp) THEN RETURN NULL; END IF;
      UPDATE studio.studio_jobs SET status='running',attempts=1,lease_owner=p_data->>'worker',lease_token=gen_random_uuid(),
        lease_expires_at=least(stamp+make_interval(secs=>duration),(payload->>'expiresAt')::timestamptz)
        WHERE id=(SELECT id FROM studio.studio_jobs WHERE kind='studio.reply_draft' AND device_id=d.id
          AND location_id=d.location_id AND created_by_clerk_user_id=d.created_by AND payload->>'app'=p_app
          AND status='queued' AND attempts=0 AND max_attempts=1 AND (payload->>'expiresAt')::timestamptz>stamp
          ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING * INTO j;
    ELSE
      SELECT * INTO j FROM studio.studio_jobs WHERE kind='studio.reply_draft' AND id=(p_data->>'id')::uuid
        AND (device_id,location_id,created_by_clerk_user_id)=(d.id,d.location_id,d.created_by) AND payload->>'app'=p_app
        AND status='running' AND lease_owner=p_data->>'worker' AND lease_token=(p_data->>'lease')::uuid
        AND lease_expires_at>clock_timestamp() FOR UPDATE;
      IF NOT FOUND THEN RETURN NULL; END IF;
      IF p_action='extend' AND duration BETWEEN 10 AND 3600 THEN
        UPDATE studio.studio_jobs SET lease_expires_at=least(stamp+make_interval(secs=>duration),
          (payload->>'expiresAt')::timestamptz) WHERE id=j.id;
      ELSIF p_action='complete' AND p_data->'usage'->>'funding'='subscription' AND j.payload->>'requestId'=req::text THEN
        UPDATE studio.studio_jobs SET status='succeeded',result=jsonb_build_object('executionUsage',p_data->'usage','requestId',req),
          finished_at=stamp,lease_token=NULL,lease_owner=NULL,lease_expires_at=NULL WHERE id=j.id;
      ELSIF p_action<>'check' THEN RETURN NULL;
      END IF;
    END IF;
  END IF;
  IF j.id IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('id',j.id,'status',j.status,'payload',j.payload,'attempts',j.attempts,'device_id',j.device_id,
    'lease_expires_at',j.lease_expires_at,'lease_token',CASE WHEN p_action='claim' THEN j.lease_token END);
END $$;
REVOKE ALL ON FUNCTION studio.studio_mac_reply(text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_mac_reply(text,text,jsonb) TO service_role;
