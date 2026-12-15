-- Keep the collected body and the conversation cursor on the existing intake.
-- Keep each cited passage independently recoverable through Statement evidence.
CREATE FUNCTION studio.studio_admit_knowledge_conversation_statement(
  j studio.studio_jobs,i studio.studio_knowledge_agent_intakes,r studio.studio_records,p_change jsonb,p_receipt uuid
) RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE w studio.studio_knowledge_watches; s studio.studio_knowledge_subject_sources;
  batch studio.studio_knowledge_excerpts; input jsonb:=p_change->'input'; op text:=input->>'operation';
  evidence jsonb:='[]'; ev jsonb; unit record; quote text; pos jsonb; starts jsonb; ends jsonb;
  begin_char integer; end_char integer; excerpt uuid; ids uuid[]; result jsonb; prior record;
BEGIN
  SELECT * INTO STRICT w FROM studio.studio_knowledge_watches WHERE (location_id,id)=(j.location_id,(j.payload->>'watchId')::uuid);
  SELECT * INTO batch FROM studio.studio_knowledge_excerpts
    WHERE (location_id,id,subject_id)=(j.location_id,r.id,w.subject_id) FOR SHARE;
  IF NOT FOUND OR w.subject_id::text IS DISTINCT FROM j.payload->>'subjectId'
    OR w.source_type<>'agent_conversations' OR batch.meta#>>'{importEvidence,sourceType}' IS DISTINCT FROM 'agent_conversations'
    OR batch.meta#>>'{knowledgeWatch,id}' IS DISTINCT FROM w.id::text
    OR (batch.meta->'knowledgeWatch' ? 'targetHash' AND
      batch.meta#>>'{knowledgeWatch,targetHash}' IS DISTINCT FROM md5((w.target-'_watch')::text))
    OR NOT EXISTS (
      SELECT FROM studio.studio_jobs c JOIN studio.studio_devices d ON d.id=c.device_id
      WHERE (c.location_id,c.id,c.device_id)=(j.location_id,(j.payload->>'collectionId')::uuid,j.device_id)
        AND c.kind='studio.knowledge_repository' AND c.status='succeeded' AND c.created_by_clerk_user_id=j.created_by_clerk_user_id
        AND c.payload @> jsonb_build_object('watchId',w.id,'conversationAgent',true,'repoPath',w.target->'repoPath')
        AND (d.location_id,d.app,d.created_by)=(j.location_id,w.target#>>'{_watch,app}',j.created_by_clerk_user_id)
        AND d.revoked_at IS NULL AND studio.studio_knowledge_conversation_collection_ready(d.report,w.target)
    ) THEN RAISE EXCEPTION 'Conversation source or checkout changed' USING ERRCODE='KA008'; END IF;
  SELECT * INTO s FROM studio.studio_knowledge_subject_sources
    WHERE (location_id,id,watch_id,subject_id)=(j.location_id,batch.source_id,w.id,w.subject_id)
      AND enabled AND binned_at IS NULL AND retired_at IS NULL AND detached_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Conversation source unavailable' USING ERRCODE='KA008'; END IF;
  PERFORM studio.studio_lock_knowledge_actor(j.location_id,w.target#>>'{_watch,app}',j.created_by_clerk_user_id,
    s.visibility='restricted' OR coalesce(batch.meta->>'visibility' IN ('restricted','private'),false));

  FOR ev IN SELECT value FROM jsonb_array_elements(p_change->'evidence') LOOP
    IF ev ? 'evidenceId' THEN
      -- A previous citation keeps its own source, authority and quote anchor.
      SELECT e.statement_id,e.revision_no,e.evidence_id,e.payload,proof.saved,
        coalesce(x.source_id,paste.id) AS binding,x.id AS excerpt
      INTO prior
      FROM studio.studio_knowledge_statements st
      JOIN studio.studio_knowledge_statement_evidence e
        ON (e.location_id,e.statement_id,e.revision_no)=(st.location_id,st.id,st.head_revision)
      JOIN studio.studio_knowledge_quote_anchors a ON (a.location_id,a.statement_id,a.revision_no,a.evidence_id)
        =(e.location_id,e.statement_id,e.revision_no,e.evidence_id)
      LEFT JOIN studio.studio_knowledge_excerpts x ON (x.location_id,x.id)=(e.location_id,e.excerpt_id)
      LEFT JOIN studio.studio_knowledge_subject_sources paste ON
        (paste.location_id,paste.subject_id,paste.kind)=(st.location_id,st.subject_id,'pasted_notes')
        AND a.unit_kind='paste_unit'
      CROSS JOIN LATERAL (SELECT studio.studio_knowledge_resolve_evidence(j.location_id,w.target#>>'{_watch,app}',
        j.created_by_clerk_user_id,e.statement_id,e.revision_no,e.evidence_id) AS saved) proof
      WHERE (st.location_id,st.subject_id,st.status)=(j.location_id,w.subject_id,'approved')
        AND e.evidence_id=(ev->>'evidenceId')::uuid AND a.status='verified'
        AND proof.saved->>'status'='ok' AND proof.saved->>'fromSnapshot'='false'
        AND (x.id IS NOT NULL OR a.unit_kind='paste_unit' AND e.payload ? 'submissionId')
      ORDER BY e.statement_id LIMIT 1;
      IF NOT FOUND OR prior.binding IS NULL THEN
        RAISE EXCEPTION 'Previous exact citation unavailable' USING ERRCODE='KA003';
      END IF;
      evidence:=evidence||jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
        'authority',prior.saved->'authority','excerptId',prior.excerpt,'subjectSourceId',prior.binding,
        'title',prior.saved#>'{source,name}','origin','source_intake',
        'priorEvidence',jsonb_build_object('statementId',prior.statement_id,'revision',prior.revision_no,'id',prior.evidence_id),
        'citation',prior.payload||jsonb_build_object('quote',prior.saved->'quote'))));
      CONTINUE;
    END IF;
    quote:=ev#>>'{citation,quote}';
    SELECT * INTO unit FROM studio.studio_knowledge_intake_parts(i,batch.content)
      WHERE part_id::text=ev#>>'{citation,partId}' AND part_id=ANY(i.read_parts);
    IF NOT FOUND OR coalesce(strpos(unit.body,quote),0)=0 THEN
      RAISE EXCEPTION 'Cite an exact quote from a read conversation part' USING ERRCODE='KA003';
    END IF;
    begin_char:=unit.start_char+strpos(unit.body,quote)-1;
    end_char:=begin_char+char_length(quote);
    SELECT span INTO starts FROM jsonb_array_elements(batch.meta#>'{importEvidence,conversationTurns}') AS a(span)
      WHERE (span->>'start')::int<=begin_char AND begin_char<(span->>'end')::int;
    SELECT span INTO ends FROM jsonb_array_elements(batch.meta#>'{importEvidence,conversationTurns}') AS a(span)
      WHERE (span->>'start')::int<end_char AND end_char<=(span->>'end')::int;
    IF starts IS NULL OR ends IS NULL OR substr(batch.content,begin_char+1,end_char-begin_char) IS DISTINCT FROM quote THEN
      RAISE EXCEPTION 'Quote position is outside the saved conversation' USING ERRCODE='KA003';
    END IF;
    pos:=batch.position||jsonb_strip_nulls(jsonb_build_object('type','conversation_exchange',
      'sourceVersion',i.body_hash,'unitId',unit.part_id,'index',unit.ordinal-1,'startChar',begin_char,'endChar',end_char,
      'messageFrom',starts->'timestamp','messageTo',ends->'timestamp','role',CASE WHEN starts=ends THEN starts->'role' END,
      'branch',CASE WHEN starts->'branch'=ends->'branch' THEN starts->'branch' END,'sourceCapturedAt',batch.created_at))
      ||jsonb_build_object('readHead',batch.meta#>'{importEvidence,conversationReadHead}');
    excerpt:=studio.studio_knowledge_save_excerpt(j.location_id,w.subject_id,s.id,quote,pos,
      jsonb_strip_nulls(jsonb_build_object('_title',r.title,'origin','knowledge_agent_conversation','visibility',batch.meta->'visibility')),
      NULL,jsonb_build_array('conversation_exchange',batch.id,begin_char,end_char)::text);
    evidence:=evidence||jsonb_build_array(jsonb_build_object('authority',w.authority,'excerptId',excerpt,'subjectSourceId',s.id,
      'title',r.title,'origin','source_intake','citation',pos||jsonb_build_object('quote',quote)));
  END LOOP;

  IF jsonb_array_length(studio.studio_knowledge_pending_quotes(j.location_id,w.target#>>'{_watch,app}',
    j.created_by_clerk_user_id,w.subject_id,jsonb_build_object('conversationWatchId',w.id,'evidence',evidence)))<>jsonb_array_length(evidence) THEN
    RAISE EXCEPTION 'Conversation citation unavailable' USING ERRCODE='KA003';
  END IF;

  input:=input||jsonb_build_object('operation',CASE op WHEN 'insert' THEN 'add' WHEN 'corroborate' THEN 'confirm'
    WHEN 'flag_conflict' THEN 'revise' ELSE op END);
  IF op='flag_conflict' THEN input:=input||'{"conflict":true}'; END IF;
  IF op IN ('insert','revise','merge','flag_conflict') THEN
    IF NOT input ? 'levels' THEN input:=input||jsonb_build_object('levels',studio.studio_knowledge_edit_levels(input->>'text')); END IF;
    ids:=ARRAY(SELECT gen_random_uuid() FROM jsonb_array_elements(evidence));
    IF studio.studio_validate_revision_reading_levels(input->>'text',input->'levels',ids,true,ids) IS NULL THEN
      RAISE EXCEPTION 'Invalid cited reading levels' USING ERRCODE='KA004';
    END IF;
  END IF;

  UPDATE studio.studio_knowledge_agent_intakes SET staged=staged||jsonb_build_object(p_receipt::text,
    p_change||jsonb_build_object('input',input,'evidence',evidence,'proposalId',p_receipt,
      'conversationWatchId',w.id,'sourceIntakeJobId',j.id,'sourceRecordId',i.source_id,'sourceVersion',i.body_hash))
  WHERE (location_id,id)=(i.location_id,i.id);
  result:=studio.studio_knowledge_admit_proposal(j.location_id,w.target#>>'{_watch,app}',j.created_by_clerk_user_id,p_receipt,p_receipt);
  IF result->>'outcome' IS DISTINCT FROM 'pending' THEN
    RAISE EXCEPTION 'Conversation proposal requires a fresh comparison' USING ERRCODE='KA002';
  END IF;
END $$;

DO $migration$
DECLARE def text; patched text;
BEGIN
  -- Branch per proposal. Mixed structural and Statement receipts commit with the
  -- same native route, watch lease, coverage, metering and job acknowledgement.
  def:=pg_get_functiondef('studio.studio_complete_knowledge_agent_before_answers(studio.studio_jobs,studio.studio_knowledge_agent_intakes,jsonb)'::regprocedure);
  patched:=replace(def,$old$   action:=CASE op$old$,$new$   IF j.payload @> '{"sourceKind":"watch"}' AND j.payload ?& ARRAY['watchId','collectionId']
     AND rec.payload#>>'{importEvidence,sourceType}'='agent_conversations'
     AND studio.studio_knowledge_v2_reader_enabled()
     AND op IN ('insert','revise','corroborate','merge','flag_conflict','link') THEN
     PERFORM studio.studio_admit_knowledge_conversation_statement(j,p_intake,rec,change,claim_id);
     n:=n+1;
     CONTINUE;
   END IF;
   action:=CASE op$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing native conversation completion loop'; END IF;
  EXECUTE patched;

  -- Moving a takeaway is a legacy structure operation. Reject a v2-only
  -- target while the agent can still choose a supported proposal.
  def:=pg_get_functiondef('studio.studio_knowledge_agent_proposal(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)'::regprocedure);
  patched:=replace(def,$old$ IF op='move' AND existing->>'topicId'=dest::text THEN$old$,
    $new$ IF op='move' AND j.payload @> '{"sourceKind":"watch"}' AND j.payload ?& ARRAY['watchId','collectionId']
   AND studio.studio_knowledge_v2_reader_enabled() AND NOT EXISTS (
     SELECT FROM studio.studio_knowledge_insights
     WHERE (location_id,id,subject_id)=(j.location_id,target_ids[1],subject)
   ) THEN RAISE EXCEPTION 'This Statement has no legacy placement operation' USING ERRCODE='KA004'; END IF;
 IF op='move' AND existing->>'topicId'=dest::text THEN$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing structural conversation proposal fence'; END IF;
  EXECUTE patched;

  -- Expose only converted receipts. The raw proposal stays keyed by its
  -- request key until the same transaction clears the intake.
  def:=pg_get_functiondef('studio.studio_knowledge_review_proposal(text,uuid)'::regprocedure);
  patched:=replace(def,$old$(i.source_item IS NOT NULL OR j.payload ? 'projectAccess')$old$,
    $new$(i.source_item IS NOT NULL OR j.payload ? 'projectAccess'
      OR i.staged->p_receipt::text ? 'conversationWatchId')$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing Statement receipt loader'; END IF;
  EXECUTE patched;

  -- Scheduled conversation proposals already require Keep. Keep that policy
  -- even when the subject allows automatic admission for other sources.
  def:=pg_get_functiondef('studio.studio_knowledge_admit_proposal(text,text,text,uuid,uuid)'::regprocedure);
  patched:=replace(def,$old$IF proposal->>'projectNeedsReview'='true' THEN$old$,
    $new$IF proposal->>'projectNeedsReview'='true' OR proposal ? 'conversationWatchId' THEN$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing source review policy'; END IF;
  EXECUTE patched;

  -- Keep erasure reachability when a pending change cites an existing
  -- Statement's evidence, including evidence from another paste.
  def:=pg_get_functiondef('studio.studio_knowledge_erasure_graph(text,text,uuid)'::regprocedure);
  patched:=replace(def,$old$  UNION ALL SELECT 'revision',v.key||'/'||v.value,'change',c.id::text FROM changes c$old$,
    $new$  UNION ALL SELECT 'citation',(v.value#>>'{priorEvidence,statementId}')||'/'||
      (v.value#>>'{priorEvidence,revision}')||'/'||(v.value#>>'{priorEvidence,id}'),'change',c.id::text
    FROM changes c CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN c.receipt ? 'conversationWatchId'
      THEN c.receipt->'evidence' ELSE '[]' END) v WHERE v.value ? 'priorEvidence'
  UNION ALL SELECT 'revision',v.key||'/'||v.value,'change',c.id::text FROM changes c$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing receipt erasure provenance'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_pending_quotes(text,text,text,uuid,jsonb)'::regprocedure);
  patched:=replace(def,$old$    IF item ? 'excerptId' THEN$old$,$new$    IF p_receipt ? 'conversationWatchId' AND item ? 'priorEvidence' THEN
      IF NOT EXISTS (SELECT FROM studio.studio_knowledge_statements st WHERE
        (st.location_id,st.id,st.subject_id)=(p_location,(item#>>'{priorEvidence,statementId}')::uuid,p_subject)) THEN CONTINUE; END IF;
      IF NOT EXISTS (
        SELECT FROM studio.studio_knowledge_resolve_evidence(p_location,p_app,p_actor,
          (item#>>'{priorEvidence,statementId}')::uuid,(item#>>'{priorEvidence,revision}')::bigint,
          (item#>>'{priorEvidence,id}')::uuid) AS proof(saved)
        WHERE saved->>'status'='ok' AND saved->>'quote'=q AND saved->>'fromSnapshot'='false'
          AND saved#>>'{source,removed}' IS DISTINCT FROM 'true'
      ) THEN CONTINUE; END IF;
    ELSIF item ? 'excerptId' THEN$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing pending quote access check'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_apply_proposal(text,text,text,uuid,uuid,text,text)'::regprocedure);
  patched:=replace(def,$old$  IF p_mode='owner' AND proposal ? 'sourceIntakeJobId' AND EXISTS ($old$,
    $new$  IF p_mode='owner' AND proposal ? 'conversationWatchId'
    AND jsonb_array_length(studio.studio_knowledge_pending_quotes(p_location,p_app,p_user,subject,proposal))
        <>jsonb_array_length(proposal->'evidence') THEN
    RETURN jsonb_build_object('outcome','stale','receiptId',v_key,'reason','source_unavailable');
  END IF;
  IF p_mode='owner' AND proposal ? 'sourceIntakeJobId' AND EXISTS ($new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing source review availability check'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_save_receipt_evidence(text,uuid,bigint,jsonb,uuid[],text,text,uuid,integer,uuid)'::regprocedure);
  patched:=replace(def,$old$    n:=n+1;$old$,$new$    n:=n+1;
    IF p_proposal ? 'conversationWatchId' AND item ? 'priorEvidence' THEN
      INSERT INTO studio.studio_knowledge_statement_evidence(location_id,statement_id,revision_no,evidence_id,excerpt_id,
        source_id,payload,snapshot,authority,relation,actor_app,actor_clerk_user_id,captured_at)
      SELECT location_id,p_statement,p_revision,p_ids[n],excerpt_id,source_id,payload,snapshot,authority,relation,
        actor_app,actor_clerk_user_id,captured_at FROM studio.studio_knowledge_statement_evidence
      WHERE (location_id,statement_id,revision_no,evidence_id)=(p_location,(item#>>'{priorEvidence,statementId}')::uuid,
        (item#>>'{priorEvidence,revision}')::bigint,(item#>>'{priorEvidence,id}')::uuid);
      IF NOT FOUND THEN RAISE EXCEPTION 'Previous exact citation unavailable' USING ERRCODE='KA003'; END IF;
      INSERT INTO studio.studio_knowledge_quote_anchors(location_id,statement_id,revision_no,evidence_id,status,unit_kind,
        unit_id,excerpt_id,unit_hash,start_byte,end_byte,quote,native_position_verified,reason,created_at,paste_version_id,paste_ordinal)
      SELECT location_id,p_statement,p_revision,p_ids[n],status,unit_kind,unit_id,excerpt_id,unit_hash,start_byte,end_byte,
        quote,native_position_verified,reason,created_at,paste_version_id,paste_ordinal
      FROM studio.studio_knowledge_quote_anchors
      WHERE (location_id,statement_id,revision_no,evidence_id)=(p_location,(item#>>'{priorEvidence,statementId}')::uuid,
        (item#>>'{priorEvidence,revision}')::bigint,(item#>>'{priorEvidence,id}')::uuid)
        AND status='verified' AND quote=item#>>'{citation,quote}';
      IF NOT FOUND THEN RAISE EXCEPTION 'Previous quote anchor unavailable' USING ERRCODE='KA003'; END IF;
      CONTINUE;
    END IF;$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing existing citation writer'; END IF;
  def:=patched;
  patched:=replace(def,$old$OR p_proposal ? 'projectRegistration' AND$old$,
    $new$OR p_proposal ? 'conversationWatchId' AND x.position->>'type'='conversation_exchange'
        AND x.position ?& ARRAY['thread','agent','startChar','endChar','messageFrom','messageTo']
      OR p_proposal ? 'projectRegistration' AND$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing native conversation quote status'; END IF;
  EXECUTE patched;
END $migration$;

REVOKE ALL ON FUNCTION studio.studio_admit_knowledge_conversation_statement(
  studio.studio_jobs,studio.studio_knowledge_agent_intakes,studio.studio_records,jsonb,uuid)
FROM PUBLIC,anon,authenticated,service_role;
