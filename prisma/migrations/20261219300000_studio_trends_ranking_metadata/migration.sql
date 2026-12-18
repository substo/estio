BEGIN;

CREATE TABLE studio.studio_trends_ranking_metadata (
  location_id text NOT NULL,
  run_id uuid NOT NULL,
  contender_id uuid NOT NULL,
  schema_version smallint NOT NULL DEFAULT 1 CHECK (schema_version = 1),
  operation text NOT NULL CHECK (operation IN ('account.read_own_media','post.read_public_metadata','account.discover_public')),
  evidence_id text NOT NULL,
  observed_at timestamptz NOT NULL,
  available_at timestamptz NOT NULL,
  delete_by timestamptz NOT NULL,
  fields jsonb NOT NULL,
  PRIMARY KEY (location_id, run_id, contender_id),
  FOREIGN KEY (location_id, run_id) REFERENCES studio.studio_trends_monitor_runs(location_id,id) ON DELETE CASCADE,
  FOREIGN KEY (location_id, contender_id) REFERENCES studio.studio_trends_contenders(location_id,id) ON DELETE CASCADE,
  CHECK (isfinite(observed_at) AND isfinite(available_at) AND isfinite(delete_by)
    AND observed_at <= available_at AND available_at < delete_by),
  CHECK (jsonb_typeof(fields) = 'object' AND fields <> '{}'::jsonb)
);
ALTER TABLE studio.studio_trends_ranking_metadata ENABLE ROW LEVEL SECURITY;
CREATE INDEX studio_trends_ranking_metadata_expiry_idx ON studio.studio_trends_ranking_metadata(delete_by);
CREATE INDEX studio_trends_ranking_metadata_contender_idx ON studio.studio_trends_ranking_metadata(location_id,contender_id);

-- The extra required argument selects the new worker path. The Phase 3 RPC and its callers remain valid.
-- The existing commit owns all fences and keeps its locks until this transaction ends.
CREATE FUNCTION studio.studio_trends_commit_page(
  p_location text, p_run uuid, p_job uuid, p_worker text, p_lease uuid, p_expected_cursor_version bigint,
  p_next_cursor text, p_posts jsonb, p_observations jsonb, p_calls integer, p_meta jsonb, p_snapshot jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  outcome jsonb;
  captured_at timestamptz;
BEGIN
  outcome := studio.studio_trends_commit_page(
    p_location,p_run,p_job,p_worker,p_lease,p_expected_cursor_version,p_next_cursor,p_posts,p_observations,p_calls,p_meta
  );
  IF outcome->>'outcome' <> 'committed' OR p_snapshot IS NULL THEN RETURN outcome; END IF;
  captured_at := studio.studio_trends_try_timestamptz(p_snapshot->>'observedAt');
  IF captured_at IS NULL OR NOT isfinite(captured_at)
    OR jsonb_typeof(p_snapshot->'fields') IS DISTINCT FROM 'array'
    OR jsonb_typeof(p_snapshot->'operation') IS DISTINCT FROM 'string'
    OR jsonb_typeof(p_snapshot->'evidenceId') IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'invalid_ranking_metadata' USING ERRCODE='22023';
  END IF;

  WITH source AS (
    SELECT r.finished_at, m.platform, m.scope, s.fields AS consent_fields,
      CASE
        WHEN m.scope='own_account' THEN 'account.read_own_media'
        WHEN m.platform='youtube' THEN 'post.read_public_metadata'
        ELSE 'account.discover_public'
      END AS operation,
      CASE
        WHEN m.platform='instagram' AND m.scope='own_account' THEN ARRAY['media_type','media_product_type','caption']
        WHEN m.platform='instagram' THEN ARRAY['media.media_type','media.media_product_type','media.caption','username','business_discovery.id']
        WHEN m.platform='facebook' AND m.scope='own_account' THEN ARRAY['permalink_url','message']
        WHEN m.platform='facebook' THEN ARRAY['posts.permalink_url','posts.message','name','id']
        WHEN m.platform='youtube' THEN ARRAY['liveBroadcastContent','channelId','channelTitle','title']
        WHEN m.platform='tiktok' THEN ARRAY['title','brand_content_toggle']
      END AS snapshot_fields,
      coalesce(pc.refresh_expires_at,pc.expires_at) AS connection_expiry
    FROM studio.studio_trends_monitor_runs r
    JOIN studio.studio_trends_monitors m ON m.location_id=r.location_id AND m.id=r.monitor_id
    JOIN studio.studio_trends_monitor_consents s
      ON s.location_id=r.location_id AND s.monitor_id=r.monitor_id AND s.version=r.consent_version
    LEFT JOIN LATERAL (SELECT studio.studio_trends_parse_connection_id(r.connection_id) AS ref) conn ON true
    LEFT JOIN studio.platform_trends_connections pc
      ON pc.app=m.app AND pc.clerk_user_id=conn.ref->>'user' AND pc.provider=conn.ref->>'provider'
    WHERE r.location_id=p_location AND r.id=p_run AND r.status='committed'
      AND captured_at BETWEEN greatest(r.created_at - interval '5 minutes',s.granted_at) AND r.finished_at
      AND s.revoked_at IS NULL AND (p_snapshot->>'operation')=ANY(s.operations)
      AND (p_snapshot->>'evidenceId')=ANY(s.evidence_ids)
  ), page_posts AS (
    SELECT post, count(*) OVER (PARTITION BY post->>'externalId') AS matches
    FROM jsonb_array_elements(p_posts) AS item(post)
  )
  INSERT INTO studio.studio_trends_ranking_metadata
    (location_id,run_id,contender_id,operation,evidence_id,observed_at,available_at,delete_by,fields)
  SELECT p_location,p_run,c.id,s.operation,p_snapshot->>'evidenceId',captured_at,s.finished_at,ttl.delete_by,meta.fields
  FROM source s
  JOIN page_posts p ON p.matches=1 AND p.post->>'visibility'='visible' AND p.post->>'evidenceId'=p_snapshot->>'evidenceId'
  JOIN studio.studio_trends_contenders c
    ON c.location_id=p_location AND c.platform=s.platform AND c.link_kind='post' AND c.external_id=p.post->>'externalId'
  JOIN LATERAL (
    SELECT min(o.delete_by) AS observation_expiry, max(o.observed_at) AS last_observed
    FROM studio.studio_trends_observations o
    WHERE o.location_id=p_location AND o.run_id=p_run AND o.contender_id=c.id
  ) obs ON obs.observation_expiry IS NOT NULL AND obs.last_observed <= s.finished_at
  CROSS JOIN LATERAL (
    SELECT least(obs.observation_expiry,(p.post->>'deleteBy')::timestamptz,s.connection_expiry) AS delete_by
  ) ttl
  CROSS JOIN LATERAL (
    SELECT jsonb_object_agg(f.key,f.value) AS fields
    FROM jsonb_each(
      CASE WHEN jsonb_typeof(p.post->'displayFields')='object' THEN (p.post->'displayFields') - 'id' ELSE '{}'::jsonb END
      || CASE
        WHEN s.platform='facebook' AND s.scope='rival_public' THEN jsonb_build_object('id',p.post->>'authorExternalId')
        WHEN s.platform='instagram' AND s.scope='rival_public' THEN jsonb_build_object('business_discovery.id',p.post->>'authorExternalId')
        ELSE '{}'::jsonb END
    ) f
    WHERE f.key=ANY(s.snapshot_fields) AND p_snapshot->'fields' ? f.key
      AND (cardinality(s.consent_fields)=0 OR f.key=ANY(s.consent_fields))
      AND CASE WHEN f.key='brand_content_toggle' THEN jsonb_typeof(f.value)='boolean'
        ELSE jsonb_typeof(f.value)='string' AND char_length(f.value #>> '{}') BETWEEN 1 AND 2000 END
  ) meta
  WHERE s.operation=p_snapshot->>'operation'
    AND c.visibility='visible' AND c.deleted_at_provider IS NULL
    AND ttl.delete_by > greatest(clock_timestamp(),s.finished_at)
    AND meta.fields IS NOT NULL;
  RETURN outcome;
END $$;

-- Keep the existing keyset and tenant checks. A stable statement lets final validation replay every
-- page under one PostgreSQL MVCC snapshot, including the terminal empty page.
ALTER FUNCTION studio.studio_trends_ranking_evidence_page(text,text,text,timestamptz,jsonb,timestamptz,bigint,integer) STABLE;

CREATE FUNCTION studio.studio_trends_ranking_evidence_batch(
  p_location_id text, p_app text, p_user text, p_as_of timestamptz, p_filters jsonb,
  p_after_observed_at timestamptz, p_after_id bigint, p_page_size integer
) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  WITH page AS MATERIALIZED (
    SELECT coalesce(jsonb_agg(to_jsonb(o) || jsonb_build_object('metadata_snapshot',
      CASE WHEN snap.run_id IS NOT NULL THEN to_jsonb(snap) - 'location_id' - 'contender_id' - 'run_id' END
    ) ORDER BY o.observed_at,o.observation_id::bigint),'[]'::jsonb) AS rows
    FROM studio.studio_trends_ranking_evidence_page(
      p_location_id,p_app,p_user,p_as_of,p_filters,p_after_observed_at,p_after_id,p_page_size
    ) o
    LEFT JOIN studio.studio_trends_ranking_metadata snap
      ON snap.location_id=p_location_id AND snap.run_id=o.run_id AND snap.contender_id=o.contender_id
      AND snap.observed_at >= o.consent_granted_at AND snap.available_at <= p_as_of
      AND snap.available_at <= o.available_at AND snap.delete_by > statement_timestamp()
      AND snap.evidence_id=ANY(o.consent_evidence_ids) AND snap.operation=ANY(o.consent_operations)
  )
  SELECT jsonb_build_object('rows',rows,'version',encode(sha256(convert_to(rows::text,'UTF8')),'hex')) FROM page
$$;

CREATE FUNCTION studio.studio_trends_validate_ranking_scan(
  p_location_id text, p_app text, p_user text, p_as_of timestamptz, p_filters jsonb,
  p_page_size integer, p_pages jsonb
) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT NOT EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_pages) AS p(observed_at timestamptz, id bigint, version text)
    WHERE p.version IS DISTINCT FROM (studio.studio_trends_ranking_evidence_batch(
      p_location_id,p_app,p_user,p_as_of,p_filters,p.observed_at,p.id,p_page_size
    )->>'version')
  )
$$;

-- Add the metadata deadline to the existing scheduled sweep. Retire only rows due for deletion.
ALTER FUNCTION studio.studio_trends_purge_expired(timestamptz,integer) RENAME TO studio_trends_purge_expired_phase3;
CREATE FUNCTION studio.studio_trends_purge_expired(p_now timestamptz, p_limit integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE counts jsonb;
DECLARE removed integer;
BEGIN
  counts := studio.studio_trends_purge_expired_phase3(p_now,p_limit);
  DELETE FROM studio.studio_trends_ranking_metadata s
  WHERE (s.location_id,s.run_id,s.contender_id) IN (
    SELECT x.location_id,x.run_id,x.contender_id FROM studio.studio_trends_ranking_metadata x
    WHERE x.delete_by <= p_now ORDER BY x.delete_by LIMIT p_limit
  );
  GET DIAGNOSTICS removed = ROW_COUNT;
  IF removed = 0 THEN RETURN counts; END IF;
  RETURN counts || jsonb_build_object('metadataDeleted',removed);
END $$;

REVOKE ALL ON TABLE studio.studio_trends_ranking_metadata FROM PUBLIC;
DO $$
DECLARE fn text;
DECLARE r text;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'studio.studio_trends_commit_page(text,uuid,uuid,text,uuid,bigint,text,jsonb,jsonb,integer,jsonb,jsonb)',
    'studio.studio_trends_ranking_evidence_batch(text,text,text,timestamptz,jsonb,timestamptz,bigint,integer)',
    'studio.studio_trends_validate_ranking_scan(text,text,text,timestamptz,jsonb,integer,jsonb)',
    'studio.studio_trends_purge_expired(timestamptz,integer)',
    'studio.studio_trends_purge_expired_phase3(timestamptz,integer)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',fn);
    FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','estio_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=r) THEN
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I',fn,r);
        IF (r='estio_app' AND fn NOT LIKE '%purge_expired_phase3%')
          OR (r='service_role' AND fn LIKE 'studio.studio_trends_purge_expired(%') THEN
          EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',fn,r);
        END IF;
      END IF;
    END LOOP;
  END LOOP;
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','estio_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=r) THEN
      EXECUTE format('REVOKE ALL ON TABLE studio.studio_trends_ranking_metadata FROM %I',r);
    END IF;
  END LOOP;
END $$;

COMMIT;
