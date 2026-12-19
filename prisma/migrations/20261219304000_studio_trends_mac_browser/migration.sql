-- Studio Trends phase 5 (subtask 2): the Mac companion's local browser.
-- Additive over 20261219303000_studio_trends_device_grants. Nothing here opens a network route, reads a page or fetches a URL.
--
--   1. Companion capability negotiation. A Mac reports `trendsBrowser` {protocolVersion, operations, profileId, profile} in its heartbeat
--      (studio.studio_devices.report). A lease open, a lease renewal and a Send to Trends refuse a Mac whose reported protocol is missing or
--      below the server minimum (`p_min_companion_protocol`, the server constant MIN_TRENDS_BROWSER_PROTOCOL) with `companion_update_required`.
--      A renewal also stops the lease (`companion_outdated`). The three public lease functions are replaced by wrappers with one extra
--      parameter. The subtask 1 bodies stay as private `_v1` functions that only the wrappers call.
--   2. Profile identity. The companion keeps a random id in its dedicated browser profile folder. A heartbeat that reports another id, or
--      that reports the profile as missing, revokes the Mac's local browser grants and stops their leases ('profile_changed'). The user must
--      approve again.
--   3. Send to Trends. studio_trends_device_share_grant / studio_trends_device_share_submit let the paired Mac add ONE validated URL to the
--      inbox of the grant's Location, with origin 'mac_browser'. The device token is the credential; the Location, app and account come from
--      the device row and the grant, never from the caller. No source, job or fetch is created.
BEGIN;

-- ---- 1. Wider reason lists -------------------------------------------------------------------------------------------------------

DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT con.conname FROM pg_constraint con
    WHERE con.contype = 'c' AND con.conrelid = 'studio.studio_trends_device_grants'::regclass
      AND pg_get_constraintdef(con.oid) LIKE '%owner_revoked%'
  LOOP
    EXECUTE format('ALTER TABLE studio.studio_trends_device_grants DROP CONSTRAINT %I', c.conname);
  END LOOP;
  FOR c IN SELECT con.conname FROM pg_constraint con
    WHERE con.contype = 'c' AND con.conrelid = 'studio.studio_trends_device_leases'::regclass
      AND pg_get_constraintdef(con.oid) LIKE '%user_stop%'
  LOOP
    EXECUTE format('ALTER TABLE studio.studio_trends_device_leases DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE studio.studio_trends_device_grants
  ADD CONSTRAINT studio_trends_device_grants_revoke_reason_check
  CHECK (revoke_reason IN ('owner_revoked','manager_revoked','device_revoked','device_disconnected','expired','profile_changed'));
ALTER TABLE studio.studio_trends_device_leases
  ADD CONSTRAINT studio_trends_device_leases_stop_reason_check
  CHECK (stop_reason IN ('user_stop','manager_stop','session_ended','grant_revoked','grant_changed','grant_expired','expired',
    'device_revoked','device_paused','device_disconnected','device_offline','membership_removed','trends_disabled','limit_reached',
    'connection_changed','remote_unverified','devices_disabled','profile_changed','companion_outdated'));

-- ---- 2. Inbox origin 'mac_browser' -------------------------------------------------------------------------------------------------

DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT con.conname FROM pg_constraint con
    WHERE con.contype = 'c' AND con.conrelid = 'studio.studio_trends_origins'::regclass
      AND pg_get_constraintdef(con.oid) LIKE '%monitor%' AND pg_get_constraintdef(con.oid) LIKE '%''share''%'
      AND pg_get_constraintdef(con.oid) NOT LIKE '%request_key%'
  LOOP
    EXECUTE format('ALTER TABLE studio.studio_trends_origins DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE studio.studio_trends_origins
  ADD CONSTRAINT studio_trends_origins_origin_check CHECK (origin IN ('paste','share','monitor','mac_browser')),
  -- The Mac that sent the link. No foreign key: a deleted device must not block or erase a team's inbox.
  ADD COLUMN device_id uuid,
  ADD CONSTRAINT studio_trends_origins_device_check CHECK (device_id IS NULL OR origin = 'mac_browser');
CREATE INDEX studio_trends_origins_device_idx ON studio.studio_trends_origins (location_id, device_id, created_at) WHERE device_id IS NOT NULL;

DO $$
DECLARE def text; patched text;
BEGIN
  -- The shared intake function accepts the new origin; everything else in it is unchanged.
  def := pg_get_functiondef('studio.studio_trends_submit_link(text,text,text,uuid,text,text,text,text,text,text,text,text,text,text,text,text)'::regprocedure);
  patched := replace(def, $o$p_origin NOT IN ('paste','share')$o$, $n$p_origin NOT IN ('paste','share','mac_browser')$n$);
  IF patched = def THEN RAISE EXCEPTION 'studio_trends_submit_link patch did not apply'; END IF;
  EXECUTE patched;
  -- A contender a person sent from the Mac is never removed with the monitor's retention, like a pasted or shared one.
  def := pg_get_functiondef('studio.studio_trends_purge_expired_phase3(timestamptz,integer)'::regprocedure);
  patched := replace(def, $o$o.origin IN ('paste','share')$o$, $n$o.origin IN ('paste','share','mac_browser')$n$);
  IF patched = def THEN RAISE EXCEPTION 'studio_trends_purge_expired_phase3 patch did not apply'; END IF;
  EXECUTE patched;
END $$;

-- ---- 3. Companion negotiation ----------------------------------------------------------------------------------------------------

-- NULL when the Mac's reported capability is current for `p_operation`, else 'companion_update_required'. Fails closed: a missing report,
-- a missing minimum, a protocol below the minimum or an operation the companion does not list all deny. Reads only.
CREATE FUNCTION studio.studio_trends_device_companion_denial(p_location_id text, p_app text, p_device_id text, p_operation text, p_min integer) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_report jsonb; v_version numeric;
BEGIN
  IF p_device_id IS NULL OR p_device_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN 'companion_update_required'; END IF;
  SELECT x.report INTO v_report FROM studio.studio_devices x WHERE x.id = p_device_id::uuid AND x.location_id = p_location_id AND x.app = p_app;
  IF NOT FOUND OR v_report IS NULL THEN RETURN 'companion_update_required'; END IF;
  IF jsonb_typeof(v_report #> '{trendsBrowser,protocolVersion}') = 'number' THEN v_version := (v_report #>> '{trendsBrowser,protocolVersion}')::numeric; END IF;
  IF v_version IS NULL OR v_version < coalesce(p_min, 2147483647)
    OR jsonb_typeof(v_report #> '{trendsBrowser,operations}') IS DISTINCT FROM 'array'
    OR NOT ((v_report #> '{trendsBrowser,operations}') ? p_operation) THEN
    RETURN 'companion_update_required';
  END IF;
  RETURN NULL;
END $$;

-- Renewal check: stops an active browser lease whose Mac no longer meets the minimum. Does not lock the lease before the core takes its
-- device, grant, lease locks, so the lock order is unchanged. Returns the denial, or NULL to let the core answer.
CREATE FUNCTION studio.studio_trends_device_companion_lease_check(p_location_id text, p_app text, p_lease_id uuid, p_min integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE l studio.studio_trends_device_leases%rowtype; v_now timestamptz := clock_timestamp(); v_stopped uuid;
BEGIN
  SELECT * INTO l FROM studio.studio_trends_device_leases x WHERE x.location_id = p_location_id AND x.id = p_lease_id AND x.app = p_app;
  IF NOT FOUND OR l.stopped_at IS NOT NULL OR l.device_kind <> 'mac_companion' OR l.operation NOT IN ('local_browser_share','local_browser_read') THEN RETURN NULL; END IF;
  IF studio.studio_trends_device_companion_denial(l.location_id, l.app, l.device_id, l.operation, p_min) IS NULL THEN RETURN NULL; END IF;
  UPDATE studio.studio_trends_device_leases x SET stopped_at = v_now, stop_reason = 'companion_outdated', stopped_by = 'system'
   WHERE x.location_id = l.location_id AND x.id = l.id AND x.stopped_at IS NULL RETURNING x.id INTO v_stopped;
  IF v_stopped IS NOT NULL THEN PERFORM studio.studio_trends_device_leases_stopped(l.location_id, ARRAY[l.id], 'companion_outdated'); END IF;
  RETURN studio.studio_trends_device_deny('companion_update_required', jsonb_build_object('stopReason', 'companion_outdated'));
END $$;

-- Keep the subtask 1 bodies as private functions and put the checked wrappers on the public names. The default (1) is only for direct SQL
-- callers; the server always passes MIN_TRENDS_BROWSER_PROTOCOL.
ALTER FUNCTION studio.studio_trends_device_lease_open(text,text,text,uuid,bigint,text,text,integer,boolean,text[]) RENAME TO studio_trends_device_lease_open_v1;
ALTER FUNCTION studio.studio_trends_device_lease_renew(text,text,text,uuid,bigint,integer,boolean,text[]) RENAME TO studio_trends_device_lease_renew_v1;
ALTER FUNCTION studio.studio_trends_device_lease_renew_by_device(text,text,uuid,bigint,integer,boolean,text[]) RENAME TO studio_trends_device_lease_renew_by_device_v1;

CREATE FUNCTION studio.studio_trends_device_lease_open(
  p_location_id text, p_app text, p_user text, p_grant_id uuid, p_expected_version bigint, p_session_id text, p_platform text,
  p_ttl_seconds integer, p_remote_verified boolean, p_allowed_operations text[], p_min_companion_protocol integer DEFAULT 1
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE g studio.studio_trends_device_grants%rowtype;
BEGIN
  -- Only the grant's owner learns that the companion is outdated. Everyone else gets the subtask 1 answer.
  SELECT * INTO g FROM studio.studio_trends_device_grants x WHERE x.location_id = p_location_id AND x.id = p_grant_id AND x.app = p_app;
  IF FOUND AND g.owner_clerk_user_id = p_user AND g.revoked_at IS NULL AND g.device_kind = 'mac_companion' AND g.operation IN ('local_browser_share','local_browser_read')
    AND studio.studio_trends_device_companion_denial(g.location_id, g.app, g.device_id, g.operation, p_min_companion_protocol) IS NOT NULL THEN
    RETURN studio.studio_trends_device_deny('companion_update_required');
  END IF;
  RETURN studio.studio_trends_device_lease_open_v1(p_location_id, p_app, p_user, p_grant_id, p_expected_version, p_session_id, p_platform,
    p_ttl_seconds, p_remote_verified, p_allowed_operations);
END $$;

CREATE FUNCTION studio.studio_trends_device_lease_renew(
  p_location_id text, p_app text, p_user text, p_lease_id uuid, p_bytes bigint, p_requests integer, p_remote_verified boolean, p_allowed_operations text[],
  p_min_companion_protocol integer DEFAULT 1
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_deny jsonb;
BEGIN
  v_deny := studio.studio_trends_device_companion_lease_check(p_location_id, p_app, p_lease_id, p_min_companion_protocol);
  IF v_deny IS NOT NULL THEN RETURN v_deny; END IF;
  RETURN studio.studio_trends_device_lease_renew_v1(p_location_id, p_app, p_user, p_lease_id, p_bytes, p_requests, p_remote_verified, p_allowed_operations);
END $$;

CREATE FUNCTION studio.studio_trends_device_lease_renew_by_device(
  p_token_hash text, p_app text, p_lease_id uuid, p_bytes bigint, p_requests integer, p_remote_verified boolean, p_allowed_operations text[],
  p_min_companion_protocol integer DEFAULT 1
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_deny jsonb; d studio.studio_devices%rowtype;
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$' OR p_app IS NULL OR p_app NOT IN ('estio','substo') OR p_lease_id IS NULL THEN
    RAISE EXCEPTION 'invalid_lease' USING ERRCODE='22023';
  END IF;
  SELECT * INTO d FROM studio.studio_devices x WHERE x.token_hash = p_token_hash AND x.app = p_app AND x.revoked_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'device_unauthorized' USING ERRCODE='42501'; END IF;
  -- The lease must name this device (the v1 body checks it again). A lease of another device is left to that answer.
  IF EXISTS (SELECT 1 FROM studio.studio_trends_device_leases x WHERE x.location_id = d.location_id AND x.id = p_lease_id AND x.app = p_app
      AND x.device_kind = 'mac_companion' AND x.device_id = d.id::text) THEN
    v_deny := studio.studio_trends_device_companion_lease_check(d.location_id, p_app, p_lease_id, p_min_companion_protocol);
    IF v_deny IS NOT NULL THEN RETURN v_deny; END IF;
  END IF;
  RETURN studio.studio_trends_device_lease_renew_by_device_v1(p_token_hash, p_app, p_lease_id, p_bytes, p_requests, p_remote_verified, p_allowed_operations);
END $$;

-- ---- 4. Profile identity ---------------------------------------------------------------------------------------------------------

-- Fires only when a heartbeat reports a trendsBrowser object whose profile id differs from the last reported id (another profile, or
-- the profile folder is gone and `profile` says "missing"). A report with no trendsBrowser at all (an older companion) is left to the
-- negotiation check. Same lock order as a device revoke: device, grants, leases.
CREATE FUNCTION studio.studio_trends_device_profile_changed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_now timestamptz := clock_timestamp(); v_grants uuid[];
BEGIN
  IF new.revoked_at IS NOT NULL THEN RETURN NULL; END IF;
  SELECT coalesce(array_agg(g.id ORDER BY g.id), '{}'::uuid[]) INTO v_grants FROM (
    SELECT x.id FROM studio.studio_trends_device_grants x
     WHERE x.location_id = new.location_id AND x.app = new.app AND x.device_kind = 'mac_companion' AND x.device_id = new.id::text
       AND x.operation IN ('local_browser_share','local_browser_read') AND x.revoked_at IS NULL ORDER BY x.id FOR UPDATE) g;
  IF cardinality(v_grants) = 0 THEN RETURN NULL; END IF;
  UPDATE studio.studio_trends_device_grants x SET revoked_at = v_now, revoked_by = 'system', version = x.version + 1, updated_at = v_now, revoke_reason = 'profile_changed'
   WHERE x.location_id = new.location_id AND x.id = ANY (v_grants);
  PERFORM studio.studio_trends_device_stop_grant_leases(new.location_id, v_grants, 'profile_changed', 'system');
  RETURN NULL;
END $$;
CREATE TRIGGER studio_trends_device_profile_changed AFTER UPDATE OF report ON studio.studio_devices
  FOR EACH ROW WHEN ((old.report #>> '{trendsBrowser,profileId}') IS NOT NULL AND new.report ? 'trendsBrowser'
    AND (old.report #>> '{trendsBrowser,profileId}') IS DISTINCT FROM (new.report #>> '{trendsBrowser,profileId}'))
  EXECUTE FUNCTION studio.studio_trends_device_profile_changed();

-- ---- 5. Send to Trends -----------------------------------------------------------------------------------------------------------

-- The active Send to Trends grant of this Mac, or a denial. The caller needs the owner and the platforms to validate the link before the
-- write. Reads only. A bad token raises 42501.
CREATE FUNCTION studio.studio_trends_device_share_grant(p_token_hash text, p_app text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d studio.studio_devices%rowtype; g studio.studio_trends_device_grants%rowtype;
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$' OR p_app IS NULL OR p_app NOT IN ('estio','substo') THEN
    RAISE EXCEPTION 'invalid_share' USING ERRCODE='22023';
  END IF;
  SELECT * INTO d FROM studio.studio_devices x WHERE x.token_hash = p_token_hash AND x.app = p_app AND x.revoked_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'device_unauthorized' USING ERRCODE='42501'; END IF;
  SELECT * INTO g FROM studio.studio_trends_device_grants x
   WHERE x.location_id = d.location_id AND x.app = p_app AND x.device_kind = 'mac_companion' AND x.device_id = d.id::text
     AND x.operation = 'local_browser_share' AND x.revoked_at IS NULL AND x.expires_at > clock_timestamp() AND x.owner_clerk_user_id = d.created_by
   ORDER BY x.created_at DESC, x.id LIMIT 1;
  IF NOT FOUND THEN RETURN studio.studio_trends_device_deny('grant_not_found'); END IF;
  RETURN jsonb_build_object('ok', true, 'grantId', g.id, 'version', g.version, 'ownerUserId', g.owner_clerk_user_id, 'locationId', g.location_id,
    'deviceId', d.id, 'platforms', to_jsonb(g.platforms), 'limitRequests', g.limit_requests);
END $$;

-- One validated link into the grant's Location inbox. Every check the lease open makes, except a live heartbeat (the Mac is the caller):
-- realm, current membership of the grant's owner, Trends on, device owner, grant active at the expected version, operation switch,
-- platform, companion version. At most the grant's `limit_requests` links per Mac in ten minutes. The inbox write is the shared intake function.
CREATE FUNCTION studio.studio_trends_device_share_submit(
  p_token_hash text, p_app text, p_grant_id uuid, p_expected_version bigint, p_request_key uuid, p_platform text, p_link_kind text, p_external_id text,
  p_canonical_url text, p_format text, p_author text, p_evidence_id text, p_allowed_operations text[], p_min_companion_protocol integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d studio.studio_devices%rowtype; g studio.studio_trends_device_grants%rowtype; v_now timestamptz; r jsonb;
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$' OR p_app IS NULL OR p_app NOT IN ('estio','substo') OR p_grant_id IS NULL
    OR p_expected_version IS NULL OR p_expected_version < 1 OR p_request_key IS NULL
    OR p_platform IS NULL OR p_platform NOT IN ('instagram','tiktok','facebook','youtube') THEN
    RAISE EXCEPTION 'invalid_share' USING ERRCODE='22023';
  END IF;
  -- Device first, then the grant: the order a device revoke and the profile trigger use.
  SELECT * INTO d FROM studio.studio_devices x WHERE x.token_hash = p_token_hash AND x.app = p_app AND x.revoked_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'device_unauthorized' USING ERRCODE='42501'; END IF;
  SELECT * INTO g FROM studio.studio_trends_device_grants x
   WHERE x.location_id = d.location_id AND x.id = p_grant_id AND x.app = p_app AND x.device_kind = 'mac_companion' AND x.device_id = d.id::text
     AND x.operation = 'local_browser_share' FOR SHARE;
  IF NOT FOUND THEN RETURN studio.studio_trends_device_deny('grant_not_found'); END IF;
  v_now := clock_timestamp();
  IF NOT studio.studio_trends_device_realm_ok(d.location_id, p_app) THEN RETURN studio.studio_trends_device_deny('wrong_realm'); END IF;
  IF g.revoked_at IS NOT NULL THEN RETURN studio.studio_trends_device_deny('grant_revoked'); END IF;
  IF g.expires_at <= v_now THEN RETURN studio.studio_trends_device_deny('grant_expired'); END IF;
  IF g.version <> p_expected_version THEN RETURN studio.studio_trends_device_deny('version_stale', jsonb_build_object('version', g.version)); END IF;
  IF NOT (g.operation = ANY (coalesce(p_allowed_operations, '{}'::text[]))) THEN
    RETURN studio.studio_trends_device_deny('operation_disabled', jsonb_build_object('operation', g.operation));
  END IF;
  IF g.owner_clerk_user_id IS DISTINCT FROM d.created_by THEN RETURN studio.studio_trends_device_deny('device_not_owned'); END IF;
  IF NOT (p_platform = ANY (g.platforms)) THEN RETURN studio.studio_trends_device_deny('platform_not_granted'); END IF;
  IF d.paused THEN RETURN studio.studio_trends_device_deny('device_offline', jsonb_build_object('why', 'paused')); END IF;
  IF studio.studio_trends_device_companion_denial(d.location_id, p_app, d.id::text, g.operation, p_min_companion_protocol) IS NOT NULL THEN
    RETURN studio.studio_trends_device_deny('companion_update_required');
  END IF;
  IF NOT studio.studio_trends_device_member_ok(d.location_id, p_app, g.owner_clerk_user_id) THEN RETURN studio.studio_trends_device_deny('not_member'); END IF;
  IF NOT studio.studio_trends_device_enabled(d.location_id) THEN RETURN studio.studio_trends_device_deny('trends_disabled'); END IF;
  -- Serialized per Location by the intake function's own lock; this count only needs to be right for one device at a time.
  PERFORM pg_advisory_xact_lock(hashtextextended('studio.trends.device.share:' || d.id::text, 0));
  IF NOT EXISTS (SELECT 1 FROM studio.studio_trends_origins o WHERE o.location_id = d.location_id AND o.request_key = p_request_key)
    AND (SELECT count(*) FROM studio.studio_trends_origins o WHERE o.location_id = d.location_id AND o.device_id = d.id
         AND o.origin = 'mac_browser' AND o.created_at > v_now - interval '10 minutes') >= g.limit_requests THEN
    RETURN studio.studio_trends_device_deny('limit_reached', jsonb_build_object('limit', 'requests'));
  END IF;
  r := studio.studio_trends_submit_link(d.location_id, p_app, g.owner_clerk_user_id, p_request_key, 'mac_browser', p_platform, p_link_kind, p_external_id,
    p_canonical_url, p_canonical_url, p_format, p_author, p_evidence_id, NULL, NULL, NULL);
  UPDATE studio.studio_trends_origins o SET device_id = d.id
   WHERE o.location_id = d.location_id AND o.request_key = p_request_key AND o.origin = 'mac_browser' AND o.device_id IS NULL;
  RETURN jsonb_build_object('ok', true) || r;
END $$;

-- ---- 6. Privileges ---------------------------------------------------------------------------------------------------------------

DO $$
DECLARE fn text; role_name text;
BEGIN
  -- Private: nobody but the owner and other SECURITY DEFINER functions.
  FOREACH fn IN ARRAY ARRAY[
    'studio.studio_trends_device_companion_denial(text,text,text,text,integer)',
    'studio.studio_trends_device_companion_lease_check(text,text,uuid,integer)',
    'studio.studio_trends_device_profile_changed()',
    'studio.studio_trends_device_lease_open_v1(text,text,text,uuid,bigint,text,text,integer,boolean,text[])',
    'studio.studio_trends_device_lease_renew_v1(text,text,text,uuid,bigint,integer,boolean,text[])',
    'studio.studio_trends_device_lease_renew_by_device_v1(text,text,uuid,bigint,integer,boolean,text[])'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', fn);
    FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','estio_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I', fn, role_name); END IF;
    END LOOP;
  END LOOP;
  -- Public entry points: the runtime role only.
  FOREACH fn IN ARRAY ARRAY[
    'studio.studio_trends_device_lease_open(text,text,text,uuid,bigint,text,text,integer,boolean,text[],integer)',
    'studio.studio_trends_device_lease_renew(text,text,text,uuid,bigint,integer,boolean,text[],integer)',
    'studio.studio_trends_device_lease_renew_by_device(text,text,uuid,bigint,integer,boolean,text[],integer)',
    'studio.studio_trends_device_share_grant(text,text)',
    'studio.studio_trends_device_share_submit(text,text,uuid,bigint,uuid,text,text,text,text,text,text,text,text[],integer)'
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
