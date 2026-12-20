BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = pg_catalog, pg_temp;

-- Approval never needs the operator challenge or an unlocked read. Outside the
-- decision transaction the same lock lasts only for the sampling statement.
CREATE FUNCTION review_admission.sample_guidance() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp SET row_security = off AS $$
DECLARE
    result jsonb;
BEGIN
    PERFORM 1 FROM review_admission.gate WHERE singleton FOR SHARE;
    IF NOT FOUND THEN RETURN NULL; END IF;

    -- Recheck the login, owner, direct ACL and gate protection AFTER the wait.
    PERFORM review_admission.authorize('estio_guidance_review', 'review_admission.sample_guidance()');

    -- Fail closed even on preview when a restore or default grant has opened
    -- the review operation, another admission function or the private schema.
    IF NOT EXISTS (
        SELECT FROM pg_proc p JOIN pg_roles u ON u.rolname = session_user
        WHERE p.oid = 'public.build_review_guidance(jsonb)'::regprocedure
          AND p.prosecdef AND p.proowner = current_user::regrole
          AND EXISTS (SELECT FROM aclexplode(p.proacl) WHERE grantee = u.oid AND NOT is_grantable)
          AND NOT EXISTS (SELECT FROM aclexplode(p.proacl) WHERE grantee NOT IN (u.oid, p.proowner))
    ) OR EXISTS (
        SELECT FROM pg_namespace n, aclexplode(n.nspacl) a
        WHERE n.oid = 'review_admission'::regnamespace AND a.grantee <> n.nspowner
          AND (a.is_grantable OR a.privilege_type <> 'USAGE' OR NOT EXISTS (
              SELECT FROM pg_roles WHERE oid = a.grantee AND rolname IN
                  ('estio_guidance_review', 'estio_review_app', 'estio_review_operator')))
    ) OR EXISTS (
        SELECT FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        WHERE p.pronamespace = 'review_admission'::regnamespace AND a.grantee <> p.proowner
          AND (a.is_grantable OR NOT EXISTS (
              SELECT FROM pg_roles WHERE oid = a.grantee AND rolname = CASE p.oid
                  WHEN 'review_admission.sample_guidance()'::regprocedure THEN 'estio_guidance_review'
                  WHEN 'review_admission.sample(boolean)'::regprocedure THEN 'estio_review_app'
                  WHEN 'review_admission.close_gate()'::regprocedure THEN 'estio_review_operator'
                  WHEN 'review_admission.open_gate(uuid,text)'::regprocedure THEN 'estio_review_operator'
              END))
    ) THEN
        RAISE EXCEPTION 'Admission unavailable' USING ERRCODE = '42501';
    END IF;

    SELECT jsonb_build_object('open', true, 'generation', replace(generation::text, '-', ''), 'serving', serving)
    INTO result FROM review_admission.gate
    WHERE singleton AND generation IS NOT NULL AND challenge IS NULL AND started = pg_postmaster_start_time()
      AND xmin = changed::xid AND database_id = (SELECT oid FROM pg_database WHERE datname = current_database());
    RETURN result;
END $$;

-- Remove only this function's default grants. Preserve the existing readers,
-- operator permissions and gate state. No runtime login is provisioned here.
REVOKE ALL ON FUNCTION review_admission.sample_guidance() FROM PUBLIC;
DO $$
DECLARE
    recipient name;
BEGIN
    FOR recipient IN
        SELECT r.rolname FROM pg_proc p, aclexplode(p.proacl) a, pg_roles r
        WHERE p.oid = 'review_admission.sample_guidance()'::regprocedure
          AND r.oid = a.grantee AND r.oid <> p.proowner
    LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION review_admission.sample_guidance() FROM %I', recipient);
    END LOOP;
END $$;
COMMIT;
