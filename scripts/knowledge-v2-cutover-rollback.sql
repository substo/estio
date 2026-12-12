-- Knowledge v2 cutover rollback (slice 1.6). Valid only while no native write exists: no change except the baseline link
-- changes, no Statement without a legacy origin and no revision except the baseline revisions. After the first native write,
-- repair forward. Switching back to the legacy writers would lose those writes.
-- Rehearsal unless run with -v commit=1:  psql -X -q -v ON_ERROR_STOP=1 [-v commit=1] -f scripts/knowledge-v2-cutover-rollback.sql
\if :{?commit}
\else
  \set commit 0
\endif
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SELECT count(*) AS locations_locked FROM (
  SELECT pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||id,0)) FROM public."Location"
  WHERE id IN (SELECT location_id FROM studio.studio_knowledge_topics) ORDER BY id) locked;
LOCK TABLE studio.studio_knowledge_changes, studio.studio_knowledge_statements, studio.studio_knowledge_statement_revisions IN SHARE MODE;
DO $rollback$
BEGIN
  IF NOT studio.studio_knowledge_v2_reader_enabled() THEN RAISE EXCEPTION 'The versioned reader is already off'; END IF;
  IF EXISTS (SELECT 1 FROM studio.studio_knowledge_changes WHERE kind<>'baseline')
    OR EXISTS (SELECT 1 FROM studio.studio_knowledge_statements WHERE legacy_insight_id IS NULL)
    OR EXISTS (SELECT 1 FROM studio.studio_knowledge_statement_revisions WHERE reason IS DISTINCT FROM 'legacy snapshot') THEN
    RAISE EXCEPTION 'Native Knowledge writes exist. Repair forward; do not switch back.';
  END IF;
END $rollback$;
CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$ SELECT false $$;
SELECT CASE WHEN studio.studio_knowledge_v2_reader_enabled() THEN 1 ELSE 0 END AS reader_gate;
\if :commit
  COMMIT;
  \echo 'COMMITTED. Legacy writers are open again. The baseline copy stays; a later cutover repeats it safely.'
\else
  ROLLBACK;
  \echo 'Rehearsal only: rolled back. Nothing changed.'
\endif
