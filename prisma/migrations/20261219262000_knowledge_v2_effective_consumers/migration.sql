-- A current consumer needs the effective text and its own evidence address.
CREATE OR REPLACE VIEW studio.studio_knowledge_current_facts AS
SELECT s.location_id,s.id,s.topic_id,s.status,s.superseded_by,s.lens,s.payload,
  coalesce(m.claim_authority,next_effect.previous_authority,s.authority) AS authority,
  r.full_text AS statement,r.revision_no AS version,
  coalesce(m.effective_from::timestamp AT TIME ZONE 'UTC',
    CASE WHEN next_effect.new_revision IS NULL THEN s.valid_from ELSE next_effect.previous_valid_from END) AS valid_from,
  s.subject_id,to_tsvector('pg_catalog.english',r.full_text) AS statement_search
FROM studio.studio_knowledge_statements s
JOIN studio.studio_knowledge_statement_revisions r
  ON (r.location_id,r.statement_id,r.revision_no)=(s.location_id,s.id,studio.studio_knowledge_effective_revision(s))
CROSS JOIN LATERAL studio.studio_knowledge_revision_effect(s.location_id,s.id,r.revision_no) m
-- Older revisions can predate the effect fields. The next recorded change preserves their prior values.
LEFT JOIN LATERAL (
  SELECT e.new_revision,e.previous_authority,e.previous_valid_from
  FROM studio.studio_knowledge_change_effects e
  WHERE (e.location_id,e.statement_id)=(s.location_id,s.id) AND e.new_revision>r.revision_no
    AND e.previous_authority IS NOT NULL AND m.claim_authority IS NULL
  ORDER BY e.new_revision LIMIT 1
) next_effect ON true;

-- Apply the existing code anchor rule to the selected revision.
CREATE VIEW studio.studio_knowledge_revision_code AS
SELECT e.location_id,e.statement_id,e.revision_no,e.evidence_id,
  coalesce(NOT f.removed AND f.feature->'files' @> (e.payload#>'{code,anchors}'),false) AS verified
FROM studio.studio_knowledge_statement_evidence e
LEFT JOIN studio.studio_knowledge_code_features f ON f.location_id=e.location_id
  AND f.watch_id::text=e.payload#>>'{code,watchId}' AND f.feature_key=e.payload#>>'{code,key}'
WHERE e.payload ? 'code';

CREATE FUNCTION studio.studio_knowledge_code_revision_current(p_location text,p_statement uuid,p_revision bigint)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(bool_or(verified),true) FROM studio.studio_knowledge_revision_code
 WHERE (location_id,statement_id,revision_no)=(p_location,p_statement,p_revision)
$$;

DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_knowledge_coding_statement(studio.studio_knowledge_coding_grants,uuid,bigint,boolean)'::regprocedure);
  patched:=replace(def,$old$DECLARE h studio.studio_knowledge_statement_heads;$old$,
    $new$DECLARE h studio.studio_knowledge_current_facts;$new$);
  patched:=replace(patched,$old$  -- Freeze the head before reading it and resolve all references before sharing derived text.
  PERFORM 1 FROM studio.studio_knowledge_statements
    WHERE (location_id,subject_id,id,head_revision)=(g.location_id,g.subject_id,p_statement,p_revision) FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO h FROM studio.studio_knowledge_statement_heads
    WHERE (location_id,subject_id,id,version)=(g.location_id,g.subject_id,p_statement,p_revision)
      AND status='approved' AND superseded_by IS NULL
      AND studio.studio_knowledge_code_current(g.location_id,p_statement);$old$,
    $new$  -- Keep the Statement stable while selecting its effective revision and checking its evidence.
  PERFORM 1 FROM studio.studio_knowledge_statements
    WHERE (location_id,subject_id,id)=(g.location_id,g.subject_id,p_statement) FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO h FROM studio.studio_knowledge_current_facts
    WHERE (location_id,subject_id,id)=(g.location_id,g.subject_id,p_statement)
      AND (p_revision IS NULL OR version=p_revision)
      AND studio.studio_knowledge_code_revision_current(location_id,id,version);
  p_revision:=h.version;$new$);
  IF position('p_revision:=h.version;' IN patched)=0 THEN RAISE EXCEPTION 'Missing coding Statement selection'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_read_knowledge_coding_grant(text,text,text,jsonb)'::regprocedure);
  patched:=replace(def,'SELECT s.id,s.head_revision FROM studio.studio_knowledge_statements s',
    'SELECT s.id FROM studio.studio_knowledge_statements s');
  patched:=replace(patched,'candidate.id,candidate.head_revision,false','candidate.id,NULL,false');
  IF patched=def OR position('candidate.head_revision' IN patched)>0 THEN RAISE EXCEPTION 'Missing coding page selection'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_coding_citation(studio.studio_knowledge_coding_grants,uuid,bigint,uuid)'::regprocedure);
  patched:=replace(def,$old$  saved:=studio.studio_knowledge_resolve_evidence_for_reader$old$,
    $new$  IF (studio.studio_knowledge_revision_effect(g.location_id,p_statement,p_revision)).effective_from
      > (statement_timestamp() AT TIME ZONE 'UTC')::date THEN RETURN NULL; END IF;
  saved:=studio.studio_knowledge_resolve_evidence_for_reader$new$);
  patched:=replace(patched,$old$'historical',saved->'historical'$old$,
    $new$'historical',p_revision IS DISTINCT FROM studio.studio_knowledge_effective_revision(st)$new$);
  IF patched=def OR position('effective_from' IN patched)=0 THEN RAISE EXCEPTION 'Missing coding citation dates'; END IF;
  EXECUTE patched;

  -- Decision search uses this shared lexical search before applying grant visibility and decision rules.
  def:=pg_get_functiondef('studio.studio_knowledge_statement_search(text,uuid,uuid,boolean,text,date,uuid,integer,integer)'::regprocedure);
  patched:=replace(def,'studio.studio_knowledge_code_current(p_location,s.id)',
    'studio.studio_knowledge_code_revision_current(p_location,s.id,selected.revision)');
  IF patched=def THEN RAISE EXCEPTION 'Missing decision search code freshness'; END IF;
  EXECUTE patched;
END $migration$;

CREATE FUNCTION studio.studio_knowledge_research_topic_visible(p_location text,p_topic uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS (
   SELECT FROM studio.studio_knowledge_topics t
   CROSS JOIN LATERAL (SELECT studio.studio_knowledge_agent_path(t.location_id,t.subject_id,t.id) AS path) p
   WHERE (t.location_id,t.id)=(p_location,p_topic) AND t.merged_into IS NULL
     AND p.path#>>'{0,id}'=t.subject_id::text
     AND NOT EXISTS (
       SELECT FROM jsonb_array_elements(p.path) step
       JOIN studio.studio_knowledge_topics ancestor ON (ancestor.location_id,ancestor.id)=(t.location_id,(step->>'id')::uuid)
       WHERE ancestor.payload->>'visibility' IN ('private','restricted')
     )
 )
$$;

-- Draft tools share the same bounded, Location-visible evidence. The Library version check
-- still applies to direct Library findings. A retained historical quote is not a new finding.
CREATE VIEW studio.studio_knowledge_research_evidence AS
SELECT i.location_id,i.id AS statement_id,i.statement,i.version,e.evidence_id,e.payload,e.authority,
  coalesce(library.id,s.id) AS source_id,coalesce(library.title,s.title,e.snapshot->>'title','Saved source') AS title,
  coalesce(library.updated_at,s.updated_at) AS updated_at,
  coalesce(a.quote,e.payload->>'quote') AS quote,library.id IS NOT NULL AS library_record,
  coalesce(e.payload->>'unverified_by_code'='true',false) OR EXISTS (
    SELECT FROM studio.studio_knowledge_watches repository
    WHERE repository.location_id=e.location_id AND repository.source_type='repository_docs'
      AND repository.id::text=s.payload#>>'{knowledgeWatch,id}'
  ) AS unverified_by_code
FROM studio.studio_knowledge_current_facts i
JOIN studio.studio_knowledge_statement_evidence e
  ON (e.location_id,e.statement_id,e.revision_no)=(i.location_id,i.id,i.version)
LEFT JOIN studio.studio_knowledge_quote_anchors a
  ON (a.location_id,a.statement_id,a.revision_no,a.evidence_id)=(e.location_id,e.statement_id,e.revision_no,e.evidence_id)
  AND a.status='verified'
LEFT JOIN studio.studio_knowledge_excerpts x ON (x.location_id,x.id)=(e.location_id,e.excerpt_id)
LEFT JOIN studio.studio_knowledge_subject_sources src ON (src.location_id,src.id)=(x.location_id,x.source_id)
LEFT JOIN studio.studio_knowledge_watches w ON (w.location_id,w.id)=(src.location_id,src.watch_id)
LEFT JOIN studio.studio_records library ON (library.location_id,library.id)=(e.location_id,
  coalesce(src.library_record_id,CASE WHEN e.excerpt_id IS NULL THEN e.source_id END))
LEFT JOIN LATERAL studio.studio_knowledge_source_record(e.location_id,e.source_id) s
  ON s.kind='reference' AND NOT s.archived AND s.deleted_at IS NULL
WHERE (
    (library.kind='reference' AND NOT library.archived AND library.deleted_at IS NULL
      AND e.payload->>'source_version'=library.version::text)
    OR (x.id IS NOT NULL AND src.kind<>'library_item' AND library.id IS NULL)
    OR (e.source_id IS NULL AND e.excerpt_id IS NULL AND e.snapshot->>'origin'='paste')
  )
  AND (e.excerpt_id IS NULL OR (
    x.id IS NOT NULL AND src.id IS NOT NULL AND src.detached_at IS NULL AND src.binned_at IS NULL AND src.retired_at IS NULL
    AND w.authorization_revoked IS NOT TRUE
    AND (x.subject_id IS NULL OR x.subject_id=i.subject_id) AND (src.subject_id IS NULL OR src.subject_id=i.subject_id)
  ))
  AND src.visibility IS DISTINCT FROM 'restricted'
  AND NOT EXISTS (
    SELECT FROM unnest(ARRAY[i.payload,e.payload,e.snapshot,x.meta,s.payload,library.payload]) AS data
    WHERE data->>'visibility' IN ('private','restricted')
  )
  AND (i.topic_id IS NULL OR studio.studio_knowledge_research_topic_visible(i.location_id,i.topic_id))
  AND (NOT e.payload ? 'code' OR EXISTS (
    SELECT FROM studio.studio_knowledge_revision_code c
    WHERE (c.location_id,c.statement_id,c.revision_no,c.evidence_id)=(e.location_id,e.statement_id,e.revision_no,e.evidence_id)
      AND c.verified
  ))
  AND nullif(btrim(coalesce(a.quote,e.payload->>'quote')),'') IS NOT NULL;

CREATE FUNCTION studio.studio_knowledge_research_findings(
  p_location text,p_sources uuid[],p_patterns text[],p_limit integer
) RETURNS TABLE(evidence_id uuid,statement text,quote text,start text,source_id uuid,title text)
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT e.evidence_id,left(e.statement,300),e.quote,e.payload->>'start_sec',e.source_id,
   CASE WHEN p_patterns IS NULL THEN e.title ELSE left(e.title,160) END
 FROM studio.studio_knowledge_research_evidence e
 WHERE e.location_id=p_location AND e.library_record
   AND (p_sources IS NULL OR e.source_id=ANY(p_sources))
   AND e.payload->>'evidence_type' IN ('speech','ocr','text')
   AND char_length(btrim(e.quote)) BETWEEN 1 AND 450
   AND (p_patterns IS NULL OR lower(e.statement||' '||e.quote||' '||e.title) LIKE ANY(p_patterns))
 ORDER BY CASE WHEN p_patterns IS NOT NULL THEN e.updated_at END DESC,e.statement_id,e.evidence_id
 LIMIT p_limit
$$;

CREATE OR REPLACE FUNCTION studio.studio_agent_evidence_options(p_location text,p_record uuid,p_source uuid,p_ids uuid[])
RETURNS TABLE(id uuid,statement text,quote text,source_id uuid,title text,at numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT e.evidence_id,left(e.statement,200),e.quote,e.source_id,left(e.title,160),
   CASE WHEN e.payload->>'start_sec' ~ '^[0-9]{1,9}(\.[0-9]{1,6})?$' THEN (e.payload->>'start_sec')::numeric END
 FROM studio.studio_knowledge_research_evidence e
 WHERE e.location_id=p_location AND e.library_record
   AND e.payload->>'evidence_type' IN ('speech','ocr','text')
   AND char_length(btrim(e.quote)) BETWEEN 1 AND 450
   AND (p_ids IS NULL OR e.evidence_id=ANY(p_ids))
   AND (CASE WHEN p_record IS NULL THEN e.source_id=p_source ELSE EXISTS(
     SELECT FROM studio.studio_record_links l
     WHERE (l.location_id,l.source_id,l.target_id)=(p_location,p_record,e.source_id)
   ) END)
 ORDER BY e.title,e.statement_id,e.evidence_id LIMIT 80
$$;

-- Validate the saved brief and every child generation it depended on. A date boundary
-- can invalidate a stamp before the refresh queue has seen it.
CREATE FUNCTION studio.studio_knowledge_research_brief_current(p_location text,p_topic uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 WITH RECURSIVE dependencies AS (
   SELECT p_topic AS id
   UNION
   SELECT child.id FROM dependencies d JOIN studio.studio_knowledge_topics child
     ON (child.location_id,child.parent_id)=(p_location,d.id) AND child.merged_into IS NULL
 ), briefs AS MATERIALIZED (
   SELECT d.id,b.stale,b.cited_insight_ids,b.summary,studio.studio_knowledge_brief_pinned(b) AS pinned,stamp.children
   FROM dependencies d
   LEFT JOIN studio.studio_knowledge_briefs b ON (b.location_id,b.topic_id)=(p_location,d.id)
   LEFT JOIN LATERAL (
     SELECT o.children FROM studio.studio_knowledge_overview_stamps o
     WHERE (o.location_id,o.topic_id)=(p_location,d.id) ORDER BY o.generation DESC LIMIT 1
   ) stamp ON true
 )
 SELECT EXISTS (SELECT FROM briefs WHERE id=p_topic AND stale IS NOT NULL)
   AND studio.studio_knowledge_research_topic_visible(p_location,p_topic)
   AND NOT EXISTS (
     SELECT FROM briefs b
     WHERE (b.id=p_topic OR b.children IS NOT NULL OR b.summary<>'')
       AND (
         NOT studio.studio_knowledge_research_topic_visible(p_location,b.id)
         OR CASE WHEN b.pinned AND cardinality(b.cited_insight_ids)=0 THEN false
           ELSE b.stale IS DISTINCT FROM false
             OR b.children IS DISTINCT FROM studio.studio_knowledge_overview_children(p_location,b.id)
             OR EXISTS (
               SELECT FROM (
                 SELECT key::uuid AS id FROM jsonb_each(b.children->'statements')
                 UNION SELECT unnest(b.cited_insight_ids)
               ) ref
               WHERE NOT EXISTS (SELECT FROM studio.studio_knowledge_research_evidence e
                   WHERE (e.location_id,e.statement_id)=(p_location,ref.id))
                 OR EXISTS (
                   SELECT FROM studio.studio_knowledge_current_facts i
                   JOIN studio.studio_knowledge_statement_evidence e
                     ON (e.location_id,e.statement_id,e.revision_no)=(i.location_id,i.id,i.version)
                   WHERE (i.location_id,i.id)=(p_location,ref.id)
                     AND NOT EXISTS (SELECT FROM studio.studio_knowledge_research_evidence visible
                       WHERE (visible.location_id,visible.statement_id,visible.version,visible.evidence_id)
                         =(e.location_id,e.statement_id,e.revision_no,e.evidence_id))
                 )
             )
           END
       )
   )
$$;

DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_search_knowledge(text,text,uuid,text)'::regprocedure);
  patched:=replace(def,'studio.studio_knowledge_statement_heads i','studio.studio_knowledge_current_facts i');
  patched:=replace(patched,'studio.studio_knowledge_code_current(p_location,i.id)',
    'studio.studio_knowledge_code_revision_current(p_location,i.id,i.version)');
  patched:=replace(patched,$old$NOT EXISTS (SELECT 1 FROM unnest(b.cited_insight_ids) cid WHERE NOT studio.studio_knowledge_code_current(p_location,cid))$old$,
    $new$studio.studio_knowledge_research_brief_current(p_location,t.id)$new$);
  patched:=replace(patched,$old$SELECT m.id,m.rank,left(m.statement,280)$old$,$new$SELECT m.id,m.version AS revision,m.rank,left(m.statement,280)$new$);
  patched:=replace(patched,'studio.studio_knowledge_statement_evidence x','studio.studio_knowledge_research_evidence x');
  patched:=replace(patched,'x.revision_no=m.version','x.version=m.version');
  patched:=regexp_replace(patched,$old$SELECT x.evidence_id AS evidence_id,s.id AS source_id,[\s\S]+?END,x.evidence_id LIMIT 1$old$,
    $new$SELECT x.evidence_id,x.source_id,x.unverified_by_code,left(x.title,140) AS title,left(x.quote,450) AS quote,
       CASE WHEN x.payload->>'start_sec' ~ '^[0-9]{1,9}(\.[0-9]{1,6})?$' THEN (x.payload->>'start_sec')::numeric END AS at
     FROM studio.studio_knowledge_research_evidence x
     WHERE (x.location_id,x.statement_id,x.version)=(p_location,m.id,m.version)
     ORDER BY CASE x.authority WHEN 'internal' THEN 0 WHEN 'official' THEN 1 WHEN 'expert' THEN 2 ELSE 3 END,x.evidence_id LIMIT 1$new$);
  IF position('x.quote,450' IN patched)=0 OR position('studio_knowledge_research_brief_current' IN patched)=0
    THEN RAISE EXCEPTION 'Missing draft search evidence or brief'; END IF;
  EXECUTE patched;
END $migration$;

REVOKE ALL ON studio.studio_knowledge_revision_code,studio.studio_knowledge_research_evidence FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION studio.studio_knowledge_code_revision_current(text,uuid,bigint),
  studio.studio_knowledge_research_topic_visible(text,uuid),studio.studio_knowledge_research_brief_current(text,uuid),
  studio.studio_knowledge_research_findings(text,uuid[],text[],integer),studio.studio_search_knowledge(text,text,uuid,text)
  FROM PUBLIC,anon,authenticated,service_role;
-- Both functions run behind the server's signed-in Location check.
ALTER FUNCTION studio.studio_search_knowledge(text,text,uuid,text) SECURITY DEFINER;
ALTER FUNCTION studio.studio_knowledge_research_findings(text,uuid[],text[],integer) SECURITY DEFINER;
GRANT EXECUTE ON FUNCTION studio.studio_search_knowledge(text,text,uuid,text),
  studio.studio_knowledge_research_findings(text,uuid[],text[],integer),studio.studio_knowledge_research_brief_current(text,uuid)
  TO service_role;
