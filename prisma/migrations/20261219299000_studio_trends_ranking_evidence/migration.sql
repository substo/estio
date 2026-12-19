BEGIN;

CREATE INDEX studio_trends_observations_ranking_page_idx
  ON studio.studio_trends_observations (location_id, observed_at, id);

-- The private server applies the current Phase 1 operation and field grants to each page.
-- The database independently fences tenant access and derives all provenance from stored rows.
-- Plan for the supplied cursor and filters so a later page can seek into the index.
CREATE FUNCTION studio.studio_trends_ranking_evidence_page(
  p_location_id text, p_app text, p_user text, p_as_of timestamptz, p_filters jsonb,
  p_after_observed_at timestamptz, p_after_id bigint, p_page_size integer
) RETURNS TABLE (
  observation_id text, contender_id uuid, monitor_id uuid, run_id uuid,
  platform text, provider text, account_type text, scope text, route text, provenance text,
  channel text, channel_record_id uuid, external_post_id text, format text, author text, author_external_id text,
  metric text, definition text, "precision" text, state text, value text,
  observed_at timestamptz, available_at timestamptz, published_at timestamptz, age_seconds text,
  checkpoint_hours integer, is_backfill boolean, delete_by timestamptz, evidence_id text,
  consent_version text, consent_granted_at timestamptz, consent_granted_by text,
  consent_fields text[], consent_operations text[], consent_evidence_ids text[],
  connection_id text, connection_version uuid, connection_expires_at timestamptz
) LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET plan_cache_mode=force_custom_plan AS $$
DECLARE
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  v_at timestamptz;
  v_since timestamptz;
  v_until timestamptz;
  v_monitor uuid;
  v_contender uuid;
  v_checkpoint integer;
  v_backfill boolean;
BEGIN
  PERFORM studio.studio_trends_require_member(p_location_id,p_app,p_user,false);
  PERFORM studio.studio_trends_require_enabled(p_location_id);
  IF NOT EXISTS (
    SELECT 1 FROM studio.studio_trends_settings s WHERE s.location_id=p_location_id AND s.app=p_app AND s.enabled
  ) THEN
    RAISE EXCEPTION 'trends_disabled' USING ERRCODE='55000';
  END IF;
  v_at := clock_timestamp();
  IF p_as_of IS NULL OR NOT isfinite(p_as_of) OR p_as_of > v_at
    OR p_page_size IS NULL OR p_page_size NOT BETWEEN 1 AND 1000
    OR (p_after_observed_at IS NULL) <> (p_after_id IS NULL)
    OR (p_after_id IS NOT NULL AND (p_after_id < 1 OR NOT isfinite(p_after_observed_at) OR p_after_observed_at > p_as_of))
    OR jsonb_typeof(f) <> 'object' THEN
    RAISE EXCEPTION 'invalid_ranking_query' USING ERRCODE='22023';
  END IF;
  IF EXISTS (
      SELECT 1 FROM jsonb_each(f) AS e(key, val)
      WHERE CASE
        WHEN key IN ('platform','channel','metric','monitorId','contenderId','since','until') THEN jsonb_typeof(val) <> 'string'
        WHEN key = 'checkpointHours' THEN jsonb_typeof(val) <> 'number'
        WHEN key = 'backfill' THEN jsonb_typeof(val) <> 'boolean'
        ELSE true
      END
    )
    OR (f->>'platform') NOT IN ('instagram','tiktok','facebook','youtube')
    OR (f->>'channel') !~ '^[A-Za-z0-9._-]{1,128}$'
    OR (f->>'metric') !~ '^[a-z][a-z0-9_]{0,39}$' THEN
    RAISE EXCEPTION 'invalid_ranking_query' USING ERRCODE='22023';
  END IF;
  BEGIN
    v_since := (f->>'since')::timestamptz;
    v_until := (f->>'until')::timestamptz;
    v_monitor := (f->>'monitorId')::uuid;
    v_contender := (f->>'contenderId')::uuid;
    v_checkpoint := (f->>'checkpointHours')::integer;
    v_backfill := (f->>'backfill')::boolean;
  EXCEPTION WHEN data_exception THEN
    RAISE EXCEPTION 'invalid_ranking_query' USING ERRCODE='22023';
  END;
  IF NOT isfinite(v_since) OR NOT isfinite(v_until) OR v_since > v_until
    OR v_checkpoint NOT IN (1,3,6,12,24,48,72,168) THEN
    RAISE EXCEPTION 'invalid_ranking_query' USING ERRCODE='22023';
  END IF;

  RETURN QUERY
  WITH current_sources AS MATERIALIZED (
    SELECT m.id, m.platform, m.account_type, m.scope, m.external_account_id, m.channel_record_id,
      s.version, s.route, s.granted_at, s.granted_by, s.fields, s.operations, s.evidence_ids,
      s.connection_id, s.connection_version, coalesce(pc.refresh_expires_at, pc.expires_at) AS connection_expiry
    FROM studio.studio_trends_monitors m
    JOIN studio.studio_trends_monitor_consents s
      ON s.location_id=m.location_id AND s.monitor_id=m.id AND s.version=m.consent_version
    JOIN studio.studio_records ch
      ON ch.location_id=m.location_id AND ch.id=m.channel_record_id AND ch.kind='channel' AND ch.deleted_at IS NULL
    LEFT JOIN LATERAL (SELECT studio.studio_trends_parse_connection_id(s.connection_id) AS ref) conn ON true
    LEFT JOIN studio.platform_trends_connections pc
      ON pc.app=m.app AND pc.clerk_user_id=conn.ref->>'user' AND pc.provider=conn.ref->>'provider'
    WHERE m.location_id=p_location_id AND m.app=p_app AND m.status IN ('active','paused')
      AND (v_monitor IS NULL OR m.id=v_monitor)
      AND (NOT f ? 'platform' OR m.platform=f->>'platform')
      AND (NOT f ? 'channel' OR m.external_account_id=f->>'channel')
      AND s.revoked_at IS NULL AND s.granted_at <= p_as_of
      AND s.connection_id IS NOT DISTINCT FROM m.connection_id
      AND s.route=m.route AND s.fields=m.fields AND s.daily_call_budget=m.daily_call_budget
      AND s.granted_by=m.started_by AND studio.studio_trends_admin_ok(m.location_id,m.app,s.granted_by)
      AND (
        (s.connection_id IS NULL AND m.platform='youtube' AND m.scope='rival_public')
        OR (
          conn.ref->>'app'=m.app AND conn.ref->>'platform'=m.platform
          AND studio.studio_trends_connection_version(m.app,s.connection_id)=s.connection_version
          AND (m.platform='youtube' OR pc.version=s.connection_version)
          AND (coalesce(pc.refresh_expires_at,pc.expires_at) IS NULL OR coalesce(pc.refresh_expires_at,pc.expires_at) > v_at)
          AND m.location_id=ANY(studio.studio_trends_connection_shared_locations(m.app,s.connection_id,s.connection_version))
        )
      )
  )
  SELECT o.id::text, o.contender_id, o.monitor_id, o.run_id,
    m.platform, studio.studio_trends_provider_of(m.platform), m.account_type, m.scope, m.route, o.provenance,
    m.external_account_id, m.channel_record_id, c.external_id, NULL::text, NULL::text, NULL::text,
    o.metric, o.definition, o.precision, o.state, o.value::text, o.observed_at,
    greatest(o.observed_at,r.finished_at), o.published_at, o.age_seconds::text,
    o.checkpoint_hours, o.is_backfill, o.delete_by, o.evidence_id,
    m.version::text, m.granted_at, m.granted_by, m.fields, m.operations, m.evidence_ids,
    m.connection_id, m.connection_version, m.connection_expiry
  FROM studio.studio_trends_observations o
  JOIN current_sources m ON m.id=o.monitor_id AND m.version=o.consent_version
  JOIN studio.studio_trends_monitor_runs r
    ON r.location_id=o.location_id AND r.id=o.run_id AND r.monitor_id=o.monitor_id AND r.consent_version=o.consent_version
    AND r.connection_id IS NOT DISTINCT FROM m.connection_id AND r.connection_version IS NOT DISTINCT FROM m.connection_version
  JOIN studio.studio_trends_contenders c
    ON c.location_id=o.location_id AND c.id=o.contender_id AND c.app=p_app AND c.platform=m.platform AND c.link_kind='post'
  WHERE o.location_id=p_location_id AND o.observed_at <= p_as_of AND o.delete_by > v_at
    AND r.status='committed' AND r.finished_at BETWEEN m.granted_at AND p_as_of
    AND o.observed_at >= m.granted_at
    AND c.created_at <= p_as_of AND c.visibility='visible' AND c.deleted_at_provider IS NULL
    AND o.connection_version IS NOT DISTINCT FROM m.connection_version AND o.evidence_id=ANY(m.evidence_ids)
    AND (o.published_at IS NULL OR (isfinite(o.published_at) AND o.published_at <= p_as_of))
    AND (p_after_id IS NULL OR (o.observed_at,o.id) > (p_after_observed_at,p_after_id))
    AND (v_since IS NULL OR o.observed_at >= v_since) AND (v_until IS NULL OR o.observed_at <= v_until)
    AND (v_contender IS NULL OR o.contender_id=v_contender)
    AND (v_checkpoint IS NULL OR o.checkpoint_hours=v_checkpoint)
    AND (v_backfill IS NULL OR o.is_backfill=v_backfill)
    AND (NOT f ? 'metric' OR o.metric=f->>'metric')
    AND EXISTS (
      SELECT 1 FROM studio.studio_trends_origins src
      WHERE src.location_id=o.location_id AND src.contender_id=o.contender_id AND src.monitor_id=o.monitor_id
        AND src.origin='monitor' AND src.created_at <= p_as_of
    )
  ORDER BY o.observed_at, o.id
  LIMIT p_page_size;
END $$;

REVOKE ALL ON FUNCTION studio.studio_trends_ranking_evidence_page(text,text,text,timestamptz,jsonb,timestamptz,bigint,integer) FROM PUBLIC;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=r) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION studio.studio_trends_ranking_evidence_page(text,text,text,timestamptz,jsonb,timestamptz,bigint,integer) FROM %I',r);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='estio_app') THEN
    GRANT EXECUTE ON FUNCTION studio.studio_trends_ranking_evidence_page(text,text,text,timestamptz,jsonb,timestamptz,bigint,integer) TO estio_app;
    GRANT EXECUTE ON FUNCTION studio.studio_trends_connection_shared_locations(text,text,uuid) TO estio_app;
  END IF;
END $$;

COMMIT;
