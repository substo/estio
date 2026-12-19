-- A cloud browser claims one lease once. Store only its destination host, never its URL or browser state.
BEGIN;

ALTER TABLE studio.studio_trends_device_leases ADD COLUMN cloud_target_host text
  CHECK (cloud_target_host IS NULL OR (operation = 'cloud_browser' AND char_length(cloud_target_host) <= 253));


CREATE OR REPLACE FUNCTION studio.studio_trends_device_relay_lease_check(p_location_id text, p_app text, p_lease_id uuid, p_min_protocol integer, p_min_android text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE l studio.studio_trends_device_leases%rowtype; v_now timestamptz := clock_timestamp(); v_stopped uuid;
BEGIN
  SELECT * INTO l FROM studio.studio_trends_device_leases x WHERE x.location_id = p_location_id AND x.id = p_lease_id AND x.app = p_app;
  IF NOT FOUND OR l.stopped_at IS NOT NULL OR l.operation NOT IN ('device_relay', 'cloud_browser') THEN RETURN NULL; END IF;
  IF studio.studio_trends_device_relay_denial(l.location_id, l.app, l.device_kind, l.device_id, p_min_protocol, p_min_android) IS NULL THEN RETURN NULL; END IF;
  UPDATE studio.studio_trends_device_leases x SET stopped_at = v_now, stop_reason = 'companion_outdated', stopped_by = 'system'
   WHERE x.location_id = l.location_id AND x.id = l.id AND x.stopped_at IS NULL RETURNING x.id INTO v_stopped;
  IF v_stopped IS NOT NULL THEN PERFORM studio.studio_trends_device_leases_stopped(l.location_id, ARRAY[l.id], 'companion_outdated'); END IF;
  RETURN studio.studio_trends_device_deny('companion_update_required', jsonb_build_object('stopReason', 'companion_outdated'));
END $$;

CREATE OR REPLACE FUNCTION studio.studio_trends_device_lease_open(
  p_location_id text, p_app text, p_user text, p_grant_id uuid, p_expected_version bigint, p_session_id text, p_platform text,
  p_ttl_seconds integer, p_remote_verified boolean, p_allowed_operations text[], p_min_companion_protocol integer DEFAULT 1,
  p_min_relay_protocol integer DEFAULT 1, p_min_android_relay_version text DEFAULT '1.1'
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE g studio.studio_trends_device_grants%rowtype;
BEGIN
  -- Only the grant's owner learns that the device is outdated. Everyone else gets the earlier answer.
  SELECT * INTO g FROM studio.studio_trends_device_grants x WHERE x.location_id = p_location_id AND x.id = p_grant_id AND x.app = p_app;
  IF FOUND AND g.owner_clerk_user_id = p_user AND g.revoked_at IS NULL AND g.operation IN ('device_relay', 'cloud_browser')
    AND studio.studio_trends_device_relay_denial(g.location_id, g.app, g.device_kind, g.device_id, p_min_relay_protocol, p_min_android_relay_version) IS NOT NULL THEN
    RETURN studio.studio_trends_device_deny('companion_update_required');
  END IF;
  RETURN studio.studio_trends_device_lease_open_v2(p_location_id, p_app, p_user, p_grant_id, p_expected_version, p_session_id, p_platform,
    p_ttl_seconds, p_remote_verified, p_allowed_operations, p_min_companion_protocol);
END $$;

CREATE OR REPLACE FUNCTION studio.studio_trends_device_relay_lease_verify(
  p_location_id text, p_lease_id uuid, p_expected_version bigint, p_device_kind text, p_device_id text, p_remote_verified boolean,
  p_allowed_operations text[], p_min_relay_protocol integer DEFAULT 1, p_min_android_relay_version text DEFAULT '1.1'
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE l studio.studio_trends_device_leases%rowtype; g studio.studio_trends_device_grants%rowtype; st jsonb; conn jsonb; v_now timestamptz := clock_timestamp(); v_role text;
BEGIN
  IF p_location_id IS NULL OR p_lease_id IS NULL OR p_expected_version IS NULL OR p_expected_version < 1
    OR p_device_kind IS NULL OR p_device_kind NOT IN ('mac_companion','android_relay') OR p_device_id IS NULL THEN
    RAISE EXCEPTION 'invalid_lease' USING ERRCODE='22023';
  END IF;
  SELECT * INTO l FROM studio.studio_trends_device_leases x WHERE x.location_id = p_location_id AND x.id = p_lease_id;
  IF NOT FOUND OR l.operation NOT IN ('device_relay', 'cloud_browser') OR l.device_kind <> p_device_kind OR l.device_id <> p_device_id THEN
    RETURN studio.studio_trends_device_deny('lease_not_found');
  END IF;
  IF NOT studio.studio_trends_device_realm_ok(l.location_id, l.app) THEN RETURN studio.studio_trends_device_deny('wrong_realm'); END IF;
  IF l.stopped_at IS NOT NULL THEN RETURN studio.studio_trends_device_deny('lease_stopped', jsonb_build_object('stopReason', l.stop_reason)); END IF;
  IF l.expires_at <= v_now THEN RETURN studio.studio_trends_device_deny('lease_expired'); END IF;
  SELECT * INTO g FROM studio.studio_trends_device_grants x WHERE x.location_id = l.location_id AND x.id = l.grant_id;
  IF NOT FOUND THEN RETURN studio.studio_trends_device_deny('lease_not_found'); END IF;
  IF g.revoked_at IS NOT NULL THEN RETURN studio.studio_trends_device_deny('grant_revoked'); END IF;
  IF g.expires_at <= v_now THEN RETURN studio.studio_trends_device_deny('grant_expired'); END IF;
  IF g.version <> l.grant_version OR g.version <> p_expected_version THEN
    RETURN studio.studio_trends_device_deny('version_stale', jsonb_build_object('version', g.version));
  END IF;
  IF NOT studio.studio_trends_device_member_ok(l.location_id, l.app, l.owner_clerk_user_id) THEN RETURN studio.studio_trends_device_deny('not_member'); END IF;
  IF NOT studio.studio_trends_device_enabled(l.location_id) THEN RETURN studio.studio_trends_device_deny('trends_disabled'); END IF;
  IF NOT (ARRAY['device_relay', l.operation] <@ coalesce(p_allowed_operations, '{}'::text[])) THEN
    RETURN studio.studio_trends_device_deny('operation_disabled', jsonb_build_object('operation', l.operation));
  END IF;
  IF coalesce(p_remote_verified, false) IS NOT TRUE THEN RETURN studio.studio_trends_device_deny('remote_execution_unverified'); END IF;
  IF NOT (l.platform = ANY (g.platforms)) THEN RETURN studio.studio_trends_device_deny('platform_not_granted'); END IF;
  SELECT m.role::text INTO v_role FROM public."UserLocationRole" m JOIN public."User" u ON u.id = m."userId"
    WHERE m."locationId" = l.location_id AND u."clerkId" = l.owner_clerk_user_id AND u."authRealm"::text = l.app;
  st := studio.studio_trends_device_state(l.location_id, l.app, l.device_kind, l.device_id, l.owner_clerk_user_id, v_role = 'ADMIN', false);
  IF NOT (st->>'found')::boolean OR NOT (st->>'supported')::boolean THEN RETURN studio.studio_trends_device_deny('device_unsupported'); END IF;
  IF NOT (st->>'owned')::boolean THEN RETURN studio.studio_trends_device_deny('device_not_owned'); END IF;
  IF NOT (st->>'online')::boolean THEN RETURN studio.studio_trends_device_deny('device_offline', jsonb_build_object('why', st->>'why')); END IF;
  IF studio.studio_trends_device_relay_denial(l.location_id, l.app, l.device_kind, l.device_id, p_min_relay_protocol, p_min_android_relay_version) IS NOT NULL THEN
    RETURN studio.studio_trends_device_deny('companion_update_required');
  END IF;
  IF g.connection_id IS NOT NULL THEN
    conn := studio.studio_trends_device_connection_check(l.app, l.owner_clerk_user_id, g.connection_id);
    IF NOT (conn->>'ok')::boolean OR (conn->>'version')::uuid IS DISTINCT FROM g.connection_version THEN
      RETURN studio.studio_trends_device_deny('connection_unavailable');
    END IF;
  END IF;
  RETURN jsonb_build_object('ok', true,
    'principal', jsonb_build_object('app', l.app, 'locationId', l.location_id, 'userId', l.owner_clerk_user_id),
    'lease', studio.studio_trends_device_lease_json(l),
    'grant', jsonb_build_object('id', g.id, 'version', g.version, 'connectionId', g.connection_id, 'platforms', to_jsonb(g.platforms), 'destinations', to_jsonb(g.destinations), 'expiresAt', g.expires_at),
    'platform', l.platform, 'serverNow', v_now, 'cloudTargetHost', l.cloud_target_host);
END $$;

-- The owner is the only account allowed to claim a browser lease, even when a Location admin can stop it.
-- The Mac can attach its relay socket before the claim. The gateway needs this claim before it opens SOCKS.
CREATE FUNCTION studio.studio_trends_device_cloud_claim(
  p_location_id text, p_app text, p_user text, p_lease_id uuid, p_expected_version bigint, p_platform text, p_target_host text,
  p_remote_verified boolean, p_allowed_operations text[], p_min_relay_protocol integer, p_min_android_relay_version text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE l studio.studio_trends_device_leases%rowtype; v_check jsonb;
BEGIN
  SELECT * INTO l FROM studio.studio_trends_device_leases x
    WHERE x.location_id = p_location_id AND x.app = p_app AND x.owner_clerk_user_id = p_user
      AND x.id = p_lease_id AND x.operation = 'cloud_browser' FOR UPDATE;
  IF NOT FOUND THEN RETURN studio.studio_trends_device_deny('lease_not_found'); END IF;
  IF l.platform IS DISTINCT FROM p_platform THEN RETURN studio.studio_trends_device_deny('platform_not_granted'); END IF;
  v_check := studio.studio_trends_device_relay_lease_verify(p_location_id, l.id, p_expected_version, l.device_kind, l.device_id,
    p_remote_verified, p_allowed_operations, p_min_relay_protocol, p_min_android_relay_version);
  IF NOT (v_check->>'ok')::boolean THEN RETURN v_check; END IF;
  IF l.cloud_target_host IS NOT NULL THEN RETURN studio.studio_trends_device_deny('session_in_use'); END IF;
  IF p_target_host IS NULL OR p_target_host !~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$'
    OR char_length(p_target_host) > 253 OR NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements_text(v_check->'grant'->'destinations') AS d(host)
       WHERE p_target_host = d.host OR right(p_target_host, length(d.host) + 1) = '.' || d.host
    ) THEN RETURN studio.studio_trends_device_deny('destination_not_allowed'); END IF;
  UPDATE studio.studio_trends_device_leases x SET cloud_target_host = p_target_host
   WHERE x.location_id = l.location_id AND x.id = l.id;
  RETURN v_check || jsonb_build_object('cloudTargetHost', p_target_host);
END $$;

DO $$
DECLARE fn text := 'studio.studio_trends_device_cloud_claim(text,text,text,uuid,bigint,text,text,boolean,text[],integer,text)';
        role_name text;
BEGIN
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', fn);
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','estio_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I', fn, role_name);
      IF role_name = 'estio_app' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I', fn, role_name); END IF;
    END IF;
  END LOOP;
END $$;

COMMIT;
