-- A remembered concept is a human-reviewed Statement proposal with native
-- extraction evidence. It does not create a source registration or intake.
CREATE FUNCTION studio.studio_video_remember_payload(p_location text,p_app text,p_actor text,p_source uuid,
  p_outline uuid,p_synthesis uuid,p_index integer,p_destination uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE r studio.studio_records; o studio.studio_knowledge_outlines; dest record; member_role text;
  v jsonb; concept jsonb; blocks jsonb; block jsonb; citations jsonb; item record; unit jsonb; proof jsonb;
  refs jsonb; evidence jsonb:='[]'; bullets jsonb:='[]'; spans jsonb:='[]'; body text:=''; line text; q text;
  n integer; at_byte integer; receipt uuid; capture jsonb; stamp text; reason constant text:='Selected from a saved video concept';
BEGIN
  IF p_index IS NULL OR p_index NOT BETWEEN 0 AND 7 THEN
    RAISE EXCEPTION 'Choose one saved concept' USING ERRCODE='22023';
  END IF;
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_actor,false);
  PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0));
  -- The outline enqueue command uses this lock when replacing the latest read.
  PERFORM pg_advisory_xact_lock(hashtextextended('idea-review:'||p_location,0));
  SELECT * INTO r FROM studio.studio_records WHERE (location_id,id)=(p_location,p_source)
    AND kind='reference' AND NOT archived AND deleted_at IS NULL FOR SHARE;
  IF NOT FOUND OR NOT studio.studio_knowledge_is_library_video(r)
    OR coalesce(r.payload->>'visibility','') IN ('private','restricted')
    OR studio.studio_knowledge_erasure_fenced(p_location,'library',p_source::text) THEN
    RAISE EXCEPTION 'Video unavailable' USING ERRCODE='P0002';
  END IF;
  SELECT * INTO o FROM studio.studio_knowledge_outlines WHERE (location_id,actor_app,id,source_id)=(p_location,p_app,p_outline,p_source)
    FOR SHARE;
  IF NOT FOUND OR o.video_synthesis->>'jobId' IS DISTINCT FROM p_synthesis::text THEN
    RAISE EXCEPTION 'Saved read changed' USING ERRCODE='40001';
  END IF;
  IF o.input_mode NOT IN ('record_text','upload_transcript','source_units')
    OR o.input_mode='record_text' AND o.input_id NOT IN ('transcript','description') THEN
    RAISE EXCEPTION 'Choose a saved video read' USING ERRCODE='P0002';
  END IF;
  v:=studio.studio_get_knowledge_outline(p_location,p_app,p_actor,p_outline);
  IF v#>>'{synthesis,status}' IS DISTINCT FROM 'ready' THEN
    RAISE EXCEPTION 'Saved read changed' USING ERRCODE='40001';
  END IF;
  concept:=v#>'{synthesis,result,concepts}'->p_index;
  IF concept IS NULL THEN RAISE EXCEPTION 'Concept unavailable' USING ERRCODE='P0002'; END IF;

  SELECT role INTO STRICT member_role FROM studio.studio_location_members
    WHERE (location_id,location_app,clerk_user_id)=(p_location,p_app,p_actor);
  SELECT * INTO dest FROM studio.studio_knowledge_destination_paths(p_location) WHERE id=p_destination;
  IF NOT FOUND OR dest.path IS NULL OR (dest.scope>0 AND member_role NOT IN ('owner','admin')) THEN
    RAISE EXCEPTION 'Destination unavailable' USING ERRCODE='P0002';
  END IF;

  blocks:=jsonb_build_array(concept-ARRAY['kind','steps','details'])||(concept->'steps')||(concept->'details');
  SELECT jsonb_agg(x.ref ORDER BY x.block_no,x.ref_no) INTO refs FROM (
    SELECT DISTINCT ON (ref) ref,b.n AS block_no,k.n AS ref_no
    FROM jsonb_array_elements(blocks) WITH ORDINALITY b(block,n)
    CROSS JOIN LATERAL jsonb_array_elements_text(b.block->'refs') WITH ORDINALITY k(ref,n)
    ORDER BY ref,b.n,k.n
  ) x;
  FOR item IN
    WITH batches AS MATERIALIZED (
      SELECT value AS batch FROM jsonb_array_elements(v->'batches')
    )
    SELECT k.ref,b.batch,f.finding FROM jsonb_array_elements_text(refs) WITH ORDINALITY k(ref,n)
    JOIN batches b ON b.batch->>'reviewId'=split_part(k.ref,':',2)
    CROSS JOIN LATERAL (SELECT b.batch#>'{result,findings}'->(split_part(k.ref,':',3)::integer) AS finding) f
    ORDER BY k.n
  LOOP
    SELECT value INTO unit FROM jsonb_array_elements(item.batch#>'{snapshot,units}')
      WHERE value->>'id'=item.finding->>'unitId';
    -- Use the same proof validation as synthesis. It only admits a quote in its saved unit.
    proof:=studio.studio_outline_evidence_span(item.finding||'{"evidenceRole":"proof"}'::jsonb,item.batch#>'{snapshot,units}');
    q:=coalesce(proof->>'quote',item.finding->>'quote');
    at_byte:=position(convert_to(q,'UTF8') IN convert_to(unit->>'text','UTF8'))-1;
    IF at_byte IS NULL OR at_byte<0 OR NOT (coalesce(unit->>'evidenceType','') IN ('speech','ocr')
      OR unit->>'evidenceType'='text' AND o.input_mode='record_text' AND o.input_id='description') THEN
      RAISE EXCEPTION 'Saved video evidence unavailable' USING ERRCODE='P0002';
    END IF;
    capture:=jsonb_strip_nulls(jsonb_build_object('recordId',p_source,'sourceVersion',o.fingerprint,
      'type',unit->'evidenceType','index',unit->'unitIndex','start_sec',unit->'startSeconds','end_sec',unit->'endSeconds',
      'originalUnitId',unit->'originalUnitId','unitId',unit->'id',
      'quote',q,'unitHash',encode(sha256(convert_to(unit->>'text','UTF8')),'hex'),
      'startByte',at_byte,'endByte',at_byte+octet_length(q)));
    evidence:=evidence||jsonb_build_array(jsonb_build_object('ref',item.ref,'citation',capture,
      'origin','video_concept','authority','community','title',r.title));
  END LOOP;
  IF jsonb_array_length(evidence)=0 OR jsonb_array_length(evidence) IS DISTINCT FROM jsonb_array_length(refs) THEN
    RAISE EXCEPTION 'Saved video evidence unavailable' USING ERRCODE='P0002';
  END IF;

  -- Reuse a receipt for the same material and destination, including across accounts.
  receipt:=md5(jsonb_build_array('remember-video',p_location,p_app,p_source,dest.subject_id,p_destination,
    concept->'kind',jsonb_array_length(concept->'steps'),
    (SELECT jsonb_agg((b.value-'refs')||jsonb_build_object('citations',(
      SELECT jsonb_agg(e.value->'citation' ORDER BY f.n)
      FROM jsonb_array_elements_text(b.value->'refs') WITH ORDINALITY f(ref,n)
      JOIN jsonb_array_elements(evidence) e(value) ON e.value->>'ref'=f.ref
    )) ORDER BY b.n) FROM jsonb_array_elements(blocks) WITH ORDINALITY b(value,n)),
    (SELECT jsonb_agg(e.value->'citation' ORDER BY e.n) FROM jsonb_array_elements(evidence) WITH ORDINALITY e(value,n)))::text)::uuid;
  SELECT jsonb_agg(e.value||jsonb_build_object('id',md5(receipt::text||':'||e.n)::uuid) ORDER BY e.n)
    INTO evidence FROM jsonb_array_elements(evidence) WITH ORDINALITY e(value,n);

  FOR block,n IN SELECT value,ordinality::integer FROM jsonb_array_elements(blocks) WITH ORDINALITY LOOP
    line:=CASE WHEN n=1 THEN '' WHEN n<=1+jsonb_array_length(concept->'steps') THEN (n-1)::text||'. ' ELSE '' END
      || CASE WHEN n=1 THEN '' ELSE (block->>'title')||' — ' END || (block->>'text');
    SELECT jsonb_agg(e.value->'id' ORDER BY e.n) INTO citations
    FROM jsonb_array_elements(evidence) WITH ORDINALITY e(value,n) WHERE block->'refs' ? (e.value->>'ref');
    IF n>1 THEN body:=body||chr(10)||chr(10); END IF;
    spans:=spans||jsonb_build_array(jsonb_build_object('start',char_length(body),'end',char_length(body)+char_length(line),'citations',citations));
    body:=body||line;
    bullets:=bullets||jsonb_build_array(jsonb_build_object('text',line,'citations',citations));
  END LOOP;
  stamp:=encode(sha256(convert_to(jsonb_build_array(p_outline,p_synthesis,p_index,dest.id,dest.subject_id,dest.path_ids,dest.path,dest.scope,
    concept,evidence,r.source_url)::text,'UTF8')),'hex');
  RETURN jsonb_build_object('concept',concept,'evidence',evidence,'path',dest.path,'subjectId',dest.subject_id,
    'stamp',stamp,'proposalId',receipt,'sourceRecordId',p_source,'sourceUrl',r.source_url,'capturedAt',o.created_at,
    'videoConcept',jsonb_build_object('outlineId',p_outline,'synthesisId',p_synthesis,'index',p_index,'stamp',stamp),
    'input',jsonb_build_object('operation','add','targetTopicId',p_destination,'targetIds','[]'::jsonb,'baseVersions','{}'::jsonb,
      'reason',reason,'text',body,'levels',jsonb_build_object('format','video_concept','headline',concept->>'title','bullets',bullets,'sentenceSpans',spans)));
END $$;

CREATE FUNCTION studio.studio_remember_video_concept(p_location text,p_app text,p_actor text,p_source uuid,
  p_outline uuid,p_synthesis uuid,p_index integer,p_destination uuid,p_preview text DEFAULT NULL,p_request uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE saved jsonb; command jsonb; outcome jsonb; ch studio.studio_knowledge_changes; remembered_id uuid;
  evidence_ids uuid[];
BEGIN
  IF (p_preview IS NULL)<>(p_request IS NULL) OR p_preview IS NOT NULL AND p_preview !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'Preview the concept before sending it to Review' USING ERRCODE='22023';
  END IF;
  IF NOT studio.studio_knowledge_v2_reader_enabled() THEN
    RAISE EXCEPTION 'Knowledge Review unavailable' USING ERRCODE='KW002';
  END IF;
  saved:=studio.studio_video_remember_payload(p_location,p_app,p_actor,p_source,p_outline,p_synthesis,p_index,p_destination);
  evidence_ids:=ARRAY(SELECT (value->>'id')::uuid FROM jsonb_array_elements(saved->'evidence'));
  IF studio.studio_validate_revision_reading_levels(saved#>>'{input,text}',saved#>'{input,levels}',evidence_ids,true)
      IS DISTINCT FROM saved#>'{input,levels}' THEN
    RAISE EXCEPTION 'Concept text cannot be shown in Review' USING ERRCODE='22023';
  END IF;
  IF p_request IS NULL THEN
    RETURN jsonb_build_object('token',encode(sha256(convert_to(jsonb_build_array(p_location,p_app,p_actor,saved->>'stamp')::text,'UTF8')),'hex'),
      'concept',saved->'concept','path',saved->'path','evidence',saved->'evidence');
  END IF;
  IF p_preview IS DISTINCT FROM encode(sha256(convert_to(jsonb_build_array(p_location,p_app,p_actor,saved->>'stamp')::text,'UTF8')),'hex') THEN
    RAISE EXCEPTION 'Preview changed' USING ERRCODE='40001';
  END IF;

  remembered_id:=(saved->>'proposalId')::uuid;
  command:=jsonb_build_object('action','remember_video_concept','actor',p_actor,'app',p_app,'receipt',remembered_id,'preview',p_preview);
  outcome:=studio.studio_knowledge_request_replay(p_location,p_request,command);
  -- Re-read the decision even on replay so a fresh screen can show its actual state.
  SELECT * INTO ch FROM studio.studio_knowledge_changes
    WHERE location_id=p_location AND idempotency_key=remembered_id::text;
  IF NOT FOUND THEN
    PERFORM studio.studio_lock_knowledge_erasure(p_location);
    IF studio.studio_knowledge_erasure_fenced(p_location,'receipt',remembered_id::text) THEN
      RAISE EXCEPTION 'Concept unavailable' USING ERRCODE='P0002';
    END IF;
    INSERT INTO studio.studio_knowledge_changes(location_id,idempotency_key,request_id,kind,status,subject_id,mode,actor_app,
      actor_clerk_user_id,reason,receipt,result)
    VALUES(p_location,remembered_id::text,p_request,'add','pending',(saved->>'subjectId')::uuid,'owner',p_app,p_actor,
      saved#>>'{input,reason}',saved-ARRAY['concept','stamp','path','subjectId'],
      jsonb_build_object('outcome','pending','reason','ask_first','receiptId',remembered_id,'kind','add'))
    RETURNING * INTO ch;
  ELSIF ch.status='pending' AND ch.receipt#>>'{videoConcept,stamp}' IS DISTINCT FROM saved->>'stamp' THEN
    -- A new explicit confirmation can refresh an unchanged proposal when the
    -- video was read again. It cannot reset a Keep, Skip or Undo decision.
    UPDATE studio.studio_knowledge_changes c SET
      receipt=saved-ARRAY['concept','stamp','path','subjectId'],actor_app=p_app,actor_clerk_user_id=p_actor
    WHERE (c.location_id,c.id)=(ch.location_id,ch.id)
    RETURNING * INTO ch;
  END IF;
  IF ch.receipt IS NULL THEN RAISE EXCEPTION 'Concept unavailable' USING ERRCODE='P0002'; END IF;
  IF outcome IS NULL THEN
    INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result)
      VALUES(p_location,p_request,command,jsonb_build_object('receiptId',remembered_id,'subjectId',ch.subject_id));
  END IF;
  RETURN jsonb_build_object('receiptId',remembered_id,'subjectId',ch.subject_id,'path',saved->'path','state',ch.status,
    'undone',ch.undone_by_change_id IS NOT NULL);
END $$;

-- Literal reading levels preserve every paragraph and its own saved references.
-- Both the pending proposal and the sealed revision use the same evidence IDs.
CREATE FUNCTION studio.studio_validate_video_concept_levels(p_text text,p_levels jsonb,p_allowed uuid[]) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE bullet jsonb; spans jsonb:='[]'; citations jsonb; body text:=''; n integer:=0;
BEGIN
  IF p_text IS NULL OR char_length(p_text)>10000 OR p_text ~ '\[[a-zA-Z]{1,3}:[0-9a-fA-F-]{8,40}\]'
    OR p_levels-ARRAY['format','headline','bullets','sentenceSpans']<>'{}'
    OR jsonb_typeof(p_levels->'headline') IS DISTINCT FROM 'string'
    OR char_length(p_levels->>'headline') NOT BETWEEN 1 AND 100
    OR p_levels->>'headline' !~ '[^[:space:]]'
    OR jsonb_typeof(p_levels->'bullets') IS DISTINCT FROM 'array'
    OR jsonb_array_length(p_levels->'bullets') NOT BETWEEN 1 AND 14 THEN RETURN NULL; END IF;
  FOR bullet IN SELECT value FROM jsonb_array_elements(p_levels->'bullets') LOOP
    citations:=studio.studio_revision_citations(bullet->'citations',p_allowed,NULL);
    IF citations IS NULL OR citations='[]' OR citations IS DISTINCT FROM bullet->'citations'
      OR bullet-ARRAY['text','citations']<>'{}' OR jsonb_typeof(bullet->'text') IS DISTINCT FROM 'string'
      OR bullet->>'text' !~ '[^[:space:]]' THEN RETURN NULL; END IF;
    IF n>0 THEN body:=body||chr(10)||chr(10); END IF;
    spans:=spans||jsonb_build_array(jsonb_build_object('start',char_length(body),
      'end',char_length(body)+char_length(bullet->>'text'),'citations',citations));
    body:=body||(bullet->>'text');
    n:=n+1;
  END LOOP;
  IF body IS DISTINCT FROM p_text OR spans IS DISTINCT FROM p_levels->'sentenceSpans' THEN RETURN NULL; END IF;
  RETURN p_levels;
END $$;

-- Read and apply through the existing review commands. No separate acceptance path.
DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_get_knowledge_outline(text,text,text,uuid)'::regprocedure);
  patched:=replace(def,$old$jsonb_build_object('result',j.result->'output')$old$,
    $new$jsonb_build_object('result',j.result->'output','rememberReadId',j.id)$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing ready synthesis response'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_validate_revision_reading_levels(text,jsonb,uuid[],boolean,uuid[])'::regprocedure);
  patched:=replace(def,$old$  IF p_levels->>'format' IS DISTINCT FROM 'exact_edit' THEN$old$,$new$  IF p_levels->>'format'='video_concept' THEN
    RETURN studio.studio_validate_video_concept_levels(p_full_text,p_levels,p_allowed);
  END IF;
  IF p_levels->>'format' IS DISTINCT FROM 'exact_edit' THEN$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing reading level validator'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_review_proposal(text,uuid)'::regprocedure);
  -- Include the sealed receipt from a manual selection, alongside existing source and paste receipts.
  patched:=replace(def,$old$c.receipt ? 'sourceIntakeJobId'$old$,
    $new$(c.receipt ? 'sourceIntakeJobId' OR c.receipt ? 'videoConcept')$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing review receipt reader'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_apply_proposal(text,text,text,uuid,uuid,text,text)'::regprocedure);
  patched:=replace(def,$old$  proposal:=sec.proposal; input:=proposal->'input'; subject:=sec.subject_id;$old$,$new$  proposal:=sec.proposal; input:=proposal->'input'; subject:=sec.subject_id;
  IF p_mode='owner' AND proposal ? 'videoConcept' THEN
    IF p_edit IS NOT NULL THEN
      RAISE EXCEPTION 'Keep the saved concept as written' USING ERRCODE='KA004';
    END IF;
    BEGIN
      IF studio.studio_video_remember_payload(p_location,p_app,p_user,(proposal->>'sourceRecordId')::uuid,
        (proposal#>>'{videoConcept,outlineId}')::uuid,(proposal#>>'{videoConcept,synthesisId}')::uuid,
        (proposal#>>'{videoConcept,index}')::integer,(input->>'targetTopicId')::uuid)->>'stamp'
        IS DISTINCT FROM proposal#>>'{videoConcept,stamp}' THEN
        RETURN jsonb_build_object('outcome','stale','receiptId',v_key,'reason','source_unavailable');
      END IF;
    EXCEPTION WHEN no_data_found OR serialization_failure THEN
      RETURN jsonb_build_object('outcome','stale','receiptId',v_key,'reason','source_unavailable');
    END;
  END IF;$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing review availability fence'; END IF;
  def:=patched;
  patched:=replace(def,$old$  ev_ids:=ARRAY(SELECT gen_random_uuid() FROM jsonb_array_elements(proposal->'evidence'));$old$,
    $new$  ev_ids:=ARRAY(SELECT CASE WHEN proposal ? 'videoConcept' THEN (value->>'id')::uuid ELSE gen_random_uuid() END
    FROM jsonb_array_elements(proposal->'evidence'));$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing review evidence allocation'; END IF;
  def:=patched;
  patched:=replace(def,$old$'origin',CASE WHEN proposal ? 'sourceIntakeJobId' THEN 'source_intake' ELSE 'paste' END$old$,
    $new$'origin',CASE WHEN proposal ? 'videoConcept' THEN 'video_concept' WHEN proposal ? 'sourceIntakeJobId' THEN 'source_intake' ELSE 'paste' END$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing Statement source origin'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_save_receipt_evidence(text,uuid,bigint,jsonb,uuid[],text,text,uuid,integer,uuid)'::regprocedure);
  patched:=replace(def,$old$BEGIN
  IF NOT p_proposal$old$,$new$BEGIN
  IF p_proposal ? 'videoConcept' THEN
    PERFORM studio.studio_save_video_concept_evidence(p_location,p_statement,p_revision,p_proposal,p_app,p_user);
    RETURN;
  END IF;
  IF NOT p_proposal$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing review evidence writer'; END IF;
  EXECUTE patched;
END $migration$;

CREATE FUNCTION studio.studio_save_video_concept_evidence(p_location text,p_statement uuid,p_revision bigint,p_proposal jsonb,p_app text,p_user text)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE item jsonb; pos jsonb; aid uuid;
BEGIN
  FOR item IN SELECT value FROM jsonb_array_elements(p_proposal->'evidence') LOOP
    pos:=item->'citation';
    aid:=(item->>'id')::uuid;
    INSERT INTO studio.studio_knowledge_statement_evidence(location_id,statement_id,revision_no,evidence_id,source_id,payload,snapshot,
      authority,relation,actor_app,actor_clerk_user_id,captured_at)
    VALUES(p_location,p_statement,p_revision,aid,(p_proposal->>'sourceRecordId')::uuid,pos,
      jsonb_build_object('origin','video_concept','title',item->>'title','sourceUrl',p_proposal->'sourceUrl',
        'reviewId',split_part(item->>'ref',':',2),'positionStatus','verified','anchor',jsonb_build_object('unitId',pos->'unitId','unitHash',pos->'unitHash',
          'startByte',pos->'startByte','endByte',pos->'endByte')),
      item->>'authority','supports',p_app,p_user,(p_proposal->>'capturedAt')::timestamptz);
    INSERT INTO studio.studio_knowledge_quote_anchors(location_id,statement_id,revision_no,evidence_id,status,unit_kind,
      unit_id,unit_hash,start_byte,end_byte,quote,native_position_verified)
    VALUES(p_location,p_statement,p_revision,aid,'verified','extraction_unit',pos->>'unitId',pos->>'unitHash',
      (pos->>'startByte')::integer,(pos->>'endByte')::integer,pos->>'quote',
      coalesce(pos->>'start_sec' IS NOT NULL AND pos->>'end_sec' IS NOT NULL,false));
  END LOOP;
END $$;

-- Pending quotes never outlive a video becoming private or a destination
-- becoming inaccessible. Decided citations use the normal retention policy.
DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_knowledge_pending_quotes(text,text,text,uuid,jsonb)'::regprocedure);
  patched:=replace(def,$old$  FOR item IN SELECT value FROM jsonb_array_elements(p_receipt->'evidence') LIMIT 8 LOOP$old$,
    $new$  IF p_receipt ? 'videoConcept' THEN
    IF NOT EXISTS (SELECT FROM studio.studio_records video WHERE (video.location_id,video.id)=(p_location,(p_receipt->>'sourceRecordId')::uuid)
      AND NOT video.archived AND video.deleted_at IS NULL AND coalesce(video.payload->>'visibility','') NOT IN ('private','restricted') FOR SHARE)
      OR NOT EXISTS (SELECT FROM studio.studio_knowledge_destination_paths(p_location) d
        WHERE (d.subject_id,d.id)=(p_subject,(p_receipt#>>'{input,targetTopicId}')::uuid) AND (d.scope=0 OR privileged)) THEN
      RETURN result;
    END IF;
    RETURN (SELECT coalesce(jsonb_agg(e.value#>'{citation,quote}' ORDER BY e.n),'[]')
      FROM jsonb_array_elements(p_receipt->'evidence') WITH ORDINALITY e(value,n));
  END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(p_receipt->'evidence') LIMIT 8 LOOP$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing pending quote reader'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_snapshot_citation(text,uuid,bigint,uuid)'::regprocedure);
  patched:=replace(def,$old$CASE WHEN a.unit_kind='paste_unit' THEN 'pasted_notes' END$old$,
    $new$CASE WHEN a.unit_kind='paste_unit' THEN 'pasted_notes' WHEN e.snapshot->>'origin'='video_concept' THEN 'library_item' END$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing citation snapshot source kind'; END IF;
  def:=patched;
  patched:=replace(def,$old$    coalesce(x.meta->>'_sourceUrl',x.meta->>'url'),
    CASE WHEN x.id IS NOT NULL THEN x.position WHEN a.paste_ordinal IS NOT NULL THEN jsonb_build_object('ordinal',a.paste_ordinal) END,$old$,
    $new$    coalesce(x.meta->>'_sourceUrl',x.meta->>'url',e.snapshot->>'sourceUrl'),
    CASE WHEN x.id IS NOT NULL THEN x.position WHEN a.paste_ordinal IS NOT NULL THEN jsonb_build_object('ordinal',a.paste_ordinal)
      WHEN e.snapshot->>'origin'='video_concept' THEN e.payload-'quote' END,$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing citation snapshot position'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_resolve_evidence_before_visibility(text,text,text,uuid,bigint,uuid)'::regprocedure);
  patched:=replace(def,$old$  IF a.unit_kind='paste_unit' THEN$old$,$new$  IF e.snapshot->>'origin'='video_concept' THEN
    reopened:=studio.studio_reopen_video_concept_quote(e,a);
  END IF;
  IF a.unit_kind='paste_unit' THEN$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing citation anchor reopen'; END IF;
  def:=patched;
  patched:=replace(def,$old$  ELSIF src.kind='library_item' THEN$old$,$new$  ELSIF e.snapshot->>'origin'='video_concept' THEN
    SELECT id INTO record_id FROM studio.studio_records r WHERE (r.location_id,r.id)=(p_location,e.source_id)
      AND r.kind='reference' AND NOT r.archived AND r.deleted_at IS NULL;
    removed:=record_id IS NULL;
  ELSIF src.kind='library_item' THEN$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing Library citation reopen'; END IF;
  def:=patched;
  patched:=replace(def,$old$'originalSaved',unit_present OR paste_saved$old$,
    $new$'originalSaved',unit_present OR paste_saved OR reopened IS NOT NULL$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing citation retention status'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_erasure_graph(text,text,uuid)'::regprocedure);
  patched:=replace(def,$old$  UNION ALL SELECT 'change',c.id::text,'receipt',c.idempotency_key FROM changes c$old$,
    $new$  UNION ALL SELECT 'library',c.receipt->>'sourceRecordId','change',c.id::text FROM changes c WHERE c.receipt ? 'videoConcept'
  UNION ALL SELECT 'change',c.id::text,'receipt',c.idempotency_key FROM changes c$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing pending concept erasure dependency'; END IF;
  EXECUTE patched;
END $migration$;

CREATE FUNCTION studio.studio_reopen_video_concept_quote(e studio.studio_knowledge_statement_evidence,a studio.studio_knowledge_quote_anchors)
RETURNS text LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT a.quote
  FROM studio.studio_idea_reviews r CROSS JOIN LATERAL jsonb_array_elements(r.snapshot->'units') AS units(u)
  WHERE r.location_id=e.location_id AND r.workflow='knowledge_extract' AND r.id::text=e.snapshot->>'reviewId'
    AND r.snapshot#>>'{source,id}'=e.source_id::text AND u->>'id'=a.unit_id
    AND a.unit_hash=encode(sha256(convert_to(u->>'text','UTF8')),'hex')
    AND substring(convert_to(u->>'text','UTF8') FROM a.start_byte+1 FOR a.end_byte-a.start_byte)=convert_to(a.quote,'UTF8')
$$;

REVOKE ALL ON FUNCTION studio.studio_video_remember_payload(text,text,text,uuid,uuid,uuid,integer,uuid),
  studio.studio_remember_video_concept(text,text,text,uuid,uuid,uuid,integer,uuid,text,uuid),
  studio.studio_save_video_concept_evidence(text,uuid,bigint,jsonb,text,text),
  studio.studio_reopen_video_concept_quote(studio.studio_knowledge_statement_evidence,studio.studio_knowledge_quote_anchors),
  studio.studio_validate_video_concept_levels(text,jsonb,uuid[])
FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_remember_video_concept(text,text,text,uuid,uuid,uuid,integer,uuid,text,uuid) TO service_role;
