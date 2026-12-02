-- Agent triage on the owner's paired Mac subscription (Codex or Claude), plus agent sorting of proposed updates.
-- Mirrors the Discovery device job: the Location Research route admits one provider/model on the actor's own ready Mac.
-- The device_command function wraps the Discovery one, which falls through to repository docs and the rest of the chain.
BEGIN;

CREATE TABLE IF NOT EXISTS studio.studio_knowledge_update_triage (
  location_id text NOT NULL,
  update_id uuid NOT NULL,
  decision text NOT NULL CHECK(decision IN ('keep','skip')),
  reason text NOT NULL CHECK(char_length(reason) BETWEEN 1 AND 240),
  scope_key text NOT NULL CHECK(scope_key='location' OR scope_key ~ '^[0-9a-f-]{36}$'),
  rules_version bigint NOT NULL CHECK(rules_version>=0),
  model text,
  decided_by text NOT NULL,
  decided_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(location_id,update_id),
  FOREIGN KEY(location_id,update_id) REFERENCES studio.studio_knowledge_updates(location_id,id) ON DELETE CASCADE
);
ALTER TABLE studio.studio_knowledge_update_triage ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION studio.studio_knowledge_triage_route(d studio.studio_devices) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object('requested',plan->'requested','candidates',coalesce((
   SELECT jsonb_agg(step ORDER BY n) FROM jsonb_array_elements(plan->'candidates') WITH ORDINALITY a(step,n)
   CROSS JOIN LATERAL (SELECT substring(step->>'kind' from 8) AS provider) p
   WHERE d.report#>>ARRAY[provider,'ready']='true' AND d.report#>>ARRAY[provider,'authenticated']='true'
     AND d.report#>>ARRAY[provider,'loginMethod']=CASE provider WHEN 'codex' THEN 'chatgpt' ELSE 'claudeai' END
     AND d.report#>>ARRAY['capacity',provider]='true'
 ),'[]'))
 FROM studio.studio_device_local_ai_route(d,'research') plan
 WHERE d.revoked_at IS NULL AND NOT d.paused AND d.processing_enabled
   AND 'studio.onboarding_research'=ANY(d.allowed_kinds)
   AND d.seen_at BETWEEN statement_timestamp()-interval '90 seconds' AND statement_timestamp()
   AND coalesce(d.report->>'draining','false')='false'
   AND coalesce(d.report->'processingBlocked','[]')='[]' AND d.report->>'knowledgeTriageVersion'='1'
   AND d.report->'handlers' ? 'studio.knowledge_triage'
$$;


CREATE FUNCTION studio.studio_request_knowledge_triage(p_location text,p_app text,p_user text,p_target text,p_outline uuid,p_scope text,
 p_items jsonb,p_rules jsonb,p_rules_version bigint,p_nonce text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE device uuid; plan jsonb; j studio.studio_jobs%rowtype; v_payload jsonb; v_key text; item jsonb;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,false);
 IF p_target NOT IN ('outline','updates') OR (p_target='outline')<>(p_outline IS NOT NULL)
   OR coalesce(p_scope,'') !~ '^(location|[a-f0-9-]{36})$' OR coalesce(p_rules_version,-1)<0
   OR jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) NOT BETWEEN 1 AND 30
   OR jsonb_typeof(p_rules) IS DISTINCT FROM 'array' OR jsonb_array_length(p_rules) NOT BETWEEN 1 AND 40
   OR char_length(coalesce(p_nonce,''))>64 THEN
   RAISE EXCEPTION 'Invalid triage request' USING ERRCODE='22023';
 END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
   IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR coalesce(item->>'id','') !~ '^t[0-9]{1,2}$'
     OR char_length(coalesce(item->>'key',''))>80 OR char_length(coalesce(item->>'statement',''))>400 THEN
     RAISE EXCEPTION 'Invalid triage request' USING ERRCODE='22023';
   END IF;
 END LOOP;
 IF p_target='outline' AND NOT EXISTS(SELECT 1 FROM studio.studio_knowledge_outlines o WHERE o.location_id=p_location AND o.actor_app=p_app AND o.id=p_outline) THEN
   RAISE EXCEPTION 'Outline unavailable' USING ERRCODE='P0002';
 END IF;
 SELECT * INTO j FROM studio.studio_jobs WHERE location_id=p_location AND kind='studio.knowledge_triage'
   AND created_by_clerk_user_id=p_user AND payload->>'target'=p_target AND coalesce(payload->>'outlineId','')=coalesce(p_outline::text,'')
   AND status IN ('queued','running') AND created_at>clock_timestamp()-interval '1 day' ORDER BY created_at DESC LIMIT 1;
 IF FOUND THEN RETURN jsonb_build_object('outcome','already_queued','jobId',j.id); END IF;
 SELECT d.id,r.plan INTO device,plan FROM studio.studio_devices d
 CROSS JOIN LATERAL (SELECT studio.studio_knowledge_triage_route(d) AS plan) r
 WHERE d.location_id=p_location AND d.app=p_app AND d.created_by=p_user AND jsonb_array_length(r.plan->'candidates')>0
 ORDER BY d.seen_at DESC,d.id LIMIT 1;
 IF device IS NULL THEN RETURN jsonb_build_object('outcome','route_unavailable'); END IF;
 v_payload:=jsonb_build_object('target',p_target,'scope',p_scope,'rulesVersion',p_rules_version,'items',p_items,'rules',p_rules,
   'promptVersion','studio.knowledge-triage.v1')||CASE WHEN p_outline IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('outlineId',p_outline) END;
 IF octet_length(v_payload::text)>23000 THEN RAISE EXCEPTION 'Triage request too large' USING ERRCODE='22023'; END IF;
 v_key:='knowledge-triage:'||md5(p_location||p_target||coalesce(p_outline::text,'')||p_rules_version::text||p_items::text||coalesce(p_nonce,''));
 j:=studio.studio_enqueue_job(p_location,'studio.knowledge_triage',v_payload,v_key,p_user,1);
 IF j.status<>'queued' OR j.device_id IS NOT NULL THEN RETURN jsonb_build_object('outcome','already_attempted','jobId',j.id); END IF;
 UPDATE studio.studio_jobs SET execution_target='device',device_id=device,route=plan WHERE id=j.id;
 RETURN jsonb_build_object('outcome','queued','jobId',j.id);
END $$;

-- Applies a validated Mac result. Recommendations only: nothing is approved, applied or hidden, and owner-confirmed rows are never replaced.
CREATE FUNCTION studio.studio_record_knowledge_triage_result(j studio.studio_jobs,p_app text,p_decisions jsonb,p_model text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d jsonb; item jsonb; mapped jsonb:='[]'; saved integer:=0; v_reason text; rules_version bigint:=(j.payload->>'rulesVersion')::bigint;
BEGIN
 IF jsonb_typeof(p_decisions) IS DISTINCT FROM 'array' THEN RETURN 0; END IF;
 FOR d IN SELECT value FROM jsonb_array_elements(p_decisions) LOOP
  SELECT value INTO item FROM jsonb_array_elements(j.payload->'items') WHERE value->>'id'=d->>'id';
  v_reason:=btrim(coalesce(d->>'reason',''));
  IF item IS NULL OR jsonb_typeof(d) IS DISTINCT FROM 'object' OR coalesce(d->>'decision','') NOT IN ('keep','skip')
   OR char_length(v_reason) NOT BETWEEN 1 AND 240 OR v_reason ~ '[[:cntrl:]]' THEN CONTINUE; END IF;
  IF j.payload->>'target'='updates' THEN
    INSERT INTO studio.studio_knowledge_update_triage(location_id,update_id,decision,reason,scope_key,rules_version,model,decided_by)
    SELECT j.location_id,u.id,d->>'decision',v_reason,j.payload->>'scope',rules_version,left(p_model,100),j.created_by_clerk_user_id
    FROM studio.studio_knowledge_updates u WHERE u.location_id=j.location_id AND u.id::text=item->>'key' AND u.status='proposed'
    ON CONFLICT(location_id,update_id) DO UPDATE SET decision=excluded.decision,reason=excluded.reason,scope_key=excluded.scope_key,
      rules_version=excluded.rules_version,model=excluded.model,decided_by=excluded.decided_by,decided_at=clock_timestamp();
    IF FOUND THEN saved:=saved+1; END IF;
  ELSIF NOT EXISTS(SELECT 1 FROM studio.studio_knowledge_agent_triage t WHERE t.location_id=j.location_id
    AND t.outline_id=(j.payload->>'outlineId')::uuid AND t.finding_key=item->>'key' AND t.confirmed_at IS NOT NULL) THEN
    mapped:=mapped||jsonb_build_array(jsonb_build_object('key',item->>'key','decision',d->>'decision','reason',v_reason));
  END IF;
 END LOOP;
 IF jsonb_array_length(mapped)>0 THEN
  PERFORM studio.studio_record_knowledge_agent_triage(j.location_id,p_app,j.created_by_clerk_user_id,(j.payload->>'outlineId')::uuid,
    j.payload->>'scope',rules_version,p_model,mapped);
  saved:=jsonb_array_length(mapped);
 END IF;
 RETURN saved;
END $$;

-- Hosted-route recommendations for proposed updates (the Mac path writes through the device command).
CREATE FUNCTION studio.studio_record_knowledge_update_triage(p_location text,p_app text,p_actor text,p_scope text,
 p_rules_version bigint,p_model text,p_decisions jsonb) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d jsonb; saved integer:=0; v_reason text;
BEGIN
 PERFORM studio.studio_lock_location_member(p_location,p_app,p_actor);
 IF jsonb_typeof(p_decisions) IS DISTINCT FROM 'array' OR jsonb_array_length(p_decisions)>60
   OR coalesce(p_scope,'') !~ '^(location|[a-f0-9-]{36})$' OR coalesce(p_rules_version,-1)<0 THEN
   RAISE EXCEPTION 'Invalid update triage' USING ERRCODE='22023';
 END IF;
 FOR d IN SELECT value FROM jsonb_array_elements(p_decisions) LOOP
  v_reason:=btrim(coalesce(d->>'reason',''));
  IF jsonb_typeof(d) IS DISTINCT FROM 'object' OR coalesce(d->>'decision','') NOT IN ('keep','skip')
    OR char_length(v_reason) NOT BETWEEN 1 AND 240 OR v_reason ~ '[[:cntrl:]]' OR coalesce(d->>'key','') !~ '^[a-f0-9-]{36}$' THEN
    RAISE EXCEPTION 'Invalid update triage' USING ERRCODE='22023';
  END IF;
  INSERT INTO studio.studio_knowledge_update_triage(location_id,update_id,decision,reason,scope_key,rules_version,model,decided_by)
  SELECT p_location,u.id,d->>'decision',v_reason,p_scope,p_rules_version,left(p_model,100),p_actor
  FROM studio.studio_knowledge_updates u WHERE u.location_id=p_location AND u.id=(d->>'key')::uuid AND u.status='proposed'
  ON CONFLICT(location_id,update_id) DO UPDATE SET decision=excluded.decision,reason=excluded.reason,scope_key=excluded.scope_key,
    rules_version=excluded.rules_version,model=excluded.model,decided_by=excluded.decided_by,decided_at=clock_timestamp();
  IF FOUND THEN saved:=saved+1; END IF;
 END LOOP;
 RETURN saved;
END $$;

CREATE FUNCTION studio.studio_clear_knowledge_update_triage(p_location text,p_app text,p_actor text,p_ids uuid[]) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE removed integer;
BEGIN
 PERFORM studio.studio_lock_location_member(p_location,p_app,p_actor);
 DELETE FROM studio.studio_knowledge_update_triage WHERE location_id=p_location AND (p_ids IS NULL OR update_id=ANY(p_ids));
 GET DIAGNOSTICS removed=ROW_COUNT;
 RETURN removed;
END $$;

CREATE FUNCTION studio.studio_knowledge_triage_device_command(
 p_token_hash text,p_app text,p_operation text,p_body jsonb,p_estio_authorized_by text DEFAULT NULL,p_observed jsonb DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d studio.studio_devices%rowtype; j studio.studio_jobs%rowtype; reply jsonb; step jsonb; added integer; completed boolean;
BEGIN
 IF p_operation IN ('claim','extend','complete','fail') THEN
   SELECT * INTO d FROM studio.studio_devices WHERE token_hash=p_token_hash AND app=p_app AND revoked_at IS NULL;
   IF NOT FOUND OR (d.app='estio' AND p_estio_authorized_by IS DISTINCT FROM d.created_by) THEN
     RAISE EXCEPTION 'Device authentication failed' USING ERRCODE='42501';
   END IF;
   IF p_operation='claim' AND p_body->>'knowledgeTriageReady'='true' THEN
     IF coalesce(p_body->>'workerId','') !~ '^[A-Za-z0-9:._-]{1,100}$' OR
       coalesce(p_body->>'leaseSeconds','') !~ '^[0-9]{2,4}$' OR (p_body->>'leaseSeconds')::integer NOT BETWEEN 10 AND 3600 THEN
       RAISE EXCEPTION 'Invalid lease' USING ERRCODE='22023';
     END IF;
     PERFORM studio.studio_lock_knowledge_actor(d.location_id,d.app,d.created_by,false);
     SELECT * INTO d FROM studio.studio_devices WHERE id=d.id AND revoked_at IS NULL FOR UPDATE;
     IF d.processing_enabled AND NOT d.paused AND d.report->>'knowledgeTriageVersion'='1'
       AND 'studio.onboarding_research'=ANY(d.allowed_kinds)
       AND NOT EXISTS (SELECT 1 FROM studio.studio_jobs WHERE device_id=d.id AND status='running' AND lease_expires_at>clock_timestamp()) THEN
       SELECT * INTO j FROM studio.studio_jobs WHERE location_id=d.location_id AND device_id=d.id
         AND created_by_clerk_user_id=d.created_by AND execution_target='device' AND kind='studio.knowledge_triage'
         AND status='queued' AND run_after<=clock_timestamp() AND created_at>=clock_timestamp()-interval '1 day'
       ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED;
       IF FOUND THEN
         UPDATE studio.studio_jobs SET status='running',attempts=attempts+1,lease_owner=p_body->>'workerId',lease_token=gen_random_uuid(),
           lease_expires_at=clock_timestamp()+make_interval(secs=>(p_body->>'leaseSeconds')::integer),updated_at=clock_timestamp()
         WHERE id=j.id RETURNING * INTO j;
         INSERT INTO studio.studio_job_events(job_id,location_id,attempt,event,worker_id) VALUES(j.id,j.location_id,j.attempts,'started',j.lease_owner);
         RETURN jsonb_build_array(to_jsonb(j));
       END IF;
     END IF;
   ELSIF p_operation<>'claim' THEN
     SELECT * INTO j FROM studio.studio_jobs WHERE id=(p_body->>'jobId')::uuid AND location_id=d.location_id
       AND device_id=d.id AND created_by_clerk_user_id=d.created_by AND execution_target='device' AND kind='studio.knowledge_triage';
     IF FOUND THEN
       PERFORM studio.studio_lock_knowledge_actor(d.location_id,d.app,d.created_by,false);
       SELECT * INTO d FROM studio.studio_devices WHERE id=d.id AND revoked_at IS NULL FOR SHARE;
       IF d.id IS NULL OR NOT d.processing_enabled OR d.paused
         OR NOT ('studio.onboarding_research'=ANY(d.allowed_kinds)) THEN
         RETURN CASE WHEN p_operation='fail' THEN to_jsonb('lease_lost'::text) ELSE 'false'::jsonb END;
       END IF;
       SELECT * INTO j FROM studio.studio_jobs WHERE id=j.id FOR UPDATE;
       IF j.status<>'running' OR j.lease_owner IS DISTINCT FROM p_body->>'workerId' OR
          j.lease_token IS DISTINCT FROM (p_body->>'leaseToken')::uuid OR j.lease_expires_at<=clock_timestamp() THEN
         RETURN CASE WHEN p_operation='fail' THEN to_jsonb('lease_lost'::text) ELSE 'false'::jsonb END;
       END IF;
       IF p_operation='extend' THEN
         RETURN to_jsonb(studio.studio_extend_job_lease(j.id,j.lease_owner,j.lease_token,(p_body->>'leaseSeconds')::integer));
       ELSIF p_operation='fail' THEN
         RETURN to_jsonb(studio.studio_fail_job(j.id,j.lease_owner,j.lease_token,p_body#>>'{failure,code}',
           left(p_body#>>'{failure,message}',300),false,NULL));
       END IF;
       reply:=p_body->'result';
       SELECT value INTO step FROM jsonb_array_elements(j.route->'candidates') WHERE value->>'kind'='device_'||(reply->>'provider')
         AND coalesce(value->>'model','native-default')=reply->>'model';
       IF step IS NULL OR octet_length(reply::text)>28000 OR jsonb_typeof(reply->'triageDecisions') IS DISTINCT FROM 'array'
         OR jsonb_array_length(reply->'triageDecisions')>40 THEN
         RAISE EXCEPTION 'Invalid triage result' USING ERRCODE='22023';
       END IF;
       completed:=studio.studio_complete_job(j.id,j.lease_owner,j.lease_token,reply-'triageDecisions'||jsonb_build_object('count',jsonb_array_length(reply->'triageDecisions')));
       IF completed THEN
         added:=studio.studio_record_knowledge_triage_result(j,d.app,reply->'triageDecisions',reply->>'provider'||':'||(reply->>'model'));
         UPDATE studio.studio_jobs SET result=result||jsonb_build_object('added',added) WHERE id=j.id;
       END IF;
       RETURN to_jsonb(completed);
     END IF;
   END IF;
 END IF;
 RETURN studio.studio_knowledge_discovery_device_command(p_token_hash,p_app,p_operation,p_body,p_estio_authorized_by,p_observed);
END $$;

REVOKE ALL ON FUNCTION studio.studio_knowledge_triage_route(studio.studio_devices),
 studio.studio_request_knowledge_triage(text,text,text,text,uuid,text,jsonb,jsonb,bigint,text),
 studio.studio_record_knowledge_triage_result(studio.studio_jobs,text,jsonb,text),
 studio.studio_clear_knowledge_update_triage(text,text,text,uuid[]),
 studio.studio_record_knowledge_update_triage(text,text,text,text,bigint,text,jsonb),
 studio.studio_knowledge_triage_device_command(text,text,text,jsonb,text,jsonb) FROM PUBLIC,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_request_knowledge_triage(text,text,text,text,uuid,text,jsonb,jsonb,bigint,text),
 studio.studio_clear_knowledge_update_triage(text,text,text,uuid[]),
 studio.studio_record_knowledge_update_triage(text,text,text,text,bigint,text,jsonb),
 studio.studio_knowledge_triage_device_command(text,text,text,jsonb,text,jsonb) TO service_role;

COMMIT;
