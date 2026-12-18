-- No business values leave PostgreSQL. Sort fixed-size row hashes in byte order.
\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL TIME ZONE 'UTC';
SET LOCAL datestyle = 'ISO, YMD';
SET LOCAL extra_float_digits = 3;
SET LOCAL search_path = pg_catalog, public, extensions;
SET LOCAL statement_timeout = '90s';
DO $$
BEGIN
 IF NOT studio.studio_assert_knowledge_erasure_ready(NULL)
    OR EXISTS (SELECT FROM studio.studio_knowledge_erasure_installation)
    OR EXISTS (SELECT FROM studio.studio_knowledge_erasure_requests)
    OR EXISTS (SELECT FROM studio.studio_knowledge_erasure_ready)
 THEN RAISE EXCEPTION 'This move requires the inactive erasure installation'; END IF;
 IF EXISTS (SELECT FROM pg_constraint WHERE connamespace IN ('public'::regnamespace,'studio'::regnamespace) AND contype='f' AND NOT convalidated)
    OR EXISTS (SELECT FROM pg_index i JOIN pg_class c ON c.oid=i.indrelid WHERE c.relnamespace IN ('public'::regnamespace,'studio'::regnamespace) AND NOT i.indisvalid)
    OR EXISTS (SELECT FROM public._prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL)
    OR EXISTS (SELECT FROM studio.studio_location_members m JOIN public."Location" l ON l.id=m.location_id WHERE m.location_app<>l."authRealm"::text)
    OR (studio.studio_readiness_snapshot()->>'schema')::int IS DISTINCT FROM 29
 THEN RAISE EXCEPTION 'Invalid schema, migration or authority'; END IF;
END $$;
SELECT format('SELECT %L, count(*), encode(sha256(coalesce(string_agg(h, %L::bytea ORDER BY h),%L::bytea)),%L)
 FROM (SELECT sha256(convert_to(to_jsonb(t)::text,%L)) AS h FROM %I.%I t) r',
 'table:'||schemaname||'.'||tablename,'','','hex','UTF8',schemaname,tablename)
FROM pg_tables WHERE schemaname IN ('public','studio') ORDER BY schemaname COLLATE "C",tablename COLLATE "C" \gexec
SELECT format('SELECT %L, last_value, is_called FROM %I.%I','sequence:'||schemaname||'.'||sequencename,schemaname,sequencename)
FROM pg_sequences WHERE schemaname IN ('public','studio') ORDER BY schemaname COLLATE "C",sequencename COLLATE "C" \gexec
SELECT 'function:'||p.oid::regprocedure::text, encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex')
FROM pg_proc p WHERE pronamespace IN ('public'::regnamespace,'studio'::regnamespace) AND prokind='f'
AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e')
ORDER BY p.oid::regprocedure::text COLLATE "C";
SELECT 'constraint:'||conrelid::regclass::text||'.'||conname, contype, convalidated,
 encode(sha256(convert_to(pg_get_constraintdef(oid,true),'UTF8')),'hex')
 FROM pg_constraint WHERE connamespace IN ('public'::regnamespace,'studio'::regnamespace)
 ORDER BY conrelid::regclass::text COLLATE "C", conname COLLATE "C";
SELECT 'view:studio.studio_location_members',count(*),
 encode(sha256(coalesce(string_agg(h, ''::bytea ORDER BY h),''::bytea)),'hex')
 FROM (SELECT sha256(convert_to(to_jsonb(t)::text,'UTF8')) AS h FROM studio.studio_location_members t) r;
SELECT 'migrations',count(*) FROM public._prisma_migrations WHERE finished_at IS NOT NULL;
COMMIT;
