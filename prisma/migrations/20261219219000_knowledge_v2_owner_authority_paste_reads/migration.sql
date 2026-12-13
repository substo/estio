-- Knowledge v2 slice 1.12. Forward-only; the 1.6 migration stays as deployed.
-- 1. Authority: a Location owner is a decision-maker by default. Any other member needs an explicit designation, which an
--    owner can still grant or revoke. Run 3 showed an owner without a designation could not apply their own correction
--    or Skip a review item (SQLSTATE 42501).
-- 2. The section read tells the agent who pasted (decision_maker or member) and whether the same bytes were already learned.
--    The agent uses both to choose Skip, Confirm, plain Revise or a conflict Revise; the server does not guess meaning.

CREATE OR REPLACE FUNCTION studio.studio_knowledge_is_decision_maker(p_location text,p_app text,p_user text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS (
    SELECT 1 FROM studio.studio_location_members m
    WHERE m.location_id=p_location AND m.location_app=p_app AND m.clerk_user_id=p_user
      AND (m.role='owner' OR EXISTS (
        SELECT 1 FROM studio.studio_knowledge_decision_makers d
        WHERE (d.location_id,d.app,d.clerk_user_id)=(m.location_id,m.location_app,m.clerk_user_id) AND d.revoked_at IS NULL)))
$$;

-- What the agent needs to know about the section it just read. Every value comes from stored rows.
CREATE FUNCTION studio.studio_knowledge_paste_read_context(p_location text,p_version uuid,p_ordinal integer)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT jsonb_build_object(
    'pastedBy',CASE WHEN studio.studio_knowledge_is_decision_maker(cur.location_id,cur.actor_app,cur.actor_clerk_user_id)
      THEN 'decision_maker' ELSE 'member' END,
    'sameAsEarlierPaste',EXISTS (
      SELECT 1 FROM studio.studio_knowledge_paste_sections ps
      JOIN studio.studio_knowledge_paste_units u2 ON (u2.location_id,u2.version_id,u2.ordinal)=(ps.location_id,ps.version_id,ps.ordinal)
      JOIN studio.studio_knowledge_paste_versions v2 ON (v2.location_id,v2.id)=(ps.location_id,ps.version_id)
      JOIN studio.studio_knowledge_paste_submissions s2 ON (s2.location_id,s2.id)=(v2.location_id,v2.submission_id)
      WHERE ps.location_id=cur.location_id AND s2.subject_id=cur.subject_id AND s2.id<>cur.submission_id
        AND s2.created_at<cur.created_at AND u2.body=cur.body
        -- An Undo reopens the paste: replaying it must be learned again.
        AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_changes c WHERE c.location_id=ps.location_id
          AND c.paste_version_id=ps.version_id AND c.undone_by_change_id IS NOT NULL)))
  FROM (
    SELECT s.location_id,s.id AS submission_id,s.subject_id,s.created_at,s.actor_app,s.actor_clerk_user_id,u.body
    FROM studio.studio_knowledge_paste_versions v
    JOIN studio.studio_knowledge_paste_submissions s ON (s.location_id,s.id)=(v.location_id,v.submission_id)
    JOIN studio.studio_knowledge_paste_units u ON (u.location_id,u.version_id)=(v.location_id,v.id)
    WHERE v.location_id=p_location AND v.id=p_version AND u.ordinal=p_ordinal) cur
$$;
REVOKE ALL ON FUNCTION studio.studio_knowledge_paste_read_context(text,uuid,integer) FROM PUBLIC, anon, authenticated, service_role;

DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_knowledge_paste_tool(studio.studio_jobs,text,jsonb)'::regprocedure);
  patched:=replace(def,$old$  WHEN 'propose_change' THEN
    RAISE EXCEPTION 'Use the stored paste proposal tool' USING ERRCODE = 'KA004';$old$,$new$  WHEN 'read_source_chunk' THEN
    outcome := studio.studio_knowledge_paste_tool_v1(j,p_tool,a);
    IF outcome ? 'chunkId' THEN
      outcome := outcome || coalesce(studio.studio_knowledge_paste_read_context(r.location_id,r.version_id,r.next_ordinal),'{}');
    END IF;
    RETURN outcome;
  WHEN 'propose_change' THEN
    RAISE EXCEPTION 'Use the stored paste proposal tool' USING ERRCODE = 'KA004';$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing paste read hook'; END IF;
  EXECUTE patched;
END $migration$;
