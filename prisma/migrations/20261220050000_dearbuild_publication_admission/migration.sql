BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = pg_catalog, pg_temp;

-- Ephemeral deployment state. The public/studio restore deliberately omits it.
CREATE SCHEMA review_admission;
CREATE TABLE review_admission.gate (
    singleton boolean PRIMARY KEY CHECK (singleton),
    challenge uuid,
    generation uuid,
    serving jsonb,
    started timestamptz NOT NULL DEFAULT pg_postmaster_start_time(),
    database_id oid NOT NULL,
    changed xid8 NOT NULL DEFAULT pg_current_xact_id(),
    CHECK ((generation IS NULL) = (serving IS NULL)),
    CHECK (generation IS NULL OR challenge IS NULL)
);
ALTER TABLE review_admission.gate ENABLE ROW LEVEL SECURITY;
INSERT INTO review_admission.gate (singleton, database_id)
SELECT true, oid FROM pg_database WHERE datname = current_database();

-- The two logins must authenticate directly. No SET ROLE, inherited grants,
-- database owners, PUBLIC execute (including ACL-free restores) or shared writers.
CREATE FUNCTION review_admission.authorize(login name, operation regprocedure) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    IF session_user <> login OR current_setting('role') <> 'none'
       OR current_setting('transaction_isolation') <> 'read committed'
       OR NOT EXISTS (
        SELECT FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        JOIN pg_roles o ON o.oid = p.proowner
        JOIN pg_roles u ON u.rolname = session_user
        JOIN pg_class g ON g.oid = 'review_admission.gate'::regclass
        WHERE p.oid = operation AND p.prosecdef AND o.rolname = current_user
          AND g.relowner = o.oid AND n.nspowner = o.oid
          AND NOT (o.rolcanlogin OR o.rolsuper OR o.rolbypassrls OR o.rolcreaterole OR o.rolreplication)
          AND u.rolcanlogin AND NOT (u.rolsuper OR u.rolbypassrls OR u.rolcreaterole OR u.rolcreatedb OR u.rolreplication)
          AND NOT EXISTS (SELECT FROM pg_database WHERE datname = current_database() AND datdba = u.oid)
          AND NOT EXISTS (SELECT FROM pg_auth_members WHERE roleid IN (o.oid, u.oid) OR member IN (o.oid, u.oid))
          AND NOT has_schema_privilege(u.oid, n.oid, 'CREATE')
          AND has_schema_privilege(u.oid, n.oid, 'USAGE')
          AND g.relrowsecurity AND NOT EXISTS (SELECT FROM pg_policy WHERE polrelid = g.oid)
          AND NOT EXISTS (SELECT FROM aclexplode(g.relacl) WHERE grantee <> o.oid)
          AND NOT EXISTS (SELECT FROM pg_attribute a, aclexplode(a.attacl) x
                          WHERE a.attrelid = g.oid AND x.grantee <> o.oid)
          AND EXISTS (SELECT FROM aclexplode(p.proacl) WHERE grantee = u.oid AND NOT is_grantable)
          AND NOT EXISTS (SELECT FROM aclexplode(p.proacl) WHERE grantee NOT IN (u.oid, o.oid))
    ) THEN
        RAISE EXCEPTION 'Admission unavailable' USING ERRCODE = '42501';
    END IF;
END $$;

-- A new close supersedes even a previous interrupted close. Never disclose
-- the challenge through the application function.
CREATE FUNCTION review_admission.close_gate() RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp SET row_security = off AS $$
DECLARE
    ticket uuid;
BEGIN
    PERFORM 1 FROM review_admission.gate WHERE singleton FOR UPDATE;
    PERFORM review_admission.authorize('estio_review_operator', 'review_admission.close_gate()');
    UPDATE review_admission.gate SET challenge = gen_random_uuid(), generation = NULL, serving = NULL,
        started = pg_postmaster_start_time(), changed = pg_current_xact_id(),
        database_id = (SELECT oid FROM pg_database WHERE datname = current_database())
    WHERE singleton RETURNING challenge INTO STRICT ticket;
    RETURN ticket;
END $$;

-- Only the deployment operator can attest the post-soak observations. Preserve
-- the original UTC text. A cast checks calendar validity without storing a Date.
CREATE FUNCTION review_admission.open_gate(ticket uuid, evidence text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp SET row_security = off AS $$
DECLARE
    e jsonb;
    p jsonb;
    stamp text;
BEGIN
    PERFORM 1 FROM review_admission.gate WHERE singleton FOR UPDATE;
    PERFORM review_admission.authorize('estio_review_operator', 'review_admission.open_gate(uuid,text)');
    IF octet_length(evidence) > 2048 OR evidence IS NOT JSON OBJECT WITH UNIQUE KEYS THEN
        RAISE EXCEPTION 'Invalid publication';
    END IF;
    e := evidence::jsonb;
    p := e->'published';
    stamp := p->>'at';
    IF (p = jsonb_build_object('revision', p->>'revision', 'buildId', p->>'buildId',
                'fingerprint', p->>'fingerprint', 'slot', p->>'slot', 'at', stamp)
        AND (p->>'revision') COLLATE "C" ~ '^[0-9a-f]{40}$'
        AND (p->>'buildId') COLLATE "C" ~ '^[A-Za-z0-9_-]{1,128}$'
        AND (p->>'fingerprint') COLLATE "C" ~ '^[0-9a-f]{64}$'
        AND (p->>'slot') IN ('blue', 'green')
        AND stamp COLLATE "C" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]([.][0-9]{6})?[+]00:00$'
        AND isfinite(stamp::timestamptz)
        AND e = jsonb_build_object('published', p, 'marker', p->>'revision', 'uncached', p,
                'activePort', CASE p->>'slot' WHEN 'blue' THEN 3001 ELSE 3002 END)) IS NOT TRUE THEN
        RAISE EXCEPTION 'Invalid publication';
    END IF;
    UPDATE review_admission.gate SET challenge = NULL, generation = gen_random_uuid(),
        serving = p, changed = pg_current_xact_id()
    WHERE singleton AND challenge = ticket AND generation IS NULL
      AND started = pg_postmaster_start_time() AND changed <> pg_current_xact_id()
      AND xmin = changed::xid AND database_id = (SELECT oid FROM pg_database WHERE datname = current_database());
    IF NOT FOUND THEN RAISE EXCEPTION 'Close required'; END IF;
END $$;

CREATE FUNCTION review_admission.sample(hold boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp SET row_security = off AS $$
DECLARE
    result jsonb;
BEGIN
    IF hold THEN
        PERFORM 1 FROM review_admission.gate WHERE singleton FOR SHARE;
        IF NOT FOUND THEN RETURN NULL; END IF;
    END IF;
    PERFORM review_admission.authorize('estio_review_app', 'review_admission.sample(boolean)');
    -- Fresh snapshot after waits. Never return an imported row or a previous boot.
    SELECT jsonb_build_object('open', true, 'generation', replace(generation::text, '-', ''), 'serving', serving)
    INTO result FROM review_admission.gate
    WHERE singleton AND generation IS NOT NULL AND started = pg_postmaster_start_time()
      AND xmin = changed::xid AND database_id = (SELECT oid FROM pg_database WHERE datname = current_database());
    RETURN result;
END $$;

-- Strip PUBLIC and any named global defaults before commit. No runtime grants.
REVOKE ALL ON SCHEMA review_admission FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA review_admission FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA review_admission FROM PUBLIC;
DO $$
DECLARE
    recipient name;
BEGIN
    FOR recipient IN
        SELECT rolname FROM pg_roles WHERE rolname <> current_user AND oid IN (
            SELECT grantee FROM pg_namespace n, aclexplode(n.nspacl) WHERE n.nspname = 'review_admission'
            UNION SELECT grantee FROM pg_class c, aclexplode(c.relacl) WHERE c.oid = 'review_admission.gate'::regclass
            UNION SELECT grantee FROM pg_proc p, aclexplode(p.proacl) WHERE p.pronamespace = 'review_admission'::regnamespace
        )
    LOOP
        EXECUTE format('REVOKE ALL ON SCHEMA review_admission FROM %I', recipient);
        EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA review_admission FROM %I', recipient);
        EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA review_admission FROM %I', recipient);
    END LOOP;
END $$;
COMMIT;
