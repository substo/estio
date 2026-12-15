-- Store each accepted batch, including no-change, before acknowledging it.
-- The result fingerprint seals the final batch against both the input and the resulting overlay.
CREATE TABLE studio.studio_transcript_correction_batches (
  location_id text NOT NULL,
  capture_id uuid NOT NULL,
  source_capture_id uuid NOT NULL,
  actor_id text NOT NULL,
  fingerprint text NOT NULL,
  batch integer NOT NULL CHECK (batch>=0),
  total_batches integer NOT NULL CHECK (total_batches>batch),
  group_count integer NOT NULL CHECK (group_count BETWEEN 0 AND 32),
  check_hash text NOT NULL,
  route jsonb,
  changes jsonb NOT NULL,
  result_fingerprint text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (location_id,source_capture_id,actor_id,fingerprint,batch),
  FOREIGN KEY (location_id,capture_id) REFERENCES studio.studio_video_transcriptions(location_id,id) ON DELETE CASCADE,
  FOREIGN KEY (location_id,source_capture_id) REFERENCES studio.studio_video_transcriptions(location_id,id) ON DELETE CASCADE,
  CHECK ((result_fingerprint IS NOT NULL)=(batch=total_batches-1))
);
CREATE INDEX studio_transcript_correction_batch_capture ON studio.studio_transcript_correction_batches(location_id,capture_id);
CREATE INDEX studio_transcript_correction_batch_result ON studio.studio_transcript_correction_batches(location_id,source_capture_id,result_fingerprint)
  WHERE result_fingerprint IS NOT NULL;
ALTER TABLE studio.studio_transcript_correction_batches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON studio.studio_transcript_correction_batches FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION studio.studio_transcript_correction_device_ready(d studio.studio_devices)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT coalesce(d.revoked_at IS NULL AND NOT d.paused AND d.processing_enabled
    AND 'studio.video_transcribe'=any(d.allowed_kinds)
    AND d.config_version=d.applied_config_version AND d.config_status='applied'
    AND d.desired_config#>>'{features,transcription}'='true' AND d.desired_config#>>'{features,text}'='true'
    AND d.report#>>'{video,ready}'='true' AND d.report->>'draining' IS DISTINCT FROM 'true'
    AND coalesce(d.report->'processingBlocked','[]')='[]'
    AND coalesce(substring(d.report->>'version' from '^studio-companion-([0-9]{1,6})$')::int,0)>=99
    AND EXISTS (
      SELECT FROM jsonb_array_elements(studio.studio_device_local_ai_route(d,'research')->'candidates') s
      WHERE (s->>'kind'='device_codex' AND d.report#>>'{codex,ready}'='true' AND d.report#>>'{codex,authenticated}'='true' AND d.report#>>'{codex,loginMethod}'='chatgpt')
        OR (s->>'kind'='device_claude' AND d.report#>>'{claude,ready}'='true' AND d.report#>>'{claude,authenticated}'='true' AND d.report#>>'{claude,loginMethod}'='claudeai')
    ),false)
$$;

CREATE FUNCTION studio.studio_transcript_correction_batch_state(j studio.studio_jobs,p_body jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE snap jsonb; saved studio.studio_transcript_correction_batches; digest text;
BEGIN
  IF j.id IS NULL OR j.payload->>'correctionOnly' IS DISTINCT FROM 'true' OR NOT EXISTS (
    SELECT FROM studio.studio_devices d WHERE d.id=j.device_id AND studio.studio_transcript_correction_device_ready(d)
  ) THEN RETURN NULL; END IF;
  snap:=studio.studio_transcript_correction_input(j);
  IF snap IS NULL THEN RETURN NULL; END IF;

  IF p_body ? 'batch' THEN
    SELECT * INTO saved FROM studio.studio_transcript_correction_batches b
    WHERE (b.location_id,b.source_capture_id,b.actor_id,b.fingerprint,b.batch)=
      (j.location_id,(snap->>'sourceCapture')::uuid,j.created_by_clerk_user_id,p_body->>'fingerprint',(p_body->>'batch')::integer);
    IF FOUND THEN
      digest:=md5((p_body-'workerId'-'jobId'-'leaseToken')::text);
      RETURN jsonb_build_object('receipt',saved.check_hash=digest AND (
        saved.fingerprint=snap->>'fingerprint' OR EXISTS (
          SELECT FROM studio.studio_transcript_correction_batches final
          WHERE (final.location_id,final.source_capture_id,final.actor_id,final.fingerprint)=
            (saved.location_id,saved.source_capture_id,saved.actor_id,saved.fingerprint)
            AND final.result_fingerprint=snap->>'fingerprint')));
    END IF;
  END IF;

  IF EXISTS (
    SELECT FROM studio.studio_transcript_correction_batches b
    WHERE (b.location_id,b.source_capture_id,b.result_fingerprint)=
      (j.location_id,(snap->>'sourceCapture')::uuid,snap->>'fingerprint')
  ) THEN RETURN '{"done":true}'; END IF;

  RETURN snap||(SELECT jsonb_build_object('batch',count(*),'staged',coalesce(
    (SELECT jsonb_agg(jsonb_build_object('chunkIndex',c->'chunkIndex','segment',c->'segment','from',c->'from','through',c->'through'))
      FROM studio.studio_transcript_correction_batches b2 CROSS JOIN LATERAL jsonb_array_elements(b2.changes) c
      WHERE (b2.location_id,b2.source_capture_id,b2.actor_id,b2.fingerprint)=
        (j.location_id,(snap->>'sourceCapture')::uuid,j.created_by_clerk_user_id,snap->>'fingerprint')),'[]'))
    FROM studio.studio_transcript_correction_batches b
    WHERE (b.location_id,b.source_capture_id,b.actor_id,b.fingerprint)=
      (j.location_id,(snap->>'sourceCapture')::uuid,j.created_by_clerk_user_id,snap->>'fingerprint'));
END $$;

CREATE FUNCTION studio.studio_read_transcript_correction_batch(p_token_hash text,p_app text,p_body jsonb,p_estio_authorized_by text)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  SELECT studio.studio_transcript_correction_batch_state(
    studio.studio_transcript_correction_job(p_token_hash,p_app,p_body,p_estio_authorized_by),p_body)
$$;

CREATE FUNCTION studio.studio_apply_transcript_correction_batch(p_token_hash text,p_app text,p_body jsonb,p_estio_authorized_by text,
  p_changes jsonb,p_batches integer,p_groups integer)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j studio.studio_jobs; snap jsonb; c jsonb; evidence jsonb; item jsonb; proof jsonb;
  checked_route jsonb; batch_changes jsonb:='[]'; combined jsonb; batch_index integer:=(p_body->>'batch')::integer;
  final_hash text; original_line text;
BEGIN
  j:=studio.studio_transcript_correction_job(p_token_hash,p_app,p_body,p_estio_authorized_by);
  snap:=studio.studio_transcript_correction_batch_state(j,p_body);
  IF snap ? 'receipt' THEN RETURN (snap->>'receipt')::boolean; END IF;
  IF snap IS NULL OR snap ? 'done' OR p_body->>'fingerprint' IS DISTINCT FROM snap->>'fingerprint'
    OR batch_index IS DISTINCT FROM (snap->>'batch')::integer THEN RETURN false; END IF;
  IF jsonb_typeof(p_changes) IS DISTINCT FROM 'array' OR jsonb_typeof(p_body->'ids') IS DISTINCT FROM 'array'
    OR p_groups IS NULL OR p_groups NOT BETWEEN 0 AND 32 OR p_batches IS NULL OR p_batches<=batch_index OR (p_groups=0 AND (batch_index<>0 OR p_batches<>1))
    OR jsonb_array_length(p_changes)>p_groups OR jsonb_array_length(p_changes)<>jsonb_array_length(p_body->'ids')
    OR EXISTS (SELECT FROM studio.studio_transcript_correction_batches b
      WHERE (b.location_id,b.source_capture_id,b.actor_id,b.fingerprint,b.batch)=
        (j.location_id,(snap->>'sourceCapture')::uuid,j.created_by_clerk_user_id,snap->>'fingerprint',batch_index-1)
        AND b.total_batches<>p_batches) THEN
    RAISE EXCEPTION 'Invalid correction batch' USING errcode='22023';
  END IF;
  IF p_body ? 'provider' THEN
    checked_route:=studio.studio_check_local_route_actual(snap->'route',p_body);
  ELSIF jsonb_array_length(p_changes)>0 THEN
    RAISE EXCEPTION 'A correction needs an admitted check' USING errcode='22023';
  END IF;

  FOR c IN SELECT value FROM jsonb_array_elements(p_changes) LOOP
    evidence:=c->'evidence';
    SELECT value INTO item FROM jsonb_array_elements(snap->'sources') WHERE value->'key'=evidence->'key'
      AND value->'kind'=evidence->'kind' AND value->'version'=evidence->'version';
    SELECT value->>'text' INTO original_line FROM jsonb_array_elements(snap->'speech') WITH ORDINALITY s(value,ord)
      WHERE value->'chunkIndex'=c->'chunkIndex' AND value->'segment'=c->'segment' AND ord=(c->>'line')::int+1;
    IF item IS NULL OR evidence->'ranges' IS DISTINCT FROM item->'ranges'
      OR (evidence->>'from')::integer<0 OR (evidence->>'through')::integer>char_length(item->>'text')
      OR (evidence->>'through')::integer<=(evidence->>'from')::integer
      OR substr(item->>'text',(evidence->>'from')::integer+1,(evidence->>'through')::integer-(evidence->>'from')::integer) IS DISTINCT FROM c->>'replacement'
      OR c->>'id' IS NULL OR NOT ((p_body->'ids') ? (c->>'id'))
      OR c->>'replacement' IS NOT DISTINCT FROM c->>'original'
      OR original_line IS NULL OR (c->>'from')::integer<0 OR (c->>'through')::integer>char_length(original_line)
      OR (c->>'through')::integer<=(c->>'from')::integer OR
        substr(original_line,(c->>'from')::integer+1,(c->>'through')::integer-(c->>'from')::integer) IS DISTINCT FROM c->>'original'
      OR EXISTS (SELECT FROM jsonb_array_elements(snap->'excluded'||snap->'staged'||batch_changes) x
        WHERE x->'chunkIndex'=c->'chunkIndex' AND x->'segment'=c->'segment'
        AND (x->>'from')::integer<(c->>'through')::integer AND (x->>'through')::integer>(c->>'from')::integer) THEN
      RAISE EXCEPTION 'Correction lacks exact current evidence' USING errcode='22023';
    END IF;
    proof:=evidence||jsonb_build_object('capture',snap->'sourceCapture',
      'excerpt',substr(item->>'text',greatest(0,(evidence->>'from')::integer-45)+1,
        (evidence->>'through')::integer+45-greatest(0,(evidence->>'from')::integer-45)));
    batch_changes:=batch_changes||jsonb_build_array(c||jsonb_build_object('evidence',proof,'method','subscription_check','route',checked_route));
  END LOOP;

  IF batch_index=p_batches-1 THEN
    SELECT coalesce(jsonb_agg(x.change ORDER BY b.batch,x.ord),'[]')||batch_changes INTO combined
    FROM studio.studio_transcript_correction_batches b CROSS JOIN LATERAL jsonb_array_elements(b.changes) WITH ORDINALITY x(change,ord)
    WHERE (b.location_id,b.source_capture_id,b.actor_id,b.fingerprint)=
      (j.location_id,(snap->>'sourceCapture')::uuid,j.created_by_clerk_user_id,snap->>'fingerprint');
    IF combined<>'[]'::jsonb THEN
      INSERT INTO studio.studio_transcript_correction_revisions(location_id,record_id,capture_id,source_capture_id,original_hash,changes,transcript,actor_id)
      SELECT j.location_id,(j.payload->>'recordId')::uuid,(snap->>'capture')::uuid,(snap->>'sourceCapture')::uuid,snap->>'originalHash',
        applied,studio.studio_render_transcript_correction(snap->'speech',applied),j.created_by_clerk_user_id
      FROM (SELECT coalesce((SELECT v.changes FROM studio.studio_transcript_correction_revisions v WHERE v.id=(snap->>'prior')::uuid),'[]')||combined AS applied) a;
      final_hash:=studio.studio_transcript_correction_input(j)->>'fingerprint';
    ELSE
      final_hash:=snap->>'fingerprint';
    END IF;
  END IF;

  INSERT INTO studio.studio_transcript_correction_batches(location_id,capture_id,source_capture_id,actor_id,fingerprint,
    batch,total_batches,group_count,check_hash,route,changes,result_fingerprint)
  VALUES(j.location_id,(snap->>'capture')::uuid,(snap->>'sourceCapture')::uuid,j.created_by_clerk_user_id,snap->>'fingerprint',
    batch_index,p_batches,p_groups,md5((p_body-'workerId'-'jobId'-'leaseToken')::text),checked_route,batch_changes,final_hash);
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION studio.studio_transcript_correction_device_ready(studio.studio_devices),
  studio.studio_transcript_correction_batch_state(studio.studio_jobs,jsonb),
  studio.studio_read_transcript_correction_batch(text,text,jsonb,text),
  studio.studio_apply_transcript_correction_batch(text,text,jsonb,text,jsonb,integer,integer)
FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_read_transcript_correction_batch(text,text,jsonb,text),
  studio.studio_apply_transcript_correction_batch(text,text,jsonb,text,jsonb,integer,integer) TO service_role;
REVOKE EXECUTE ON FUNCTION studio.studio_read_transcript_correction(text,text,jsonb,text),
  studio.studio_apply_transcript_correction(text,text,jsonb,text,jsonb) FROM service_role;

-- OCR completion queues the saved-evidence check on the capture owner's Mac.
-- Preserve manual backfill and normal job retry. The key is versioned to let
-- historical one-shot jobs (including skipped large plans) run the new protocol.
DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_request_transcript_correction(text,text,text,uuid,boolean)'::regprocedure);
  patched:=replace(def,$old$key:='transcript-correction:'||md5(jsonb_build_array(p_record_id,base,capture)::text);$old$,
    $new$key:='transcript-correction-batches:'||md5(jsonb_build_array(p_record_id,base,capture,p_actor)::text);$new$);
  patched:=replace(patched,$old$    AND d.revoked_at IS NULL AND d.processing_enabled AND NOT d.paused AND 'studio.video_transcribe'=any(d.allowed_kinds)
    AND d.desired_config#>>'{features,transcription}'='true' AND d.desired_config#>>'{features,text}'='true'
    AND coalesce(substring(d.report->>'version' from '^studio-companion-([0-9]{1,6})$')::int,0)>=98$old$,
    $new$    AND studio.studio_transcript_correction_device_ready(d)$new$);
  patched:=replace(patched,$old$'recordId',p_record_id,'transcriptionId',capture,$old$,
    $new$'recordId',p_record_id,'baseCaptureId',base,'transcriptionId',capture,$new$);
  IF patched NOT LIKE '%studio_transcript_correction_device_ready(d)%' OR patched NOT LIKE '%baseCaptureId%'
    OR patched NOT LIKE '%transcript-correction-batches:%' THEN RAISE EXCEPTION 'Missing batch backfill admission'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_video_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
  patched:=replace(def,$old$coalesce(substring(d.report->>'version' from '^studio-companion-([0-9]{1,6})$')::int,0)>=98)$old$,
    $new$p_body->>'textReady'='true' AND studio.studio_transcript_correction_device_ready(d))$new$);
  patched:=replace(patched,$old$AND EXISTS (
      SELECT FROM studio.studio_transcript_correction_receipts WHERE (job_id,lease_token)=(j.id,j.lease_token)
    )$old$,$new$AND studio.studio_transcript_correction_batch_state(j,'{}')->'done'='true'::jsonb$new$);
  -- A response lost after completion can acknowledge the same lease and result.
  patched:=replace(patched,$old$  if j.status<>'running' or j.lease_owner is distinct from p_body->>'workerId'$old$,
    $new$  IF p_operation='complete' AND j.payload->>'correctionOnly'='true' AND j.status='succeeded'
    AND j.lease_token=(p_body->>'leaseToken')::uuid AND j.result=p_body->'result' AND EXISTS (
      SELECT FROM studio.studio_job_events e WHERE (e.location_id,e.job_id,e.attempt,e.event,e.worker_id)=
        (j.location_id,j.id,j.attempts,'succeeded',p_body->>'workerId')
    ) THEN RETURN 'true'; END IF;
  if j.status<>'running' or j.lease_owner is distinct from p_body->>'workerId'$new$);
  IF patched NOT LIKE '%studio_transcript_correction_batch_state(j,%' OR patched NOT LIKE '%studio_transcript_correction_device_ready(d)%'
    OR patched NOT LIKE '%j.result=p_body->''result''%' THEN RAISE EXCEPTION 'Missing batch completion fence'; END IF;
  EXECUTE patched;
END $migration$;

CREATE INDEX studio_active_transcript_correction_jobs
  ON studio.studio_jobs (location_id,(payload->>'recordId'))
  WHERE kind='studio.video_transcribe' AND payload->>'correctionOnly'='true' AND status IN ('queued','running');

CREATE FUNCTION studio.studio_video_evidence_pending(p_location text,p_record uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT EXISTS (
    SELECT FROM studio.studio_video_transcriptions t
    JOIN studio.studio_jobs j ON (j.location_id,j.id)=(t.location_id,t.job_id)
    JOIN studio.studio_devices d ON d.id=j.device_id
    JOIN studio.studio_records r ON (r.location_id,r.id)=(t.location_id,t.record_id)
    WHERE (t.location_id,t.record_id)=(p_location,p_record) AND t.status IN ('queued','running')
      AND (r.payload->>'transcriptionId' IS NULL OR r.payload->>'transcriptionId'=t.id::text OR t.pass='slides')
      AND d.revoked_at IS NULL AND d.processing_enabled AND NOT d.paused
      AND ((j.status='running' AND j.lease_expires_at>statement_timestamp())
        OR (j.status='queued' AND d.seen_at>statement_timestamp()-interval '90 seconds'
          AND j.updated_at>statement_timestamp()-interval '5 minutes'))
  ) OR EXISTS (
    SELECT FROM studio.studio_jobs j JOIN studio.studio_devices d ON d.id=j.device_id
    JOIN studio.studio_records r ON (r.location_id,r.id)=(p_location,p_record)
    WHERE j.location_id=p_location AND j.kind='studio.video_transcribe' AND j.payload->>'correctionOnly'='true'
      AND j.payload->>'recordId'=p_record::text AND j.payload->>'baseCaptureId'=r.payload->>'transcriptionId'
      AND j.payload->>'transcriptionId'=studio.studio_knowledge_library_slide_capture(r)::text
      AND studio.studio_transcript_correction_device_ready(d)
      AND ((j.status='running' AND j.lease_expires_at>statement_timestamp())
        OR (j.status='queued' AND d.seen_at>statement_timestamp()-interval '90 seconds'
          AND j.updated_at>statement_timestamp()-interval '5 minutes'))
  )
$$;

DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_library_device_command(text,text,text,jsonb,text)'::regprocedure);
  patched:=regexp_replace(def,$old$x.job_id is null AND NOT EXISTS \(.*?\) order by x.record_id$old$,
    'x.job_id is null AND NOT studio.studio_video_evidence_pending(x.location_id,x.record_id) order by x.record_id','s');
  patched:=replace(patched,$old$and kind='studio.library_summary' and status='queued' and run_after<=$old$,
    $new$and kind='studio.library_summary' and status='queued'
    AND NOT studio.studio_video_evidence_pending(location_id,(payload->>'recordId')::uuid) and run_after<=$new$);
  IF patched NOT LIKE '%studio_video_evidence_pending(x.location_id,x.record_id)%'
    OR patched NOT LIKE '%studio_video_evidence_pending(location_id,(payload%'
    THEN RAISE EXCEPTION 'Missing summary evidence barrier'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_import_knowledge_advance(text,uuid,uuid)'::regprocedure);
  patched:=replace(def,$old$ IF i.transcription_wait IS NOT NULL THEN$old$,
    $new$ IF studio.studio_knowledge_is_library_video(r) AND studio.studio_video_evidence_pending(p_location,p_record) THEN RETURN; END IF;
 IF i.transcription_wait IS NOT NULL THEN$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing direct intake evidence barrier'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_queue_knowledge_intake(text,text,text,uuid,uuid,uuid,text,uuid,text,uuid)'::regprocedure);
  patched:=replace(def,$old$  IF p_watch IS NULL THEN$old$,
    $new$  IF studio.studio_knowledge_is_library_video(r) AND studio.studio_video_evidence_pending(p_location,p_source) THEN RETURN NULL; END IF;
  IF p_watch IS NULL THEN$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing intake queue evidence barrier'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_agent_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
  patched:=replace(def,$old$AND studio.studio_video_job_destination_allowed(studio_jobs)$old$,
    $new$AND studio.studio_video_job_destination_allowed(studio_jobs)
         AND NOT EXISTS (SELECT FROM studio.studio_knowledge_agent_intakes i
           JOIN studio.studio_records r ON (r.location_id,r.id)=(i.location_id,i.source_id)
           WHERE (i.location_id,i.job_id)=(studio_jobs.location_id,studio_jobs.id)
             AND studio.studio_knowledge_is_library_video(r)
             AND studio.studio_video_evidence_pending(r.location_id,r.id))$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing intake claim evidence barrier'; END IF;
  EXECUTE patched;

  -- Reuse the authorized watch offer without tying it to a particular trigger order.
  def:=pg_get_functiondef('studio.studio_intake_youtube_transcript()'::regprocedure);
  patched:=replace(def,'studio_intake_youtube_transcript()','studio_offer_video_watch_intake(p_location text,p_record uuid)');
  patched:=replace(patched,'RETURNS trigger','RETURNS void');
  patched:=replace(replace(patched,'NEW.location_id','p_location'),'NEW.record_id','p_record');
  patched:=replace(patched,'RETURN NEW;','RETURN;');
  IF patched NOT LIKE '%studio_offer_video_watch_intake(p_location text,p_record uuid)%'
    THEN RAISE EXCEPTION 'Missing channel watch intake offer'; END IF;
  EXECUTE patched;
END $migration$;

CREATE FUNCTION studio.studio_release_video_intake(p_location text,p_record uuid,p_offer_watch boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF studio.studio_video_evidence_pending(p_location,p_record) THEN RETURN; END IF;
  BEGIN
    PERFORM studio.studio_import_knowledge_advance(p_location,p_record);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'Video destination advance failed: %',SQLERRM;
  END;
  IF p_offer_watch THEN
    BEGIN
      PERFORM studio.studio_offer_video_watch_intake(p_location,p_record);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'Video watch advance failed: %',SQLERRM;
    END;
  END IF;
END $$;

CREATE FUNCTION studio.studio_after_video_evidence_capture() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NEW.status IN ('ready','partial') AND NEW.visual_status='ready'
    AND (OLD.status IS DISTINCT FROM NEW.status OR OLD.visual_status IS DISTINCT FROM NEW.visual_status) AND EXISTS (
    SELECT FROM studio.studio_devices d WHERE (d.location_id,d.app,d.created_by)=(NEW.location_id,NEW.actor_app,NEW.actor_id)
      AND d.seen_at>statement_timestamp()-interval '90 seconds' AND studio.studio_transcript_correction_device_ready(d)
  ) THEN
    BEGIN
      PERFORM studio.studio_request_transcript_correction(NEW.location_id,NEW.actor_app,NEW.actor_id,NEW.record_id,false);
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
  END IF;
  IF OLD.status='running' AND NEW.status IN ('ready','partial') AND NEW.pass='full' AND NEW.transcript_applied
    AND EXISTS (SELECT FROM studio.studio_records WHERE (location_id,id)=(NEW.location_id,NEW.record_id)
      AND NOT archived AND deleted_at IS NULL AND payload->>'transcriptionId'=NEW.id::text) THEN
    BEGIN
      PERFORM studio.studio_request_library_summary(NEW.location_id,NEW.actor_app,NEW.actor_id,NEW.record_id);
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
  END IF;
  PERFORM studio.studio_release_video_intake(NEW.location_id,NEW.record_id,
    (NOT OLD.transcript_applied AND NEW.transcript_applied)
    OR (NEW.status IN ('ready','partial') AND (NEW.transcript_applied OR NEW.visual_status='ready')
      AND (OLD.status IS DISTINCT FROM NEW.status OR OLD.visual_status IS DISTINCT FROM NEW.visual_status)));
  RETURN NEW;
END $$;

DROP TRIGGER studio_summary_after_video_capture ON studio.studio_video_transcriptions;
DROP TRIGGER studio_intake_youtube_transcript ON studio.studio_video_transcriptions;
DROP TRIGGER studio_import_knowledge_transcription ON studio.studio_video_transcriptions;
CREATE TRIGGER studio_after_video_evidence_capture
  AFTER UPDATE OF status,transcript_applied,visual_status ON studio.studio_video_transcriptions
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status OR OLD.transcript_applied IS DISTINCT FROM NEW.transcript_applied
    OR OLD.visual_status IS DISTINCT FROM NEW.visual_status)
  EXECUTE FUNCTION studio.studio_after_video_evidence_capture();

CREATE FUNCTION studio.studio_after_video_correction() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM studio.studio_release_video_intake(NEW.location_id,(NEW.payload->>'recordId')::uuid,true);
  RETURN NEW;
END $$;
CREATE TRIGGER studio_after_video_correction AFTER UPDATE OF status ON studio.studio_jobs
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status IN ('succeeded','failed','dead','cancelled')
    AND NEW.kind='studio.video_transcribe' AND NEW.payload->>'correctionOnly'='true')
  EXECUTE FUNCTION studio.studio_after_video_correction();

REVOKE ALL ON FUNCTION studio.studio_video_evidence_pending(text,uuid),studio.studio_offer_video_watch_intake(text,uuid),
  studio.studio_release_video_intake(text,uuid,boolean),studio.studio_after_video_evidence_capture(),studio.studio_after_video_correction()
FROM PUBLIC,anon,authenticated,service_role;
