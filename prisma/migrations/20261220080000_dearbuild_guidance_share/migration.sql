BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = pg_catalog, pg_temp;

-- The sharing login already needs the original evidence schema. It needs no
-- access to the operator schema or the restricted review operation.
CREATE FUNCTION guidance_evidence.sample_share() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp SET row_security = off AS $$
DECLARE
    result jsonb;
BEGIN
    PERFORM 1 FROM review_admission.gate WHERE singleton FOR SHARE;
    IF NOT FOUND THEN RETURN NULL; END IF;
    PERFORM review_admission.authorize('estio_guidance_share', 'guidance_evidence.sample_share()');

    IF has_schema_privilege(session_user, 'review_admission', 'USAGE,CREATE')
       OR has_function_privilege(session_user, 'public.build_review_guidance(jsonb)', 'EXECUTE')
       OR EXISTS (
           SELECT FROM pg_proc p WHERE p.pronamespace = 'review_admission'::regnamespace
             AND has_function_privilege(session_user, p.oid, 'EXECUTE')
       ) THEN
        RAISE EXCEPTION 'Admission unavailable' USING ERRCODE = '42501';
    END IF;

    SELECT jsonb_build_object('open', true, 'generation', replace(generation::text, '-', ''), 'serving', serving)
    INTO result FROM review_admission.gate
    WHERE singleton AND generation IS NOT NULL AND challenge IS NULL AND started = pg_postmaster_start_time()
      AND xmin = changed::xid AND database_id = (SELECT oid FROM pg_database WHERE datname = current_database());
    RETURN result;
END $$;

REVOKE ALL ON FUNCTION guidance_evidence.sample_share() FROM PUBLIC;
DO $$
DECLARE
    recipient name;
BEGIN
    FOR recipient IN
        SELECT r.rolname FROM pg_proc p, aclexplode(p.proacl) a, pg_roles r
        WHERE p.oid = 'guidance_evidence.sample_share()'::regprocedure
          AND r.oid = a.grantee AND r.oid <> p.proowner
    LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION guidance_evidence.sample_share() FROM %I', recipient);
    END LOOP;
END $$;
COMMIT;
