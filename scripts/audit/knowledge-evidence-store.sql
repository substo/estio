-- Read-only counts for the Knowledge evidence storage correction. Prints numbers only, never record text.
-- Run before and after the 20261218510000_studio_knowledge_evidence_store migration:
--   psql "$DIRECT_URL" -qAt -F ' = ' -f scripts/audit/knowledge-evidence-store.sql
-- Rows for the new tables read as "n/a" until the migration has created them.
WITH evidence_records AS (
  SELECT id FROM studio.studio_records
  WHERE kind = 'reference' AND (payload ? 'knowledgeWatch' OR payload ->> 'origin' IN ('owner_statement', 'owner_authored', 'learn_project'))
), metrics(position, metric, value) AS (
  VALUES
  (1, 'library reference records', (SELECT count(*)::text FROM studio.studio_records WHERE kind = 'reference')),
  (2, 'evidence records still in the Library', (SELECT count(*)::text FROM evidence_records)),
  (3, 'library summary jobs queued or running', (SELECT count(*)::text FROM studio.studio_jobs WHERE kind = 'studio.library_summary' AND status IN ('queued', 'running'))),
  (4, 'library summary jobs for evidence records', (SELECT count(*)::text FROM studio.studio_jobs j JOIN evidence_records e ON j.payload ->> 'recordId' = e.id::text WHERE j.kind = 'studio.library_summary')),
  (5, 'library summary requests for evidence records', (SELECT count(*)::text FROM studio.studio_library_summary_requests q JOIN evidence_records e ON e.id = q.record_id)),
  (6, 'knowledge coverage sources (mirrors)', (SELECT count(*)::text FROM studio.studio_knowledge_sources)),
  (7, 'knowledge coverage sources that mirror evidence records', (SELECT count(*)::text FROM studio.studio_knowledge_sources s JOIN evidence_records e ON e.id = s.id)),
  (8, 'subject sources', CASE WHEN to_regclass('studio.studio_knowledge_subject_sources') IS NULL THEN 'n/a'
     ELSE (xpath('/row/c/text()', query_to_xml('SELECT count(*) AS c FROM studio.studio_knowledge_subject_sources', false, true, '')))[1]::text END),
  (9, 'excerpts', CASE WHEN to_regclass('studio.studio_knowledge_excerpts') IS NULL THEN 'n/a'
     ELSE (xpath('/row/c/text()', query_to_xml('SELECT count(*) AS c FROM studio.studio_knowledge_excerpts', false, true, '')))[1]::text END),
  (10, 'citations', (SELECT count(*)::text FROM studio.studio_knowledge_evidence)),
  (11, 'citations with an excerpt', CASE WHEN to_regclass('studio.studio_knowledge_excerpts') IS NULL THEN 'n/a'
     ELSE (xpath('/row/c/text()', query_to_xml('SELECT count(*) AS c FROM studio.studio_knowledge_evidence WHERE excerpt_id IS NOT NULL', false, true, '')))[1]::text END),
  (12, 'citations without an excerpt', CASE WHEN to_regclass('studio.studio_knowledge_excerpts') IS NULL THEN (SELECT count(*)::text FROM studio.studio_knowledge_evidence)
     ELSE (xpath('/row/c/text()', query_to_xml('SELECT count(*) AS c FROM studio.studio_knowledge_evidence WHERE excerpt_id IS NULL', false, true, '')))[1]::text END),
  (13, 'citations of a Library record', (SELECT count(*)::text FROM studio.studio_knowledge_evidence e WHERE EXISTS (SELECT 1 FROM studio.studio_records r WHERE r.location_id = e.location_id AND r.id = e.source_id))),
  (14, 'citations that point at a missing source', CASE WHEN to_regclass('studio.studio_knowledge_excerpts') IS NULL THEN '0'
     ELSE (xpath('/row/c/text()', query_to_xml('SELECT count(*) AS c FROM studio.studio_knowledge_evidence e WHERE NOT EXISTS (SELECT 1 FROM studio.studio_records r WHERE r.location_id = e.location_id AND r.id = e.source_id) AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_excerpts x WHERE x.location_id = e.location_id AND x.id = e.source_id)', false, true, '')))[1]::text END),
  (15, 'approved takeaways', (SELECT count(*)::text FROM studio.studio_knowledge_insights WHERE status = 'approved')),
  (16, 'takeaways (all states)', (SELECT count(*)::text FROM studio.studio_knowledge_insights)),
  (17, 'topics', (SELECT count(*)::text FROM studio.studio_knowledge_topics)),
  (18, 'watches', (SELECT count(*)::text FROM studio.studio_knowledge_watches))
)
SELECT metric, value FROM metrics ORDER BY position;

-- Run inside the same snapshot as the Knowledge v2 copy. The reconciliation rows
-- describe an exact baseline and are expected to diverge once v2 writes begin.
SELECT (to_regclass('studio.studio_knowledge_statements') IS NOT NULL) AS has_statements,
  (to_regprocedure('studio.studio_knowledge_baseline_differences()') IS NOT NULL) AS has_baseline
\gset
SELECT 'topic briefs' AS metric,count(*) AS value FROM studio.studio_knowledge_briefs
UNION ALL SELECT 'topic reading levels',count(*) FROM studio.studio_knowledge_reading_levels WHERE target_kind='topic'
UNION ALL SELECT 'takeaway reading levels',count(*) FROM studio.studio_knowledge_reading_levels WHERE target_kind='takeaway'
UNION ALL SELECT 'legacy successors',count(*) FROM studio.studio_knowledge_insights WHERE superseded_by IS NOT NULL
UNION ALL SELECT 'legacy unplaced',count(*) FROM studio.studio_knowledge_insights WHERE topic_id IS NULL
UNION ALL SELECT 'legacy '||status,count(*) FROM studio.studio_knowledge_insights GROUP BY status
ORDER BY metric;
\if :has_statements
SELECT 'statements' AS metric,count(*) AS value FROM studio.studio_knowledge_statements
UNION ALL SELECT 'statement revisions',count(*) FROM studio.studio_knowledge_statement_revisions
UNION ALL SELECT 'statement evidence',count(*) FROM studio.studio_knowledge_statement_evidence
UNION ALL SELECT 'projected takeaway reading levels',count(*) FROM studio.studio_knowledge_statement_revisions WHERE level_state IS NOT NULL
UNION ALL SELECT 'projected successors',count(*) FROM studio.studio_knowledge_statements WHERE superseded_by IS NOT NULL
UNION ALL SELECT 'projected unplaced',count(*) FROM studio.studio_knowledge_statements WHERE topic_id IS NULL
UNION ALL SELECT 'projected citations without an excerpt',count(*) FROM studio.studio_knowledge_statement_evidence WHERE excerpt_id IS NULL
UNION ALL SELECT 'projected '||status,count(*) FROM studio.studio_knowledge_statements GROUP BY status
ORDER BY metric;

-- Use a fixed set of locator labels. It is safe to publish the counts without raw descriptors.
WITH anchors AS (
  SELECT CASE
    WHEN payload ? 'unit_id' THEN 'saved extraction unit'
    WHEN snapshot->'position' ? 'recordId' OR snapshot ? 'libraryRecordId' THEN 'Library record'
    WHEN snapshot->'position' ?| ARRAY['path','commit','lineFrom'] OR payload ? 'pathLine' THEN 'file or code'
    WHEN snapshot->'position' ?| ARRAY['thread','messageFrom','messageTo'] THEN 'conversation'
    WHEN snapshot->'position' ?| ARRAY['startSec','endSec'] OR payload ?| ARRAY['start_sec','end_sec'] THEN 'timestamp'
    WHEN snapshot->'position' IS NOT NULL AND snapshot->'position'<>'{}'::jsonb THEN 'other saved position'
    ELSE 'no saved position'
  END AS locator_type, snapshot->>'positionStatus' AS position_status
  FROM studio.studio_knowledge_statement_evidence
)
SELECT locator_type, count(*) FILTER (WHERE position_status='verified') AS verified,
  count(*) FILTER (WHERE position_status='unverified') AS unverified,
  count(*) FILTER (WHERE position_status IS DISTINCT FROM 'verified' AND position_status IS DISTINCT FROM 'unverified') AS other
FROM anchors GROUP BY locator_type ORDER BY locator_type;
\endif
SELECT (to_regclass('studio.studio_knowledge_quote_anchors') IS NOT NULL) AS has_anchors \gset
\if :has_anchors
-- Quote anchors by outcome. Reasons come from a fixed list, never from record text.
SELECT coalesce(reason, unit_kind||' verified') AS outcome, count(*) AS citations
FROM studio.studio_knowledge_quote_anchors GROUP BY 1 ORDER BY 1;
\endif
\if :has_baseline
SELECT * FROM studio.studio_knowledge_baseline_differences() ORDER BY metric;
\endif
