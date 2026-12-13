-- Attributed decisions have an immutable source turn and use the same admission and versioned writer as paste.
ALTER TABLE studio.studio_knowledge_answer_turns
  ADD COLUMN discussion_id uuid,
  ADD FOREIGN KEY (location_id,discussion_id) REFERENCES studio.studio_knowledge_changes(location_id,id);

-- Paste and Ask AI share one notification destination and delivery queue.
ALTER TABLE studio.studio_knowledge_change_notices
  DROP CONSTRAINT studio_knowledge_change_notices_location_id_job_id_fkey,
  ADD FOREIGN KEY (location_id,job_id) REFERENCES studio.studio_jobs(location_id,id);

CREATE FUNCTION studio.studio_seal_knowledge_answer_turn() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF TG_OP='UPDATE' AND OLD.answer IS NULL AND NEW.answer IS NOT NULL
    AND to_jsonb(OLD)-'answer'=to_jsonb(NEW)-'answer' THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'Knowledge conversation turns are immutable' USING ERRCODE='23514';
END $$;
CREATE TRIGGER studio_seal_knowledge_answer_turn BEFORE UPDATE OR DELETE ON studio.studio_knowledge_answer_turns
FOR EACH ROW EXECUTE FUNCTION studio.studio_seal_knowledge_answer_turn();

CREATE TABLE studio.studio_knowledge_owner_decisions (
  location_id text NOT NULL,
  turn_id uuid NOT NULL,
  receipt_id uuid NOT NULL,
  subject_id uuid NOT NULL,
  proposal jsonb NOT NULL,
  PRIMARY KEY(location_id,turn_id),
  UNIQUE(location_id,receipt_id),
  FOREIGN KEY(location_id,turn_id) REFERENCES studio.studio_knowledge_answer_turns(location_id,request_id)
);
ALTER TABLE studio.studio_knowledge_owner_decisions ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER studio_seal_knowledge_owner_decision BEFORE UPDATE OR DELETE ON studio.studio_knowledge_owner_decisions
FOR EACH ROW EXECUTE FUNCTION studio.studio_reject_knowledge_history_mutation();

CREATE FUNCTION studio.studio_knowledge_review_proposal(p_location text,p_receipt uuid)
RETURNS TABLE(version_id uuid,ordinal integer,proposal jsonb,subject_id uuid)
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT ps.version_id,ps.ordinal,p.value,sub.subject_id
  FROM studio.studio_knowledge_paste_sections ps
  JOIN studio.studio_knowledge_paste_versions pv ON (pv.location_id,pv.id)=(ps.location_id,ps.version_id)
  JOIN studio.studio_knowledge_paste_submissions sub ON (sub.location_id,sub.id)=(pv.location_id,pv.submission_id)
  CROSS JOIN LATERAL jsonb_array_elements(ps.outcomes->'proposals') p(value)
  WHERE ps.location_id=p_location AND ps.outcomes->>'proposalVersion'='1' AND p.value->>'proposalId'=p_receipt::text
  UNION ALL
  SELECT NULL,NULL,d.proposal,d.subject_id FROM studio.studio_knowledge_owner_decisions d
  WHERE (d.location_id,d.receipt_id)=(p_location,p_receipt)
$$;

CREATE FUNCTION studio.studio_knowledge_attributed_evidence(
  p_location text,p_subject uuid,p_key uuid,p_kind text,p_text text,p_app text,p_user text,p_at timestamptz,p_position jsonb
) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE title text; source uuid; excerpt uuid;
BEGIN
  title:=CASE p_kind WHEN 'owner_decision' THEN 'Ask AI decision' ELSE 'Reviewer edit' END;
  source:=studio.studio_knowledge_ensure_source(p_location,p_subject,'pasted_notes',title);
  excerpt:=studio.studio_knowledge_save_excerpt(p_location,p_subject,source,p_text,p_position,
    jsonb_build_object('origin',p_kind,'_title',title),p_key,p_key::text);
  RETURN jsonb_build_object('authority','internal','excerptId',excerpt,'subjectSourceId',source,'title',title,'origin',p_kind,
    'citation',p_position||jsonb_build_object('quote',p_text,'author',p_user,'app',p_app,'authoredAt',p_at));
END $$;

ALTER FUNCTION studio.studio_knowledge_save_receipt_evidence(text,uuid,bigint,jsonb,uuid[],text,text,uuid,integer,uuid)
  RENAME TO studio_knowledge_save_paste_receipt_evidence;
CREATE FUNCTION studio.studio_knowledge_save_receipt_evidence(
  p_location text,p_statement uuid,p_revision bigint,p_proposal jsonb,p_ids uuid[],p_app text,p_user text,
  p_version uuid,p_ordinal integer,p_receipt uuid
) RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE item jsonb; x studio.studio_knowledge_excerpts; citation jsonb;
BEGIN
  item:=p_proposal#>'{evidence,0}';
  IF NOT item ? 'excerptId' THEN
    PERFORM studio.studio_knowledge_save_paste_receipt_evidence(p_location,p_statement,p_revision,p_proposal,p_ids,
      p_app,p_user,p_version,p_ordinal,p_receipt);
    RETURN;
  END IF;
  -- The only attributed evidence is the original saved user message or the text the reviewer saved.
  SELECT * INTO STRICT x FROM studio.studio_knowledge_excerpts
    WHERE (location_id,id)=(p_location,(item->>'excerptId')::uuid);
  citation:=item->'citation';
  INSERT INTO studio.studio_knowledge_statement_evidence
    (location_id,statement_id,revision_no,evidence_id,excerpt_id,payload,snapshot,authority,relation,actor_app,actor_clerk_user_id,captured_at)
  VALUES (p_location,p_statement,p_revision,p_ids[1],x.id,citation,
    jsonb_build_object('origin',item->>'origin','title',item->>'title'),'internal','supports',
    citation->>'app',citation->>'author',(citation->>'authoredAt')::timestamptz);
  PERFORM studio.studio_knowledge_record_quote_anchor(p_location,p_statement,p_revision,p_ids[1],x.id,
    encode(sha256(convert_to(x.content,'UTF8')),'hex'),0,octet_length(x.content),x.content);
END $$;

-- A one-claim human edit can use one exact bullet and a literal headline. It spends no model allowance.
ALTER FUNCTION studio.studio_validate_revision_reading_levels(text,jsonb,uuid[],boolean,uuid[])
  RENAME TO studio_validate_revision_reading_levels_before_review;
CREATE FUNCTION studio.studio_validate_revision_reading_levels(
  p_full_text text,p_levels jsonb,p_allowed uuid[],p_require_spans boolean,p_proposal uuid[] DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE refs jsonb; headline text; bullet text;
BEGIN
  IF p_levels->>'format' IS DISTINCT FROM 'exact_edit' THEN
    RETURN studio.studio_validate_revision_reading_levels_before_review(p_full_text,p_levels,p_allowed,p_require_spans,p_proposal);
  END IF;
  bullet:=regexp_replace(p_full_text,'[[:space:]]+',' ','g');
  headline:=CASE WHEN char_length(bullet)<=100 THEN bullet ELSE rtrim(left(bullet,99))||'…' END;
  IF p_full_text IS NULL OR char_length(bullet) NOT BETWEEN 1 AND 1200 OR btrim(bullet)='' OR
    p_full_text ~ '\[[a-zA-Z]{1,3}:[0-9a-fA-F-]{8,40}\]' THEN RETURN NULL; END IF;
  refs:=studio.studio_revision_citations(p_levels#>'{bullets,0,citations}',p_allowed,p_proposal);
  IF refs IS NULL OR refs='[]' OR p_levels IS DISTINCT FROM jsonb_build_object(
    'format','exact_edit','headline',headline,'bullets',jsonb_build_array(jsonb_build_object('text',bullet,'citations',p_levels#>'{bullets,0,citations}')),
    'sentenceSpans',jsonb_build_array(jsonb_build_object('start',0,'end',char_length(p_full_text),'citations',p_levels#>'{bullets,0,citations}')))
    THEN RETURN NULL; END IF;
  RETURN jsonb_set(jsonb_set(p_levels,'{bullets,0,citations}',refs),'{sentenceSpans,0,citations}',refs);
END $$;

CREATE FUNCTION studio.studio_knowledge_edit_levels(p_text text) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT jsonb_build_object('format','exact_edit',
    'headline',CASE WHEN char_length(bullet)<=100 THEN bullet ELSE rtrim(left(bullet,99))||'…' END,
    'bullets',jsonb_build_array(jsonb_build_object('text',bullet,'citations','[0]'::jsonb)),
    'sentenceSpans',jsonb_build_array(jsonb_build_object('start',0,'end',char_length(p_text),'citations','[0]'::jsonb)))
  FROM (SELECT regexp_replace(p_text,'[[:space:]]+',' ','g') AS bullet) normalized
$$;

-- An unchanged paste can receive a different receipt ID. Compare its original bytes and change inputs.
-- Ignore prose, formatting and citation key changes. A different target, expected revision, or operation can be reviewed.
CREATE FUNCTION studio.studio_knowledge_skip_key(p_proposal jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT CASE WHEN p_proposal ? 'unitHash' THEN encode(sha256(convert_to(jsonb_build_array(
    p_proposal->'unitHash',p_proposal#>'{input,targetTopicId}',p_proposal#>'{input,operation}',
    p_proposal#>'{input,targetIds}',p_proposal#>'{input,baseVersions}',
    CASE WHEN p_proposal#>>'{input,operation}'='add' THEN
      (SELECT jsonb_agg(DISTINCT value#>'{citation,quote}' ORDER BY value#>'{citation,quote}')
       FROM jsonb_array_elements(p_proposal->'evidence')) END
  )::text,'UTF8')),'hex') END
$$;
CREATE INDEX studio_knowledge_dismissed_paste_key ON studio.studio_knowledge_changes
  (location_id,subject_id,studio.studio_knowledge_skip_key(receipt))
  WHERE status='dismissed' AND paste_version_id IS NOT NULL;

DO $migration$
DECLARE def text; patched text; writer text;
  previous_query constant text:=$old$  SELECT ps.version_id AS version_id,ps.ordinal AS ordinal,p.value AS proposal,sub.subject_id AS subject_id INTO sec
  FROM studio.studio_knowledge_paste_sections ps
  JOIN studio.studio_knowledge_paste_versions pv ON (pv.location_id,pv.id)=(ps.location_id,ps.version_id)
  JOIN studio.studio_knowledge_paste_submissions sub ON (sub.location_id,sub.id)=(pv.location_id,pv.submission_id)
  CROSS JOIN LATERAL jsonb_array_elements(ps.outcomes->'proposals') p(value)
  WHERE ps.location_id=p_location AND ps.outcomes->>'proposalVersion'='1' AND p.value->>'proposalId'=v_key;$old$;
BEGIN
  def:=pg_get_functiondef('studio.studio_knowledge_admit_proposal(text,text,text,uuid,uuid)'::regprocedure);
  patched:=replace(def,previous_query,
    '  SELECT * INTO sec FROM studio.studio_knowledge_review_proposal(p_location,p_receipt);');
  IF patched=def THEN RAISE EXCEPTION 'Missing admission receipt loader'; END IF;
  def:=patched;
  patched:=replace(def,$old$  proposal:=sec.proposal;$old$,$new$  IF sec.version_id IS NOT NULL THEN
    SELECT c.* INTO ch FROM studio.studio_knowledge_changes c
    WHERE c.location_id=p_location AND c.subject_id=sec.subject_id AND c.status='dismissed' AND c.paste_version_id IS NOT NULL
      AND studio.studio_knowledge_skip_key(c.receipt)=studio.studio_knowledge_skip_key(sec.proposal)
    ORDER BY c.decided_at DESC,c.id LIMIT 1;
    IF FOUND THEN RETURN ch.result||jsonb_build_object('receiptId',v_key,'replayed',true); END IF;
  END IF;
  proposal:=sec.proposal;$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing skip replay hook'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_apply_proposal(text,text,text,uuid,uuid,text)'::regprocedure);
  patched:=replace(def,previous_query,
    '  SELECT * INTO sec FROM studio.studio_knowledge_review_proposal(p_location,p_receipt);');
  IF patched=def THEN RAISE EXCEPTION 'Missing writer receipt loader'; END IF;
  def:=patched;
  writer:=replace(def,'p_mode text)', 'p_mode text, p_edit text)');
  IF writer=def THEN RAISE EXCEPTION 'Missing edit writer signature'; END IF;
  def:=writer;
  patched:=replace(def,$old$  IF v_found AND ch.status IN ('applied','dismissed') THEN$old$,$new$
  IF p_edit IS NOT NULL AND (p_mode<>'owner' OR NOT v_found OR
    ch.kind NOT IN ('add','revise','merge') OR char_length(p_edit) NOT BETWEEN 1 AND 1200
    OR p_edit ~ '[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]') THEN
    RAISE EXCEPTION 'Invalid edit' USING ERRCODE='22023';
  END IF;
  IF v_found AND ch.status IN ('applied','dismissed') THEN
    IF p_edit IS NOT NULL AND
      (ch.receipt#>>'{edit,requestId}',ch.receipt#>>'{edit,text}',ch.actor_app,ch.actor_clerk_user_id)
        IS DISTINCT FROM (p_request::text,p_edit,p_app,p_user) THEN
      RETURN jsonb_build_object('outcome','stale','receiptId',v_key,'kind',ch.kind);
    END IF;
    IF p_edit IS NULL AND p_mode='owner' AND (ch.status='dismissed' OR ch.receipt ? 'edit')
      OR p_mode='dismiss' AND ch.status='applied' THEN
      RETURN jsonb_build_object('outcome','stale','receiptId',v_key,'kind',ch.kind);
    END IF;$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing review race fence'; END IF;
  def:=patched;
  patched:=replace(def,$old$  IF v_found THEN
    UPDATE studio.studio_knowledge_changes SET status='applied'$old$,$new$  IF p_edit IS NOT NULL THEN
    input:=input||jsonb_build_object('text',p_edit,'levels',studio.studio_knowledge_edit_levels(p_edit),'reason','Edited during review');
    proposal:=proposal||jsonb_build_object('input',input,'evidence',jsonb_build_array(studio.studio_knowledge_attributed_evidence(
      p_location,subject,md5('knowledge-review-edit:'||p_location||':'||p_request)::uuid,'review_edit',p_edit,p_app,p_user,clock_timestamp(),
      jsonb_build_object('proposalId',p_receipt,'requestId',p_request))), 'edit',jsonb_build_object('requestId',p_request,'text',p_edit));
  END IF;
  IF v_found THEN
    UPDATE studio.studio_knowledge_changes SET receipt=CASE WHEN p_edit IS NULL THEN receipt
        ELSE receipt||jsonb_build_object('edit',proposal->'edit') END,status='applied'$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing edit write hook'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_apply_proposal(text,text,text,uuid,uuid,text)'::regprocedure);
  EXECUTE left(def,strpos(def,'AS $function$')-1)||
    'AS $function$ BEGIN RETURN studio.studio_knowledge_apply_proposal(p_location,p_app,p_user,p_request,p_receipt,p_mode,NULL); END $function$';

  def:=pg_get_functiondef('studio.studio_apply_knowledge_update(text,text,text,uuid,uuid,text,jsonb)'::regprocedure);
  patched:=replace(def,$old$  IF jsonb_typeof(p_edits) IS DISTINCT FROM 'object' OR p_edits<>'{}' THEN
    RAISE EXCEPTION 'Stored paste proposals cannot be edited before applying' USING ERRCODE='22023';
  END IF;$old$,$new$  IF p_edits IS DISTINCT FROM '{}'::jsonb THEN
    IF jsonb_typeof(p_edits) IS DISTINCT FROM 'object' OR p_edits-'text'<>'{}'
      OR jsonb_typeof(p_edits->'text') IS DISTINCT FROM 'string' OR p_mode IS DISTINCT FROM 'owner' THEN
      RAISE EXCEPTION 'Invalid review edit' USING ERRCODE='22023';
    END IF;
    RETURN studio.studio_knowledge_review_decision(p_location,p_app,p_user,p_request,p_update,'owner',btrim(p_edits->>'text'));
  END IF;$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing edit dispatch'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_dismiss_knowledge_update(text,text,text,uuid,uuid)'::regprocedure);
  patched:=replace(def,$old$studio.studio_knowledge_apply_proposal(p_location,p_app,p_user,p_request,p_update,'dismiss')$old$,
    $new$studio.studio_knowledge_review_decision(p_location,p_app,p_user,p_request,p_update,'dismiss',NULL)$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing skip replay dispatch'; END IF;
  EXECUTE patched;
END $migration$;

CREATE FUNCTION studio.studio_knowledge_review_decision(
  p_location text,p_app text,p_user text,p_request uuid,p_update uuid,p_mode text,p_edit text
) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE command jsonb; result jsonb;
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
  command:=jsonb_build_object('actor',p_user,'app',p_app,'action',CASE p_mode WHEN 'dismiss' THEN 'review.skip' ELSE 'review.edit' END,
    'receipt',p_update,'text',p_edit);
  result:=studio.studio_knowledge_request_replay(p_location,p_request,command);
  IF result IS NOT NULL THEN RETURN result||'{"replayed":true}'; END IF;
  result:=studio.studio_knowledge_apply_proposal(p_location,p_app,p_user,p_request,p_update,p_mode,p_edit);
  IF result->>'outcome' IN ('applied','dismissed') THEN
    INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result) VALUES(p_location,p_request,command,result);
  END IF;
  RETURN result;
END $$;

REVOKE ALL ON studio.studio_knowledge_owner_decisions FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION studio.studio_seal_knowledge_answer_turn(),
  studio.studio_knowledge_review_proposal(text,uuid),
  studio.studio_knowledge_review_decision(text,text,text,uuid,uuid,text,text),
  studio.studio_knowledge_attributed_evidence(text,uuid,uuid,text,text,text,text,timestamptz,jsonb),
  studio.studio_knowledge_save_receipt_evidence(text,uuid,bigint,jsonb,uuid[],text,text,uuid,integer,uuid),
  studio.studio_validate_revision_reading_levels(text,jsonb,uuid[],boolean,uuid[]),
  studio.studio_knowledge_edit_levels(text),studio.studio_knowledge_skip_key(jsonb),
  studio.studio_knowledge_apply_proposal(text,text,text,uuid,uuid,text,text)
FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION studio.studio_ask_knowledge(p_location text,p_app text,p_user text,p_request uuid,p_subject uuid,p_topic uuid,p_question text,p_scope text,p_discussion uuid,p_contract integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE q text:=btrim(p_question); job uuid; discussion studio.studio_knowledge_changes; command jsonb; result jsonb;
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,false);
  IF q IS NULL OR char_length(q) NOT BETWEEN 1 AND 2000 OR q ~ '[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]'
    OR p_scope IS NULL OR p_scope NOT IN ('topic','subject','all') OR (p_scope='topic')<>(p_topic IS NOT NULL) THEN
    RAISE EXCEPTION 'Invalid question or scope' USING ERRCODE='22023';
  END IF;
  IF p_contract IS NULL OR p_contract NOT IN (1,2) OR p_contract=1 AND p_discussion IS NOT NULL THEN
    RAISE EXCEPTION 'Invalid Ask AI contract' USING ERRCODE='22023';
  END IF;
  command:=jsonb_build_object('actor',p_user,'app',p_app,'action','knowledge.answer','subject',p_subject,'topic',p_topic,'scope',p_scope,'question',q);
  IF p_contract=2 THEN command:=command||jsonb_build_object('contract',p_contract,'discussion',p_discussion); END IF;
  result:=studio.studio_knowledge_request_replay(p_location,p_request,command);
  IF result IS NOT NULL THEN RETURN result||'{"reused":true}'; END IF;
  IF p_discussion IS NOT NULL THEN
    SELECT * INTO discussion FROM studio.studio_knowledge_changes c
    WHERE (c.location_id,c.subject_id,c.idempotency_key)=(p_location,p_subject,p_discussion::text)
      AND c.status='pending' FOR SHARE;
    IF NOT FOUND OR p_scope<>'subject' THEN
      RAISE EXCEPTION 'Proposal unavailable' USING ERRCODE='P0002';
    END IF;
  END IF;
  IF studio.studio_knowledge_agent_path(p_location,p_subject,coalesce(p_topic,p_subject)) IS NULL THEN
    RAISE EXCEPTION 'Subject or topic unavailable' USING ERRCODE='P0002';
  END IF;
  IF NOT EXISTS (SELECT FROM studio.studio_knowledge_agent_locations WHERE location_id=p_location) THEN
    RETURN '{"outcome":"unavailable"}';
  END IF;
  job:=(studio.studio_enqueue_job(p_location,'studio.knowledge_agent',jsonb_build_object(
    'subjectId',p_subject,'topicId',coalesce(p_topic,p_subject),'sourceRevisionId',p_request,'answerOnly',true,
    'answerVersion',p_contract,'answerApp',p_app,'promptVersion','studio.knowledge-agent.v1'),'knowledge-agent:'||p_request,p_user,1)).id;
  -- An offline question stays queued. Only a compatible requester-owned Mac can claim it.
  UPDATE studio.studio_jobs SET run_after='infinity' WHERE id=job;
  INSERT INTO studio.studio_knowledge_answer_turns(location_id,request_id,app,actor,subject_id,topic_id,scope,question,job_id,discussion_id)
  VALUES(p_location,p_request,p_app,p_user,p_subject,p_topic,p_scope,q,job,discussion.id);
  INSERT INTO studio.studio_knowledge_agent_intakes(location_id,id,source_id,source_version,body_hash,job_id)
  VALUES(p_location,p_request,p_request,1,encode(sha256(convert_to(q,'UTF8')),'hex'),job);
  result:=jsonb_build_object('outcome','queued','jobId',job);
  INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result) VALUES(p_location,p_request,command,result);
  RETURN result;
END $$;


CREATE OR REPLACE FUNCTION studio.studio_ask_knowledge(p_location text,p_app text,p_user text,p_request uuid,p_subject uuid,p_topic uuid,p_question text,p_scope text)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  SELECT studio.studio_ask_knowledge(p_location,p_app,p_user,p_request,p_subject,p_topic,p_question,p_scope,NULL,1)
$$;

-- Pending quotes have no approved revision yet. Reopen only an exact quote from a known, accessible source.
CREATE FUNCTION studio.studio_knowledge_pending_quotes(
  p_location text,p_app text,p_actor text,p_subject uuid,p_receipt jsonb
) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE item jsonb; q text; u studio.studio_knowledge_paste_units; x studio.studio_knowledge_excerpts;
  s studio.studio_knowledge_subject_sources; r studio.studio_records; privileged boolean; result jsonb:='[]';
BEGIN
  SELECT role IN ('owner','admin') INTO privileged FROM studio.studio_location_members
    WHERE (location_id,location_app,clerk_user_id)=(p_location,p_app,p_actor) FOR SHARE;
  IF privileged IS NULL OR NOT coalesce(jsonb_typeof(p_receipt->'evidence')='array',false) THEN RETURN result; END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(p_receipt->'evidence') LIMIT 8 LOOP
    q:=item#>>'{citation,quote}';
    IF q IS NULL OR char_length(q) NOT BETWEEN 1 AND 1200 THEN CONTINUE; END IF;
    IF NOT privileged AND (item->>'visibility' IN ('restricted','private')
      OR item#>>'{citation,visibility}' IN ('restricted','private')
      OR p_receipt->>'visibility' IN ('restricted','private')) THEN CONTINUE; END IF;
    IF item ? 'excerptId' THEN
      SELECT * INTO x FROM studio.studio_knowledge_excerpts WHERE (location_id,subject_id,id)=(p_location,p_subject,(item->>'excerptId')::uuid) FOR SHARE;
      IF NOT FOUND OR x.content<>q THEN CONTINUE; END IF;
      SELECT * INTO s FROM studio.studio_knowledge_subject_sources WHERE (location_id,id)=(p_location,x.source_id) FOR SHARE;
      IF NOT FOUND THEN CONTINUE; END IF;
      SELECT * INTO r FROM studio.studio_records WHERE (location_id,id)=(p_location,s.library_record_id) FOR SHARE;
      IF s.library_record_id IS NOT NULL AND (NOT FOUND OR r.deleted_at IS NOT NULL) THEN CONTINUE; END IF;
      IF NOT privileged AND (s.visibility='restricted' OR x.meta->>'visibility' IN ('restricted','private')
        OR r.payload->>'visibility' IN ('restricted','private')) THEN CONTINUE; END IF;
    ELSE
      SELECT unit.* INTO u FROM studio.studio_knowledge_paste_units unit
      JOIN studio.studio_knowledge_paste_versions v ON (v.location_id,v.id)=(unit.location_id,unit.version_id)
      JOIN studio.studio_knowledge_paste_submissions p ON (p.location_id,p.id)=(v.location_id,v.submission_id)
      WHERE unit.location_id=p_location AND p.subject_id=p_subject AND unit.version_id::text=item#>>'{citation,sourceRevisionId}'
        AND unit.ordinal::text=item#>>'{citation,ordinal}' AND p.id::text=item#>>'{citation,submissionId}';
      IF NOT FOUND OR encode(sha256(u.body),'hex') IS DISTINCT FROM p_receipt->>'unitHash'
        OR substring(u.body FROM (item#>>'{citation,startByte}')::int+1
          FOR (item#>>'{citation,endByte}')::int-(item#>>'{citation,startByte}')::int) IS DISTINCT FROM convert_to(q,'UTF8') THEN CONTINUE; END IF;
    END IF;
    result:=result||jsonb_build_array(q);
  END LOOP;
  RETURN result;
END $$;

CREATE FUNCTION studio.studio_knowledge_answer_disputes(t studio.studio_knowledge_answer_turns,p_claims jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE c studio.studio_knowledge_changes; item studio.studio_knowledge_statement_evidence; saved jsonb; result jsonb:='[]'; quotes jsonb;
BEGIN
  FOR c IN SELECT ch.* FROM studio.studio_knowledge_changes ch
    WHERE ch.location_id=t.location_id AND ch.conflict AND ch.status='pending'
      AND EXISTS (SELECT FROM jsonb_array_elements(p_claims) claim
        JOIN studio.studio_knowledge_statements st ON (st.location_id,st.id)=(t.location_id,(claim->>'statementId')::uuid)
        WHERE (st.subject_id,st.head_revision)=(ch.subject_id,(claim->>'revision')::bigint)
          AND ch.receipt#>'{input,targetIds}' ? st.id::text
          AND ch.receipt#>'{input,baseVersions}'->st.id::text=claim->'revision')
    ORDER BY ch.created_at,ch.id LIMIT 20 LOOP
    quotes:=studio.studio_knowledge_pending_quotes(t.location_id,t.app,t.actor,c.subject_id,c.receipt);
    IF quotes<>'[]' THEN
      result:=result||jsonb_build_array(jsonb_build_object('id',c.id,'quotes',quotes));
    END IF;
  END LOOP;
  FOR item IN SELECT DISTINCT e.* FROM jsonb_array_elements(p_claims) claim
    JOIN studio.studio_knowledge_statement_evidence e ON (e.location_id,e.statement_id,e.revision_no)=
      (t.location_id,(claim->>'statementId')::uuid,(claim->>'revision')::bigint)
    WHERE e.relation='contradicts' ORDER BY e.evidence_id LIMIT 20 LOOP
    saved:=studio.studio_knowledge_resolve_evidence(t.location_id,t.app,t.actor,item.statement_id,item.revision_no,item.evidence_id);
    IF saved->>'status'='ok' THEN
      result:=result||jsonb_build_array(jsonb_build_object('id',item.evidence_id,'quotes',jsonb_build_array(saved->'quote'),
        'statementId',item.statement_id,'revision',item.revision_no));
    END IF;
  END LOOP;
  RETURN result;
END $$;

CREATE FUNCTION studio.studio_knowledge_discussion_context(t studio.studio_knowledge_answer_turns)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE c studio.studio_knowledge_changes; input jsonb; quotes jsonb; id uuid; claims jsonb; accepted jsonb:='[]';
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(t.location_id,t.app,t.actor,false);
  SELECT * INTO c FROM studio.studio_knowledge_changes
  WHERE (location_id,subject_id,studio_knowledge_changes.id)=(t.location_id,t.subject_id,t.discussion_id);
  IF NOT FOUND THEN RETURN NULL; END IF;
  quotes:=studio.studio_knowledge_pending_quotes(t.location_id,t.app,t.actor,c.subject_id,c.receipt);
  IF quotes='[]' OR jsonb_array_length(quotes)<>jsonb_array_length(c.receipt->'evidence') THEN RETURN NULL; END IF;
  input:=c.receipt->'input';
  FOR id IN SELECT value::uuid FROM jsonb_array_elements_text(input->'targetIds') LOOP
    claims:=studio.studio_knowledge_answer_options(t,id);
    IF claims='[]' THEN RETURN NULL; END IF;
    accepted:=accepted||claims;
  END LOOP;
  RETURN jsonb_build_object('proposal',input->>'text','operation',c.kind,'quotes',quotes,'accepted',accepted);
END $$;

-- Only leased completion calls this overload. No tool or application identity can submit a classified turn.
CREATE FUNCTION studio.studio_record_owner_statement(t studio.studio_knowledge_answer_turns,d jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  quote text:=d->>'quote'; statement text:=d->>'text'; target jsonb:=d->'target'; destination uuid;
  receipt uuid:=md5('knowledge-ask-decision:'||t.location_id||':'||t.request_id)::uuid;
  operation text:='add'; input jsonb; evidence jsonb; proposal jsonb; result jsonb; at_char int;
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(t.location_id,t.app,t.actor,false);
  PERFORM 1 FROM studio.studio_knowledge_decision_makers
    WHERE (location_id,app,clerk_user_id)=(t.location_id,t.app,t.actor) FOR SHARE;
  IF t.discussion_id IS NOT NULL OR NOT studio.studio_knowledge_is_decision_maker(t.location_id,t.app,t.actor) THEN
    RETURN jsonb_build_object('status','authority_required');
  END IF;
  IF NOT studio.studio_knowledge_v2_reader_enabled() THEN
    RETURN jsonb_build_object('status','unavailable');
  END IF;
  IF jsonb_typeof(d) IS DISTINCT FROM 'object' OR d-ARRAY['quote','text','levels','target','conflict']<>'{}' OR
    jsonb_typeof(d->'quote') IS DISTINCT FROM 'string' OR jsonb_typeof(d->'text') IS DISTINCT FROM 'string' OR
    coalesce(char_length(quote),0) NOT BETWEEN 1 AND 1200 OR coalesce(char_length(statement),0) NOT BETWEEN 1 AND 4000 OR
    jsonb_typeof(d->'conflict') IS DISTINCT FROM 'boolean' OR
    studio.studio_validate_revision_reading_levels(statement,d->'levels',ARRAY[receipt],true,ARRAY[receipt]) IS NULL THEN
    RAISE EXCEPTION 'Invalid owner decision' USING ERRCODE='KA004';
  END IF;
  at_char:=strpos(t.question,quote);
  IF at_char=0 OR strpos(substr(t.question,at_char+1),quote)>0 THEN
    RAISE EXCEPTION 'Decision must quote one exact passage of the saved user turn' USING ERRCODE='KA003';
  END IF;
  IF EXISTS (SELECT FROM studio.studio_knowledge_owner_decisions WHERE (location_id,turn_id)=(t.location_id,t.request_id)) THEN
    SELECT c.result INTO result FROM studio.studio_knowledge_changes c WHERE c.location_id=t.location_id AND c.idempotency_key=receipt::text;
    RETURN jsonb_build_object('receiptId',receipt,'status',coalesce(result->>'outcome','stale'));
  END IF;
  destination:=coalesce(t.topic_id,t.subject_id);
  IF target IS NOT NULL AND target<>'null' THEN
    IF NOT EXISTS (SELECT FROM jsonb_array_elements(studio.studio_knowledge_answer_options(t,(target->>'statementId')::uuid)) option
      WHERE option.value=target) THEN RETURN jsonb_build_object('status','stale'); END IF;
    SELECT topic_id INTO destination FROM studio.studio_knowledge_statements
    WHERE (location_id,id,subject_id)=(t.location_id,(target->>'statementId')::uuid,t.subject_id);
    IF NOT FOUND THEN RETURN jsonb_build_object('status','stale'); END IF;
    operation:='revise';
  ELSIF (d->>'conflict')::boolean THEN
    RAISE EXCEPTION 'A conflict needs its supported comparison target' USING ERRCODE='KA004';
  END IF;
  input:=jsonb_build_object('operation',operation,'text',statement,'levels',d->'levels','targetTopicId',destination,
    'conflict',d->'conflict','reason','Decision stated in Ask AI',
    'targetIds',CASE WHEN operation='add' THEN '[]'::jsonb ELSE jsonb_build_array(target->'statementId') END,
    'baseVersions',CASE WHEN operation='add' THEN '{}'::jsonb ELSE jsonb_build_object(target->>'statementId',target->'revision') END);
  evidence:=studio.studio_knowledge_attributed_evidence(t.location_id,t.subject_id,receipt,'owner_decision',quote,t.app,t.actor,t.created_at,
    jsonb_build_object('turnId',t.request_id,'conversationSubjectId',t.subject_id,'messageSha256',encode(sha256(convert_to(t.question,'UTF8')),'hex'),
      'messageStartByte',octet_length(left(t.question,at_char-1)),'messageEndByte',octet_length(left(t.question,at_char-1)) + octet_length(quote)));
  proposal:=jsonb_build_object('proposalId',receipt,'input',input,'evidence',jsonb_build_array(evidence));
  INSERT INTO studio.studio_knowledge_owner_decisions VALUES(t.location_id,t.request_id,receipt,t.subject_id,proposal);
  result:=studio.studio_knowledge_admit_proposal(t.location_id,t.app,t.actor,receipt,receipt);
  RETURN jsonb_build_object('receiptId',receipt,'status',result->>'outcome');
END $$;

ALTER FUNCTION studio.studio_knowledge_agent_tool(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)
  RENAME TO studio_knowledge_agent_tool_before_attributed_review;
CREATE FUNCTION studio.studio_knowledge_agent_tool(j studio.studio_jobs,i studio.studio_knowledge_agent_intakes,p_tool text,a jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE t studio.studio_knowledge_answer_turns;
BEGIN
  IF j.payload->>'answerVersion'='2' THEN
    SELECT * INTO STRICT t FROM studio.studio_knowledge_answer_turns WHERE (location_id,job_id)=(j.location_id,j.id);
    IF t.discussion_id IS NOT NULL THEN
      IF p_tool IS DISTINCT FROM 'read_section' OR a->>'id' IS DISTINCT FROM t.discussion_id::text THEN
        RAISE EXCEPTION 'Only the selected proposal is available' USING ERRCODE='KA004';
      END IF;
      RETURN coalesce(studio.studio_knowledge_discussion_context(t),'{}');
    END IF;
    j.payload:=j.payload||'{"answerVersion":1}';
  END IF;
  RETURN studio.studio_knowledge_agent_tool_before_attributed_review(j,i,p_tool,a);
END $$;

CREATE OR REPLACE FUNCTION studio.studio_complete_knowledge_agent(j studio.studio_jobs,p_intake studio.studio_knowledge_agent_intakes,p_result jsonb)
RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
DECLARE t studio.studio_knowledge_answer_turns; proposal jsonb:=p_result->'answer'; claim jsonb; outcome text; refs jsonb:='[]';
  contract text:=j.payload->>'answerVersion'; details jsonb:='{}'; decision_result jsonb; context jsonb; q jsonb; missing text; decision jsonb;
BEGIN
  IF coalesce(contract,'') NOT IN ('1','2') THEN
    IF j.payload->>'answerOnly'='true' AND j.payload->>'setup' IS DISTINCT FROM 'true' AND j.payload->>'learn' IS DISTINCT FROM 'true'
      AND p_intake.final_request->'proposalIds' IS DISTINCT FROM '[]'::jsonb THEN
      RAISE EXCEPTION 'Answer tools are read only' USING ERRCODE='KA004';
    END IF;
    RETURN studio.studio_complete_knowledge_agent_before_answers(j,p_intake,p_result);
  END IF;
  SELECT * INTO STRICT t FROM studio.studio_knowledge_answer_turns
    WHERE location_id=j.location_id AND job_id=j.id FOR UPDATE;
  PERFORM studio.studio_lock_knowledge_actor(t.location_id,t.app,t.actor,false);
  IF t.answer IS NOT NULL THEN RETURN true; END IF;
  IF NOT EXISTS (SELECT FROM jsonb_array_elements(j.route->'candidates') r
    WHERE r->>'kind'='device_'||(p_result->>'provider') AND coalesce(r->>'model','native-default')=p_result->>'model') THEN
    RAISE EXCEPTION 'Missing admitted native route' USING ERRCODE='KA007';
  END IF;
  IF contract='2' THEN
    IF p_result ? 'reply' OR j.created_by_clerk_user_id IS DISTINCT FROM t.actor
      OR j.payload->>'sourceRevisionId' IS DISTINCT FROM t.request_id::text
      OR proposal IS NULL OR jsonb_typeof(proposal) IS DISTINCT FROM 'object' OR
      proposal-ARRAY['outcome','claims','missing','decision','discussionQuotes']<>'{}' THEN
      RAISE EXCEPTION 'Invalid Ask AI receipt' USING ERRCODE='KA004';
    END IF;
    decision:=NULLIF(proposal->'decision','null'::jsonb);
    missing:=proposal->>'missing';
    IF missing IS NOT NULL AND (jsonb_typeof(proposal->'missing') IS DISTINCT FROM 'string' OR
      coalesce(char_length(missing),0) NOT BETWEEN 1 AND 240 OR btrim(missing)='' OR
      strpos(t.question,missing)=0 OR proposal->>'outcome' IS DISTINCT FROM 'uncertain') THEN
      RAISE EXCEPTION 'Missing part must be an exact part of the question' USING ERRCODE='KA004';
    END IF;
    IF decision IS NOT NULL AND (t.discussion_id IS NOT NULL OR proposal->>'outcome' IS DISTINCT FROM 'unknown'
      OR proposal->'claims' IS DISTINCT FROM '[]') THEN
      RAISE EXCEPTION 'Decision receipt cannot be an answer or discussion' USING ERRCODE='KA004';
    END IF;
    IF t.discussion_id IS NOT NULL THEN
      context:=studio.studio_knowledge_discussion_context(t);
      IF proposal->'discussionQuotes' IS NULL OR jsonb_typeof(proposal->'discussionQuotes') IS DISTINCT FROM 'array'
        OR jsonb_array_length(proposal->'discussionQuotes')>6 THEN
        RAISE EXCEPTION 'Invalid proposal evidence selection' USING ERRCODE='KA004';
      END IF;
      FOR q IN SELECT value FROM jsonb_array_elements(proposal->'discussionQuotes') LOOP
        IF NOT coalesce((context->'quotes') @> jsonb_build_array(q),false) THEN
          RAISE EXCEPTION 'Discussion quote is unavailable' USING ERRCODE='KA003';
        END IF;
      END LOOP;
      IF EXISTS (SELECT FROM jsonb_array_elements(proposal->'claims') AS selected(value)
        WHERE NOT coalesce((context->'accepted') @> jsonb_build_array(selected.value),false)) THEN
        RAISE EXCEPTION 'Discussion claims must come from the selected proposal' USING ERRCODE='KA003';
      END IF;
      details:=jsonb_build_object('discussionQuotes',proposal->'discussionQuotes');
    ELSIF proposal ? 'discussionQuotes' THEN
      RAISE EXCEPTION 'No proposal discussion is attached' USING ERRCODE='KA004';
    END IF;
    details:=details||jsonb_build_object('contract',2,'missing',missing);
    proposal:=proposal-ARRAY['missing','decision','discussionQuotes'];
  END IF;
  outcome:=proposal->>'outcome';
  IF jsonb_typeof(proposal) IS DISTINCT FROM 'object' OR (proposal-'outcome'-'claims')<>'{}'::jsonb
    OR outcome IS NULL OR outcome NOT IN ('known','uncertain','unknown') OR jsonb_typeof(proposal->'claims') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid answer receipt' USING ERRCODE='KA004';
  END IF;
  IF jsonb_array_length(proposal->'claims')>6 OR (outcome='unknown' AND proposal->'claims'<>'[]')
    OR (outcome='known' AND proposal->'claims'='[]' AND coalesce(details->'discussionQuotes','[]')='[]') THEN
    RAISE EXCEPTION 'Invalid answer coverage' USING ERRCODE='KA004';
  END IF;
  FOR claim IN SELECT value FROM jsonb_array_elements(proposal->'claims') LOOP
    IF NOT EXISTS (SELECT FROM jsonb_array_elements(
        studio.studio_knowledge_answer_options(t,(claim->>'statementId')::uuid)) supported WHERE supported.value=claim) THEN
      RAISE EXCEPTION 'Claim does not match available supporting evidence' USING ERRCODE='KA003';
    END IF;
    IF refs @> jsonb_build_array(claim-'text') THEN RAISE EXCEPTION 'Duplicate claim citation' USING ERRCODE='KA004'; END IF;
    refs:=refs||jsonb_build_array(claim-'text');

  END LOOP;
  IF decision IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||t.location_id,0));
    decision_result:=studio.studio_record_owner_statement(t,decision);
    details:=details||jsonb_build_object('decision',decision_result);
    INSERT INTO studio.studio_knowledge_change_notices(location_id,job_id,subject_id,receipt_id,app,actor,added,updated,linked,pending)
    SELECT t.location_id,j.id,t.subject_id,c.idempotency_key::uuid,t.app,t.actor,
      (c.status='applied' AND c.kind='add')::int,(c.status='applied' AND c.kind='revise')::int,0,(c.status='pending')::int
    FROM studio.studio_knowledge_changes c
    WHERE c.location_id=t.location_id AND c.idempotency_key=decision_result->>'receiptId' AND c.status IN ('applied','pending')
    ON CONFLICT (location_id,job_id) DO NOTHING;
  END IF;
  IF NOT studio.studio_complete_job(j.id,j.lease_owner,j.lease_token,p_result-'capability'-'answer'-'reply'
    ||jsonb_build_object('answerOutcome',outcome)) THEN
    RAISE EXCEPTION 'Lease expired before finalization' USING ERRCODE='KA008';
  END IF;
  UPDATE studio.studio_knowledge_answer_turns SET answer=jsonb_build_object('outcome',outcome,'claims',refs)||details
    WHERE (location_id,request_id)=(t.location_id,t.request_id);
  UPDATE studio.studio_knowledge_agent_intakes SET capability=NULL,capability_expires_at=NULL
    WHERE (location_id,id)=(t.location_id,t.request_id);
  RETURN true;
END $$;


CREATE OR REPLACE FUNCTION studio.studio_present_knowledge_answer(t studio.studio_knowledge_answer_turns,p_status text)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE ref jsonb; saved jsonb; claims jsonb:='[]'; hidden boolean:=false; outcome text:=t.answer->>'outcome';
  disputes jsonb:='[]'; discussion uuid; context jsonb; quotes jsonb:='[]'; missing text:=t.answer->>'missing';
BEGIN
  IF t.answer IS NOT NULL THEN
    FOR ref IN SELECT value FROM jsonb_array_elements(t.answer->'claims') LOOP
      saved:=studio.studio_knowledge_resolve_evidence(t.location_id,t.app,t.actor,(ref->>'statementId')::uuid,
        (ref->>'revision')::bigint,(ref->>'evidenceId')::uuid);
      IF saved->>'status'='ok'
        AND studio.studio_knowledge_answer_scope(t,(saved->>'subjectId')::uuid,(saved->>'topicId')::uuid) THEN
        claims:=claims||jsonb_build_array(ref||jsonb_build_object('text',saved->>'quote'));
      ELSE
        hidden:=true;
      END IF;
    END LOOP;
    IF hidden THEN outcome:=CASE WHEN claims='[]' THEN 'unknown' ELSE 'uncertain' END; END IF;
  END IF;
  IF claims<>'[]' AND t.discussion_id IS NULL THEN
    disputes:=studio.studio_knowledge_answer_disputes(t,claims);
    IF disputes<>'[]' THEN outcome:='uncertain'; END IF;
  END IF;
  IF t.discussion_id IS NOT NULL THEN
    SELECT idempotency_key::uuid INTO discussion FROM studio.studio_knowledge_changes
      WHERE (location_id,id)=(t.location_id,t.discussion_id);
    context:=studio.studio_knowledge_discussion_context(t);
    IF context IS NULL THEN
      claims:='[]'; missing:=NULL;
      IF t.answer IS NOT NULL THEN outcome:='unknown'; END IF;
    END IF;
    FOR ref IN SELECT value FROM jsonb_array_elements(t.answer->'discussionQuotes') LOOP
      IF (context->'quotes') @> jsonb_build_array(ref) THEN quotes:=quotes||jsonb_build_array(ref); END IF;
    END LOOP;
  END IF;
  RETURN jsonb_build_object('id',t.request_id,'question',t.question,'scope',t.scope,'topicId',t.topic_id,
    'scopeLabel',CASE WHEN t.scope='all' THEN 'All subjects'
      ELSE (SELECT string_agg(node->>'name',' › ' ORDER BY ordinality)
        FROM jsonb_array_elements(studio.studio_knowledge_agent_path(t.location_id,t.subject_id,coalesce(t.topic_id,t.subject_id)))
          WITH ORDINALITY AS path(node,ordinality)) END,
    'status',CASE WHEN p_status IN ('queued','running') THEN p_status WHEN t.answer IS NOT NULL THEN 'done' ELSE 'failed' END,
    'outcome',CASE WHEN t.answer ? 'decision' THEN NULL ELSE outcome END,'claims',claims,
    'decision',t.answer->'decision','missing',CASE WHEN outcome='uncertain' THEN missing END,'disputes',disputes,
    'discussionId',discussion,'discussionQuotes',quotes);
END $$;


DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_knowledge_agent_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
  patched:=replace(def,$old$payload->>'answerVersion'='1' AND payload->>'answerApp'=d.app AND d.report->>'knowledgeAgentAnswerVersion'='1'$old$,
    $new$payload->>'answerVersion' IN ('1','2') AND payload->>'answerApp'=d.app
      AND (payload->>'answerVersion'=d.report->>'knowledgeAgentAnswerVersion'
        OR payload->>'answerVersion'='1' AND d.report->>'knowledgeAgentAnswerVersion'='2')$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing versioned Ask AI lease selector'; END IF;
  def:=patched;
  patched:=replace(def,$old$'answerScope',(SELECT t.scope FROM studio.studio_knowledge_answer_turns t WHERE t.job_id=j.id),$old$,
    $new$'answerScope',(SELECT t.scope FROM studio.studio_knowledge_answer_turns t WHERE t.job_id=j.id),
      'discussionId',(SELECT t.discussion_id FROM studio.studio_knowledge_answer_turns t WHERE t.job_id=j.id),$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing proposal discussion lease context'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_priority_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
  patched:=replace(def,$old$d.report->>'knowledgeAgentAnswerVersion'='1'
        and j.kind='studio.knowledge_agent' and j.payload->>'answerVersion'='1'$old$,
    $new$(j.payload->>'answerVersion'=d.report->>'knowledgeAgentAnswerVersion'
        or j.payload->>'answerVersion'='1' and d.report->>'knowledgeAgentAnswerVersion'='2')
        and j.kind='studio.knowledge_agent' and j.payload->>'answerVersion' IN ('1','2')$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing priority Ask AI lease selector'; END IF;
  EXECUTE patched;
END $migration$;

REVOKE ALL ON FUNCTION studio.studio_ask_knowledge(text,text,text,uuid,uuid,uuid,text,text,uuid,integer),
  studio.studio_knowledge_pending_quotes(text,text,text,uuid,jsonb),
  studio.studio_knowledge_answer_disputes(studio.studio_knowledge_answer_turns,jsonb),
  studio.studio_knowledge_discussion_context(studio.studio_knowledge_answer_turns),
  studio.studio_record_owner_statement(studio.studio_knowledge_answer_turns,jsonb),
  studio.studio_knowledge_agent_tool(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)
FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_ask_knowledge(text,text,text,uuid,uuid,uuid,text,text,uuid,integer) TO service_role;

CREATE FUNCTION studio.studio_read_knowledge_answers(
  p_location text,p_app text,p_user text,p_subject uuid,p_turn uuid,p_discussion uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE entry record; turns jsonb:='[]';
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,false);
  FOR entry IN SELECT recent.turn,j.status FROM (
    SELECT t AS turn,t.job_id,t.created_at,t.request_id FROM studio.studio_knowledge_answer_turns t
    LEFT JOIN studio.studio_knowledge_changes c ON (c.location_id,c.id)=(t.location_id,t.discussion_id)
    WHERE (t.location_id,t.app,t.actor,t.subject_id)=(p_location,p_app,p_user,p_subject)
      AND (p_discussion IS NULL AND t.discussion_id IS NULL OR c.idempotency_key=p_discussion::text)
    ORDER BY coalesce(t.request_id=p_turn,false) DESC,t.created_at DESC,t.request_id DESC LIMIT 50
  ) recent JOIN studio.studio_jobs j ON j.id=recent.job_id ORDER BY recent.created_at,recent.request_id LOOP
    turns:=turns||jsonb_build_array(studio.studio_present_knowledge_answer(entry.turn,entry.status));
  END LOOP;
  RETURN turns;
END $$;
REVOKE ALL ON FUNCTION studio.studio_read_knowledge_answers(text,text,text,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_read_knowledge_answers(text,text,text,uuid,uuid,uuid) TO service_role;

-- A citation can link to the originating conversation for its own author. Other readers receive the saved quote.
DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_knowledge_resolve_evidence(text,text,text,uuid,bigint,uuid)'::regprocedure);
  patched:=replace(def,$old$  RETURN studio.studio_knowledge_resolve_evidence_before_visibility(p_location,p_app,p_user,p_statement,p_revision,p_evidence);$old$,
    $new$  RETURN studio.studio_knowledge_resolve_evidence_before_visibility(p_location,p_app,p_user,p_statement,p_revision,p_evidence)
    ||CASE WHEN e.snapshot->>'origin'='owner_decision' AND e.actor_app=p_app AND e.actor_clerk_user_id=p_user THEN
      jsonb_build_object('conversationTurnId',e.payload->>'turnId') ELSE '{}' END;$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing saved conversation citation link'; END IF;
  EXECUTE patched;
END $migration$;

-- Allow the app to render pending quotes through the same access fence used by Ask AI.
CREATE FUNCTION studio.studio_read_knowledge_pending_quotes(p_location text,p_app text,p_user text,p_subject uuid,p_receipt uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE proposal jsonb;
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,false);
  SELECT receipt INTO proposal FROM studio.studio_knowledge_changes
  WHERE location_id=p_location AND subject_id=p_subject AND idempotency_key=p_receipt::text AND status IN ('pending','dismissed');
  RETURN studio.studio_knowledge_pending_quotes(p_location,p_app,p_user,p_subject,proposal);
END $$;
REVOKE ALL ON FUNCTION studio.studio_read_knowledge_pending_quotes(text,text,text,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_read_knowledge_pending_quotes(text,text,text,uuid,uuid) TO service_role;
