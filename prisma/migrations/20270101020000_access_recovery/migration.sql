BEGIN;
-- Each form owns its code. Checking status must not replace a pending application code.
ALTER TABLE access_challenge ADD COLUMN purpose text NOT NULL DEFAULT 'apply',
  DROP CONSTRAINT access_challenge_pkey,
  ADD PRIMARY KEY (realm,email,purpose);
-- A verified browser gets a single, short-lived action for one version of a decision.
CREATE TABLE access_proof (
  digest text PRIMARY KEY,
  request uuid NOT NULL REFERENCES access_request ON DELETE CASCADE,
  version int NOT NULL,
  action text NOT NULL CHECK (action IN ('answer','resend')),
  expires timestamptz NOT NULL DEFAULT now() + interval '15 minutes'
);
CREATE INDEX access_proof_expiry ON access_proof(expires);
-- An invitation resend is a delivery event, never a new approval.
ALTER TABLE access_event ADD COLUMN request_version int;
ALTER TABLE access_delivery ADD COLUMN suppressed timestamptz, ADD COLUMN failed_at timestamptz;
CREATE INDEX access_due ON access_delivery(due) WHERE sent IS NULL AND suppressed IS NULL;
COMMIT;
