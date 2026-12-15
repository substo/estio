-- Keep immutable transcript overlays separate from the original chunks and citation input.
CREATE TABLE studio.studio_transcript_correction_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  location_id text NOT NULL,
  record_id uuid NOT NULL,
  capture_id uuid NOT NULL,
  source_capture_id uuid NOT NULL,
  original_hash text NOT NULL,
  ordinal bigint GENERATED ALWAYS AS IDENTITY,
  changes jsonb NOT NULL,
  transcript text NOT NULL,
  actor_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (location_id,record_id) REFERENCES studio.studio_records(location_id,id) ON DELETE CASCADE,
  FOREIGN KEY (location_id,capture_id) REFERENCES studio.studio_video_transcriptions(location_id,id) ON DELETE CASCADE,
  FOREIGN KEY (location_id,source_capture_id) REFERENCES studio.studio_video_transcriptions(location_id,id) ON DELETE CASCADE
);
CREATE INDEX studio_transcript_correction_current
  ON studio.studio_transcript_correction_revisions(location_id,record_id,capture_id,ordinal DESC);
ALTER TABLE studio.studio_transcript_correction_revisions ENABLE ROW LEVEL SECURITY;

CREATE TABLE studio.studio_transcript_correction_undos (
  location_id text NOT NULL,
  capture_id uuid NOT NULL,
  chunk_index integer NOT NULL,
  segment integer NOT NULL,
  start_offset integer NOT NULL,
  end_offset integer NOT NULL,
  actor_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (location_id,capture_id,chunk_index,segment,start_offset,end_offset),
  FOREIGN KEY (location_id,capture_id) REFERENCES studio.studio_video_transcriptions(location_id,id) ON DELETE CASCADE
);
ALTER TABLE studio.studio_transcript_correction_undos ENABLE ROW LEVEL SECURITY;

CREATE TABLE studio.studio_transcript_correction_receipts (
  job_id uuid NOT NULL REFERENCES studio.studio_jobs(id) ON DELETE CASCADE,
  lease_token uuid NOT NULL,
  location_id text NOT NULL,
  capture_id uuid NOT NULL,
  check_hash text NOT NULL,
  PRIMARY KEY(job_id,lease_token),
  FOREIGN KEY (location_id,capture_id) REFERENCES studio.studio_video_transcriptions(location_id,id) ON DELETE CASCADE
);
ALTER TABLE studio.studio_transcript_correction_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON studio.studio_transcript_correction_revisions,studio.studio_transcript_correction_undos,
  studio.studio_transcript_correction_receipts FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION studio.studio_current_transcript_correction(r studio.studio_records)
RETURNS studio.studio_transcript_correction_revisions
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT v FROM studio.studio_transcript_correction_revisions v
  JOIN studio.studio_video_transcriptions t ON (t.location_id,t.id)=(v.location_id,v.capture_id)
  WHERE (v.location_id,v.record_id)=(r.location_id,r.id)
    AND v.capture_id::text=r.payload->>'transcriptionId'
    AND t.video_id=studio.studio_video_id_of(r.source_url) AND r.payload->>'transcriptOrigin'='mac_local'
    AND v.original_hash=md5(r.payload->>'transcript')
    AND r.deleted_at IS NULL
  ORDER BY v.ordinal DESC LIMIT 1
$$;

-- A lease uses the same device, Account and lock order as video completion.
CREATE FUNCTION studio.studio_transcript_correction_job(p_token_hash text,p_app text,p_body jsonb,p_estio_authorized_by text)
RETURNS studio.studio_jobs LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d studio.studio_devices; j studio.studio_jobs;
BEGIN
  SELECT * INTO d FROM studio.studio_devices WHERE token_hash=p_token_hash AND app=p_app AND revoked_at IS NULL;
  IF NOT FOUND OR (d.app='estio' AND p_estio_authorized_by IS DISTINCT FROM d.created_by) THEN
    RAISE EXCEPTION 'Device authentication failed' USING errcode='42501';
  END IF;
  PERFORM studio.studio_lock_ai_manager(d.location_id,d.app,d.created_by);
  SELECT * INTO d FROM studio.studio_devices WHERE id=d.id AND revoked_at IS NULL AND NOT paused
    AND processing_enabled AND 'studio.video_transcribe'=any(allowed_kinds) FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO j FROM studio.studio_jobs WHERE id=(p_body->>'jobId')::uuid AND location_id=d.location_id
    AND device_id=d.id AND execution_target='device' AND kind='studio.video_transcribe'
    AND created_by_clerk_user_id=d.created_by AND status='running'
    AND lease_owner=p_body->>'workerId' AND lease_token=(p_body->>'leaseToken')::uuid
    AND lease_expires_at>clock_timestamp() FOR UPDATE;
  RETURN j;
END $$;

CREATE FUNCTION studio.studio_transcript_correction_input(j studio.studio_jobs)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r studio.studio_records; t studio.studio_video_transcriptions; base studio.studio_video_transcriptions;
  prior studio.studio_transcript_correction_revisions; snapshot jsonb; speech jsonb; sources jsonb; excluded jsonb;
BEGIN
  IF j.id IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO t FROM studio.studio_video_transcriptions WHERE location_id=j.location_id
    AND id=(j.payload->>'transcriptionId')::uuid AND record_id=(j.payload->>'recordId')::uuid
    AND CASE WHEN j.payload->>'correctionOnly'='true' THEN status IN ('ready','partial') AND visual_status='ready'
      ELSE job_id=j.id AND status='running' END FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO r FROM studio.studio_records WHERE location_id=t.location_id AND id=t.record_id AND kind='reference'
    AND deleted_at IS NULL AND NOT archived AND payload->>'transcriptOrigin'='mac_local' AND studio.studio_video_id_of(source_url)=t.video_id FOR UPDATE;
  IF NOT FOUND OR (j.payload->>'correctionOnly'='true' AND t.id IS DISTINCT FROM studio.studio_knowledge_library_slide_capture(r))
    THEN RETURN NULL; END IF;
  SELECT * INTO base FROM studio.studio_video_transcriptions WHERE location_id=r.location_id AND record_id=r.id
    AND id::text=r.payload->>'transcriptionId' AND video_id=t.video_id AND transcript_applied
    AND (status IN ('running','ready','partial') OR (status='failed' AND error_code='worker_lease_expired')) FOR SHARE;
  IF NOT FOUND OR (base.id<>t.id AND (t.pass<>'slides' OR base.created_at>t.created_at OR EXISTS (
    SELECT FROM (SELECT chunk_index,segments FROM studio.studio_video_transcript_chunks WHERE (location_id,transcription_id)=(t.location_id,t.id)) redo
    FULL JOIN (SELECT chunk_index,segments FROM studio.studio_video_transcript_chunks WHERE (location_id,transcription_id)=(base.location_id,base.id)) original USING(chunk_index)
    WHERE redo.segments IS DISTINCT FROM original.segments
  ))) THEN RETURN NULL; END IF;

  prior:=studio.studio_current_transcript_correction(r);
  SELECT jsonb_agg(s.value||jsonb_build_object('chunkIndex',c.chunk_index,'segment',s.ord) ORDER BY c.chunk_index,s.ord)
    INTO speech FROM studio.studio_video_transcript_chunks c, LATERAL jsonb_array_elements(c.segments) WITH ORDINALITY s(value,ord)
    WHERE (c.location_id,c.transcription_id)=(base.location_id,base.id);
  IF speech IS NULL OR studio.studio_render_transcript_correction(speech,'[]') IS DISTINCT FROM r.payload->>'transcript'
    THEN RETURN NULL; END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object('key',key,'version',md5(jsonb_build_array(body,ranges)::text),'kind',kind,'text',body,'ranges',ranges)
    ORDER BY kind,key),'[]') INTO sources FROM (
    SELECT 'slide' AS kind, frame_index::text AS key, ocr_text AS body,
      coalesce(occurrences,jsonb_build_array(jsonb_build_object('start',scene_start,'end',scene_end))) AS ranges
    FROM studio.studio_video_frames WHERE (location_id,transcription_id)=(t.location_id,t.id) AND status='verified'
    UNION ALL
    SELECT field,field,body,'[]'::jsonb FROM (VALUES
      ('title',coalesce(nullif(t.source_meta->>'title',''),nullif(base.source_meta->>'title',''),r.title)),
      ('description',coalesce(nullif(t.source_meta->>'description',''),nullif(base.source_meta->>'description',''),
        nullif(r.payload->>'description',''),r.payload->>'sourceDescription')),
      ('channel',coalesce(nullif(t.source_meta->>'channel',''),nullif(base.source_meta->>'channel',''),r.payload->>'channelName',
        r.payload->>'channelTitle',r.payload->>'channel_name',r.payload->>'authorName'))
    ) metadata(field,body)
  ) evidence WHERE btrim(body)<>'';
  SELECT coalesce(jsonb_agg(jsonb_build_object('chunkIndex',a.chunk_index,'segment',a.segment,'from',a.start_offset,'through',a.end_offset)
    ORDER BY a.chunk_index,a.segment,a.start_offset,a.end_offset),'[]') INTO excluded
  FROM (
    SELECT DISTINCT (current.value->>'chunkIndex')::integer AS chunk_index,(current.value->>'segment')::integer AS segment,
      u.start_offset,u.end_offset
    FROM studio.studio_transcript_correction_undos u
    JOIN studio.studio_video_transcriptions previous ON (previous.location_id,previous.id)=(u.location_id,u.capture_id)
    JOIN studio.studio_video_transcript_chunks c ON (c.location_id,c.transcription_id,c.chunk_index)=(u.location_id,u.capture_id,u.chunk_index)
    JOIN LATERAL (SELECT c.segments->(u.segment-1) AS value) original ON true
    JOIN LATERAL jsonb_array_elements(speech) current ON current.value-ARRAY['chunkIndex','segment']=original.value
    WHERE (previous.location_id,previous.record_id,previous.video_id)=(base.location_id,base.record_id,base.video_id)
      AND (u.capture_id<>base.id OR ((current.value->>'chunkIndex')::integer,(current.value->>'segment')::integer)=(u.chunk_index,u.segment))
  ) a;

  snapshot:=jsonb_build_object('capture',base.id,'sourceCapture',t.id,'prior',prior.id,
    'speech',speech,'originalHash',md5(r.payload->>'transcript'),'sources',sources,'excluded',excluded||coalesce(prior.changes,'[]'));
  RETURN snapshot||jsonb_build_object('fingerprint',md5(snapshot::text),
    'route',studio.studio_device_local_ai_route((SELECT d FROM studio.studio_devices d WHERE d.id=j.device_id),'research'));
END $$;

CREATE FUNCTION studio.studio_read_transcript_correction(p_token_hash text,p_app text,p_body jsonb,p_estio_authorized_by text)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  SELECT studio.studio_transcript_correction_input(studio.studio_transcript_correction_job(p_token_hash,p_app,p_body,p_estio_authorized_by))
$$;

-- Build each revision from the sealed original chunks. Use character offsets for Unicode.
CREATE FUNCTION studio.studio_render_transcript_correction(p_speech jsonb,p_changes jsonb)
RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE s jsonb; c jsonb; line text; marker integer; result text[]:='{}';
BEGIN
  FOR s IN SELECT value FROM jsonb_array_elements(p_speech) LOOP
    line:=s->>'text';
    marker:=char_length(line);
    FOR c IN SELECT value FROM jsonb_array_elements(p_changes)
      WHERE value->'chunkIndex'=s->'chunkIndex' AND value->'segment'=s->'segment'
      ORDER BY (value->>'from')::integer DESC LOOP
      IF (c->>'from')::integer<0 OR (c->>'through')::integer<= (c->>'from')::integer OR (c->>'through')::integer>marker
        OR substr(line,(c->>'from')::integer+1,(c->>'through')::integer-(c->>'from')::integer) IS DISTINCT FROM c->>'original' THEN
        RAISE EXCEPTION 'Invalid correction span' USING errcode='22023';
      END IF;
      line:=overlay(line placing c->>'replacement' from (c->>'from')::integer+1 for (c->>'through')::integer-(c->>'from')::integer);
      marker:=(c->>'from')::integer;
    END LOOP;
    result:=array_append(result,to_char(make_interval(secs=>floor((s->>'start')::numeric)::double precision),'[HH24:MI:SS] ')||line);
  END LOOP;
  RETURN array_to_string(result,E'\n');
END $$;

CREATE FUNCTION studio.studio_apply_transcript_correction(p_token_hash text,p_app text,p_body jsonb,p_estio_authorized_by text,
  p_changes jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j studio.studio_jobs; snap jsonb; prior jsonb; c jsonb; evidence jsonb; item jsonb; proof jsonb;
  checked_route jsonb; changes jsonb; receipt text; digest text:=md5((p_body-'workerId'-'jobId'-'leaseToken')::text);
BEGIN
  j:=studio.studio_transcript_correction_job(p_token_hash,p_app,p_body,p_estio_authorized_by);
  IF j.id IS NULL THEN RETURN false; END IF;
  snap:=studio.studio_transcript_correction_input(j);
  IF snap IS NULL THEN RETURN false; END IF;
  SELECT check_hash INTO receipt FROM studio.studio_transcript_correction_receipts WHERE (job_id,lease_token)=(j.id,j.lease_token);
  IF FOUND THEN RETURN receipt=digest; END IF;
  IF p_body->>'fingerprint' IS DISTINCT FROM snap->>'fingerprint' THEN RETURN false; END IF;
  IF jsonb_typeof(p_changes) IS DISTINCT FROM 'array' OR jsonb_typeof(p_body->'ids') IS DISTINCT FROM 'array'
    OR jsonb_array_length(p_changes)>60 OR jsonb_array_length(p_changes)<>jsonb_array_length(p_body->'ids') THEN
    RAISE EXCEPTION 'Invalid correction choices' USING errcode='22023';
  END IF;
  IF p_body ? 'provider' THEN
    checked_route:=studio.studio_check_local_route_actual(snap->'route',p_body);
  ELSIF jsonb_array_length(p_changes)>0 THEN
    RAISE EXCEPTION 'A correction needs an admitted check' USING errcode='22023';
  END IF;

  changes:='[]';
  FOR c IN SELECT value FROM jsonb_array_elements(p_changes) LOOP
    evidence:=c->'evidence';
    SELECT value INTO item FROM jsonb_array_elements(snap->'sources') WHERE value->'key'=evidence->'key'
      AND value->'kind'=evidence->'kind' AND value->'version'=evidence->'version';
    IF item IS NULL OR evidence->'ranges' IS DISTINCT FROM item->'ranges'
      OR (evidence->>'from')::integer<0 OR (evidence->>'through')::integer>char_length(item->>'text')
      OR (evidence->>'through')::integer<=(evidence->>'from')::integer
      OR substr(item->>'text',(evidence->>'from')::integer+1,(evidence->>'through')::integer-(evidence->>'from')::integer) IS DISTINCT FROM c->>'replacement'
      OR c->>'id' IS NULL OR NOT ((p_body->'ids') ? (c->>'id'))
      OR c->>'replacement' IS NOT DISTINCT FROM c->>'original'
      OR EXISTS (SELECT FROM jsonb_array_elements(snap->'excluded') x WHERE x->'chunkIndex'=c->'chunkIndex' AND x->'segment'=c->'segment'
        AND (x->>'from')::integer<(c->>'through')::integer AND (x->>'through')::integer>(c->>'from')::integer)
      OR NOT EXISTS (SELECT FROM jsonb_array_elements(snap->'speech') WITH ORDINALITY s(value,ord)
        WHERE s.value->'chunkIndex'=c->'chunkIndex' AND s.value->'segment'=c->'segment' AND s.ord=(c->>'line')::int+1) THEN
      RAISE EXCEPTION 'Correction lacks exact current evidence' USING errcode='22023';
    END IF;
    proof:=evidence||jsonb_build_object('capture',snap->'sourceCapture',
      'excerpt',substr(item->>'text',greatest(0,(evidence->>'from')::integer-45)+1,
        (evidence->>'through')::integer+45-greatest(0,(evidence->>'from')::integer-45)));
    changes:=changes||jsonb_build_array(c||jsonb_build_object('evidence',proof,'method','subscription_check','route',checked_route));
  END LOOP;

  IF changes<>'[]'::jsonb THEN
    SELECT v.changes INTO prior FROM studio.studio_transcript_correction_revisions v WHERE v.id=(snap->>'prior')::uuid;
    changes:=coalesce(prior,'[]')||changes;
    INSERT INTO studio.studio_transcript_correction_revisions(location_id,record_id,capture_id,source_capture_id,original_hash,changes,transcript,actor_id)
      VALUES(j.location_id,(j.payload->>'recordId')::uuid,(snap->>'capture')::uuid,(snap->>'sourceCapture')::uuid,snap->>'originalHash',
        changes,studio.studio_render_transcript_correction(snap->'speech',changes),j.created_by_clerk_user_id);
  END IF;
  INSERT INTO studio.studio_transcript_correction_receipts VALUES(j.id,j.lease_token,j.location_id,(snap->>'capture')::uuid,digest);
  RETURN true;
END $$;

CREATE FUNCTION studio.studio_undo_transcript_correction(p_location_id text,p_app text,p_actor text,p_record_id uuid,p_revision uuid,p_change text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r studio.studio_records; prior studio.studio_transcript_correction_revisions; c jsonb; speech jsonb; changes jsonb;
BEGIN
  PERFORM studio.studio_lock_location_member(p_location_id,p_app,p_actor);
  SELECT * INTO r FROM studio.studio_records WHERE location_id=p_location_id AND id=p_record_id
    AND kind='reference' AND NOT archived AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  prior:=studio.studio_current_transcript_correction(r);
  IF prior.id IS DISTINCT FROM p_revision THEN RETURN false; END IF;
  SELECT value INTO c FROM jsonb_array_elements(prior.changes) WHERE value->>'id'=p_change;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT coalesce(jsonb_agg(value ORDER BY ord),'[]') INTO changes
    FROM jsonb_array_elements(prior.changes) WITH ORDINALITY s(value,ord) WHERE value->>'id'<>p_change;
  SELECT jsonb_agg(s.value||jsonb_build_object('chunkIndex',a.chunk_index,'segment',s.ord) ORDER BY a.chunk_index,s.ord)
    INTO speech FROM studio.studio_video_transcript_chunks a,LATERAL jsonb_array_elements(a.segments) WITH ORDINALITY s(value,ord)
    WHERE (a.location_id,a.transcription_id)=(prior.location_id,prior.capture_id);
  IF speech IS NULL THEN RETURN false; END IF;
  INSERT INTO studio.studio_transcript_correction_undos(location_id,capture_id,chunk_index,segment,start_offset,end_offset,actor_id)
    VALUES(p_location_id,prior.capture_id,(c->>'chunkIndex')::integer,(c->>'segment')::integer,(c->>'from')::integer,(c->>'through')::integer,p_actor);
  INSERT INTO studio.studio_transcript_correction_revisions(location_id,record_id,capture_id,source_capture_id,original_hash,changes,transcript,actor_id)
    VALUES(prior.location_id,prior.record_id,prior.capture_id,prior.source_capture_id,prior.original_hash,changes,studio.studio_render_transcript_correction(speech,changes),p_actor);
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION studio.studio_current_transcript_correction(studio.studio_records),
  studio.studio_transcript_correction_job(text,text,jsonb,text),studio.studio_transcript_correction_input(studio.studio_jobs),
  studio.studio_render_transcript_correction(jsonb,jsonb),studio.studio_read_transcript_correction(text,text,jsonb,text),
  studio.studio_apply_transcript_correction(text,text,jsonb,text,jsonb),studio.studio_undo_transcript_correction(text,text,text,uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.studio_current_transcript_correction(studio.studio_records),
  studio.studio_read_transcript_correction(text,text,jsonb,text),studio.studio_apply_transcript_correction(text,text,jsonb,text,jsonb),
  studio.studio_undo_transcript_correction(text,text,text,uuid,uuid,text) TO service_role;

-- Even a device holding the original lease cannot change corrected ASR evidence.
CREATE FUNCTION studio.studio_guard_corrected_asr() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE loc text:=coalesce(NEW.location_id,OLD.location_id); capture uuid:=coalesce(NEW.transcription_id,OLD.transcription_id);
BEGIN
  IF TG_OP='UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN RETURN NEW; END IF;
  IF EXISTS (SELECT FROM studio.studio_video_transcriptions WHERE (location_id,id)=(loc,capture))
    AND EXISTS (SELECT FROM studio.studio_transcript_correction_revisions WHERE (location_id,capture_id)=(loc,capture)) THEN
    IF TG_OP='INSERT' AND EXISTS (SELECT FROM studio.studio_video_transcript_chunks c
      WHERE (c.location_id,c.transcription_id,c.chunk_index,c.segments)=(loc,capture,NEW.chunk_index,NEW.segments)) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Corrected speech capture is immutable' USING errcode='22023';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER studio_guard_corrected_asr BEFORE INSERT OR UPDATE OR DELETE ON studio.studio_video_transcript_chunks
  FOR EACH ROW EXECUTE FUNCTION studio.studio_guard_corrected_asr();

-- Keep the existing passages for the original transcript. Add one passage per changed line.
ALTER TABLE studio.studio_search_docs ADD COLUMN transcript_correction uuid
  REFERENCES studio.studio_transcript_correction_revisions(id) ON DELETE CASCADE;
CREATE INDEX studio_search_correction_record ON studio.studio_search_docs(location_id,record_id) WHERE transcript_correction IS NOT NULL;

CREATE FUNCTION studio.studio_index_transcript_correction() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  DELETE FROM studio.studio_search_docs WHERE (location_id,record_id)=(NEW.location_id,NEW.record_id)
    AND transcript_correction IS NOT NULL;
  INSERT INTO studio.studio_search_docs(location_id,record_id,scope,at_seconds,body,transcript_correction)
  SELECT NEW.location_id,NEW.record_id,'transcript',floor((s.value->>'start')::numeric),left(line.parts[1],4000),NEW.id
  FROM studio.studio_video_transcript_chunks c
  CROSS JOIN LATERAL jsonb_array_elements(c.segments) WITH ORDINALITY s(value,ord)
  CROSS JOIN LATERAL (SELECT regexp_match(split_part(NEW.transcript,E'\n',
    (SELECT coalesce(sum(jsonb_array_length(p.segments)),0)::integer FROM studio.studio_video_transcript_chunks p
      WHERE (p.location_id,p.transcription_id)=(c.location_id,c.transcription_id) AND p.chunk_index<c.chunk_index)+s.ord::integer),
    '^\[[0-9]{2}:[0-9]{2}:[0-9]{2}\] (.+)$') AS parts) line
  WHERE (c.location_id,c.transcription_id)=(NEW.location_id,NEW.capture_id) AND line.parts IS NOT NULL
    AND EXISTS (SELECT FROM jsonb_array_elements(NEW.changes) x WHERE (x->>'chunkIndex')::integer=c.chunk_index AND (x->>'segment')::integer=s.ord);
  RETURN NEW;
END $$;
CREATE TRIGGER studio_index_transcript_correction AFTER INSERT ON studio.studio_transcript_correction_revisions
  FOR EACH ROW EXECUTE FUNCTION studio.studio_index_transcript_correction();

CREATE FUNCTION studio.studio_clear_transcript_correction_index() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  DELETE FROM studio.studio_search_docs WHERE (location_id,record_id)=(NEW.location_id,NEW.id) AND transcript_correction IS NOT NULL;
  RETURN NEW;
END $$;
CREATE TRIGGER studio_clear_transcript_correction_index AFTER UPDATE ON studio.studio_records FOR EACH ROW
  WHEN (NEW.source_url IS DISTINCT FROM OLD.source_url OR NEW.payload->'transcriptionId' IS DISTINCT FROM OLD.payload->'transcriptionId')
  EXECUTE FUNCTION studio.studio_clear_transcript_correction_index();

REVOKE ALL ON FUNCTION studio.studio_guard_corrected_asr(),studio.studio_index_transcript_correction(),
  studio.studio_clear_transcript_correction_index() FROM PUBLIC;

-- A summary job reads the overlay under the same record lock as the original.
-- Do not start a pending summary while the capture can still deliver its correction.
DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_library_device_command(text,text,text,jsonb,text)'::regprocedure);
  patched:=replace(def,$old$x.job_id is null order by x.record_id$old$,
    $new$x.job_id is null AND NOT EXISTS (
      SELECT FROM studio.studio_video_transcriptions t WHERE (t.location_id,t.record_id)=(x.location_id,x.record_id)
        AND t.status IN ('queued','running')
    ) AND NOT EXISTS (
      SELECT FROM studio.studio_jobs v WHERE v.location_id=x.location_id AND v.kind='studio.video_transcribe'
        AND v.payload->>'correctionOnly'='true' AND v.payload->>'recordId'=x.record_id::text AND v.status='running'
    ) order by x.record_id$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing pending summary claim'; END IF;
  def:=patched;
  patched:=replace(def,$old$left(r.payload->>'transcript',20000)$old$,
    $new$left(coalesce((studio.studio_current_transcript_correction(r)).transcript,r.payload->>'transcript'),20000)$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing summary transcript input'; END IF;
  EXECUTE patched;
END $migration$;

-- Existing summary consent follows the new transcript revision. Keep finished job outputs.
CREATE FUNCTION studio.studio_refresh_corrected_summary() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE next_version bigint;
BEGIN
  UPDATE studio.studio_records SET version=version+1, updated_at=clock_timestamp(),
    payload=CASE WHEN EXISTS (SELECT FROM studio.studio_library_summary_requests q WHERE (q.location_id,q.record_id)=(NEW.location_id,NEW.record_id))
      THEN payload||'{"summaryStatus":"waiting_for_device"}'::jsonb ELSE payload END
    WHERE (location_id,id)=(NEW.location_id,NEW.record_id) RETURNING version INTO next_version;
  UPDATE studio.studio_jobs j SET status='cancelled',finished_at=clock_timestamp()
    FROM studio.studio_library_summary_requests q WHERE (q.location_id,q.record_id)=(NEW.location_id,NEW.record_id)
      AND q.job_id=j.id AND j.status='queued';
  UPDATE studio.studio_library_summary_requests SET job_id=NULL,record_version=next_version
    WHERE (location_id,record_id)=(NEW.location_id,NEW.record_id);
  RETURN NEW;
END $$;
CREATE TRIGGER studio_refresh_corrected_summary AFTER INSERT ON studio.studio_transcript_correction_revisions
  FOR EACH ROW EXECUTE FUNCTION studio.studio_refresh_corrected_summary();
REVOKE ALL ON FUNCTION studio.studio_refresh_corrected_summary() FROM PUBLIC;

-- One record at a time. Dry runs inspect the current capture and never enqueue work.
CREATE FUNCTION studio.studio_request_transcript_correction(p_location_id text,p_app text,p_actor text,p_record_id uuid,p_dry_run boolean DEFAULT true)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r studio.studio_records; t studio.studio_video_transcriptions; j studio.studio_jobs; device uuid; capture uuid; base uuid; key text;
BEGIN
  PERFORM studio.studio_lock_ai_manager(p_location_id,p_app,p_actor);
  SELECT * INTO r FROM studio.studio_records WHERE (location_id,id)=(p_location_id,p_record_id)
    AND kind='reference' AND NOT archived AND deleted_at IS NULL AND payload->>'transcriptOrigin'='mac_local' FOR UPDATE;
  IF NOT FOUND THEN RETURN '{"state":"unavailable"}'; END IF;
  capture:=studio.studio_knowledge_library_slide_capture(r);
  SELECT id INTO base FROM studio.studio_video_transcriptions WHERE (location_id,record_id)=(p_location_id,p_record_id)
    AND id::text=r.payload->>'transcriptionId' AND transcript_applied AND video_id=studio.studio_video_id_of(r.source_url);
  IF base IS NULL OR capture IS NULL OR NOT EXISTS (
    SELECT FROM studio.studio_video_frames WHERE (location_id,transcription_id)=(p_location_id,capture)
      AND status='verified' AND btrim(ocr_text)<>''
  ) THEN RETURN '{"state":"missing_evidence"}'; END IF;
  IF EXISTS (SELECT FROM studio.studio_video_transcriptions WHERE (location_id,record_id)=(p_location_id,p_record_id)
    AND status IN ('queued','running')) THEN RETURN '{"state":"capture_in_progress"}'; END IF;
  key:='transcript-correction:'||md5(jsonb_build_array(p_record_id,base,capture)::text);
  SELECT * INTO j FROM studio.studio_jobs WHERE location_id=p_location_id AND idempotency_key=key;
  IF FOUND THEN RETURN jsonb_build_object('state',j.status,'jobId',j.id,'capture',base,'slides',capture); END IF;
  IF p_dry_run IS DISTINCT FROM false THEN RETURN jsonb_build_object('state','eligible','capture',base,'slides',capture); END IF;

  SELECT d.id INTO device FROM studio.studio_devices d WHERE d.location_id=p_location_id AND d.app=p_app AND d.created_by=p_actor
    AND d.revoked_at IS NULL AND d.processing_enabled AND NOT d.paused AND 'studio.video_transcribe'=any(d.allowed_kinds)
    AND d.desired_config#>>'{features,transcription}'='true' AND d.desired_config#>>'{features,text}'='true'
    AND coalesce(substring(d.report->>'version' from '^studio-companion-([0-9]{1,6})$')::int,0)>=98
    ORDER BY d.seen_at DESC NULLS LAST,d.id LIMIT 1;
  IF device IS NULL THEN RETURN '{"state":"mac_unavailable"}'; END IF;
  SELECT * INTO t FROM studio.studio_video_transcriptions WHERE (location_id,id)=(p_location_id,capture);
  j:=studio.studio_enqueue_job(p_location_id,'studio.video_transcribe',jsonb_build_object('correctionOnly',true,
    'recordId',p_record_id,'transcriptionId',capture,'videoId',t.video_id,'pass','slides'),key,p_actor,5);
  UPDATE studio.studio_jobs SET execution_target='device',device_id=device WHERE id=j.id;
  RETURN jsonb_build_object('state','queued','jobId',j.id,'capture',base,'slides',capture);
END $$;

DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_video_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
  patched:=replace(def,$old$order by (jsonb_typeof(payload->'gate')='object'),created_at$old$,
    $new$AND (payload->>'correctionOnly' IS DISTINCT FROM 'true'
       OR coalesce(substring(d.report->>'version' from '^studio-companion-([0-9]{1,6})$')::int,0)>=98)
     order by (payload->>'correctionOnly' IS NOT DISTINCT FROM 'true'),(jsonb_typeof(payload->'gate')='object'),created_at$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing correction backfill claim selector'; END IF;
  def:=patched;
  patched:=replace(def,
    $old$  select * into t from studio.studio_video_transcriptions where location_id=d.location_id and id=(j.payload->>'transcriptionId')::uuid and job_id=j.id for update;$old$,
    $new$  IF j.payload->>'correctionOnly'='true' THEN
    IF p_operation='extend' THEN
      RETURN to_jsonb(studio.studio_extend_job_lease(j.id,j.lease_owner,j.lease_token,(p_body->>'leaseSeconds')::int));
    ELSIF p_operation='fail' THEN
      RETURN to_jsonb(studio.studio_fail_job(j.id,j.lease_owner,j.lease_token,p_body#>>'{failure,code}',
        p_body#>>'{failure,message}',(p_body#>>'{failure,retryable}')::boolean,(p_body#>>'{failure,retryAfterSeconds}')::integer));
    ELSIF p_operation='complete' AND p_body->'result'='{"transcriptCorrection":true}'::jsonb AND EXISTS (
      SELECT FROM studio.studio_transcript_correction_receipts WHERE (job_id,lease_token)=(j.id,j.lease_token)
    ) THEN
      RETURN to_jsonb(studio.studio_complete_job(j.id,j.lease_owner,j.lease_token,p_body->'result'));
    END IF;
    RETURN 'false';
  END IF;
  select * into t from studio.studio_video_transcriptions where location_id=d.location_id and id=(j.payload->>'transcriptionId')::uuid and job_id=j.id for update;$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing correction backfill completion selector'; END IF;
  EXECUTE patched;
END $migration$;

REVOKE ALL ON FUNCTION studio.studio_request_transcript_correction(text,text,text,uuid,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.studio_request_transcript_correction(text,text,text,uuid,boolean) TO service_role;

-- Corrected citations can pin the immutable revision without altering an ASR anchor.
-- Positions use 0-based character offsets within the corrected segment, excluding its timestamp.
CREATE FUNCTION studio.studio_corrected_transcript_quote(p_location_id text,p_record_id uuid,p_revision uuid,
  p_capture uuid,p_chunk integer,p_segment integer,p_start integer,p_end integer,p_quote text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT coalesce((
    SELECT CASE WHEN p_start>=0 AND p_end>p_start AND char_length(p_quote)=p_end-p_start
      THEN substr(substring(line from 12),p_start+1,p_end-p_start)=p_quote ELSE false END
    FROM studio.studio_transcript_correction_revisions v
    JOIN studio.studio_video_transcript_chunks c ON (c.location_id,c.transcription_id,c.chunk_index)=(v.location_id,v.capture_id,p_chunk)
    CROSS JOIN LATERAL (SELECT split_part(v.transcript,E'\n',
      (SELECT coalesce(sum(jsonb_array_length(prior.segments)),0)::integer FROM studio.studio_video_transcript_chunks prior
       WHERE (prior.location_id,prior.transcription_id)=(c.location_id,c.transcription_id) AND prior.chunk_index<p_chunk)+p_segment) AS line) l
    WHERE (v.location_id,v.record_id,v.id,v.capture_id)=(p_location_id,p_record_id,p_revision,p_capture)
      AND p_segment BETWEEN 1 AND jsonb_array_length(c.segments)
  ),false)
$$;
REVOKE ALL ON FUNCTION studio.studio_corrected_transcript_quote(text,uuid,uuid,uuid,integer,integer,integer,integer,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.studio_corrected_transcript_quote(text,uuid,uuid,uuid,integer,integer,integer,integer,text) TO service_role;

-- Completion can add speech to a source that had no summary evidence when imported.
-- Both full success and an OCR failure may now release a source summary.
CREATE FUNCTION studio.studio_summary_after_video_capture() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF EXISTS (SELECT FROM studio.studio_records WHERE (location_id,id)=(NEW.location_id,NEW.record_id)
    AND NOT archived AND deleted_at IS NULL AND payload->>'transcriptionId'=NEW.id::text) THEN
    BEGIN
      PERFORM studio.studio_request_library_summary(NEW.location_id,NEW.actor_app,NEW.actor_id,NEW.record_id);
    EXCEPTION WHEN insufficient_privilege THEN
      -- Revoked authority cannot request a summary. The capture still completes.
      NULL;
    END;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER studio_summary_after_video_capture AFTER UPDATE OF status ON studio.studio_video_transcriptions
  FOR EACH ROW WHEN (OLD.status='running' AND NEW.status IN ('ready','partial') AND NEW.pass='full' AND NEW.transcript_applied)
  EXECUTE FUNCTION studio.studio_summary_after_video_capture();
REVOKE ALL ON FUNCTION studio.studio_summary_after_video_capture() FROM PUBLIC;
