-- Final transcript overlays are separate from the original media and excerpts.
-- Render only the selected segment, using the original code-point coordinates.
CREATE FUNCTION studio.studio_corrected_transcript_segment(p_segment jsonb,p_changes jsonb)
RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE line text:=p_segment->>'text'; c jsonb;
BEGIN
  FOR c IN SELECT value FROM jsonb_array_elements(p_changes) ORDER BY (value->>'from')::integer DESC LOOP
    line:=overlay(line placing c->>'replacement' from (c->>'from')::integer+1
      for (c->>'through')::integer-(c->>'from')::integer);
  END LOOP;
  RETURN line;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_corrected_transcript_quote(p_location_id text,p_record_id uuid,p_revision uuid,
  p_capture uuid,p_chunk integer,p_segment integer,p_start integer,p_end integer,p_quote text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT coalesce((
    SELECT p_start>=0 AND p_end>p_start AND char_length(p_quote)=p_end-p_start
      AND substr(studio.studio_corrected_transcript_segment(c.segments->(p_segment-1),changes.items),
        p_start+1,p_end-p_start)=p_quote
    FROM studio.studio_transcript_correction_revisions v
    JOIN studio.studio_video_transcript_chunks c ON (c.location_id,c.transcription_id,c.chunk_index)=(v.location_id,v.capture_id,p_chunk)
    CROSS JOIN LATERAL (
      SELECT coalesce(jsonb_agg(e),'[]') AS items FROM jsonb_array_elements(v.changes) e
      WHERE (e->>'chunkIndex')::integer=p_chunk AND (e->>'segment')::integer=p_segment
    ) changes
    WHERE (v.location_id,v.record_id,v.id,v.capture_id)=(p_location_id,p_record_id,p_revision,p_capture)
      AND p_segment BETWEEN 1 AND jsonb_array_length(c.segments)
  ),false)
$$;

ALTER FUNCTION studio.studio_knowledge_source_media(studio.studio_records,text)
  RENAME TO studio_knowledge_raw_source_media;

CREATE FUNCTION studio.studio_knowledge_source_media(r studio.studio_records,p_part text)
RETURNS TABLE(body text,positions jsonb)
LANGUAGE sql STABLE SET search_path='' AS $$
  WITH revision AS MATERIALIZED (
    SELECT v.* FROM studio.studio_current_transcript_correction(r) v
    WHERE p_part='body' AND v.id IS NOT NULL
  ), lines AS (
    SELECT c.chunk_index,s.ord,s.value,
      to_char(make_interval(secs=>floor((s.value->>'start')::numeric)::double precision),'[HH24:MI:SS] ') AS prefix,
      studio.studio_corrected_transcript_segment(s.value,changes.items) AS speech,
      v.id AS revision_id,t.id AS capture,t.created_at
    FROM revision v
    JOIN studio.studio_video_transcriptions t ON (t.location_id,t.id)=(v.location_id,v.capture_id) AND t.transcript_applied
    JOIN studio.studio_video_transcript_chunks c ON (c.location_id,c.transcription_id)=(t.location_id,t.id)
    CROSS JOIN LATERAL jsonb_array_elements(c.segments) WITH ORDINALITY s(value,ord)
    CROSS JOIN LATERAL (
      SELECT coalesce(jsonb_agg(e),'[]') AS items FROM jsonb_array_elements(v.changes) e
      WHERE e->'chunkIndex'=to_jsonb(c.chunk_index) AND e->'segment'=to_jsonb(s.ord)
    ) changes
  ), offsets AS (
    SELECT *,coalesce(sum(char_length(prefix||speech)+1)
      OVER (ORDER BY chunk_index,ord ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING),0) AS base
    FROM lines
  )
  SELECT string_agg(prefix||speech,E'\n' ORDER BY chunk_index,ord),
    jsonb_agg(jsonb_build_object('type','speech','start_sec',value->'start','end_sec',value->'end',
      'transcriptionId',capture,'chunkIndex',chunk_index,'segment',ord,'sourceCapturedAt',created_at,
      'correctionRevisionId',revision_id,'from',base+char_length(prefix),'through',base+char_length(prefix||speech))
      ORDER BY chunk_index,ord)
  FROM offsets HAVING count(*)>0
  UNION ALL
  SELECT m.* FROM studio.studio_knowledge_raw_source_media(r,p_part) m
  WHERE NOT EXISTS (SELECT FROM revision)
$$;

DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_knowledge_source_version(studio.studio_records,text)'::regprocedure);
  EXECUTE replace(replace(def,'studio_knowledge_source_version(', 'studio_knowledge_raw_source_version('),
    'studio_knowledge_source_media(', 'studio_knowledge_raw_source_media(');
  patched:=replace(def,$old$WHEN p_part='slides' THEN m.body$old$,
    $new$WHEN p_part='slides' OR m.positions->0 ? 'correctionRevisionId' THEN m.body$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing corrected speech selection'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_source_quote_position(studio.studio_records,studio.studio_knowledge_agent_intakes,jsonb)'::regprocedure);
  patched:=replace(def,'DECLARE v record;', 'DECLARE segment_start integer; v record;');
  patched:=replace(patched,$old$SELECT e.value-'from'-'through'-'occurrences' INTO pos$old$,
    $new$SELECT e.value-'from'-'through'-'occurrences',(e.value->>'from')::integer INTO pos,segment_start$new$);
  patched:=replace(patched,$old$  IF pos->>'type'='speech' THEN$old$,$new$
  IF pos ? 'correctionRevisionId' THEN
    IF (pos->'chunkIndex',pos->'segment') IS DISTINCT FROM (last_pos->'chunkIndex',last_pos->'segment')
      OR NOT studio.studio_corrected_transcript_quote(r.location_id,r.id,(pos->>'correctionRevisionId')::uuid,
        (pos->>'transcriptionId')::uuid,(pos->>'chunkIndex')::integer,(pos->>'segment')::integer,
        begin_char-segment_start,end_char-segment_start,quote) THEN
      RAISE EXCEPTION 'Cite an exact passage within one corrected speech segment' USING ERRCODE='KA003';
    END IF;
    pos:=pos||jsonb_build_object('recordId',r.id,'segmentStart',begin_char-segment_start,'segmentEnd',end_char-segment_start);
  END IF;
  IF pos->>'type'='speech' THEN$new$);
  IF patched=def OR patched NOT LIKE '%INTO pos,segment_start%' THEN RAISE EXCEPTION 'Missing corrected quote anchor'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_source_quote(studio.studio_records,studio.studio_knowledge_agent_intakes,uuid,jsonb)'::regprocedure);
  patched:=replace(def,$old$jsonb_build_array(binding,i.source_item->'key',i.source_fingerprint,pos->'unitId',pos->'startChar',pos->'endChar')::text$old$,
    $new$CASE WHEN pos ? 'correctionRevisionId' THEN
      jsonb_build_array(binding,i.source_item->'key',pos->'correctionRevisionId',pos->'transcriptionId',
        pos->'chunkIndex',pos->'segment',pos->'segmentStart',pos->'segmentEnd')::text
    ELSE jsonb_build_array(binding,i.source_item->'key',i.source_fingerprint,pos->'unitId',pos->'startChar',pos->'endChar')::text END$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing corrected excerpt identity'; END IF;
  EXECUTE patched;
END $migration$;

-- Keep the existing context JSON. For slides, include speech at each saved
-- occurrence, and resolve it against the current final overlay.
CREATE FUNCTION studio.studio_knowledge_library_unit_context(r studio.studio_records,p_part text,p_capture uuid,
  p_start numeric,p_end numeric,p_positions jsonb)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT CASE WHEN p_part='body' THEN studio.studio_knowledge_library_related(r,p_part,p_capture,p_start,p_end)
  ELSE coalesce((
    WITH revision AS MATERIALIZED (
      SELECT v.* FROM studio.studio_current_transcript_correction(r) v WHERE v.capture_id=p_capture
    ), ranges AS (
      SELECT p_start AS starts,p_end AS stops
      UNION
      SELECT (o->>'start')::numeric,least((o->>'start')::numeric+15,(o->>'end')::numeric)
      FROM jsonb_array_elements(p_positions) p CROSS JOIN LATERAL jsonb_array_elements(p->'occurrences') o
      WHERE NOT studio.studio_knowledge_media_overlaps((p->>'start_sec')::numeric,(p->>'start_sec')::numeric,
        (o->>'start')::numeric,(o->>'end')::numeric)
    )
    SELECT jsonb_agg(jsonb_build_object('transcriptionId',c.transcription_id,'chunkIndex',c.chunk_index,
      'segment',s.ord,'start_sec',s.value->'start','end_sec',s.value->'end','text',
      studio.studio_corrected_transcript_segment(s.value,changes.items)) ORDER BY c.chunk_index,s.ord)
    FROM studio.studio_video_transcript_chunks c
    CROSS JOIN LATERAL jsonb_array_elements(c.segments) WITH ORDINALITY s(value,ord)
    CROSS JOIN LATERAL (
      SELECT coalesce(jsonb_agg(e),'[]') AS items
      FROM revision v CROSS JOIN LATERAL jsonb_array_elements(v.changes) e
      WHERE e->'chunkIndex'=to_jsonb(c.chunk_index) AND e->'segment'=to_jsonb(s.ord)
    ) changes
    WHERE (c.location_id,c.transcription_id)=(r.location_id,p_capture) AND EXISTS (
      SELECT FROM ranges WHERE studio.studio_knowledge_media_overlaps(starts,stops,
        (s.value->>'start')::numeric,(s.value->>'end')::numeric))
  ),'[]') END
$$;

DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_knowledge_library_unit(studio.studio_records,text,text,jsonb,uuid,integer,integer)'::regprocedure);
  patched:=replace(def,$old$'sourceCapturedAt','transcriptionId'$old$,$new$'sourceCapturedAt','transcriptionId','correctionRevisionId'$new$);
  patched:=replace(patched,' AS addresses,',' AS addresses, jsonb_agg(p ORDER BY ord) AS positions,');
  patched:=replace(patched,$old$'contextStart',coalesce(speech_lo,starts)$old$,$new$'native',addresses,'contextStart',coalesce(speech_lo,starts)$new$);
  patched:=replace(patched,'studio.studio_knowledge_library_related(r,p_part,p_related_capture,',
    'studio.studio_knowledge_library_unit_context(r,p_part,p_related_capture,');
  patched:=replace(patched,'coalesce(speech_lo,starts),coalesce(speech_hi,ends)))',
    'coalesce(speech_lo,starts),coalesce(speech_hi,ends),positions))');
  IF patched=def OR patched NOT LIKE '%positions)) WITH ORDINALITY%' THEN RAISE EXCEPTION 'Missing local video input fingerprint'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_agent_tool(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)'::regprocedure);
  patched:=replace(def,'studio.studio_knowledge_library_related(r,i.part,','studio.studio_knowledge_library_unit_context(r,i.part,');
  patched:=replace(patched,$old$(unit->>'contextEnd')::numeric);$old$,$new$(unit->>'contextEnd')::numeric,positions);$new$);
  patched:=replace(patched,$old$'first','last','from','through'$old$,$new$'first','last','from','through','native'$new$);
  IF patched=def OR patched NOT LIKE '%::numeric,positions);%' THEN RAISE EXCEPTION 'Missing corrected video context'; END IF;
  EXECUTE patched;
END $migration$;

CREATE FUNCTION studio.studio_knowledge_library_capture(r studio.studio_records,p_part text)
RETURNS uuid LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT CASE WHEN p_part='body' THEN studio.studio_knowledge_library_slide_capture(r)
    ELSE (r.payload->>'transcriptionId')::uuid END
$$;

-- Completed checkpoints remain eligible even when a later section failed.
-- Reuse is scoped to the exact direct confirmation or authorized watch item.
CREATE FUNCTION studio.studio_knowledge_library_replay(r studio.studio_records,p_part text,p_body text,p_positions jsonb,
  p_item jsonb,p_goal text,p_sections jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE capture uuid:=(p_sections->>'relatedCapture')::uuid; prior jsonb; first_index integer; last_index integer;
  section jsonb; fallback jsonb; outcome jsonb; pending jsonb:='[]'; reused jsonb:='[]'; at_index integer:=0;
BEGIN
  SELECT coalesce(i.source_sections->'reused','[]')||i.source_sections->'units' INTO prior
  FROM studio.studio_knowledge_agent_intakes i
  JOIN studio.studio_jobs j ON (j.location_id,j.id)=(i.location_id,i.job_id)
  WHERE (i.location_id,i.source_id,i.part,i.source_item)=(r.location_id,r.id,p_part,p_item)
    AND i.source_sections IS NOT NULL
  ORDER BY coalesce((i.source_sections->>'plannedAt')::timestamptz,j.created_at) DESC,i.job_id DESC LIMIT 1;

  WHILE at_index<jsonb_array_length(p_positions) LOOP
    section:=NULL;
    -- Match the saved native address. Old plans include native indices and
    -- an address ID. New plans can also find an unchanged range after an insertion.
    FOR fallback IN SELECT value FROM jsonb_array_elements(prior)
      WHERE CASE WHEN value ? 'native' THEN value->'native'->0=
        (p_positions->at_index)-ARRAY['from','through','sourceCapturedAt','transcriptionId','occurrences','correctionRevisionId']
        ELSE (value->>'first')::integer=at_index END
    LOOP
      last_index:=at_index+(fallback->>'last')::integer-(fallback->>'first')::integer;
      IF last_index>=jsonb_array_length(p_positions) THEN CONTINUE; END IF;
      section:=studio.studio_knowledge_library_unit(r,p_part,p_body,p_positions,capture,at_index,last_index);
      IF section->'id'=fallback->'id' THEN EXIT; END IF;
      section:=NULL;
    END LOOP;
    IF section IS NULL THEN
      SELECT value INTO STRICT fallback FROM jsonb_array_elements(p_sections->'units')
      WHERE at_index BETWEEN (value->>'first')::integer AND (value->>'last')::integer;
      last_index:=(fallback->>'last')::integer;
      -- Stop a new range at the first saved range that can still follow it.
      SELECT min(ordinal-1)::integer INTO first_index
      FROM jsonb_array_elements(p_positions) WITH ORDINALITY p(value,ordinal)
      WHERE ordinal-1>at_index AND ordinal-1<=last_index AND EXISTS (
        SELECT FROM jsonb_array_elements(prior) old
        WHERE old->'native'->0=p.value-ARRAY['from','through','sourceCapturedAt','transcriptionId','occurrences','correctionRevisionId']
          OR NOT old ? 'native' AND (old->>'first')::integer=ordinal-1);
      last_index:=least(last_index,first_index-1);
      section:=studio.studio_knowledge_library_unit(r,p_part,p_body,p_positions,capture,at_index,last_index);
    END IF;
    SELECT u.outcome INTO outcome
    FROM studio.studio_knowledge_library_source_units u
    WHERE (u.location_id,u.source_id,u.part,u.source_item)=(r.location_id,r.id,p_part,p_item)
      AND u.unit_id=(section->>'id')::uuid AND u.unit_revision=section->>'revision'
      AND u.outcome IS NOT NULL AND (u.source_goal=p_goal OR jsonb_array_length(u.outcome->'effects')>0)
    ORDER BY (u.outcome->>'completedAt')::timestamptz DESC NULLS LAST,u.job_id LIMIT 1;
    IF FOUND THEN
      reused:=reused||jsonb_build_array(section||jsonb_build_object('outcome',outcome));
    ELSE
      pending:=pending||jsonb_build_array(section);
    END IF;
    at_index:=last_index+1;
  END LOOP;
  RETURN p_sections||jsonb_build_object('units',pending,'reused',reused,
    'correctionEpoch',(studio.studio_current_transcript_correction(r)).id);
END $$;

CREATE OR REPLACE VIEW studio.studio_knowledge_library_source_units AS
SELECT i.location_id,i.job_id,i.source_id,i.source_item,i.part,i.source_fingerprint,i.source_goal,
  row_number() OVER (PARTITION BY i.location_id,i.source_id,i.part,i.job_id ORDER BY (u->>'first')::integer)::integer AS ordinal,
  (u->>'id')::uuid AS unit_id,u->>'revision' AS unit_revision,
  (i.source_sections->>'relatedCapture')::uuid AS related_capture,u AS address,entry.outcome
FROM studio.studio_knowledge_agent_intakes i
CROSS JOIN LATERAL (
  SELECT u,CASE WHEN ord<=i.source_section_cursor THEN i.source_section_outcomes->(ord::integer-1) END AS outcome
  FROM jsonb_array_elements(i.source_sections->'units') WITH ORDINALITY unit(u,ord)
  UNION ALL
  SELECT u-'outcome',u->'outcome' FROM jsonb_array_elements(i.source_sections->'reused') unit(u)
) entry;

CREATE FUNCTION studio.studio_knowledge_library_inputs_current(r studio.studio_records,i studio.studio_knowledge_agent_intakes,
  p_active boolean,p_body text,p_positions jsonb)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
  WITH current AS MATERIALIZED (
    SELECT (studio.studio_current_transcript_correction(r)).id::text AS epoch,
      CASE WHEN i.source_sections IS NOT NULL THEN studio.studio_knowledge_library_capture(r,i.part) END AS capture
  )
  SELECT (NOT (p_active OR i.source_sections IS NULL) OR current.epoch IS NOT DISTINCT FROM i.source_sections->>'correctionEpoch')
    AND (i.source_sections IS NULL OR NOT EXISTS (
      SELECT FROM jsonb_array_elements(i.source_sections->'units'||coalesce(i.source_sections->'reused','[]')) u
      CROSS JOIN LATERAL studio.studio_knowledge_library_unit(r,i.part,p_body,p_positions,
        current.capture,(u->>'first')::integer,(u->>'last')::integer) current_unit
      WHERE (u->>'revision',u->>'id') IS DISTINCT FROM (current_unit->>'revision',current_unit->>'id')
    ))
  FROM current
$$;

CREATE FUNCTION studio.studio_knowledge_video_claim_current(j studio.studio_jobs)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT NOT EXISTS (
    SELECT FROM studio.studio_knowledge_agent_intakes i
    JOIN studio.studio_records r ON (r.location_id,r.id)=(i.location_id,i.source_id)
    WHERE (i.location_id,i.job_id)=(j.location_id,j.id) AND studio.studio_knowledge_is_library_video(r)
      AND (r.archived OR r.deleted_at IS NOT NULL OR r.payload->>'visibility' IN ('private','restricted')
        OR studio.studio_video_evidence_pending(r.location_id,r.id)
        OR i.source_item ? 'watchId' AND NOT EXISTS (
          SELECT FROM studio.studio_knowledge_channel_items x
          JOIN studio.studio_knowledge_watches w ON (w.location_id,w.id)=(x.location_id,x.watch_id)
          JOIN studio.studio_knowledge_subject_sources s ON (s.location_id,s.watch_id,s.subject_id)=(w.location_id,w.id,w.subject_id)
          JOIN studio.studio_youtube_channels channel ON (channel.location_id,channel.channel_id)=(w.location_id,w.target->>'channelId')
          JOIN studio.platform_google_youtube_connections g ON (g.app,g.clerk_user_id,g.version)=(x.app,x.actor,x.connection_version)
          JOIN studio.studio_location_members m ON (m.location_id,m.location_app,m.clerk_user_id)=(x.location_id,x.app,x.actor)
          WHERE (x.location_id,x.record_id,x.watch_id::text,x.target_hash,x.app,x.actor)=
            (j.location_id,i.source_id,i.source_item->>'watchId',i.source_item->>'targetHash',i.source_item->>'app',j.created_by_clerk_user_id)
            AND (w.subject_id::text,w.authority,w.target#>>'{_watch,actor}',w.target#>>'{_watch,app}')=
              (j.payload->>'subjectId',i.source_item->>'authority',x.actor,x.app)
            AND w.enabled AND w.source_type='youtube_channel' AND x.target_hash=md5((w.target-'_watch')::text)
            AND s.id::text=i.source_item->>'bindingId' AND s.enabled AND s.binned_at IS NULL AND s.retired_at IS NULL
            AND x.video_id=studio.studio_video_id_of(r.source_url)
            AND m.role IN ('owner','admin') AND 'https://www.googleapis.com/auth/youtube.readonly'=ANY(g.granted_scopes))
        OR NOT EXISTS (
          SELECT FROM studio.studio_knowledge_source_version(r,i.part) v
          WHERE v.fingerprint=i.source_fingerprint AND
            studio.studio_knowledge_library_inputs_current(r,i,true,v.body,v.positions)))
  )
$$;

-- A stale sibling pass can hold the device's only lease. Close it before
-- offering fresh work. The normal meter settles the original lease.
CREATE FUNCTION studio.studio_cancel_stale_video_intakes(p_location text,p_record uuid)
RETURNS void LANGUAGE sql SET search_path='' AS $$
  WITH obsolete AS (
    SELECT j.id FROM studio.studio_knowledge_agent_intakes i
    JOIN studio.studio_jobs j ON (j.location_id,j.id)=(i.location_id,i.job_id)
    LEFT JOIN studio.studio_knowledge_run_usage u ON (u.location_id,u.job_id,u.lease_token)=(j.location_id,j.id,j.lease_token)
    WHERE (i.location_id,i.source_id)=(p_location,p_record) AND j.status IN ('queued','running')
      AND (u.continuation_key IS NULL OR pg_try_advisory_xact_lock(
        hashtextextended('knowledge-budget:'||j.location_id||':'||u.continuation_key,0)))
      AND i.source_item ?| ARRAY['watchId','videoDestinationId']
      AND NOT studio.studio_knowledge_video_claim_current(j)
    FOR UPDATE OF j SKIP LOCKED
  )
  UPDATE studio.studio_jobs j SET status='cancelled',lease_token=NULL,lease_owner=NULL,lease_expires_at=NULL,
    finished_at=clock_timestamp(),updated_at=clock_timestamp(),last_error_code='knowledge_source_changed'
  FROM obsolete WHERE j.id=obsolete.id
$$;

DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_queue_knowledge_intake(text,text,text,uuid,uuid,uuid,text,uuid,text,uuid)'::regprocedure);
  patched:=replace(def,'sectioned boolean;', 'sectioned boolean; video boolean;');
  patched:=replace(patched,$old$  sectioned:=NOT project_compat$old$,$new$
  video:=studio.studio_knowledge_is_library_video(r);
  sectioned:=NOT project_compat$new$);
  patched:=replace(patched,$old$    AND studio.studio_knowledge_library_needs_sections(r,p_part,v.body,v.positions);$old$,$new$
    AND (studio.studio_knowledge_library_needs_sections(r,p_part,v.body,v.positions) OR
      video AND v.positions IS NOT NULL AND ((studio.studio_current_transcript_correction(r)).id IS NOT NULL
        OR EXISTS (SELECT FROM studio.studio_knowledge_agent_intakes before
          WHERE (before.location_id,before.source_item,before.part)=(p_location,item,p_part) AND before.source_sections IS NOT NULL)));$new$);
  patched:=replace(patched,$old$  SELECT * INTO v FROM studio.studio_knowledge_source_version(r,p_part);$old$,$new$
  IF studio.studio_knowledge_is_library_video(r) AND r.payload->>'visibility' IN ('private','restricted') THEN RETURN NULL; END IF;
  IF studio.studio_knowledge_is_library_video(r) AND p_watch IS NOT NULL AND NOT EXISTS (
    SELECT FROM studio.studio_knowledge_channel_items x
    JOIN studio.platform_google_youtube_connections g ON (g.app,g.clerk_user_id,g.version)=(x.app,x.actor,x.connection_version)
    JOIN studio.studio_youtube_channels channel ON (channel.location_id,channel.channel_id)=(x.location_id,w.target->>'channelId')
    WHERE (x.location_id,x.record_id,x.watch_id,x.target_hash,x.app,x.actor)=
      (p_location,p_source,p_watch,item->>'targetHash',p_app,p_actor)
      AND w.source_type='youtube_channel' AND x.video_id=studio.studio_video_id_of(r.source_url)
      AND 'https://www.googleapis.com/auth/youtube.readonly'=ANY(g.granted_scopes)
  ) THEN RETURN NULL; END IF;
  SELECT * INTO v FROM studio.studio_knowledge_source_version(r,p_part);$new$);
  patched:=replace(patched,$old$  SELECT a.* INTO j FROM studio.studio_knowledge_agent_intakes i JOIN studio.studio_jobs a ON a.id=i.job_id$old$,$new$
  IF video THEN PERFORM studio.studio_cancel_stale_video_intakes(p_location,p_source); END IF;
  SELECT a.* INTO j FROM studio.studio_knowledge_agent_intakes i JOIN studio.studio_jobs a ON a.id=i.job_id$new$);
  patched:=replace(patched,$old$    AND i.source_item=item AND i.source_fingerprint=v.fingerprint$old$,$new$
    AND i.source_item=item AND i.source_fingerprint=v.fingerprint
    AND (NOT video OR studio.studio_knowledge_library_inputs_current(r,i,a.status<>'succeeded',v.body,v.positions))$new$);
  patched:=replace(patched,$old$      AND i.source_fingerprint=v.fingerprint AND i.source_goal=goal AND i.source_sections IS NOT NULL$old$,$new$
      AND i.source_fingerprint=v.fingerprint AND i.source_goal=goal AND i.source_sections IS NOT NULL
      AND (NOT video OR studio.studio_knowledge_library_inputs_current(r,i,true,v.body,v.positions))$new$);
  patched:=replace(patched,$old$    sections:=studio.studio_knowledge_library_sections(r,p_part,v.body,v.positions);$old$,$new$
    sections:=studio.studio_knowledge_library_sections(r,p_part,v.body,v.positions);
    IF video THEN
      sections:=studio.studio_knowledge_library_replay(r,p_part,v.body,v.positions,item,goal,sections)
        ||jsonb_build_object('plannedAt',clock_timestamp());
    END IF;$new$);
  patched:=replace(patched,$old$  RETURN j.id;
END$old$,$new$
  IF video AND sections ? 'reused' AND jsonb_array_length(sections->'units')=0 THEN
    UPDATE studio.studio_knowledge_agent_intakes
      SET source_outcome=jsonb_build_object('outcome','processed','reused',jsonb_array_length(sections->'reused'))
      WHERE (location_id,job_id)=(p_location,j.id);
    UPDATE studio.studio_jobs SET status='succeeded',finished_at=clock_timestamp(),updated_at=clock_timestamp()
      WHERE (location_id,id)=(p_location,j.id);
  END IF;
  RETURN j.id;
END$new$);
  IF patched=def OR patched NOT LIKE '%source_outcome=jsonb_build_object(%'
    OR patched NOT LIKE '%library_inputs_current(r,i,a.status%'
    OR patched NOT LIKE '%library_replay(r,p_part%' THEN RAISE EXCEPTION 'Missing selective video intake'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_import_part_current(studio.studio_records,uuid,text,uuid)'::regprocedure);
  patched:=replace(def,$old$      AND j.payload->>'subjectId'=p_subject::text$old$,$new$
      AND j.payload->>'subjectId'=p_subject::text
      AND (NOT studio.studio_knowledge_is_library_video(r)
        OR studio.studio_knowledge_library_inputs_current(r,i,j.status<>'succeeded',v.body,v.positions))$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing video result version check'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_lock_knowledge_source_intake(studio.studio_jobs,studio.studio_knowledge_agent_intakes)'::regprocedure);
  patched:=replace(def,$old$    WHERE v.fingerprint=i.source_fingerprint)$old$,$new$
    WHERE v.fingerprint=i.source_fingerprint AND (NOT studio.studio_knowledge_is_library_video(r)
      OR coalesce(r.payload->>'visibility','') NOT IN ('private','restricted')
        AND NOT studio.studio_video_evidence_pending(r.location_id,r.id)
        AND studio.studio_knowledge_library_inputs_current(r,i,true,v.body,v.positions)))$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing video checkpoint version check'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_agent_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
  patched:=regexp_replace(def,$old$AND NOT EXISTS \(SELECT FROM studio.studio_knowledge_agent_intakes i
           JOIN studio.studio_records r ON \(r.location_id,r.id\)=\(i.location_id,i.source_id\)
           WHERE \(i.location_id,i.job_id\)=\(studio_jobs.location_id,studio_jobs.id\)
             AND studio.studio_knowledge_is_library_video\(r\)
             AND studio.studio_video_evidence_pending\(r.location_id,r.id\)\)$old$,
    'AND studio.studio_knowledge_video_claim_current(studio_jobs)');
  patched:=replace(patched,$old$       IF FOUND THEN
         IF j.payload ? 'pasteSubmissionId' THEN$old$,$new$
       IF FOUND THEN
         SELECT i.* INTO intake FROM studio.studio_knowledge_agent_intakes i
         JOIN studio.studio_records r ON (r.location_id,r.id)=(i.location_id,i.source_id)
         WHERE (i.location_id,i.job_id)=(j.location_id,j.id) AND studio.studio_knowledge_is_library_video(r);
         IF FOUND THEN
           BEGIN
             PERFORM studio.studio_lock_knowledge_source_intake(j,intake);
           EXCEPTION WHEN insufficient_privilege OR SQLSTATE 'KA005' OR SQLSTATE 'KA008' THEN
             RETURN '[]'::jsonb;
           END;
         END IF;
         IF j.payload ? 'pasteSubmissionId' THEN$new$);
  patched:=replace(patched,$old$WHEN payload ? 'projectPass' THEN 2 ELSE 1 END,created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED;$old$,$new$
           WHEN payload ? 'projectPass' THEN 2 ELSE 1 END,created_at,
           CASE WHEN payload->>'part'='slides' THEN 1 ELSE 0 END,id LIMIT 1 FOR UPDATE SKIP LOCKED;$new$);
  IF patched=def OR patched NOT LIKE '%studio_lock_knowledge_source_intake(j,intake)%' THEN
    RAISE EXCEPTION 'Missing video claim version check';
  END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_member_job_action(text,text,text,uuid,text)'::regprocedure);
  patched:=replace(def,$old$    IF j.kind='studio.knowledge_agent' AND NOT studio.studio_video_job_destination_allowed(j) THEN
      RAISE EXCEPTION 'Confirm a current video destination before retrying' USING ERRCODE='KA008';
    END IF;$old$,$new$
    IF j.kind='studio.knowledge_agent' AND NOT studio.studio_video_job_destination_allowed(j) THEN
      RAISE EXCEPTION 'Confirm a current video destination before retrying' USING ERRCODE='KA008';
    END IF;
    IF j.kind='studio.knowledge_agent' AND NOT studio.studio_knowledge_video_claim_current(j) THEN
      RAISE EXCEPTION 'Video evidence changed. Use the current import.' USING ERRCODE='KA005';
    END IF;$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing video retry version check'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_complete_knowledge_agent(studio.studio_jobs,studio.studio_knowledge_agent_intakes,jsonb)'::regprocedure);
  patched:=replace(def,$old$      AND earlier.source_fingerprint=i.source_fingerprint AND earlier.source_outcome IS NOT NULL AND earlier.job_id<>j.id$old$,$new$
      AND earlier.source_fingerprint=i.source_fingerprint AND earlier.source_outcome IS NOT NULL AND earlier.job_id<>j.id
      AND (NOT studio.studio_knowledge_is_library_video(r)
        OR EXISTS (SELECT FROM studio.studio_knowledge_source_version(r,i.part) v
          WHERE studio.studio_knowledge_library_inputs_current(r,earlier,false,v.body,v.positions)))$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing selective result fence'; END IF;
  EXECUTE patched;
END $migration$;

-- The revision insert participates in the existing final-only gate. While
-- the correction lease is active its terminal trigger releases the intake.
-- Undo has no correction lease, so its revision can release immediately.
CREATE FUNCTION studio.studio_after_transcript_revision_intake() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM studio.studio_release_video_intake(NEW.location_id,NEW.record_id,true);
  RETURN NEW;
END $$;
CREATE TRIGGER studio_after_transcript_revision_intake AFTER INSERT ON studio.studio_transcript_correction_revisions
  FOR EACH ROW EXECUTE FUNCTION studio.studio_after_transcript_revision_intake();

REVOKE ALL ON FUNCTION
  studio.studio_corrected_transcript_segment(jsonb,jsonb),
  studio.studio_knowledge_source_media(studio.studio_records,text),
  studio.studio_knowledge_raw_source_version(studio.studio_records,text),
  studio.studio_knowledge_library_unit_context(studio.studio_records,text,uuid,numeric,numeric,jsonb),
  studio.studio_knowledge_library_capture(studio.studio_records,text),
  studio.studio_knowledge_library_replay(studio.studio_records,text,text,jsonb,jsonb,text,jsonb),
  studio.studio_knowledge_library_inputs_current(studio.studio_records,studio.studio_knowledge_agent_intakes,boolean,text,jsonb),
  studio.studio_knowledge_video_claim_current(studio.studio_jobs),
  studio.studio_cancel_stale_video_intakes(text,uuid),
  studio.studio_after_transcript_revision_intake()
FROM PUBLIC,anon,authenticated,service_role;

DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_release_video_intake(text,uuid,boolean)'::regprocedure);
  patched:=replace(def,'  BEGIN' || chr(10) || '    PERFORM studio.studio_import_knowledge_advance',
    '  BEGIN' || chr(10) || '    PERFORM studio.studio_cancel_stale_video_intakes(p_location,p_record);'
      || chr(10) || '    PERFORM studio.studio_import_knowledge_advance');
  IF patched=def THEN RAISE EXCEPTION 'Missing stale video lease recovery'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_offer_knowledge_channel_items(studio.studio_knowledge_watches,uuid)'::regprocedure);
  patched:=replace(def,$old$    WHERE char_length(v.body)<=200000
      AND NOT EXISTS ($old$,$new$    WHERE NOT EXISTS ($new$);
  patched:=replace(patched,$old$          AND ((j.status='succeeded'$old$,$new$
          AND studio.studio_knowledge_library_inputs_current(r,i,j.status<>'succeeded',v.body,v.positions)
          AND ((j.status='succeeded'$new$);
  IF patched=def OR patched NOT LIKE '%library_inputs_current%' THEN RAISE EXCEPTION 'Missing watch replay fence'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_confirm_video_destination(text,text,text,uuid,uuid,jsonb,text,uuid,text)'::regprocedure);
  patched:=replace(def,$old$AND t.pass='full' AND NOT t.gated$old$,$new$
    AND (t.pass='full' OR t.transcript_applied AND t.id::text=r.payload->>'transcriptionId') AND NOT t.gated$new$);
  patched:=replace(patched,$old$ORDER BY t.created_at DESC,t.id DESC LIMIT 1;$old$,$new$
    ORDER BY coalesce(t.transcript_applied AND t.id::text=r.payload->>'transcriptionId',false) DESC,t.created_at DESC,t.id DESC LIMIT 1;$new$);
  IF patched=def OR patched NOT LIKE '%ORDER BY coalesce(t.transcript_applied%' THEN RAISE EXCEPTION 'Missing applied capture confirmation'; END IF;
  EXECUTE patched;

  -- Progress includes checkpoints already covered by the same binding.
  def:=pg_get_functiondef('studio.studio_import_result_runs(text,text,text,uuid)'::regprocedure);
  patched:=replace(def,'i.source_section_cursor,','i.source_section_cursor+coalesce(jsonb_array_length(i.source_sections->''reused''),0),');
  patched:=replace(patched,'jsonb_array_length(i.source_sections->''units'')',
    'jsonb_array_length(i.source_sections->''units'')+coalesce(jsonb_array_length(i.source_sections->''reused''),0)');
  patched:=replace(patched,'audit.source_section_cursor,','audit.source_section_cursor+coalesce(jsonb_array_length(audit.source_sections->''reused''),0),');
  patched:=replace(patched,'jsonb_array_length(audit.source_sections->''units'')',
    'jsonb_array_length(audit.source_sections->''units'')+coalesce(jsonb_array_length(audit.source_sections->''reused''),0)');
  IF patched=def OR patched NOT LIKE '%audit.source_section_cursor+%' THEN RAISE EXCEPTION 'Missing cumulative video progress'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_agent_tool(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)'::regprocedure);
  patched:=replace(def,$old$'section',part.ordinal,'totalSections',jsonb_array_length(i.source_sections->'units'),$old$,$new$
    'section',part.ordinal+coalesce(jsonb_array_length(i.source_sections->'reused'),0),
    'totalSections',jsonb_array_length(i.source_sections->'units')+coalesce(jsonb_array_length(i.source_sections->'reused'),0),$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing cumulative device progress'; END IF;
  EXECUTE patched;

  -- Preserve the shared import meter after a pointer moves off an old job.
  -- For a watched item, keep the already-used continuation for that part.
  def:=pg_get_functiondef('studio.studio_meter_knowledge_lease()'::regprocedure);
  patched:=replace(def,$old$  IF OLD.status=NEW.status AND OLD.lease_token IS NOT DISTINCT FROM NEW.lease_token THEN RETURN NEW; END IF;$old$,$new$
  IF OLD.status<>'running' AND NEW.status<>'running'
    OR OLD.status=NEW.status AND OLD.lease_token IS NOT DISTINCT FROM NEW.lease_token THEN RETURN NEW; END IF;$new$);
  patched:=replace(patched,$old$  IF continuation IS NULL AND NEW.payload->>'sourceIntakeVersion'='1' THEN$old$,$new$
  IF continuation IS NULL AND NEW.payload ? 'videoDestinationId' THEN
    SELECT 'import:'||i.source_id::text INTO continuation FROM studio.studio_knowledge_agent_intakes i
    WHERE (i.location_id,i.job_id)=(NEW.location_id,NEW.id) AND i.source_item->>'videoDestinationId'=NEW.payload->>'videoDestinationId';
  END IF;
  IF continuation IS NULL AND NEW.payload->>'sourceIntakeVersion'='1' THEN
    SELECT u.continuation_key INTO continuation
    FROM studio.studio_knowledge_agent_intakes i
    JOIN studio.studio_knowledge_agent_intakes previous
      ON (previous.location_id,previous.source_id,previous.source_item,previous.part,previous.source_goal)=
        (i.location_id,i.source_id,i.source_item,i.part,i.source_goal)
    JOIN studio.studio_knowledge_run_usage u ON (u.location_id,u.job_id)=(previous.location_id,previous.job_id)
    JOIN studio.studio_records r ON (r.location_id,r.id)=(i.location_id,i.source_id)
    WHERE (i.location_id,i.job_id)=(NEW.location_id,NEW.id)
      AND i.source_item ? 'watchId' AND studio.studio_knowledge_is_library_video(r)
      AND u.continuation_key IS NOT NULL
    ORDER BY u.started_at,u.job_id LIMIT 1;
  END IF;
  IF continuation IS NULL AND NEW.payload->>'sourceIntakeVersion'='1' THEN$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing video allowance continuation'; END IF;
  EXECUTE patched;
END $migration$;

-- Keep the effects of earlier checkpoints visible on the current comparison.
-- Only extend a reader's already-authorized result jobs with the same binding.
DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_import_result_changes(text,uuid,uuid,uuid[])'::regprocedure);
  patched:=replace(def,' WITH v2 AS (',$new$
 WITH jobs AS (
   SELECT unnest(p_jobs) AS id
   UNION
   SELECT previous.job_id
   FROM studio.studio_knowledge_agent_intakes current
   JOIN studio.studio_knowledge_agent_intakes previous
     ON (previous.location_id,previous.source_id,previous.source_item,previous.part)=
       (current.location_id,current.source_id,current.source_item,current.part)
   WHERE (current.location_id,current.source_id)=(p_location,p_record) AND current.job_id=ANY(p_jobs)
     AND current.source_sections ? 'reused'
     AND previous.source_section_cursor>0
 ), v2 AS ($new$);
  patched:=replace(patched,'FROM unnest(p_jobs) AS j(id)','FROM jobs j');
  IF patched=def OR patched NOT LIKE '%FROM jobs j%' THEN RAISE EXCEPTION 'Missing carried video effects'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_import_result_summary(text,uuid,uuid,uuid[])'::regprocedure);
  patched:=replace(def,$old$       CROSS JOIN LATERAL jsonb_array_elements(i.source_section_outcomes) outcome$old$,$new$
       CROSS JOIN LATERAL (
         SELECT value AS outcome FROM jsonb_array_elements(i.source_section_outcomes)
         UNION ALL SELECT value->'outcome' FROM jsonb_array_elements(i.source_sections->'reused')
       ) history$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing carried video skip outcomes'; END IF;
  EXECUTE patched;

  -- Library takeaways use the same corrected speech, including for a video
  -- that remains in Library. The outline snapshot already owns its lease
  -- and stale-input checks. Retain the native offset for each speech fragment.
  def:=pg_get_functiondef('studio.studio_outline_input_before_conversations(text,uuid,bigint,text,text)'::regprocedure);
  patched:=replace(def,$old$  IF coalesce(octet_length(body),0)>400000$old$,$new$
  IF p_mode='record_text' AND p_input='transcript' AND studio.studio_video_evidence_pending(r.location_id,r.id) THEN
    RAISE EXCEPTION 'Wait for the current video evidence' USING ERRCODE='40001';
  END IF;
  IF p_mode='record_text' AND p_input='transcript' AND (studio.studio_current_transcript_correction(r)).id IS NOT NULL THEN
    SELECT v.body,jsonb_agg(jsonb_build_object('text',substr(v.body,(p->>'from')::integer+1,
      (p->>'through')::integer-(p->>'from')::integer),'start',p->'start_sec','end',p->'end_sec',
      'native',jsonb_build_object('recordId',r.id,'transcriptionId',p->'transcriptionId','chunkIndex',p->'chunkIndex',
        'segment',p->'segment','correctionRevisionId',p->'correctionRevisionId')) ORDER BY ord)
    INTO mac_body,speech
    FROM studio.studio_knowledge_source_media(r,'body') v
    CROSS JOIN LATERAL jsonb_array_elements(v.positions) WITH ORDINALITY a(p,ord) GROUP BY v.body;
    body:=mac_body;
  END IF;

  IF coalesce(octet_length(body),0)>400000$new$);
  patched:=replace(patched,$old$THEN s->'end' END END) ORDER BY n,i)$old$,$new$
    THEN s->'end' END END)||CASE WHEN s ? 'native' THEN
      s->'native'||jsonb_build_object('segmentOffset',i*2000) ELSE '{}'::jsonb END ORDER BY n,i)$new$);
  IF patched=def OR patched NOT LIKE '%segmentOffset%' THEN RAISE EXCEPTION 'Missing corrected Library takeaways'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_build_knowledge_range_snapshot(text,uuid,bigint,text,text,integer,integer,text)'::regprocedure);
  patched:=replace(def,$old$    full_text := r.payload->>p_input_id;$old$,$new$
    full_text := CASE WHEN p_input_id='transcript' THEN
      coalesce((studio.studio_current_transcript_correction(r)).transcript,r.payload->>p_input_id) ELSE r.payload->>p_input_id END;$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing corrected transcript range'; END IF;
  EXECUTE patched;
END $migration$;


-- Published Library takeaways keep their authorized snapshot. Validate each
-- quoted endpoint against its immutable correction revision before saving.
CREATE FUNCTION studio.studio_verify_corrected_library_findings() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE cite record; at_index integer; start_offset integer;
BEGIN
  IF NEW.stale_at_completion AND EXISTS (
    SELECT FROM studio.studio_records r WHERE (r.location_id,r.id)=(NEW.location_id,(NEW.snapshot#>>'{source,id}')::uuid)
      AND studio.studio_knowledge_is_library_video(r)
  ) THEN RAISE EXCEPTION 'Video evidence changed during extraction' USING ERRCODE='40001'; END IF;
  FOR cite IN
    SELECT unit,anchor.quote
    FROM jsonb_array_elements(NEW.result->'findings') f
    CROSS JOIN LATERAL (VALUES (f->>'unitId',f->>'quote'),(f->>'endUnitId',f->>'endQuote')) anchor(id,quote)
    JOIN LATERAL jsonb_array_elements(NEW.snapshot->'units') unit
      ON unit->>'id'=anchor.id AND unit ? 'correctionRevisionId'
  LOOP
    at_index:=strpos(cite.unit->>'text',cite.quote);
    start_offset:=(cite.unit->>'segmentOffset')::integer+at_index-1;
    IF at_index IS NULL OR at_index=0 OR strpos(substr(cite.unit->>'text',at_index+1),cite.quote)>0
      OR NOT studio.studio_corrected_transcript_quote(NEW.location_id,(cite.unit->>'recordId')::uuid,
        (cite.unit->>'correctionRevisionId')::uuid,(cite.unit->>'transcriptionId')::uuid,
        (cite.unit->>'chunkIndex')::integer,(cite.unit->>'segment')::integer,start_offset,
        start_offset+char_length(cite.quote),cite.quote) THEN
      RAISE EXCEPTION 'Use one exact occurrence in the corrected speech unit' USING ERRCODE='22023';
    END IF;
  END LOOP;
  RETURN NEW;
END $$;
CREATE TRIGGER studio_verify_corrected_library_findings BEFORE UPDATE OF result ON studio.studio_idea_reviews
  FOR EACH ROW WHEN (OLD.result IS NULL AND NEW.result IS NOT NULL AND NEW.workflow='knowledge_extract'
    AND (NEW.snapshot->'units' @? '$[*].correctionRevisionId'
      OR NEW.snapshot->>'mode'='outline' AND NEW.snapshot->>'evidenceInputId'='transcript'
      OR NEW.snapshot->>'mode'='record_text' AND NEW.snapshot->>'inputId'='transcript'))
  EXECUTE FUNCTION studio.studio_verify_corrected_library_findings();
REVOKE ALL ON FUNCTION studio.studio_verify_corrected_library_findings() FROM PUBLIC,anon,authenticated,service_role;
