-- Knowledge v2 slice 2.3b: batched overview regeneration. A dirty overview is claimed once, after its inputs settle
-- and after its children finish. A result publishes only while the brief version and every input stamp still match.

-- Settled: no applied Knowledge change in the topic's subject, and no dirty-marking of this brief, inside the quiet
-- window (default 45 seconds; studio.knowledge_synthesis_quiet overrides it). A batch of changes therefore
-- regenerates each affected overview once. A brief dirty for ten minutes is settled regardless, so a steady stream
-- of edits cannot starve it.
CREATE FUNCTION studio.studio_knowledge_synthesis_settled(p_location text,p_topic uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
  WITH quiet(q) AS (
    SELECT coalesce(nullif(current_setting('studio.knowledge_synthesis_quiet',true),'')::interval,interval '45 seconds')
  )
  SELECT NOT EXISTS (
    SELECT 1 FROM studio.studio_knowledge_briefs b,quiet
    WHERE b.location_id=p_location AND b.topic_id=p_topic AND b.stale
      AND b.updated_at>clock_timestamp()-quiet.q AND coalesce(b.stale_since,b.updated_at)>clock_timestamp()-interval '10 minutes'
  ) AND NOT EXISTS (
    SELECT 1 FROM studio.studio_knowledge_topics t
    JOIN studio.studio_knowledge_changes c ON c.location_id=t.location_id AND c.subject_id=coalesce(t.subject_id,t.id),quiet
    WHERE t.location_id=p_location AND t.id=p_topic AND c.status='applied'
      AND coalesce(c.decided_at,c.created_at)>clock_timestamp()-quiet.q
      AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_briefs b WHERE b.location_id=p_location AND b.topic_id=p_topic
        AND b.stale AND coalesce(b.stale_since,b.updated_at)<=clock_timestamp()-interval '10 minutes')
  )
$$;
REVOKE ALL ON FUNCTION studio.studio_knowledge_synthesis_settled(text,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- True only while the job's brief version, its dirty-marking time and its input stamp (Statement revisions and
-- child generations at queue time) still match. The worker asks before spending a model call.
CREATE FUNCTION studio.studio_knowledge_synthesis_current(
  p_location text,p_topic uuid,p_version bigint,p_updated_at timestamptz,p_children jsonb
) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS (SELECT 1 FROM studio.studio_knowledge_briefs b
    WHERE b.location_id=p_location AND b.topic_id=p_topic AND b.version=p_version AND b.updated_at=p_updated_at
      AND NOT studio.studio_knowledge_brief_pinned(b))
    AND (p_children IS NULL OR p_children=studio.studio_knowledge_overview_children(p_location,p_topic))
$$;
REVOKE ALL ON FUNCTION studio.studio_knowledge_synthesis_current(text,uuid,bigint,timestamptz,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION studio.studio_knowledge_synthesis_current(text,uuid,bigint,timestamptz,jsonb) TO service_role;

DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_due_knowledge_synthesis(text)'::regprocedure);
  patched:=replace(def,'WHERE c.ready ORDER BY c.depth DESC','WHERE c.ready AND studio.studio_knowledge_synthesis_settled(p_location,c.topic_id)
 ORDER BY c.depth DESC');
  IF patched=def THEN RAISE EXCEPTION 'Missing due synthesis filter'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_claim_topic_knowledge_synthesis(text,uuid,text,text,jsonb)'::regprocedure);
  patched:=replace(def,'WHERE c.topic_id=p_topic AND c.ready)','WHERE c.topic_id=p_topic AND c.ready
       AND studio.studio_knowledge_synthesis_settled(p_location,c.topic_id))');
  IF patched=def THEN RAISE EXCEPTION 'Missing topic claim filter'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_claim_knowledge_synthesis(text,integer,jsonb)'::regprocedure);
  patched:=replace(def,'FROM studio.studio_knowledge_synthesis_candidates(p_location) WHERE ready','FROM studio.studio_knowledge_synthesis_candidates(p_location)
   WHERE ready AND studio.studio_knowledge_synthesis_settled(p_location,topic_id)');
  IF patched=def THEN RAISE EXCEPTION 'Missing batch claim filter'; END IF;
  EXECUTE patched;
END $migration$;
