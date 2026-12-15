-- Keep the collected body and the conversation cursor on the existing intake.
-- Keep each cited passage independently recoverable through Statement evidence.
CREATE FUNCTION studio.studio_knowledge_conversation_intake(j studio.studio_jobs)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT coalesce(j.payload->>'sourceKind' IN ('watch','thread','topic')
    AND j.payload ?& ARRAY['watchId','collectionId']
    AND NOT j.payload ?| ARRAY['projectAccess','update','pasteSubmissionId']
    AND studio.studio_knowledge_v2_reader_enabled(),false)
$$;

-- Test the same occurrence when staging and when committing. Start the second
-- search one character later so overlapping matches are ambiguous too.
CREATE FUNCTION studio.studio_knowledge_conversation_quote_offset(p_body text,p_quote text)
RETURNS integer LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE at integer:=strpos(p_body,p_quote);
BEGIN
  IF coalesce(at,0)=0 OR coalesce(char_length(p_quote),0)=0 THEN
    RAISE EXCEPTION 'Cite an exact quote from a read conversation part' USING ERRCODE='KA003';
  END IF;
  IF strpos(substr(p_body,at+1),p_quote)>0 THEN
    RAISE EXCEPTION 'Use a longer quote that occurs once in this conversation part' USING ERRCODE='KA014';
  END IF;
  RETURN at;
END $$;

-- Existing v2 source settings and saved watch choices both apply.
CREATE FUNCTION studio.studio_knowledge_conversation_learning_mode(p_location text,p_subject uuid,p_sources uuid[])
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
  WITH modes AS (
    SELECT s.id,v.mode,w.trust_auto_apply,
      studio.studio_knowledge_resolve_learning_mode(p_location,p_subject,ARRAY[s.id]) AS inherited
    FROM studio.studio_knowledge_subject_sources s
    LEFT JOIN studio.studio_knowledge_learning_modes v
      ON (v.location_id,v.subject_id,v.source_id)=(s.location_id,s.subject_id,s.id)
    LEFT JOIN studio.studio_knowledge_watches w ON (w.location_id,w.id)=(s.location_id,s.watch_id)
    WHERE (s.location_id,s.subject_id)=(p_location,p_subject) AND s.id=ANY(p_sources)
  ), ask AS (
    SELECT id,CASE WHEN trust_auto_apply IS FALSE THEN 'source' ELSE inherited->>'origin' END AS origin
    FROM modes WHERE trust_auto_apply IS FALSE
      OR coalesce(mode,CASE WHEN trust_auto_apply IS TRUE THEN 'auto' END,inherited->>'mode')='ask'
  )
  SELECT CASE WHEN count(*)>0 THEN jsonb_build_object('mode','ask',
    'origin',CASE WHEN bool_or(origin='source') THEN 'source' ELSE 'subject' END,
    'askSources',jsonb_agg(id ORDER BY id))
    WHEN EXISTS (SELECT FROM modes WHERE mode IS NOT NULL OR trust_auto_apply IS TRUE)
      THEN '{"mode":"auto","origin":"source","askSources":[]}'::jsonb
    ELSE studio.studio_knowledge_resolve_learning_mode(p_location,p_subject,p_sources) END
  FROM ask
$$;

CREATE FUNCTION studio.studio_admit_knowledge_conversation_statement(
  j studio.studio_jobs,i studio.studio_knowledge_agent_intakes,r studio.studio_records,p_change jsonb,p_receipt uuid
) RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE w studio.studio_knowledge_watches; s studio.studio_knowledge_subject_sources;
  batch studio.studio_knowledge_excerpts; input jsonb:=p_change->'input'; op text:=input->>'operation';
  evidence jsonb:='[]'; ev jsonb; unit record; quote text; pos jsonb; starts jsonb; ends jsonb; target_protected boolean;
  begin_char integer; end_char integer; excerpt uuid; ids uuid[]; result jsonb; prior record;
BEGIN
  SELECT * INTO STRICT w FROM studio.studio_knowledge_watches WHERE (location_id,id)=(j.location_id,(j.payload->>'watchId')::uuid) FOR SHARE;
  SELECT * INTO batch FROM studio.studio_knowledge_excerpts
    WHERE (location_id,id,subject_id)=(j.location_id,r.id,w.subject_id) FOR SHARE;
  IF NOT FOUND OR NOT w.enabled
    OR coalesce(w.target#>>'{_learning,kind}','watch') IS DISTINCT FROM j.payload->>'sourceKind'
    OR w.subject_id::text IS DISTINCT FROM j.payload->>'subjectId'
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
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Cite an exact quote from a read conversation part' USING ERRCODE='KA003';
    END IF;
    begin_char:=unit.start_char+studio.studio_knowledge_conversation_quote_offset(unit.body,quote)-1;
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
      'conversationFrom',starts->'conversation','conversationTo',ends->'conversation',
      'branch',CASE WHEN starts->'branch'=ends->'branch' AND starts->'conversation' IS NOT DISTINCT FROM ends->'conversation'
        THEN starts->'branch' END,'sourceCapturedAt',batch.created_at))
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
  -- A copied citation is comparison context. It does not lend its authority
  -- to the new conversation claim, even when it is listed first.
  SELECT EXISTS (
    SELECT FROM studio.studio_knowledge_statements st
    LEFT JOIN studio.studio_knowledge_statement_evidence e
      ON (e.location_id,e.statement_id,e.revision_no)=(st.location_id,st.id,st.head_revision)
    LEFT JOIN studio.studio_knowledge_excerpts x ON (x.location_id,x.id)=(e.location_id,e.excerpt_id)
    LEFT JOIN studio.studio_knowledge_subject_sources src ON (src.location_id,src.id)=(x.location_id,x.source_id)
    WHERE (st.location_id,st.subject_id)=(j.location_id,w.subject_id)
      AND coalesce(input->'targetIds','[]') ? st.id::text
      AND (st.payload->>'kind' IN ('current_behavior','change','unimplemented_plan','owner_decision','decision')
        OR st.payload->>'visibility' IN ('private','restricted') OR st.authority IN ('official','expert') OR e.authority IN ('official','expert')
        OR src.visibility='restricted' OR src.kind='local_project'
        OR x.meta->>'visibility' IN ('private','restricted')
        OR ARRAY[e.payload->>'origin',e.snapshot->>'origin',x.meta->>'origin'] &&
          ARRAY['owner_decision','owner_statement','owner_chat_statement','review_edit','knowledge_agent_code','code_changes']
        OR e.payload ? 'codePath' OR x.position ? 'commit')
  ) INTO target_protected;
  IF op='flag_conflict' OR target_protected AND op IN ('revise','merge') THEN
    input:=input||'{"conflict":true}';
  END IF;
  IF op IN ('insert','revise','merge','flag_conflict') THEN
    IF NOT input ? 'levels' THEN input:=input||jsonb_build_object('levels',studio.studio_knowledge_edit_levels(input->>'text')); END IF;
    ids:=ARRAY(SELECT gen_random_uuid() FROM jsonb_array_elements(evidence));
    IF studio.studio_validate_revision_reading_levels(input->>'text',input->'levels',ids,true,ids) IS NULL THEN
      RAISE EXCEPTION 'Invalid cited reading levels' USING ERRCODE='KA004';
    END IF;
  END IF;

  UPDATE studio.studio_knowledge_agent_intakes SET staged=staged||jsonb_build_object(p_receipt::text,
    p_change||jsonb_build_object('input',input,'evidence',evidence,'proposalId',p_receipt,
      'conversationWatchId',w.id,'sourceIntakeJobId',j.id,'sourceRecordId',i.source_id,'sourceVersion',i.body_hash,
      'conversationDeferred',j.payload->>'sourceKind'='thread',
      'conversationNeedsReview',j.payload->>'sourceKind'<>'watch' OR target_protected
        OR s.visibility='restricted' OR coalesce(batch.meta->>'visibility' IN ('private','restricted'),false)
        OR coalesce(w.target#>>'{_watch,quickTest}'='true' OR w.target->>'localOnly'='true' OR j.payload->>'localOnly'='true',false)))
  WHERE (location_id,id)=(i.location_id,i.id);
  IF j.payload->>'sourceKind'='thread' THEN RETURN; END IF;
  result:=studio.studio_knowledge_admit_proposal(j.location_id,w.target#>>'{_watch,app}',j.created_by_clerk_user_id,p_receipt,p_receipt);
  IF coalesce(result->>'outcome','') NOT IN ('applied','pending') THEN
    RAISE EXCEPTION 'Conversation proposal requires a fresh comparison' USING ERRCODE='KA002';
  END IF;
END $$;

CREATE FUNCTION studio.studio_publish_conversation_thread(w studio.studio_knowledge_watches)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE entry record; result jsonb;
BEGIN
  FOR entry IN
    SELECT i.id,p.key,p.value FROM studio.studio_knowledge_agent_intakes i
    JOIN studio.studio_jobs j ON (j.location_id,j.id)=(i.location_id,i.job_id)
    CROSS JOIN LATERAL jsonb_each(i.staged) p
    WHERE j.location_id=w.location_id AND j.status='succeeded'
      AND j.payload @> jsonb_build_object('sourceKind','thread','watchId',w.id,'subjectId',w.subject_id)
      AND p.value @> jsonb_build_object('conversationDeferred',true,'conversationWatchId',w.id)
    ORDER BY j.created_at,p.key
  LOOP
    IF jsonb_array_length(studio.studio_knowledge_pending_quotes(w.location_id,w.target#>>'{_watch,app}',
      w.target#>>'{_watch,actor}',w.subject_id,entry.value))<>jsonb_array_length(entry.value->'evidence') THEN
      RAISE EXCEPTION 'Conversation citation unavailable' USING ERRCODE='KA003';
    END IF;
    UPDATE studio.studio_knowledge_agent_intakes SET staged=jsonb_set(staged,ARRAY[entry.key,'conversationDeferred'],'false')
      WHERE (location_id,id)=(w.location_id,entry.id);
    result:=studio.studio_knowledge_admit_proposal(w.location_id,w.target#>>'{_watch,app}',
      w.target#>>'{_watch,actor}',entry.key::uuid,entry.key::uuid);
    IF result->>'outcome' IS DISTINCT FROM 'pending' THEN
      RAISE EXCEPTION 'Conversation proposal requires a fresh comparison' USING ERRCODE='KA002';
    END IF;
    UPDATE studio.studio_knowledge_agent_intakes SET staged=staged-entry.key
      WHERE (location_id,id)=(w.location_id,entry.id);
  END LOOP;
END $$;

DO $migration$
DECLARE def text; patched text;
BEGIN
  -- Branch per proposal. Mixed structural and Statement receipts commit with the
  -- same native route, watch lease, coverage, metering and job acknowledgement.
  def:=pg_get_functiondef('studio.studio_complete_knowledge_agent_before_answers(studio.studio_jobs,studio.studio_knowledge_agent_intakes,jsonb)'::regprocedure);
  patched:=replace(def,$old$   action:=CASE op$old$,$new$   IF studio.studio_knowledge_conversation_intake(j) AND p_intake.source_item IS NULL
     AND rec.payload#>>'{importEvidence,sourceType}'='agent_conversations'
     AND op IN ('insert','revise','corroborate','merge','flag_conflict','link') THEN
     PERFORM studio.studio_admit_knowledge_conversation_statement(j,p_intake,rec,change,claim_id);
     n:=n+1;
     CONTINUE;
   END IF;
   action:=CASE op$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing native conversation completion loop'; END IF;
  def:=patched;
  patched:=replace(def,$old$capability_expires_at=NULL,staged='{}'$old$,$new$capability_expires_at=NULL,staged=coalesce((
     SELECT jsonb_object_agg(k,value) FROM jsonb_each(staged) f(k,value)
     WHERE value->>'conversationDeferred'='true'
   ),'{}')$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing conversation intake cleanup'; END IF;
  def:=patched;
  patched:=replace(def,$old$AND u.subject_id=subject AND u.id=x.id::uuid AND u.status='staged' AND u.pilot_change->>'watchId'=j.payload->>'watchId')
   )$old$,$new$AND u.subject_id=subject AND u.id=x.id::uuid AND u.status='staged' AND u.pilot_change->>'watchId'=j.payload->>'watchId')
       AND NOT EXISTS (
         SELECT FROM studio.studio_knowledge_agent_intakes ai JOIN studio.studio_jobs previous ON previous.id=ai.job_id
         WHERE ai.location_id=j.location_id AND previous.location_id=j.location_id AND previous.status='succeeded'
           AND previous.payload @> jsonb_build_object('sourceKind','thread','watchId',j.payload->'watchId','subjectId',subject)
           AND ai.staged#>>ARRAY[x.id,'conversationDeferred']='true')
   )$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing conversation supersession check'; END IF;
  def:=patched;
  patched:=replace(def,$old$   UPDATE studio.studio_knowledge_updates SET status='superseded'$old$,
    $new$   UPDATE studio.studio_knowledge_agent_intakes ai
     SET staged=ai.staged-ARRAY(SELECT jsonb_array_elements_text(p_intake.final_request->'supersededProposalIds'))
   FROM studio.studio_jobs previous
   WHERE (ai.location_id,ai.job_id)=(previous.location_id,previous.id)
     AND previous.location_id=j.location_id AND previous.status='succeeded'
     AND previous.payload @> jsonb_build_object('sourceKind','thread','watchId',j.payload->'watchId','subjectId',subject)
     AND ai.staged ?| ARRAY(SELECT jsonb_array_elements_text(p_intake.final_request->'supersededProposalIds'));
   UPDATE studio.studio_knowledge_updates SET status='superseded'$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing deferred receipt supersession'; END IF;
  def:=patched;
  patched:=replace(def,$old$ INSERT INTO studio.studio_knowledge_sources(location_id,id,payload,total_units,covered_units)$old$,
    $new$ IF NOT studio.studio_knowledge_conversation_intake(j) OR EXISTS (
   SELECT FROM jsonb_each(p_intake.staged) e WHERE (p_intake.final_request->'proposalIds') ? (e.value->>'proposalId')
     AND e.value#>>'{input,operation}'='create_topic'
 ) THEN
 INSERT INTO studio.studio_knowledge_sources(location_id,id,payload,total_units,covered_units)$new$);
  patched:=replace(patched,$old$ ON CONFLICT(location_id,id) DO NOTHING;
 FOR entry$old$,$new$ ON CONFLICT(location_id,id) DO NOTHING;
 END IF;
 FOR entry$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing structural conversation source check'; END IF;
  EXECUTE patched;

  -- Release named-thread proposals at the existing end-of-thread checkpoint.
  def:=pg_get_functiondef('studio.studio_record_knowledge_watch_check(text,uuid,uuid,uuid,text,text,text,jsonb)'::regprocedure);
  patched:=replace(def,$old$   UPDATE studio.studio_knowledge_updates SET status='proposed'
   WHERE location_id=p_location AND subject_id=w.subject_id AND status='staged'$old$,
    $new$   PERFORM studio.studio_publish_conversation_thread(w);
   UPDATE studio.studio_knowledge_updates SET status='proposed'
   WHERE location_id=p_location AND subject_id=w.subject_id AND status='staged'$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing conversation thread publication checkpoint'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_agent_tool_before_duplicate_guard(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)'::regprocedure);
  patched:=replace(def,$old$         'operation',u.pilot_change#>>'{input,operation}','text',left(u.proposed_statement,1200)) ORDER BY u.created_at,u.id),'[]')
       FROM studio.studio_knowledge_updates u WHERE u.location_id=j.location_id AND u.subject_id=subject
         AND u.status='staged' AND u.pilot_change->>'watchId'=j.payload->>'watchId'
     ) END,$old$,$new$
         'operation',u.pilot_change#>>'{input,operation}','text',left(u.proposed_statement,1200)) ORDER BY u.created_at,u.id),'[]')
       FROM studio.studio_knowledge_updates u WHERE u.location_id=j.location_id AND u.subject_id=subject
         AND u.status='staged' AND u.pilot_change->>'watchId'=j.payload->>'watchId'
     )||(
       SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.key,'topicId',p.value#>'{input,targetTopicId}',
         'targetId',p.value#>'{input,targetIds,0}','operation',CASE p.value#>>'{input,operation}'
           WHEN 'add' THEN 'insert' WHEN 'confirm' THEN 'corroborate' ELSE p.value#>>'{input,operation}' END,
         'text',left(p.value->>'after',1200)) ORDER BY previous.created_at,p.key),'[]')
       FROM studio.studio_knowledge_agent_intakes ai JOIN studio.studio_jobs previous ON previous.id=ai.job_id
       CROSS JOIN LATERAL jsonb_each(ai.staged) p
       WHERE ai.location_id=j.location_id AND previous.location_id=j.location_id AND previous.status='succeeded'
         AND previous.payload @> jsonb_build_object('sourceKind','thread','watchId',j.payload->'watchId','subjectId',subject)
         AND p.value->>'conversationDeferred'='true'
     ) END,$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing deferred conversation comparisons'; END IF;
  EXECUTE patched;

  -- Standalone Statement placement has no v2 review command. Keep
  -- structural topic creation on its existing review path.
  def:=pg_get_functiondef('studio.studio_knowledge_agent_proposal(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)'::regprocedure);
  patched:=replace(def,$old$ IF op='move' AND existing->>'topicId'=dest::text THEN$old$,
    $new$ IF op='move' AND studio.studio_knowledge_conversation_intake(j) THEN
   RAISE EXCEPTION 'Keep the Statement in its current topic' USING ERRCODE='KA004';
 END IF;
 IF op='move' AND existing->>'topicId'=dest::text THEN$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing structural conversation proposal fence'; END IF;
  def:=patched;
  patched:=replace(def,$old$     source_anchor:=jsonb_build_object('sourceRevisionId',p_intake.id$old$,
    $new$     IF studio.studio_knowledge_conversation_intake(j) THEN
       PERFORM studio.studio_knowledge_conversation_quote_offset(a.body,quote)
       FROM studio.studio_knowledge_intake_parts(p_intake,p_body) a WHERE a.part_id=part;
     END IF;
     source_anchor:=jsonb_build_object('sourceRevisionId',p_intake.id$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing conversation quote staging check'; END IF;
  EXECUTE patched;

  -- Expose only converted receipts. The raw proposal stays keyed by its
  -- request key until the same transaction clears the intake.
  def:=pg_get_functiondef('studio.studio_knowledge_review_proposal(text,uuid)'::regprocedure);
  patched:=replace(def,$old$(i.source_item IS NOT NULL OR j.payload ? 'projectAccess')$old$,
    $new$(i.source_item IS NOT NULL OR j.payload ? 'projectAccess'
      OR (i.staged->p_receipt::text ? 'conversationWatchId'
        AND i.staged#>>ARRAY[p_receipt::text,'conversationDeferred']='false'))$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing Statement receipt loader'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_admit_proposal(text,text,text,uuid,uuid)'::regprocedure);
  patched:=replace(def,$old$IF proposal->>'projectNeedsReview'='true' THEN$old$,
    $new$IF proposal ? 'conversationWatchId' THEN
    v_mode:=studio.studio_knowledge_conversation_learning_mode(p_location,sec.subject_id,
      studio.studio_knowledge_receipt_sources(p_location,sec.subject_id,proposal));
  END IF;
  IF proposal->>'projectNeedsReview'='true' OR proposal->>'conversationNeedsReview'='true' THEN$new$);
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
  UNION ALL SELECT a.kind,a.address,'job',i.job_id::text
    FROM studio.studio_knowledge_agent_intakes i CROSS JOIN LATERAL jsonb_each(i.staged) p
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN p.value->>'conversationDeferred'='true'
      THEN p.value->'evidence' ELSE '[]' END) v
    CROSS JOIN LATERAL (VALUES ('excerpt',v.value->>'excerptId'),
      ('citation',CASE WHEN v.value ? 'priorEvidence' THEN concat_ws('/',v.value#>>'{priorEvidence,statementId}',
        v.value#>>'{priorEvidence,revision}',v.value#>>'{priorEvidence,id}') END)) a(kind,address)
    WHERE i.location_id=p_location AND a.address IS NOT NULL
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
  def:=patched;
  patched:=replace(def,$old$      IF NOT FOUND THEN CONTINUE; END IF;
      SELECT * INTO r FROM studio.studio_records$old$,
    $new$      IF NOT FOUND OR p_receipt ? 'conversationWatchId' AND
        (s.binned_at IS NOT NULL OR s.retired_at IS NOT NULL OR s.detached_at IS NOT NULL) THEN CONTINUE; END IF;
      SELECT * INTO r FROM studio.studio_records$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing conversation source lifecycle check'; END IF;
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
  def:=patched;
  patched:=replace(def,$old$proposal#>>'{evidence,0,authority}'$old$,
    $new$CASE WHEN proposal ? 'conversationWatchId' THEN (SELECT src.item->>'authority'
       FROM jsonb_array_elements(proposal->'evidence') src(item) WHERE NOT src.item ? 'priorEvidence' LIMIT 1)
       ELSE proposal#>>'{evidence,0,authority}' END$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing Statement source authority'; END IF;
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
  def:=patched;
  patched:=replace(def,$old$CASE WHEN x.position->>'type' IS DISTINCT FROM 'project_exchange' THEN p_user END$old$,
    $new$CASE WHEN x.position->>'type' IS DISTINCT FROM 'project_exchange'
      AND x.position->>'type' IS DISTINCT FROM 'conversation_exchange' THEN p_user END$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing conversation speaker attribution'; END IF;
  EXECUTE patched;
END $migration$;

REVOKE ALL ON FUNCTION studio.studio_admit_knowledge_conversation_statement(
  studio.studio_jobs,studio.studio_knowledge_agent_intakes,studio.studio_records,jsonb,uuid)
FROM PUBLIC,anon,authenticated,service_role;

REVOKE ALL ON FUNCTION studio.studio_knowledge_conversation_intake(studio.studio_jobs),
  studio.studio_knowledge_conversation_quote_offset(text,text),
  studio.studio_knowledge_conversation_learning_mode(text,uuid,uuid[]),
  studio.studio_publish_conversation_thread(studio.studio_knowledge_watches)
FROM PUBLIC,anon,authenticated,service_role;
