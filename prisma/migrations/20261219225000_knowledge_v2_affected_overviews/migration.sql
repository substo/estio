-- Knowledge v2 slice 2.3a: every mutation marks all affected overviews dirty in its own transaction.
-- An overview consumes the Statements homed in its topic and the briefs of its child topics. A change therefore
-- dirties each affected Statement's current home and every ancestor through the subject. Both ends of a Link and
-- every Statement of a Merge count, because they can sit in different branches. Briefs record the dirty state
-- (a pinned brief is flagged and kept); a topic without a brief is dirty by derivation. Dependency stamps
-- (studio_knowledge_overview_stamps) keep recording the revisions and child generations each overview used.

-- The topics affected by changing these Statements (their current homes) or these extra topics, with ancestors.
CREATE FUNCTION studio.studio_knowledge_affected_topics(p_location text,p_statements uuid[],p_topics uuid[] DEFAULT '{}')
RETURNS uuid[] LANGUAGE sql STABLE SET search_path='' AS $$
  WITH RECURSIVE seed(id) AS (
    SELECT s.topic_id FROM studio.studio_knowledge_statements s
    WHERE s.location_id=p_location AND s.id=ANY(coalesce(p_statements,'{}')) AND s.topic_id IS NOT NULL
    UNION
    SELECT t.id FROM studio.studio_knowledge_topics t WHERE t.location_id=p_location AND t.id=ANY(coalesce(p_topics,'{}'))
  ), up(id,parent_id) AS (
    SELECT t.id,t.parent_id FROM studio.studio_knowledge_topics t JOIN seed ON seed.id=t.id WHERE t.location_id=p_location
    UNION
    SELECT t.id,t.parent_id FROM studio.studio_knowledge_topics t JOIN up ON up.parent_id=t.id WHERE t.location_id=p_location
  )
  SELECT coalesce(array_agg(id ORDER BY id),'{}') FROM up
$$;

-- Mark the affected overviews dirty and return the exact set. Call it inside the mutation transaction.
CREATE FUNCTION studio.studio_knowledge_mark_affected(p_location text,p_statements uuid[],p_topics uuid[] DEFAULT '{}')
RETURNS uuid[] LANGUAGE plpgsql SET search_path='' AS $$
DECLARE affected uuid[];
BEGIN
  affected:=studio.studio_knowledge_affected_topics(p_location,p_statements,p_topics);
  IF cardinality(affected)>0 THEN PERFORM studio.studio_mark_knowledge_briefs_stale(p_location,affected); END IF;
  RETURN affected;
END $$;
REVOKE ALL ON FUNCTION studio.studio_knowledge_affected_topics(text,uuid[],uuid[]),
  studio.studio_knowledge_mark_affected(text,uuid[],uuid[]) FROM PUBLIC,anon,authenticated,service_role;

DO $migration$
DECLARE def text; patched text;
BEGIN
  -- Apply: mark the homes of every affected Statement (Merge victims, both Link ends) and their ancestors.
  def:=pg_get_functiondef('studio.studio_knowledge_apply_proposal(text,text,text,uuid,uuid,text)'::regprocedure);
  patched:=regexp_replace(def,
    $re$  IF touched<>'\{\}' THEN\s+-- Mark the affected overviews stale[\s\S]+?,'children',touched\);$re$,
    $new$  -- Mark every affected overview dirty in this transaction: homes of all affected Statements, then ancestors.
  v_cascade:=jsonb_build_object('topics',to_jsonb(studio.studio_knowledge_mark_affected(p_location,
    CASE WHEN op='add' THEN ARRAY[new_id] ELSE ids END,ARRAY[dest])),'children',touched);$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing apply overview marking'; END IF;
  EXECUTE patched;

  -- Undo: the restored Statements and both ends of each removed Link.
  def:=pg_get_functiondef('studio.studio_knowledge_undo_change(text,text,text,uuid,text)'::regprocedure);
  patched:=regexp_replace(def,
    $re$  IF touched<>'\{\}' THEN\s+PERFORM studio.studio_mark_knowledge_briefs_stale\(p_location,ARRAY\([\s\S]+?END IF;$re$,
    $new$  topics:=studio.studio_knowledge_mark_affected(p_location,ARRAY(
    SELECT statement_id FROM studio.studio_knowledge_change_effects WHERE location_id=p_location AND change_id=ch.id
    UNION SELECT from_id FROM studio.studio_knowledge_statement_links WHERE location_id=p_location AND removed_by_change_id=undo_id
    UNION SELECT to_id FROM studio.studio_knowledge_statement_links WHERE location_id=p_location AND removed_by_change_id=undo_id));$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing undo overview marking'; END IF;
  def:=patched;
  patched:=replace(def,$old$'cascade',jsonb_build_object('children',touched)$old$,
    $new$'cascade',jsonb_build_object('topics',to_jsonb(topics),'children',touched)$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing undo cascade result'; END IF;
  EXECUTE patched;
END $migration$;
