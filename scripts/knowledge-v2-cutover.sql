-- Knowledge v2 cutover (slice 1.6). One transaction: writer barrier, drain checks, baseline copy, link copy, verification
-- counts and the reader/writer gate flip. It is a REHEARSAL unless it is run with -v commit=1, so a plain run always ends
-- with ROLLBACK and changes nothing. The real run needs the owner's approval.
--
--   Rehearsal:  psql -X -q -v ON_ERROR_STOP=1 -f scripts/knowledge-v2-cutover.sql
--   Real run:   psql -X -q -v ON_ERROR_STOP=1 -v commit=1 -f scripts/knowledge-v2-cutover.sql
--   Inside a wrapper that already opened and will close the transaction (migration dry run): add -v nested=1
--
-- Connect with one direct connection (never a pooler). Pipe the output through
--   sed -E 's#postgres(ql)?://[^ ]+#[redacted]#g'
-- Output holds counts only. It never prints statement text, IDs or credentials.
\if :{?commit}
\else
  \set commit 0
\endif
\if :{?nested}
\else
  \set nested 0
\endif
\if :{?allow_open_updates}
\else
  \set allow_open_updates 0
\endif

\if :nested
\else
  BEGIN;
\endif
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';
SET LOCAL idle_in_transaction_session_timeout = '180s';

-- 1. Writer barrier. Every Knowledge command takes this lock, and the table locks fence direct SQL writers and the workers.
--    A transaction that does not release inside the lock timeout stops the cutover here, before any change.
SELECT count(*) AS locations_locked FROM (
  SELECT pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||id,0)) FROM public."Location"
  WHERE id IN (SELECT location_id FROM studio.studio_knowledge_topics) ORDER BY id) locked;
LOCK TABLE studio.studio_knowledge_topics, studio.studio_knowledge_insights, studio.studio_knowledge_reading_levels,
  studio.studio_knowledge_evidence, studio.studio_knowledge_excerpts, studio.studio_knowledge_subject_sources, studio.studio_records,
  studio.studio_knowledge_outlines, studio.studio_idea_reviews, studio.studio_knowledge_takeaway_links,
  studio.studio_knowledge_insight_entities, studio.studio_knowledge_updates, studio.studio_knowledge_cascades IN SHARE MODE;

-- 2. Preconditions and drain checks. Any failure raises and the transaction ends without a change.
SELECT set_config('kb.allow_open_updates',:'allow_open_updates',true) IS NOT NULL AS flags_set \gset
DO $cutover$
DECLARE n bigint;
BEGIN
  IF studio.studio_knowledge_v2_reader_enabled() THEN RAISE EXCEPTION 'The versioned reader is already on'; END IF;
  IF to_regprocedure('studio.studio_knowledge_copy_baseline_links()') IS NULL
    OR to_regprocedure('studio.studio_knowledge_admit_proposal(text,text,text,uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'Deploy the 1.5a, 1.5b and 1.6 migrations first';
  END IF;
  -- A cutover after a rollback may repeat the copy. A native Statement or change means v2 already took writes: never switch back.
  IF EXISTS (SELECT 1 FROM studio.studio_knowledge_changes WHERE kind<>'baseline')
    OR EXISTS (SELECT 1 FROM studio.studio_knowledge_statements WHERE legacy_insight_id IS NULL)
    OR EXISTS (SELECT 1 FROM studio.studio_knowledge_statement_revisions WHERE reason IS DISTINCT FROM 'legacy snapshot') THEN
    RAISE EXCEPTION 'Native Knowledge writes exist; this is not a cutover';
  END IF;
  SELECT count(*) INTO n FROM studio.studio_jobs WHERE status IN ('queued','running') AND kind LIKE 'studio.knowledge%';
  IF n<>0 THEN RAISE EXCEPTION 'Drain first: % queued or running Knowledge jobs',n; END IF;
  SELECT count(*) INTO n FROM studio.studio_knowledge_reading_levels WHERE target_kind='takeaway' AND state IN ('derive','full','review');
  IF n<>0 THEN RAISE EXCEPTION 'Drain first: % takeaway reading levels are not settled',n; END IF;
  SELECT count(*) INTO n FROM studio.studio_knowledge_cascades WHERE target_kind='takeaway' AND status IN ('waiting','queued','review');
  IF n<>0 THEN RAISE EXCEPTION 'Drain first: % takeaway reading-level cascade steps are open',n; END IF;
  SELECT count(*) INTO n FROM studio.studio_knowledge_paste_sections s CROSS JOIN LATERAL jsonb_array_elements(coalesce(s.outcomes->'proposals','[]')) p(value)
  WHERE NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_changes c WHERE c.location_id=s.location_id AND c.idempotency_key=p.value->>'proposalId');
  IF n<>0 THEN RAISE EXCEPTION 'Decide first: % saved paste receipts were never admitted',n; END IF;
  SELECT count(*) INTO n FROM studio.studio_knowledge_updates WHERE status='proposed';
  IF n<>0 AND current_setting('kb.allow_open_updates')<>'1' THEN
    RAISE EXCEPTION 'Decide first: % legacy update proposals are still open. Apply or dismiss them in the review inbox; afterwards the legacy apply path is closed.',n;
  END IF;
END $cutover$;

-- 3. Counts before the copy.
CREATE TEMP TABLE kb_cutover_counts AS
SELECT 'insights' AS metric,count(*) AS n FROM studio.studio_knowledge_insights
UNION ALL SELECT 'citations',count(*) FROM studio.studio_knowledge_evidence
UNION ALL SELECT 'excerpts',count(*) FROM studio.studio_knowledge_excerpts
UNION ALL SELECT 'takeaway links',count(*) FROM studio.studio_knowledge_takeaway_links
UNION ALL SELECT 'entity links',count(*) FROM studio.studio_knowledge_insight_entities
UNION ALL SELECT 'approved current',count(*) FROM studio.studio_knowledge_insights WHERE status='approved' AND superseded_by IS NULL
UNION ALL SELECT 'open legacy updates',count(*) FROM studio.studio_knowledge_updates WHERE status='proposed';

-- 4. The copy. The baseline function checks both directions itself and raises on any difference.
SELECT 'baseline copied' AS step FROM (SELECT studio.studio_knowledge_copy_baseline()) copied;
SELECT 'links copied' AS step FROM (SELECT studio.studio_knowledge_copy_baseline_links()) copied;
SET CONSTRAINTS ALL IMMEDIATE;

-- 5. Verification. Every check must hold or the cutover raises.
DO $cutover$
DECLARE v_missing bigint; v_anchors bigint; v_links jsonb:=studio.studio_knowledge_baseline_link_counts(); cnt bigint;
BEGIN
  SELECT count(*) INTO cnt FROM studio.studio_knowledge_baseline_differences() WHERE differences<>0;
  IF cnt<>0 THEN RAISE EXCEPTION 'Baseline differences remain'; END IF;
  SELECT count(*) INTO v_missing FROM studio.studio_knowledge_insights i
  LEFT JOIN studio.studio_knowledge_statements s ON (s.location_id,s.id)=(i.location_id,i.id)
  LEFT JOIN studio.studio_knowledge_statement_revisions r ON (r.location_id,r.statement_id,r.revision_no)=(s.location_id,s.id,s.head_revision)
  LEFT JOIN studio.studio_knowledge_reading_levels l ON (l.location_id,l.target_id)=(i.location_id,i.id) AND l.target_kind='takeaway'
  WHERE r.statement_id IS NULL OR (s.status,s.subject_id,s.topic_id,s.superseded_by,r.revision_no,r.full_text,r.levels,r.level_state)
    IS DISTINCT FROM (i.status,i.subject_id,i.topic_id,i.superseded_by,i.version,i.statement,l.levels,l.state);
  IF v_missing<>0 THEN RAISE EXCEPTION '% heads are missing or changed',v_missing; END IF;
  SELECT count(*) INTO v_anchors FROM studio.studio_knowledge_evidence e
  JOIN studio.studio_knowledge_insights i ON (i.location_id,i.id)=(e.location_id,e.insight_id)
  LEFT JOIN studio.studio_knowledge_statement_evidence a ON (a.location_id,a.evidence_id,a.statement_id,a.revision_no)=(e.location_id,e.id,i.id,i.version)
  WHERE a.evidence_id IS NULL OR (a.source_id,a.excerpt_id,a.payload) IS DISTINCT FROM (e.source_id,e.excerpt_id,e.payload);
  IF v_anchors<>0 THEN RAISE EXCEPTION '% citations are missing or changed',v_anchors; END IF;
  IF (SELECT count(*) FROM studio.studio_knowledge_statements)<>(SELECT n FROM kb_cutover_counts WHERE metric='insights')
    OR (SELECT count(*) FROM studio.studio_knowledge_statement_revisions)<>(SELECT n FROM kb_cutover_counts WHERE metric='insights')
    OR (SELECT count(*) FROM studio.studio_knowledge_statement_evidence)<>(SELECT n FROM kb_cutover_counts WHERE metric='citations') THEN
    RAISE EXCEPTION 'A copied count differs from the legacy count';
  END IF;
  -- One anchor row per citation, verified or marked unverified. Their sum equals the citation count.
  SELECT count(*) INTO cnt FROM studio.studio_knowledge_quote_anchors a
  JOIN studio.studio_knowledge_statement_evidence e USING (location_id,statement_id,revision_no,evidence_id);
  IF cnt<>(SELECT n FROM kb_cutover_counts WHERE metric='citations') THEN RAISE EXCEPTION 'Anchor rows (%) differ from citations',cnt; END IF;
  IF (v_links->>'takeawayLinkDifferences')::int<>0 OR (v_links->>'entityLinkDifferences')::int<>0
    OR (v_links->>'legacyTakeawayLinks')::int<>(v_links->>'versionedLinks')::int
    OR (v_links->>'legacyEntityLinks')::int<>(v_links->>'versionedEntityLinks')::int THEN
    RAISE EXCEPTION 'Link counts differ: %',v_links;
  END IF;
  END $cutover$;

-- 6. The gate. The database-owned function turns the versioned reader and writer on together and closes the legacy writers.
CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$ SELECT true $$;

-- 7. Smoke checks through the new gate, inside the same transaction: the reader sees the baseline and the legacy writer is closed.
DO $cutover$
DECLARE n bigint; v_id record; closed boolean:=false;
BEGIN
  SELECT count(*) INTO n FROM studio.studio_knowledge_statement_heads WHERE status='approved' AND superseded_by IS NULL;
  IF n<>(SELECT count(*) FROM studio.studio_knowledge_insights WHERE status='approved' AND superseded_by IS NULL) THEN
    RAISE EXCEPTION 'The versioned reader shows % current statements, not the legacy count',n;
  END IF;
  SELECT location_id,id INTO v_id FROM studio.studio_knowledge_insights LIMIT 1;
  IF FOUND THEN
    BEGIN
      UPDATE studio.studio_knowledge_insights SET statement=statement WHERE location_id=v_id.location_id AND id=v_id.id;
    EXCEPTION WHEN SQLSTATE 'KW001' THEN closed:=true;
    END;
    IF NOT closed THEN RAISE EXCEPTION 'A legacy writer is still open after the gate'; END IF;
  END IF;
END $cutover$;

-- 8. Counts. Counts only.
SELECT metric, n FROM kb_cutover_counts ORDER BY metric;
SELECT 'statements' AS metric,count(*) AS n FROM studio.studio_knowledge_statements
UNION ALL SELECT 'revisions',count(*) FROM studio.studio_knowledge_statement_revisions
UNION ALL SELECT 'statement evidence',count(*) FROM studio.studio_knowledge_statement_evidence
UNION ALL SELECT 'quote anchors verified',count(*) FROM studio.studio_knowledge_quote_anchors WHERE status='verified'
UNION ALL SELECT 'quote anchors unverified',count(*) FROM studio.studio_knowledge_quote_anchors WHERE status<>'verified'
UNION ALL SELECT 'versioned takeaway links',count(*) FROM studio.studio_knowledge_statement_links WHERE removed_by_change_id IS NULL
UNION ALL SELECT 'versioned entity links',count(*) FROM studio.studio_knowledge_statement_entities WHERE removed_by_change_id IS NULL
UNION ALL SELECT 'baseline changes',count(*) FROM studio.studio_knowledge_changes WHERE kind='baseline'
UNION ALL SELECT 'reader gate',CASE WHEN studio.studio_knowledge_v2_reader_enabled() THEN 1 ELSE 0 END
ORDER BY 1;
SELECT status, count(*) AS statements FROM studio.studio_knowledge_statements GROUP BY status ORDER BY status;

-- 9. Commit only on request.
\if :nested
  \echo 'Nested run: the wrapper decides whether to commit.'
\elif :commit
  COMMIT;
  \echo 'COMMITTED. Gate on. Run the post-cutover checks in the runbook.'
\else
  ROLLBACK;
  \echo 'Rehearsal only: rolled back. Nothing changed.'
\endif
