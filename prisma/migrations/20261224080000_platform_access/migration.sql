BEGIN;
CREATE TABLE access_policy (
 realm text PRIMARY KEY CHECK(realm IN ('estio','substo')),
 mode text NOT NULL DEFAULT 'approval' CHECK(mode IN ('approval','open','invite','closed')),
 digest text[] NOT NULL DEFAULT '{}'
);
INSERT INTO access_policy(realm) VALUES ('estio'),('substo');
CREATE TABLE access_request (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), realm text NOT NULL REFERENCES access_policy,
 email text NOT NULL, subject text, name text NOT NULL DEFAULT '', details jsonb NOT NULL DEFAULT '{}',
 state text NOT NULL CHECK(state IN ('pending','waitlisted','question','invited','expired','declined','blocked','active','suspended','revoked')),
 verified boolean NOT NULL DEFAULT false, expires timestamptz, invitation text,
 created timestamptz NOT NULL DEFAULT now(), changed timestamptz NOT NULL DEFAULT now(),
 version int NOT NULL DEFAULT 1, UNIQUE(realm,email), UNIQUE(realm,subject)
);
-- Snapshot existing business identities once. Future User inserts cannot grant access.
INSERT INTO access_request(realm,email,subject,name,state,created)
 SELECT "authRealm"::text,lower(trim(email)),"clerkId",coalesce(name,concat_ws(' ',"firstName","lastName")),'active',"createdAt"
 FROM "User" WHERE "clerkId" IS NOT NULL AND "authRealm"::text IN ('estio','substo');
CREATE TABLE access_event (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), request uuid REFERENCES access_request,
 realm text NOT NULL REFERENCES access_policy, kind text NOT NULL, actor text,
 body text NOT NULL DEFAULT '', created timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX access_history ON access_event(request,created);
CREATE TABLE access_delivery (
 event uuid REFERENCES access_event, audience text NOT NULL, due timestamptz NOT NULL DEFAULT now(),
 attempts int NOT NULL DEFAULT 0, sent timestamptz, PRIMARY KEY(event,audience)
);
CREATE INDEX access_pending ON access_delivery(due) WHERE sent IS NULL;
CREATE TABLE access_challenge (
 realm text REFERENCES access_policy,email text, digest text NOT NULL, created timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(realm,email)
);
CREATE TABLE access_rate (key text PRIMARY KEY, attempts integer NOT NULL, until_at timestamptz NOT NULL);
COMMIT;
