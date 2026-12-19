-- Trends processing is an explicit, owner-bound Library summary job. The existing job row is
-- also the intent. Keep rights, route and evidence identity there, with no copy of the transcript.
-- Several confirmations can reuse one intent, for example when two contender aliases
-- resolve to the same source. Keep a receipt per accepted request for lost-response replay.
CREATE TABLE studio.studio_trends_processing_receipts (
  location_id text NOT NULL,
  app text NOT NULL CHECK (app IN ('estio','substo')),
  actor_id text NOT NULL,
  request_id uuid NOT NULL,
  request_digest text NOT NULL,
  job_id uuid NOT NULL REFERENCES studio.studio_jobs(id) ON DELETE CASCADE,
  PRIMARY KEY (location_id,app,actor_id,request_id)
);
ALTER TABLE studio.studio_trends_processing_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE studio.studio_trends_processing_receipts FROM PUBLIC;
CREATE INDEX studio_trends_processing_receipt_job ON studio.studio_trends_processing_receipts(job_id);
CREATE INDEX studio_trends_processing_owner_jobs ON studio.studio_jobs (location_id,created_by_clerk_user_id,created_at DESC)
  WHERE kind='studio.library_summary' AND payload ? 'trendsProcessing';

CREATE FUNCTION studio.studio_trends_processing_evidence(p_record studio.studio_records) RETURNS text
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT CASE WHEN jsonb_typeof(p_record.payload->'transcript')='string'
    AND length(btrim(coalesce(c.transcript,p_record.payload->>'transcript',''), E' \t\r\n'))>0 THEN
    encode(sha256(convert_to(jsonb_build_array(coalesce(c.transcript,p_record.payload->>'transcript'),
      p_record.source_url,p_record.payload->'url',p_record.payload->'sourceUrl',
      p_record.payload->'transcriptOrigin',p_record.payload->'transcriptionId',c.id)::text,'UTF8')), 'hex') END
  FROM studio.studio_current_transcript_correction(p_record) c
$$;

-- Preview the same match as Import link. Import still owns the authoritative decision and
-- Library lock. Confirmation checks the resolved record again against the preview.
CREATE FUNCTION studio.studio_trends_processing_source(p_contender studio.studio_trends_contenders, p_review studio.studio_trends_reviews)
RETURNS studio.studio_records LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE r studio.studio_records; urls text[]; video text; pattern text;
BEGIN
  IF p_review.state='imported' THEN
    SELECT * INTO r FROM studio.studio_records s
      WHERE (s.location_id,s.id)=(p_contender.location_id,p_review.source_record_id) AND s.deleted_at IS NULL;
    IF FOUND THEN RETURN r; END IF;
  END IF;
  SELECT coalesce(array_agg(a.alias_url),'{}') || p_contender.canonical_url INTO urls
    FROM studio.studio_trends_contender_aliases a
    WHERE (a.location_id,a.contender_id)=(p_contender.location_id,p_contender.id);
  IF p_contender.platform='youtube' AND p_contender.link_kind='post' AND p_contender.external_id ~ '^[A-Za-z0-9_-]{11}$' THEN
    video:=p_contender.external_id;
    pattern:='^https?://(?:(?:www|m)[.])?(?:youtu[.]be/'||video||'(?:[?/#]|$)|youtube[.]com/(?:watch[?](?:[^#]*&)?v='||video||'(?:[&#]|$)|(?:shorts|live|embed)/'||video||'(?:[?/#]|$)))';
  END IF;
  SELECT * INTO r FROM studio.studio_records s
    WHERE s.location_id=p_contender.location_id AND s.kind IN ('reference','channel') AND s.deleted_at IS NULL
      AND (s.source_url=ANY(urls) OR s.payload->>'url'=ANY(urls) OR s.payload->>'sourceUrl'=ANY(urls)
        OR coalesce(s.source_url,s.payload->>'url',s.payload->>'sourceUrl','') ~ pattern)
    ORDER BY s.created_at,s.id LIMIT 1;
  RETURN r;
END $$;

CREATE FUNCTION studio.studio_trends_processing_readiness(p_device studio.studio_devices, p_provider text) RETURNS text
LANGUAGE sql VOLATILE SET search_path='' AS $$
  SELECT CASE
    WHEN p_device.id IS NULL OR p_device.revoked_at IS NOT NULL OR p_device.paused OR NOT p_device.processing_enabled
      OR NOT ('studio.library_summary'=ANY(p_device.allowed_kinds))
      OR p_device.desired_config#>>'{features,text}' IS DISTINCT FROM 'true' THEN 'mac_unavailable'
    WHEN p_device.seen_at IS NULL OR p_device.seen_at NOT BETWEEN clock_timestamp()-interval '90 seconds' AND clock_timestamp() THEN 'mac_offline'
    WHEN p_device.report->>'draining'='true' OR NOT coalesce(p_device.report->'handlers' ? 'studio.library_summary',false)
      OR coalesce(p_device.report->'processingBlocked','[]')<>'[]' THEN 'mac_unavailable'
    WHEN p_device.report#>>ARRAY[p_provider,'ready'] IS DISTINCT FROM 'true'
      OR p_device.report#>>ARRAY[p_provider,'authenticated'] IS DISTINCT FROM 'true'
      OR p_device.report#>>ARRAY[p_provider,'loginMethod'] IS DISTINCT FROM CASE p_provider WHEN 'codex' THEN 'chatgpt' ELSE 'claudeai' END
      OR p_device.report#>>ARRAY['capacity',p_provider] IS DISTINCT FROM 'true' THEN 'subscription_unavailable'
    ELSE 'ready'
  END
$$;

CREATE FUNCTION studio.studio_trends_processing_direct_busy(p_location text,p_record uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT EXISTS (
    SELECT FROM studio.studio_library_summary_requests q LEFT JOIN studio.studio_jobs j ON j.id=q.job_id
      JOIN studio.studio_records r ON (r.location_id,r.id)=(q.location_id,q.record_id)
    WHERE (q.location_id,q.record_id)=(p_location,p_record) AND (
      j.status IN ('queued','running') OR (q.job_id IS NULL AND (q.record_version=r.version OR r.payload->>'summaryStatus'='waiting_for_device'))
    )
  )
$$;

CREATE FUNCTION studio.studio_trends_processing_membership(p_location text,p_app text,p_user text) RETURNS text
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT m.id::text FROM public."UserLocationRole" m JOIN public."User" u ON u.id=m."userId"
  WHERE m."locationId"=p_location AND u."authRealm"::text=p_app AND u."clerkId"=p_user
$$;

CREATE FUNCTION studio.studio_trends_processing_view(p_job studio.studio_jobs) RETURNS jsonb
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE d studio.studio_devices; r studio.studio_records; reason text; state text; available boolean; current_evidence boolean;
BEGIN
  SELECT * INTO d FROM studio.studio_devices WHERE id=p_job.device_id AND location_id=p_job.location_id;
  SELECT * INTO r FROM studio.studio_records WHERE location_id=p_job.location_id AND id=(p_job.payload->>'recordId')::uuid;
  available:=r.id IS NOT NULL AND r.deleted_at IS NULL;
  current_evidence:=available AND NOT r.archived AND r.kind='reference'
    AND studio.studio_trends_processing_evidence(r) IS NOT DISTINCT FROM p_job.payload#>>'{trendsProcessing,evidenceVersion}';
  reason:=CASE WHEN p_job.status IN ('failed','cancelled') THEN
    CASE WHEN p_job.last_error_code IN ('summary_execution_uncertain','evidence_changed','authority_changed',
      'processing_disabled','trends_disabled','evidence_pending','route_unavailable') THEN p_job.last_error_code
      WHEN p_job.last_error_code='device_revoked' THEN 'mac_revoked'
      WHEN p_job.status='failed' THEN 'job_failed' ELSE 'job_stopped' END
    END;
  state:=CASE p_job.status WHEN 'succeeded' THEN 'ready' WHEN 'cancelled' THEN 'stopped' ELSE p_job.status END;
  IF p_job.status IN ('queued','running') THEN
    IF studio.studio_trends_processing_membership(p_job.location_id,p_job.payload->>'app',p_job.created_by_clerk_user_id)
      IS DISTINCT FROM p_job.payload#>>'{trendsProcessing,membershipId}' THEN
      state:='stopped'; reason:='authority_changed';
    ELSIF NOT current_evidence THEN
      state:='stopped'; reason:='evidence_changed';
    ELSIF p_job.status='running' AND p_job.lease_expires_at<=clock_timestamp() THEN
      state:='failed'; reason:='summary_execution_uncertain';
    ELSIF d.id IS NULL OR d.revoked_at IS NOT NULL THEN
      state:='stopped'; reason:='mac_revoked';
    ELSIF p_job.status='queued' THEN
      reason:=studio.studio_trends_processing_readiness(d,substring(p_job.route#>>'{candidates,0,kind}' from 8));
      IF reason='ready' AND NOT EXISTS (
        SELECT FROM jsonb_array_elements(studio.studio_device_local_ai_route(d,'summaries')->'candidates') s
        WHERE s.value=p_job.route#>'{candidates,0}'
      ) THEN reason:='route_unavailable'; END IF;
      IF reason='ready' AND (studio.studio_video_evidence_pending(r.location_id,r.id)
        OR studio.studio_trends_processing_direct_busy(r.location_id,r.id)) THEN reason:='evidence_pending'; END IF;
      IF reason='ready' AND p_job.last_error_code IN ('subscription_capacity','local_policy') AND p_job.run_after>clock_timestamp() THEN
        reason:='subscription_unavailable';
      END IF;
      state:=CASE reason WHEN 'ready' THEN 'queued' WHEN 'subscription_unavailable' THEN 'waiting_for_subscription'
        WHEN 'evidence_pending' THEN 'waiting_for_evidence' ELSE 'waiting_for_mac' END;
      IF reason='ready' THEN reason:=NULL; END IF;
    END IF;
  END IF;
  RETURN jsonb_build_object('jobId',p_job.id,'recordId',p_job.payload->'recordId','sourceAvailable',available,'evidenceCurrent',current_evidence,
    'evidenceVersion',p_job.payload#>'{trendsProcessing,evidenceVersion}','state',state,'reason',reason,
    'selectedRoute',p_job.route#>'{candidates,0}');
END $$;

CREATE FUNCTION studio.studio_trends_processing_plan(p_location_id text,p_app text,p_user text,p_contender_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c studio.studio_trends_contenders; rv studio.studio_trends_reviews; r studio.studio_records;
  routes jsonb; intent jsonb; evidence text;
BEGIN
  PERFORM studio.studio_trends_require_member(p_location_id,p_app,p_user,false);
  PERFORM studio.studio_trends_require_enabled(p_location_id);
  SELECT * INTO c FROM studio.studio_trends_contenders
    WHERE location_id=p_location_id AND app=p_app AND id=p_contender_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'contender_not_found' USING ERRCODE='P0002'; END IF;
  SELECT * INTO rv FROM studio.studio_trends_reviews WHERE location_id=p_location_id AND contender_id=c.id;
  r:=studio.studio_trends_processing_source(c,rv);
  evidence:=studio.studio_trends_processing_evidence(r);
  SELECT coalesce(jsonb_agg(q.option ORDER BY q.seen_at DESC NULLS LAST,q.id,q.n),'[]') INTO routes
  FROM (
    SELECT d.id,d.seen_at,s.n,s.step||jsonb_build_object('deviceLabel',d.name,
      'readiness',studio.studio_trends_processing_readiness(d,substring(s.step->>'kind' from 8))) AS option
    FROM studio.studio_devices d
    CROSS JOIN LATERAL jsonb_array_elements(studio.studio_device_local_ai_route(d,'summaries')->'candidates') WITH ORDINALITY s(step,n)
    WHERE (d.location_id,d.app,d.created_by)=(p_location_id,p_app,p_user) AND d.revoked_at IS NULL
      AND 'studio.library_summary'=ANY(d.allowed_kinds)
    ORDER BY d.seen_at DESC NULLS LAST,d.id,s.n LIMIT 20
  ) q;
  -- Status is for the session's own operation only. Include previous evidence so the
  -- client can explain a failed or stopped operation after the Library source changes.
  SELECT studio.studio_trends_processing_view(j) INTO intent FROM studio.studio_jobs j
    WHERE j.location_id=p_location_id AND j.created_by_clerk_user_id=p_user AND j.kind='studio.library_summary'
      AND j.payload ? 'trendsProcessing' AND j.payload->>'app'=p_app
      AND ((r.id IS NOT NULL AND j.payload->>'recordId'=r.id::text) OR j.payload#>>'{trendsProcessing,contenderId}'=c.id::text)
    ORDER BY j.created_at DESC,j.id DESC LIMIT 1;
  RETURN jsonb_build_object('expectedVersion',rv.version,'post',c.link_kind='post','routes',routes,'intent',intent,
    'source',CASE WHEN r.id IS NOT NULL THEN jsonb_build_object('recordId',r.id,'recordVersion',r.version,
      'evidenceVersion',evidence,'archived',r.archived,'reference',r.kind='reference',
      'pending',studio.studio_video_evidence_pending(p_location_id,r.id) OR studio.studio_trends_processing_direct_busy(p_location_id,r.id)) END);
END $$;

CREATE FUNCTION studio.studio_trends_confirm_processing(p_location_id text,p_app text,p_user text,p_contender_id uuid,
  p_expected_version bigint,p_request_id uuid,p_record_id uuid,p_record_version bigint,p_evidence_version text,
  p_transcript text,p_device_id uuid,p_route_kind text,p_model text,p_confirm_rights boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c studio.studio_trends_contenders; rv studio.studio_trends_reviews; r studio.studio_records;
  d studio.studio_devices; j studio.studio_jobs; receipt studio.studio_trends_processing_receipts;
  imported jsonb; candidate jsonb; evidence text; operation_key text; request_digest text;
BEGIN
  PERFORM studio.studio_trends_require_member(p_location_id,p_app,p_user,false);
  PERFORM studio.studio_trends_require_enabled(p_location_id);
  IF p_confirm_rights IS DISTINCT FROM true OR p_request_id IS NULL OR p_device_id IS NULL
    OR p_expected_version IS NULL OR p_expected_version<1
    OR (p_record_id IS NULL)<>(p_record_version IS NULL) OR coalesce(p_record_version,1)<1
    OR (p_transcript IS NULL)=(p_evidence_version IS NULL)
    OR (p_evidence_version IS NOT NULL AND (p_record_id IS NULL OR p_evidence_version !~ '^[0-9a-f]{64}$'))
    OR (p_transcript IS NOT NULL AND length(btrim(p_transcript,E' \t\r\n')) NOT BETWEEN 1 AND 16000)
    OR p_route_kind IS NULL OR p_route_kind NOT IN ('device_codex','device_claude')
    OR (p_model IS NOT NULL AND p_model !~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$') THEN
    RAISE EXCEPTION 'invalid_processing' USING ERRCODE='22023';
  END IF;
  SELECT * INTO c FROM studio.studio_trends_contenders
    WHERE location_id=p_location_id AND app=p_app AND id=p_contender_id;
  SELECT * INTO rv FROM studio.studio_trends_reviews WHERE location_id=p_location_id AND contender_id=c.id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'contender_not_found' USING ERRCODE='P0002'; END IF;
  IF c.link_kind<>'post' THEN RAISE EXCEPTION 'processing_post_required' USING ERRCODE='TP001'; END IF;

  -- Same ordering as link import. It serializes same-source confirmations across aliases.
  PERFORM pg_advisory_xact_lock(hashtextextended('library-import:'||p_location_id,0));
  request_digest:=encode(sha256(convert_to(jsonb_build_array(p_contender_id,p_expected_version,p_record_id,p_record_version,
    p_evidence_version,p_transcript,p_device_id,p_route_kind,p_model)::text,'UTF8')), 'hex');
  SELECT * INTO receipt FROM studio.studio_trends_processing_receipts x
    WHERE (x.location_id,x.app,x.actor_id,x.request_id)=(p_location_id,p_app,p_user,p_request_id);
  IF FOUND THEN
    IF receipt.request_digest IS DISTINCT FROM request_digest THEN
      RAISE EXCEPTION 'processing_request_key_reused' USING ERRCODE='23505';
    END IF;
    SELECT * INTO j FROM studio.studio_jobs WHERE id=receipt.job_id AND location_id=p_location_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'source_changed' USING ERRCODE='TP002'; END IF;
    RETURN jsonb_build_object('recordId',j.payload->'recordId','version',rv.version,'state',rv.state,
      'reused',true,'intent',studio.studio_trends_processing_view(j));
  END IF;
  IF rv.version IS DISTINCT FROM p_expected_version THEN RAISE EXCEPTION 'version_conflict' USING ERRCODE='40001'; END IF;
  r:=studio.studio_trends_processing_source(c,rv);
  IF r.id IS DISTINCT FROM p_record_id THEN RAISE EXCEPTION 'source_changed' USING ERRCODE='TP002'; END IF;

  SELECT * INTO d FROM studio.studio_devices WHERE id=p_device_id AND (location_id,app,created_by)=(p_location_id,p_app,p_user)
    AND revoked_at IS NULL AND 'studio.library_summary'=ANY(allowed_kinds);
  IF NOT FOUND THEN RAISE EXCEPTION 'route_changed' USING ERRCODE='TP003'; END IF;
  candidate:=jsonb_build_object('kind',p_route_kind,'model',p_model,'deviceId',d.id);
  IF NOT EXISTS (SELECT FROM jsonb_array_elements(studio.studio_device_local_ai_route(d,'summaries')->'candidates') s WHERE s.value=candidate) THEN
    RAISE EXCEPTION 'route_changed' USING ERRCODE='TP003';
  END IF;

  imported:=studio.studio_trends_import_link(p_location_id,p_app,p_user,p_contender_id,p_expected_version);
  SELECT * INTO r FROM studio.studio_records s WHERE s.location_id=p_location_id AND s.id=(imported->>'recordId')::uuid FOR UPDATE;
  IF r.id IS NULL OR r.deleted_at IS NOT NULL OR r.archived OR r.kind<>'reference'
    OR (p_record_id IS NOT NULL AND (r.id,r.version) IS DISTINCT FROM (p_record_id,p_record_version))
    OR (p_record_id IS NULL AND imported->>'reused'='true') THEN
    RAISE EXCEPTION 'source_changed' USING ERRCODE='TP002';
  END IF;
  IF studio.studio_video_evidence_pending(p_location_id,r.id) OR studio.studio_trends_processing_direct_busy(p_location_id,r.id) THEN
    RAISE EXCEPTION 'evidence_pending' USING ERRCODE='TP004';
  END IF;

  evidence:=studio.studio_trends_processing_evidence(r);
  IF p_transcript IS NOT NULL THEN
    IF evidence IS NOT NULL THEN RAISE EXCEPTION 'source_changed' USING ERRCODE='TP002'; END IF;
    PERFORM studio.studio_save_record(p_location_id,r.id,r.kind,r.title,
      jsonb_build_object('transcript',btrim(p_transcript,E' \t\r\n')),r.version,p_user);
    SELECT * INTO r FROM studio.studio_records WHERE location_id=p_location_id AND id=r.id;
    evidence:=studio.studio_trends_processing_evidence(r);
  ELSIF evidence IS NULL OR evidence IS DISTINCT FROM p_evidence_version THEN
    RAISE EXCEPTION 'source_changed' USING ERRCODE='TP002';
  END IF;

  operation_key:='trends-summary:'||p_app||':'||r.id||':'||evidence;
  SELECT * INTO j FROM studio.studio_jobs WHERE location_id=p_location_id AND idempotency_key=operation_key;
  IF FOUND THEN
    IF j.created_by_clerk_user_id IS DISTINCT FROM p_user OR j.route#>'{candidates,0}' IS DISTINCT FROM candidate THEN
      RAISE EXCEPTION 'operation_already_requested' USING ERRCODE='TP005';
    END IF;
  ELSE
    j:=studio.studio_enqueue_job(p_location_id,'studio.library_summary',jsonb_build_object(
      'app',p_app,'recordId',r.id,'recordVersion',r.version,'trendsProcessing',jsonb_build_object(
        'contenderId',c.id,'evidenceVersion',evidence,
        'membershipId',studio.studio_trends_processing_membership(p_location_id,p_app,p_user),
        'evidenceOrigin',CASE WHEN p_transcript IS NULL THEN 'saved_transcript' ELSE 'pasted_transcript' END,
        'rights','authorized_transcript','funding','personal_subscription')),operation_key,p_user,1);
    UPDATE studio.studio_jobs SET execution_target='device',device_id=d.id,
      route=jsonb_build_object('requested',candidate,'candidates',jsonb_build_array(candidate))
    WHERE id=j.id RETURNING * INTO j;
  END IF;
  INSERT INTO studio.studio_trends_processing_receipts(location_id,app,actor_id,request_id,request_digest,job_id)
    VALUES (p_location_id,p_app,p_user,p_request_id,request_digest,j.id);
  RETURN imported||jsonb_build_object('intent',studio.studio_trends_processing_view(j));
END $$;

-- The Library protocol already holds the device and job locks. This locks current membership,
-- Trends settings and the source before evidence can leave Studio or a summary can be saved.
CREATE FUNCTION studio.studio_trends_processing_fence(p_job studio.studio_jobs,p_device studio.studio_devices,
  p_body jsonb,p_operation text) RETURNS text
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE r studio.studio_records; provider text; readiness text;
BEGIN
  IF p_body->>'trendsProcessingAllowed' IS DISTINCT FROM 'true' THEN RETURN 'processing_disabled'; END IF;
  IF (p_job.location_id,p_job.device_id,p_job.created_by_clerk_user_id,p_job.payload->>'app')
    IS DISTINCT FROM (p_device.location_id,p_device.id,p_device.created_by,p_device.app)
    OR p_job.payload#>>'{trendsProcessing,rights}' IS DISTINCT FROM 'authorized_transcript'
    OR p_job.payload#>>'{trendsProcessing,funding}' IS DISTINCT FROM 'personal_subscription' THEN RETURN 'authority_changed'; END IF;
  BEGIN
    PERFORM studio.studio_trends_require_member(p_device.location_id,p_device.app,p_device.created_by,false);
    PERFORM studio.studio_trends_require_enabled(p_device.location_id);
  EXCEPTION WHEN insufficient_privilege THEN RETURN 'authority_changed';
    WHEN object_not_in_prerequisite_state THEN RETURN 'trends_disabled';
  END;
  IF studio.studio_trends_processing_membership(p_device.location_id,p_device.app,p_device.created_by)
    IS DISTINCT FROM p_job.payload#>>'{trendsProcessing,membershipId}' THEN RETURN 'authority_changed'; END IF;
  provider:=substring(p_job.route#>>'{candidates,0,kind}' from 8);
  PERFORM 1 FROM public.settings_documents WHERE scope_type::text='LOCATION' AND scope_id=p_device.location_id
    AND domain='location.ai' FOR SHARE;
  IF p_device.revoked_at IS NOT NULL OR p_device.paused OR NOT p_device.processing_enabled
    OR NOT ('studio.library_summary'=ANY(p_device.allowed_kinds))
    OR p_device.desired_config#>>'{features,text}' IS DISTINCT FROM 'true'
    OR jsonb_array_length(p_job.route->'candidates') IS DISTINCT FROM 1
    OR NOT EXISTS (
      SELECT FROM jsonb_array_elements(studio.studio_device_local_ai_route(p_device,'summaries')->'candidates') s
      WHERE s.value=p_job.route#>'{candidates,0}'
    ) THEN RETURN 'route_unavailable'; END IF;

  SELECT * INTO r FROM studio.studio_records s
    WHERE (s.location_id,s.id)=(p_job.location_id,(p_job.payload->>'recordId')::uuid) FOR UPDATE;
  IF r.id IS NULL OR r.deleted_at IS NOT NULL OR r.archived OR r.kind<>'reference'
    OR studio.studio_trends_processing_evidence(r) IS DISTINCT FROM p_job.payload#>>'{trendsProcessing,evidenceVersion}' THEN
    RETURN 'evidence_changed';
  END IF;
  IF studio.studio_video_evidence_pending(r.location_id,r.id) OR studio.studio_trends_processing_direct_busy(r.location_id,r.id) THEN
    RETURN 'evidence_pending';
  END IF;
  -- Status reports may show exhausted capacity after a successful turn. Only dispatch uses
  -- the readiness probe. The companion also checks the native subscription immediately before generation.
  IF p_operation='claim' THEN
    readiness:=studio.studio_trends_processing_readiness(p_device,provider);
    IF readiness<>'ready' THEN RETURN readiness; END IF;
  END IF;
  RETURN NULL;
END $$;

CREATE FUNCTION studio.studio_trends_processing_stop(p_job uuid,p_reason text) RETURNS void
LANGUAGE sql SET search_path='' AS $$
  UPDATE studio.studio_jobs SET status='cancelled',last_error_code=p_reason,finished_at=clock_timestamp(),
    updated_at=clock_timestamp(),lease_token=NULL,lease_owner=NULL,lease_expires_at=NULL
  WHERE id=p_job
$$;

-- Reuse the production claim/lease/completion path and its summary output validation.
-- Change only the tagged jobs. Direct Library jobs keep their existing behavior.
DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_library_device_command(text,text,text,jsonb,text)'::regprocedure);
  patched:=replace(def,$old$result jsonb; ok boolean;$old$,$new$result jsonb; ok boolean; trend_stop text;$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing Library command declaration'; END IF;
  def:=patched;

  patched:=replace(def,$old$AND NOT studio.studio_video_evidence_pending(location_id,(payload->>'recordId')::uuid) and run_after<=$old$,
    $new$AND (CASE WHEN payload ? 'trendsProcessing' THEN p_body->>'trendsProcessingAllowed'='true'
      ELSE NOT studio.studio_video_evidence_pending(location_id,(payload->>'recordId')::uuid) END) and run_after<=$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing Library job selection'; END IF;
  def:=patched;

  patched:=replace(def,$old$  if not found then return '[]'; end if;
  update studio.studio_jobs set status='running'$old$,
    $new$  if not found then return '[]'; end if;
  IF j.payload ? 'trendsProcessing' THEN
    trend_stop:=studio.studio_trends_processing_fence(j,d,p_body,'claim');
    IF trend_stop IS NOT NULL THEN
      IF trend_stop IN ('evidence_changed','authority_changed') THEN
        PERFORM studio.studio_trends_processing_stop(j.id,trend_stop);
      ELSE
        UPDATE studio.studio_jobs SET run_after=clock_timestamp()+interval '60 seconds',
          last_error_code=trend_stop,updated_at=clock_timestamp() WHERE id=j.id;
      END IF;
      RETURN '[]'::jsonb;
    END IF;
    SELECT * INTO r FROM studio.studio_records WHERE location_id=j.location_id AND id=(j.payload->>'recordId')::uuid;
  END IF;
  update studio.studio_jobs set status='running'$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing Library claim mutation'; END IF;
  def:=patched;

  patched:=replace(def,$old$  return jsonb_build_array(to_jsonb(j));$old$,
    $new$  IF j.payload ? 'trendsProcessing' THEN
    -- Bound both UTF-16 length and worst-case JSON encoding size for the existing native handler.
    RETURN jsonb_build_array(to_jsonb(j)||jsonb_build_object('payload',jsonb_build_object(
      'recordId',r.id,'recordVersion',r.version,'description','',
      'transcript',left(coalesce((studio.studio_current_transcript_correction(r)).transcript,r.payload->>'transcript'),10000))));
  END IF;
  return jsonb_build_array(to_jsonb(j));$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing Library claim result'; END IF;
  def:=patched;

  patched:=replace(def,$old$   if p_operation='extend' then$old$,
    $new$   IF j.payload ? 'trendsProcessing' THEN
    trend_stop:=studio.studio_trends_processing_fence(j,d,p_body,p_operation);
    IF trend_stop IS NOT NULL THEN
      PERFORM studio.studio_trends_processing_stop(j.id,trend_stop);
      RETURN CASE WHEN p_operation='fail' THEN to_jsonb('lease_lost'::text) ELSE 'false'::jsonb END;
    END IF;
    -- The companion only retries failures it can classify before a provider turn starts.
    IF p_operation='fail' AND p_body#>>'{failure,code}' NOT IN ('subscription_capacity','local_policy') THEN
      p_body:=jsonb_set(p_body,'{failure,retryable}','false');
    END IF;
   END IF;
   if p_operation='extend' then$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing Library lease mutation'; END IF;
  def:=patched;

  patched:=replace(def,$old$if ok and r.version=(j.payload->>'recordVersion')::bigint and exists(select 1 from studio.studio_library_summary_requests where location_id=r.location_id and record_id=r.id and job_id=j.id) then$old$,
    $new$if ok and (j.payload ? 'trendsProcessing' OR (r.version=(j.payload->>'recordVersion')::bigint
      and exists(select 1 from studio.studio_library_summary_requests where location_id=r.location_id and record_id=r.id and job_id=j.id))) then$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing Library apply fence'; END IF;
  def:=patched;

  patched:=replace(def,$old$   update studio.studio_records set payload=payload || jsonb_build_object('summaryStatus',case when result=$old$,
    $new$   IF j.payload ? 'trendsProcessing' THEN RETURN result; END IF;
   update studio.studio_records set payload=payload || jsonb_build_object('summaryStatus',case when result=$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing Library failure projection'; END IF;
  def:=patched;

  -- The transcript is supplied only in the claim response, so the existing summary
  -- projection can recognize its basis from the intent even without a payload copy.
  patched:=replace(def,$old$case when j.payload ? 'transcript' then 'transcript' else 'description' end$old$,
    $new$case when j.payload ?| ARRAY['transcript','trendsProcessing'] then 'transcript' else 'description' end$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing Library summary evidence label'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_routed_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
  patched:=replace(def,$old$  local_family:=case when j.kind='studio.library_summary'$old$,
    $new$  IF j.payload ? 'trendsProcessing' THEN RETURN response; END IF;
  local_family:=case when j.kind='studio.library_summary'$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing Library route projection'; END IF;
  EXECUTE patched;

  -- The generic device command handles diagnostics. Tagged summary jobs must use the
  -- Library protocol, including for lease extension and completion.
  def:=pg_get_functiondef('studio.studio_device_command(text,text,text,jsonb,text)'::regprocedure);
  patched:=replace(def,$old$ if not found then raise exception 'Job unavailable' using errcode='42501'; end if;$old$,
    $new$ if not found OR j.payload ? 'trendsProcessing' then raise exception 'Job unavailable' using errcode='42501'; end if;$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing base device job fence'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_library_summary_expiry_fence()'::regprocedure);
  patched:=replace(def,$old$if new.kind='studio.library_summary' and new.last_error_code='summary_execution_uncertain' then$old$,
    $new$if new.kind='studio.library_summary' and NOT new.payload ? 'trendsProcessing' and new.last_error_code='summary_execution_uncertain' then$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing Library expiry projection'; END IF;
  EXECUTE patched;
END $migration$;

REVOKE ALL ON FUNCTION studio.studio_trends_processing_evidence(studio.studio_records),
  studio.studio_trends_processing_source(studio.studio_trends_contenders,studio.studio_trends_reviews),
  studio.studio_trends_processing_readiness(studio.studio_devices,text),
  studio.studio_trends_processing_direct_busy(text,uuid),studio.studio_trends_processing_membership(text,text,text),
  studio.studio_trends_processing_view(studio.studio_jobs),
  studio.studio_trends_processing_plan(text,text,text,uuid),
  studio.studio_trends_confirm_processing(text,text,text,uuid,bigint,uuid,uuid,bigint,text,text,uuid,text,text,boolean),
  studio.studio_trends_processing_fence(studio.studio_jobs,studio.studio_devices,jsonb,text),
  studio.studio_trends_processing_stop(uuid,text) FROM PUBLIC;

DO $grant$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='estio_app') THEN
    GRANT EXECUTE ON FUNCTION studio.studio_trends_processing_plan(text,text,text,uuid),
      studio.studio_trends_confirm_processing(text,text,text,uuid,bigint,uuid,uuid,bigint,text,text,uuid,text,text,boolean)
      TO estio_app;
  END IF;
END $grant$;
