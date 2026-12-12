-- Install the projection without sealing rows that legacy writers can still change or delete.
-- Run the copy only in a rollback rehearsal or at the final writer barrier.
-- Some legacy records have no recorded authority. Keep it unknown and require authority for new records.
ALTER TABLE studio.studio_knowledge_statements
  ALTER COLUMN authority DROP NOT NULL,
  ADD CONSTRAINT studio_knowledge_statement_native_authority CHECK (legacy_insight_id IS NOT NULL OR authority IS NOT NULL);
ALTER TABLE studio.studio_knowledge_statement_evidence
  ALTER COLUMN authority DROP NOT NULL,
  ADD CONSTRAINT studio_knowledge_statement_evidence_native_authority CHECK (legacy_evidence_id IS NOT NULL OR authority IS NOT NULL);

CREATE VIEW studio.studio_knowledge_baseline_statements AS
SELECT location_id, id, id AS legacy_insight_id, subject_id, topic_id, status, source_id,
  authority, lens, valid_from, payload, superseded_by, version AS head_revision
FROM studio.studio_knowledge_insights;

CREATE VIEW studio.studio_knowledge_baseline_revisions AS
SELECT i.location_id, i.id AS statement_id, i.version AS revision_no, i.statement AS full_text,
  l.levels, l.state AS level_state, 'legacy snapshot'::text AS reason, i.status AS original_status,
  NULL::text AS actor_clerk_user_id, NULL::text AS actor_app, NULL::timestamptz AS created_at
FROM studio.studio_knowledge_insights i
LEFT JOIN studio.studio_knowledge_reading_levels l
  ON (l.location_id,l.target_id)=(i.location_id,i.id) AND l.target_kind='takeaway';

-- The retired extraction workflow saved complete units in its review snapshot.
-- Verify a single-unit citation only when its saved offsets select the exact original bytes.
CREATE FUNCTION studio.studio_knowledge_baseline_anchor(p_citation jsonb,p_units jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE matches jsonb[]; unit jsonb; body text; quote text; start_char integer; end_char integer;
BEGIN
  IF jsonb_typeof(p_units) IS DISTINCT FROM 'array' OR p_citation->>'end_unit_id' IS NOT NULL
    OR coalesce(p_citation->>'unit_char_start','') !~ '^[0-9]{1,9}$'
    OR coalesce(p_citation->>'unit_char_end','') !~ '^[0-9]{1,9}$' THEN
    RETURN NULL;
  END IF;
  SELECT array_agg(u) INTO matches FROM jsonb_array_elements(p_units) u
  WHERE u->>'id'=p_citation->>'unit_id';
  IF cardinality(matches) IS DISTINCT FROM 1 THEN RETURN NULL; END IF;
  unit:=matches[1];
  body:=unit->>'text';
  quote:=p_citation->>'quote';
  start_char:=(p_citation->>'unit_char_start')::integer;
  end_char:=(p_citation->>'unit_char_end')::integer;
  IF quote IS NULL OR quote='' OR end_char<=start_char OR end_char>char_length(body)
    OR convert_to(substr(body,start_char+1,end_char-start_char),'UTF8') IS DISTINCT FROM convert_to(quote,'UTF8')
    OR (p_citation->'unit_index',p_citation->>'original_unit_id',p_citation->>'evidence_type',
        p_citation->>'start_sec',p_citation->>'end_sec')
       IS DISTINCT FROM
       (unit->'unitIndex',unit->>'originalUnitId',unit->>'evidenceType',unit->>'startSeconds',unit->>'endSeconds') THEN
    RETURN NULL;
  END IF;
  IF unit->>'startChar' IS NOT NULL THEN
    IF unit->>'startChar' !~ '^[0-9]{1,9}$' THEN RETURN NULL; END IF;
    IF to_jsonb((unit->>'startChar')::bigint+start_char) IS DISTINCT FROM p_citation->'char_start'
      OR to_jsonb((unit->>'startChar')::bigint+end_char) IS DISTINCT FROM p_citation->'char_end' THEN
      RETURN NULL;
    END IF;
  END IF;
  RETURN jsonb_build_object('unitId',unit->>'id','unitHash',encode(sha256(convert_to(body,'UTF8')),'hex'),
    'startByte',octet_length(convert_to(left(body,start_char),'UTF8')),
    'endByte',octet_length(convert_to(left(body,end_char),'UTF8')));
END $$;
REVOKE ALL ON FUNCTION studio.studio_knowledge_baseline_anchor(jsonb,jsonb) FROM PUBLIC, anon, authenticated, service_role;

CREATE VIEW studio.studio_knowledge_baseline_evidence AS
SELECT e.location_id, e.insight_id AS statement_id, i.version AS revision_no,
  e.id AS evidence_id, e.id AS legacy_evidence_id, e.excerpt_id, e.source_id, e.payload,
  jsonb_strip_nulls(jsonb_build_object(
    'title', coalesce(r.title, nullif(x.meta->>'_title',''), CASE WHEN x.id IS NOT NULL THEN 'Evidence' END),
    'sourceKind', coalesce(s.kind, CASE WHEN r.id IS NOT NULL THEN 'library_item' END),
    'sourceName', s.name,
    'sourceLocator', s.locator,
    'sourceUrl', coalesce(e.payload->>'source_url', x.meta->>'_sourceUrl', r.source_url),
    'access', 'location',
    'libraryRecordId', coalesce(r.id,s.library_record_id),
    'position', x.position,
    'positionStatus', CASE WHEN a.anchor IS NOT NULL THEN 'verified' ELSE 'unverified' END,
    'anchor', a.anchor || jsonb_build_object('reviewId',b.id,'outlineId',o.id),
    'sourceVersion', coalesce(e.payload->'source_version',e.payload->'version'),
    'quote', e.payload->'quote',
    'excerptHash', x.content_hash,
    'excerptMetadata', x.meta
  )) AS snapshot,
  e.authority, 'unspecified'::text AS relation,
  NULL::text AS actor_clerk_user_id, NULL::text AS actor_app, x.created_at AS captured_at
FROM studio.studio_knowledge_evidence e
JOIN studio.studio_knowledge_insights i ON (i.location_id,i.id)=(e.location_id,e.insight_id)
LEFT JOIN studio.studio_knowledge_excerpts x ON (x.location_id,x.id)=(e.location_id,e.excerpt_id)
LEFT JOIN studio.studio_knowledge_subject_sources s ON (s.location_id,s.id)=(x.location_id,x.source_id)
LEFT JOIN studio.studio_records r ON (r.location_id,r.id)=(e.location_id,e.source_id)
LEFT JOIN studio.studio_knowledge_outlines o
  ON o.location_id=e.location_id AND o.source_id=e.source_id AND o.source_version::text=e.payload->>'source_version'
  AND o.id=CASE WHEN pg_input_is_valid(e.payload->>'outline_id','uuid') THEN (e.payload->>'outline_id')::uuid END
LEFT JOIN studio.studio_idea_reviews b
  ON b.location_id=e.location_id AND b.workflow='knowledge_extract' AND b.snapshot->>'mode'='outline'
  AND b.snapshot->>'inputId'=o.id::text AND b.result IS NOT NULL AND b.stale_at_completion IS FALSE
  AND b.id=CASE WHEN pg_input_is_valid(e.payload->>'extraction_id','uuid') THEN (e.payload->>'extraction_id')::uuid END
CROSS JOIN LATERAL (
  SELECT studio.studio_knowledge_baseline_anchor(e.payload,b.snapshot->'units') AS anchor
) a;

REVOKE ALL ON studio.studio_knowledge_baseline_statements, studio.studio_knowledge_baseline_revisions,
  studio.studio_knowledge_baseline_evidence FROM PUBLIC, anon, authenticated, service_role;

-- Report both directions. An equal total can hide a changed row or a key in the wrong Location.
CREATE FUNCTION studio.studio_knowledge_baseline_differences()
RETURNS TABLE(metric text, differences bigint)
LANGUAGE sql STABLE SET search_path='' AS $$
  WITH statements AS (
    SELECT location_id,id,legacy_insight_id,subject_id,topic_id,status,source_id,authority,lens,
      valid_from,payload,superseded_by,head_revision
    FROM studio.studio_knowledge_statements
  ), revisions AS (
    SELECT location_id,statement_id,revision_no,full_text,levels,level_state,reason,original_status,
      actor_clerk_user_id,actor_app,created_at
    FROM studio.studio_knowledge_statement_revisions
  ), evidence AS (
    SELECT location_id,statement_id,revision_no,evidence_id,legacy_evidence_id,excerpt_id,source_id,
      payload,snapshot,authority,relation,actor_clerk_user_id,actor_app,captured_at
    FROM studio.studio_knowledge_statement_evidence
  )
  SELECT 'missing or changed statements', count(*) FROM (
    SELECT * FROM studio.studio_knowledge_baseline_statements EXCEPT SELECT * FROM statements
  ) d
  UNION ALL SELECT 'unexpected statements', count(*) FROM (
    SELECT * FROM statements EXCEPT SELECT * FROM studio.studio_knowledge_baseline_statements
  ) d
  UNION ALL SELECT 'missing or changed revisions', count(*) FROM (
    SELECT * FROM studio.studio_knowledge_baseline_revisions EXCEPT SELECT * FROM revisions
  ) d
  UNION ALL SELECT 'unexpected revisions', count(*) FROM (
    SELECT * FROM revisions EXCEPT SELECT * FROM studio.studio_knowledge_baseline_revisions
  ) d
  UNION ALL SELECT 'missing or changed evidence', count(*) FROM (
    SELECT * FROM studio.studio_knowledge_baseline_evidence EXCEPT SELECT * FROM evidence
  ) d
  UNION ALL SELECT 'unexpected evidence', count(*) FROM (
    SELECT * FROM evidence EXCEPT SELECT * FROM studio.studio_knowledge_baseline_evidence
  ) d
$$;

CREATE FUNCTION studio.studio_knowledge_copy_baseline() RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  -- Pause and drain app writers before calling. These locks also fence direct SQL writers and concurrent copies.
  LOCK TABLE studio.studio_knowledge_topics, studio.studio_knowledge_insights,
    studio.studio_knowledge_reading_levels, studio.studio_knowledge_evidence,
    studio.studio_knowledge_excerpts, studio.studio_knowledge_subject_sources, studio.studio_records,
    studio.studio_knowledge_outlines, studio.studio_idea_reviews IN SHARE MODE;
  LOCK TABLE studio.studio_knowledge_statements, studio.studio_knowledge_statement_revisions,
    studio.studio_knowledge_statement_evidence IN SHARE ROW EXCLUSIVE MODE;

  INSERT INTO studio.studio_knowledge_statements
    (location_id,id,legacy_insight_id,subject_id,topic_id,status,source_id,authority,lens,valid_from,payload,superseded_by,head_revision)
  SELECT b.* FROM studio.studio_knowledge_baseline_statements b
  WHERE NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_statements s WHERE (s.location_id,s.id)=(b.location_id,b.id));

  INSERT INTO studio.studio_knowledge_statement_revisions
    (location_id,statement_id,revision_no,full_text,levels,level_state,reason,original_status,actor_clerk_user_id,actor_app,created_at)
  SELECT b.* FROM studio.studio_knowledge_baseline_revisions b
  WHERE NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_statement_revisions r
    WHERE (r.location_id,r.statement_id,r.revision_no)=(b.location_id,b.statement_id,b.revision_no));

  -- The history trigger allows links only in the transaction that creates the revision.
  INSERT INTO studio.studio_knowledge_statement_evidence
    (location_id,statement_id,revision_no,evidence_id,legacy_evidence_id,excerpt_id,source_id,payload,snapshot,
      authority,relation,actor_clerk_user_id,actor_app,captured_at)
  SELECT b.* FROM studio.studio_knowledge_baseline_evidence b
  WHERE NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_statement_evidence e
    WHERE (e.location_id,e.statement_id,e.revision_no,e.evidence_id)=(b.location_id,b.statement_id,b.revision_no,b.evidence_id));

  IF EXISTS (SELECT 1 FROM studio.studio_knowledge_baseline_differences() WHERE differences<>0) THEN
    RAISE EXCEPTION 'Knowledge baseline differs from legacy storage' USING ERRCODE='55000';
  END IF;
END $$;

REVOKE ALL ON FUNCTION studio.studio_knowledge_baseline_differences(), studio.studio_knowledge_copy_baseline()
  FROM PUBLIC, anon, authenticated, service_role;

-- Changing this database-owned gate is part of the future transactional writer cutover.
CREATE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$ SELECT false $$;
REVOKE ALL ON FUNCTION studio.studio_knowledge_v2_reader_enabled() FROM PUBLIC, anon, authenticated, service_role;

CREATE VIEW studio.studio_knowledge_statement_heads AS
SELECT s.*, r.revision_no AS version, r.full_text AS statement,
  to_tsvector('pg_catalog.english',r.full_text) AS statement_search, r.levels, r.level_state
FROM studio.studio_knowledge_statements s
JOIN studio.studio_knowledge_statement_revisions r
  ON (r.location_id,r.statement_id,r.revision_no)=(s.location_id,s.id,s.head_revision);
REVOKE ALL ON studio.studio_knowledge_statement_heads FROM PUBLIC, anon, authenticated, service_role;

CREATE INDEX studio_knowledge_statement_evidence_id_idx
  ON studio.studio_knowledge_statement_evidence(location_id,evidence_id);

CREATE FUNCTION studio.studio_knowledge_statement_evidence_ids(p_location text,p_statement uuid,p_revision bigint)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('evidenceId',e.evidence_id,'sourceRevisionId',e.evidence_id) ORDER BY e.evidence_id),'[]')
 FROM (SELECT evidence_id FROM studio.studio_knowledge_statement_evidence
   WHERE (location_id,statement_id,revision_no)=(p_location,p_statement,p_revision) ORDER BY evidence_id LIMIT 12) e
$$;

-- Match legacy lexical ranking and pagination using the projected revision text.
DO $migration$
DECLARE ext text;
BEGIN
 SELECT n.nspname INTO STRICT ext FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace WHERE e.extname='pg_trgm';
 EXECUTE format($definition$
 CREATE FUNCTION studio.studio_knowledge_statement_search(
   p_location text,p_subject uuid,p_root uuid,p_desc boolean,p_query text,p_as_of date,p_related uuid,
   p_offset integer,p_limit integer
 ) RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $fn$
 WITH RECURSIVE branch AS (
   SELECT id,payload->>'name' AS name FROM studio.studio_knowledge_topics
   WHERE location_id=p_location AND subject_id=p_subject AND id=p_root
   UNION ALL
   SELECT t.id,t.payload->>'name' FROM studio.studio_knowledge_topics t JOIN branch b ON t.parent_id=b.id
   WHERE p_desc AND t.location_id=p_location AND t.subject_id=p_subject
 ), query AS (SELECT studio.studio_knowledge_search_query(p_query) AS ts),
 eligible AS MATERIALIZED (
   SELECT i.*,b.name FROM studio.studio_knowledge_statement_heads i JOIN branch b ON b.id=i.topic_id
   WHERE i.location_id=p_location AND i.subject_id=p_subject
     AND CASE WHEN p_as_of IS NULL THEN i.status='approved' AND i.superseded_by IS NULL
          AND studio.studio_knowledge_code_current(p_location,i.id)
       ELSE i.status IN ('approved','superseded') AND i.valid_from::date<=p_as_of
         AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_statement_heads n WHERE n.location_id=i.location_id
           AND n.id=i.superseded_by AND n.valid_from::date<=p_as_of) END
     AND (p_related IS NULL OR EXISTS (SELECT 1 FROM studio.studio_knowledge_insight_entities a
         JOIN studio.studio_knowledge_insight_entities c ON c.location_id=a.location_id AND c.entity_id=a.entity_id
         WHERE a.location_id=i.location_id AND a.insight_id=i.id AND c.insight_id=p_related))
 ), ranked AS (
   SELECT i.*,ts_rank(i.statement_search,q.ts,32)+%1$I.similarity(i.statement,p_query) AS rank
   FROM eligible i CROSS JOIN query q
   WHERE i.statement_search @@ q.ts OR %1$I.similarity(i.statement,p_query)>=0.23
      OR to_tsvector('pg_catalog.english',i.name) @@ q.ts
      OR EXISTS(SELECT 1 FROM studio.studio_knowledge_insight_entities l
       JOIN studio.studio_knowledge_entities e ON e.location_id=l.location_id AND e.id=l.entity_id
       WHERE l.location_id=i.location_id AND l.insight_id=i.id
         AND (to_tsvector('pg_catalog.english',e.name) @@ q.ts OR %1$I.similarity(e.name,p_query)>=0.25))
   ORDER BY rank DESC,i.id OFFSET p_offset LIMIT p_limit+1
 ), page AS (
   SELECT i.rank, i.id, jsonb_build_object('id',i.id,'revision',i.version,'topicId',i.topic_id,
     'path',studio.studio_knowledge_agent_path(p_location,p_subject,i.topic_id),'snippet',i.statement,
     'validFrom',i.valid_from,'evidenceRefs',studio.studio_knowledge_statement_evidence_ids(p_location,i.id,i.version)) AS item
   FROM ranked i ORDER BY rank DESC,id LIMIT p_limit
 )
 SELECT jsonb_build_object('items',coalesce((SELECT jsonb_agg(item ORDER BY rank DESC,id) FROM page),'[]'),
   'eligibleCount',(SELECT count(*) FROM eligible),'hasMore',(SELECT count(*)>p_limit FROM ranked),
   'mode','fts_trigram')
 $fn$;
 $definition$,ext);
END $migration$;

-- The v2 branch reads statement heads and their evidence. Topic hierarchy and briefs remain shared.
CREATE FUNCTION studio.studio_knowledge_read_v2(p_location text,p_subject uuid,p_tool text,a jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE root uuid:=coalesce((a->>'rootId')::uuid,p_subject); section uuid; offset_n integer:=0;
 page_size integer:=10; cap uuid:=md5('knowledge-reader:'||p_location||':'||p_subject)::uuid; result jsonb; path jsonb;
 i studio.studio_knowledge_statement_heads%rowtype; t studio.studio_knowledge_topics%rowtype;
 b studio.studio_knowledge_briefs%rowtype; levels jsonb; level_state text; section_text text; level_name text; rev bigint;
BEGIN
 IF a ? 'cursor' THEN
   IF a->>'cursor' !~ '^[0-9]{1,6}_[a-f0-9]{64}$' THEN RAISE EXCEPTION 'Invalid cursor' USING ERRCODE='KA004'; END IF;
   offset_n:=split_part(a->>'cursor','_',1)::integer;
   IF studio.studio_knowledge_agent_cursor(cap,p_tool,a,offset_n)<>a->>'cursor' THEN
     RAISE EXCEPTION 'Cursor does not belong to this request' USING ERRCODE='KA004';
   END IF;
 END IF;
 IF p_tool IN ('list_outline','search_knowledge') THEN
   path:=studio.studio_knowledge_agent_path(p_location,p_subject,root);
   IF path IS NULL THEN RAISE EXCEPTION 'Topic unavailable in this subject' USING ERRCODE='KA001'; END IF;
 END IF;
 CASE p_tool
 WHEN 'list_outline' THEN
   WITH RECURSIVE tree AS (
     SELECT kt.id,kt.parent_id,kt.payload,studio.studio_knowledge_agent_topic_version(kt) AS version,0 AS depth FROM studio.studio_knowledge_topics kt
     WHERE kt.location_id=p_location AND kt.subject_id = p_subject AND kt.id=root
     UNION ALL SELECT child.id,child.parent_id,child.payload,studio.studio_knowledge_agent_topic_version(child),tree.depth+1
     FROM studio.studio_knowledge_topics child JOIN tree ON child.parent_id=tree.id
     WHERE child.location_id=p_location AND child.subject_id = p_subject
   ), counts AS (
     SELECT ki.topic_id,count(*) AS total FROM studio.studio_knowledge_statement_heads ki JOIN tree ON tree.id=ki.topic_id
     WHERE ki.location_id=p_location AND ki.status='approved' AND ki.superseded_by IS NULL
       AND studio.studio_knowledge_code_current(p_location,ki.id) GROUP BY ki.topic_id
   ), page AS (
     SELECT tree.id,tree.parent_id,tree.payload->>'name' AS name,tree.version,tree.depth,
       studio.studio_knowledge_agent_path(p_location,p_subject,tree.id) AS path,
       nullif(kb.headline,'') AS headline,coalesce(c.total,0) AS "directCount"
     FROM tree LEFT JOIN counts c ON c.topic_id=tree.id
     LEFT JOIN studio.studio_knowledge_briefs kb ON kb.location_id=p_location AND kb.topic_id=tree.id
     WHERE tree.depth<=coalesce((a->>'depth')::integer,8)
     ORDER BY tree.depth,tree.id OFFSET offset_n LIMIT page_size+1
   )
   SELECT jsonb_build_object('rootId',root,'path',path,'approvedCount',coalesce((SELECT sum(total) FROM counts),0),
     'topicCount',(SELECT count(*) FROM tree),'hasMore',(SELECT count(*)>page_size FROM page),
     'items',coalesce((SELECT jsonb_agg(to_jsonb(p)) FROM (SELECT * FROM page LIMIT page_size) p),'[]')) INTO result;
 WHEN 'search_knowledge' THEN
   section:=(a->>'relatedTo')::uuid;
   IF section IS NOT NULL AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_statement_heads
      WHERE location_id=p_location AND subject_id = p_subject AND id=section AND status='approved') THEN
     RAISE EXCEPTION 'Related section unavailable' USING ERRCODE='KA001';
   END IF;
   page_size:=coalesce((a->>'limit')::int,8);
   result:=studio.studio_knowledge_statement_search(p_location,p_subject,root,
     coalesce((a->>'includeDescendants')::boolean,true),a->>'query',(a->>'asOf')::date,section,offset_n,page_size);
 WHEN 'read_section' THEN
   section:=(a->>'id')::uuid;
   level_name:=coalesce(a->>'level','full');
   IF offset_n<>0 THEN RAISE EXCEPTION 'There is no next section page' USING ERRCODE='KA004'; END IF;
   SELECT * INTO i FROM studio.studio_knowledge_statement_heads WHERE location_id=p_location AND subject_id = p_subject AND id=section
     AND ((status='approved' AND superseded_by IS NULL AND studio.studio_knowledge_code_current(p_location,id))
       OR (status='superseded' AND a ? 'revision' AND version=(a->>'revision')::bigint));
   IF FOUND THEN
     rev:=i.version;
     path:=studio.studio_knowledge_agent_path(p_location,p_subject,i.topic_id);
     levels:=i.levels;
     level_state:=i.level_state;
     section_text:=CASE level_name WHEN 'headline' THEN levels->>'headline' WHEN 'bullets' THEN (levels->'bullets')::text ELSE i.statement END;
     result:=jsonb_build_object('topicId',i.topic_id,'qualifiers',jsonb_build_object('authority',i.authority,
       'lens',i.lens,'validFrom',i.valid_from,'kind',i.payload->>'kind'),
       'evidenceRefs',studio.studio_knowledge_statement_evidence_ids(p_location,i.id,i.version),
       'linkedSectionIds',coalesce((SELECT jsonb_agg(linked.id ORDER BY linked.id) FROM (
         SELECT other.id FROM studio.studio_knowledge_takeaway_links l
         JOIN studio.studio_knowledge_statement_heads other ON other.location_id=l.location_id
           AND other.id=CASE WHEN l.from_id=i.id THEN l.to_id ELSE l.from_id END
         WHERE l.location_id=p_location AND (l.from_id=i.id OR l.to_id=i.id)
           AND other.subject_id = p_subject AND other.status='approved' AND other.superseded_by IS NULL
           AND studio.studio_knowledge_code_current(p_location,other.id)
         UNION
         SELECT other.id FROM studio.studio_knowledge_insight_entities l
         JOIN studio.studio_knowledge_insight_entities e ON e.location_id=l.location_id AND e.entity_id=l.entity_id
         JOIN studio.studio_knowledge_statement_heads other ON other.location_id=e.location_id AND other.id=e.insight_id
         WHERE l.location_id=p_location AND l.insight_id=i.id AND other.subject_id = p_subject
           AND other.status='approved' AND other.id<>i.id ORDER BY id LIMIT 12) linked),'[]'));
   ELSE
     SELECT * INTO t FROM studio.studio_knowledge_topics WHERE location_id=p_location AND subject_id = p_subject AND id=section;
     IF NOT FOUND THEN RAISE EXCEPTION 'Section unavailable in this subject' USING ERRCODE='KA001'; END IF;
     SELECT * INTO b FROM studio.studio_knowledge_briefs WHERE location_id=p_location AND topic_id=t.id;
     SELECT l.levels,l.state INTO levels,level_state FROM studio.studio_knowledge_reading_levels l
     WHERE location_id=p_location AND target_kind='topic' AND target_id=t.id;
     section_text:=CASE level_name WHEN 'headline' THEN nullif(b.headline,'') WHEN 'bullets' THEN (levels->'bullets')::text ELSE nullif(b.brief,'') END;
     rev:=studio.studio_knowledge_agent_topic_version(t);
     path:=studio.studio_knowledge_agent_path(p_location,p_subject,t.id);
     result:=jsonb_build_object('linkedSectionIds','[]'::jsonb,'evidenceRefs','[]'::jsonb);
   END IF;
   IF a ? 'revision' AND rev<>(a->>'revision')::bigint THEN
      RAISE EXCEPTION 'Requested version unavailable' USING ERRCODE='KA002';
   END IF;
   result:=result||jsonb_build_object('id',section,'revision',rev,'path',path,'level',level_name,'text',section_text,
     'derivationStatus',coalesce(level_state,CASE WHEN section_text IS NULL THEN 'missing' ELSE 'ready' END),'hasMore',false);
 WHEN 'read_source_chunk' THEN
   SELECT jsonb_build_object('sourceRevisionId',e.evidence_id,'chunkId',e.evidence_id,'text',e.payload->>'quote',
     'metadata',jsonb_build_object('title',coalesce(e.snapshot->>'title',rec.title),'kind','approved_citation'),
     'hasMore',false) INTO result
   FROM studio.studio_knowledge_statement_evidence e
   JOIN studio.studio_knowledge_statements s ON (s.location_id,s.id)=(e.location_id,e.statement_id)
   JOIN LATERAL studio.studio_knowledge_source_record(e.location_id,e.source_id) rec ON NOT rec.archived
   WHERE e.location_id=p_location AND s.subject_id=p_subject AND s.status IN ('approved','superseded')
     AND e.evidence_id=(a->>'sourceRevisionId')::uuid AND e.payload ? 'quote'
     AND (NOT a ? 'chunkId' OR e.evidence_id=(a->>'chunkId')::uuid) AND NOT a ? 'cursor'
   ORDER BY e.revision_no DESC,e.statement_id LIMIT 1;
   IF NOT FOUND THEN RAISE EXCEPTION 'Source revision unavailable for this run' USING ERRCODE='KA001'; END IF;
 ELSE
   RAISE EXCEPTION 'Unknown reader tool' USING ERRCODE='KA004';
 END CASE;
 RETURN (result-'hasMore')||jsonb_build_object('nextCursor',CASE WHEN (result->>'hasMore')::boolean
   THEN studio.studio_knowledge_agent_cursor(cap,p_tool,a-'chunkId',offset_n+page_size) END,
   'coverage',CASE WHEN (result->>'hasMore')::boolean THEN 'partial' ELSE 'complete' END);
END $$;

REVOKE ALL ON FUNCTION studio.studio_knowledge_read_v2(text,uuid,text,jsonb),
  studio.studio_knowledge_statement_search(text,uuid,uuid,boolean,text,date,uuid,integer,integer),
  studio.studio_knowledge_statement_evidence_ids(text,uuid,bigint) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_read(p_location text,p_subject uuid,p_tool text,p_input jsonb,p_audience text DEFAULT 'owner')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j studio.studio_jobs; intake studio.studio_knowledge_agent_intakes; result jsonb;
BEGIN
 IF p_tool IS NULL OR p_tool NOT IN ('list_outline','search_knowledge','read_section','read_source_chunk') THEN RAISE EXCEPTION 'Unknown reader tool' USING ERRCODE='KA004'; END IF;
 IF p_audience IS NULL OR p_audience NOT IN ('owner','public') THEN RAISE EXCEPTION 'Unknown audience' USING ERRCODE='KA004'; END IF;
 IF p_audience='public' AND p_tool='read_source_chunk' THEN RAISE EXCEPTION 'Source text is not available for public use' USING ERRCODE='KA001'; END IF;
 IF NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=p_subject AND subject_id=id) THEN
   RAISE EXCEPTION 'Subject unavailable' USING ERRCODE='KA001';
 END IF;
 IF studio.studio_knowledge_v2_reader_enabled() THEN
   result:=studio.studio_knowledge_read_v2(p_location,p_subject,p_tool,coalesce(p_input,'{}'));
 ELSE
   j.location_id:=p_location;
   j.payload:=jsonb_build_object('subjectId',p_subject);
   intake.capability:=md5('knowledge-reader:'||p_location||':'||p_subject)::uuid;
   result:=studio.studio_knowledge_agent_tool_before_duplicate_guard(j,intake,p_tool,coalesce(p_input,'{}'));
 END IF;
 IF p_audience='public' THEN
   result:=result-'evidenceRefs';
   IF jsonb_typeof(result->'items')='array' THEN
     result:=jsonb_set(result,'{items}',(SELECT coalesce(jsonb_agg(i-'evidenceRefs'),'[]') FROM jsonb_array_elements(result->'items') i));
   END IF;
 END IF;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION studio.studio_knowledge_read(text,uuid,text,jsonb,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION studio.studio_knowledge_read(text,uuid,text,jsonb,text) TO service_role;

-- Removes excerpts that no legacy citation, v2 evidence, takeaway, open proposal or active run uses once they are older than the retention.
CREATE OR REPLACE FUNCTION studio.studio_knowledge_prune_excerpts(p_location text, p_retention interval DEFAULT '30 days') RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE removed integer;
BEGIN
  PERFORM set_config('studio.knowledge_prune', 'on', true);
  WITH doomed AS (
    SELECT x.id FROM studio.studio_knowledge_excerpts x
    WHERE x.location_id = p_location AND x.created_at < clock_timestamp() - p_retention
      AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_evidence e WHERE e.location_id = x.location_id AND e.excerpt_id = x.id)
      AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_statement_evidence e
        WHERE (e.location_id,e.excerpt_id)=(x.location_id,x.id))
      AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_insights i WHERE i.location_id = x.location_id AND i.source_id = x.id)
      AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_updates u WHERE u.location_id = x.location_id
        AND u.status IN ('proposed', 'staged') AND u.evidence_refs::text LIKE '%' || x.id::text || '%')
      AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_agent_intakes it JOIN studio.studio_jobs j ON j.id = it.job_id
        WHERE it.location_id = x.location_id AND it.source_id = x.id AND j.status IN ('queued', 'running'))
  ), gone AS (
    DELETE FROM studio.studio_knowledge_excerpts x USING doomed d WHERE x.location_id = p_location AND x.id = d.id RETURNING 1
  ) SELECT count(*) INTO removed FROM gone;
  PERFORM set_config('studio.knowledge_prune', 'off', true);
  RETURN removed;
END $$;
