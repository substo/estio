BEGIN;
-- Existing entries deliberately have no inferred owner or team grant.
ALTER TABLE access_request
  ADD COLUMN intent text CHECK (intent IN ('owner','team')),
  ADD COLUMN location_id text,
  ADD COLUMN approved_at timestamptz,
  ADD COLUMN team_id text,
  ADD COLUMN team_role text CHECK (team_role IN ('ADMIN','MEMBER')),
  ADD COLUMN team_revision text,
  ADD COLUMN team_direct boolean NOT NULL DEFAULT false;

CREATE UNIQUE INDEX access_setup_failure ON access_event(request)
  WHERE kind='setup_failed' AND request IS NOT NULL;
CREATE UNIQUE INDEX access_unlinked_setup_failure ON access_event(realm,actor)
  WHERE kind='setup_failed' AND request IS NULL;
COMMIT;
