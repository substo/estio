BEGIN;

-- Keep the monitor lock and version check behind the same membership boundary as monitor mutations.
CREATE FUNCTION studio.studio_trends_lock_monitor_version(p_location_id text, p_app text, p_user text,
  p_monitor_id uuid, p_expected_version bigint) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM studio.studio_trends_require_member(p_location_id, p_app, p_user, true);
  PERFORM 1 FROM studio.studio_trends_monitors m
    WHERE m.location_id = p_location_id AND m.app = p_app AND m.id = p_monitor_id AND m.version = p_expected_version
    FOR UPDATE;
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION studio.studio_trends_lock_monitor_version(text,text,text,uuid,bigint) FROM PUBLIC;

-- The PostgreSQL restore grants estio_app SELECT on tables present at restore time. Later Studio tables need explicit grants.
-- Keep state changes behind the existing security-definer commands and leave the inherited service_role execute-only here.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'estio_app') THEN
    GRANT SELECT ON studio.studio_trends_settings, studio.studio_trends_contenders, studio.studio_trends_origins,
      studio.studio_trends_reviews, studio.studio_trends_review_events, studio.studio_trends_seen,
      studio.studio_trends_connection_shares, studio.studio_trends_monitors, studio.studio_trends_monitor_consents,
      studio.studio_trends_notifications TO estio_app;
    GRANT SELECT (app, clerk_user_id, provider, client_id, version, status, granted_scopes, account_types, external_accounts,
      connected_at, access_cipher, refresh_cipher, expires_at, refresh_expires_at)
      ON studio.platform_trends_connections TO estio_app;
    GRANT EXECUTE ON FUNCTION studio.studio_trends_require_member(text,text,text,boolean),
      studio.studio_trends_require_enabled(text), studio.studio_trends_connection_version(text,text),
      studio.studio_trends_lock_monitor_version(text,text,text,uuid,bigint) TO estio_app;
  END IF;
END $$;

COMMIT;
