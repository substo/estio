-- Studio Trends phase 5 (subtask 1): separate, revocable device permissions for browser and relay work, and short-lived leases.
-- Purely additive. Nothing here opens a network route, reads a page or moves bytes: it records consent and meters leases.
--
-- Identities (never mixed with Mac processing, WhatsApp or SMS grants):
--   mac_companion  studio.studio_devices.id (uuid text). Online = a heartbeat under 90 s old, not paused, not draining, not revoked.
--                  The granting Account must be the account that paired the Mac (created_by).
--   android_relay  public."SmsRelayDevice".id with its public."DeviceTunnelBinding" (read only, by dynamic SQL, so a database
--                  without those tables still migrates). Online = binding 'online' and seen within 45 s. A Location ADMIN grants it.
--   iOS is not supported for routing: the kind check refuses it.
--
-- Error codes: 22023 malformed input, 42501 not a member / not allowed, 55000 hook unavailable. Business denials return
-- {"ok":false,"reason":...} and never raise, so a denial that must stop a lease can still commit that stop.
--
-- Hook for later subtasks: studio.studio_trends_device_leases_stopped(location, lease ids, reason) runs after leases stop,
-- in the same transaction. It is a no-op here. The cloud browser replaces it (CREATE OR REPLACE, same signature) to erase
-- persisted session state.
BEGIN;

CREATE FUNCTION studio.studio_trends_device_destinations_ok(p_values text[]) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  -- Registrable host suffixes only: letters, digits, hyphens, an alphabetic top-level label. No IP literal, port, path, wildcard,
  -- single label ("localhost") or reserved local suffix.
  SELECT p_values IS NOT NULL AND cardinality(p_values) <= 20 AND array_position(p_values, NULL) IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM unnest(p_values) v
      WHERE char_length(v) > 253
        OR v !~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$'
        OR v ~ '\.(local|localhost|internal|lan|home|corp|test|invalid|example|onion|arpa)$'
        OR v IN ('metadata.google.internal','metadata.goog')
    )
$$;

CREATE TABLE studio.studio_trends_device_grants (
  location_id text NOT NULL REFERENCES public."Location"(id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  app text NOT NULL CHECK (app IN ('estio','substo')),
  owner_clerk_user_id text NOT NULL CHECK (btrim(owner_clerk_user_id) <> ''),
  connection_id text CHECK (connection_id IS NULL OR char_length(connection_id) BETWEEN 5 AND 255),
  -- The connection version at grant time (meta and tiktok). A reconnect changes it, and the grant stops matching.
  connection_version uuid,
  device_kind text NOT NULL CHECK (device_kind IN ('mac_companion','android_relay')),
  device_id text NOT NULL CHECK (device_id ~ '^[A-Za-z0-9_-]{8,64}$'),
  operation text NOT NULL CHECK (operation IN ('local_browser_share','local_browser_read','device_relay','cloud_browser')),
  platforms text[] NOT NULL CHECK (cardinality(platforms) BETWEEN 1 AND 4 AND platforms <@ ARRAY['instagram','tiktok','facebook','youtube']::text[]),
  destinations text[] NOT NULL DEFAULT '{}' CHECK (studio.studio_trends_device_destinations_ok(destinations)),
  -- Per-lease ceilings the owner accepted. Hard maxima: 1 GiB, two hours of active time, 100000 requests.
  limit_bytes bigint NOT NULL CHECK (limit_bytes BETWEEN 1 AND 1073741824),
  limit_seconds integer NOT NULL CHECK (limit_seconds BETWEEN 60 AND 7200),
  limit_requests integer NOT NULL CHECK (limit_requests BETWEEN 1 AND 100000),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  revoked_by text,
  revoke_reason text CHECK (revoke_reason IN ('owner_revoked','manager_revoked','device_revoked','device_disconnected','expired')),
  PRIMARY KEY (location_id, id),
  UNIQUE (location_id, id, app, owner_clerk_user_id, device_kind, device_id, operation),
  CHECK (isfinite(expires_at) AND expires_at > created_at AND expires_at <= updated_at + interval '30 days'),
  CHECK ((revoked_at IS NULL) = (revoke_reason IS NULL)),
  CHECK (device_kind = 'mac_companion' OR operation IN ('device_relay','cloud_browser')),
  CHECK (device_kind <> 'mac_companion' OR device_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  CHECK (operation IN ('local_browser_share','local_browser_read') OR cardinality(destinations) >= 1),
  CHECK (operation NOT IN ('local_browser_share','local_browser_read') OR cardinality(destinations) = 0)
);
-- One active grant per account, device, operation and connection.
CREATE UNIQUE INDEX studio_trends_device_grants_active_idx
  ON studio.studio_trends_device_grants (location_id, app, owner_clerk_user_id, device_kind, device_id, operation, coalesce(connection_id, ''))
  WHERE revoked_at IS NULL;
CREATE INDEX studio_trends_device_grants_device_idx ON studio.studio_trends_device_grants (device_kind, device_id) WHERE revoked_at IS NULL;
CREATE INDEX studio_trends_device_grants_owner_idx ON studio.studio_trends_device_grants (location_id, app, owner_clerk_user_id, created_at DESC);

CREATE TABLE studio.studio_trends_device_leases (
  location_id text NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  grant_id uuid NOT NULL,
  app text NOT NULL,
  owner_clerk_user_id text NOT NULL,
  device_kind text NOT NULL,
  device_id text NOT NULL,
  operation text NOT NULL,
  platform text NOT NULL CHECK (platform IN ('instagram','tiktok','facebook','youtube')),
  grant_version bigint NOT NULL CHECK (grant_version > 0),
  -- One job or browser session id. A session has at most one active lease.
  session_id text NOT NULL CHECK (session_id ~ '^[A-Za-z0-9:_.-]{8,120}$'),
  -- Renewal window: default 10 minutes, hard maximum 30.
  ttl_seconds integer NOT NULL CHECK (ttl_seconds BETWEEN 60 AND 1800),
  opened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  last_renewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  renew_count integer NOT NULL DEFAULT 0 CHECK (renew_count >= 0),
  limit_bytes bigint NOT NULL CHECK (limit_bytes BETWEEN 1 AND 1073741824),
  limit_seconds integer NOT NULL CHECK (limit_seconds BETWEEN 60 AND 7200),
  limit_requests integer NOT NULL CHECK (limit_requests BETWEEN 1 AND 100000),
  used_bytes bigint NOT NULL DEFAULT 0,
  used_seconds integer NOT NULL DEFAULT 0,
  used_requests integer NOT NULL DEFAULT 0,
  stopped_at timestamptz,
  stop_reason text CHECK (stop_reason IN ('user_stop','manager_stop','session_ended','grant_revoked','grant_changed','grant_expired','expired',
    'device_revoked','device_paused','device_disconnected','device_offline','membership_removed','trends_disabled','limit_reached',
    'connection_changed','remote_unverified','devices_disabled')),
  stopped_by text,
  PRIMARY KEY (location_id, id),
  FOREIGN KEY (location_id, grant_id, app, owner_clerk_user_id, device_kind, device_id, operation)
    REFERENCES studio.studio_trends_device_grants (location_id, id, app, owner_clerk_user_id, device_kind, device_id, operation) ON DELETE CASCADE,
  CHECK (expires_at > opened_at),
  CHECK (used_bytes BETWEEN 0 AND limit_bytes AND used_seconds BETWEEN 0 AND limit_seconds AND used_requests BETWEEN 0 AND limit_requests),
  CHECK ((stopped_at IS NULL) = (stop_reason IS NULL))
);
CREATE UNIQUE INDEX studio_trends_device_leases_session_idx ON studio.studio_trends_device_leases (location_id, app, session_id) WHERE stopped_at IS NULL;
CREATE INDEX studio_trends_device_leases_grant_idx ON studio.studio_trends_device_leases (location_id, grant_id) WHERE stopped_at IS NULL;
CREATE INDEX studio_trends_device_leases_device_idx ON studio.studio_trends_device_leases (location_id, device_kind, device_id) WHERE stopped_at IS NULL;
CREATE INDEX studio_trends_device_leases_owner_idx ON studio.studio_trends_device_leases (location_id, app, owner_clerk_user_id) WHERE stopped_at IS NULL;
CREATE INDEX studio_trends_device_leases_expiry_idx ON studio.studio_trends_device_leases (expires_at) WHERE stopped_at IS NULL;
ALTER TABLE studio.studio_trends_device_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio.studio_trends_device_leases ENABLE ROW LEVEL SECURITY;

-- ---- Internal helpers (not callable by the runtime role) ---------------------------------------------------------------

CREATE FUNCTION studio.studio_trends_device_deny(p_reason text, p_extra jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path='' AS $$ SELECT jsonb_build_object('ok', false, 'reason', p_reason) || coalesce(p_extra, '{}'::jsonb) $$;

-- A no-op hook. See the header.
CREATE FUNCTION studio.studio_trends_device_leases_stopped(p_location_id text, p_lease_ids uuid[], p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  RETURN;
END $$;

-- Current membership without raising (a renewal must be able to stop a lease and commit that stop).
CREATE FUNCTION studio.studio_trends_device_member_ok(p_location_id text, p_app text, p_user text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_role text;
BEGIN
  IF p_app IS NULL OR p_app NOT IN ('estio','substo') OR p_user IS NULL OR btrim(p_user)='' THEN RETURN false; END IF;
  SELECT m.role::text INTO v_role
    FROM public."UserLocationRole" m
    JOIN public."User" u ON u.id=m."userId"
    JOIN public."Location" l ON l.id=m."locationId"
   WHERE m."locationId"=p_location_id AND u."clerkId"=p_user AND u."authRealm"::text=p_app AND l."authRealm"::text=p_app
   FOR SHARE OF m,u,l;
  IF v_role IS NULL THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock_shared(hashtextextended('platform-youtube:'||p_app||':'||btrim(p_user),0));
  RETURN NOT EXISTS (SELECT 1 FROM studio.platform_profile_deletions d WHERE d.app=p_app AND d.clerk_user_id=btrim(p_user));
END $$;

CREATE FUNCTION studio.studio_trends_device_realm_ok(p_location_id text, p_app text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT NOT EXISTS (SELECT 1 FROM public."Location" l WHERE l.id=p_location_id AND l."authRealm"::text <> p_app)
$$;

CREATE FUNCTION studio.studio_trends_device_enabled(p_location_id text) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS (SELECT 1 FROM studio.studio_trends_settings s WHERE s.location_id=p_location_id AND s.enabled)
$$;

-- The state of one device for one account. p_lock takes a share lock on the Studio device row, so a concurrent device revoke
-- waits for, or is seen by, the caller. Lock order everywhere: device, then grant, then lease.
CREATE FUNCTION studio.studio_trends_device_state(p_location_id text, p_app text, p_kind text, p_device_id text, p_owner text, p_actor_admin boolean, p_lock boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d studio.studio_devices%rowtype; v jsonb; v_seen timestamptz;
BEGIN
  IF p_kind = 'mac_companion' THEN
    IF p_device_id IS NULL OR p_device_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RETURN jsonb_build_object('found',false,'supported',false,'owned',false,'online',false,'label',null,'why','not_found');
    END IF;
    IF p_lock THEN
      SELECT * INTO d FROM studio.studio_devices x WHERE x.id=p_device_id::uuid AND x.location_id=p_location_id AND x.app=p_app FOR SHARE;
    ELSE
      SELECT * INTO d FROM studio.studio_devices x WHERE x.id=p_device_id::uuid AND x.location_id=p_location_id AND x.app=p_app;
    END IF;
    IF NOT FOUND OR d.token_hash IS NULL THEN
      RETURN jsonb_build_object('found',false,'supported',false,'owned',false,'online',false,'label',null,'why','not_found');
    END IF;
    v_seen := d.seen_at;
    RETURN jsonb_build_object('found',true,'supported',d.revoked_at IS NULL,'owned',d.created_by=p_owner,'label',d.name,
      'online', d.revoked_at IS NULL AND NOT d.paused AND v_seen IS NOT NULL AND v_seen <= clock_timestamp()+interval '5 seconds'
        AND clock_timestamp()-v_seen < interval '90 seconds' AND d.report->'draining' IS DISTINCT FROM 'true'::jsonb,
      'why', CASE WHEN d.revoked_at IS NOT NULL THEN 'revoked' WHEN d.paused THEN 'paused' WHEN d.report->'draining'='true'::jsonb THEN 'draining'
        WHEN v_seen IS NULL OR clock_timestamp()-v_seen >= interval '90 seconds' THEN 'no_heartbeat' ELSE 'ok' END);
  ELSIF p_kind = 'android_relay' THEN
    IF to_regclass('public."SmsRelayDevice"') IS NULL OR to_regclass('public."DeviceTunnelBinding"') IS NULL
      OR p_device_id IS NULL OR p_device_id !~ '^[A-Za-z0-9_-]{8,64}$' THEN
      RETURN jsonb_build_object('found',false,'supported',false,'owned',false,'online',false,'label',null,'why','not_found');
    END IF;
    EXECUTE 'SELECT jsonb_build_object(''label'', d.label, ''platform'', d.platform, ''paired'', d.paired,
        ''revoked'', d."tunnelRevokedAt" IS NOT NULL, ''bound'', b.id IS NOT NULL,
        ''online'', coalesce(b.status = ''online'' AND b."lastSeenAt" > (clock_timestamp() AT TIME ZONE ''UTC'') - interval ''45 seconds'', false))
      FROM public."SmsRelayDevice" d LEFT JOIN public."DeviceTunnelBinding" b ON b."deviceId" = d.id
      WHERE d.id = $1 AND d."locationId" = $2' INTO v USING p_device_id, p_location_id;
    IF v IS NULL THEN
      RETURN jsonb_build_object('found',false,'supported',false,'owned',false,'online',false,'label',null,'why','not_found');
    END IF;
    RETURN jsonb_build_object('found',true,
      'supported', v->>'platform'='android' AND (v->>'paired')::boolean AND NOT (v->>'revoked')::boolean,
      'owned', coalesce(p_actor_admin,false), 'label', v->>'label',
      'online', v->>'platform'='android' AND (v->>'paired')::boolean AND NOT (v->>'revoked')::boolean AND (v->>'online')::boolean,
      'why', CASE WHEN v->>'platform' <> 'android' THEN 'unsupported_platform' WHEN NOT (v->>'paired')::boolean OR (v->>'revoked')::boolean THEN 'revoked'
        WHEN NOT (v->>'bound')::boolean THEN 'no_tunnel' WHEN NOT (v->>'online')::boolean THEN 'tunnel_offline' ELSE 'ok' END);
  END IF;
  RETURN jsonb_build_object('found',false,'supported',false,'owned',false,'online',false,'label',null,'why','unsupported_kind');
END $$;

-- True and the current version when the account's own connection is still usable. Connection ids: see phase 3.
CREATE FUNCTION studio.studio_trends_device_connection_check(p_app text, p_user text, p_connection_id text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c jsonb; v_version uuid; v_ok boolean := false;
BEGIN
  c := studio.studio_trends_parse_connection_id(p_connection_id);
  IF c IS NULL OR c->>'app' IS DISTINCT FROM p_app OR c->>'user' IS DISTINCT FROM p_user THEN
    RETURN jsonb_build_object('ok', false, 'platform', null, 'version', null);
  END IF;
  IF c->>'provider' = 'google' THEN
    v_ok := EXISTS (SELECT 1 FROM studio.platform_google_youtube_connections g WHERE g.app=p_app AND g.clerk_user_id=p_user);
  ELSE
    SELECT t.version INTO v_version FROM studio.platform_trends_connections t
      WHERE t.app=p_app AND t.clerk_user_id=p_user AND t.provider=c->>'provider' AND t.status='active';
    v_ok := FOUND;
  END IF;
  RETURN jsonb_build_object('ok', v_ok, 'platform', c->>'platform', 'version', v_version);
END $$;

CREATE FUNCTION studio.studio_trends_device_grant_json(g studio.studio_trends_device_grants, p_now timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT jsonb_build_object('id', g.id, 'app', g.app, 'connectionId', g.connection_id, 'deviceKind', g.device_kind, 'deviceId', g.device_id,
    'operation', g.operation, 'platforms', to_jsonb(g.platforms), 'destinations', to_jsonb(g.destinations),
    'limits', jsonb_build_object('bytes', g.limit_bytes, 'seconds', g.limit_seconds, 'requests', g.limit_requests),
    'version', g.version, 'createdAt', g.created_at, 'expiresAt', g.expires_at, 'revokedAt', g.revoked_at, 'revokeReason', g.revoke_reason,
    'status', CASE WHEN g.revoked_at IS NOT NULL THEN 'revoked' WHEN g.expires_at <= p_now THEN 'expired' ELSE 'active' END)
$$;

CREATE FUNCTION studio.studio_trends_device_lease_json(l studio.studio_trends_device_leases) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT jsonb_build_object('id', l.id, 'grantId', l.grant_id, 'operation', l.operation, 'platform', l.platform, 'deviceKind', l.device_kind,
    'deviceId', l.device_id, 'sessionId', l.session_id, 'grantVersion', l.grant_version, 'ttlSeconds', l.ttl_seconds, 'openedAt', l.opened_at,
    'lastRenewedAt', l.last_renewed_at, 'expiresAt', l.expires_at, 'renewCount', l.renew_count, 'stoppedAt', l.stopped_at, 'stopReason', l.stop_reason,
    'usage', jsonb_build_object('bytes', l.used_bytes, 'seconds', l.used_seconds, 'requests', l.used_requests),
    'limits', jsonb_build_object('bytes', l.limit_bytes, 'seconds', l.limit_seconds, 'requests', l.limit_requests))
$$;

-- Stops the active leases of the given grants. The caller already holds the grant locks. Returns the stopped lease ids.
CREATE FUNCTION studio.studio_trends_device_stop_grant_leases(p_location_id text, p_grant_ids uuid[], p_reason text, p_stopped_by text) RETURNS uuid[]
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_ids uuid[];
BEGIN
  IF p_grant_ids IS NULL OR cardinality(p_grant_ids) = 0 THEN RETURN '{}'::uuid[]; END IF;
  WITH stopped AS (
    UPDATE studio.studio_trends_device_leases l SET stopped_at=clock_timestamp(), stop_reason=p_reason, stopped_by=p_stopped_by
     WHERE l.location_id=p_location_id AND l.grant_id=ANY(p_grant_ids) AND l.stopped_at IS NULL RETURNING l.id
  ) SELECT coalesce(array_agg(id), '{}'::uuid[]) INTO v_ids FROM stopped;
  IF cardinality(v_ids) > 0 THEN PERFORM studio.studio_trends_device_leases_stopped(p_location_id, v_ids, p_reason); END IF;
  RETURN v_ids;
END $$;

-- ---- Grants -------------------------------------------------------------------------------------------------------------

CREATE FUNCTION studio.studio_trends_device_grant_create(
  p_location_id text, p_app text, p_user text, p_connection_id text, p_device_kind text, p_device_id text, p_operation text,
  p_platforms text[], p_destinations text[], p_expires_at timestamptz, p_limit_bytes bigint, p_limit_seconds integer, p_limit_requests integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_now timestamptz := clock_timestamp(); v_role text; st jsonb; conn jsonb; existing studio.studio_trends_device_grants%rowtype; g studio.studio_trends_device_grants%rowtype;
BEGIN
  IF p_location_id IS NULL OR p_expires_at IS NULL OR NOT isfinite(p_expires_at) OR p_expires_at <= v_now + interval '1 minute'
    OR p_expires_at > v_now + interval '30 days' OR p_operation IS NULL OR p_operation NOT IN ('local_browser_share','local_browser_read','device_relay','cloud_browser')
    OR p_platforms IS NULL OR cardinality(p_platforms) NOT BETWEEN 1 AND 4 OR NOT (p_platforms <@ ARRAY['instagram','tiktok','facebook','youtube']::text[])
    OR p_destinations IS NULL OR NOT studio.studio_trends_device_destinations_ok(p_destinations)
    OR p_limit_bytes IS NULL OR p_limit_bytes NOT BETWEEN 1 AND 1073741824 OR p_limit_seconds IS NULL OR p_limit_seconds NOT BETWEEN 60 AND 7200
    OR p_limit_requests IS NULL OR p_limit_requests NOT BETWEEN 1 AND 100000 THEN
    RAISE EXCEPTION 'invalid_grant' USING ERRCODE='22023';
  END IF;
  IF NOT studio.studio_trends_device_realm_ok(p_location_id, p_app) THEN RETURN studio.studio_trends_device_deny('wrong_realm'); END IF;
  v_role := studio.studio_trends_require_member(p_location_id, p_app, p_user, false);
  IF NOT studio.studio_trends_device_enabled(p_location_id) THEN RETURN studio.studio_trends_device_deny('trends_disabled'); END IF;
  IF p_device_kind IS NULL OR p_device_kind NOT IN ('mac_companion','android_relay')
    OR (p_device_kind = 'android_relay' AND p_operation NOT IN ('device_relay','cloud_browser')) THEN
    RETURN studio.studio_trends_device_deny('device_unsupported');
  END IF;
  IF (p_operation IN ('local_browser_share','local_browser_read')) <> (cardinality(p_destinations) = 0) THEN RAISE EXCEPTION 'invalid_grant' USING ERRCODE='22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('studio.trends.device.grant:'||p_location_id||':'||p_app||':'||p_user||':'||coalesce(p_device_id,'')||':'||p_operation, 0));
  st := studio.studio_trends_device_state(p_location_id, p_app, p_device_kind, p_device_id, p_user, v_role = 'ADMIN', true);
  IF NOT (st->>'found')::boolean OR NOT (st->>'supported')::boolean THEN RETURN studio.studio_trends_device_deny('device_unsupported'); END IF;
  IF NOT (st->>'owned')::boolean THEN RETURN studio.studio_trends_device_deny('device_not_owned'); END IF;
  IF p_connection_id IS NOT NULL THEN
    conn := studio.studio_trends_device_connection_check(p_app, p_user, p_connection_id);
    IF NOT (conn->>'ok')::boolean OR NOT (p_platforms <@ ARRAY[conn->>'platform']::text[]) THEN
      RETURN studio.studio_trends_device_deny('connection_unavailable');
    END IF;
  END IF;
  -- An expired grant frees its slot.
  UPDATE studio.studio_trends_device_grants x SET revoked_at=v_now, revoked_by=p_user, revoke_reason='expired', version=x.version+1, updated_at=v_now
   WHERE x.location_id=p_location_id AND x.app=p_app AND x.owner_clerk_user_id=p_user AND x.device_kind=p_device_kind AND x.device_id=p_device_id
     AND x.operation=p_operation AND coalesce(x.connection_id,'')=coalesce(p_connection_id,'') AND x.revoked_at IS NULL AND x.expires_at <= v_now;
  SELECT * INTO existing FROM studio.studio_trends_device_grants x
   WHERE x.location_id=p_location_id AND x.app=p_app AND x.owner_clerk_user_id=p_user AND x.device_kind=p_device_kind AND x.device_id=p_device_id
     AND x.operation=p_operation AND coalesce(x.connection_id,'')=coalesce(p_connection_id,'') AND x.revoked_at IS NULL;
  IF FOUND THEN
    RETURN studio.studio_trends_device_deny('grant_exists', jsonb_build_object('grantId', existing.id, 'version', existing.version));
  END IF;
  INSERT INTO studio.studio_trends_device_grants (location_id, app, owner_clerk_user_id, connection_id, connection_version, device_kind, device_id, operation,
      platforms, destinations, limit_bytes, limit_seconds, limit_requests, created_at, updated_at, expires_at)
    VALUES (p_location_id, p_app, p_user, p_connection_id, (conn->>'version')::uuid, p_device_kind, p_device_id, p_operation,
      p_platforms, p_destinations, p_limit_bytes, p_limit_seconds, p_limit_requests, v_now, v_now, p_expires_at)
    RETURNING * INTO g;
  RETURN jsonb_build_object('ok', true, 'grant', studio.studio_trends_device_grant_json(g, v_now));
END $$;

-- Only the granting account changes its grant. A change bumps the version and stops every lease opened under the old one.
CREATE FUNCTION studio.studio_trends_device_grant_update(
  p_location_id text, p_app text, p_user text, p_grant_id uuid, p_expected_version bigint, p_platforms text[], p_destinations text[], p_expires_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_now timestamptz := clock_timestamp(); g studio.studio_trends_device_grants%rowtype; conn jsonb;
BEGIN
  IF p_grant_id IS NULL OR p_expected_version IS NULL OR p_expected_version < 1 OR p_expires_at IS NULL OR NOT isfinite(p_expires_at)
    OR p_expires_at <= v_now + interval '1 minute' OR p_expires_at > v_now + interval '30 days'
    OR p_platforms IS NULL OR cardinality(p_platforms) NOT BETWEEN 1 AND 4 OR NOT (p_platforms <@ ARRAY['instagram','tiktok','facebook','youtube']::text[])
    OR p_destinations IS NULL OR NOT studio.studio_trends_device_destinations_ok(p_destinations) THEN
    RAISE EXCEPTION 'invalid_grant' USING ERRCODE='22023';
  END IF;
  IF NOT studio.studio_trends_device_realm_ok(p_location_id, p_app) THEN RETURN studio.studio_trends_device_deny('wrong_realm'); END IF;
  PERFORM studio.studio_trends_require_member(p_location_id, p_app, p_user, false);
  IF NOT studio.studio_trends_device_enabled(p_location_id) THEN RETURN studio.studio_trends_device_deny('trends_disabled'); END IF;
  SELECT * INTO g FROM studio.studio_trends_device_grants x WHERE x.location_id=p_location_id AND x.id=p_grant_id AND x.app=p_app FOR UPDATE;
  IF NOT FOUND THEN RETURN studio.studio_trends_device_deny('grant_not_found'); END IF;
  IF g.owner_clerk_user_id <> p_user THEN RETURN studio.studio_trends_device_deny('not_owner'); END IF;
  IF g.revoked_at IS NOT NULL THEN RETURN studio.studio_trends_device_deny('grant_revoked'); END IF;
  IF g.expires_at <= v_now THEN RETURN studio.studio_trends_device_deny('grant_expired'); END IF;
  IF g.version <> p_expected_version THEN RETURN studio.studio_trends_device_deny('version_stale', jsonb_build_object('version', g.version)); END IF;
  IF (g.operation IN ('local_browser_share','local_browser_read')) <> (cardinality(p_destinations) = 0) THEN RAISE EXCEPTION 'invalid_grant' USING ERRCODE='22023'; END IF;
  IF g.connection_id IS NOT NULL THEN
    conn := studio.studio_trends_device_connection_check(p_app, p_user, g.connection_id);
    IF NOT (conn->>'ok')::boolean OR NOT (p_platforms <@ ARRAY[conn->>'platform']::text[]) THEN RETURN studio.studio_trends_device_deny('connection_unavailable'); END IF;
  END IF;
  UPDATE studio.studio_trends_device_grants x SET platforms=p_platforms, destinations=p_destinations, expires_at=p_expires_at,
      connection_version=(conn->>'version')::uuid, version=x.version+1, updated_at=v_now
   WHERE x.location_id=g.location_id AND x.id=g.id RETURNING * INTO g;
  PERFORM studio.studio_trends_device_stop_grant_leases(p_location_id, ARRAY[g.id], 'grant_changed', p_user);
  RETURN jsonb_build_object('ok', true, 'grant', studio.studio_trends_device_grant_json(g, v_now));
END $$;

-- The granting account or a Location ADMIN revokes. Revoking stops the grant's leases in the same transaction. It never needs the
-- Trends switch, so a stop is always possible. A repeat is a no-op.
CREATE FUNCTION studio.studio_trends_device_grant_revoke(p_location_id text, p_app text, p_user text, p_grant_id uuid, p_expected_version bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_now timestamptz := clock_timestamp(); v_role text; g studio.studio_trends_device_grants%rowtype; v_stopped uuid[];
BEGIN
  IF p_grant_id IS NULL OR (p_expected_version IS NOT NULL AND p_expected_version < 1) THEN RAISE EXCEPTION 'invalid_grant' USING ERRCODE='22023'; END IF;
  IF NOT studio.studio_trends_device_realm_ok(p_location_id, p_app) THEN RETURN studio.studio_trends_device_deny('wrong_realm'); END IF;
  v_role := studio.studio_trends_require_member(p_location_id, p_app, p_user, false);
  SELECT * INTO g FROM studio.studio_trends_device_grants x WHERE x.location_id=p_location_id AND x.id=p_grant_id AND x.app=p_app FOR UPDATE;
  IF NOT FOUND THEN RETURN studio.studio_trends_device_deny('grant_not_found'); END IF;
  IF g.owner_clerk_user_id <> p_user AND v_role <> 'ADMIN' THEN RETURN studio.studio_trends_device_deny('not_owner'); END IF;
  IF g.revoked_at IS NOT NULL THEN RETURN jsonb_build_object('ok', true, 'changed', false, 'stoppedLeases', 0, 'grant', studio.studio_trends_device_grant_json(g, v_now)); END IF;
  IF p_expected_version IS NOT NULL AND g.version <> p_expected_version THEN
    RETURN studio.studio_trends_device_deny('version_stale', jsonb_build_object('version', g.version));
  END IF;
  UPDATE studio.studio_trends_device_grants x SET revoked_at=v_now, revoked_by=p_user, version=x.version+1, updated_at=v_now,
      revoke_reason=CASE WHEN g.owner_clerk_user_id=p_user THEN 'owner_revoked' ELSE 'manager_revoked' END
   WHERE x.location_id=g.location_id AND x.id=g.id RETURNING * INTO g;
  v_stopped := studio.studio_trends_device_stop_grant_leases(p_location_id, ARRAY[g.id], 'grant_revoked', p_user);
  RETURN jsonb_build_object('ok', true, 'changed', true, 'stoppedLeases', cardinality(v_stopped), 'grant', studio.studio_trends_device_grant_json(g, v_now));
END $$;

-- ---- Leases -------------------------------------------------------------------------------------------------------------

CREATE FUNCTION studio.studio_trends_device_lease_open(
  p_location_id text, p_app text, p_user text, p_grant_id uuid, p_expected_version bigint, p_session_id text, p_platform text,
  p_ttl_seconds integer, p_remote_verified boolean, p_allowed_operations text[]
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_now timestamptz; g studio.studio_trends_device_grants%rowtype; st jsonb; conn jsonb; l studio.studio_trends_device_leases%rowtype;
  v_ttl integer := coalesce(p_ttl_seconds, 600); v_role text;
BEGIN
  IF p_grant_id IS NULL OR p_expected_version IS NULL OR p_expected_version < 1 OR p_session_id IS NULL OR p_session_id !~ '^[A-Za-z0-9:_.-]{8,120}$'
    OR p_platform IS NULL OR p_platform NOT IN ('instagram','tiktok','facebook','youtube') OR v_ttl NOT BETWEEN 60 AND 1800 THEN
    RAISE EXCEPTION 'invalid_lease' USING ERRCODE='22023';
  END IF;
  IF NOT studio.studio_trends_device_realm_ok(p_location_id, p_app) THEN RETURN studio.studio_trends_device_deny('wrong_realm'); END IF;
  v_role := studio.studio_trends_require_member(p_location_id, p_app, p_user, false);
  IF NOT studio.studio_trends_device_enabled(p_location_id) THEN RETURN studio.studio_trends_device_deny('trends_disabled'); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('studio.trends.device.session:'||p_location_id||':'||p_app||':'||p_session_id, 0));
  -- Serializes the active-lease caps of one account, so simultaneous opens cannot pass the count together.
  PERFORM pg_advisory_xact_lock(hashtextextended('studio.trends.device.leases:'||p_location_id||':'||p_app||':'||p_user, 0));
  SELECT * INTO g FROM studio.studio_trends_device_grants x WHERE x.location_id=p_location_id AND x.id=p_grant_id AND x.app=p_app;
  IF NOT FOUND THEN RETURN studio.studio_trends_device_deny('grant_not_found'); END IF;
  IF g.owner_clerk_user_id <> p_user THEN RETURN studio.studio_trends_device_deny('not_owner'); END IF;
  -- Device first, then the grant (the order a device revoke uses).
  st := studio.studio_trends_device_state(p_location_id, p_app, g.device_kind, g.device_id, g.owner_clerk_user_id, v_role = 'ADMIN', true);
  SELECT * INTO g FROM studio.studio_trends_device_grants x WHERE x.location_id=p_location_id AND x.id=p_grant_id FOR SHARE;
  IF NOT FOUND THEN RETURN studio.studio_trends_device_deny('grant_not_found'); END IF;
  v_now := clock_timestamp();
  IF g.revoked_at IS NOT NULL THEN RETURN studio.studio_trends_device_deny('grant_revoked'); END IF;
  IF g.expires_at <= v_now THEN RETURN studio.studio_trends_device_deny('grant_expired'); END IF;
  IF g.version <> p_expected_version THEN RETURN studio.studio_trends_device_deny('version_stale', jsonb_build_object('version', g.version)); END IF;
  -- The server passes the operations its switches allow now. Anything else is refused, so a missing list refuses everything.
  IF NOT (g.operation = ANY (coalesce(p_allowed_operations, '{}'::text[]))) THEN
    RETURN studio.studio_trends_device_deny('operation_disabled', jsonb_build_object('operation', g.operation));
  END IF;
  IF g.operation IN ('device_relay','cloud_browser') AND coalesce(p_remote_verified, false) IS NOT TRUE THEN
    RETURN studio.studio_trends_device_deny('remote_execution_unverified');
  END IF;
  IF NOT (p_platform = ANY (g.platforms)) THEN RETURN studio.studio_trends_device_deny('platform_not_granted'); END IF;
  IF NOT (st->>'found')::boolean OR NOT (st->>'supported')::boolean THEN RETURN studio.studio_trends_device_deny('device_unsupported'); END IF;
  IF NOT (st->>'owned')::boolean THEN RETURN studio.studio_trends_device_deny('device_not_owned'); END IF;
  IF NOT (st->>'online')::boolean THEN RETURN studio.studio_trends_device_deny('device_offline', jsonb_build_object('why', st->>'why')); END IF;
  IF g.connection_id IS NOT NULL THEN
    conn := studio.studio_trends_device_connection_check(p_app, p_user, g.connection_id);
    IF NOT (conn->>'ok')::boolean OR (conn->>'version')::uuid IS DISTINCT FROM g.connection_version THEN
      RETURN studio.studio_trends_device_deny('connection_unavailable');
    END IF;
  END IF;
  SELECT * INTO l FROM studio.studio_trends_device_leases x WHERE x.location_id=p_location_id AND x.app=p_app AND x.session_id=p_session_id AND x.stopped_at IS NULL;
  IF FOUND THEN
    IF l.grant_id = g.id AND l.platform = p_platform AND l.expires_at > v_now THEN
      RETURN jsonb_build_object('ok', true, 'reused', true, 'lease', studio.studio_trends_device_lease_json(l));
    END IF;
    RETURN studio.studio_trends_device_deny('session_in_use');
  END IF;
  IF (SELECT count(*) FROM studio.studio_trends_device_leases x WHERE x.location_id=p_location_id AND x.grant_id=g.id AND x.stopped_at IS NULL AND x.expires_at > v_now) >= 3
    OR (SELECT count(*) FROM studio.studio_trends_device_leases x WHERE x.location_id=p_location_id AND x.app=p_app AND x.owner_clerk_user_id=p_user
        AND x.stopped_at IS NULL AND x.expires_at > v_now) >= 6 THEN
    RETURN studio.studio_trends_device_deny('limit_reached', jsonb_build_object('limit', 'active_leases'));
  END IF;
  INSERT INTO studio.studio_trends_device_leases (location_id, grant_id, app, owner_clerk_user_id, device_kind, device_id, operation, platform, grant_version,
      session_id, ttl_seconds, opened_at, last_renewed_at, expires_at, limit_bytes, limit_seconds, limit_requests)
    VALUES (p_location_id, g.id, g.app, g.owner_clerk_user_id, g.device_kind, g.device_id, g.operation, p_platform, g.version,
      p_session_id, v_ttl, v_now, v_now, least(v_now + make_interval(secs => v_ttl), g.expires_at, v_now + make_interval(secs => g.limit_seconds)),
      g.limit_bytes, g.limit_seconds, g.limit_requests)
    RETURNING * INTO l;
  RETURN jsonb_build_object('ok', true, 'reused', false, 'lease', studio.studio_trends_device_lease_json(l));
END $$;

-- The shared renewal. p_user is the lease owner (the user path checks that, the device path reads it from the lease).
-- Every denial that ends the lease stops it and commits that stop; the function never raises for a business denial.
CREATE FUNCTION studio.studio_trends_device_lease_renew_core(
  p_location_id text, p_app text, p_user text, p_lease_id uuid, p_bytes bigint, p_requests integer, p_remote_verified boolean, p_allowed_operations text[]
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_now timestamptz; l studio.studio_trends_device_leases%rowtype; g studio.studio_trends_device_grants%rowtype; st jsonb; conn jsonb;
  v_add_seconds integer; v_role text; v_stop text; v_deny text; v_limited boolean := false; v_remaining integer;
BEGIN
  IF p_lease_id IS NULL OR p_bytes IS NULL OR p_bytes < 0 OR p_bytes > 1073741824 OR p_requests IS NULL OR p_requests < 0 OR p_requests > 100000 THEN
    RAISE EXCEPTION 'invalid_usage' USING ERRCODE='22023';
  END IF;
  IF NOT studio.studio_trends_device_realm_ok(p_location_id, p_app) THEN RETURN studio.studio_trends_device_deny('wrong_realm'); END IF;
  SELECT * INTO l FROM studio.studio_trends_device_leases x WHERE x.location_id=p_location_id AND x.id=p_lease_id AND x.app=p_app;
  IF NOT FOUND THEN RETURN studio.studio_trends_device_deny('lease_not_found'); END IF;
  IF l.owner_clerk_user_id <> p_user THEN RETURN studio.studio_trends_device_deny('not_owner'); END IF;
  SELECT m.role::text INTO v_role FROM public."UserLocationRole" m JOIN public."User" u ON u.id=m."userId"
    WHERE m."locationId"=p_location_id AND u."clerkId"=p_user AND u."authRealm"::text=p_app;
  -- Device, then grant, then lease.
  st := studio.studio_trends_device_state(p_location_id, p_app, l.device_kind, l.device_id, l.owner_clerk_user_id, v_role = 'ADMIN', true);
  SELECT * INTO g FROM studio.studio_trends_device_grants x WHERE x.location_id=p_location_id AND x.id=l.grant_id FOR SHARE;
  IF NOT FOUND THEN RETURN studio.studio_trends_device_deny('lease_not_found'); END IF;
  SELECT * INTO l FROM studio.studio_trends_device_leases x WHERE x.location_id=p_location_id AND x.id=p_lease_id FOR UPDATE;
  IF NOT FOUND THEN RETURN studio.studio_trends_device_deny('lease_not_found'); END IF;
  v_now := clock_timestamp();
  IF l.stopped_at IS NOT NULL THEN RETURN studio.studio_trends_device_deny('lease_stopped', jsonb_build_object('stopReason', l.stop_reason)); END IF;

  IF NOT studio.studio_trends_device_member_ok(p_location_id, p_app, p_user) THEN v_stop := 'membership_removed'; v_deny := 'not_member';
  ELSIF l.expires_at <= v_now THEN v_stop := 'expired'; v_deny := 'lease_expired';
  ELSIF NOT studio.studio_trends_device_enabled(p_location_id) THEN v_stop := 'trends_disabled'; v_deny := 'trends_disabled';
  ELSIF g.revoked_at IS NOT NULL THEN v_stop := 'grant_revoked'; v_deny := 'grant_revoked';
  ELSIF g.expires_at <= v_now THEN v_stop := 'grant_expired'; v_deny := 'grant_expired';
  ELSIF g.version <> l.grant_version THEN v_stop := 'grant_changed'; v_deny := 'version_stale';
  ELSIF NOT (l.operation = ANY (coalesce(p_allowed_operations, '{}'::text[]))) THEN v_stop := 'devices_disabled'; v_deny := 'operation_disabled';
  ELSIF l.operation IN ('device_relay','cloud_browser') AND coalesce(p_remote_verified, false) IS NOT TRUE THEN v_stop := 'remote_unverified'; v_deny := 'remote_execution_unverified';
  ELSIF NOT (st->>'found')::boolean OR NOT (st->>'supported')::boolean THEN v_stop := 'device_revoked'; v_deny := 'device_unsupported';
  ELSIF NOT (st->>'owned')::boolean THEN v_stop := 'device_disconnected'; v_deny := 'device_not_owned';
  ELSIF NOT (st->>'online')::boolean THEN v_stop := 'device_offline'; v_deny := 'device_offline';
  END IF;
  IF v_stop IS NULL AND g.connection_id IS NOT NULL THEN
    conn := studio.studio_trends_device_connection_check(p_app, p_user, g.connection_id);
    IF NOT (conn->>'ok')::boolean OR (conn->>'version')::uuid IS DISTINCT FROM g.connection_version THEN v_stop := 'connection_changed'; v_deny := 'connection_unavailable'; END IF;
  END IF;
  IF v_stop IS NOT NULL THEN
    UPDATE studio.studio_trends_device_leases x SET stopped_at=v_now, stop_reason=v_stop, stopped_by=p_user WHERE x.location_id=l.location_id AND x.id=l.id;
    PERFORM studio.studio_trends_device_leases_stopped(p_location_id, ARRAY[l.id], v_stop);
    RETURN studio.studio_trends_device_deny(v_deny, jsonb_build_object('stopReason', v_stop));
  END IF;

  -- Seconds are measured by the server clock, never reported by the client.
  v_add_seconds := least(ceil(extract(epoch FROM v_now - l.last_renewed_at))::integer, l.ttl_seconds);
  v_limited := l.used_bytes + p_bytes > l.limit_bytes OR l.used_requests::bigint + p_requests > l.limit_requests OR l.used_seconds + v_add_seconds >= l.limit_seconds;
  UPDATE studio.studio_trends_device_leases x SET
      used_bytes=least(x.limit_bytes, x.used_bytes + p_bytes), used_requests=least(x.limit_requests::bigint, x.used_requests::bigint + p_requests)::integer,
      used_seconds=least(x.limit_seconds, x.used_seconds + v_add_seconds), last_renewed_at=v_now, renew_count=x.renew_count+1
   WHERE x.location_id=l.location_id AND x.id=l.id RETURNING * INTO l;
  IF v_limited THEN
    UPDATE studio.studio_trends_device_leases x SET stopped_at=v_now, stop_reason='limit_reached', stopped_by=p_user WHERE x.location_id=l.location_id AND x.id=l.id RETURNING * INTO l;
    PERFORM studio.studio_trends_device_leases_stopped(p_location_id, ARRAY[l.id], 'limit_reached');
    RETURN studio.studio_trends_device_deny('limit_reached', jsonb_build_object('stopReason', 'limit_reached', 'lease', studio.studio_trends_device_lease_json(l)));
  END IF;
  v_remaining := l.limit_seconds - l.used_seconds;
  UPDATE studio.studio_trends_device_leases x SET expires_at=least(v_now + make_interval(secs => x.ttl_seconds), g.expires_at, v_now + make_interval(secs => v_remaining))
   WHERE x.location_id=l.location_id AND x.id=l.id RETURNING * INTO l;
  RETURN jsonb_build_object('ok', true, 'lease', studio.studio_trends_device_lease_json(l));
END $$;

CREATE FUNCTION studio.studio_trends_device_lease_renew(
  p_location_id text, p_app text, p_user text, p_lease_id uuid, p_bytes bigint, p_requests integer, p_remote_verified boolean, p_allowed_operations text[]
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  -- A removed member gets a denial that stops the lease, not an exception that would roll the stop back.
  RETURN studio.studio_trends_device_lease_renew_core(p_location_id, p_app, p_user, p_lease_id, p_bytes, p_requests, p_remote_verified, p_allowed_operations);
END $$;

-- The paired Mac renews with its own device token hash. The lease must name this device. The owner's membership, the
-- device's owner, the grant and the version are checked by the same core.
CREATE FUNCTION studio.studio_trends_device_lease_renew_by_device(
  p_token_hash text, p_app text, p_lease_id uuid, p_bytes bigint, p_requests integer, p_remote_verified boolean, p_allowed_operations text[]
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d studio.studio_devices%rowtype; l studio.studio_trends_device_leases%rowtype;
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$' OR p_app IS NULL OR p_app NOT IN ('estio','substo') OR p_lease_id IS NULL THEN
    RAISE EXCEPTION 'invalid_lease' USING ERRCODE='22023';
  END IF;
  SELECT * INTO d FROM studio.studio_devices x WHERE x.token_hash=p_token_hash AND x.app=p_app AND x.revoked_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'device_unauthorized' USING ERRCODE='42501'; END IF;
  SELECT * INTO l FROM studio.studio_trends_device_leases x
   WHERE x.location_id=d.location_id AND x.id=p_lease_id AND x.app=p_app AND x.device_kind='mac_companion' AND x.device_id=d.id::text;
  IF NOT FOUND THEN RETURN studio.studio_trends_device_deny('lease_not_found'); END IF;
  RETURN studio.studio_trends_device_lease_renew_core(d.location_id, p_app, l.owner_clerk_user_id, p_lease_id, p_bytes, p_requests, p_remote_verified, p_allowed_operations);
END $$;

-- The owner stops a lease, a Location ADMIN stops anyone's. Optional last usage is recorded (clamped). Stopping never needs the switch.
CREATE FUNCTION studio.studio_trends_device_lease_stop(
  p_location_id text, p_app text, p_user text, p_lease_id uuid, p_bytes bigint, p_requests integer, p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_now timestamptz := clock_timestamp(); v_role text; l studio.studio_trends_device_leases%rowtype; v_reason text;
BEGIN
  IF p_lease_id IS NULL OR p_bytes IS NULL OR p_bytes < 0 OR p_bytes > 1073741824 OR p_requests IS NULL OR p_requests < 0 OR p_requests > 100000
    OR (p_reason IS NOT NULL AND p_reason NOT IN ('user_stop','session_ended','devices_disabled')) THEN
    RAISE EXCEPTION 'invalid_usage' USING ERRCODE='22023';
  END IF;
  IF NOT studio.studio_trends_device_realm_ok(p_location_id, p_app) THEN RETURN studio.studio_trends_device_deny('wrong_realm'); END IF;
  v_role := studio.studio_trends_require_member(p_location_id, p_app, p_user, false);
  SELECT * INTO l FROM studio.studio_trends_device_leases x WHERE x.location_id=p_location_id AND x.id=p_lease_id AND x.app=p_app FOR UPDATE;
  IF NOT FOUND THEN RETURN studio.studio_trends_device_deny('lease_not_found'); END IF;
  IF l.owner_clerk_user_id <> p_user AND v_role <> 'ADMIN' THEN RETURN studio.studio_trends_device_deny('not_owner'); END IF;
  IF l.stopped_at IS NOT NULL THEN RETURN jsonb_build_object('ok', true, 'changed', false, 'lease', studio.studio_trends_device_lease_json(l)); END IF;
  v_reason := CASE WHEN l.owner_clerk_user_id <> p_user THEN 'manager_stop' ELSE coalesce(p_reason, 'user_stop') END;
  UPDATE studio.studio_trends_device_leases x SET stopped_at=v_now, stop_reason=v_reason, stopped_by=p_user,
      used_bytes=least(x.limit_bytes, x.used_bytes + p_bytes), used_requests=least(x.limit_requests::bigint, x.used_requests::bigint + p_requests)::integer
   WHERE x.location_id=l.location_id AND x.id=l.id RETURNING * INTO l;
  PERFORM studio.studio_trends_device_leases_stopped(p_location_id, ARRAY[l.id], v_reason);
  RETURN jsonb_build_object('ok', true, 'changed', true, 'lease', studio.studio_trends_device_lease_json(l));
END $$;

-- A paired Mac stops its own lease (its visible stop). The device token authenticates; the lease must name this device.
CREATE FUNCTION studio.studio_trends_device_lease_stop_by_device(p_token_hash text, p_app text, p_lease_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_now timestamptz := clock_timestamp(); d studio.studio_devices%rowtype; l studio.studio_trends_device_leases%rowtype;
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$' OR p_app IS NULL OR p_app NOT IN ('estio','substo') OR p_lease_id IS NULL THEN
    RAISE EXCEPTION 'invalid_lease' USING ERRCODE='22023';
  END IF;
  SELECT * INTO d FROM studio.studio_devices x WHERE x.token_hash=p_token_hash AND x.app=p_app AND x.revoked_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'device_unauthorized' USING ERRCODE='42501'; END IF;
  SELECT * INTO l FROM studio.studio_trends_device_leases x
   WHERE x.location_id=d.location_id AND x.id=p_lease_id AND x.app=p_app AND x.device_kind='mac_companion' AND x.device_id=d.id::text FOR UPDATE;
  IF NOT FOUND THEN RETURN studio.studio_trends_device_deny('lease_not_found'); END IF;
  IF l.stopped_at IS NOT NULL THEN RETURN jsonb_build_object('ok', true, 'changed', false, 'lease', studio.studio_trends_device_lease_json(l)); END IF;
  UPDATE studio.studio_trends_device_leases x SET stopped_at=v_now, stop_reason='user_stop', stopped_by='device:'||d.id::text
   WHERE x.location_id=l.location_id AND x.id=l.id RETURNING * INTO l;
  PERFORM studio.studio_trends_device_leases_stopped(d.location_id, ARRAY[l.id], 'user_stop');
  RETURN jsonb_build_object('ok', true, 'changed', true, 'lease', studio.studio_trends_device_lease_json(l));
END $$;

-- The visible stop. Without a device it stops the caller's own active leases in this Location. With a device the caller stops their
-- own leases on it, and a Location ADMIN stops everyone's. Grants stay.
CREATE FUNCTION studio.studio_trends_device_stop_all(p_location_id text, p_app text, p_user text, p_device_kind text, p_device_id text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_role text; v_ids uuid[];
BEGIN
  IF (p_device_kind IS NULL) <> (p_device_id IS NULL) OR (p_device_kind IS NOT NULL AND p_device_kind NOT IN ('mac_companion','android_relay')) THEN
    RAISE EXCEPTION 'invalid_device' USING ERRCODE='22023';
  END IF;
  IF NOT studio.studio_trends_device_realm_ok(p_location_id, p_app) THEN RETURN studio.studio_trends_device_deny('wrong_realm'); END IF;
  v_role := studio.studio_trends_require_member(p_location_id, p_app, p_user, false);
  WITH victims AS (
    SELECT l.id FROM studio.studio_trends_device_leases l
     WHERE l.location_id=p_location_id AND l.app=p_app AND l.stopped_at IS NULL
       AND (p_device_kind IS NULL OR (l.device_kind=p_device_kind AND l.device_id=p_device_id))
       AND (l.owner_clerk_user_id=p_user OR (p_device_kind IS NOT NULL AND v_role='ADMIN'))
     ORDER BY l.id FOR UPDATE
  ), stopped AS (
    UPDATE studio.studio_trends_device_leases l SET stopped_at=clock_timestamp(), stopped_by=p_user,
        stop_reason=CASE WHEN l.owner_clerk_user_id=p_user THEN 'user_stop' ELSE 'manager_stop' END
     FROM victims v WHERE l.location_id=p_location_id AND l.id=v.id RETURNING l.id
  ) SELECT coalesce(array_agg(id), '{}'::uuid[]) INTO v_ids FROM stopped;
  IF cardinality(v_ids) > 0 THEN PERFORM studio.studio_trends_device_leases_stopped(p_location_id, v_ids, 'user_stop'); END IF;
  RETURN jsonb_build_object('ok', true, 'stoppedLeases', cardinality(v_ids));
END $$;

-- The server has seen a device go away (a Mac revoke, an Android tunnel revoke). Stops every lease on it. Revokes the grants too when
-- p_revoke_grants. Callable only by trusted server code: it can only stop things. The Studio device trigger calls it for a Mac.
CREATE FUNCTION studio.studio_trends_device_disconnect(p_location_id text, p_app text, p_device_kind text, p_device_id text, p_reason text, p_revoke_grants boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_now timestamptz := clock_timestamp(); v_grants uuid[]; v_ids uuid[]; v_revoked integer := 0;
BEGIN
  IF p_device_kind IS NULL OR p_device_kind NOT IN ('mac_companion','android_relay') OR p_device_id IS NULL OR p_app IS NULL OR p_app NOT IN ('estio','substo')
    OR p_reason IS NULL OR p_reason NOT IN ('device_revoked','device_disconnected','device_paused') THEN
    RAISE EXCEPTION 'invalid_device' USING ERRCODE='22023';
  END IF;
  SELECT coalesce(array_agg(g.id ORDER BY g.id), '{}'::uuid[]) INTO v_grants FROM (
    SELECT x.id FROM studio.studio_trends_device_grants x
     WHERE x.location_id=p_location_id AND x.app=p_app AND x.device_kind=p_device_kind AND x.device_id=p_device_id
       AND (x.revoked_at IS NULL) ORDER BY x.id FOR UPDATE) g;
  IF coalesce(p_revoke_grants, false) AND p_reason <> 'device_paused' THEN
    UPDATE studio.studio_trends_device_grants x SET revoked_at=v_now, revoked_by='system', version=x.version+1, updated_at=v_now, revoke_reason=p_reason
     WHERE x.location_id=p_location_id AND x.id=ANY(v_grants);
    GET DIAGNOSTICS v_revoked = ROW_COUNT;
  END IF;
  WITH stopped AS (
    UPDATE studio.studio_trends_device_leases l SET stopped_at=v_now, stop_reason=p_reason, stopped_by='system'
     WHERE l.location_id=p_location_id AND l.app=p_app AND l.device_kind=p_device_kind AND l.device_id=p_device_id AND l.stopped_at IS NULL RETURNING l.id
  ) SELECT coalesce(array_agg(id), '{}'::uuid[]) INTO v_ids FROM stopped;
  IF cardinality(v_ids) > 0 THEN PERFORM studio.studio_trends_device_leases_stopped(p_location_id, v_ids, p_reason); END IF;
  RETURN jsonb_build_object('ok', true, 'revokedGrants', v_revoked, 'stoppedLeases', cardinality(v_ids));
END $$;

-- The existing Studio device revoke (and a pause) also ends Trends access for that Mac, in the same transaction. The existing
-- triggers on this table are untouched.
CREATE FUNCTION studio.studio_trends_device_studio_device_release() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF new.revoked_at IS NOT NULL AND old.revoked_at IS NULL THEN
    PERFORM studio.studio_trends_device_disconnect(new.location_id, new.app, 'mac_companion', new.id::text, 'device_revoked', true);
  ELSIF new.paused AND NOT old.paused THEN
    PERFORM studio.studio_trends_device_disconnect(new.location_id, new.app, 'mac_companion', new.id::text, 'device_paused', false);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER studio_trends_device_studio_device_release AFTER UPDATE OF revoked_at, paused ON studio.studio_devices
  FOR EACH ROW EXECUTE FUNCTION studio.studio_trends_device_studio_device_release();

-- Marks expired leases stopped so their counters are final. Not tenant scoped: it only ends what has already run out.
CREATE FUNCTION studio.studio_trends_device_sweep(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_now timestamptz := clock_timestamp(); v_count integer := 0; r record;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'invalid_limit' USING ERRCODE='22023'; END IF;
  FOR r IN SELECT l.location_id, l.id FROM studio.studio_trends_device_leases l
    WHERE l.stopped_at IS NULL AND l.expires_at <= v_now ORDER BY l.expires_at LIMIT p_limit FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE studio.studio_trends_device_leases l SET stopped_at=v_now, stop_reason='expired', stopped_by='system' WHERE l.location_id=r.location_id AND l.id=r.id;
    PERFORM studio.studio_trends_device_leases_stopped(r.location_id, ARRAY[r.id], 'expired');
    v_count := v_count + 1;
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'stoppedLeases', v_count);
END $$;

-- ---- Reads --------------------------------------------------------------------------------------------------------------

-- p_scope 'mine' lists the caller's grants. 'location' lists every grant in the Location and needs ADMIN. Each grant carries its device
-- label and live state, and its active leases. Revoked grants stay visible for seven days. It works while Trends is off, so a stop is reachable.
CREATE FUNCTION studio.studio_trends_device_grants_list(p_location_id text, p_app text, p_user text, p_scope text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_now timestamptz := clock_timestamp(); v_role text; v_out jsonb := '[]'::jsonb; g studio.studio_trends_device_grants%rowtype; st jsonb; v_leases jsonb;
BEGIN
  IF p_scope IS NULL OR p_scope NOT IN ('mine','location') THEN RAISE EXCEPTION 'invalid_scope' USING ERRCODE='22023'; END IF;
  IF NOT studio.studio_trends_device_realm_ok(p_location_id, p_app) THEN RETURN studio.studio_trends_device_deny('wrong_realm'); END IF;
  v_role := studio.studio_trends_require_member(p_location_id, p_app, p_user, p_scope = 'location');
  FOR g IN SELECT x.* FROM studio.studio_trends_device_grants x
     WHERE x.location_id=p_location_id AND x.app=p_app AND (p_scope='location' OR x.owner_clerk_user_id=p_user)
       AND (x.revoked_at IS NULL OR x.revoked_at > v_now - interval '7 days')
     ORDER BY x.created_at DESC, x.id LIMIT 200
  LOOP
    st := studio.studio_trends_device_state(p_location_id, p_app, g.device_kind, g.device_id, g.owner_clerk_user_id, true, false);
    SELECT coalesce(jsonb_agg(s.j ORDER BY s.opened DESC), '[]'::jsonb) INTO v_leases
      FROM (SELECT studio.studio_trends_device_lease_json(y) AS j, y.opened_at AS opened FROM studio.studio_trends_device_leases y
             WHERE y.location_id=g.location_id AND y.grant_id=g.id AND y.stopped_at IS NULL AND y.expires_at > v_now
             ORDER BY y.opened_at DESC LIMIT 20) s;
    v_out := v_out || jsonb_build_array(studio.studio_trends_device_grant_json(g, v_now) || jsonb_build_object(
      'mine', g.owner_clerk_user_id = p_user,
      'device', jsonb_build_object('label', st->>'label', 'found', (st->>'found')::boolean, 'supported', (st->>'supported')::boolean,
        'online', (st->>'online')::boolean, 'why', st->>'why'),
      'leases', CASE WHEN g.owner_clerk_user_id = p_user OR v_role = 'ADMIN' THEN v_leases ELSE '[]'::jsonb END));
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'role', v_role, 'trendsEnabled', studio.studio_trends_device_enabled(p_location_id), 'grants', v_out);
END $$;

-- ---- Privileges ---------------------------------------------------------------------------------------------------------

REVOKE ALL ON TABLE studio.studio_trends_device_grants, studio.studio_trends_device_leases FROM PUBLIC;
DO $$
DECLARE role_name text;
DECLARE fn text;
BEGIN
  -- Internal helpers: nobody but the owner (security-definer callers) can run them.
  FOREACH fn IN ARRAY ARRAY[
    'studio.studio_trends_device_destinations_ok(text[])',
    'studio.studio_trends_device_deny(text,jsonb)',
    'studio.studio_trends_device_leases_stopped(text,uuid[],text)',
    'studio.studio_trends_device_member_ok(text,text,text)',
    'studio.studio_trends_device_realm_ok(text,text)',
    'studio.studio_trends_device_enabled(text)',
    'studio.studio_trends_device_state(text,text,text,text,text,boolean,boolean)',
    'studio.studio_trends_device_connection_check(text,text,text)',
    'studio.studio_trends_device_grant_json(studio.studio_trends_device_grants,timestamptz)',
    'studio.studio_trends_device_lease_json(studio.studio_trends_device_leases)',
    'studio.studio_trends_device_stop_grant_leases(text,uuid[],text,text)',
    'studio.studio_trends_device_lease_renew_core(text,text,text,uuid,bigint,integer,boolean,text[])',
    'studio.studio_trends_device_studio_device_release()'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', fn);
    FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','estio_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=role_name) THEN EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I', fn, role_name); END IF;
    END LOOP;
  END LOOP;
  -- Public entry points: the runtime role only.
  FOREACH fn IN ARRAY ARRAY[
    'studio.studio_trends_device_grant_create(text,text,text,text,text,text,text,text[],text[],timestamptz,bigint,integer,integer)',
    'studio.studio_trends_device_grant_update(text,text,text,uuid,bigint,text[],text[],timestamptz)',
    'studio.studio_trends_device_grant_revoke(text,text,text,uuid,bigint)',
    'studio.studio_trends_device_lease_open(text,text,text,uuid,bigint,text,text,integer,boolean,text[])',
    'studio.studio_trends_device_lease_renew(text,text,text,uuid,bigint,integer,boolean,text[])',
    'studio.studio_trends_device_lease_renew_by_device(text,text,uuid,bigint,integer,boolean,text[])',
    'studio.studio_trends_device_lease_stop(text,text,text,uuid,bigint,integer,text)',
    'studio.studio_trends_device_lease_stop_by_device(text,text,uuid)',
    'studio.studio_trends_device_stop_all(text,text,text,text,text)',
    'studio.studio_trends_device_disconnect(text,text,text,text,text,boolean)',
    'studio.studio_trends_device_sweep(integer)',
    'studio.studio_trends_device_grants_list(text,text,text,text)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', fn);
    FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','estio_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=role_name) THEN
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I', fn, role_name);
        IF role_name = 'estio_app' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I', fn, role_name); END IF;
      END IF;
    END LOOP;
  END LOOP;
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','estio_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=role_name) THEN
      EXECUTE format('REVOKE ALL ON TABLE studio.studio_trends_device_grants, studio.studio_trends_device_leases FROM %I', role_name);
    END IF;
  END LOOP;
END $$;

COMMIT;
