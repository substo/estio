BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = pg_catalog, pg_temp;

-- Outside the application schemas. No backfill, login, runtime grant or policy.
CREATE SCHEMA guidance_evidence;
CREATE TABLE guidance_evidence.original (
    project text NOT NULL CHECK (project = 'estio-pilot'),
    consent uuid NOT NULL,
    submission uuid NOT NULL CHECK (submission::text ~ '^.{14}4...-[89ab]'),
    name text NOT NULL CHECK (length(name) BETWEEN 1 AND 4000),
    purpose text NOT NULL CHECK (length(purpose) BETWEEN 1 AND 4000),
    app text NOT NULL CHECK (app IN ('estio','both')),
    comparison text NOT NULL CHECK (comparison COLLATE "C" ~ '^[0-9a-f]{64}$'),
    key_id text NOT NULL CHECK (key_id COLLATE "C" ~ '^[A-Za-z0-9_-]{1,48}$'),
    seal text NOT NULL CHECK (seal COLLATE "C" ~ '^[0-9a-f]{64}$'),
    PRIMARY KEY (project, consent),
    FOREIGN KEY (project, consent) REFERENCES public."BuildReviewGuidanceConsent" ("projectId","consentId")
);

-- No locks or foreign keys back to the open decision transaction. Keep a
-- consumed attempt even if the decision aborts. Never store an approval body.
CREATE TABLE guidance_evidence.issuance (
    event uuid PRIMARY KEY CHECK (event::text ~ '^.{14}4...-[89ab]'),
    issued_at timestamptz(3) NOT NULL CHECK (isfinite(issued_at)),
    key_id text NOT NULL CHECK (key_id COLLATE "C" ~ '^[A-Za-z0-9_-]{1,48}$'),
    fresh text NOT NULL CHECK (fresh COLLATE "C" ~ '^[0-9a-f]{64}$'),
    seal text NOT NULL CHECK (seal COLLATE "C" ~ '^[0-9a-f]{64}$')
);
CREATE TABLE guidance_evidence.claim (
    event uuid PRIMARY KEY REFERENCES guidance_evidence.issuance (event),
    seal text NOT NULL CHECK (seal COLLATE "C" ~ '^[0-9a-f]{64}$')
);

DO $$
DECLARE
    tab text;
    recipient name;
BEGIN
    FOREACH tab IN ARRAY ARRAY['original','issuance','claim'] LOOP
        EXECUTE format('ALTER TABLE guidance_evidence.%I ENABLE ROW LEVEL SECURITY', tab);
        EXECUTE format('CREATE TRIGGER immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON guidance_evidence.%I
            FOR EACH STATEMENT EXECUTE FUNCTION public.build_reject_review_note_mutation()', tab);
    END LOOP;
    REVOKE ALL ON SCHEMA guidance_evidence FROM PUBLIC;
    REVOKE ALL ON ALL TABLES IN SCHEMA guidance_evidence FROM PUBLIC;
    FOR recipient IN
        SELECT r.rolname FROM pg_roles r WHERE r.oid IN (
            SELECT a.grantee FROM pg_namespace n, aclexplode(n.nspacl) a
                WHERE n.oid = 'guidance_evidence'::regnamespace AND a.grantee <> n.nspowner
            UNION
            SELECT a.grantee FROM pg_class t, aclexplode(t.relacl) a
                WHERE t.relnamespace = 'guidance_evidence'::regnamespace AND a.grantee <> t.relowner
        )
    LOOP
        EXECUTE format('REVOKE ALL ON SCHEMA guidance_evidence FROM %I', recipient);
        EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA guidance_evidence FROM %I', recipient);
    END LOOP;
END $$;
COMMIT;
