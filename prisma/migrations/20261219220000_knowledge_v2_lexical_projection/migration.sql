-- Install the projection and its write-through triggers atomically, including under autocommit.
DO $migration$
DECLARE trgm_schema text;
BEGIN
  SELECT n.nspname INTO STRICT trgm_schema
  FROM pg_catalog.pg_extension e JOIN pg_catalog.pg_namespace n ON n.oid=e.extnamespace
  WHERE e.extname='pg_trgm';

  LOCK TABLE studio.studio_knowledge_statements, studio.studio_knowledge_statement_revisions
    IN SHARE ROW EXCLUSIVE MODE;

  CREATE TABLE studio.studio_knowledge_lexical_heads (
    location_id text NOT NULL,
    statement_id uuid NOT NULL,
    subject_id uuid NOT NULL,
    topic_id uuid NOT NULL,
    revision_no bigint NOT NULL,
    full_text text NOT NULL,
    document tsvector NOT NULL,
    PRIMARY KEY (location_id,statement_id),
    FOREIGN KEY (location_id,statement_id,revision_no)
      REFERENCES studio.studio_knowledge_statement_revisions(location_id,statement_id,revision_no),
    FOREIGN KEY (location_id,topic_id,subject_id) REFERENCES studio.studio_knowledge_topics(location_id,id,subject_id)
  );
  ALTER TABLE studio.studio_knowledge_lexical_heads ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON studio.studio_knowledge_lexical_heads FROM PUBLIC,anon,authenticated,service_role;

  CREATE VIEW studio.studio_knowledge_lexical_input AS
  SELECT h.location_id,h.id AS statement_id,h.subject_id,h.topic_id,h.version AS revision_no,h.statement AS full_text,
    setweight(to_tsvector('pg_catalog.english',coalesce(h.levels->>'headline','')), 'A')
    || setweight(jsonb_to_tsvector('pg_catalog.english',coalesce(bullets.texts,'[]'),'["string"]'), 'B')
    || setweight(h.statement_search, 'C') AS document
  FROM studio.studio_knowledge_statement_heads h
  CROSS JOIN LATERAL (
    SELECT jsonb_agg(CASE jsonb_typeof(value) WHEN 'string' THEN value ELSE value->'text' END ORDER BY ordinal) AS texts
    FROM jsonb_array_elements(CASE jsonb_typeof(h.levels->'bullets')
      WHEN 'array' THEN h.levels->'bullets' ELSE '[]' END) WITH ORDINALITY AS b(value,ordinal)
  ) bullets
  WHERE h.status='approved' AND h.superseded_by IS NULL AND h.subject_id IS NOT NULL;
  REVOKE ALL ON studio.studio_knowledge_lexical_input FROM PUBLIC,anon,authenticated,service_role;

  CREATE FUNCTION studio.studio_sync_knowledge_lexical_head() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $trigger$
  DECLARE statement_key uuid;
  BEGIN
    IF TG_RELID='studio.studio_knowledge_statement_revisions'::regclass THEN
      statement_key:=NEW.statement_id;
      -- A native Add creates the Statement before its first revision.
      PERFORM 1 FROM studio.studio_knowledge_statements s
      WHERE (s.location_id,s.id,s.head_revision)=(NEW.location_id,statement_key,NEW.revision_no)
      FOR NO KEY UPDATE;
      IF NOT FOUND THEN RETURN NULL; END IF;
    ELSE
      statement_key:=NEW.id;
    END IF;
    INSERT INTO studio.studio_knowledge_lexical_heads
    SELECT * FROM studio.studio_knowledge_lexical_input i WHERE (i.location_id,i.statement_id)=(NEW.location_id,statement_key)
    ON CONFLICT (location_id,statement_id) DO UPDATE SET
      subject_id=excluded.subject_id,topic_id=excluded.topic_id,revision_no=excluded.revision_no,
      full_text=excluded.full_text,document=excluded.document;
    IF NOT FOUND THEN
      DELETE FROM studio.studio_knowledge_lexical_heads WHERE (location_id,statement_id)=(NEW.location_id,statement_key);
    END IF;
    RETURN NULL;
  END $trigger$;
  REVOKE ALL ON FUNCTION studio.studio_sync_knowledge_lexical_head() FROM PUBLIC,anon,authenticated,service_role;

  CREATE TRIGGER studio_sync_knowledge_lexical_statement
  AFTER INSERT OR UPDATE OF subject_id,topic_id,status,superseded_by,head_revision
  ON studio.studio_knowledge_statements FOR EACH ROW EXECUTE FUNCTION studio.studio_sync_knowledge_lexical_head();
  CREATE TRIGGER studio_sync_knowledge_lexical_revision
  AFTER INSERT ON studio.studio_knowledge_statement_revisions
  FOR EACH ROW EXECUTE FUNCTION studio.studio_sync_knowledge_lexical_head();

  INSERT INTO studio.studio_knowledge_lexical_heads SELECT * FROM studio.studio_knowledge_lexical_input;
  CREATE INDEX studio_knowledge_lexical_scope_idx ON studio.studio_knowledge_lexical_heads(location_id,subject_id,topic_id);
  CREATE INDEX studio_knowledge_lexical_document_idx ON studio.studio_knowledge_lexical_heads USING gin(document);
  EXECUTE format('CREATE INDEX studio_knowledge_lexical_trigram_idx ON studio.studio_knowledge_lexical_heads USING gin(full_text %I.gin_trgm_ops)',trgm_schema);
  ANALYZE studio.studio_knowledge_lexical_heads;

  EXECUTE format($definition$
  CREATE OR REPLACE FUNCTION studio.studio_knowledge_statement_search(
    p_location text,p_subject uuid,p_root uuid,p_desc boolean,p_query text,p_as_of date,p_related uuid,
    p_offset integer,p_limit integer
  ) RETURNS jsonb LANGUAGE sql STABLE SET search_path='' SET pg_trgm.similarity_threshold='0.23' AS $search$
  WITH RECURSIVE branch AS (
    SELECT id,payload->>'name' AS name FROM studio.studio_knowledge_topics
    WHERE location_id=p_location AND subject_id=p_subject AND id=p_root
    UNION ALL
    SELECT t.id,t.payload->>'name' FROM studio.studio_knowledge_topics t JOIN branch b ON t.parent_id=b.id
    WHERE p_desc AND t.location_id=p_location AND t.subject_id=p_subject
  ), query AS (
    SELECT CASE WHEN quoted THEN websearch_to_tsquery('pg_catalog.english',p_query)
      ELSE studio.studio_knowledge_search_query(p_query) END AS ts,quoted
    FROM (SELECT p_query ~ '"[^"]+"' AS quoted) input
  ),
  eligible AS MATERIALIZED (
    SELECT s.id,s.topic_id,s.head_revision,s.valid_from,b.name FROM studio.studio_knowledge_statements s JOIN branch b ON b.id=s.topic_id
    WHERE s.location_id=p_location AND s.subject_id=p_subject
      AND CASE WHEN p_as_of IS NULL THEN s.status='approved' AND s.superseded_by IS NULL
           AND studio.studio_knowledge_code_current(p_location,s.id)
        ELSE s.status IN ('approved','superseded') AND s.valid_from::date<=p_as_of
          AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_statements n WHERE n.location_id=s.location_id
            AND n.id=s.superseded_by AND n.valid_from::date<=p_as_of) END
      AND (p_related IS NULL OR EXISTS (SELECT 1 FROM studio.studio_knowledge_insight_entities a
          JOIN studio.studio_knowledge_insight_entities c ON c.location_id=a.location_id AND c.entity_id=a.entity_id
          WHERE a.location_id=s.location_id AND a.insight_id=s.id AND c.insight_id=p_related))
  ), lexical AS MATERIALIZED (
    SELECT d.statement_id AS id,d.revision_no,d.full_text,d.document
    FROM studio.studio_knowledge_lexical_heads d CROSS JOIN query q
    WHERE p_as_of IS NULL AND d.location_id=p_location AND d.subject_id=p_subject
      AND (d.document @@ q.ts OR (NOT q.quoted AND d.full_text OPERATOR(%1$I.%%) p_query))
  ), candidates AS (
    SELECT e.id FROM eligible e JOIN lexical l ON (l.id,l.revision_no)=(e.id,e.head_revision)
    UNION
    -- Preserve topic and entity matches used by existing callers.
    SELECT e.id FROM eligible e CROSS JOIN query q
    WHERE to_tsvector('pg_catalog.english',e.name) @@ q.ts
      OR EXISTS(SELECT 1 FROM studio.studio_knowledge_insight_entities l
        JOIN studio.studio_knowledge_entities ent ON ent.location_id=l.location_id AND ent.id=l.entity_id
        WHERE l.location_id=p_location AND l.insight_id=e.id
          AND (to_tsvector('pg_catalog.english',ent.name) @@ q.ts OR (NOT q.quoted AND %1$I.similarity(ent.name,p_query)>=0.25)))
    UNION
    -- Date-limited search still uses the saved historical revision text.
    SELECT e.id FROM eligible e JOIN studio.studio_knowledge_statement_revisions r
      ON (r.location_id,r.statement_id,r.revision_no)=(p_location,e.id,e.head_revision)
    CROSS JOIN query q
    WHERE p_as_of IS NOT NULL AND (to_tsvector('pg_catalog.english',r.full_text) @@ q.ts
      OR (NOT q.quoted AND %1$I.similarity(r.full_text,p_query)>=0.23))
  ), ranked AS (
    SELECT e.*,r.full_text,
      ts_rank(CASE WHEN p_as_of IS NOT NULL THEN to_tsvector('pg_catalog.english',r.full_text)
        ELSE coalesce(d.document,''::tsvector) END,q.ts,32)+%1$I.similarity(r.full_text,p_query) AS rank
    FROM candidates c JOIN eligible e ON e.id=c.id
    JOIN studio.studio_knowledge_statement_revisions r
      ON (r.location_id,r.statement_id,r.revision_no)=(p_location,e.id,e.head_revision)
    LEFT JOIN studio.studio_knowledge_lexical_heads d ON p_as_of IS NULL
      AND (d.location_id,d.subject_id,d.statement_id,d.revision_no)=(p_location,p_subject,e.id,e.head_revision)
    CROSS JOIN query q
    ORDER BY rank DESC,e.id OFFSET p_offset LIMIT p_limit+1
  ), page AS (
    SELECT i.rank,i.id,jsonb_build_object('id',i.id,'revision',i.head_revision,'topicId',i.topic_id,
      'path',studio.studio_knowledge_agent_path(p_location,p_subject,i.topic_id),'snippet',i.full_text,
      'validFrom',i.valid_from,'evidenceRefs',studio.studio_knowledge_statement_evidence_ids(p_location,i.id,i.head_revision)) AS item
    FROM ranked i ORDER BY rank DESC,id LIMIT p_limit
  )
  SELECT jsonb_build_object('items',coalesce((SELECT jsonb_agg(item ORDER BY rank DESC,id) FROM page),'[]'),
    'eligibleCount',(SELECT count(*) FROM eligible),'hasMore',(SELECT count(*)>p_limit FROM ranked),
    'mode','fts_trigram')
  $search$;
  $definition$,trgm_schema);
END $migration$;
