-- A Library job keeps its existing result and allowance identity across leases.
-- Store coordinates and outcomes on its intake, with the same retention rules.
ALTER TABLE studio.studio_knowledge_agent_intakes
  ADD COLUMN source_sections jsonb,
  ADD COLUMN source_section_cursor integer NOT NULL DEFAULT 0,
  ADD COLUMN source_section_outcomes jsonb NOT NULL DEFAULT '[]';

CREATE FUNCTION studio.studio_knowledge_library_slide_capture(r studio.studio_records)
RETURNS uuid LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT t.id FROM studio.studio_video_transcriptions t
  WHERE (t.location_id,t.record_id)=(r.location_id,r.id)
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
$$;

DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_knowledge_source_media(studio.studio_records,text)'::regprocedure);
  patched:=regexp_replace(def,'WITH slide_run AS [(].*?[)] *, entries AS [(]',
    'WITH slide_run AS (SELECT studio.studio_knowledge_library_slide_capture(r) AS id WHERE p_part=''slides''), entries AS (','s');
  patched:=replace(patched,$old$AND btrim(f.ocr_text)<>''$old$,$new$$new$);
  patched:=replace(patched,$old$'transcriptionId',f.transcription_id,'frameIndex',f.frame_index,'sourceCapturedAt',f.created_at)$old$,
    $new$'transcriptionId',f.transcription_id,'frameIndex',f.frame_index,'sourceCapturedAt',f.created_at,
       'occurrences',coalesce(f.occurrences,jsonb_build_array(jsonb_build_object('start',f.scene_start,'end',f.scene_end))))$new$);
  IF patched=def OR patched LIKE '%base.created_at%' OR patched NOT LIKE '%f.occurrences%' THEN
    RAISE EXCEPTION 'Missing Library slide capture selection';
  END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_source_version(studio.studio_records,text)'::regprocedure);
  patched:=replace(def,$old$'segment','sourceCapturedAt']$old$,$new$'segment','sourceCapturedAt','occurrences']$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing source fingerprint position fields'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_source_quote_position(studio.studio_records,studio.studio_knowledge_agent_intakes,jsonb)'::regprocedure);
  patched:=replace(def,$old$e.value-'from'-'through'$old$,$new$e.value-'from'-'through'-'occurrences'$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing source quote position fields'; END IF;
  EXECUTE patched;
END $migration$;

-- New protocol for long or dense timed media. Small and historical jobs retain
-- their existing part contract. Keep both versions when OCR arrives late.
CREATE FUNCTION studio.studio_knowledge_library_needs_sections(r studio.studio_records,p_part text,p_body text,p_positions jsonb)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT p_positions IS NOT NULL AND (
    octet_length(p_body)>8192 OR jsonb_array_length(p_positions)>24
    OR EXISTS (SELECT FROM jsonb_array_elements(p_positions) p
      WHERE coalesce((p->>'end_sec')::numeric,(p->>'start_sec')::numeric)>600)
    OR p_part='slides' AND EXISTS (SELECT FROM jsonb_array_elements(p_positions) p WHERE p->'from'=p->'through')
    OR EXISTS (SELECT FROM studio.studio_video_transcript_chunks c
      WHERE (c.location_id,c.transcription_id::text)=(r.location_id,r.payload->>'transcriptionId')
      GROUP BY c.transcription_id HAVING sum(jsonb_array_length(c.segments))>24)
  )
$$;

-- An interval comparison uses half-open ranges. A point frame still belongs
-- to the interval that contains it.
CREATE FUNCTION studio.studio_knowledge_media_overlaps(a numeric,b numeric,c numeric,d numeric)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT a<d AND c<b OR a=b AND a>=c AND a<d OR c=d AND c>=a AND c<b OR a=b AND b=c AND c=d
$$;

-- Section addresses depend on their native source coordinates and exact
-- inputs. Absolute offsets can move in a later revision without moving an
-- otherwise identical section. The interval hash includes the matching OCR.
CREATE FUNCTION studio.studio_knowledge_library_related(r studio.studio_records,p_part text,p_capture uuid,
  p_start numeric,p_end numeric)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT CASE WHEN p_part='body' THEN coalesce((
    SELECT jsonb_agg(jsonb_build_object('transcriptionId',f.transcription_id,'frameIndex',f.frame_index,
      'start_sec',f.time_seconds,'occurrences',ranges.items,'text',f.ocr_text) ORDER BY f.time_seconds,f.frame_index)
    FROM studio.studio_video_frames f
    CROSS JOIN LATERAL (
      SELECT jsonb_agg(occurrence ORDER BY ord) items FROM jsonb_array_elements(coalesce(f.occurrences,
        jsonb_build_array(jsonb_build_object('start',f.scene_start,'end',f.scene_end))))
        WITH ORDINALITY ranges(occurrence,ord)
      WHERE studio.studio_knowledge_media_overlaps(p_start,p_end,(occurrence->>'start')::numeric,(occurrence->>'end')::numeric)
    ) ranges
    WHERE (f.location_id,f.transcription_id)=(r.location_id,p_capture) AND f.status='verified' AND ranges.items IS NOT NULL
  ),'[]') ELSE coalesce((
    SELECT jsonb_agg(jsonb_build_object('transcriptionId',c.transcription_id,'chunkIndex',c.chunk_index,
      'segment',s.ord,'start_sec',s.value->'start','end_sec',s.value->'end','text',s.value->'text')
      ORDER BY c.chunk_index,s.ord)
    FROM studio.studio_video_transcript_chunks c
    CROSS JOIN LATERAL jsonb_array_elements(c.segments) WITH ORDINALITY s(value,ord)
    WHERE (c.location_id,c.transcription_id)=(r.location_id,p_capture)
      AND studio.studio_knowledge_media_overlaps(p_start,p_end,(s.value->>'start')::numeric,(s.value->>'end')::numeric)
  ),'[]') END
$$;

CREATE FUNCTION studio.studio_knowledge_library_unit(r studio.studio_records,p_part text,p_body text,p_positions jsonb,
  p_related_capture uuid,p_first integer,p_last integer)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
  WITH entries AS (
    SELECT p,ord,(p->>'start_sec')::numeric AS at,coalesce((p->>'end_sec')::numeric,(p->>'start_sec')::numeric) AS ends
    FROM jsonb_array_elements(p_positions) WITH ORDINALITY positions(p,ord) WHERE ord BETWEEN p_first+1 AND p_last+1
  ), bounds AS (
    SELECT (p_positions->p_first->>'from')::integer AS lo,(p_positions->p_last->>'through')::integer AS hi,
      min(at) AS starts,max(entries.ends) AS ends,
      min(greatest(at-15,coalesce(appearance.starts,at))) FILTER (WHERE p_part='slides') AS speech_lo,
      max(least(at+15,coalesce(appearance.ends,at))) FILTER (WHERE p_part='slides') AS speech_hi,
      jsonb_agg(p-ARRAY['from','through','sourceCapturedAt','transcriptionId','occurrences'] ORDER BY ord) AS addresses,
      jsonb_agg(p-ARRAY['from','through','sourceCapturedAt','transcriptionId'] ORDER BY ord) AS native_positions,
      coalesce(jsonb_agg(jsonb_build_object('frameIndex',p->'frameIndex','reason','No OCR text was saved for this slide.')
        ORDER BY ord) FILTER (WHERE p->>'type'='ocr' AND p->'from'=p->'through'),'[]') AS missing_ocr
    FROM entries
    LEFT JOIN LATERAL (
      SELECT (o->>'start')::numeric AS starts,(o->>'end')::numeric AS ends
      FROM jsonb_array_elements(p->'occurrences') o
      WHERE (o->>'start')::numeric<=at AND at<(o->>'end')::numeric LIMIT 1
    ) appearance ON p_part='slides'
  )
  SELECT jsonb_build_object('id',md5(jsonb_build_array(r.id,p_part,addresses)::text)::uuid,
    'first',p_first,'last',p_last,'from',lo,'through',hi,'start',starts,'end',ends,'missingOcr',missing_ocr,
    'contextStart',coalesce(speech_lo,starts),'contextEnd',coalesce(speech_hi,ends),
    'revision',encode(sha256(convert_to(jsonb_build_array(
      substr(p_body,lo+1,hi-lo),native_positions,(
        SELECT coalesce(jsonb_agg(e-'transcriptionId' ORDER BY ord),'[]')
        FROM jsonb_array_elements(studio.studio_knowledge_library_related(r,p_part,p_related_capture,
          coalesce(speech_lo,starts),coalesce(speech_hi,ends))) WITH ORDINALITY related(e,ord)))::text,'UTF8')),'hex'))
  FROM bounds
$$;

CREATE FUNCTION studio.studio_knowledge_library_sections(r studio.studio_records,p_part text,p_body text,p_positions jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE units jsonb:='[]'; capture uuid; slide_capture uuid; starts numeric; stops numeric;
  previous_end numeric; first integer:=0; n integer; lo integer; hi integer; pos jsonb;
  boundaries numeric[];
BEGIN
  slide_capture:=studio.studio_knowledge_library_slide_capture(r);
  capture:=CASE WHEN p_part='body' THEN slide_capture ELSE (r.payload->>'transcriptionId')::uuid END;
  SELECT array_agg(DISTINCT (o->>'start')::numeric ORDER BY (o->>'start')::numeric) INTO boundaries
  FROM studio.studio_video_frames f
  CROSS JOIN LATERAL jsonb_array_elements(coalesce(f.occurrences,jsonb_build_array(jsonb_build_object('start',f.scene_start)))) o
  WHERE (f.location_id,f.transcription_id)=(r.location_id,slide_capture) AND f.status='verified';
  FOR n IN 0..jsonb_array_length(p_positions)-1 LOOP
    pos:=p_positions->n;
    stops:=(pos->>'start_sec')::numeric;
    hi:=(pos->>'through')::integer;
    IF n>first AND (stops-starts>=90 OR n-first>=16
      OR octet_length(substr(p_body,lo+1,hi-lo))>5600
      OR stops-starts>=25 AND (stops-previous_end>=3 OR EXISTS (
        SELECT FROM unnest(boundaries) b WHERE b>=(p_positions->(n-1)->>'start_sec')::numeric AND b<stops))) THEN
      units:=units||jsonb_build_array(studio.studio_knowledge_library_unit(r,p_part,p_body,p_positions,capture,first,n-1));
      first:=n;
    END IF;
    IF n=first THEN starts:=stops; lo:=(pos->>'from')::integer; END IF;
    previous_end:=coalesce((pos->>'end_sec')::numeric,stops);
  END LOOP;
  units:=units||jsonb_build_array(studio.studio_knowledge_library_unit(r,p_part,p_body,p_positions,capture,first,jsonb_array_length(p_positions)-1));
  RETURN jsonb_build_object('version',1,'relatedCapture',capture,'units',units);
END $$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_intake_parts(i studio.studio_knowledge_agent_intakes,p_body text)
RETURNS TABLE(part_id uuid,ordinal integer,body text,start_char integer)
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT * FROM studio.studio_knowledge_agent_parts(CASE WHEN i.source_item IS NULL THEN i.id
   ELSE md5(jsonb_build_array(i.location_id,i.source_item->'bindingId',i.source_item->'key',i.part,i.source_fingerprint)::text)::uuid END,p_body)
 WHERE i.source_sections IS NULL
 UNION ALL
 SELECT (u->>'id')::uuid,ord::integer,substr(p_body,(u->>'from')::integer+1,(u->>'through')::integer-(u->>'from')::integer),
   (u->>'from')::integer
 FROM jsonb_array_elements(i.source_sections->'units') WITH ORDINALITY entries(u,ord)
 WHERE i.capability IS NULL OR ord=i.source_section_cursor+1
$$;

-- The source tool exposes only the current section. It never gives the model
-- a cursor into a later section or the whole source. scanText is server-only
-- input to the existing redaction layer.
ALTER FUNCTION studio.studio_knowledge_agent_tool(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)
  RENAME TO studio_knowledge_agent_tool_before_library_sections;
CREATE FUNCTION studio.studio_knowledge_agent_tool(j studio.studio_jobs,i studio.studio_knowledge_agent_intakes,p_tool text,a jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE r studio.studio_records; v record; unit jsonb; part record; positions jsonb; related jsonb; earlier jsonb;
BEGIN
  IF i.source_sections IS NOT NULL AND NOT studio.studio_knowledge_v2_reader_enabled() THEN
    RAISE EXCEPTION 'Library section processing is unavailable' USING ERRCODE='KA008';
  END IF;
  IF i.source_sections IS NULL OR p_tool<>'read_thread' THEN
    RETURN studio.studio_knowledge_agent_tool_before_library_sections(j,i,p_tool,a);
  END IF;
  IF a ? 'cursor' THEN RAISE EXCEPTION 'This lease reads only the current Library section' USING ERRCODE='KA004'; END IF;
  r:=studio.studio_lock_knowledge_source_intake(j,i);
  SELECT * INTO STRICT v FROM studio.studio_knowledge_source_version(r,i.part);
  unit:=i.source_sections->'units'->i.source_section_cursor;
  SELECT * INTO STRICT part FROM studio.studio_knowledge_intake_parts(i,v.body);
  SELECT jsonb_agg(p ORDER BY ord) INTO positions FROM jsonb_array_elements(v.positions) WITH ORDINALITY pos(p,ord)
    WHERE ord BETWEEN (unit->>'first')::integer+1 AND (unit->>'last')::integer+1;
  related:=studio.studio_knowledge_library_related(r,i.part,(i.source_sections->>'relatedCapture')::uuid,
    (unit->>'contextStart')::numeric,(unit->>'contextEnd')::numeric);
  IF unit->>'revision' IS DISTINCT FROM studio.studio_knowledge_library_unit(r,i.part,v.body,v.positions,
    (i.source_sections->>'relatedCapture')::uuid,(unit->>'first')::integer,(unit->>'last')::integer)->>'revision' THEN
    RAISE EXCEPTION 'Library section inputs changed' USING ERRCODE='KA005';
  END IF;
  -- Show nearby pending changes as comparison leads. Their quotes and base
  -- revisions still require the regular evidence and approved-read checks.
  SELECT coalesce(jsonb_agg(d.proposal ORDER BY d.created_at DESC,d.id),'[]') INTO earlier FROM (
    SELECT c.id,c.created_at,jsonb_build_object('id',c.id,'operation',c.kind,'text',c.receipt#>'{input,text}') proposal
    FROM studio.studio_knowledge_changes c
    JOIN studio.studio_knowledge_agent_intakes p ON (p.location_id,p.job_id::text)=(c.location_id,c.receipt->>'sourceIntakeJobId')
    WHERE c.location_id=j.location_id AND c.subject_id=(j.payload->>'subjectId')::uuid AND c.status='pending'
      AND p.source_item=i.source_item AND p.source_id=i.source_id
    ORDER BY c.created_at DESC,c.id LIMIT 4
  ) d;
  UPDATE studio.studio_knowledge_agent_intakes SET read_parts=ARRAY[part.part_id]
    WHERE (location_id,id)=(i.location_id,i.id);
  RETURN jsonb_build_object('coverage','complete','nextCursor',NULL,'scanText',v.body,
    'unit',unit-ARRAY['first','last','from','through'],'sourceVersion',i.source_fingerprint,
    'section',part.ordinal,'totalSections',jsonb_array_length(i.source_sections->'units'),
    'parts',jsonb_build_array(jsonb_build_object('partId',part.part_id,'ordinal',part.ordinal,
      'text',part.body,'startChar',part.start_char,'positions',positions)),
    'related',related,'earlierProposals',earlier);
END $$;

DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_queue_knowledge_intake(text,text,text,uuid,uuid,uuid,text,uuid,text)'::regprocedure);
  patched:=replace(def,'project_compat boolean:=false;', 'project_compat boolean:=false; sectioned boolean; sections jsonb;');
  patched:=replace(patched,$old$  IF NOT FOUND OR char_length(v.body)>200000 THEN RETURN NULL; END IF;$old$,$new$
  IF NOT FOUND THEN RETURN NULL; END IF;
  sectioned:=NOT project_compat AND (p_watch IS NULL OR w.source_type='youtube_channel')
    AND studio.studio_knowledge_v2_reader_enabled()
    AND studio.studio_knowledge_library_needs_sections(r,p_part,v.body,v.positions);
  IF NOT sectioned AND char_length(v.body)>200000 THEN RETURN NULL; END IF;$new$);
  patched:=replace(patched,$old$AND d.report->>'knowledgeAgentConversationVersion'='1'$old$,
    $new$AND d.report->>'knowledgeAgentConversationVersion'='1'
    AND (NOT sectioned OR d.report->>'knowledgeLibrarySectionsVersion'='1')$new$);
  patched:=replace(patched,$old$  IF device IS NULL THEN RETURN NULL; END IF;$old$,$new$  IF device IS NULL THEN RETURN NULL; END IF;
  IF sectioned THEN
    -- Reuse the same result and checkpoint after retry. The saved source and
    -- goal checks below still guard every new lease.
    SELECT a.* INTO j FROM studio.studio_knowledge_agent_intakes i
    JOIN studio.studio_jobs a ON (a.location_id,a.id)=(i.location_id,i.job_id)
    WHERE i.location_id=p_location AND i.source_item=item AND i.part=p_part
      AND i.source_fingerprint=v.fingerprint AND i.source_goal=goal AND i.source_sections IS NOT NULL
      AND a.created_by_clerk_user_id=p_actor AND a.status IN ('failed','dead','cancelled')
    ORDER BY a.created_at DESC,a.id LIMIT 1 FOR UPDATE OF a;
    IF FOUND THEN
      UPDATE studio.studio_jobs SET status='queued',device_id=device,route=plan,run_after=statement_timestamp(),
        updated_at=clock_timestamp(),finished_at=NULL,last_error_code=NULL,last_error_message=NULL
      WHERE id=j.id;
      RETURN j.id;
    END IF;
    sections:=studio.studio_knowledge_library_sections(r,p_part,v.body,v.positions);
  END IF;$new$);
  patched:=replace(patched,$old$    CASE WHEN project_compat THEN '{}'::jsonb ELSE '{"sourceIntakeVersion":1}'::jsonb END||$old$,
    $new$    CASE WHEN project_compat THEN '{}'::jsonb ELSE '{"sourceIntakeVersion":1}'::jsonb END||
    CASE WHEN sectioned THEN '{"sourceSectionsVersion":1}'::jsonb ELSE '{}'::jsonb END||$new$);
  patched:=replace(patched,$old$source_item,source_fingerprint,source_goal)$old$,$new$source_item,source_fingerprint,source_goal,source_sections)$new$);
  patched:=replace(patched,$old$CASE WHEN NOT project_compat THEN goal END);$old$,
    $new$CASE WHEN NOT project_compat THEN goal END,sections);$new$);
  IF patched=def OR patched NOT LIKE '%goal END,sections)%' OR patched NOT LIKE '%sourceSectionsVersion%'
    OR patched LIKE '%IF NOT FOUND OR char_length(v.body)>200000%' THEN RAISE EXCEPTION 'Missing Library section admission'; END IF;
  EXECUTE patched;

  -- Namespace model request keys by section. The proposal and evidence
  -- contracts otherwise use their normal validators.
  def:=pg_get_functiondef('studio.studio_knowledge_agent_tool_before_duplicate_guard(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)'::regprocedure);
  patched:=replace(def,$old$receipt:=md5(p_intake.id::text||':'||(a->>'requestKey'))::uuid;$old$,
    $new$receipt:=md5(p_intake.id::text||':'||coalesce((p_intake.source_sections->'units'->p_intake.source_section_cursor->>'id')||':','')||(a->>'requestKey'))::uuid;$new$);
  IF patched=def OR patched NOT LIKE '%studio_knowledge_intake_parts(p_intake,%' THEN RAISE EXCEPTION 'Missing section quote and receipt scope'; END IF;
  EXECUTE patched;
END $migration$;

CREATE FUNCTION studio.studio_knowledge_library_requeue(j studio.studio_jobs,p_event text,p_code text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  UPDATE studio.studio_jobs SET status='queued',run_after=statement_timestamp(),updated_at=clock_timestamp(),
    lease_owner=NULL,lease_token=NULL,lease_expires_at=NULL,finished_at=NULL,
    last_error_code=NULL,last_error_message=NULL
  WHERE (location_id,id)=(j.location_id,j.id) AND lease_token=j.lease_token AND lease_expires_at>clock_timestamp();
  IF NOT FOUND THEN RAISE EXCEPTION 'Library section lease expired' USING ERRCODE='KA008'; END IF;
  INSERT INTO studio.studio_job_events(job_id,location_id,attempt,event,worker_id,error_code)
  VALUES(j.id,j.location_id,j.attempts,p_event,j.lease_owner,p_code);
END $$;

-- Bisect only the uncommitted interval. A split is never a successful read,
-- and the old lease cannot complete either of the replacement sections.
CREATE FUNCTION studio.studio_knowledge_library_reduce(j studio.studio_jobs,i studio.studio_knowledge_agent_intakes,p_code text)
RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
DECLARE r studio.studio_records; v record; unit jsonb; patched jsonb; start_index integer; end_index integer; middle integer;
  capture uuid; cut integer:=i.source_section_cursor;
BEGIN
  IF i.source_sections IS NULL OR coalesce(p_code,'') NOT IN ('knowledge_context_limit','knowledge_time_limit','knowledge_token_limit')
    OR coalesce((j.payload#>>'{runBudget,unitTokens}')::integer,0)<=0 OR coalesce((j.payload#>>'{runBudget,unitMs}')::integer,0)<=0
  THEN RETURN false; END IF;
  unit:=i.source_sections->'units'->cut;
  start_index:=(unit->>'first')::integer;
  end_index:=(unit->>'last')::integer;
  IF start_index>=end_index THEN RETURN false; END IF;
  r:=studio.studio_lock_knowledge_source_intake(j,i);
  SELECT * INTO STRICT v FROM studio.studio_knowledge_source_version(r,i.part);
  middle:=(start_index+end_index)/2;
  capture:=(i.source_sections->>'relatedCapture')::uuid;
  SELECT jsonb_agg(section ORDER BY pos,split_order) INTO patched FROM (
    SELECT value AS section,ord AS pos,0 AS split_order FROM jsonb_array_elements(i.source_sections->'units')
      WITH ORDINALITY e(value,ord) WHERE ord<>cut+1
    UNION ALL SELECT studio.studio_knowledge_library_unit(r,i.part,v.body,v.positions,capture,start_index,middle),cut+1,1
    UNION ALL SELECT studio.studio_knowledge_library_unit(r,i.part,v.body,v.positions,capture,middle+1,end_index),cut+1,2
  ) units;
  UPDATE studio.studio_knowledge_agent_intakes SET source_sections=jsonb_set(source_sections,'{units}',patched),
    capability=NULL,capability_expires_at=NULL,read_parts='{}',staged='{}',final_request=NULL
  WHERE (location_id,id)=(i.location_id,i.id);
  PERFORM studio.studio_knowledge_library_requeue(j,'retry_scheduled',p_code);
  RETURN true;
EXCEPTION WHEN SQLSTATE 'KA005' OR SQLSTATE 'KA008' OR insufficient_privilege THEN
  RETURN false;
END $$;

-- Admit the section's receipts through the existing writer before moving the
-- cursor. The same transaction settles the lease and stores the replay hash.
DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_complete_knowledge_agent(studio.studio_jobs,studio.studio_knowledge_agent_intakes,jsonb)'::regprocedure);
  patched:=replace(def,$old$n integer;$old$,$new$n integer; section_outcome jsonb; last_section boolean:=true;$new$);
  patched:=replace(patched,$old$    IF NOT studio.studio_complete_job(j.id,j.lease_owner,j.lease_token,$old$,$new$
    IF i.source_sections IS NOT NULL THEN
      section_outcome:=jsonb_build_object(
        'unit',i.source_sections->'units'->i.source_section_cursor,'skipReasons',skipped,
        'effects',effects,'completedAt',clock_timestamp(),'lease',j.lease_token);
      last_section:=i.source_section_cursor+1=jsonb_array_length(i.source_sections->'units');
      UPDATE studio.studio_knowledge_agent_intakes SET source_section_cursor=source_section_cursor+1,
        source_section_outcomes=source_section_outcomes||jsonb_build_array(section_outcome),
        capability=NULL,capability_expires_at=NULL,read_parts='{}',staged='{}',final_request=NULL
      WHERE (location_id,id)=(i.location_id,i.id);
      IF NOT last_section THEN
        PERFORM studio.studio_knowledge_library_requeue(j,'requeued');
        RETURN true;
      END IF;
      SELECT coalesce(jsonb_object_agg(k.key,k.value),'{}') INTO skipped
      FROM jsonb_array_elements(i.source_section_outcomes||jsonb_build_array(section_outcome)) s
      CROSS JOIN LATERAL jsonb_each(s->'skipReasons') k;
      SELECT coalesce(jsonb_agg(e),'[]') INTO effects
      FROM jsonb_array_elements(i.source_section_outcomes||jsonb_build_array(section_outcome)) s
      CROSS JOIN LATERAL jsonb_array_elements(s->'effects') e;
      n:=jsonb_array_length(effects);
      i.final_request:=jsonb_build_object('processedPartIds',(SELECT jsonb_agg(u->'id' ORDER BY ord)
        FROM jsonb_array_elements(i.source_sections->'units') WITH ORDINALITY e(u,ord)));
    END IF;
    IF NOT studio.studio_complete_job(j.id,j.lease_owner,j.lease_token,$new$);
  IF patched=def OR patched NOT LIKE '%last_section%' THEN RAISE EXCEPTION 'Missing Library section finalization'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_agent_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
  patched:=replace(def,$old$AND (NOT payload ? 'sourceKind' OR d.report->>'knowledgeAgentConversationVersion'='1')$old$,
    $new$AND (NOT payload ? 'sourceKind' OR d.report->>'knowledgeAgentConversationVersion'='1')
         AND (NOT payload ? 'sourceSectionsVersion'
           OR d.report->>'knowledgeLibrarySectionsVersion'='1' AND p_body->>'knowledgeLibrarySectionsVersion'='1')$new$);
  patched:=replace(patched,$old$IF p_operation='complete' OR tool_mode AND EXISTS ($old$,
    $new$IF p_operation='complete' OR p_operation='fail' AND EXISTS (
         SELECT FROM studio.studio_jobs WHERE (location_id,id)=(d.location_id,v_job_id) AND payload ? 'sourceSectionsVersion'
       ) OR tool_mode AND EXISTS ($new$);
  patched:=replace(patched,$old$       IF p_operation='fail' THEN
         UPDATE studio.studio_knowledge_agent_intakes$old$,$new$       IF p_operation='fail' THEN
         IF studio.studio_knowledge_library_reduce(j,intake,p_body#>>'{failure,code}') THEN
           PERFORM studio.studio_record_failed_knowledge_usage(j,d,p_body->'failure','"retry_scheduled"');
           RETURN '"retry_scheduled"';
         END IF;
         UPDATE studio.studio_knowledge_agent_intakes$new$);
  patched:=replace(patched,$old$         RETURN studio.studio_knowledge_agent_tool(j,intake,p_body->>'tool',p_body->'input');$old$,$new$
         IF intake.source_sections IS NOT NULL AND p_body->>'tool'='complete_intake' THEN
           RAISE EXCEPTION 'Finish the native turn before committing this Library section' USING ERRCODE='KA007';
         END IF;
         RETURN studio.studio_knowledge_agent_tool(j,intake,p_body->>'tool',p_body->'input');$new$);
  patched:=replace(patched,$old$       RETURN to_jsonb(studio.studio_finish_project_overview(j,intake,p_body->'result'));$old$,$new$
       IF intake.source_sections IS NOT NULL THEN
         PERFORM studio.studio_knowledge_agent_tool(j,intake,'complete_intake',p_body#>'{result,sourceCheckpoint}');
         SELECT * INTO STRICT intake FROM studio.studio_knowledge_agent_intakes WHERE location_id=j.location_id AND job_id=j.id;
       END IF;
       RETURN to_jsonb(studio.studio_finish_project_overview(j,intake,p_body->'result'));$new$);
  IF patched=def OR patched NOT LIKE '%sourceCheckpoint%' OR patched NOT LIKE '%knowledge_library_reduce%'
    OR patched NOT LIKE '%knowledgeLibrarySectionsVersion%' THEN RAISE EXCEPTION 'Missing Library section device contract'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_import_knowledge_advance(text,uuid)'::regprocedure);
  patched:=replace(def,'IF slides IS NOT NULL AND char_length(slides) BETWEEN 1 AND 200000 THEN',
    'IF slides IS NOT NULL AND slides <> '''' THEN');
  patched:=replace(patched,'coalesce(char_length(slides),0) NOT BETWEEN 1 AND 200000','coalesce(slides,'''')=''''');
  IF patched=def OR patched LIKE '%char_length(slides)%' THEN RAISE EXCEPTION 'Missing Library slide length guard'; END IF;
  EXECUTE patched;
END $migration$;

REVOKE ALL ON FUNCTION
  studio.studio_knowledge_library_slide_capture(studio.studio_records),
  studio.studio_knowledge_library_needs_sections(studio.studio_records,text,text,jsonb),
  studio.studio_knowledge_media_overlaps(numeric,numeric,numeric,numeric),
  studio.studio_knowledge_library_related(studio.studio_records,text,uuid,numeric,numeric),
  studio.studio_knowledge_library_unit(studio.studio_records,text,text,jsonb,uuid,integer,integer),
  studio.studio_knowledge_library_sections(studio.studio_records,text,text,jsonb),
  studio.studio_knowledge_library_reduce(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text),
  studio.studio_knowledge_library_requeue(studio.studio_jobs,text,text),
  studio.studio_knowledge_agent_tool(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)
FROM PUBLIC,anon,authenticated,service_role;

-- Private per-unit cursor for verification and selective revision work.
CREATE VIEW studio.studio_knowledge_library_source_units AS
SELECT i.location_id,i.job_id,i.source_id,i.source_item,i.part,i.source_fingerprint,i.source_goal,
  ord::integer AS ordinal,(u->>'id')::uuid AS unit_id,u->>'revision' AS unit_revision,
  (i.source_sections->>'relatedCapture')::uuid AS related_capture,u AS address,
  CASE WHEN ord<=i.source_section_cursor THEN i.source_section_outcomes->(ord::integer-1) END AS outcome
FROM studio.studio_knowledge_agent_intakes i
CROSS JOIN LATERAL jsonb_array_elements(i.source_sections->'units') WITH ORDINALITY unit(u,ord);
REVOKE ALL ON studio.studio_knowledge_library_source_units FROM PUBLIC,anon,authenticated,service_role;

DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_import_result_runs(text,text,text,uuid)'::regprocedure);
  patched:=replace(def,$old$i.source_outcome
   FROM source a$old$,$new$CASE WHEN i.source_sections IS NULL THEN i.source_outcome ELSE coalesce(i.source_outcome,'{}')||
     jsonb_build_object('progress',jsonb_build_object('done',i.source_section_cursor,'total',jsonb_array_length(i.source_sections->'units'))) END
   FROM source a$new$);
  patched:=replace(patched,$old$i.actor,audit.source_outcome$old$,$new$i.actor,CASE WHEN audit.source_sections IS NULL THEN audit.source_outcome
   ELSE coalesce(audit.source_outcome,'{}')||jsonb_build_object('progress',jsonb_build_object(
     'done',audit.source_section_cursor,'total',jsonb_array_length(audit.source_sections->'units'))) END$new$);
  IF patched=def OR patched NOT LIKE '%i.source_section_cursor%' OR patched NOT LIKE '%audit.source_section_cursor%' THEN
    RAISE EXCEPTION 'Missing Library section progress scope';
  END IF;
  -- Preserve the CTE's output name for the union.
  patched:=replace(patched,$old$jsonb_array_length(i.source_sections->'units'))) END
   FROM source a$old$,$new$jsonb_array_length(i.source_sections->'units'))) END AS source_outcome
   FROM source a$new$);
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_import_result_summary(text,uuid,uuid,uuid[])'::regprocedure);
  patched:=replace(def,$old$       WHERE (c.location_id,c.source_id)=(p_location,p_record) AND c.job_id=ANY(p_jobs)$old$,$new$
       WHERE (c.location_id,c.source_id)=(p_location,p_record) AND c.job_id=ANY(p_jobs)
       UNION
       SELECT DISTINCT s.reason FROM studio.studio_knowledge_agent_intakes i
       CROSS JOIN LATERAL jsonb_array_elements(i.source_section_outcomes) outcome
       CROSS JOIN LATERAL (
         SELECT reason FROM jsonb_each_text(outcome->'skipReasons') skips(unit,reason)
         UNION SELECT f->>'reason' FROM jsonb_array_elements(outcome#>'{unit,missingOcr}') f
       ) s
       WHERE (i.location_id,i.source_id)=(p_location,p_record) AND i.job_id=ANY(p_jobs)$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing partial Library skip results'; END IF;
  EXECUTE patched;
END $migration$;

CREATE FUNCTION studio.studio_knowledge_library_previous_slides(r studio.studio_records)
RETURNS text LANGUAGE sql STABLE SET search_path='' AS $$
  WITH lines AS (
    SELECT substr(m.body,(p->>'from')::integer-10,(p->>'through')::integer-(p->>'from')::integer+11) AS line,
      p-ARRAY['from','through','occurrences','sourceCapturedAt','transcriptionId'] AS pos,ord
    FROM studio.studio_knowledge_source_media(r,'slides') m
    CROSS JOIN LATERAL jsonb_array_elements(m.positions) WITH ORDINALITY positions(p,ord)
    WHERE p->'from'<>p->'through'
  ), offsets AS (
    SELECT *,coalesce(sum(char_length(line)+2) OVER (ORDER BY ord ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING),0) base
    FROM lines
  )
  SELECT encode(sha256(convert_to(jsonb_build_array(r.source_url,string_agg(line,E'\n\n' ORDER BY ord),
    r.payload#>'{knowledgeWatch,fingerprint}',jsonb_agg(pos||jsonb_build_object('from',base+11,
      'through',base+char_length(line)) ORDER BY ord))::text,'UTF8')),'hex')
  FROM offsets HAVING count(*)>0
$$;
REVOKE ALL ON FUNCTION studio.studio_knowledge_library_previous_slides(studio.studio_records) FROM PUBLIC,anon,authenticated,service_role;

DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_knowledge_import_part_current(studio.studio_records,uuid,text,uuid)'::regprocedure);
  patched:=replace(def,$old$i.source_fingerprint=v.fingerprint OR (i.source_item IS NULL$old$,
    $new$i.source_fingerprint=v.fingerprint OR (p_part='slides' AND i.source_sections IS NULL AND j.status='succeeded'
        AND i.source_fingerprint=studio.studio_knowledge_library_previous_slides(r))
        OR (i.source_item IS NULL$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing previous Library slide result scope'; END IF;
  EXECUTE patched;
END $migration$;
