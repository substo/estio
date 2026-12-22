-- Use a fresh psql -X -qAt session for each observation in an isolated
-- test Location. The operator verifies the serving publication separately.
\set ON_ERROR_STOP on
BEGIN READ ONLY;
SET LOCAL search_path = pg_catalog;
SET LOCAL timezone = 'UTC';
SET LOCAL statement_timeout = '5s';
WITH target AS (
  SELECT l.id AS location, l."authRealm"::text AS edition, u."clerkId" AS actor,
    'https://www.youtube.com/watch?v=' || :'video_id' AS url,
    :'original_id'::uuid AS original, :'returned_id'::uuid AS returned,
    :'edition' || ':' || u."clerkId" || ':' || :'request_key' AS request
  FROM public."Location" l
  JOIN public."UserLocationRole" m ON m."locationId" = l.id
  JOIN public."User" u ON u.id = m."userId" AND u."authRealm" = l."authRealm"
  WHERE l.id = :'location' AND l."authRealm"::text = :'edition' AND u."clerkId" = :'actor'
    AND :'edition' IN ('estio','substo') AND :'video_id' ~ '^[a-zA-Z0-9_-]{11}$'
    AND :'request_key' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    AND :'stage' IN ('original','repeat','retry')
), sources AS MATERIALIZED (
  -- Inspect the entire reference set. Do not select only the expected ID
  -- or URL, which could hide a second import or another test in this scope.
  SELECT r.*, encode(sha256(uuid_send(r.id)), 'hex') AS identity_digest
  FROM studio.studio_records r JOIN target t ON t.location = r.location_id
  WHERE r.kind = 'reference'
  ORDER BY r.id LIMIT 3
)
SELECT json_build_object(
  'stage', :'stage', 'edition', t.edition,
  'capturedAt', to_char(statement_timestamp(), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
  'scopeDigest', encode(sha256(convert_to(jsonb_build_array(t.edition,t.location,t.actor,t.url,t.original)::text,'UTF8')), 'hex'),
  'evidence', json_build_object(
    'requestKeyDigest', encode(sha256(convert_to(t.request,'UTF8')), 'hex'),
    'returnedSourceDigest', returned.identity_digest,
    'originalNotesDigest', encode(sha256(convert_to(coalesce(original.payload->'notes','null'::jsonb)::text,'UTF8')), 'hex'),
    'activeSourceDigests', (SELECT json_agg(identity_digest ORDER BY id) FROM sources),
    'rowsDigest', (SELECT encode(sha256(convert_to(jsonb_agg(s ORDER BY s.id)::text,'UTF8')), 'hex') FROM sources s)
  )
)
FROM target t JOIN sources original ON original.id = t.original
JOIN sources returned ON returned.id = t.returned
WHERE (SELECT count(*) FROM target) = 1 AND (SELECT count(*) FROM sources) BETWEEN 1 AND 2
  AND NOT EXISTS (SELECT FROM sources s WHERE s.archived OR s.deleted_at IS NOT NULL
    OR s.source_url IS DISTINCT FROM t.url OR s.created_by_clerk_user_id IS DISTINCT FROM t.actor)
  AND jsonb_typeof(returned.payload->'importRequestKeys') = 'array'
  AND returned.payload->'importRequestKeys' ? t.request
  AND returned.payload->'importRequestSources'->>t.request = t.url
  AND (SELECT count(*) FROM sources s,
    jsonb_array_elements_text(s.payload->'importRequestKeys') AS k(value) WHERE k.value = t.request) = 1
  AND (:'stage' <> 'original' OR (
    t.original = t.returned AND (SELECT count(*) FROM sources) = 1
    AND original.payload->'importRequestKeys' = jsonb_build_array(t.request)
    AND jsonb_typeof(original.payload->'notes') = 'string'
    AND original.payload->>'notes' ~ '[^[:space:]]'
  ));
COMMIT;
