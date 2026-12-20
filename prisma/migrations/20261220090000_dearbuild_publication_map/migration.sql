BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = pg_catalog, pg_temp;

-- Historical evidence has a different lifetime from the release gate and
-- mutable Product. No foreign keys into either, no inferred rows or grants.
CREATE SCHEMA publication_history;
CREATE TABLE publication_history.observation (
    project text NOT NULL CHECK (project = 'estio-pilot'),
    observation_id uuid NOT NULL CHECK (observation_id::text ~ '^.{14}4...-[89ab]'),
    key_id text NOT NULL CHECK (key_id COLLATE "C" ~ '^[A-Za-z0-9_-]{1,48}$'),
    body text NOT NULL CHECK (octet_length(body) <= 16777216 AND body IS JSON OBJECT WITH UNIQUE KEYS),
    seal text NOT NULL CHECK (seal COLLATE "C" ~ '^[0-9a-f]{64}$'),
    PRIMARY KEY (project, observation_id)
);
ALTER TABLE publication_history.observation ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON publication_history.observation
    FOR EACH STATEMENT EXECUTE FUNCTION public.build_reject_review_note_mutation();

-- Remove named default grants too. An isolated fixture supplies its own
-- SELECT/INSERT policies. No ordinary application role gets access here.
REVOKE ALL ON SCHEMA publication_history FROM PUBLIC;
REVOKE ALL ON publication_history.observation FROM PUBLIC;
DO $$
DECLARE
    recipient name;
BEGIN
    FOR recipient IN
        SELECT rolname FROM pg_roles WHERE oid IN (
            SELECT grantee FROM pg_namespace n, aclexplode(n.nspacl)
                WHERE n.oid = 'publication_history'::regnamespace AND grantee <> n.nspowner
            UNION
            SELECT grantee FROM pg_class t, aclexplode(t.relacl)
                WHERE t.oid = 'publication_history.observation'::regclass AND grantee <> t.relowner
        )
    LOOP
        EXECUTE format('REVOKE ALL ON SCHEMA publication_history FROM %I', recipient);
        EXECUTE format('REVOKE ALL ON publication_history.observation FROM %I', recipient);
    END LOOP;
END $$;
COMMIT;
