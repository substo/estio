BEGIN;

-- A review judgment is an event reference and an internal post reference.
-- No provider metadata, evidence payload or cached comparison is stored.
CREATE TABLE studio.studio_trends_pattern_splits (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  location_id text NOT NULL,
  app text NOT NULL CHECK (app IN ('estio','substo')),
  actor_user_id text NOT NULL REFERENCES public."User"(id) ON DELETE CASCADE,
  request_key uuid NOT NULL,
  pattern_id text NOT NULL CHECK (pattern_id ~ '^[0-9a-f]{64}$'),
  event_as_of timestamptz NOT NULL CHECK (isfinite(event_as_of)),
  contender_id uuid NOT NULL,
  decided_at timestamptz NOT NULL CHECK (isfinite(decided_at) AND event_as_of <= decided_at),
  UNIQUE (location_id, app, actor_user_id, request_key),
  FOREIGN KEY (location_id, contender_id) REFERENCES studio.studio_trends_contenders(location_id,id) ON DELETE CASCADE
);

CREATE INDEX studio_trends_pattern_splits_event_idx ON studio.studio_trends_pattern_splits (location_id,app,event_as_of);
CREATE INDEX studio_trends_pattern_splits_revision_idx ON studio.studio_trends_pattern_splits (location_id,app,id DESC);
CREATE INDEX studio_trends_pattern_splits_contender_idx ON studio.studio_trends_pattern_splits (location_id,contender_id);
ALTER TABLE studio.studio_trends_pattern_splits ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION studio.studio_trends_read_pattern_splits(
  p_location_id text, p_app text, p_user text, p_as_of timestamptz
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
  PERFORM studio.studio_trends_require_member(p_location_id,p_app,p_user,false);
  PERFORM studio.studio_trends_require_enabled(p_location_id);
  IF p_as_of IS NULL OR NOT isfinite(p_as_of) OR p_as_of > clock_timestamp() THEN
    RAISE EXCEPTION 'invalid_pattern_cutoff' USING ERRCODE='22023';
  END IF;
  SELECT jsonb_build_object(
    'revision',coalesce((
      SELECT coalesce(max(s.id),0)::text||':'||count(*)::text
      FROM studio.studio_trends_pattern_splits s
      WHERE s.location_id=p_location_id AND s.app=p_app AND s.decided_at <= p_as_of
    ),'0:0'),
    'splits',coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'patternId',s.pattern_id,'asOf',s.event_as_of,'contenderId',s.contender_id,'decidedAt',s.decided_at
      ) ORDER BY s.id)
      FROM studio.studio_trends_pattern_splits s
      WHERE s.location_id=p_location_id AND s.app=p_app
        AND s.event_as_of > p_as_of-interval '360 hours' AND s.decided_at <= p_as_of
    ),'[]'::jsonb)
  ) INTO result;
  RETURN result;
END $$;

CREATE FUNCTION studio.studio_trends_pattern_split_receipt(
  p_location_id text, p_app text, p_user text, p_request_key uuid,
  p_pattern_id text, p_event_as_of timestamptz, p_contender_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE prior studio.studio_trends_pattern_splits%rowtype;
BEGIN
  PERFORM studio.studio_trends_require_member(p_location_id,p_app,p_user,false);
  PERFORM studio.studio_trends_require_enabled(p_location_id);
  SELECT s.* INTO prior FROM studio.studio_trends_pattern_splits s
    JOIN public."User" u ON u.id=s.actor_user_id AND u."authRealm"::text=s.app
    WHERE s.location_id=p_location_id AND s.app=p_app AND u."clerkId"=p_user AND s.request_key=p_request_key;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF (prior.pattern_id,prior.event_as_of,prior.contender_id) IS DISTINCT FROM (p_pattern_id,p_event_as_of,p_contender_id) THEN
    RAISE EXCEPTION 'split_request_key_reused' USING ERRCODE='23505';
  END IF;
  RETURN jsonb_build_object('patternId',prior.pattern_id,'asOf',prior.event_as_of,
    'contenderId',prior.contender_id,'decidedAt',prior.decided_at,'idempotencyKey',prior.request_key);
END $$;

CREATE FUNCTION studio.studio_trends_split_pattern(
  p_location_id text, p_app text, p_user text, p_request_key uuid,
  p_pattern_id text, p_event_as_of timestamptz, p_contender_id uuid,
  p_scan_as_of timestamptz, p_revision text, p_page_size integer, p_pages jsonb,
  p_observation_id bigint, p_observed_at timestamptz, p_evidence_expires_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE prior jsonb;
DECLARE source jsonb;
DECLARE decided timestamptz;
BEGIN
  -- Serializes commands and their revision check per Location.
  PERFORM pg_advisory_xact_lock(hashtextextended('studio.trends.pattern_split:'||p_location_id,0));
  prior := studio.studio_trends_pattern_split_receipt(p_location_id,p_app,p_user,p_request_key,p_pattern_id,p_event_as_of,p_contender_id);
  IF prior IS NOT NULL THEN RETURN prior; END IF;
  IF p_request_key IS NULL OR p_pattern_id IS NULL OR p_pattern_id !~ '^[0-9a-f]{64}$' OR p_contender_id IS NULL
    OR p_event_as_of IS NULL OR NOT isfinite(p_event_as_of) OR p_scan_as_of IS NULL OR NOT isfinite(p_scan_as_of)
    OR p_scan_as_of > clock_timestamp() OR p_event_as_of > p_scan_as_of OR p_event_as_of <= p_scan_as_of-interval '72 hours'
    OR p_revision IS NULL OR p_revision !~ '^[0-9]{1,19}:[0-9]{1,19}$' OR p_page_size IS NULL OR p_page_size NOT BETWEEN 1 AND 1000
    OR p_observation_id IS NULL OR p_observation_id < 1 OR p_observed_at IS NULL OR NOT isfinite(p_observed_at)
    OR p_observed_at > p_scan_as_of OR p_evidence_expires_at IS NULL OR NOT isfinite(p_evidence_expires_at)
    OR jsonb_typeof(p_pages) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'invalid_pattern_split' USING ERRCODE='22023';
  END IF;
  IF jsonb_array_length(p_pages) < 2 OR p_pages->0->>'id' IS NOT NULL OR p_pages->0->>'observed_at' IS NOT NULL
    OR p_pages->-1->>'version' IS DISTINCT FROM encode(sha256(convert_to('[]','UTF8')),'hex') THEN
    RAISE EXCEPTION 'invalid_pattern_scan' USING ERRCODE='22023';
  END IF;

  -- Recheck the scan against current SQL authority and visibility under one statement snapshot.
  -- The private application separately checks current capability grants and topic membership.
  IF p_revision <> coalesce((
    SELECT coalesce(max(s.id),0)::text||':'||count(*)::text
    FROM studio.studio_trends_pattern_splits s WHERE s.location_id=p_location_id AND s.app=p_app
  ),'0:0') OR NOT studio.studio_trends_validate_ranking_scan(
    p_location_id,p_app,p_user,p_scan_as_of,'{}'::jsonb,p_page_size,p_pages
  ) THEN
    RAISE EXCEPTION 'pattern_changed' USING ERRCODE='40001';
  END IF;

  source := studio.studio_trends_ranking_evidence_batch(
    p_location_id,p_app,p_user,p_scan_as_of,jsonb_build_object(
      'contenderId',p_contender_id,'since',p_observed_at,'until',p_observed_at
    ), CASE WHEN p_observation_id > 1 THEN p_observed_at END,
    CASE WHEN p_observation_id > 1 THEN p_observation_id-1 END,1
  )->'rows'->0;
  decided := clock_timestamp();
  IF source->>'observation_id' IS DISTINCT FROM p_observation_id::text
    OR source->>'state' IS DISTINCT FROM 'observed'
    OR jsonb_typeof(source->'metadata_snapshot') IS DISTINCT FROM 'object'
    OR (source->>'published_at')::timestamptz IS NULL
    OR (source->>'published_at')::timestamptz <= decided-interval '72 hours'
    OR (source->>'published_at')::timestamptz > p_event_as_of
    OR (source->>'delete_by')::timestamptz <= decided
    OR (source->'metadata_snapshot'->>'delete_by')::timestamptz <= decided
    OR p_evidence_expires_at <= decided THEN
    RAISE EXCEPTION 'pattern_source_changed' USING ERRCODE='40001';
  END IF;

  INSERT INTO studio.studio_trends_pattern_splits (
    location_id,app,actor_user_id,request_key,pattern_id,event_as_of,contender_id,decided_at
  )
    SELECT p_location_id,p_app,u.id,p_request_key,p_pattern_id,p_event_as_of,p_contender_id,decided
    FROM public."User" u WHERE u."authRealm"::text=p_app AND u."clerkId"=p_user;

  RETURN studio.studio_trends_pattern_split_receipt(p_location_id,p_app,p_user,p_request_key,p_pattern_id,p_event_as_of,p_contender_id);
END $$;

REVOKE ALL ON TABLE studio.studio_trends_pattern_splits FROM PUBLIC;
DO $$
DECLARE role_name text;
DECLARE fn text;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'studio.studio_trends_read_pattern_splits(text,text,text,timestamptz)',
    'studio.studio_trends_pattern_split_receipt(text,text,text,uuid,text,timestamptz,uuid)',
    'studio.studio_trends_split_pattern(text,text,text,uuid,text,timestamptz,uuid,timestamptz,text,integer,jsonb,bigint,timestamptz,timestamptz)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',fn);
    FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','estio_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=role_name) THEN
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I',fn,role_name);
        IF role_name='estio_app' THEN
          EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',fn,role_name);
        END IF;
      END IF;
    END LOOP;
  END LOOP;
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','estio_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=role_name) THEN
      EXECUTE format('REVOKE ALL ON TABLE studio.studio_trends_pattern_splits FROM %I',role_name);
      EXECUTE format('REVOKE ALL ON SEQUENCE studio.studio_trends_pattern_splits_id_seq FROM %I',role_name);
    END IF;
  END LOOP;
END $$;

COMMIT;
