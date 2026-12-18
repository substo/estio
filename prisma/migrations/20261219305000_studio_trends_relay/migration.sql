-- Studio Trends phase 5 (subtask 3): the restricted device relay. Additive over 20261219304000_studio_trends_mac_browser.
-- Nothing here opens a network route. The gateway's Trends listener (scripts/device-tunnel-gateway.ts) and the Mac relay client call
-- these functions to confirm a lease and to fence it by lease id, grant version and device.
--
--   1. Relay capability negotiation. A `device_relay` lease may carry traffic only through a device that reports it can:
--        - a Mac reports `trendsRelay: { protocolVersion }` in its heartbeat (studio.studio_devices.report), at or above the server minimum;
--        - an Android phone's heartbeat carries `app_version` (public."SmsRelayDevice"."appVersion"), at or above the server minimum.
--      A lease open, a renewal and a renewal by device refuse a device below the minimum with `companion_update_required`. A renewal also
--      stops the lease (`companion_outdated`). An iPhone (platform other than android) and anything that is neither kind never passes.
--      Older apps and companions keep working for everything else (WhatsApp, SMS, local browser). The three public lease functions are
--      replaced by wrappers with two more parameters. The subtask 2 bodies stay as private `_v2` functions that only the wrappers call.
--   2. studio_trends_device_relay_lease_verify: the read-only fence the gateway repeats every few seconds while a listener is open.
--   3. studio_trends_device_relay_token_lease: the paired Mac proves its device token and names a lease; the server learns whether a tunnel
--      token may be issued for it.
BEGIN;

-- ---- 1. Capability ---------------------------------------------------------------------------------------------------------------

-- True when dotted version p_have ("1.1", "1.2.3", "1.1-beta") is at least p_need. A missing or unreadable version is not. Mirrors
-- versionAtLeast in lib/studio/trends/devices/relay-policy.ts.
CREATE FUNCTION studio.studio_trends_device_version_at_least(p_have text, p_need text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE v_have text; a integer[]; b integer[]; i integer; x integer; y integer;
BEGIN
  IF p_have IS NULL OR p_need IS NULL THEN RETURN false; END IF;
  v_have := substring(btrim(p_have) from '^[0-9]{1,9}(?:\.[0-9]{1,9}){0,3}');
  IF v_have IS NULL OR p_need !~ '^[0-9]{1,9}(?:\.[0-9]{1,9}){0,3}$' THEN RETURN false; END IF;
  a := string_to_array(v_have, '.')::integer[];
  b := string_to_array(p_need, '.')::integer[];
  FOR i IN 1 .. greatest(cardinality(a), cardinality(b)) LOOP
    x := coalesce(a[i], 0); y := coalesce(b[i], 0);
    IF x <> y THEN RETURN x > y; END IF;
  END LOOP;
  RETURN true;
END $$;

-- NULL when the device can carry relay streams, else 'companion_update_required'. Fails closed: an unknown kind, a missing report, a missing
-- version, a version below the minimum and a platform that is not android all deny. Reads only.
CREATE FUNCTION studio.studio_trends_device_relay_denial(p_location_id text, p_app text, p_device_kind text, p_device_id text, p_min_protocol integer, p_min_android text)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_report jsonb; v_version numeric; v_platform text; v_app_version text;
BEGIN
  IF p_device_kind = 'mac_companion' THEN
    IF p_device_id IS NULL OR p_device_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN 'companion_update_required'; END IF;
    SELECT x.report INTO v_report FROM studio.studio_devices x WHERE x.id = p_device_id::uuid AND x.location_id = p_location_id AND x.app = p_app;
    IF NOT FOUND OR v_report IS NULL THEN RETURN 'companion_update_required'; END IF;
    IF jsonb_typeof(v_report #> '{trendsRelay,protocolVersion}') = 'number' THEN v_version := (v_report #>> '{trendsRelay,protocolVersion}')::numeric; END IF;
    IF v_version IS NULL OR v_version < coalesce(p_min_protocol, 2147483647) THEN RETURN 'companion_update_required'; END IF;
    RETURN NULL;
  ELSIF p_device_kind = 'android_relay' THEN
    IF to_regclass('public."SmsRelayDevice"') IS NULL OR p_device_id IS NULL OR p_device_id !~ '^[A-Za-z0-9_-]{8,64}$' THEN RETURN 'companion_update_required'; END IF;
    EXECUTE 'SELECT d.platform, d."appVersion" FROM public."SmsRelayDevice" d WHERE d.id = $1 AND d."locationId" = $2'
      INTO v_platform, v_app_version USING p_device_id, p_location_id;
    IF v_platform IS DISTINCT FROM 'android' OR NOT studio.studio_trends_device_version_at_least(v_app_version, p_min_android) THEN RETURN 'companion_update_required'; END IF;
    RETURN NULL;
  END IF;
  RETURN 'companion_update_required';
END $$;

-- Renewal check: stops an active relay lease whose device no longer meets the minimum. Same shape as the subtask 2 browser check.
CREATE FUNCTION studio.studio_trends_device_relay_lease_check(p_location_id text, p_app text, p_lease_id uuid, p_min_protocol integer, p_min_android text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE l studio.studio_trends_device_leases%rowtype; v_now timestamptz := clock_timestamp(); v_stopped uuid;
BEGIN
  SELECT * INTO l FROM studio.studio_trends_device_leases x WHERE x.location_id = p_location_id AND x.id = p_lease_id AND x.app = p_app;
  IF NOT FOUND OR l.stopped_at IS NOT NULL OR l.operation <> 'device_relay' THEN RETURN NULL; END IF;
  IF studio.studio_trends_device_relay_denial(l.location_id, l.app, l.device_kind, l.device_id, p_min_protocol, p_min_android) IS NULL THEN RETURN NULL; END IF;
  UPDATE studio.studio_trends_device_leases x SET stopped_at = v_now, stop_reason = 'companion_outdated', stopped_by = 'system'
   WHERE x.location_id = l.location_id AND x.id = l.id AND x.stopped_at IS NULL RETURNING x.id INTO v_stopped;
  IF v_stopped IS NOT NULL THEN PERFORM studio.studio_trends_device_leases_stopped(l.location_id, ARRAY[l.id], 'companion_outdated'); END IF;
  RETURN studio.studio_trends_device_deny('companion_update_required', jsonb_build_object('stopReason', 'companion_outdated'));
END $$;

ALTER FUNCTION studio.studio_trends_device_lease_open(text,text,text,uuid,bigint,text,text,integer,boolean,text[],integer) RENAME TO studio_trends_device_lease_open_v2;
ALTER FUNCTION studio.studio_trends_device_lease_renew(text,text,text,uuid,bigint,integer,boolean,text[],integer) RENAME TO studio_trends_device_lease_renew_v2;
ALTER FUNCTION studio.studio_trends_device_lease_renew_by_device(text,text,uuid,bigint,integer,boolean,text[],integer) RENAME TO studio_trends_device_lease_renew_by_device_v2;

CREATE FUNCTION studio.studio_trends_device_lease_open(
  p_location_id text, p_app text, p_user text, p_grant_id uuid, p_expected_version bigint, p_session_id text, p_platform text,
  p_ttl_seconds integer, p_remote_verified boolean, p_allowed_operations text[], p_min_companion_protocol integer DEFAULT 1,
  p_min_relay_protocol integer DEFAULT 1, p_min_android_relay_version text DEFAULT '1.1'
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE g studio.studio_trends_device_grants%rowtype;
BEGIN
  -- Only the grant's owner learns that the device is outdated. Everyone else gets the earlier answer.
  SELECT * INTO g FROM studio.studio_trends_device_grants x WHERE x.location_id = p_location_id AND x.id = p_grant_id AND x.app = p_app;
  IF FOUND AND g.owner_clerk_user_id = p_user AND g.revoked_at IS NULL AND g.operation = 'device_relay'
    AND studio.studio_trends_device_relay_denial(g.location_id, g.app, g.device_kind, g.device_id, p_min_relay_protocol, p_min_android_relay_version) IS NOT NULL THEN
    RETURN studio.studio_trends_device_deny('companion_update_required');
  END IF;
  RETURN studio.studio_trends_device_lease_open_v2(p_location_id, p_app, p_user, p_grant_id, p_expected_version, p_session_id, p_platform,
    p_ttl_seconds, p_remote_verified, p_allowed_operations, p_min_companion_protocol);
END $$;

CREATE FUNCTION studio.studio_trends_device_lease_renew(
  p_location_id text, p_app text, p_user text, p_lease_id uuid, p_bytes bigint, p_requests integer, p_remote_verified boolean, p_allowed_operations text[],
  p_min_companion_protocol integer DEFAULT 1, p_min_relay_protocol integer DEFAULT 1, p_min_android_relay_version text DEFAULT '1.1'
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_deny jsonb;
BEGIN
  v_deny := studio.studio_trends_device_relay_lease_check(p_location_id, p_app, p_lease_id, p_min_relay_protocol, p_min_android_relay_version);
  IF v_deny IS NOT NULL THEN RETURN v_deny; END IF;
  RETURN studio.studio_trends_device_lease_renew_v2(p_location_id, p_app, p_user, p_lease_id, p_bytes, p_requests, p_remote_verified, p_allowed_operations, p_min_companion_protocol);
END $$;

CREATE FUNCTION studio.studio_trends_device_lease_renew_by_device(
  p_token_hash text, p_app text, p_lease_id uuid, p_bytes bigint, p_requests integer, p_remote_verified boolean, p_allowed_operations text[],
  p_min_companion_protocol integer DEFAULT 1, p_min_relay_protocol integer DEFAULT 1, p_min_android_relay_version text DEFAULT '1.1'
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_deny jsonb; d studio.studio_devices%rowtype;
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$' OR p_app IS NULL OR p_app NOT IN ('estio','substo') OR p_lease_id IS NULL THEN
    RAISE EXCEPTION 'invalid_lease' USING ERRCODE='22023';
  END IF;
  SELECT * INTO d FROM studio.studio_devices x WHERE x.token_hash = p_token_hash AND x.app = p_app AND x.revoked_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'device_unauthorized' USING ERRCODE='42501'; END IF;
  IF EXISTS (SELECT 1 FROM studio.studio_trends_device_leases x WHERE x.location_id = d.location_id AND x.id = p_lease_id AND x.app = p_app
      AND x.device_kind = 'mac_companion' AND x.device_id = d.id::text) THEN
    v_deny := studio.studio_trends_device_relay_lease_check(d.location_id, p_app, p_lease_id, p_min_relay_protocol, p_min_android_relay_version);
    IF v_deny IS NOT NULL THEN RETURN v_deny; END IF;
  END IF;
  RETURN studio.studio_trends_device_lease_renew_by_device_v2(p_token_hash, p_app, p_lease_id, p_bytes, p_requests, p_remote_verified, p_allowed_operations, p_min_companion_protocol);
END $$;

-- ---- 2. The gateway's fence ------------------------------------------------------------------------------------------------------

-- Reads only. Ok only when ALL of these hold right now: the realm matches, the lease exists for this exact device and kind, it is a
-- `device_relay` lease that is neither stopped nor expired, the grant is unrevoked, unexpired and still at the version the caller expects
-- (and the version the lease opened with), the owner is a member, Trends and the operation are on, remote execution is verified, the
-- platform is granted, the device is online and capable, and the account connection (if any) is unchanged. It never stops a lease: a
-- renewal does that. The answer carries what the listener enforces: the owner (for renewLease), the platform, the granted destinations,
-- the limits and the usage so far.
CREATE FUNCTION studio.studio_trends_device_relay_lease_verify(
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
  IF NOT FOUND OR l.operation <> 'device_relay' OR l.device_kind <> p_device_kind OR l.device_id <> p_device_id THEN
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
  IF NOT ('device_relay' = ANY (coalesce(p_allowed_operations, '{}'::text[]))) THEN
    RETURN studio.studio_trends_device_deny('operation_disabled', jsonb_build_object('operation', 'device_relay'));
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
    'grant', jsonb_build_object('id', g.id, 'version', g.version, 'platforms', to_jsonb(g.platforms), 'destinations', to_jsonb(g.destinations), 'expiresAt', g.expires_at),
    'platform', l.platform, 'serverNow', v_now);
END $$;

-- ---- 3. The Mac's tunnel token ---------------------------------------------------------------------------------------------------

-- The paired Mac names a lease with its device token. Ok only when the token is a live device of this app and the lease is a relay lease
-- of exactly this Mac that passes the verify above. Reads only. A bad token raises 42501, as the other device functions do.
CREATE FUNCTION studio.studio_trends_device_relay_token_lease(
  p_token_hash text, p_app text, p_lease_id uuid, p_remote_verified boolean, p_allowed_operations text[],
  p_min_relay_protocol integer DEFAULT 1, p_min_android_relay_version text DEFAULT '1.1'
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d studio.studio_devices%rowtype; l studio.studio_trends_device_leases%rowtype;
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$' OR p_app IS NULL OR p_app NOT IN ('estio','substo') OR p_lease_id IS NULL THEN
    RAISE EXCEPTION 'invalid_lease' USING ERRCODE='22023';
  END IF;
  SELECT * INTO d FROM studio.studio_devices x WHERE x.token_hash = p_token_hash AND x.app = p_app AND x.revoked_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'device_unauthorized' USING ERRCODE='42501'; END IF;
  SELECT * INTO l FROM studio.studio_trends_device_leases x
   WHERE x.location_id = d.location_id AND x.id = p_lease_id AND x.app = p_app AND x.device_kind = 'mac_companion' AND x.device_id = d.id::text;
  IF NOT FOUND THEN RETURN studio.studio_trends_device_deny('lease_not_found'); END IF;
  RETURN studio.studio_trends_device_relay_lease_verify(d.location_id, p_lease_id, l.grant_version, 'mac_companion', d.id::text, p_remote_verified,
    p_allowed_operations, p_min_relay_protocol, p_min_android_relay_version);
END $$;

-- ---- 4. Privileges ---------------------------------------------------------------------------------------------------------------

DO $$
DECLARE fn text; role_name text;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'studio.studio_trends_device_version_at_least(text,text)',
    'studio.studio_trends_device_relay_denial(text,text,text,text,integer,text)',
    'studio.studio_trends_device_relay_lease_check(text,text,uuid,integer,text)',
    'studio.studio_trends_device_lease_open_v2(text,text,text,uuid,bigint,text,text,integer,boolean,text[],integer)',
    'studio.studio_trends_device_lease_renew_v2(text,text,text,uuid,bigint,integer,boolean,text[],integer)',
    'studio.studio_trends_device_lease_renew_by_device_v2(text,text,uuid,bigint,integer,boolean,text[],integer)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', fn);
    FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','estio_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I', fn, role_name); END IF;
    END LOOP;
  END LOOP;
  FOREACH fn IN ARRAY ARRAY[
    'studio.studio_trends_device_lease_open(text,text,text,uuid,bigint,text,text,integer,boolean,text[],integer,integer,text)',
    'studio.studio_trends_device_lease_renew(text,text,text,uuid,bigint,integer,boolean,text[],integer,integer,text)',
    'studio.studio_trends_device_lease_renew_by_device(text,text,uuid,bigint,integer,boolean,text[],integer,integer,text)',
    'studio.studio_trends_device_relay_lease_verify(text,uuid,bigint,text,text,boolean,text[],integer,text)',
    'studio.studio_trends_device_relay_token_lease(text,text,uuid,boolean,text[],integer,text)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', fn);
    FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','estio_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I', fn, role_name);
        IF role_name = 'estio_app' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I', fn, role_name); END IF;
      END IF;
    END LOOP;
  END LOOP;
END $$;

COMMIT;
