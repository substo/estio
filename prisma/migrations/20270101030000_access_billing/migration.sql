BEGIN;

-- Local simulations only. No payment credentials, external callbacks or access grants.
CREATE TABLE billing_sandbox (
    realm "AuthRealm" PRIMARY KEY,
    enabled boolean NOT NULL DEFAULT false,
    version integer NOT NULL DEFAULT 0
);
INSERT INTO billing_sandbox (realm) VALUES ('estio'), ('substo');

-- Replace offers by retiring and adding a plan. Existing terms stay attached to history.
CREATE TABLE billing_plan (
    realm "AuthRealm" REFERENCES billing_sandbox,
    id uuid DEFAULT gen_random_uuid(),
    name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
    amount numeric(16,4) NOT NULL CHECK (amount >= 0 AND amount <> 'NaN'),
    currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
    period_days integer NOT NULL CHECK (period_days BETWEEN 1 AND 36500),
    trial_days integer NOT NULL CHECK (trial_days BETWEEN 0 AND 36500),
    offered boolean NOT NULL DEFAULT false,
    created timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (realm,id)
);

CREATE TABLE billing_setting_change (
    realm "AuthRealm" REFERENCES billing_sandbox,
    version integer,
    actor text NOT NULL,
    kind text NOT NULL CHECK (kind IN ('enable','disable','create','offer','hide')),
    plan uuid,
    created timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (realm, version),
    FOREIGN KEY (realm,plan) REFERENCES billing_plan
);

-- The latest revision is the subscription. Keep the receipt and state atomic.
CREATE UNIQUE INDEX billing_location_realm ON "Location" ("authRealm", id);
CREATE TABLE billing_event (
    realm "AuthRealm" NOT NULL,
    location_id text NOT NULL,
    revision integer NOT NULL CHECK (revision > 0),
    request_id uuid NOT NULL UNIQUE,
    actor text NOT NULL,
    settings_version integer NOT NULL,
    plan uuid NOT NULL,
    kind text NOT NULL CHECK (kind IN ('trial','subscribe','convert','renew','decline','cancel')),
    state text NOT NULL CHECK (state IN ('trialing','active','past_due','cancelled')),
    ends_at timestamptz NOT NULL,
    created timestamptz NOT NULL,
    PRIMARY KEY (realm, location_id, revision),
    FOREIGN KEY (realm,location_id) REFERENCES "Location" ("authRealm",id) ON DELETE CASCADE,
    FOREIGN KEY (realm,plan) REFERENCES billing_plan
);
CREATE UNIQUE INDEX billing_trial_once ON billing_event (realm,location_id) WHERE kind='trial';
CREATE INDEX billing_recent ON billing_event (realm,created DESC);
COMMIT;
