-- Studio Trends phase 3 (T1): per-account Meta and TikTok connections and owner-controlled sharing with one Location.
-- Purely additive. Nothing here calls a provider, schedules work or reads media. Tokens are stored only as
-- encryptStudioSecret ciphertext (AES-256-GCM, context bound to app, user, provider and purpose); this file never sees a token.
-- Error codes: 22023 malformed input, 42501 not owner / not a member / profile deleted, 55000 connection not active.
--
-- Connection ids (the phase 1 format): google_youtube:<app>:<user> (existing table), meta_instagram:<app>:<user> and
-- meta_facebook:<app>:<user> (both are the one `meta` row), tiktok:<app>:<user>.
--
-- Hook for T2: studio.studio_trends_connections_revoked(p_app, p_location_id, p_connection_ids) is called whenever connection
-- access is removed (p_location_id NULL = every Location; otherwise one Location). It is a no-op here. T2 replaces it with
-- CREATE OR REPLACE (same signature) to pause monitors that use these connection ids with reason connection_revoked.
BEGIN;

CREATE TABLE studio.platform_trends_connections (
  app text NOT NULL CHECK (app IN ('estio','substo')),
  clerk_user_id text NOT NULL CHECK (btrim(clerk_user_id) <> ''),
  provider text NOT NULL CHECK (provider IN ('meta','tiktok')),
  -- New on every connect, reconnect and permission change. A grant and a share are bound to one version.
  version uuid NOT NULL DEFAULT gen_random_uuid(),
  client_id text NOT NULL CHECK (btrim(client_id) <> ''),
  granted_scopes text[] NOT NULL DEFAULT '{}' CHECK (cardinality(granted_scopes) <= 100 AND array_position(granted_scopes, NULL) IS NULL),
  -- Product access the platform app held at connect time (from the app configuration, never from the client).
  product_access text[] NOT NULL DEFAULT '{}' CHECK (cardinality(product_access) <= 20 AND array_position(product_access, NULL) IS NULL),
  account_types text[] NOT NULL DEFAULT '{}' CHECK (account_types <@ ARRAY['instagram_professional','facebook_page','tiktok_user']::text[]),
  -- Ids and display names of the user's Pages, Instagram professional accounts and TikTok open_id. No tokens.
  external_accounts jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(external_accounts) = 'array' AND octet_length(external_accounts::text) <= 65536),
  provider_user_id text CHECK (provider_user_id IS NULL OR (char_length(provider_user_id) BETWEEN 1 AND 255 AND provider_user_id !~ '[[:cntrl:]]')),
  access_cipher jsonb,
  refresh_cipher jsonb,
  expires_at timestamptz,
  refresh_expires_at timestamptz,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','needs_reconnect','revoked')),
  connected_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  PRIMARY KEY (app, clerk_user_id, provider),
  CHECK (status = 'revoked' OR coalesce(jsonb_typeof(access_cipher), '') = 'object'),
  CHECK (status <> 'revoked' OR (access_cipher IS NULL AND refresh_cipher IS NULL)),
  CHECK (refresh_cipher IS NULL OR jsonb_typeof(refresh_cipher) = 'object')
);

CREATE TABLE studio.platform_trends_oauth_states (
  app text NOT NULL CHECK (app IN ('estio','substo')),
  clerk_user_id text NOT NULL CHECK (btrim(clerk_user_id) <> ''),
  provider text NOT NULL CHECK (provider IN ('meta','tiktok')),
  state_hash text NOT NULL CHECK (state_hash ~ '^[0-9a-f]{64}$'),
  session_hash text NOT NULL CHECK (session_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '10 minutes',
  consumed_at timestamptz,
  PRIMARY KEY (app, clerk_user_id, provider, state_hash)
);

CREATE TABLE studio.studio_trends_connection_shares (
  location_id text NOT NULL REFERENCES public."Location"(id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  app text NOT NULL CHECK (app IN ('estio','substo')),
  connection_id text NOT NULL CHECK (char_length(connection_id) BETWEEN 5 AND 255),
  platform text NOT NULL CHECK (platform IN ('instagram','tiktok','facebook','youtube')),
  owner_clerk_user_id text NOT NULL CHECK (btrim(owner_clerk_user_id) <> ''),
  -- The connection version the owner shared. A reconnect changes the connection's version, so the share stops matching
  -- until the owner shares again.
  connection_version uuid NOT NULL,
  shared_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  PRIMARY KEY (location_id, id),
  CHECK (right(connection_id, char_length(app) + char_length(owner_clerk_user_id) + 2) = ':' || app || ':' || owner_clerk_user_id)
);
CREATE UNIQUE INDEX studio_trends_connection_shares_active_idx
  ON studio.studio_trends_connection_shares (location_id, connection_id) WHERE revoked_at IS NULL;
CREATE INDEX studio_trends_connection_shares_owner_idx
  ON studio.studio_trends_connection_shares (app, owner_clerk_user_id) WHERE revoked_at IS NULL;
CREATE INDEX studio_trends_connection_shares_connection_idx
  ON studio.studio_trends_connection_shares (app, connection_id) WHERE revoked_at IS NULL;

REVOKE ALL ON studio.platform_trends_connections, studio.platform_trends_oauth_states, studio.studio_trends_connection_shares FROM PUBLIC;
-- Portable PostgreSQL: the legacy API roles are revoked only where they exist.
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=r) THEN
      EXECUTE format('REVOKE ALL ON studio.platform_trends_connections, studio.platform_trends_oauth_states, studio.studio_trends_connection_shares FROM %I', r);
    END IF;
  END LOOP;
END $$;

-- Parse a connection id. NULL for anything that is not one of the four formats, or has a bad app or empty user.
CREATE FUNCTION studio.studio_trends_parse_connection_id(p_id text) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE i1 int; i2 int; v_kind text; v_app text; v_user text; v_platform text; v_provider text;
BEGIN
  IF p_id IS NULL OR char_length(p_id) NOT BETWEEN 5 AND 255 OR p_id ~ '[[:cntrl:]]' THEN RETURN NULL; END IF;
  i1 := strpos(p_id, ':');
  IF i1 = 0 THEN RETURN NULL; END IF;
  i2 := strpos(substr(p_id, i1 + 1), ':');
  IF i2 = 0 THEN RETURN NULL; END IF;
  v_kind := substr(p_id, 1, i1 - 1); v_app := substr(p_id, i1 + 1, i2 - 1); v_user := substr(p_id, i1 + i2 + 1);
  IF v_app NOT IN ('estio','substo') OR btrim(v_user) = '' THEN RETURN NULL; END IF;
  CASE v_kind
    WHEN 'google_youtube' THEN v_platform := 'youtube'; v_provider := 'google';
    WHEN 'meta_instagram' THEN v_platform := 'instagram'; v_provider := 'meta';
    WHEN 'meta_facebook' THEN v_platform := 'facebook'; v_provider := 'meta';
    WHEN 'tiktok' THEN v_platform := 'tiktok'; v_provider := 'tiktok';
    ELSE RETURN NULL;
  END CASE;
  RETURN jsonb_build_object('app', v_app, 'platform', v_platform, 'provider', v_provider, 'user', v_user);
END $$;

-- True for an encryptStudioSecret ciphertext object of sane size.
CREATE FUNCTION studio.studio_trends_valid_cipher(p_cipher jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT jsonb_typeof(p_cipher) = 'object' AND octet_length(p_cipher::text) <= 20000
    AND jsonb_typeof(p_cipher->'ciphertext') = 'string' AND btrim(p_cipher->>'ciphertext') <> ''
    AND jsonb_typeof(p_cipher->'iv') = 'string' AND btrim(p_cipher->>'iv') <> ''
    AND jsonb_typeof(p_cipher->'authTag') = 'string' AND btrim(p_cipher->>'authTag') <> ''
    AND jsonb_typeof(p_cipher->'keyId') = 'string' AND p_cipher->>'keyId' ~ '^[a-z0-9_-]{1,32}$'
    AND p_cipher ?& ARRAY['ciphertext','iv','authTag','keyId']
$$;

-- T2 replaces this (same signature) to pause monitors that use the connection ids. NULL location = every Location.
CREATE FUNCTION studio.studio_trends_connections_revoked(p_app text, p_location_id text, p_connection_ids text[]) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  NULL;
END $$;

-- Revoke every active share of a connection, in every Location. Returns how many were revoked.
CREATE FUNCTION studio.studio_trends_revoke_connection_shares(p_app text, p_connection_ids text[]) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE n integer;
BEGIN
  UPDATE studio.studio_trends_connection_shares s SET revoked_at = now(), version = s.version + 1
   WHERE s.app = p_app AND s.connection_id = ANY (p_connection_ids) AND s.revoked_at IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- OAuth state, as the YouTube profile flow does it: begin stores hashes, consume marks the state used once for the same session,
-- commit stores the connection and removes the state. One pending state per (user, provider). Returns false when it must not proceed.
CREATE FUNCTION studio.platform_trends_oauth(
  p_action text, p_app text, p_user text, p_provider text, p_session_hash text, p_state_hash text,
  p_client_id text DEFAULT NULL, p_access_cipher jsonb DEFAULT NULL, p_refresh_cipher jsonb DEFAULT NULL,
  p_scopes text[] DEFAULT NULL, p_product_access text[] DEFAULT NULL, p_account_types text[] DEFAULT NULL,
  p_external_accounts jsonb DEFAULT NULL, p_provider_user_id text DEFAULT NULL,
  p_expires_at timestamptz DEFAULT NULL, p_refresh_expires_at timestamptz DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF p_app IS NULL OR p_app NOT IN ('estio','substo') OR p_user IS NULL OR btrim(p_user) = '' OR p_provider IS NULL OR p_provider NOT IN ('meta','tiktok')
    OR p_session_hash IS NULL OR p_session_hash !~ '^[0-9a-f]{64}$' OR p_state_hash IS NULL OR p_state_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'invalid_principal' USING ERRCODE='22023';
  END IF;
  -- The same advisory key as the YouTube profile flow and profile deletion: connection changes and deletion never interleave.
  PERFORM pg_advisory_xact_lock(hashtextextended('platform-youtube:'||p_app||':'||p_user,0));
  IF EXISTS (SELECT 1 FROM studio.platform_profile_deletions d WHERE d.app = p_app AND d.clerk_user_id = p_user) THEN RETURN false; END IF;

  IF p_action = 'begin' THEN
    DELETE FROM studio.platform_trends_oauth_states WHERE app = p_app AND clerk_user_id = p_user AND provider = p_provider;
    DELETE FROM studio.platform_trends_oauth_states WHERE expires_at < now() - interval '1 day';
    INSERT INTO studio.platform_trends_oauth_states(app, clerk_user_id, provider, session_hash, state_hash)
      VALUES (p_app, p_user, p_provider, p_session_hash, p_state_hash);
    RETURN true;
  ELSIF p_action = 'consume' THEN
    UPDATE studio.platform_trends_oauth_states SET consumed_at = now()
     WHERE app = p_app AND clerk_user_id = p_user AND provider = p_provider AND session_hash = p_session_hash AND state_hash = p_state_hash
       AND consumed_at IS NULL AND expires_at > now();
    RETURN FOUND;
  ELSIF p_action = 'commit' THEN
    IF p_client_id IS NULL OR btrim(p_client_id) = '' OR NOT studio.studio_trends_valid_cipher(p_access_cipher)
      OR (p_refresh_cipher IS NOT NULL AND NOT studio.studio_trends_valid_cipher(p_refresh_cipher))
      OR p_scopes IS NULL OR cardinality(p_scopes) = 0 OR cardinality(p_scopes) > 100 OR array_position(p_scopes, NULL) IS NOT NULL
      OR p_product_access IS NULL OR cardinality(p_product_access) > 20 OR array_position(p_product_access, NULL) IS NOT NULL
      OR p_account_types IS NULL OR array_position(p_account_types, NULL) IS NOT NULL
      OR NOT (p_account_types <@ ARRAY['instagram_professional','facebook_page','tiktok_user']::text[])
      OR (p_provider = 'meta' AND p_account_types && ARRAY['tiktok_user']::text[])
      OR (p_provider = 'tiktok' AND NOT (p_account_types <@ ARRAY['tiktok_user']::text[]))
      OR jsonb_typeof(p_external_accounts) IS DISTINCT FROM 'array' OR octet_length(p_external_accounts::text) > 65536 THEN
      RAISE EXCEPTION 'invalid_connection' USING ERRCODE='22023';
    END IF;
    DELETE FROM studio.platform_trends_oauth_states WHERE app = p_app AND clerk_user_id = p_user AND provider = p_provider
      AND session_hash = p_session_hash AND state_hash = p_state_hash AND consumed_at IS NOT NULL AND expires_at > now();
    IF NOT FOUND THEN RETURN false; END IF;
    INSERT INTO studio.platform_trends_connections(app, clerk_user_id, provider, client_id, granted_scopes, product_access, account_types,
        external_accounts, provider_user_id, access_cipher, refresh_cipher, expires_at, refresh_expires_at, status)
      VALUES (p_app, p_user, p_provider, p_client_id, p_scopes, p_product_access, p_account_types, p_external_accounts, p_provider_user_id,
        p_access_cipher, p_refresh_cipher, p_expires_at, p_refresh_expires_at, 'active')
      ON CONFLICT (app, clerk_user_id, provider) DO UPDATE SET client_id = excluded.client_id, granted_scopes = excluded.granted_scopes,
        product_access = excluded.product_access, account_types = excluded.account_types, external_accounts = excluded.external_accounts,
        provider_user_id = excluded.provider_user_id, access_cipher = excluded.access_cipher, refresh_cipher = excluded.refresh_cipher,
        expires_at = excluded.expires_at, refresh_expires_at = excluded.refresh_expires_at, status = 'active',
        version = gen_random_uuid(), connected_at = now(), updated_at = now(), revoked_at = NULL;
    DELETE FROM studio.platform_trends_oauth_states WHERE app = p_app AND clerk_user_id = p_user AND provider = p_provider;
    RETURN true;
  END IF;
  RAISE EXCEPTION 'invalid_action' USING ERRCODE='22023';
END $$;

-- Disconnect or revoke. Deletes the ciphertext, marks the row revoked with a new version, and revokes every share of its
-- connection ids in every Location. Idempotent. Called by the owner, by profile deletion and by the T4 worker.
CREATE FUNCTION studio.platform_trends_clear_connection(p_app text, p_user text, p_provider text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_ids text[]; v_revoked integer := 0; v_cleared boolean := false;
BEGIN
  IF p_app IS NULL OR p_app NOT IN ('estio','substo') OR p_user IS NULL OR btrim(p_user) = '' OR p_provider IS NULL OR p_provider NOT IN ('meta','tiktok') THEN
    RAISE EXCEPTION 'invalid_principal' USING ERRCODE='22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('platform-youtube:'||p_app||':'||p_user,0));
  v_ids := CASE p_provider WHEN 'meta' THEN ARRAY['meta_instagram:'||p_app||':'||p_user, 'meta_facebook:'||p_app||':'||p_user]
                           ELSE ARRAY['tiktok:'||p_app||':'||p_user] END;
  DELETE FROM studio.platform_trends_oauth_states WHERE app = p_app AND clerk_user_id = p_user AND provider = p_provider;
  UPDATE studio.platform_trends_connections c SET status = 'revoked', access_cipher = NULL, refresh_cipher = NULL, granted_scopes = '{}',
      product_access = '{}', account_types = '{}', external_accounts = '[]', provider_user_id = NULL, expires_at = NULL, refresh_expires_at = NULL,
      version = gen_random_uuid(), updated_at = now(), revoked_at = now()
   WHERE c.app = p_app AND c.clerk_user_id = p_user AND c.provider = p_provider AND c.status <> 'revoked';
  v_cleared := FOUND;
  v_revoked := studio.studio_trends_revoke_connection_shares(p_app, v_ids);
  IF v_cleared OR v_revoked > 0 THEN PERFORM studio.studio_trends_connections_revoked(p_app, NULL, v_ids); END IF;
  RETURN jsonb_build_object('cleared', v_cleared, 'sharesRevoked', v_revoked);
END $$;

-- Token upkeep by the worker. Both keep the connection version: a refresh is not a permission change.
CREATE FUNCTION studio.platform_trends_store_refreshed(p_app text, p_user text, p_provider text, p_expected_version uuid,
  p_access_cipher jsonb, p_refresh_cipher jsonb, p_expires_at timestamptz, p_refresh_expires_at timestamptz) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF p_app IS NULL OR p_app NOT IN ('estio','substo') OR p_user IS NULL OR btrim(p_user) = '' OR p_provider IS NULL OR p_provider NOT IN ('meta','tiktok')
    OR p_expected_version IS NULL OR NOT studio.studio_trends_valid_cipher(p_access_cipher)
    OR (p_refresh_cipher IS NOT NULL AND NOT studio.studio_trends_valid_cipher(p_refresh_cipher)) THEN
    RAISE EXCEPTION 'invalid_refresh' USING ERRCODE='22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('platform-youtube:'||p_app||':'||p_user,0));
  UPDATE studio.platform_trends_connections c SET access_cipher = p_access_cipher, refresh_cipher = coalesce(p_refresh_cipher, c.refresh_cipher),
      expires_at = p_expires_at, refresh_expires_at = coalesce(p_refresh_expires_at, c.refresh_expires_at), updated_at = now()
   WHERE c.app = p_app AND c.clerk_user_id = p_user AND c.provider = p_provider AND c.version = p_expected_version AND c.status = 'active';
  RETURN FOUND;
END $$;

CREATE FUNCTION studio.platform_trends_mark_needs_reconnect(p_app text, p_user text, p_provider text, p_expected_version uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF p_app IS NULL OR p_app NOT IN ('estio','substo') OR p_user IS NULL OR btrim(p_user) = '' OR p_provider IS NULL OR p_provider NOT IN ('meta','tiktok')
    OR p_expected_version IS NULL THEN
    RAISE EXCEPTION 'invalid_principal' USING ERRCODE='22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('platform-youtube:'||p_app||':'||p_user,0));
  UPDATE studio.platform_trends_connections c SET status = 'needs_reconnect', updated_at = now()
   WHERE c.app = p_app AND c.clerk_user_id = p_user AND c.provider = p_provider AND c.version = p_expected_version AND c.status = 'active';
  RETURN FOUND;
END $$;

-- Share or unshare one connection with one Location. Owner only: the connection id must name the calling user and app. Sharing needs the
-- owner to be a member of the Location in the same realm, and a live connection (YouTube profile row, or an active Meta/TikTok row that
-- holds the platform's account type). Sharing again after a reconnect binds the share to the new version. Unsharing needs no membership.
CREATE FUNCTION studio.studio_trends_share_connection(p_location_id text, p_app text, p_user text, p_connection_id text, p_share boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  ref jsonb := studio.studio_trends_parse_connection_id(p_connection_id);
  v_version uuid; v_type text; s studio.studio_trends_connection_shares%rowtype; v_changed boolean := false;
BEGIN
  IF p_location_id IS NULL OR btrim(p_location_id) = '' OR p_app IS NULL OR p_app NOT IN ('estio','substo') OR p_user IS NULL OR btrim(p_user) = ''
    OR p_share IS NULL OR ref IS NULL THEN
    RAISE EXCEPTION 'invalid_share' USING ERRCODE='22023';
  END IF;
  IF ref->>'app' <> p_app OR ref->>'user' <> p_user THEN RAISE EXCEPTION 'connection_not_owned' USING ERRCODE='42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('platform-youtube:'||p_app||':'||p_user,0));

  IF NOT p_share THEN
    UPDATE studio.studio_trends_connection_shares x SET revoked_at = now(), version = x.version + 1
     WHERE x.location_id = p_location_id AND x.connection_id = p_connection_id AND x.app = p_app AND x.owner_clerk_user_id = p_user AND x.revoked_at IS NULL;
    v_changed := FOUND;
    IF v_changed THEN PERFORM studio.studio_trends_connections_revoked(p_app, p_location_id, ARRAY[p_connection_id]); END IF;
    RETURN jsonb_build_object('shared', false, 'changed', v_changed);
  END IF;

  -- The owner must be a same-realm member of this Location (also checks the profile is active).
  PERFORM studio.studio_trends_require_member(p_location_id, p_app, p_user, false);
  IF ref->>'provider' = 'google' THEN
    SELECT g.version INTO v_version FROM studio.platform_google_youtube_connections g
     WHERE g.app = p_app AND g.clerk_user_id = p_user FOR SHARE;
  ELSE
    v_type := CASE ref->>'platform' WHEN 'instagram' THEN 'instagram_professional' WHEN 'facebook' THEN 'facebook_page' ELSE 'tiktok_user' END;
    SELECT c.version INTO v_version FROM studio.platform_trends_connections c
     WHERE c.app = p_app AND c.clerk_user_id = p_user AND c.provider = ref->>'provider' AND c.status = 'active' AND v_type = ANY (c.account_types) FOR SHARE;
  END IF;
  IF v_version IS NULL THEN RAISE EXCEPTION 'connection_not_active' USING ERRCODE='55000'; END IF;

  SELECT * INTO s FROM studio.studio_trends_connection_shares x
   WHERE x.location_id = p_location_id AND x.connection_id = p_connection_id AND x.revoked_at IS NULL FOR UPDATE;
  IF s.id IS NULL THEN
    INSERT INTO studio.studio_trends_connection_shares(location_id, app, connection_id, platform, owner_clerk_user_id, connection_version)
      VALUES (p_location_id, p_app, p_connection_id, ref->>'platform', p_user, v_version) RETURNING * INTO s;
    v_changed := true;
  ELSIF s.connection_version <> v_version THEN
    UPDATE studio.studio_trends_connection_shares x SET connection_version = v_version, shared_at = now(), version = x.version + 1
     WHERE x.location_id = s.location_id AND x.id = s.id RETURNING * INTO s;
    v_changed := true;
  END IF;
  RETURN jsonb_build_object('shared', true, 'changed', v_changed, 'connectionVersion', s.connection_version, 'version', s.version);
END $$;

-- The Locations a connection is shared with right now: active share, same connection version, the owner still an active
-- same-realm member of that Location, and the owner's profile not deleted. This is the authority's only share lookup.
CREATE FUNCTION studio.studio_trends_connection_shared_locations(p_app text, p_connection_id text, p_connection_version uuid) RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT coalesce(array_agg(s.location_id ORDER BY s.location_id), ARRAY[]::text[])
    FROM studio.studio_trends_connection_shares s
    JOIN public."Location" l ON l.id = s.location_id AND l."authRealm"::text = s.app
    JOIN public."User" u ON u."clerkId" = s.owner_clerk_user_id AND u."authRealm"::text = s.app
    JOIN public."UserLocationRole" m ON m."locationId" = s.location_id AND m."userId" = u.id
   WHERE s.app = p_app AND s.connection_id = p_connection_id AND s.revoked_at IS NULL AND s.connection_version = p_connection_version
     AND NOT EXISTS (SELECT 1 FROM studio.platform_profile_deletions d WHERE d.app = s.app AND d.clerk_user_id = s.owner_clerk_user_id)
$$;

-- Removing the YouTube profile connection (disconnect, profile deletion) revokes its shares. YouTube discovery is unchanged.
CREATE FUNCTION studio.studio_trends_youtube_connection_removed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_id text := 'google_youtube:'||old.app||':'||old.clerk_user_id;
BEGIN
  IF studio.studio_trends_revoke_connection_shares(old.app, ARRAY[v_id]) > 0 THEN
    PERFORM studio.studio_trends_connections_revoked(old.app, NULL, ARRAY[v_id]);
  END IF;
  RETURN old;
END $$;
CREATE TRIGGER studio_trends_youtube_connection_removed AFTER DELETE ON studio.platform_google_youtube_connections
  FOR EACH ROW EXECUTE FUNCTION studio.studio_trends_youtube_connection_removed();

-- Profile deletion also removes the Meta and TikTok connections (YouTube is already cleared by the deletion command).
CREATE FUNCTION studio.studio_trends_profile_deleted() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM studio.platform_trends_clear_connection(new.app, new.clerk_user_id, 'meta');
  PERFORM studio.platform_trends_clear_connection(new.app, new.clerk_user_id, 'tiktok');
  RETURN new;
END $$;
CREATE TRIGGER studio_trends_profile_deleted AFTER INSERT ON studio.platform_profile_deletions
  FOR EACH ROW EXECUTE FUNCTION studio.studio_trends_profile_deleted();

-- A deleted profile can no longer connect (the OAuth functions check the deletion row, and these triggers guard direct writes).
-- A revoked row is exempt: profile deletion revokes connections after it records the deletion.
CREATE TRIGGER platform_trends_profile_active BEFORE INSERT OR UPDATE ON studio.platform_trends_connections
  FOR EACH ROW WHEN (new.status <> 'revoked') EXECUTE FUNCTION studio.platform_guard_active_google_profile();
CREATE TRIGGER platform_trends_oauth_profile_active BEFORE INSERT ON studio.platform_trends_oauth_states
  FOR EACH ROW EXECUTE FUNCTION studio.platform_guard_active_google_profile();

REVOKE ALL ON FUNCTION studio.studio_trends_parse_connection_id(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_valid_cipher(jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_connections_revoked(text,text,text[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_revoke_connection_shares(text,text[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.platform_trends_oauth(text,text,text,text,text,text,text,jsonb,jsonb,text[],text[],text[],jsonb,text,timestamptz,timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.platform_trends_clear_connection(text,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.platform_trends_store_refreshed(text,text,text,uuid,jsonb,jsonb,timestamptz,timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.platform_trends_mark_needs_reconnect(text,text,text,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_share_connection(text,text,text,text,boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_connection_shared_locations(text,text,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_youtube_connection_removed() FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_profile_deleted() FROM PUBLIC;
DO $$
DECLARE f text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN
    FOREACH f IN ARRAY ARRAY[
      'studio.platform_trends_oauth(text,text,text,text,text,text,text,jsonb,jsonb,text[],text[],text[],jsonb,text,timestamptz,timestamptz)',
      'studio.platform_trends_clear_connection(text,text,text)',
      'studio.platform_trends_store_refreshed(text,text,text,uuid,jsonb,jsonb,timestamptz,timestamptz)',
      'studio.platform_trends_mark_needs_reconnect(text,text,text,uuid)',
      'studio.studio_trends_share_connection(text,text,text,text,boolean)',
      'studio.studio_trends_connection_shared_locations(text,text,uuid)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
    END LOOP;
  END IF;
END $$;

COMMIT;
