-- A web opt-in uses the normal scoped turn and paired-device admission path.
-- A client cannot add paid web research by attaching a video selection.
DO $migration$
DECLARE def text; revised text;
BEGIN
  def:=pg_get_functiondef('studio.studio_agent_begin_video_turn(text,text,text,uuid,uuid,text,text,integer,jsonb,uuid[],text,jsonb)'::regprocedure);
  revised:=replace(def,$old$p_scope IS DISTINCT FROM 'internal'$old$,
    $new$(p_scope='internal_and_web' AND p_provider NOT IN ('subscription','location_order'))$new$);
  IF revised=def THEN RAISE EXCEPTION 'Missing video scope guard'; END IF;
  EXECUTE revised;
END $migration$;

-- Build a small set of creative references. Match current shared Knowledge
-- through the same visibility and revision checks used by the draft tools.
-- The result is background only. An agent must read a quote before citing it.
CREATE FUNCTION studio.studio_video_creative_context(p_location text,p_owner text,p_record uuid,p_query text)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
WITH terms AS (
  SELECT term FROM unnest(tsvector_to_array(to_tsvector('pg_catalog.english',left(p_query,1200)))) term
  WHERE length(term) BETWEEN 2 AND 48 ORDER BY length(term) DESC,term LIMIT 32
), query AS (
  SELECT string_agg(quote_literal(term),' | ')::tsquery AS q FROM terms
), ranked AS (
  SELECT i.id,i.version,i.statement,ts_rank(i.statement_search,q,32) AS rank
  FROM studio.studio_knowledge_current_facts i CROSS JOIN query
  WHERE i.location_id=p_location AND i.statement_search @@ q AND char_length(i.statement)<=450
    AND EXISTS (SELECT FROM studio.studio_knowledge_research_evidence e
      WHERE (e.location_id,e.statement_id,e.version)=(i.location_id,i.id,i.version))
  ORDER BY rank DESC,i.id LIMIT 3
), versions AS (
  SELECT DISTINCT ON (template_id) template_id,version,name,purpose,beats,approved_at
  FROM studio.studio_script_template_versions
  WHERE location_id=p_location AND approved_at IS NOT NULL
  ORDER BY template_id,version DESC
), templates AS (
  SELECT template_id,name,purpose,approved_at,
    ts_rank(to_tsvector('pg_catalog.english',name||' '||purpose),q) AS rank,
    (SELECT jsonb_agg(b->>'name' ORDER BY n) FROM jsonb_array_elements(beats) WITH ORDINALITY t(b,n)) AS structure
  FROM versions CROSS JOIN query ORDER BY rank DESC,approved_at DESC,template_id LIMIT 2
), hooks AS (
  SELECT h.hook,r.updated_at,r.id,ts_rank(to_tsvector('pg_catalog.english',h.hook),q) AS rank
  FROM studio.studio_records r CROSS JOIN query
  CROSS JOIN LATERAL (SELECT r.payload#>>'{creation,stages,Hook,text}' AS hook) h
  WHERE r.location_id=p_location AND r.created_by_clerk_user_id=p_owner AND r.id<>p_record
    AND r.kind='content' AND NOT r.archived AND r.deleted_at IS NULL
    AND coalesce(r.payload->>'visibility','') NOT IN ('private','restricted')
    AND r.payload#>>'{creation,stages,Hook,approved}'='true' AND length(btrim(h.hook)) BETWEEN 1 AND 400
  ORDER BY rank DESC,r.updated_at DESC,r.id LIMIT 2
)
SELECT jsonb_build_object(
  'knowledge',coalesce((SELECT jsonb_agg(statement ORDER BY rank DESC,id) FROM ranked),'[]'),
  'templates',coalesce((SELECT jsonb_agg(jsonb_build_object('name',name,'purpose',purpose,'beats',structure)
      ORDER BY rank DESC,approved_at DESC,template_id) FROM templates),'[]'),
  'hooks',coalesce((SELECT jsonb_agg(hook ORDER BY rank DESC,updated_at DESC,id) FROM hooks),'[]'))
$$;
REVOKE ALL ON FUNCTION studio.studio_video_creative_context(text,text,uuid,text) FROM PUBLIC, service_role;

ALTER FUNCTION studio.studio_build_selected_text_snapshot(text,jsonb,text,text) RENAME TO studio_build_snapshot_before_video_research;
CREATE FUNCTION studio.studio_build_selected_text_snapshot(p_location_id text,p_selection jsonb,p_focus text,p_workflow text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE snap jsonb; turn studio.studio_agent_turns%rowtype; prior studio.studio_agent_turns%rowtype;
  brief text; context jsonb; candidate jsonb; category text; item jsonb; proposals jsonb;
BEGIN
  snap:=studio.studio_build_snapshot_before_video_research(p_location_id,p_selection,p_focus,p_workflow);
  IF p_workflow IS DISTINCT FROM 'script_brief' OR snap->>'mode' IS DISTINCT FROM 'studio_agent' THEN RETURN snap; END IF;
  SELECT * INTO STRICT turn FROM studio.studio_agent_turns WHERE location_id=p_location_id AND id=(snap#>>'{operation,turnId}')::uuid;
  SELECT coalesce(payload#>>'{creation,brief}','') INTO STRICT brief FROM studio.studio_records
    WHERE location_id=p_location_id AND id=turn.record_id AND deleted_at IS NULL;
  -- The original creation snapshot takes only 600 characters. A selected
  -- brief may contain the outcome or constraints in its final paragraph.
  IF length(brief)>600 AND length(brief)<=4000 THEN
    snap:=jsonb_set(snap,'{draft,brief}',to_jsonb(brief));
  END IF;
  IF turn.video_brief IS NULL THEN
    IF octet_length(snap::text)>24000 THEN RAISE EXCEPTION 'Brief exceeds draft capacity' USING ERRCODE='SV002'; END IF;
    RETURN snap;
  END IF;
  -- A composed card/vote can contain model text. Never propose that text as an admin memory.
  IF turn.video_brief#>>'{command,brainstormRound}'='true' THEN
    snap:=(snap-'memorySuggestionsVersion')||'{"brainstormRound":true}'::jsonb;
  END IF;
  -- Preserve the full reply for a follow-up like "use idea three". Keep
  -- the existing exact-brief, actor, app, draft and immediately-prior fences.
  IF jsonb_array_length(snap->'conversation')=1 THEN
    SELECT * INTO prior FROM studio.studio_agent_turns t
      WHERE t.location_id=p_location_id AND t.record_id=turn.record_id AND t.actor_app=turn.actor_app
        AND t.created_by_clerk_user_id=turn.created_by_clerk_user_id AND t.seq<turn.seq
      ORDER BY t.seq DESC LIMIT 1;
    IF prior.status='done' AND prior.video_brief=turn.video_brief THEN
      snap:=jsonb_set(snap,'{conversation,0,assistant}',prior.result->'reply');
      SELECT jsonb_agg(p->>'text' ORDER BY n) INTO proposals
        FROM jsonb_array_elements(prior.result->'proposals') WITH ORDINALITY a(p,n)
        WHERE p->>'stage'='Concept';
    END IF;
  END IF;
  IF octet_length(snap::text)>23000 THEN snap:=snap-'researchTopics'; END IF;
  IF octet_length(snap::text)>23000 THEN snap:=snap-'ourBusiness'; END IF;
  IF octet_length(snap::text)>23000 THEN RAISE EXCEPTION 'Video brief exceeds the bounded review size' USING ERRCODE='SV002'; END IF;
  IF proposals IS NOT NULL THEN
    candidate:=jsonb_set(snap,'{conversation,0,proposed}',proposals);
    IF octet_length(candidate::text)<=23000 THEN snap:=candidate; END IF;
  END IF;
  IF snap->>'knowledgeConsumerVersion' IS DISTINCT FROM '1' THEN RETURN snap; END IF;
  context:=studio.studio_video_creative_context(p_location_id,turn.created_by_clerk_user_id,turn.record_id,
    concat_ws(' ',turn.video_brief#>>'{observation,videoReuse,title}',turn.video_brief#>>'{command,creative,example}',
      left(turn.message,350),left(brief,300),snap#>>'{profile,context,offer}'));
  -- Preserve whole examples. Optional material yields to the owner's brief,
  -- its pinned evidence, previous reply, and any tool observations.
  candidate:=snap||'{"creativeContext":{"knowledge":[],"templates":[],"hooks":[]}}'::jsonb;
  IF octet_length(candidate::text)>23000 THEN RETURN snap; END IF;
  snap:=candidate;
  FOREACH category IN ARRAY ARRAY['knowledge','templates','hooks'] LOOP
    FOR item IN SELECT value FROM jsonb_array_elements(context->category) LOOP
      candidate:=jsonb_set(snap,ARRAY['creativeContext',category],(snap->'creativeContext'->category)||jsonb_build_array(item));
      IF octet_length(candidate::text)<=23000 THEN snap:=candidate; END IF;
    END LOOP;
  END LOOP;
  RETURN snap;
END $$;
REVOKE ALL ON FUNCTION studio.studio_build_snapshot_before_video_research(text,jsonb,text,text) FROM service_role;
REVOKE ALL ON FUNCTION studio.studio_build_selected_text_snapshot(text,jsonb,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.studio_build_selected_text_snapshot(text,jsonb,text,text) TO service_role;
