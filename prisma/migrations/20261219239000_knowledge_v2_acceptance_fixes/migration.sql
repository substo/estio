-- Record the last scheduled offer independently of the brief and job key. An
-- unavailable route or a failed admission must yield to the rest of the queue.
CREATE TABLE studio.studio_knowledge_synthesis_offers (
  location_id text NOT NULL,
  topic_id uuid NOT NULL,
  offered_at timestamptz NOT NULL,
  PRIMARY KEY (location_id,topic_id),
  FOREIGN KEY (location_id,topic_id) REFERENCES studio.studio_knowledge_topics(location_id,id) ON DELETE CASCADE
);
ALTER TABLE studio.studio_knowledge_synthesis_offers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON studio.studio_knowledge_synthesis_offers FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION studio.studio_due_knowledge_synthesis(p_location text)
RETURNS TABLE(topic_id uuid,app text,actor text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT c.topic_id,a.app,a.actor
  FROM studio.studio_knowledge_synthesis_candidates(p_location) c
  LEFT JOIN studio.studio_knowledge_synthesis_offers o ON (o.location_id,o.topic_id)=(p_location,c.topic_id)
  LEFT JOIN LATERAL studio.studio_knowledge_synthesis_authorizer(p_location,c.topic_id) a ON true
  WHERE c.ready AND studio.studio_knowledge_synthesis_settled(p_location,c.topic_id)
  ORDER BY o.offered_at NULLS FIRST,c.depth DESC,c.stale_since NULLS FIRST,c.topic_id
  LIMIT 5;
$$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_synthesis_locations(p_limit integer)
RETURNS TABLE(location_id text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT l.id FROM public."Location" l
  WHERE EXISTS (SELECT 1 FROM studio.studio_knowledge_synthesis_candidates(l.id) c
    WHERE c.ready AND studio.studio_knowledge_synthesis_settled(l.id,c.topic_id))
  ORDER BY (SELECT max(o.offered_at) FROM studio.studio_knowledge_synthesis_offers o WHERE o.location_id=l.id) NULLS FIRST,l.id
  LIMIT least(greatest(coalesce(p_limit,0),0),25);
$$;

-- Keep the same five-offer bound. Concurrent sweeps cannot reserve the same
-- Location at once. Claim still rechecks the tree, quiet window and authority.
CREATE FUNCTION studio.studio_offer_due_knowledge_synthesis(p_location text)
RETURNS TABLE(topic_id uuid,app text,actor text) LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE offered timestamptz:=clock_timestamp();
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtextextended('knowledge-synthesis-offer:'||p_location,0)) THEN RETURN; END IF;
  RETURN QUERY
  WITH due AS MATERIALIZED (SELECT * FROM studio.studio_due_knowledge_synthesis(p_location)),
  recorded AS (
    INSERT INTO studio.studio_knowledge_synthesis_offers AS o(location_id,topic_id,offered_at)
    SELECT p_location,d.topic_id,offered FROM due d
    ON CONFLICT ON CONSTRAINT studio_knowledge_synthesis_offers_pkey DO UPDATE SET offered_at=excluded.offered_at
    RETURNING o.topic_id
  )
  SELECT due.* FROM due JOIN recorded ON recorded.topic_id=due.topic_id;
END $$;
REVOKE ALL ON FUNCTION studio.studio_offer_due_knowledge_synthesis(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION studio.studio_offer_due_knowledge_synthesis(text) TO service_role;

-- Keep the existing v2 receipt shape. Apply the same coverage checks when a
-- result arrives through the device API or from an older compatible Mac.
DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_complete_knowledge_agent(studio.studio_jobs,studio.studio_knowledge_agent_intakes,jsonb)'::regprocedure);
  patched:=replace(def,$old$strpos(t.question,missing)=0 OR proposal->>'outcome' IS DISTINCT FROM 'uncertain'$old$,
    $new$strpos(t.question,missing)=0 OR proposal->>'outcome' IS DISTINCT FROM 'uncertain'
      OR (missing=t.question AND proposal->'claims'<>'[]')$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing answer coverage check'; END IF;
  def:=patched;
  patched:=replace(def,$old$(outcome='unknown' AND proposal->'claims'<>'[]')$old$,
    $new$(outcome='unknown' AND (proposal->'claims'<>'[]' OR coalesce(details->'discussionQuotes','[]')<>'[]'))$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing unknown answer evidence check'; END IF;
  EXECUTE patched;
END $migration$;
