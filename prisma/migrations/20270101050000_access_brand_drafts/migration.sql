-- One private working copy per business. No profile, settings or published data changes.
CREATE TABLE access_brand_draft (
  location_id text PRIMARY KEY REFERENCES "Location"(id) ON DELETE CASCADE,
  realm text NOT NULL CHECK (realm IN ('estio', 'substo')),
  version integer NOT NULL CHECK (version > 0),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  updated_at timestamptz NOT NULL DEFAULT now()
);
