BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = pg_catalog, pg_temp;

-- Ephemeral replay protection for one already verified first-hop envelope.
-- Never store the signed header, message digest, request path or identity.
CREATE TABLE review_admission.ingress (
    nonce uuid PRIMARY KEY,
    expires_at timestamptz NOT NULL
);
ALTER TABLE review_admission.ingress ENABLE ROW LEVEL SECURITY;
CREATE INDEX review_ingress_expiry ON review_admission.ingress (expires_at);

CREATE FUNCTION review_admission.claim_ingress(expected text, token text, issued bigint) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp SET row_security = off AS $$
DECLARE
    issued_at timestamptz;
BEGIN
    PERFORM review_admission.authorize('estio_review_app', 'review_admission.claim_ingress(text,text,bigint)');
    IF NOT EXISTS (
        SELECT FROM pg_class c JOIN pg_roles o ON o.oid = c.relowner
        WHERE c.oid = 'review_admission.ingress'::regclass AND o.rolname = current_user
          AND c.relrowsecurity AND NOT EXISTS (SELECT FROM pg_policy WHERE polrelid = c.oid)
          AND NOT EXISTS (SELECT FROM aclexplode(c.relacl) WHERE grantee <> o.oid)
          AND NOT EXISTS (SELECT FROM pg_attribute a, aclexplode(a.attacl) x
                          WHERE a.attrelid = c.oid AND x.grantee <> o.oid)
    ) THEN
        RAISE EXCEPTION 'Admission unavailable' USING ERRCODE = '42501';
    END IF;
    IF expected IS NULL OR token IS NULL OR token !~ '^[0-9a-f]{32}$' OR issued IS NULL
       OR (review_admission.sample(true)->>'generation') IS DISTINCT FROM expected THEN
        RETURN false;
    END IF;
    issued_at := to_timestamp(issued / 1000.0);
    IF issued_at NOT BETWEEN clock_timestamp() - interval '15 seconds' AND clock_timestamp() + interval '1 second' THEN
        RETURN false;
    END IF;
    -- Bound work on the first request after a pause. Never wait for another
    -- cleanup. Expiry includes a margin beyond the last valid request time.
    DELETE FROM review_admission.ingress WHERE nonce IN (
        SELECT nonce FROM review_admission.ingress WHERE expires_at < statement_timestamp()
        ORDER BY expires_at LIMIT 32 FOR UPDATE SKIP LOCKED
    );
    INSERT INTO review_admission.ingress VALUES (token::uuid, issued_at + interval '1 minute')
        ON CONFLICT DO NOTHING;
    RETURN FOUND AND issued_at BETWEEN clock_timestamp() - interval '15 seconds' AND clock_timestamp() + interval '1 second';
END $$;

-- Remove broad default privileges. Deployment grants one operation separately.
REVOKE ALL ON review_admission.ingress FROM PUBLIC;
REVOKE ALL ON FUNCTION review_admission.claim_ingress(text,text,bigint) FROM PUBLIC;
DO $$
DECLARE
    recipient name;
BEGIN
    FOR recipient IN
        SELECT rolname FROM pg_roles WHERE rolname <> current_user AND oid IN (
            SELECT grantee FROM pg_class c, aclexplode(c.relacl) WHERE c.oid = 'review_admission.ingress'::regclass
            UNION SELECT grantee FROM pg_proc p, aclexplode(p.proacl)
                  WHERE p.oid = 'review_admission.claim_ingress(text,text,bigint)'::regprocedure
        )
    LOOP
        EXECUTE format('REVOKE ALL ON review_admission.ingress FROM %I', recipient);
        EXECUTE format('REVOKE ALL ON FUNCTION review_admission.claim_ingress(text,text,bigint) FROM %I', recipient);
    END LOOP;
END $$;
COMMIT;
