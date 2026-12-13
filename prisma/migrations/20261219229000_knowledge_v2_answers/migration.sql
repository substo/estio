-- Save the source binding separately from the excerpt so a historical citation still checks current source access.
ALTER TABLE studio.studio_knowledge_subject_sources
  ADD COLUMN visibility text NOT NULL DEFAULT 'location' CHECK (visibility IN ('location','restricted'));
ALTER TABLE studio.studio_knowledge_citation_snapshots ADD COLUMN source_binding_id uuid;

ALTER TABLE studio.studio_knowledge_citation_snapshots DISABLE TRIGGER studio_seal_knowledge_citation_snapshots;
UPDATE studio.studio_knowledge_citation_snapshots s SET source_binding_id=x.source_id
FROM studio.studio_knowledge_statement_evidence e JOIN studio.studio_knowledge_excerpts x
  ON (x.location_id,x.id)=(e.location_id,e.excerpt_id)
WHERE (s.location_id,s.statement_id,s.revision_no,s.evidence_id)=(e.location_id,e.statement_id,e.revision_no,e.evidence_id);
ALTER TABLE studio.studio_knowledge_citation_snapshots ENABLE TRIGGER studio_seal_knowledge_citation_snapshots;

CREATE FUNCTION studio.studio_bind_knowledge_citation_source() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  SELECT x.source_id INTO NEW.source_binding_id
  FROM studio.studio_knowledge_statement_evidence e JOIN studio.studio_knowledge_excerpts x
    ON (x.location_id,x.id)=(e.location_id,e.excerpt_id)
  WHERE (e.location_id,e.statement_id,e.revision_no,e.evidence_id)=(NEW.location_id,NEW.statement_id,NEW.revision_no,NEW.evidence_id);
  RETURN NEW;
END $$;
CREATE TRIGGER studio_bind_knowledge_citation_source BEFORE INSERT ON studio.studio_knowledge_citation_snapshots
FOR EACH ROW EXECUTE FUNCTION studio.studio_bind_knowledge_citation_source();

ALTER FUNCTION studio.studio_knowledge_resolve_evidence(text,text,text,uuid,bigint,uuid)
  RENAME TO studio_knowledge_resolve_evidence_before_visibility;
REVOKE ALL ON FUNCTION studio.studio_knowledge_resolve_evidence_before_visibility(text,text,text,uuid,bigint,uuid) FROM service_role;

CREATE FUNCTION studio.studio_knowledge_resolve_evidence(p_location text,p_app text,p_user text,p_statement uuid,p_revision bigint,p_evidence uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE e studio.studio_knowledge_statement_evidence; st studio.studio_knowledge_statements;
  src studio.studio_knowledge_subject_sources; x studio.studio_knowledge_excerpts; r studio.studio_records;
  binding uuid; role text; restricted boolean;
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,false);
  SELECT * INTO e FROM studio.studio_knowledge_statement_evidence
    WHERE (location_id,statement_id,revision_no,evidence_id)=(p_location,p_statement,p_revision,p_evidence);
  IF NOT FOUND THEN RETURN '{"status":"unavailable"}'; END IF;
  SELECT * INTO st FROM studio.studio_knowledge_statements WHERE (location_id,id)=(p_location,p_statement) FOR SHARE;
  IF NOT EXISTS (SELECT FROM studio.studio_knowledge_statement_revisions rev
    WHERE (rev.location_id,rev.statement_id,rev.revision_no)=(p_location,p_statement,p_revision)
      AND rev.original_status IN ('approved','superseded')) THEN RETURN '{"status":"unavailable"}'; END IF;
  SELECT * INTO x FROM studio.studio_knowledge_excerpts WHERE (location_id,id)=(p_location,e.excerpt_id) FOR SHARE;
  SELECT source_binding_id INTO binding FROM studio.studio_knowledge_citation_snapshots
    WHERE (location_id,statement_id,revision_no,evidence_id)=(p_location,p_statement,p_revision,p_evidence);
  SELECT * INTO src FROM studio.studio_knowledge_subject_sources WHERE (location_id,id)=(p_location,coalesce(x.source_id,binding)) FOR SHARE;
  SELECT * INTO r FROM studio.studio_records WHERE (location_id,id)=(p_location,coalesce(src.library_record_id,e.source_id)) FOR SHARE;
  restricted:=src.visibility='restricted' OR st.payload->>'visibility' IN ('restricted','private')
    OR e.payload->>'visibility' IN ('restricted','private') OR e.snapshot->>'visibility' IN ('restricted','private')
    OR x.meta->>'visibility' IN ('restricted','private') OR r.payload->>'visibility' IN ('restricted','private');
  IF restricted THEN
    SELECT m.role INTO role FROM studio.studio_location_members m
    WHERE (m.location_id,m.location_app,m.clerk_user_id)=(p_location,p_app,p_user);
    IF role NOT IN ('owner','admin') THEN RETURN '{"status":"unavailable"}'; END IF;
  END IF;
  RETURN studio.studio_knowledge_resolve_evidence_before_visibility(p_location,p_app,p_user,p_statement,p_revision,p_evidence);
END $$;

CREATE TABLE studio.studio_knowledge_answer_turns (
  location_id text NOT NULL REFERENCES public."Location"(id),
  request_id uuid NOT NULL,
  app text NOT NULL CHECK (app IN ('estio','substo')),
  actor text NOT NULL,
  subject_id uuid NOT NULL,
  topic_id uuid,
  scope text NOT NULL CHECK (scope IN ('topic','subject','all')),
  question text NOT NULL CHECK (char_length(question) BETWEEN 1 AND 2000),
  job_id uuid NOT NULL UNIQUE REFERENCES studio.studio_jobs(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  answer jsonb,
  PRIMARY KEY (location_id,request_id),
  CHECK ((scope='topic')=(topic_id IS NOT NULL))
);
CREATE INDEX studio_knowledge_answer_history
  ON studio.studio_knowledge_answer_turns(location_id,app,actor,subject_id,created_at DESC,request_id DESC);
ALTER TABLE studio.studio_knowledge_answer_turns ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION studio.studio_ask_knowledge(p_location text,p_app text,p_user text,p_request uuid,p_subject uuid,p_topic uuid,p_question text,p_scope text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE q text:=btrim(p_question); job uuid; command jsonb; result jsonb;
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,false);
  IF q IS NULL OR char_length(q) NOT BETWEEN 1 AND 2000 OR q ~ '[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]'
    OR p_scope IS NULL OR p_scope NOT IN ('topic','subject','all') OR (p_scope='topic')<>(p_topic IS NOT NULL) THEN
    RAISE EXCEPTION 'Invalid question or scope' USING ERRCODE='22023';
  END IF;
  command:=jsonb_build_object('actor',p_user,'app',p_app,'action','knowledge.answer','subject',p_subject,'topic',p_topic,'scope',p_scope,'question',q);
  result:=studio.studio_knowledge_request_replay(p_location,p_request,command);
  IF result IS NOT NULL THEN RETURN result||'{"reused":true}'; END IF;
  IF studio.studio_knowledge_agent_path(p_location,p_subject,coalesce(p_topic,p_subject)) IS NULL THEN
    RAISE EXCEPTION 'Subject or topic unavailable' USING ERRCODE='P0002';
  END IF;
  IF NOT EXISTS (SELECT FROM studio.studio_knowledge_agent_locations WHERE location_id=p_location) THEN
    RETURN '{"outcome":"unavailable"}';
  END IF;
  job:=(studio.studio_enqueue_job(p_location,'studio.knowledge_agent',jsonb_build_object(
    'subjectId',p_subject,'topicId',coalesce(p_topic,p_subject),'sourceRevisionId',p_request,'answerOnly',true,
    'answerVersion',1,'answerApp',p_app,'promptVersion','studio.knowledge-agent.v1'),'knowledge-agent:'||p_request,p_user,1)).id;
  -- An offline question stays queued. Only a compatible requester-owned Mac can claim it.
  UPDATE studio.studio_jobs SET run_after='infinity' WHERE id=job;
  INSERT INTO studio.studio_knowledge_answer_turns(location_id,request_id,app,actor,subject_id,topic_id,scope,question,job_id)
  VALUES(p_location,p_request,p_app,p_user,p_subject,p_topic,p_scope,q,job);
  INSERT INTO studio.studio_knowledge_agent_intakes(location_id,id,source_id,source_version,body_hash,job_id)
  VALUES(p_location,p_request,p_request,1,encode(sha256(convert_to(q,'UTF8')),'hex'),job);
  result:=jsonb_build_object('outcome','queued','jobId',job);
  INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result) VALUES(p_location,p_request,command,result);
  RETURN result;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_ask_knowledge(p_location text,p_app text,p_user text,p_request uuid,p_subject uuid,p_topic uuid,p_question text)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  SELECT studio.studio_ask_knowledge(p_location,p_app,p_user,p_request,p_subject,p_topic,p_question,
    CASE WHEN p_topic IS NULL THEN 'subject' ELSE 'topic' END)
$$;

CREATE FUNCTION studio.studio_knowledge_answer_scope(t studio.studio_knowledge_answer_turns,p_subject uuid,p_topic uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
  WITH RECURSIVE branch AS (
    SELECT id FROM studio.studio_knowledge_topics WHERE (location_id,subject_id,id)=(t.location_id,t.subject_id,t.topic_id)
    UNION ALL SELECT n.id FROM studio.studio_knowledge_topics n JOIN branch b ON b.id=n.parent_id
      WHERE (n.location_id,n.subject_id)=(t.location_id,t.subject_id)
  )
  SELECT p_subject IS NOT NULL AND (t.scope='all' OR t.subject_id=p_subject AND (t.scope='subject' OR EXISTS (SELECT FROM branch WHERE id=p_topic)))
$$;

-- Only these excerpts may become answer claims. Each published claim is the exact supporting quote.
-- A model cannot add wording, change a number, splice a passage or attach another quote to the tuple.
CREATE FUNCTION studio.studio_knowledge_answer_options(t studio.studio_knowledge_answer_turns,p_statement uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE st studio.studio_knowledge_statements; e uuid; saved jsonb; options jsonb:='[]';
BEGIN
  SELECT * INTO st FROM studio.studio_knowledge_statements
    WHERE (location_id,id)=(t.location_id,p_statement) AND status='approved' AND superseded_by IS NULL FOR SHARE;
  IF NOT FOUND OR NOT studio.studio_knowledge_answer_scope(t,st.subject_id,st.topic_id)
    OR NOT studio.studio_knowledge_code_current(t.location_id,st.id) THEN RETURN options; END IF;
  FOR e IN SELECT evidence_id FROM studio.studio_knowledge_statement_evidence
    WHERE (location_id,statement_id,revision_no)=(st.location_id,st.id,st.head_revision)
    ORDER BY evidence_id LIMIT 12 LOOP
    saved:=studio.studio_knowledge_resolve_evidence(t.location_id,t.app,t.actor,st.id,st.head_revision,e);
    IF saved->>'status'='ok' AND char_length(saved->>'quote') BETWEEN 1 AND 1200
      AND ((saved->>'relation'='supports' AND saved->>'positionStatus' IN ('verified_native','verified_text'))
        OR saved->>'relation' IN ('supports','unspecified') AND saved->>'quote'=saved->>'statementText') THEN
      options:=options||jsonb_build_array(jsonb_build_object('statementId',st.id,'revision',st.head_revision,'evidenceId',e,'text',saved->>'quote'));
    END IF;
  END LOOP;
  RETURN options;
END $$;

ALTER FUNCTION studio.studio_knowledge_agent_tool(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)
  RENAME TO studio_knowledge_agent_tool_before_answers;

CREATE FUNCTION studio.studio_knowledge_agent_tool(j studio.studio_jobs,i studio.studio_knowledge_agent_intakes,p_tool text,a jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE t studio.studio_knowledge_answer_turns; root uuid; items jsonb; options jsonb; hit record; found_items jsonb:='[]'; query_vector jsonb; d studio.studio_devices;
BEGIN
  IF j.payload->>'answerVersion' IS DISTINCT FROM '1' THEN
    -- Earlier plain questions may finish, but cannot stage or apply a Knowledge change.
    IF j.payload->>'answerOnly'='true' AND j.payload->>'setup' IS DISTINCT FROM 'true' AND j.payload->>'learn' IS DISTINCT FROM 'true'
      AND (p_tool IS NULL OR p_tool NOT IN ('list_outline','search_knowledge','read_section','read_source_chunk','complete_intake')
        OR p_tool='complete_intake' AND a->'proposalIds' IS DISTINCT FROM '[]'::jsonb) THEN
      RAISE EXCEPTION 'Answer tools are read only' USING ERRCODE='KA004';
    END IF;
    RETURN studio.studio_knowledge_agent_tool_before_answers(j,i,p_tool,a);
  END IF;
  SELECT * INTO STRICT t FROM studio.studio_knowledge_answer_turns WHERE location_id=j.location_id AND job_id=j.id;
  IF p_tool='read_section' THEN
    options:=studio.studio_knowledge_answer_options(t,(a->>'id')::uuid);
    IF options='[]' THEN RAISE EXCEPTION 'No supported passages in scope' USING ERRCODE='KA001'; END IF;
    RETURN jsonb_build_object('claims',options);
  END IF;
  IF p_tool IS DISTINCT FROM 'search_knowledge' OR a ?| ARRAY['rootId','asOf','cursor','relatedTo','includeDescendants'] THEN
    RAISE EXCEPTION 'Only scoped Knowledge reads are available' USING ERRCODE='KA004';
  END IF;
  IF a ? '_queryEmbedding' THEN
    SELECT * INTO d FROM studio.studio_devices WHERE id=j.device_id AND location_id=j.location_id AND created_by=t.actor;
    IF FOUND THEN d:=studio.studio_knowledge_embedding_device(d.token_hash,d.app,d.created_by); END IF;
    IF d.id IS NOT NULL THEN query_vector:=a->'_queryEmbedding'; END IF;
  END IF;
  FOR root IN SELECT id FROM studio.studio_knowledge_topics
    WHERE location_id=t.location_id AND id=subject_id AND (t.scope='all' OR id=t.subject_id) ORDER BY id LOOP
    items:=studio.studio_search_knowledge_hybrid(t.location_id,root,
      (a-'_queryEmbedding')||jsonb_build_object('rootId',coalesce(t.topic_id,root)),query_vector)->'items';
    FOR hit IN SELECT * FROM jsonb_array_elements(items) WITH ORDINALITY LOOP
      options:=studio.studio_knowledge_answer_options(t,(hit.value->>'id')::uuid);
      IF options<>'[]' THEN
        found_items:=found_items||jsonb_build_array(jsonb_build_object('id',hit.value->'id','snippet',options#>>'{0,text}','rank',hit.ordinality));
      END IF;
    END LOOP;
  END LOOP;
  RETURN jsonb_build_object('items',coalesce((
    SELECT jsonb_agg(ranked.value-'rank' ORDER BY ranked.rank,ranked.ordinality) FROM (
      SELECT h.value, (h.value->>'rank')::int AS rank,h.ordinality
      FROM jsonb_array_elements(found_items) WITH ORDINALITY AS h(value,ordinality)
      ORDER BY rank,h.ordinality LIMIT 24
    ) ranked
  ),'[]'));
END $$;

ALTER FUNCTION studio.studio_complete_knowledge_agent(studio.studio_jobs,studio.studio_knowledge_agent_intakes,jsonb)
  RENAME TO studio_complete_knowledge_agent_before_answers;

CREATE FUNCTION studio.studio_complete_knowledge_agent(j studio.studio_jobs,p_intake studio.studio_knowledge_agent_intakes,p_result jsonb)
RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
DECLARE t studio.studio_knowledge_answer_turns; proposal jsonb:=p_result->'answer'; claim jsonb; outcome text; refs jsonb:='[]';
BEGIN
  IF j.payload->>'answerVersion' IS DISTINCT FROM '1' THEN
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
  outcome:=proposal->>'outcome';
  IF jsonb_typeof(proposal) IS DISTINCT FROM 'object' OR (proposal-'outcome'-'claims')<>'{}'::jsonb
    OR outcome IS NULL OR outcome NOT IN ('known','uncertain','unknown') OR jsonb_typeof(proposal->'claims') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid answer receipt' USING ERRCODE='KA004';
  END IF;
  IF jsonb_array_length(proposal->'claims')>6 OR (outcome='unknown' AND proposal->'claims'<>'[]')
    OR (outcome='known' AND proposal->'claims'='[]') THEN
    RAISE EXCEPTION 'Invalid answer coverage' USING ERRCODE='KA004';
  END IF;
  FOR claim IN SELECT value FROM jsonb_array_elements(proposal->'claims') LOOP
    IF NOT EXISTS (SELECT FROM jsonb_array_elements(
        studio.studio_knowledge_answer_options(t,(claim->>'statementId')::uuid)) supported WHERE supported.value=claim) THEN
      RAISE EXCEPTION 'Claim does not match available supporting evidence' USING ERRCODE='KA003';
    END IF;
    IF refs @> jsonb_build_array(claim-'text') THEN RAISE EXCEPTION 'Duplicate claim citation' USING ERRCODE='KA004'; END IF;
    refs:=refs||jsonb_build_array(claim-'text');
    IF EXISTS (SELECT FROM studio.studio_knowledge_changes c
      WHERE c.location_id=t.location_id AND c.conflict AND c.status='pending'
        AND c.receipt#>'{input,targetIds}' ? (claim->>'statementId'))
      OR EXISTS (SELECT FROM studio.studio_knowledge_statement_evidence e
      WHERE (e.location_id,e.statement_id,e.revision_no)=(t.location_id,(claim->>'statementId')::uuid,(claim->>'revision')::bigint)
        AND e.relation='contradicts'
        AND studio.studio_knowledge_resolve_evidence(t.location_id,t.app,t.actor,e.statement_id,e.revision_no,e.evidence_id)->>'status'='ok') THEN
      outcome:='uncertain';
    END IF;
  END LOOP;
  IF NOT studio.studio_complete_job(j.id,j.lease_owner,j.lease_token,p_result-'capability'-'answer'-'reply'
    ||jsonb_build_object('answerOutcome',outcome)) THEN
    RAISE EXCEPTION 'Lease expired before finalization' USING ERRCODE='KA008';
  END IF;
  UPDATE studio.studio_knowledge_answer_turns SET answer=jsonb_build_object('outcome',outcome,'claims',refs)
    WHERE (location_id,request_id)=(t.location_id,t.request_id);
  UPDATE studio.studio_knowledge_agent_intakes SET capability=NULL,capability_expires_at=NULL
    WHERE (location_id,id)=(t.location_id,t.request_id);
  RETURN true;
END $$;

CREATE FUNCTION studio.studio_present_knowledge_answer(t studio.studio_knowledge_answer_turns,p_status text)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE ref jsonb; saved jsonb; claims jsonb:='[]'; hidden boolean:=false; outcome text:=t.answer->>'outcome';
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
  RETURN jsonb_build_object('id',t.request_id,'question',t.question,'scope',t.scope,'topicId',t.topic_id,
    'scopeLabel',CASE WHEN t.scope='all' THEN 'All subjects'
      ELSE (SELECT string_agg(node->>'name',' › ' ORDER BY ordinality)
        FROM jsonb_array_elements(studio.studio_knowledge_agent_path(t.location_id,t.subject_id,coalesce(t.topic_id,t.subject_id)))
          WITH ORDINALITY AS path(node,ordinality)) END,
    'status',CASE WHEN p_status IN ('queued','running') THEN p_status WHEN t.answer IS NOT NULL THEN 'done' ELSE 'failed' END,
    'outcome',outcome,'claims',claims);
END $$;

ALTER FUNCTION studio.studio_read_knowledge_answer(text,text,text,uuid) RENAME TO studio_read_knowledge_answer_before_turns;
REVOKE ALL ON FUNCTION studio.studio_read_knowledge_answer_before_turns(text,text,text,uuid) FROM service_role;

CREATE FUNCTION studio.studio_read_knowledge_answer(p_location text,p_app text,p_user text,p_job uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE t studio.studio_knowledge_answer_turns; state text;
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,false);
  SELECT * INTO t FROM studio.studio_knowledge_answer_turns
    WHERE (location_id,app,actor,job_id)=(p_location,p_app,p_user,p_job);
  IF FOUND THEN
    SELECT status INTO state FROM studio.studio_jobs WHERE id=p_job;
    RETURN studio.studio_present_knowledge_answer(t,state);
  END IF;
  IF EXISTS (SELECT FROM studio.studio_jobs WHERE id=p_job AND location_id=p_location AND created_by_clerk_user_id=p_user
    AND payload->>'learn'='true') THEN
    RETURN studio.studio_read_knowledge_answer_before_turns(p_location,p_app,p_user,p_job);
  END IF;
  RAISE EXCEPTION 'Answer unavailable' USING ERRCODE='P0002';
END $$;

CREATE FUNCTION studio.studio_read_knowledge_answers(p_location text,p_app text,p_user text,p_subject uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE entry record; turns jsonb:='[]';
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,false);
  FOR entry IN SELECT recent.turn,j.status FROM (
    SELECT t AS turn,t.job_id,t.created_at,t.request_id FROM studio.studio_knowledge_answer_turns t
    WHERE (t.location_id,t.app,t.actor,t.subject_id)=(p_location,p_app,p_user,p_subject)
    ORDER BY t.created_at DESC,t.request_id DESC LIMIT 50
  ) recent JOIN studio.studio_jobs j ON j.id=recent.job_id ORDER BY recent.created_at,recent.request_id LOOP
    turns:=turns||jsonb_build_array(studio.studio_present_knowledge_answer(entry.turn,entry.status));
  END LOOP;
  RETURN turns;
END $$;

-- Extend the existing leased Knowledge queue. Parked answers follow the same route admission as parked setup.
DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_knowledge_agent_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
  patched:=replace(def,$old$device_id=d.id AND NOT payload ? 'setupOutlineVersion'$old$,
    $new$device_id=d.id AND NOT payload ? 'setupOutlineVersion' AND NOT payload ? 'answerVersion'
      OR payload->>'answerVersion'='1' AND payload->>'answerApp'=d.app AND d.report->>'knowledgeAgentAnswerVersion'='1'$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing parked Knowledge selector'; END IF;
  def:=patched;
  patched:=replace(def,$old$(execution_target='device' OR payload ? 'setupOutlineVersion')$old$,
    $new$(execution_target='device' OR payload ?| ARRAY['setupOutlineVersion','answerVersion'])$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing Knowledge target selector'; END IF;
  def:=patched;
  patched:=replace(def,$old$payload ? 'setupOutlineVersion' AND run_after='infinity'$old$,
    $new$payload ?| ARRAY['setupOutlineVersion','answerVersion'] AND run_after='infinity'$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing Knowledge parked queue time'; END IF;
  def:=patched;
  patched:=replace(def,$old$CASE WHEN j.payload ? 'setupOutlineVersion'$old$,
    $new$CASE WHEN j.payload ?| ARRAY['setupOutlineVersion','answerVersion']$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing Knowledge route or lease'; END IF;
  def:=patched;
  patched:=replace(def,$old$'subjectInstructions',studio.studio_knowledge_setup_instructions($old$,
    $new$'question',(SELECT t.question FROM studio.studio_knowledge_answer_turns t WHERE t.job_id=j.id),
      'answerScope',(SELECT t.scope FROM studio.studio_knowledge_answer_turns t WHERE t.job_id=j.id),
      'subjectInstructions',CASE WHEN NOT j.payload ? 'answerVersion' THEN studio.studio_knowledge_setup_instructions($new$);
  patched:=replace(patched,$old$j.location_id,(j.payload->>'subjectId')::uuid))$old$,
    $new$j.location_id,(j.payload->>'subjectId')::uuid) END)$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing Knowledge answer claim context'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_priority_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
  patched:=replace(def,$old$or p_body->>'knowledgeAgentReady'='true' and d.report->>'knowledgeAgentSetupOutlineVersion'='1'$old$,
    $new$or p_body->>'knowledgeAgentReady'='true' and d.report->>'knowledgeAgentAnswerVersion'='1'
        and j.kind='studio.knowledge_agent' and j.payload->>'answerVersion'='1'
        and j.payload->>'answerApp'=d.app and j.created_by_clerk_user_id=d.created_by
      or p_body->>'knowledgeAgentReady'='true' and d.report->>'knowledgeAgentSetupOutlineVersion'='1'$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing parked Knowledge queue check'; END IF;
  EXECUTE patched;
END $migration$;

REVOKE ALL ON TABLE studio.studio_knowledge_answer_turns FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION studio.studio_bind_knowledge_citation_source(),
  studio.studio_knowledge_resolve_evidence(text,text,text,uuid,bigint,uuid),
  studio.studio_ask_knowledge(text,text,text,uuid,uuid,uuid,text,text),
  studio.studio_knowledge_answer_scope(studio.studio_knowledge_answer_turns,uuid,uuid),
  studio.studio_knowledge_answer_options(studio.studio_knowledge_answer_turns,uuid),
  studio.studio_knowledge_agent_tool(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb),
  studio.studio_complete_knowledge_agent(studio.studio_jobs,studio.studio_knowledge_agent_intakes,jsonb),
  studio.studio_present_knowledge_answer(studio.studio_knowledge_answer_turns,text),
  studio.studio_read_knowledge_answer(text,text,text,uuid),
  studio.studio_read_knowledge_answers(text,text,text,uuid)
FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_knowledge_resolve_evidence(text,text,text,uuid,bigint,uuid),
  studio.studio_ask_knowledge(text,text,text,uuid,uuid,uuid,text,text),
  studio.studio_read_knowledge_answer(text,text,text,uuid),
  studio.studio_read_knowledge_answers(text,text,text,uuid) TO service_role;
