-- Knowledge v2 slice 2.4a: persist the AI category of each Statement revision. The label is the agent's, validated
-- here, and reuses a spelling the subject already has (case-insensitive) before it creates a new one. Legacy
-- payload categories and lens data stay readable: a head's category is its revision label, else its payload label.

ALTER TABLE studio.studio_knowledge_statement_revisions ADD COLUMN category text
  CHECK (category IS NULL OR (char_length(category) BETWEEN 1 AND 48 AND category=btrim(category) AND category !~ '[[:cntrl:]]'));

CREATE OR REPLACE VIEW studio.studio_knowledge_statement_heads AS
SELECT s.location_id,s.id,s.legacy_insight_id,s.subject_id,s.topic_id,s.status,s.source_id,s.authority,s.lens,
  s.valid_from,s.payload,s.superseded_by,s.head_revision,r.revision_no AS version,r.full_text AS statement,
  to_tsvector('english'::regconfig,r.full_text) AS statement_search,r.levels,r.level_state,s.unconfirmed,
  coalesce(r.category,nullif(btrim(s.payload->>'category'),'')) AS category
FROM studio.studio_knowledge_statements s
JOIN studio.studio_knowledge_statement_revisions r
  ON (r.location_id,r.statement_id,r.revision_no)=(s.location_id,s.id,s.head_revision);
GRANT SELECT ON studio.studio_knowledge_statement_heads TO service_role;

-- A proposal label is a string (or null), no longer than 48 characters, with no control characters. Blank counts as none.
CREATE FUNCTION studio.studio_knowledge_category_valid(p_label jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT p_label IS NULL OR p_label='null'::jsonb
    OR (jsonb_typeof(p_label)='string' AND (p_label#>>'{}') !~ '[[:cntrl:]]'
      AND char_length(btrim(regexp_replace(p_label#>>'{}','[[:space:]]+',' ','g'))) <= 48)
$$;

-- The label to store. Reuse the subject's most-used spelling of the same label, ignoring case. A new label is
-- accepted only while the subject has fewer than seven (the standing limit on a subject's categories). With no
-- usable label the Statement keeps its current category (p_statement), if any.
CREATE FUNCTION studio.studio_knowledge_resolve_category(p_location text,p_subject uuid,p_label jsonb,p_statement uuid DEFAULT NULL)
RETURNS text LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE label text; existing text; used integer;
BEGIN
  IF studio.studio_knowledge_category_valid(p_label) AND p_label IS NOT NULL AND p_label<>'null'::jsonb THEN
    label:=btrim(regexp_replace(p_label#>>'{}','[[:space:]]+',' ','g'));
    IF label<>'' THEN
      SELECT h.category INTO existing FROM studio.studio_knowledge_statement_heads h
      WHERE h.location_id=p_location AND h.subject_id=p_subject AND h.status='approved' AND h.superseded_by IS NULL
        AND lower(h.category)=lower(label)
      GROUP BY h.category ORDER BY count(*) DESC,h.category LIMIT 1;
      IF existing IS NOT NULL THEN RETURN existing; END IF;
      SELECT count(DISTINCT lower(h.category)) INTO used FROM studio.studio_knowledge_statement_heads h
      WHERE h.location_id=p_location AND h.subject_id=p_subject AND h.status='approved' AND h.superseded_by IS NULL
        AND h.category IS NOT NULL;
      IF used<7 THEN RETURN label; END IF;
    END IF;
  END IF;
  RETURN (SELECT h.category FROM studio.studio_knowledge_statement_heads h WHERE h.location_id=p_location AND h.id=p_statement);
END $$;
REVOKE ALL ON FUNCTION studio.studio_knowledge_category_valid(jsonb),
  studio.studio_knowledge_resolve_category(text,uuid,jsonb,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Append a revision with an explicit category. The earlier signature keeps the head's category for callers that
-- change neither text nor label (Confirm and a Merge victim).
CREATE FUNCTION studio.studio_knowledge_append_revision(
  p_location text,p_statement uuid,p_text text,p_levels jsonb,p_level_state text,p_category text,
  p_reason text,p_status text,p_app text,p_user text
) RETURNS bigint LANGUAGE plpgsql SET search_path='' AS $$
DECLARE next_revision bigint;
BEGIN
  SELECT head_revision+1 INTO STRICT next_revision FROM studio.studio_knowledge_statements
  WHERE location_id=p_location AND id=p_statement;
  INSERT INTO studio.studio_knowledge_statement_revisions
    (location_id,statement_id,revision_no,full_text,levels,level_state,category,reason,original_status,actor_clerk_user_id,actor_app,created_at)
  VALUES (p_location,p_statement,next_revision,p_text,p_levels,p_level_state,p_category,p_reason,p_status,p_user,p_app,clock_timestamp());
  RETURN next_revision;
END $$;
CREATE OR REPLACE FUNCTION studio.studio_knowledge_append_revision(
  p_location text,p_statement uuid,p_text text,p_levels jsonb,p_level_state text,p_reason text,p_status text,p_app text,p_user text
) RETURNS bigint LANGUAGE sql SET search_path='' AS $$
  SELECT studio.studio_knowledge_append_revision(p_location,p_statement,p_text,p_levels,p_level_state,
    (SELECT h.category FROM studio.studio_knowledge_statement_heads h WHERE h.location_id=p_location AND h.id=p_statement),
    p_reason,p_status,p_app,p_user)
$$;

DO $migration$
DECLARE def text; patched text;
BEGIN
  -- Proposal: a category belongs to Add, Revise and Merge only, and must be a valid label.
  def:=pg_get_functiondef('studio.studio_knowledge_paste_proposal(studio.studio_jobs,studio.studio_knowledge_paste_runs,studio.studio_knowledge_paste_units,uuid,jsonb)'::regprocedure);
  patched:=replace(def,$old$  IF a ? 'conflict' AND$old$,$new$  IF a ? 'category' AND (op IN ('confirm','link') OR NOT studio.studio_knowledge_category_valid(a->'category')) THEN
    RAISE EXCEPTION 'Invalid category' USING ERRCODE = 'KA004';
  END IF;
  IF a ? 'conflict' AND$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing proposal category check'; END IF;
  EXECUTE patched;

  -- Apply: resolve once under the tree lock, then carry the label through Add, Revise and Merge.
  def:=pg_get_functiondef('studio.studio_knowledge_apply_proposal(text,text,text,uuid,uuid,text)'::regprocedure);
  patched:=replace(def,$old$v_cascade jsonb; v_result jsonb; is_conflict boolean;$old$,$new$v_cascade jsonb; v_result jsonb; is_conflict boolean; v_category text;$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing apply category variable'; END IF;
  def:=patched;
  patched:=replace(def,$old$    IF v_levels IS NULL THEN RAISE EXCEPTION 'Invalid cited reading levels' USING ERRCODE='22023'; END IF;$old$,
    $new$    IF v_levels IS NULL THEN RAISE EXCEPTION 'Invalid cited reading levels' USING ERRCODE='22023'; END IF;
    v_category:=studio.studio_knowledge_resolve_category(p_location,subject,input->'category',CASE WHEN op='add' THEN NULL ELSE ids[1] END);$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing apply category resolution'; END IF;
  def:=patched;
  patched:=replace(def,$old$      (location_id,statement_id,revision_no,full_text,levels,level_state,reason,original_status,actor_clerk_user_id,actor_app,created_at)
    VALUES (p_location,new_id,1,full_text,v_levels,'current',input->>'reason','approved',p_user,p_app,clock_timestamp());$old$,
    $new$      (location_id,statement_id,revision_no,full_text,levels,level_state,category,reason,original_status,actor_clerk_user_id,actor_app,created_at)
    VALUES (p_location,new_id,1,full_text,v_levels,'current',v_category,input->>'reason','approved',p_user,p_app,clock_timestamp());$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing apply Add category'; END IF;
  def:=patched;
  patched:=replace(def,$old$append_revision(p_location,target,full_text,v_levels,'current',input->>'reason','approved',p_app,p_user)$old$,
    $new$append_revision(p_location,target,full_text,v_levels,'current',v_category,input->>'reason','approved',p_app,p_user)$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing apply Revise category'; END IF;
  EXECUTE patched;

  -- Undo restores the label of the revision it restores.
  def:=pg_get_functiondef('studio.studio_knowledge_undo_change(text,text,text,uuid,text)'::regprocedure);
  patched:=replace(def,$old$append_revision(p_location,e.statement_id,r.full_text,r.levels,r.level_state,
      'Undo of change '$old$,$new$append_revision(p_location,e.statement_id,r.full_text,r.levels,r.level_state,r.category,
      'Undo of change '$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing undo category'; END IF;
  EXECUTE patched;

  -- The agent reads a Statement's category and the subject's existing labels before it proposes.
  def:=pg_get_functiondef('studio.studio_knowledge_read_v2(text,uuid,text,jsonb)'::regprocedure);
  patched:=replace(def,$old$'lens',i.lens,'validFrom',i.valid_from,'kind',i.payload->>'kind'),$old$,
    $new$'lens',i.lens,'validFrom',i.valid_from,'kind',i.payload->>'kind','category',i.category),$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing read category qualifier'; END IF;
  def:=patched;
  patched:=replace(def,$old$'topicCount',(SELECT count(*) FROM tree),$old$,
    $new$'categories',coalesce((SELECT jsonb_agg(jsonb_build_object('label',x.label,'count',x.n) ORDER BY x.n DESC,x.label) FROM (
       SELECT min(h.category) AS label,count(*) AS n FROM studio.studio_knowledge_statement_heads h
       WHERE h.location_id=p_location AND h.subject_id=p_subject AND h.status='approved' AND h.superseded_by IS NULL
         AND h.category IS NOT NULL GROUP BY lower(h.category) ORDER BY count(*) DESC,min(h.category) LIMIT 12) x),'[]'),
     'topicCount',(SELECT count(*) FROM tree),$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing outline categories'; END IF;
  EXECUTE patched;
END $migration$;
