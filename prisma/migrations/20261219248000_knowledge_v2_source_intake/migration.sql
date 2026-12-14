-- A source item lives in a subject-source binding. Its versions are per readable
-- part, so a newer body cannot acknowledge unread slides (or the reverse).
ALTER TABLE studio.studio_knowledge_agent_intakes
  ADD COLUMN source_item jsonb,
  ADD COLUMN source_fingerprint text,
  ADD COLUMN source_goal text,
  ADD COLUMN source_outcome jsonb;
CREATE INDEX studio_knowledge_intake_source_position ON studio.studio_knowledge_agent_intakes
  (location_id,(source_item->>'bindingId'),(source_item->>'key'),part,source_fingerprint)
  WHERE source_item IS NOT NULL;

CREATE FUNCTION studio.studio_knowledge_source_goal(p_location text,p_subject uuid)
RETURNS text LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT encode(sha256(convert_to(coalesce(payload#>'{subject,goal}','null')::text,'UTF8')),'hex')
  FROM studio.studio_knowledge_topics WHERE (location_id,id,subject_id)=(p_location,p_subject,p_subject)
$$;

-- Reconstruct the exact display text from verified media rows. Offsets are
-- measured in the body supplied to the agent. Segment and frame positions
-- come from the collector, including fractional seconds.
CREATE FUNCTION studio.studio_knowledge_source_media(r studio.studio_records,p_part text)
RETURNS TABLE(body text,positions jsonb)
LANGUAGE sql STABLE SET search_path='' AS $$
 WITH slide_run AS (
   SELECT t.id FROM studio.studio_video_transcriptions t
   WHERE p_part='slides' AND (t.location_id,t.record_id)=(r.location_id,r.id)
     AND t.status IN ('ready','partial') AND t.visual_status='ready'
     AND (NOT r.payload ? 'transcriptionId' OR t.id::text=r.payload->>'transcriptionId' OR (t.pass='slides' AND EXISTS (
       SELECT FROM studio.studio_video_transcriptions base
       WHERE (base.location_id,base.record_id)=(r.location_id,r.id) AND base.id::text=r.payload->>'transcriptionId'
         AND base.created_at<=t.created_at AND NOT EXISTS (
           SELECT FROM (
             SELECT chunk_index,segments FROM studio.studio_video_transcript_chunks
             WHERE (location_id,transcription_id)=(t.location_id,t.id)
           ) redo FULL JOIN (
             SELECT chunk_index,segments FROM studio.studio_video_transcript_chunks
             WHERE (location_id,transcription_id)=(base.location_id,base.id)
           ) original USING(chunk_index)
           WHERE redo.segments IS DISTINCT FROM original.segments))))
   ORDER BY t.created_at DESC,t.id LIMIT 1
 ), entries AS (
   SELECT row_number() OVER (ORDER BY c.chunk_index,s.ord) AS ordinal,E'\n' AS sep,
     btrim(s.value->>'text') AS text,(s.value->>'start')::numeric AS at,
     jsonb_build_object('type','speech','start_sec',s.value->'start','end_sec',s.value->'end',
       'transcriptionId',t.id,'chunkIndex',c.chunk_index,'segment',s.ord,'sourceCapturedAt',t.created_at) AS position
   FROM studio.studio_video_transcriptions t JOIN studio.studio_video_transcript_chunks c
     ON (c.location_id,c.transcription_id)=(t.location_id,t.id)
   CROSS JOIN LATERAL jsonb_array_elements(c.segments) WITH ORDINALITY s(value,ord)
   WHERE p_part='body' AND t.location_id=r.location_id AND t.record_id=r.id AND t.transcript_applied
     AND t.id::text=r.payload->>'transcriptionId'
   UNION ALL
   SELECT row_number() OVER (ORDER BY f.time_seconds,f.frame_index),E'\n\n',btrim(f.ocr_text),f.time_seconds,
     jsonb_build_object('type','ocr','start_sec',f.time_seconds,'slide',f.frame_index+1,
       'transcriptionId',f.transcription_id,'frameIndex',f.frame_index,'sourceCapturedAt',f.created_at)
   FROM studio.studio_video_frames f JOIN slide_run t ON t.id=f.transcription_id
   WHERE f.location_id=r.location_id AND f.status='verified' AND btrim(f.ocr_text)<>''
 ), lines AS (
   SELECT *, '['||lpad(floor(at/3600)::text,2,'0')||':'||
     lpad(floor((at%3600)/60)::text,2,'0')||':'||lpad(floor(at%60)::text,2,'0')||'] ' AS prefix
   FROM entries
 ), offsets AS (
   SELECT *,coalesce(sum(char_length(prefix||text||sep))
     OVER (ORDER BY ordinal ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING),0) AS offset_chars FROM lines
 )
 SELECT string_agg(prefix||text,sep ORDER BY ordinal),
   jsonb_agg(position||jsonb_build_object('from',offset_chars+char_length(prefix),
     'through',offset_chars+char_length(prefix||text)) ORDER BY ordinal)
 FROM offsets
$$;

CREATE FUNCTION studio.studio_knowledge_source_version(r studio.studio_records,p_part text)
RETURNS TABLE(body text,positions jsonb,fingerprint text)
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT b.body,m.positions,encode(sha256(convert_to(jsonb_build_array(
   r.source_url,b.body,r.payload#>'{knowledgeWatch,fingerprint}',(
     SELECT jsonb_agg(pos.value-ARRAY['transcriptionId','chunkIndex','segment','sourceCapturedAt'] ORDER BY pos.ord)
     FROM jsonb_array_elements(m.positions) WITH ORDINALITY pos(value,ord)))::text,'UTF8')),'hex')
 FROM studio.studio_knowledge_source_media(r,p_part) m
 CROSS JOIN LATERAL (SELECT CASE WHEN p_part='slides' THEN m.body
   ELSE studio.studio_knowledge_agent_body(r.payload) END AS body) b
 WHERE b.body IS NOT NULL AND b.body ~ '[^[:space:]]'
   AND (p_part='slides' OR m.body IS NULL OR m.body=b.body)
$$;

CREATE FUNCTION studio.studio_knowledge_intake_body(r studio.studio_records,i studio.studio_knowledge_agent_intakes)
RETURNS text LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT CASE WHEN i.source_item IS NULL THEN studio.studio_knowledge_agent_part_body(r.location_id,r.id,r.payload,i.part)
   ELSE (SELECT v.body FROM studio.studio_knowledge_source_version(r,i.part) v) END
$$;

-- A stable unit identity depends on its item and version. The job revision ID
-- remains the capability handle used by the companion protocol.
CREATE FUNCTION studio.studio_knowledge_intake_parts(i studio.studio_knowledge_agent_intakes,p_body text)
RETURNS TABLE(part_id uuid,ordinal integer,body text,start_char integer)
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT * FROM studio.studio_knowledge_agent_parts(CASE WHEN i.source_item IS NULL THEN i.id
   ELSE md5(jsonb_build_array(i.location_id,i.source_item->'bindingId',i.source_item->'key',i.part,i.source_fingerprint)::text)::uuid END,p_body)
$$;

CREATE OR REPLACE FUNCTION studio.studio_queue_knowledge_intake(
  p_location text,p_app text,p_actor text,p_source uuid,p_subject uuid,p_watch uuid,p_authority text,
  p_transcription uuid DEFAULT NULL,p_part text DEFAULT 'body'
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r studio.studio_records; w studio.studio_knowledge_watches; j studio.studio_jobs; v record;
  binding uuid; goal text; item jsonb; rev uuid; device uuid; plan jsonb; tries integer; digest text; project_compat boolean:=false;
BEGIN
  IF NOT EXISTS (SELECT FROM studio.studio_knowledge_agent_locations WHERE location_id=p_location) THEN RETURN NULL; END IF;
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_actor,false);
  PERFORM studio.studio_check_knowledge_intake(p_location,p_subject,p_watch,p_authority);
  IF p_part IS NULL OR p_part NOT IN ('body','slides') THEN
    RAISE EXCEPTION 'Invalid source part' USING ERRCODE='22023';
  END IF;
  SELECT * INTO r FROM studio.studio_knowledge_source_record(p_location,p_source)
    WHERE kind='reference' AND NOT archived AND deleted_at IS NULL;
  IF NOT FOUND OR (p_transcription IS NOT NULL AND (r.payload->>'transcriptionId' IS DISTINCT FROM p_transcription::text
    OR NOT EXISTS (SELECT FROM studio.studio_video_transcriptions WHERE
      (location_id,id,record_id)=(p_location,p_transcription,r.id) AND transcript_applied))) THEN
    RAISE EXCEPTION 'Saved source evidence unavailable' USING ERRCODE='P0002';
  END IF;
  IF p_watch IS NULL THEN
    IF NOT EXISTS (SELECT FROM studio.studio_records WHERE (location_id,id)=(p_location,p_source))
      OR p_authority<>'community' THEN RAISE EXCEPTION 'Library item unavailable' USING ERRCODE='P0002'; END IF;
    binding:=studio.studio_knowledge_ensure_source(p_location,p_subject,'library_item',r.title,
      jsonb_strip_nulls(jsonb_build_object('recordId',r.id,'url',r.source_url)),NULL,r.id);
    item:=jsonb_build_object('bindingId',binding,'key',r.id,'app',p_app,'authority',p_authority);
  ELSE
    SELECT * INTO STRICT w FROM studio.studio_knowledge_watches WHERE (location_id,id)=(p_location,p_watch);
    project_compat:=w.source_type IN ('repository_docs','code_changes');
    IF w.target#>>'{_watch,actor}' IS DISTINCT FROM p_actor OR w.target#>>'{_watch,app}' IS DISTINCT FROM p_app
      OR r.payload#>>'{knowledgeWatch,id}' IS DISTINCT FROM p_watch::text
      OR (r.payload->'knowledgeWatch' ? 'targetHash' AND
        r.payload#>>'{knowledgeWatch,targetHash}' IS DISTINCT FROM md5((w.target-'_watch')::text)) THEN
      RAISE EXCEPTION 'Watch evidence is outside its source scope' USING ERRCODE='42501';
    END IF;
    SELECT id INTO binding FROM studio.studio_knowledge_subject_sources
      WHERE (location_id,watch_id)=(p_location,p_watch);
    item:=jsonb_build_object('bindingId',binding,'key',r.payload#>'{knowledgeWatch,key}','app',p_app,
      'authority',p_authority,'watchId',p_watch,'targetHash',md5((w.target-'_watch')::text));
  END IF;
  IF NOT EXISTS (SELECT FROM studio.studio_knowledge_subject_sources
    WHERE (location_id,id,subject_id)=(p_location,binding,p_subject) AND enabled AND binned_at IS NULL AND retired_at IS NULL) THEN
    RAISE EXCEPTION 'Source registration unavailable' USING ERRCODE='P0002';
  END IF;
  IF r.payload->>'visibility' IN ('restricted','private') OR EXISTS (
    SELECT FROM studio.studio_knowledge_subject_sources WHERE (location_id,id)=(p_location,binding) AND visibility='restricted') THEN
    PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_actor,true);
  END IF;
  SELECT * INTO v FROM studio.studio_knowledge_source_version(r,p_part);
  IF NOT FOUND OR char_length(v.body)>200000 THEN RETURN NULL; END IF;
  digest:=encode(sha256(convert_to(v.body,'UTF8')),'hex');
  goal:=studio.studio_knowledge_source_goal(p_location,p_subject);
  PERFORM pg_advisory_xact_lock(hashtextextended(jsonb_build_array(p_location,item,p_part,v.fingerprint)::text,0));
  IF p_watch IS NOT NULL THEN
    -- Close an expired watch lease on its existing job before another offer.
    -- SKIP LOCKED lets a concurrent finalization settle on its own.
    WITH expired AS (
      SELECT a.id FROM studio.studio_knowledge_agent_intakes old JOIN studio.studio_jobs a ON a.id=old.job_id
      WHERE old.location_id=p_location AND old.source_item=item AND old.part=p_part AND old.source_fingerprint=v.fingerprint
        AND a.status='running' AND a.lease_expires_at<=clock_timestamp()
      FOR UPDATE OF a SKIP LOCKED
    )
    UPDATE studio.studio_jobs a SET status='failed',lease_token=NULL,lease_owner=NULL,lease_expires_at=NULL,
      finished_at=clock_timestamp(),updated_at=clock_timestamp(),last_error_code='worker_lease_expired'
    FROM expired WHERE a.id=expired.id;
  END IF;

  SELECT a.* INTO j FROM studio.studio_knowledge_agent_intakes i JOIN studio.studio_jobs a ON a.id=i.job_id
  WHERE i.location_id=p_location AND i.part=p_part AND CASE WHEN project_compat THEN
    i.source_item IS NULL AND i.source_id=r.id AND i.body_hash=digest
    AND a.payload->>'subjectId'=p_subject::text AND a.payload ? 'update' AND a.status IN ('queued','running','succeeded')
  ELSE i.source_item->>'bindingId'=binding::text AND i.source_item->>'key'=item->>'key'
    AND i.source_item=item AND i.source_fingerprint=v.fingerprint
    AND ((a.status='succeeded' AND i.source_outcome IS NOT NULL AND
       (i.source_goal=goal OR i.source_outcome->>'outcome'='processed'))
      OR ((a.status='queued' OR a.status='running' AND a.lease_expires_at>clock_timestamp())
        AND i.source_goal=goal AND a.created_by_clerk_user_id=p_actor)) END
  ORDER BY (a.status='succeeded') DESC,a.created_at DESC,a.id LIMIT 1;
  IF FOUND THEN RETURN j.id; END IF;

  -- Connection readiness grants execution to the same Account. A retry uses
  -- the existing Phase 3 logical run key and cannot refresh its allowance.
  SELECT d.id,x.plan INTO device,plan FROM studio.studio_devices d
  CROSS JOIN LATERAL (SELECT studio.studio_knowledge_agent_route(d) AS plan) x
  WHERE (d.location_id,d.app,d.created_by)=(p_location,p_app,p_actor) AND d.revoked_at IS NULL
    AND d.report->>'knowledgeAgentConversationVersion'='1' AND jsonb_array_length(coalesce(x.plan->'candidates','[]'))>0
  ORDER BY d.seen_at DESC,d.id LIMIT 1;
  IF device IS NULL THEN RETURN NULL; END IF;
  IF (SELECT count(*) FROM studio.studio_jobs WHERE location_id=p_location AND kind='studio.knowledge_agent'
    AND status IN ('queued','running') AND payload->>'subjectId'=p_subject::text AND payload ? 'update')>=12 THEN RETURN NULL; END IF;
  SELECT count(*) INTO tries FROM studio.studio_knowledge_agent_intakes i JOIN studio.studio_jobs a ON a.id=i.job_id
    WHERE i.location_id=p_location AND i.part=p_part AND CASE WHEN project_compat THEN
      i.source_item IS NULL AND i.source_id=r.id AND i.body_hash=digest AND a.payload->>'subjectId'=p_subject::text
      AND a.payload ? 'update' ELSE i.source_item=item AND i.source_fingerprint=v.fingerprint END;
  rev:=md5(jsonb_build_array(p_location,item,p_part,v.fingerprint,goal,p_actor,tries)::text)::uuid;
  j:=studio.studio_enqueue_job(p_location,'studio.knowledge_agent',jsonb_build_object(
    'subjectId',p_subject,'topicId',p_subject,'sourceRevisionId',rev,'sourceKind','watch','update',true,
    'authority',p_authority,'promptVersion','studio.knowledge-agent.v1')||
    CASE WHEN project_compat THEN '{}'::jsonb ELSE '{"sourceIntakeVersion":1}'::jsonb END||
    CASE WHEN p_part='slides' THEN '{"part":"slides"}'::jsonb ELSE '{}'::jsonb END,
    'knowledge-agent:'||rev,p_actor,1);
  UPDATE studio.studio_jobs SET execution_target='device',device_id=device,route=plan WHERE id=j.id;
  -- The existing project agent still owns code evidence and project positions.
  INSERT INTO studio.studio_knowledge_agent_intakes
    (location_id,id,source_id,source_version,body_hash,job_id,part,source_item,source_fingerprint,source_goal)
  VALUES(p_location,rev,r.id,r.version,digest,j.id,p_part,CASE WHEN NOT project_compat THEN item END,
    CASE WHEN NOT project_compat THEN v.fingerprint END,CASE WHEN NOT project_compat THEN goal END);
  RETURN j.id;
END $$;

-- Validate the binding and current version before serving any part and again
-- while committing. A record lock keeps Bin and media revisions out of the
-- commit. A watch's learning lease can outlive its discovery lease.
CREATE FUNCTION studio.studio_lock_knowledge_source_intake(j studio.studio_jobs,i studio.studio_knowledge_agent_intakes)
RETURNS studio.studio_records LANGUAGE plpgsql SET search_path='' AS $$
DECLARE r studio.studio_records; w studio.studio_knowledge_watches; s studio.studio_knowledge_subject_sources;
  subject uuid:=(j.payload->>'subjectId')::uuid; watch uuid:=(i.source_item->>'watchId')::uuid;
BEGIN
  IF watch IS NOT NULL THEN
    PERFORM studio.studio_lock_knowledge_actor(j.location_id,i.source_item->>'app',j.created_by_clerk_user_id,true);
    SELECT * INTO w FROM studio.studio_knowledge_watches WHERE (location_id,id)=(j.location_id,watch) FOR SHARE;
    IF NOT FOUND OR NOT w.enabled OR w.subject_id IS DISTINCT FROM subject
      OR w.authority IS DISTINCT FROM i.source_item->>'authority'
      OR w.target#>>'{_watch,actor}' IS DISTINCT FROM j.created_by_clerk_user_id
      OR w.target#>>'{_watch,app}' IS DISTINCT FROM i.source_item->>'app'
      OR md5((w.target-'_watch')::text) IS DISTINCT FROM i.source_item->>'targetHash' THEN
      RAISE EXCEPTION 'Source watch changed' USING ERRCODE='KA008';
    END IF;
    IF w.target ? 'channelId' THEN
      PERFORM 1 FROM studio.studio_youtube_channels
        WHERE location_id=j.location_id AND channel_id=w.target->>'channelId' FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Channel approval removed' USING ERRCODE='KA008'; END IF;
    END IF;
  END IF;
  SELECT * INTO s FROM studio.studio_knowledge_subject_sources
    WHERE (location_id,id,subject_id)=(j.location_id,(i.source_item->>'bindingId')::uuid,subject)
      AND enabled AND binned_at IS NULL AND retired_at IS NULL FOR SHARE;
  IF NOT FOUND OR s.watch_id IS DISTINCT FROM watch OR (watch IS NULL AND s.library_record_id IS DISTINCT FROM i.source_id) THEN
    RAISE EXCEPTION 'Source binding changed' USING ERRCODE='KA008';
  END IF;
  PERFORM 1 FROM studio.studio_records WHERE (location_id,id)=(j.location_id,i.source_id) FOR SHARE;
  PERFORM 1 FROM studio.studio_knowledge_excerpts WHERE (location_id,id)=(j.location_id,i.source_id) FOR SHARE;
  SELECT * INTO r FROM studio.studio_knowledge_source_record(j.location_id,i.source_id)
    WHERE kind='reference' AND NOT archived AND deleted_at IS NULL;
  IF NOT FOUND OR NOT EXISTS (SELECT FROM studio.studio_knowledge_source_version(r,i.part) v
    WHERE v.fingerprint=i.source_fingerprint)
    OR studio.studio_knowledge_source_goal(j.location_id,subject) IS DISTINCT FROM i.source_goal THEN
    RAISE EXCEPTION 'Source version or goal changed' USING ERRCODE='KA005';
  END IF;
  IF s.visibility='restricted' OR r.payload->>'visibility' IN ('restricted','private') THEN
    PERFORM studio.studio_lock_knowledge_actor(j.location_id,i.source_item->>'app',j.created_by_clerk_user_id,true);
  END IF;
  RETURN r;
END $$;

-- Existing read tools, quote validation and coverage all enumerate the same
-- units. Legacy jobs still get their original part IDs and body format.
DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_knowledge_agent_tool_before_duplicate_guard(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)'::regprocedure);
  patched:=replace(def,'studio.studio_knowledge_agent_parts(p_intake.id,','studio.studio_knowledge_intake_parts(p_intake,');
  patched:=replace(patched,'studio.studio_knowledge_agent_part_body(r.location_id,r.id,r.payload,p_intake.part)',
    'studio.studio_knowledge_intake_body(r,p_intake)');
  IF patched=def THEN RAISE EXCEPTION 'Missing intake read and coverage selection'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_agent_proposal(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)'::regprocedure);
  patched:=replace(def,'studio.studio_knowledge_agent_parts(p_intake.id,p_body)','studio.studio_knowledge_intake_parts(p_intake,p_body)');
  IF patched=def THEN RAISE EXCEPTION 'Missing intake quote selection'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_complete_knowledge_agent_before_answers(studio.studio_jobs,studio.studio_knowledge_agent_intakes,jsonb)'::regprocedure);
  patched:=replace(def,'studio.studio_knowledge_agent_part_body(rec.location_id,rec.id,rec.payload,p_intake.part)',
    'studio.studio_knowledge_intake_body(rec,p_intake)');
  IF patched=def THEN RAISE EXCEPTION 'Missing compatible source body pin'; END IF;
  EXECUTE patched;
END $migration$;

-- Verify the exact occurrence inside the read part. Save only the quote and
-- its coordinates. Identical quotes at different positions or editions keep
-- their own excerpts. OCR identifies the original verified frame.
CREATE FUNCTION studio.studio_knowledge_source_quote_position(r studio.studio_records,i studio.studio_knowledge_agent_intakes,
  p_citation jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE v record; unit record; at integer; begin_char integer; end_char integer; pos jsonb; last_pos jsonb;
  quote text:=p_citation->>'quote';
BEGIN
  SELECT * INTO STRICT v FROM studio.studio_knowledge_source_version(r,i.part);
  SELECT * INTO STRICT unit FROM studio.studio_knowledge_intake_parts(i,v.body)
    WHERE part_id=(p_citation->>'partId')::uuid AND part_id=ANY(i.read_parts);
  at:=strpos(unit.body,quote);
  IF at=0 OR strpos(substr(unit.body,at+1),quote)>0 THEN
    RAISE EXCEPTION 'Quote must identify one exact occurrence in its read unit' USING ERRCODE='KA003';
  END IF;
  begin_char:=unit.start_char+at-1;
  end_char:=begin_char+char_length(quote);
  SELECT e.value-'from'-'through' INTO pos FROM jsonb_array_elements(v.positions) e
    WHERE (e.value->>'from')::integer<=begin_char AND begin_char<(e.value->>'through')::integer LIMIT 1;
  SELECT e.value-'from'-'through' INTO last_pos FROM jsonb_array_elements(v.positions) e
    WHERE (e.value->>'from')::integer<end_char AND end_char<=(e.value->>'through')::integer LIMIT 1;
  IF v.positions IS NOT NULL AND (pos IS NULL OR last_pos IS NULL OR
    (i.part='slides' AND pos->'frameIndex' IS DISTINCT FROM last_pos->'frameIndex')) THEN
    RAISE EXCEPTION 'Cite text within a saved transcript or slide position' USING ERRCODE='KA003';
  END IF;
  IF pos->>'type'='speech' THEN
    pos:=pos||jsonb_build_object('end_sec',last_pos->'end_sec');
  END IF;
  IF i.source_item ? 'watchId' AND pos IS NULL THEN
    SELECT position||jsonb_build_object('sourceCapturedAt',created_at) INTO pos
      FROM studio.studio_knowledge_excerpts WHERE (location_id,id)=(r.location_id,r.id);
  END IF;
  IF NOT i.source_item ? 'watchId' THEN pos:=coalesce(pos,'{}')||jsonb_build_object('recordId',r.id); END IF;
  RETURN coalesce(pos,'{}')||jsonb_build_object('sourceVersion',i.source_fingerprint,'unitId',unit.part_id,
    'index',unit.ordinal-1,'startChar',begin_char,'endChar',end_char);
END $$;

CREATE FUNCTION studio.studio_knowledge_source_quote(r studio.studio_records,i studio.studio_knowledge_agent_intakes,
  p_subject uuid,p_citation jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE quote text:=p_citation->>'quote'; pos jsonb; x uuid; binding uuid:=(i.source_item->>'bindingId')::uuid;
BEGIN
  pos:=studio.studio_knowledge_source_quote_position(r,i,p_citation);
  x:=studio.studio_knowledge_save_excerpt(r.location_id,p_subject,binding,quote,pos,
    jsonb_strip_nulls(jsonb_build_object('_title',r.title,'_sourceUrl',r.source_url,
      'visibility',r.payload->'visibility','origin','source_intake')),NULL,
    jsonb_build_array(binding,i.source_item->'key',i.source_fingerprint,pos->'unitId',pos->'startChar',pos->'endChar')::text);
  RETURN jsonb_build_object('authority',i.source_item->'authority','excerptId',x,'subjectSourceId',binding,
    'title',r.title,'origin','source_intake','citation',pos||jsonb_build_object('quote',quote));
END $$;

-- Use the existing Statement receipt loader and writer. During admission the
-- receipt is in the intake. After admission the review row owns it.
ALTER FUNCTION studio.studio_knowledge_review_proposal(text,uuid) RENAME TO studio_knowledge_review_proposal_before_source_intake;
CREATE FUNCTION studio.studio_knowledge_review_proposal(p_location text,p_receipt uuid)
RETURNS TABLE(version_id uuid,ordinal integer,proposal jsonb,subject_id uuid)
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT * FROM studio.studio_knowledge_review_proposal_before_source_intake(p_location,p_receipt)
  UNION ALL
  SELECT NULL,NULL,c.receipt,c.subject_id FROM studio.studio_knowledge_changes c
    WHERE c.location_id=p_location AND c.idempotency_key=p_receipt::text AND c.receipt ? 'sourceIntakeJobId'
  UNION ALL
  SELECT NULL,NULL,i.staged->p_receipt::text,(j.payload->>'subjectId')::uuid
  FROM studio.studio_knowledge_agent_intakes i JOIN studio.studio_jobs j ON j.id=i.job_id
  WHERE i.location_id=p_location AND i.source_item IS NOT NULL AND i.staged ? p_receipt::text
    AND NOT EXISTS (SELECT FROM studio.studio_knowledge_changes c
      WHERE c.location_id=p_location AND c.idempotency_key=p_receipt::text)
$$;

ALTER FUNCTION studio.studio_knowledge_save_receipt_evidence(text,uuid,bigint,jsonb,uuid[],text,text,uuid,integer,uuid)
  RENAME TO studio_knowledge_save_receipt_evidence_before_source_intake;
CREATE FUNCTION studio.studio_knowledge_save_receipt_evidence(
  p_location text,p_statement uuid,p_revision bigint,p_proposal jsonb,p_ids uuid[],p_app text,p_user text,
  p_version uuid,p_ordinal integer,p_receipt uuid
) RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE item jsonb; x studio.studio_knowledge_excerpts; n integer:=0;
BEGIN
  IF NOT p_proposal ? 'sourceIntakeJobId' THEN
    PERFORM studio.studio_knowledge_save_receipt_evidence_before_source_intake(
      p_location,p_statement,p_revision,p_proposal,p_ids,p_app,p_user,p_version,p_ordinal,p_receipt);
    RETURN;
  END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(p_proposal->'evidence') LOOP
    n:=n+1;
    SELECT * INTO STRICT x FROM studio.studio_knowledge_excerpts WHERE (location_id,id)=(p_location,(item->>'excerptId')::uuid);
    IF x.content IS DISTINCT FROM item#>>'{citation,quote}' THEN
      RAISE EXCEPTION 'Saved quote unavailable' USING ERRCODE='KA003';
    END IF;
    INSERT INTO studio.studio_knowledge_statement_evidence
      (location_id,statement_id,revision_no,evidence_id,source_id,excerpt_id,payload,snapshot,authority,relation,
       actor_app,actor_clerk_user_id,captured_at)
    VALUES(p_location,p_statement,p_revision,p_ids[n],(p_proposal->>'sourceRecordId')::uuid,x.id,item->'citation',
      jsonb_build_object('origin','source_intake','title',item->>'title'),item->>'authority','supports',p_app,p_user,
      coalesce((x.position->>'sourceCapturedAt')::timestamptz,x.created_at));
    INSERT INTO studio.studio_knowledge_quote_anchors(location_id,statement_id,revision_no,evidence_id,status,unit_kind,
      unit_id,excerpt_id,unit_hash,start_byte,end_byte,quote,native_position_verified)
    VALUES(p_location,p_statement,p_revision,p_ids[n],'verified','excerpt',x.id::text,x.id,
      encode(sha256(convert_to(x.content,'UTF8')),'hex'),0,octet_length(x.content),x.content,
      coalesce(x.position->>'type' IN ('speech','ocr'),false));
  END LOOP;
END $$;

-- Convert the already validated native proposal to the shared Statement
-- receipt. New source runs write through the current approval policy.
CREATE FUNCTION studio.studio_knowledge_source_receipt(j studio.studio_jobs,i studio.studio_knowledge_agent_intakes,
  r studio.studio_records,p_input jsonb,p_receipt uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE v record; proposal jsonb; ev jsonb; evidence jsonb:='[]'; input jsonb:=p_input; ids uuid[];
  subject uuid:=(j.payload->>'subjectId')::uuid; op text:=p_input->>'operation';
BEGIN
  IF op IS NULL OR op NOT IN ('insert','revise','merge','corroborate','flag_conflict','link')
    OR coalesce(char_length(p_input->>'reason'),0) NOT BETWEEN 1 AND 600
    OR (op IN ('insert','revise','merge','flag_conflict') AND coalesce(char_length(p_input->>'text'),0) NOT BETWEEN 1 AND 4000)
    OR EXISTS (SELECT FROM jsonb_array_elements(p_input->'evidenceRefs') e WHERE NOT e ? 'chunkId') THEN
    RAISE EXCEPTION 'Use a supported Statement change and cite this source' USING ERRCODE='KA004';
  END IF;
  SELECT * INTO STRICT v FROM studio.studio_knowledge_source_version(r,i.part);
  proposal:=studio.studio_knowledge_agent_proposal(j,i,v.body,p_input);
  FOR ev IN SELECT value FROM jsonb_array_elements(proposal->'evidence') LOOP
    evidence:=evidence||jsonb_build_array(studio.studio_knowledge_source_quote(r,i,subject,ev->'citation'));
  END LOOP;
  input:=input||jsonb_build_object('operation',CASE op WHEN 'insert' THEN 'add' WHEN 'corroborate' THEN 'confirm'
    WHEN 'flag_conflict' THEN 'revise' ELSE op END);
  IF op='flag_conflict' THEN input:=input||'{"conflict":true}'; END IF;
  IF op IN ('insert','revise','merge','flag_conflict') THEN
    IF NOT input ? 'levels' THEN
      input:=input||jsonb_build_object('levels',studio.studio_knowledge_edit_levels(input->>'text'));
    END IF;
    ids:=ARRAY(SELECT gen_random_uuid() FROM jsonb_array_elements(evidence));
    IF studio.studio_validate_revision_reading_levels(input->>'text',input->'levels',ids,true,ids) IS NULL THEN
      RAISE EXCEPTION 'Invalid cited reading levels' USING ERRCODE='KA004';
    END IF;
  END IF;
  RETURN proposal||jsonb_build_object('input',input,'evidence',evidence,'proposalId',p_receipt,
    'sourceIntakeJobId',j.id,'sourceRecordId',i.source_id,'sourceVersion',i.source_fingerprint);
END $$;

ALTER FUNCTION studio.studio_knowledge_agent_tool(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)
  RENAME TO studio_knowledge_agent_tool_before_source_intake;
CREATE FUNCTION studio.studio_knowledge_agent_tool(j studio.studio_jobs,i studio.studio_knowledge_agent_intakes,p_tool text,a jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE r studio.studio_records; result jsonb; evidence jsonb;
BEGIN
  IF i.source_item IS NOT NULL THEN
    r:=studio.studio_lock_knowledge_source_intake(j,i);
    IF p_tool='propose_change' AND studio.studio_knowledge_v2_reader_enabled() AND
      (a->>'operation' NOT IN ('insert','revise','merge','corroborate','flag_conflict')
        OR EXISTS (SELECT FROM jsonb_array_elements(a->'evidenceRefs') e WHERE NOT e ? 'chunkId')) THEN
      RAISE EXCEPTION 'Choose a supported Statement change and cite this source' USING ERRCODE='KA004';
    END IF;
  END IF;
  result:=studio.studio_knowledge_agent_tool_before_source_intake(j,i,p_tool,a);
  IF i.source_item IS NOT NULL AND p_tool='propose_change' AND result ? 'proposalId' AND studio.studio_knowledge_v2_reader_enabled() THEN
    FOR evidence IN SELECT value FROM jsonb_array_elements(a->'evidenceRefs') LOOP
      -- The underlying tool verifies membership in the read set. Use its
      -- same part ID to validate the unique occurrence and native position.
      PERFORM studio.studio_knowledge_source_quote_position(r,i,evidence||jsonb_build_object('partId',evidence->'chunkId'));
    END LOOP;
  END IF;
  IF i.source_item IS NOT NULL AND i.part='slides' AND p_tool='read_thread'
    AND NOT a ? 'cursor' AND studio.studio_knowledge_v2_reader_enabled() THEN
    result:=result||jsonb_build_object('earlierProposals',(
      SELECT coalesce(jsonb_agg(q.item ORDER BY q.id),'[]') FROM (
        SELECT c.id,jsonb_build_object('id',c.id,'topicId',c.receipt#>'{input,targetTopicId}','operation',c.kind,
          'text',left(coalesce(c.receipt#>>'{input,text}',c.receipt#>>'{before,text}'),1200)) item
        FROM studio.studio_knowledge_changes c JOIN studio.studio_knowledge_agent_intakes previous
          ON previous.job_id::text=c.receipt->>'sourceIntakeJobId'
        WHERE c.location_id=j.location_id AND c.subject_id=(j.payload->>'subjectId')::uuid
          AND previous.location_id=j.location_id AND previous.source_item=i.source_item AND previous.part='body' AND c.status='pending'
        ORDER BY c.created_at DESC,c.id LIMIT 20
      ) q));
  END IF;
  RETURN result;
END $$;

ALTER FUNCTION studio.studio_complete_knowledge_agent(studio.studio_jobs,studio.studio_knowledge_agent_intakes,jsonb)
  RENAME TO studio_complete_knowledge_agent_before_source_intake;
CREATE FUNCTION studio.studio_complete_knowledge_agent(j studio.studio_jobs,i studio.studio_knowledge_agent_intakes,p_result jsonb)
RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
DECLARE r studio.studio_records; entry jsonb; receipt uuid; converted jsonb; result jsonb; effects jsonb:='[]';
  skipped jsonb:=coalesce(i.final_request->'skipReasons','{}'); wanted jsonb:=i.final_request->'proposalIds'; n integer;
BEGIN
  IF i.source_item IS NULL THEN
    RETURN studio.studio_complete_knowledge_agent_before_source_intake(j,i,p_result);
  END IF;
  r:=studio.studio_lock_knowledge_source_intake(j,i);
  IF i.final_request IS NULL OR NOT EXISTS (SELECT FROM jsonb_array_elements(j.route->'candidates') candidate
    WHERE candidate->>'kind'='device_'||(p_result->>'provider')
      AND coalesce(candidate->>'model','native-default')=p_result->>'model') THEN
    RAISE EXCEPTION 'Missing intake receipt or admitted native route' USING ERRCODE='KA007';
  END IF;
  IF EXISTS (SELECT FROM studio.studio_knowledge_agent_intakes earlier
    WHERE earlier.location_id=i.location_id AND earlier.source_item->>'bindingId'=i.source_item->>'bindingId'
      AND earlier.source_item->>'key'=i.source_item->>'key' AND earlier.source_item=i.source_item AND earlier.part=i.part
      AND earlier.source_fingerprint=i.source_fingerprint AND earlier.source_outcome IS NOT NULL AND earlier.job_id<>j.id
      AND (earlier.source_goal=i.source_goal OR earlier.source_outcome->>'outcome'='processed')) THEN
    RAISE EXCEPTION 'Source version already processed' USING ERRCODE='KA008';
  END IF;
  n:=jsonb_array_length(wanted);
  SELECT coalesce(jsonb_object_agg(k.key,k.value),'{}') INTO skipped FROM jsonb_each(skipped) k
  WHERE NOT EXISTS (SELECT FROM jsonb_each(i.staged) e
    CROSS JOIN LATERAL jsonb_array_elements(e.value#>'{input,evidenceRefs}') ref
    WHERE wanted ? (e.value->>'proposalId') AND ref->>'chunkId'=k.key);
  IF studio.studio_knowledge_v2_reader_enabled() THEN
    FOR entry IN SELECT value FROM jsonb_each(i.staged) WHERE wanted ? (value->>'proposalId') ORDER BY key LOOP
      receipt:=(entry->>'proposalId')::uuid;
      converted:=studio.studio_knowledge_source_receipt(j,i,r,entry->'input',receipt);
      UPDATE studio.studio_knowledge_agent_intakes SET staged=staged||jsonb_build_object(receipt::text,converted)
        WHERE (location_id,id)=(i.location_id,i.id);
      result:=studio.studio_knowledge_admit_proposal(j.location_id,i.source_item->>'app',j.created_by_clerk_user_id,receipt,receipt);
      IF result->>'outcome' NOT IN ('applied','pending','dismissed') THEN
        RAISE EXCEPTION 'Source proposal requires a fresh comparison' USING ERRCODE='KA002';
      END IF;
      effects:=effects||jsonb_build_array(result);
    END LOOP;
    IF NOT studio.studio_complete_job(j.id,j.lease_owner,j.lease_token,
      (p_result-'capability')||jsonb_build_object('proposed',n,'skipReason',
        (SELECT left(string_agg(DISTINCT value,' ' ORDER BY value),600) FROM jsonb_each_text(skipped)))) THEN
      RAISE EXCEPTION 'Lease expired before finalization' USING ERRCODE='KA008';
    END IF;
  ELSE
    IF NOT studio.studio_complete_knowledge_agent_before_source_intake(j,i,p_result) THEN RETURN false; END IF;
  END IF;
  UPDATE studio.studio_knowledge_agent_intakes
    SET capability=NULL,capability_expires_at=NULL,staged='{}',source_outcome=jsonb_build_object(
      'outcome',CASE WHEN n=0 THEN 'skipped' ELSE 'processed' END,'skipReasons',skipped,
      'units',i.final_request->'processedPartIds','effects',effects,'completedAt',clock_timestamp())
    WHERE (location_id,id)=(i.location_id,i.id);
  UPDATE studio.studio_knowledge_subject_sources SET cursor=coalesce(cursor,'{}')||jsonb_build_object('lastReadAt',clock_timestamp())
    WHERE (location_id,id)=(i.location_id,(i.source_item->>'bindingId')::uuid);
  RETURN true;
END $$;

-- Existing installation recovery reuses import allowances. For standalone
-- source work, all attempts on one item/version/goal share the same meter.
DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_meter_knowledge_lease()'::regprocedure);
  patched:=replace(def,$old$  IF continuation IS NOT NULL THEN$old$,$new$  IF continuation IS NULL AND NEW.payload->>'sourceIntakeVersion'='1' THEN
    SELECT 'source:'||md5(jsonb_build_array(i.source_item,i.part,i.source_fingerprint,i.source_goal)::text)
      INTO continuation FROM studio.studio_knowledge_agent_intakes i WHERE i.job_id=NEW.id;
  END IF;
  IF continuation IS NOT NULL THEN$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing source retry budget grouping'; END IF;
  EXECUTE patched;
END $migration$;

DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_knowledge_apply_proposal(text,text,text,uuid,uuid,text,text)'::regprocedure);
  patched:=replace(def,$old$  proposal:=sec.proposal; input:=proposal->'input'; subject:=sec.subject_id;$old$,$new$  proposal:=sec.proposal; input:=proposal->'input'; subject:=sec.subject_id;
  IF p_mode='owner' AND proposal ? 'sourceIntakeJobId' AND EXISTS (
    SELECT FROM jsonb_array_elements(proposal->'evidence') e
    LEFT JOIN studio.studio_knowledge_subject_sources source_binding
      ON (source_binding.location_id,source_binding.id,source_binding.subject_id)=(p_location,(e->>'subjectSourceId')::uuid,subject)
    LEFT JOIN studio.studio_records source_record ON (source_record.location_id,source_record.id)=(p_location,source_binding.library_record_id)
    WHERE source_binding.id IS NULL OR source_binding.binned_at IS NOT NULL OR source_binding.retired_at IS NOT NULL
      OR source_binding.detached_at IS NOT NULL OR (source_binding.library_record_id IS NOT NULL
        AND (source_record.id IS NULL OR source_record.deleted_at IS NOT NULL OR source_record.archived))) THEN
    RETURN jsonb_build_object('outcome','stale','receiptId',v_key,'reason','source_unavailable');
  END IF;$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing source review availability fence'; END IF;
  def:=patched;
  patched:=replace(def,$old$'origin','paste','changeId',change_id$old$,
    $new$'origin',CASE WHEN proposal ? 'sourceIntakeJobId' THEN 'source_intake' ELSE 'paste' END,'changeId',change_id$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing Statement source origin'; END IF;
  EXECUTE patched;
END $migration$;

-- Reconcile each import pointer against the current part independently.
-- Legacy pointers keep their text pins. A metadata-only edit keeps both jobs.
CREATE FUNCTION studio.studio_knowledge_import_part_current(r studio.studio_records,p_job uuid,p_part text,p_subject uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT EXISTS (
    SELECT FROM studio.studio_knowledge_agent_intakes i JOIN studio.studio_jobs j ON j.id=i.job_id
    JOIN LATERAL studio.studio_knowledge_source_version(r,p_part) v ON true
    WHERE (i.location_id,i.source_id,i.job_id,i.part)=(r.location_id,r.id,p_job,p_part)
      AND j.payload->>'subjectId'=p_subject::text
      AND (i.source_fingerprint=v.fingerprint OR (i.source_item IS NULL
        AND i.body_hash=encode(sha256(convert_to(v.body,'UTF8')),'hex')))
      AND (i.source_item IS NULL OR i.source_goal=studio.studio_knowledge_source_goal(r.location_id,p_subject)
        OR i.source_outcome->>'outcome'='processed'))
$$;

DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_import_knowledge_advance(text,uuid)'::regprocedure);
  patched:=replace(def,$old$IF NOT FOUND OR r.archived THEN RETURN; END IF;$old$,$new$IF NOT FOUND OR r.archived OR r.deleted_at IS NOT NULL THEN RETURN; END IF;
 IF (i.body_job_id IS NOT NULL AND NOT studio.studio_knowledge_import_part_current(r,i.body_job_id,'body',i.subject_id))
   OR (i.slides_job_id IS NOT NULL AND NOT studio.studio_knowledge_import_part_current(r,i.slides_job_id,'slides',i.subject_id)) THEN
   UPDATE studio.studio_knowledge_imports SET
     body_job_id=CASE WHEN studio.studio_knowledge_import_part_current(r,i.body_job_id,'body',i.subject_id) THEN i.body_job_id END,
     slides_job_id=CASE WHEN studio.studio_knowledge_import_part_current(r,i.slides_job_id,'slides',i.subject_id) THEN i.slides_job_id END
   WHERE (location_id,record_id)=(p_location,p_record) RETURNING * INTO i;
 END IF;$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing import version reconciliation'; END IF;
  def:=patched;
  patched:=replace(def,$old$ transcribing:=t.id IS NOT NULL AND t.status IN ('queued','running');$old$,$new$ IF (t.id IS NULL OR t.status NOT IN ('queued','running')) AND r.payload->>'transcriptionId' IS DISTINCT FROM t.id::text THEN
   SELECT * INTO t FROM studio.studio_video_transcriptions current_capture
   WHERE (current_capture.location_id,current_capture.record_id)=(p_location,p_record)
     AND current_capture.id::text=r.payload->>'transcriptionId' AND current_capture.transcript_applied;
   IF FOUND THEN
     UPDATE studio.studio_knowledge_imports SET transcription_id=t.id WHERE (location_id,record_id)=(p_location,p_record);
   END IF;
 END IF;
 transcribing:=t.id IS NOT NULL AND t.status IN ('queued','running');$new$);
  patched:=replace(patched,$old$IF i.slides_job_id IS NULL AND t.id IS NOT NULL AND t.status IN ('ready','partial') AND t.visual_status='ready' THEN
  slides:=studio.studio_knowledge_agent_slides_text(p_location,p_record);$old$,$new$IF i.slides_job_id IS NULL AND NOT transcribing THEN
  SELECT media.body INTO slides FROM studio.studio_knowledge_source_media(r,'slides') media;$new$);
  patched:=replace(patched,$old$slides_none:=i.slides_job_id IS NULL AND (t.id IS NULL OR t.status IN ('failed','cancelled')
   OR (t.status IN ('ready','partial') AND (t.visual_status<>'ready'
     OR coalesce(char_length(studio.studio_knowledge_agent_slides_text(p_location,p_record)),0) NOT BETWEEN 1 AND 200000)));$old$,
    $new$slides_none:=i.slides_job_id IS NULL AND NOT transcribing
   AND coalesce(char_length(slides),0) NOT BETWEEN 1 AND 200000;$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing import media reconciliation'; END IF;
  def:=patched;
  -- A replacement transcription can finish late. Only the transcript saved
  -- on the Library record can authorize its body.
  patched:=replace(def,$old$CASE WHEN t.transcript_applied THEN t.id END,'body'$old$,
    $new$CASE WHEN t.transcript_applied AND r.payload->>'transcriptionId'=t.id::text THEN t.id END,'body'$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing import transcript pin'; END IF;
  def:=patched;
  patched:=replace(def,$old$i.subject_id,NULL,'community',NULL,'slides'$old$,
    $new$i.subject_id,NULL::uuid,'community',NULL::uuid,'slides'$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing slides intake overload selection'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_request_import_knowledge(text,text,text,uuid,uuid,uuid)'::regprocedure);
  patched:=replace(def,$old$kind='reference' AND NOT archived;$old$,$new$kind='reference' AND NOT archived AND deleted_at IS NULL;$new$);
  patched:=replace(patched,$old$     AND (excluded.transcription_id IS NULL OR studio.studio_knowledge_imports.transcription_id=excluded.transcription_id)$old$,
    $new$     AND studio_knowledge_imports.app=excluded.app AND studio_knowledge_imports.actor=excluded.actor$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing import request fence'; END IF;
  EXECUTE patched;
END $migration$;

DROP TRIGGER studio_import_knowledge_transcription ON studio.studio_video_transcriptions;
CREATE TRIGGER studio_import_knowledge_transcription
  AFTER UPDATE OF status,transcript_applied,visual_status ON studio.studio_video_transcriptions
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status OR OLD.transcript_applied IS DISTINCT FROM NEW.transcript_applied
    OR OLD.visual_status IS DISTINCT FROM NEW.visual_status)
  EXECUTE FUNCTION studio.studio_import_knowledge_after_transcription();

REVOKE ALL ON FUNCTION
  studio.studio_queue_knowledge_intake(text,text,text,uuid,uuid,uuid,text,uuid,text),
  studio.studio_knowledge_source_goal(text,uuid),
  studio.studio_knowledge_source_media(studio.studio_records,text),
  studio.studio_knowledge_source_version(studio.studio_records,text),
  studio.studio_knowledge_intake_body(studio.studio_records,studio.studio_knowledge_agent_intakes),
  studio.studio_knowledge_intake_parts(studio.studio_knowledge_agent_intakes,text),
  studio.studio_lock_knowledge_source_intake(studio.studio_jobs,studio.studio_knowledge_agent_intakes),
  studio.studio_knowledge_source_quote_position(studio.studio_records,studio.studio_knowledge_agent_intakes,jsonb),
  studio.studio_knowledge_source_quote(studio.studio_records,studio.studio_knowledge_agent_intakes,uuid,jsonb),
  studio.studio_knowledge_review_proposal(text,uuid),
  studio.studio_knowledge_save_receipt_evidence(text,uuid,bigint,jsonb,uuid[],text,text,uuid,integer,uuid),
  studio.studio_knowledge_source_receipt(studio.studio_jobs,studio.studio_knowledge_agent_intakes,studio.studio_records,jsonb,uuid),
  studio.studio_knowledge_agent_tool(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb),
  studio.studio_complete_knowledge_agent(studio.studio_jobs,studio.studio_knowledge_agent_intakes,jsonb),
  studio.studio_knowledge_import_part_current(studio.studio_records,uuid,text,uuid)
FROM PUBLIC,anon,authenticated,service_role;

-- The watch mirror owns discovery fields. A check must not replace the
-- timestamp written by a completed learning lease.
UPDATE studio.studio_knowledge_subject_sources SET cursor=cursor-ARRAY['lastReadAt','items']
WHERE watch_id IS NOT NULL AND cursor ? 'items';

DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_knowledge_watch_source_sync()'::regprocedure);
  patched:=replace(def,$old$cursor = v_cursor,$old$,
    $new$cursor = v_cursor||jsonb_strip_nulls(jsonb_build_object('lastReadAt',cursor->'lastReadAt')),$new$);
  patched:=replace(patched,$old$(enabled, locator, cursor, name) IS DISTINCT FROM$old$,
    $new$(enabled, locator, cursor-'lastReadAt', name) IS DISTINCT FROM$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing watch discovery mirror'; END IF;
  EXECUTE patched;
END $migration$;

-- Discovery carries its own scoped identity, including pages that happen to
-- have identical text. Attach the current target while holding the existing
-- collector lease and keep the discovered content in the existing excerpt.
DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_save_knowledge_watch_evidence(text,uuid,uuid,uuid,text,text,text,jsonb,boolean)'::regprocedure);
  patched:=replace(def,$old$meta:=jsonb_build_object('id',p_watch,'key',p_key,'fingerprint',p_fingerprint);$old$,
    $new$meta:=jsonb_build_object('id',p_watch,'key',p_key,'fingerprint',p_fingerprint,'targetHash',md5((w.target-'_watch')::text));$new$);
  patched:=replace(patched,$old$AND x.meta#>>'{knowledgeWatch,fingerprint}'=p_fingerprint ORDER BY$old$,
    $new$AND x.meta#>>'{knowledgeWatch,fingerprint}'=p_fingerprint
   AND x.meta#>>'{knowledgeWatch,targetHash}'=md5((w.target-'_watch')::text) ORDER BY$new$);
  patched:=replace(patched,$old$NULL,p_watch::text);$old$,
    $new$NULL,jsonb_build_array(p_watch,p_key,p_fingerprint,md5((w.target-'_watch')::text))::text);$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing watch discovery identity'; END IF;
  EXECUTE patched;
END $migration$;

CREATE INDEX studio_knowledge_watch_discovered_versions ON studio.studio_knowledge_excerpts
  (location_id,source_id,created_at,id) WHERE meta ? 'knowledgeWatch';

CREATE FUNCTION studio.studio_knowledge_discovery_in_scope(w studio.studio_knowledge_watches,x studio.studio_knowledge_excerpts)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT coalesce(x.meta#>>'{knowledgeWatch,id}'=w.id::text AND CASE
   WHEN x.meta->'knowledgeWatch' ? 'targetHash' THEN x.meta#>>'{knowledgeWatch,targetHash}'=md5((w.target-'_watch')::text)
   ELSE (w.target#>'{_watch,items}')->>(x.meta#>>'{knowledgeWatch,key}')=x.meta#>>'{knowledgeWatch,fingerprint}'
 END,false)
$$;

-- Called on the existing scheduled check. A disappearing feed entry or a
-- lost queue reply leaves its captured version here for the next check.
CREATE FUNCTION studio.studio_pending_knowledge_watch_intake(
  p_location text,p_watch uuid,p_token uuid,p_worker_lease uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w studio.studio_knowledge_watches; result jsonb;
BEGIN
  w:=studio.studio_lock_knowledge_watch(p_location,p_watch,p_token,p_worker_lease);
  IF w.id IS NULL OR p_worker_lease IS NULL THEN RETURN NULL; END IF;
  SELECT coalesce(jsonb_agg(q.id ORDER BY q.created_at,q.id),'[]') INTO result FROM (
    SELECT x.id,x.created_at FROM studio.studio_knowledge_subject_sources s
    JOIN studio.studio_knowledge_excerpts x ON (x.location_id,x.source_id)=(s.location_id,s.id)
    WHERE (s.location_id,s.watch_id)=(p_location,p_watch) AND s.enabled AND s.retired_at IS NULL AND s.binned_at IS NULL
      AND x.meta ? 'knowledgeWatch' AND studio.studio_knowledge_discovery_in_scope(w,x)
      AND NOT EXISTS (
        SELECT FROM studio.studio_knowledge_agent_intakes i JOIN studio.studio_jobs j ON j.id=i.job_id
        WHERE (i.location_id,i.source_id)=(x.location_id,x.id)
          AND (i.source_item IS NULL AND j.payload @> jsonb_build_object('update',true,'sourceKind','watch',
            'subjectId',w.subject_id,'authority',w.authority) AND j.created_by_clerk_user_id=w.target#>>'{_watch,actor}'
              AND (j.status IN ('queued','succeeded') OR j.status='running' AND j.lease_expires_at>clock_timestamp())
          OR i.source_item->>'bindingId'=s.id::text
          AND i.source_item->>'authority'=w.authority AND i.source_item->>'app'=w.target#>>'{_watch,app}'
          AND (i.source_outcome->>'outcome'='processed' OR (
            i.source_goal=studio.studio_knowledge_source_goal(p_location,w.subject_id)
            AND (i.source_outcome IS NOT NULL OR (j.status='queued' OR j.status='running' AND j.lease_expires_at>clock_timestamp())
              AND j.created_by_clerk_user_id=w.target#>>'{_watch,actor}')))))
    ORDER BY x.created_at,x.id LIMIT 12
  ) q;
  RETURN result;
END $$;

CREATE FUNCTION studio.studio_offer_knowledge_watch_intake(
  p_location text,p_watch uuid,p_token uuid,p_worker_lease uuid,p_source uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w studio.studio_knowledge_watches;
BEGIN
  w:=studio.studio_lock_knowledge_watch(p_location,p_watch,p_token,p_worker_lease);
  IF w.id IS NULL OR p_worker_lease IS NULL THEN RETURN NULL; END IF;
  IF w.target ? 'channelId' THEN
    PERFORM 1 FROM studio.studio_youtube_channels WHERE location_id=p_location AND channel_id=w.target->>'channelId' FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Channel approval removed' USING ERRCODE='KW001'; END IF;
  END IF;
  IF NOT EXISTS (SELECT FROM studio.studio_knowledge_excerpts x
    WHERE (x.location_id,x.id)=(p_location,p_source) AND studio.studio_knowledge_discovery_in_scope(w,x)) THEN
    RAISE EXCEPTION 'Watch evidence is outside its current discovery scope' USING ERRCODE='42501';
  END IF;
  RETURN studio.studio_queue_knowledge_intake(p_location,w.target#>>'{_watch,app}',w.target#>>'{_watch,actor}',
    p_source,w.subject_id,p_watch,w.authority);
END $$;

-- Pending review quotes have the same retention protection as older pending
-- proposals. Active watch discoveries remain recoverable until processed.
DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_knowledge_prune_excerpts(text,interval)'::regprocedure);
  patched:=replace(def,$old$  ), gone AS ($old$,$new$      AND NOT EXISTS (SELECT FROM studio.studio_knowledge_changes c
        WHERE c.location_id=x.location_id AND c.status='pending'
          AND c.receipt->'evidence' @> jsonb_build_array(jsonb_build_object('excerptId',x.id)))
      AND NOT (x.meta ? 'knowledgeWatch'
        AND EXISTS (SELECT FROM studio.studio_knowledge_subject_sources s
          JOIN studio.studio_knowledge_watches w ON (w.location_id,w.id)=(s.location_id,s.watch_id)
          WHERE (s.location_id,s.id)=(x.location_id,x.source_id) AND s.enabled AND w.enabled
            AND w.source_type IN ('web_page','web_section','rss','youtube_comments')
            AND studio.studio_knowledge_discovery_in_scope(w,x)
            AND NOT EXISTS (SELECT FROM studio.studio_knowledge_agent_intakes i JOIN studio.studio_jobs j ON j.id=i.job_id
              WHERE (i.location_id,i.source_id)=(x.location_id,x.id) AND j.status='succeeded'
                AND (i.source_outcome->>'outcome'='processed' OR i.source_item IS NULL))))
  ), gone AS ($new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing source intake retention checks'; END IF;
  EXECUTE patched;
END $migration$;

-- Durable completion cursor for each scoped item and readable part.
CREATE VIEW studio.studio_knowledge_source_cursor AS
SELECT i.location_id,(i.source_item->>'bindingId')::uuid AS binding_id,i.source_item->>'key' AS item_key,
  i.source_id,i.source_version AS record_version,i.part,i.source_fingerprint,i.source_goal,i.job_id,i.source_outcome
FROM studio.studio_knowledge_agent_intakes i JOIN studio.studio_jobs j ON (j.location_id,j.id)=(i.location_id,i.job_id)
WHERE i.source_item IS NOT NULL AND i.source_outcome IS NOT NULL AND j.status='succeeded';
REVOKE ALL ON studio.studio_knowledge_source_cursor FROM PUBLIC,anon,authenticated,service_role;

-- The saved source version is separate from the quote checksum. Keep that
-- distinction when the reader opens a historical citation.
DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_knowledge_resolve_evidence_before_visibility(text,text,text,uuid,bigint,uuid)'::regprocedure);
  patched:=replace(def,$old$'fingerprint',coalesce(a.unit_hash,x.content_hash,snap.unit_hash)$old$,
    $new$'fingerprint',coalesce(x.position->>'sourceVersion',snap.source_position->>'sourceVersion',a.unit_hash,x.content_hash,snap.unit_hash)$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing saved source version presentation'; END IF;
  EXECUTE patched;
END $migration$;

REVOKE ALL ON FUNCTION studio.studio_knowledge_discovery_in_scope(studio.studio_knowledge_watches,studio.studio_knowledge_excerpts),
  studio.studio_pending_knowledge_watch_intake(text,uuid,uuid,uuid),
  studio.studio_offer_knowledge_watch_intake(text,uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION studio.studio_pending_knowledge_watch_intake(text,uuid,uuid,uuid),
  studio.studio_offer_knowledge_watch_intake(text,uuid,uuid,uuid,uuid) TO service_role;
