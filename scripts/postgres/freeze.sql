-- Run with service=original after stopping and fencing the web and all workers.
-- SHARE allows pg_dump and verification reads while blocking data changes.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL idle_in_transaction_session_timeout = '15min';
SET LOCAL lock_timeout = '3s';
SELECT 'LOCK TABLE '||string_agg(format('%I.%I',schemaname,tablename),',' ORDER BY schemaname,tablename)||' IN SHARE MODE NOWAIT'
FROM pg_tables WHERE schemaname IN ('public','studio') \gexec
DO $$
BEGIN
 IF (SELECT count(*) FROM pg_tables WHERE schemaname IN ('public','studio')) <> 301
    OR (SELECT count(*) FROM public._prisma_migrations WHERE finished_at IS NOT NULL) <> 295
    OR EXISTS (SELECT FROM studio.studio_jobs WHERE status NOT IN ('succeeded','failed','cancelled','queued'))
    OR NOT studio.studio_assert_knowledge_erasure_ready(NULL)
 THEN RAISE EXCEPTION 'Source changed or jobs still in flight'; END IF;
END $$;
\! /bin/bash /root/.config/estio/postgres/final-copy.sh
\if :SHELL_ERROR
 ROLLBACK;
 \quit
\endif
COMMIT;
