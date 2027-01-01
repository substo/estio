BEGIN;
ALTER TABLE access_request ADD COLUMN opened_at timestamptz,
  ADD COLUMN first_result_at timestamptz, ADD COLUMN returned_at timestamptz,
  ADD COLUMN applied_at timestamptz;
CREATE TABLE access_verification_daily (
 realm text REFERENCES access_policy, day date NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')::date,
 starts int NOT NULL DEFAULT 1, verified int NOT NULL DEFAULT 0, PRIMARY KEY(realm,day)
);
CREATE TABLE access_launch (
 realm text PRIMARY KEY REFERENCES access_policy,
 automatic boolean NOT NULL DEFAULT false, marketing boolean NOT NULL DEFAULT false,
 rewards boolean NOT NULL DEFAULT false, revision int NOT NULL DEFAULT 1,
 changed_by text, changed_at timestamptz
);
INSERT INTO access_launch(realm) SELECT realm FROM access_policy;
CREATE TABLE access_marketing (
 request uuid PRIMARY KEY REFERENCES access_request ON DELETE CASCADE,
 consented_at timestamptz NOT NULL DEFAULT now(), consent_version text NOT NULL,
 stopped_at timestamptz, token uuid NOT NULL UNIQUE DEFAULT gen_random_uuid()
);
-- Sandbox has no transport. Keep a single preview for each stage.
CREATE TABLE access_marketing_preview (
 request uuid REFERENCES access_marketing ON DELETE CASCADE,
 stage text CHECK(stage IN ('welcome','next_step')), created timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(request,stage)
);
CREATE TABLE access_partner (
 request uuid PRIMARY KEY REFERENCES access_request ON DELETE CASCADE,
 code text UNIQUE NOT NULL DEFAULT replace(gen_random_uuid()::text,'-','')
);
CREATE TABLE access_reward (
 request uuid PRIMARY KEY REFERENCES access_request ON DELETE CASCADE,
 sponsor uuid NOT NULL REFERENCES access_partner ON DELETE CASCADE,
 qualified_at timestamptz, CHECK(sponsor<>request)
);
CREATE INDEX access_approvals ON access_request(realm,intent,approved_at);
CREATE INDEX access_open_failures ON access_delivery(event) WHERE failed_at IS NOT NULL AND suppressed IS NULL AND sent IS NULL;
COMMIT;
