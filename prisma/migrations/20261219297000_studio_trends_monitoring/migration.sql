-- Studio Trends phase 3 (T2): monitors, consents, runs, cursors, budgets, observations, observation plan, YouTube WebSub, retention.
-- Purely additive. The only studio_jobs rows these functions create, cancel or read are of kind 'studio.trends_monitor' (payload: ids only,
-- no AI route). Nothing here calls a provider or writes studio_records or any other job kind.
--
-- Error codes
--   22023 malformed input              42501 not a member / not an admin / authority lost (message says which)
--   55000 trends_disabled, monitor in the wrong state, connection not usable at start/resume
--   40001 version conflict (DETAIL holds the current state) and, for the worker fence, lease_lost
--   23505 monitor_exists               P0002 monitor / run not found
--   TR001 consent_changed (consent or connection version differs from the run's)
--   TR002 budget_exhausted
-- Fences (begin_run / commit_page): lease_lost 40001, authority_lost 42501, consent_changed TR001, budget_exhausted TR002, trends_disabled 55000.
BEGIN;

-- ---- Preferences: Location defaults for new monitors ---------------------------------------------------------------------------

CREATE FUNCTION studio.studio_trends_text_list_ok(p_list text[], p_max integer, p_len integer) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT p_list IS NOT NULL AND cardinality(p_list) <= p_max AND array_position(p_list, NULL) IS NULL
    AND NOT EXISTS (SELECT 1 FROM unnest(p_list) x WHERE char_length(x) NOT BETWEEN 1 AND p_len OR x ~ '[[:cntrl:]]')
$$;

ALTER TABLE studio.studio_trends_settings
  ADD COLUMN languages text[] NOT NULL DEFAULT '{}' CHECK (studio.studio_trends_text_list_ok(languages, 10, 12)),
  ADD COLUMN markets text[] NOT NULL DEFAULT '{}' CHECK (studio.studio_trends_text_list_ok(markets, 20, 80)),
  ADD COLUMN topics text[] NOT NULL DEFAULT '{}' CHECK (studio.studio_trends_text_list_ok(topics, 20, 80));

-- ---- Monitors ----------------------------------------------------------------------------------------------------------------

CREATE TABLE studio.studio_trends_monitors (
  location_id text NOT NULL REFERENCES public."Location"(id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  app text NOT NULL CHECK (app IN ('estio','substo')),
  channel_record_id uuid NOT NULL,
  platform text NOT NULL CHECK (platform IN ('instagram','tiktok','facebook','youtube')),
  account_type text NOT NULL CHECK (account_type IN ('instagram_professional','facebook_page','tiktok_user','youtube_channel')),
  scope text NOT NULL CHECK (scope IN ('own_account','rival_public')),
  external_account_id text NOT NULL CHECK (char_length(external_account_id) BETWEEN 1 AND 128 AND external_account_id ~ '^[A-Za-z0-9._-]+$'),
  connection_id text CHECK (connection_id IS NULL OR char_length(connection_id) BETWEEN 5 AND 255),
  route text NOT NULL DEFAULT 'api_hosted' CHECK (route = 'api_hosted'),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','paused','revoked')),
  status_reason text CHECK (status_reason IS NULL OR status_reason ~ '^[a-z][a-z0-9_]{0,63}$'),
  consent_version bigint NOT NULL DEFAULT 0 CHECK (consent_version >= 0),
  fields text[] NOT NULL DEFAULT '{}' CHECK (cardinality(fields) <= 40 AND array_position(fields, NULL) IS NULL),
  languages text[] NOT NULL DEFAULT '{}' CHECK (studio.studio_trends_text_list_ok(languages, 10, 12)),
  markets text[] NOT NULL DEFAULT '{}' CHECK (studio.studio_trends_text_list_ok(markets, 20, 80)),
  topics text[] NOT NULL DEFAULT '{}' CHECK (studio.studio_trends_text_list_ok(topics, 20, 80)),
  cadence_minutes integer NOT NULL DEFAULT 60 CHECK (cadence_minutes BETWEEN 60 AND 1440),
  daily_call_budget integer NOT NULL DEFAULT 100 CHECK (daily_call_budget BETWEEN 1 AND 10000),
  next_run_at timestamptz,
  idle_streak integer NOT NULL DEFAULT 0 CHECK (idle_streak >= 0),
  failure_streak integer NOT NULL DEFAULT 0 CHECK (failure_streak >= 0),
  backoff_until timestamptz,
  -- A budget skip holds the monitor out of claims until the next UTC day. Not a consent or pause state.
  budget_hold_until timestamptz,
  last_success_at timestamptz,
  last_error_code text CHECK (last_error_code IS NULL OR last_error_code ~ '^[a-z][a-z0-9_]{0,63}$'),
  last_error_at timestamptz,
  started_by text CHECK (started_by IS NULL OR btrim(started_by) <> ''),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by text NOT NULL CHECK (btrim(created_by) <> ''),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (location_id, id),
  FOREIGN KEY (location_id, channel_record_id) REFERENCES studio.studio_records (location_id, id) ON DELETE CASCADE,
  CHECK ((platform = 'instagram' AND account_type = 'instagram_professional') OR (platform = 'facebook' AND account_type = 'facebook_page')
    OR (platform = 'tiktok' AND account_type = 'tiktok_user') OR (platform = 'youtube' AND account_type = 'youtube_channel')),
  CHECK (status NOT IN ('active','paused') OR (consent_version > 0 AND started_by IS NOT NULL)),
  CHECK (status <> 'active' OR next_run_at IS NOT NULL)
);
CREATE UNIQUE INDEX studio_trends_monitors_account_idx
  ON studio.studio_trends_monitors (location_id, platform, scope, external_account_id) WHERE status <> 'revoked';
CREATE INDEX studio_trends_monitors_due_idx ON studio.studio_trends_monitors (status, next_run_at, location_id, id) WHERE status = 'active';
CREATE INDEX studio_trends_monitors_connection_idx ON studio.studio_trends_monitors (app, connection_id)
  WHERE connection_id IS NOT NULL AND status IN ('draft','active','paused');
CREATE INDEX studio_trends_monitors_channel_idx ON studio.studio_trends_monitors (location_id, channel_record_id);

-- Consent versions are append-only. Only the revocation columns may be set, once.
CREATE TABLE studio.studio_trends_monitor_consents (
  location_id text NOT NULL,
  monitor_id uuid NOT NULL,
  version bigint NOT NULL CHECK (version > 0),
  granted_by text NOT NULL CHECK (btrim(granted_by) <> ''),
  granted_at timestamptz NOT NULL DEFAULT now(),
  connection_id text,
  connection_version uuid,
  evidence_ids text[] NOT NULL CHECK (cardinality(evidence_ids) BETWEEN 1 AND 20 AND array_position(evidence_ids, NULL) IS NULL),
  fields text[] NOT NULL CHECK (cardinality(fields) BETWEEN 1 AND 40 AND array_position(fields, NULL) IS NULL),
  operations text[] NOT NULL CHECK (cardinality(operations) BETWEEN 1 AND 20 AND array_position(operations, NULL) IS NULL),
  route text NOT NULL CHECK (route = 'api_hosted'),
  daily_call_budget integer NOT NULL CHECK (daily_call_budget BETWEEN 1 AND 10000),
  revoked_at timestamptz,
  revoked_by text,
  PRIMARY KEY (location_id, monitor_id, version),
  FOREIGN KEY (location_id, monitor_id) REFERENCES studio.studio_trends_monitors (location_id, id) ON DELETE CASCADE,
  CHECK ((connection_id IS NULL) = (connection_version IS NULL)),
  CHECK ((revoked_at IS NULL) = (revoked_by IS NULL))
);

CREATE FUNCTION studio.studio_trends_consents_append_only() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF old.revoked_at IS NOT NULL
    OR (new.location_id, new.monitor_id, new.version, new.granted_by, new.granted_at, new.connection_id, new.connection_version,
        new.evidence_ids, new.fields, new.operations, new.route, new.daily_call_budget)
       IS DISTINCT FROM
       (old.location_id, old.monitor_id, old.version, old.granted_by, old.granted_at, old.connection_id, old.connection_version,
        old.evidence_ids, old.fields, old.operations, old.route, old.daily_call_budget) THEN
    RAISE EXCEPTION 'Trends consent versions are append-only' USING ERRCODE='55000';
  END IF;
  RETURN new;
END $$;
CREATE TRIGGER studio_trends_consents_append_only BEFORE UPDATE ON studio.studio_trends_monitor_consents
  FOR EACH ROW EXECUTE FUNCTION studio.studio_trends_consents_append_only();

CREATE TABLE studio.studio_trends_monitor_cursors (
  location_id text NOT NULL,
  monitor_id uuid NOT NULL,
  cursor text CHECK (cursor IS NULL OR (char_length(cursor) <= 4096 AND cursor !~ '[[:cntrl:]]')),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (location_id, monitor_id),
  FOREIGN KEY (location_id, monitor_id) REFERENCES studio.studio_trends_monitors (location_id, id) ON DELETE CASCADE
);

CREATE TABLE studio.studio_trends_monitor_runs (
  location_id text NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  monitor_id uuid NOT NULL,
  job_id uuid REFERENCES studio.studio_jobs (id) ON DELETE SET NULL,
  mode text NOT NULL CHECK (mode IN ('discover','observe')),
  cursor_in text,
  cursor_out text,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','committed','failed','cancelled')),
  consent_version bigint NOT NULL CHECK (consent_version > 0),
  connection_id text,
  connection_version uuid,
  -- The reserved budget keys and caps, with the Pacific date on the shared YouTube project row.
  budget_day date NOT NULL,
  budget_keys jsonb NOT NULL CHECK (jsonb_typeof(budget_keys) = 'array'),
  reserved_units integer NOT NULL CHECK (reserved_units >= 0),
  calls_used integer NOT NULL DEFAULT 0 CHECK (calls_used >= 0),
  posts_seen integer NOT NULL DEFAULT 0,
  observations_written integer NOT NULL DEFAULT 0,
  error_code text CHECK (error_code IS NULL OR error_code ~ '^[a-z][a-z0-9_]{0,63}$'),
  meta jsonb CHECK (meta IS NULL OR (jsonb_typeof(meta) = 'object' AND octet_length(meta::text) <= 8192)),
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz,
  PRIMARY KEY (location_id, id),
  FOREIGN KEY (location_id, monitor_id) REFERENCES studio.studio_trends_monitors (location_id, id) ON DELETE CASCADE,
  CHECK ((connection_id IS NULL) = (connection_version IS NULL))
);
CREATE UNIQUE INDEX studio_trends_runs_active_idx ON studio.studio_trends_monitor_runs (location_id, monitor_id) WHERE status IN ('queued','running');
CREATE UNIQUE INDEX studio_trends_runs_job_idx ON studio.studio_trends_monitor_runs (job_id) WHERE job_id IS NOT NULL;
CREATE INDEX studio_trends_runs_monitor_idx ON studio.studio_trends_monitor_runs (location_id, monitor_id, created_at DESC);
CREATE INDEX studio_trends_runs_finished_idx ON studio.studio_trends_monitor_runs (finished_at) WHERE finished_at IS NOT NULL;

CREATE TABLE studio.studio_trends_budget_usage (
  location_id text NOT NULL REFERENCES public."Location"(id) ON DELETE CASCADE,
  day date NOT NULL,
  budget_key text NOT NULL CHECK (char_length(budget_key) BETWEEN 3 AND 300),
  units integer NOT NULL DEFAULT 0 CHECK (units >= 0),
  PRIMARY KEY (location_id, day, budget_key)
);
CREATE INDEX studio_trends_budget_usage_key_idx ON studio.studio_trends_budget_usage (day, budget_key);

-- Provider-wide daily usage of one app, summed over every Location: key `global:<app>:<provider>` (provider google, meta or tiktok). It lives in
-- its own table, with no Location column, so the tenant keys of studio_trends_budget_usage keep their composite (location_id, day, budget_key)
-- primary key and Location foreign key. The YouTube project has a shared Pacific-day key across both apps.
CREATE TABLE studio.studio_trends_app_usage (
  day date NOT NULL,
  budget_key text NOT NULL CHECK (budget_key = 'global:youtube_project' OR budget_key ~ '^global:(estio|substo):(google|meta|tiktok)$'),
  units integer NOT NULL DEFAULT 0 CHECK (units >= 0),
  PRIMARY KEY (day, budget_key)
);

-- ---- Contenders and origins: additive widening ---------------------------------------------------------------------------------

DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT con.conname, con.conrelid::regclass::text AS tbl FROM pg_constraint con
    WHERE con.contype = 'c'
      AND ((con.conrelid = 'studio.studio_trends_contenders'::regclass AND pg_get_constraintdef(con.oid) LIKE '%provenance%')
        OR (con.conrelid = 'studio.studio_trends_origins'::regclass AND pg_get_constraintdef(con.oid) LIKE '%origin%'
            AND pg_get_constraintdef(con.oid) NOT LIKE '%request_key%'))
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', c.tbl, c.conname);
  END LOOP;
END $$;

ALTER TABLE studio.studio_trends_contenders
  ADD CONSTRAINT studio_trends_contenders_provenance_check CHECK (provenance IN ('manual_link','scheduled_monitor')),
  ADD COLUMN author_external_id text CHECK (author_external_id IS NULL OR (char_length(author_external_id) BETWEEN 1 AND 255 AND author_external_id !~ '[[:cntrl:]]')),
  ADD COLUMN published_at timestamptz,
  ADD COLUMN display_fields jsonb CHECK (display_fields IS NULL OR (jsonb_typeof(display_fields) = 'object' AND octet_length(display_fields::text) <= 8192)),
  ADD COLUMN display_delete_by timestamptz,
  ADD COLUMN deleted_at_provider timestamptz,
  ADD COLUMN visibility text NOT NULL DEFAULT 'visible' CHECK (visibility IN ('visible','hidden','removed')),
  -- Retention deadline of the data a monitor collected for this contender (latest delete_by of what it stored).
  ADD COLUMN monitor_delete_by timestamptz,
  ADD CONSTRAINT studio_trends_contenders_display_check CHECK (display_fields IS NULL OR display_delete_by IS NOT NULL);
CREATE INDEX studio_trends_contenders_display_idx ON studio.studio_trends_contenders (display_delete_by) WHERE display_fields IS NOT NULL;
CREATE INDEX studio_trends_contenders_monitor_retention_idx ON studio.studio_trends_contenders (monitor_delete_by) WHERE provenance = 'scheduled_monitor';

ALTER TABLE studio.studio_trends_origins
  ALTER COLUMN request_key DROP NOT NULL,
  ADD COLUMN monitor_id uuid,
  ADD CONSTRAINT studio_trends_origins_origin_check CHECK (origin IN ('paste','share','monitor')),
  ADD CONSTRAINT studio_trends_origins_monitor_check CHECK ((origin = 'monitor') = (monitor_id IS NOT NULL) AND (origin = 'monitor' OR request_key IS NOT NULL)),
  ADD CONSTRAINT studio_trends_origins_monitor_fk FOREIGN KEY (location_id, monitor_id) REFERENCES studio.studio_trends_monitors (location_id, id) ON DELETE CASCADE;
CREATE UNIQUE INDEX studio_trends_origins_monitor_idx ON studio.studio_trends_origins (location_id, contender_id, monitor_id) WHERE monitor_id IS NOT NULL;

-- ---- Observations and the observation plan --------------------------------------------------------------------------------------

CREATE TABLE studio.studio_trends_observations (
  location_id text NOT NULL,
  id bigint GENERATED ALWAYS AS IDENTITY,
  contender_id uuid NOT NULL,
  monitor_id uuid NOT NULL,
  run_id uuid,
  metric text NOT NULL CHECK (metric ~ '^[a-z][a-z0-9_]{0,39}$'),
  definition text NOT NULL CHECK (char_length(definition) BETWEEN 1 AND 200 AND definition !~ '[[:cntrl:]]'),
  precision text NOT NULL CHECK (precision IN ('exact','rounded','abbreviated','unknown')),
  state text NOT NULL CHECK (state IN ('observed','hidden','unavailable')),
  -- NULL unless observed: a hidden or unavailable count is unknown, never zero.
  value numeric CHECK (value IS NULL OR value >= 0),
  observed_at timestamptz NOT NULL,
  published_at timestamptz,
  age_seconds bigint CHECK (age_seconds IS NULL OR age_seconds >= 0),
  checkpoint_hours integer CHECK (checkpoint_hours IS NULL OR checkpoint_hours IN (1,3,6,12,24,48,72,168)),
  is_backfill boolean NOT NULL DEFAULT false,
  provenance text NOT NULL DEFAULT 'scheduled_monitor' CHECK (provenance = 'scheduled_monitor'),
  evidence_id text NOT NULL CHECK (char_length(evidence_id) BETWEEN 1 AND 200 AND evidence_id !~ '[[:cntrl:]]'),
  connection_version uuid,
  consent_version bigint NOT NULL CHECK (consent_version > 0),
  delete_by timestamptz NOT NULL,
  PRIMARY KEY (location_id, id),
  FOREIGN KEY (location_id, contender_id) REFERENCES studio.studio_trends_contenders (location_id, id) ON DELETE CASCADE,
  FOREIGN KEY (location_id, monitor_id) REFERENCES studio.studio_trends_monitors (location_id, id) ON DELETE CASCADE,
  FOREIGN KEY (location_id, run_id) REFERENCES studio.studio_trends_monitor_runs (location_id, id) ON DELETE SET NULL (run_id),
  CHECK ((state = 'observed') = (value IS NOT NULL)),
  CHECK (delete_by > observed_at),
  CHECK (checkpoint_hours IS NULL OR age_seconds IS NOT NULL)
);
CREATE UNIQUE INDEX studio_trends_observations_retry_idx ON studio.studio_trends_observations (location_id, run_id, contender_id, metric);
CREATE INDEX studio_trends_observations_series_idx ON studio.studio_trends_observations (location_id, contender_id, metric, observed_at);
CREATE INDEX studio_trends_observations_monitor_idx ON studio.studio_trends_observations (location_id, monitor_id, observed_at);
CREATE INDEX studio_trends_observations_delete_idx ON studio.studio_trends_observations (delete_by);

CREATE TABLE studio.studio_trends_observation_plan (
  location_id text NOT NULL,
  contender_id uuid NOT NULL,
  checkpoint_hours integer NOT NULL CHECK (checkpoint_hours IN (1,3,6,12,24,48,72,168)),
  monitor_id uuid NOT NULL,
  due_at timestamptz NOT NULL,
  -- End of the +15% tolerance. A check still planned after this is missed.
  window_end timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','done','missed','skipped_budget')),
  observation_run_id uuid,
  PRIMARY KEY (location_id, contender_id, checkpoint_hours),
  FOREIGN KEY (location_id, contender_id) REFERENCES studio.studio_trends_contenders (location_id, id) ON DELETE CASCADE,
  FOREIGN KEY (location_id, monitor_id) REFERENCES studio.studio_trends_monitors (location_id, id) ON DELETE CASCADE
);
CREATE INDEX studio_trends_plan_due_idx ON studio.studio_trends_observation_plan (due_at) WHERE status = 'planned';
CREATE INDEX studio_trends_plan_window_idx ON studio.studio_trends_observation_plan (window_end) WHERE status = 'planned';
CREATE INDEX studio_trends_plan_monitor_idx ON studio.studio_trends_observation_plan (location_id, monitor_id, due_at) WHERE status = 'planned';

-- ---- YouTube WebSub ----------------------------------------------------------------------------------------------------------

CREATE TABLE studio.studio_trends_youtube_subscriptions (
  location_id text NOT NULL,
  monitor_id uuid NOT NULL,
  topic_url text NOT NULL CHECK (topic_url ~ '^https://www[.]youtube[.]com/xml/feeds/videos[.]xml[?]channel_id=UC[A-Za-z0-9_-]{22}$'),
  callback_token_hash text NOT NULL UNIQUE CHECK (callback_token_hash ~ '^[0-9a-f]{64}$'),
  secret_cipher jsonb NOT NULL CHECK (studio.studio_trends_valid_cipher(secret_cipher)),
  lease_expires_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','expired','revoked')),
  unsubscribed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (location_id, monitor_id),
  FOREIGN KEY (location_id, monitor_id) REFERENCES studio.studio_trends_monitors (location_id, id) ON DELETE CASCADE
);
CREATE INDEX studio_trends_subscriptions_lease_idx ON studio.studio_trends_youtube_subscriptions (lease_expires_at) WHERE status IN ('pending','active');

CREATE TABLE studio.studio_trends_notifications (
  location_id text NOT NULL,
  monitor_id uuid NOT NULL,
  video_id text NOT NULL CHECK (video_id ~ '^[A-Za-z0-9_-]{11}$'),
  published_or_updated timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  PRIMARY KEY (location_id, monitor_id, video_id, published_or_updated),
  FOREIGN KEY (location_id, monitor_id) REFERENCES studio.studio_trends_monitors (location_id, id) ON DELETE CASCADE
);
CREATE INDEX studio_trends_notifications_pending_idx ON studio.studio_trends_notifications (location_id, monitor_id) WHERE processed_at IS NULL;
CREATE INDEX studio_trends_notifications_received_idx ON studio.studio_trends_notifications (received_at);

REVOKE ALL ON studio.studio_trends_monitors, studio.studio_trends_monitor_consents, studio.studio_trends_monitor_cursors,
  studio.studio_trends_monitor_runs, studio.studio_trends_budget_usage, studio.studio_trends_app_usage, studio.studio_trends_observations, studio.studio_trends_observation_plan,
  studio.studio_trends_youtube_subscriptions, studio.studio_trends_notifications FROM PUBLIC;
-- Portable PostgreSQL: the legacy API roles are revoked only where they exist.
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=r) THEN
      EXECUTE format('REVOKE ALL ON studio.studio_trends_monitors, studio.studio_trends_monitor_consents, studio.studio_trends_monitor_cursors,
        studio.studio_trends_monitor_runs, studio.studio_trends_budget_usage, studio.studio_trends_app_usage, studio.studio_trends_observations, studio.studio_trends_observation_plan,
        studio.studio_trends_youtube_subscriptions, studio.studio_trends_notifications FROM %I', r);
    END IF;
  END LOOP;
END $$;

-- ---- Internal helpers (never granted to service_role) ----------------------------------------------------------------------------

CREATE FUNCTION studio.studio_trends_provider_of(p_platform text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT CASE p_platform WHEN 'instagram' THEN 'meta' WHEN 'facebook' THEN 'meta' WHEN 'tiktok' THEN 'tiktok' WHEN 'youtube' THEN 'google' END
$$;

CREATE FUNCTION studio.studio_trends_try_timestamptz(p_text text) RETURNS timestamptz
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
BEGIN
  IF p_text IS NULL OR char_length(p_text) > 64 THEN RETURN NULL; END IF;
  RETURN p_text::timestamptz;
EXCEPTION WHEN OTHERS THEN RETURN NULL;
END $$;

-- The current version of a connection, or NULL when it is not active (missing, revoked, needs reconnect, or lacks the platform's account type).
CREATE FUNCTION studio.studio_trends_connection_version(p_app text, p_connection_id text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE ref jsonb:=studio.studio_trends_parse_connection_id(p_connection_id); v uuid; v_type text;
BEGIN
  IF ref IS NULL OR ref->>'app' <> p_app THEN RETURN NULL; END IF;
  IF ref->>'provider' = 'google' THEN
    SELECT g.version INTO v FROM studio.platform_google_youtube_connections g WHERE g.app=p_app AND g.clerk_user_id=ref->>'user';
  ELSE
    v_type := CASE ref->>'platform' WHEN 'instagram' THEN 'instagram_professional' WHEN 'facebook' THEN 'facebook_page' ELSE 'tiktok_user' END;
    SELECT c.version INTO v FROM studio.platform_trends_connections c
     WHERE c.app=p_app AND c.clerk_user_id=ref->>'user' AND c.provider=ref->>'provider' AND c.status='active' AND v_type = ANY (c.account_types);
  END IF;
  RETURN v;
END $$;

-- NULL when the connection can be used for this Location by this actor; otherwise the reason.
CREATE FUNCTION studio.studio_trends_connection_usable(p_app text, p_location_id text, p_actor text, p_connection_id text, p_expected_version uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v uuid:=studio.studio_trends_connection_version(p_app,p_connection_id); ref jsonb:=studio.studio_trends_parse_connection_id(p_connection_id);
BEGIN
  IF v IS NULL THEN RETURN 'connection_unavailable'; END IF;
  IF p_expected_version IS NOT NULL AND v <> p_expected_version THEN RETURN 'connection_version_changed'; END IF;
  IF ref->>'user' <> p_actor AND NOT (p_location_id = ANY (studio.studio_trends_connection_shared_locations(p_app,p_connection_id,v))) THEN
    RETURN 'share_revoked';
  END IF;
  RETURN NULL;
END $$;

-- Non-raising admin check; takes the same share locks as the membership fence when it passes.
CREATE FUNCTION studio.studio_trends_admin_ok(p_location_id text, p_app text, p_user text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF p_user IS NULL THEN RETURN false; END IF;
  PERFORM studio.studio_trends_require_member(p_location_id,p_app,p_user,true);
  RETURN true;
EXCEPTION WHEN insufficient_privilege OR invalid_parameter_value THEN RETURN false;
END $$;

CREATE FUNCTION studio.studio_trends_usage_add(p_location_id text, p_day date, p_key text, p_delta integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v integer;
BEGIN
  IF p_key LIKE 'global:%' THEN
    INSERT INTO studio.studio_trends_app_usage AS a (day,budget_key,units) VALUES (p_day,p_key,greatest(0,p_delta))
      ON CONFLICT (day,budget_key) DO UPDATE SET units = greatest(0, a.units + p_delta) RETURNING a.units INTO v;
    RETURN v;
  END IF;
  INSERT INTO studio.studio_trends_budget_usage AS u (location_id,day,budget_key,units) VALUES (p_location_id,p_day,p_key,greatest(0,p_delta))
    ON CONFLICT (location_id,day,budget_key) DO UPDATE SET units = greatest(0, u.units + p_delta) RETURNING u.units INTO v;
  RETURN v;
END $$;

-- Base discovery cost. Optional Instagram Insights can use spare units.
CREATE FUNCTION studio.studio_trends_min_daily_budget(p_platform text, p_scope text) RETURNS integer
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT CASE WHEN p_platform='youtube' THEN 3 WHEN p_platform='facebook' AND p_scope='own_account' THEN 2 ELSE 1 END
$$;

-- Settles a run's reserved calls against the calls actually used. Enforcing raises TR002 when a key would pass its cap.
CREATE FUNCTION studio.studio_trends_budget_settle(p_run studio.studio_trends_monitor_runs, p_calls integer, p_enforce boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE k jsonb; v_delta integer:=greatest(p_calls,p_run.calls_used) - p_run.reserved_units; v_units integer; v_total bigint;
BEGIN
  IF v_delta = 0 THEN RETURN; END IF;
  FOR k IN SELECT x FROM jsonb_array_elements(p_run.budget_keys) x LOOP
    v_units := studio.studio_trends_usage_add(p_run.location_id, coalesce((k->>'day')::date,p_run.budget_day), k->>'key', v_delta);
    IF p_enforce AND v_delta > 0 AND jsonb_typeof(k->'cap') = 'number' THEN
      -- A connection can be shared by several Locations, so its cap counts every Location's units of the day.
      IF (k->>'key') LIKE 'connection:%' THEN
        SELECT coalesce(sum(u.units),0) INTO v_total FROM studio.studio_trends_budget_usage u WHERE u.day=p_run.budget_day AND u.budget_key=k->>'key';
      ELSE v_total := v_units; END IF;
      IF v_total > (k->>'cap')::bigint THEN RAISE EXCEPTION 'budget_exhausted' USING ERRCODE='TR002'; END IF;
    END IF;
  END LOOP;
END $$;

-- Cancels a monitor's queued runs (and, when asked, running ones) and the queued Trends jobs behind them. Queued reservations are refunded.
CREATE FUNCTION studio.studio_trends_cancel_runs(p_location_id text, p_monitor_id uuid, p_reason text, p_include_running boolean) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r studio.studio_trends_monitor_runs%rowtype; j studio.studio_jobs%rowtype; n integer:=0;
BEGIN
  FOR r IN SELECT x.* FROM studio.studio_trends_monitor_runs x WHERE x.location_id=p_location_id AND x.monitor_id=p_monitor_id
      AND (x.status='queued' OR (p_include_running AND x.status='running')) ORDER BY x.id FOR UPDATE
  LOOP
    UPDATE studio.studio_trends_monitor_runs x SET status='cancelled', error_code=p_reason, finished_at=now() WHERE x.location_id=r.location_id AND x.id=r.id;
    PERFORM studio.studio_trends_budget_settle(r,0,false);
    IF r.job_id IS NOT NULL THEN
      UPDATE studio.studio_jobs b SET status='cancelled', finished_at=pg_catalog.clock_timestamp(), updated_at=pg_catalog.clock_timestamp(),
          last_error_code='trends_run_cancelled', last_error_message=NULL
       WHERE b.id=r.job_id AND b.location_id=p_location_id AND b.kind='studio.trends_monitor' AND b.status='queued' RETURNING b.* INTO j;
      IF j.id IS NOT NULL THEN
        INSERT INTO studio.studio_job_events(job_id,location_id,attempt,event,error_code) VALUES (j.id,j.location_id,j.attempts,'cancelled','trends_run_cancelled');
      END IF;
    END IF;
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

-- Phase 3 (T1) hook, replaced: pause the monitors that used a revoked connection or a revoked share. NULL location = every Location.
CREATE OR REPLACE FUNCTION studio.studio_trends_connections_revoked(p_app text, p_location_id text, p_connection_ids text[]) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m record;
BEGIN
  IF p_app IS NULL OR p_connection_ids IS NULL OR cardinality(p_connection_ids) = 0 THEN RETURN; END IF;
  FOR m IN SELECT x.location_id, x.id FROM studio.studio_trends_monitors x
     WHERE x.app=p_app AND x.connection_id = ANY (p_connection_ids) AND (p_location_id IS NULL OR x.location_id=p_location_id)
       AND x.status IN ('active','paused','draft') ORDER BY x.location_id, x.id FOR UPDATE
  LOOP
    PERFORM studio.studio_trends_cancel_runs(m.location_id, m.id, 'connection_revoked', true);
    UPDATE studio.studio_trends_monitors x SET status='paused', status_reason='connection_revoked', version=x.version+1, updated_at=now()
     WHERE x.location_id=m.location_id AND x.id=m.id AND x.status='active';
  END LOOP;
END $$;

-- ---- Location preferences ----------------------------------------------------------------------------------------------------

CREATE FUNCTION studio.studio_trends_set_preferences(p_location_id text, p_app text, p_user text, p_languages text[], p_markets text[], p_topics text[], p_expected_version bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s studio.studio_trends_settings%rowtype;
BEGIN
  PERFORM studio.studio_trends_require_member(p_location_id,p_app,p_user,true);
  PERFORM studio.studio_trends_require_enabled(p_location_id);
  IF NOT studio.studio_trends_text_list_ok(p_languages,10,12) OR NOT studio.studio_trends_text_list_ok(p_markets,20,80)
    OR NOT studio.studio_trends_text_list_ok(p_topics,20,80)
    OR EXISTS (SELECT 1 FROM unnest(p_languages) l WHERE l !~ '^[a-z]{2,3}(-[A-Z]{2})?$') OR p_expected_version IS NULL OR p_expected_version < 1 THEN
    RAISE EXCEPTION 'invalid_preferences' USING ERRCODE='22023';
  END IF;
  UPDATE studio.studio_trends_settings x SET languages=p_languages, markets=p_markets, topics=p_topics, version=x.version+1,
      updated_by_clerk_user_id=p_user, updated_at=now()
   WHERE x.location_id=p_location_id AND x.version=p_expected_version RETURNING * INTO s;
  IF s.location_id IS NULL THEN
    SELECT * INTO s FROM studio.studio_trends_settings x WHERE x.location_id=p_location_id;
    RAISE EXCEPTION 'version_conflict' USING ERRCODE='40001', DETAIL=jsonb_build_object('enabled',s.enabled,'version',s.version)::text;
  END IF;
  RETURN jsonb_build_object('enabled',s.enabled,'version',s.version,'languages',to_jsonb(s.languages),'markets',to_jsonb(s.markets),'topics',to_jsonb(s.topics));
END $$;

-- ---- Admin commands ----------------------------------------------------------------------------------------------------------

-- Create (p_monitor_id NULL) or update a draft or paused monitor. Arrays that are NULL keep the stored value on update (and take the
-- Location preferences on create). The connection is always replaced. Identity (channel, platform, scope, account) is fixed after the first start.
CREATE FUNCTION studio.studio_trends_monitor_save(p_location_id text, p_app text, p_user text, p_monitor_id uuid, p_expected_version bigint,
  p_channel_record_id uuid, p_platform text, p_account_type text, p_scope text, p_external_account_id text, p_connection_id text,
  p_fields text[], p_languages text[], p_markets text[], p_topics text[], p_cadence_minutes integer, p_daily_call_budget integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  m studio.studio_trends_monitors%rowtype; s studio.studio_trends_settings%rowtype; ref jsonb; v_ext text:=btrim(p_external_account_id);
  v_fields text[]; v_langs text[]; v_markets text[]; v_topics text[]; v_cad integer; v_budget integer; v_id uuid;
BEGIN
  PERFORM studio.studio_trends_require_member(p_location_id,p_app,p_user,true);
  PERFORM studio.studio_trends_require_enabled(p_location_id);
  SELECT * INTO s FROM studio.studio_trends_settings x WHERE x.location_id=p_location_id;
  IF p_monitor_id IS NOT NULL THEN
    SELECT * INTO m FROM studio.studio_trends_monitors x WHERE x.location_id=p_location_id AND x.id=p_monitor_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'monitor_not_found' USING ERRCODE='P0002'; END IF;
    IF p_expected_version IS DISTINCT FROM m.version THEN
      RAISE EXCEPTION 'version_conflict' USING ERRCODE='40001', DETAIL=jsonb_build_object('status',m.status,'version',m.version)::text;
    END IF;
    IF m.status = 'active' THEN RAISE EXCEPTION 'monitor_active' USING ERRCODE='55000'; END IF;
    IF m.status = 'revoked' THEN RAISE EXCEPTION 'monitor_revoked' USING ERRCODE='55000'; END IF;
  END IF;
  v_fields:=coalesce(p_fields, m.fields, '{}'); v_langs:=coalesce(p_languages, m.languages, s.languages, '{}');
  v_markets:=coalesce(p_markets, m.markets, s.markets, '{}'); v_topics:=coalesce(p_topics, m.topics, s.topics, '{}');
  v_cad:=coalesce(p_cadence_minutes, m.cadence_minutes, 60); v_budget:=coalesce(p_daily_call_budget, m.daily_call_budget, 100);
  IF p_channel_record_id IS NULL OR p_platform IS NULL OR p_platform NOT IN ('instagram','tiktok','facebook','youtube')
    OR p_account_type IS NULL OR p_scope IS NULL OR p_scope NOT IN ('own_account','rival_public') OR v_ext IS NULL
    OR NOT ((p_platform='instagram' AND p_account_type='instagram_professional') OR (p_platform='facebook' AND p_account_type='facebook_page')
         OR (p_platform='tiktok' AND p_account_type='tiktok_user') OR (p_platform='youtube' AND p_account_type='youtube_channel'))
    OR NOT (CASE p_platform WHEN 'youtube' THEN v_ext ~ '^UC[A-Za-z0-9_-]{22}$' WHEN 'instagram' THEN v_ext ~ '^[A-Za-z0-9._]{1,30}$'
         WHEN 'facebook' THEN v_ext ~ '^[0-9]{5,30}$' ELSE v_ext ~ '^[A-Za-z0-9._-]{4,128}$' END)
    OR cardinality(v_fields) > 40 OR array_position(v_fields,NULL) IS NOT NULL OR EXISTS (SELECT 1 FROM unnest(v_fields) f WHERE f !~ '^[a-z][A-Za-z0-9_.]{0,59}$')
    OR NOT studio.studio_trends_text_list_ok(v_langs,10,12) OR EXISTS (SELECT 1 FROM unnest(v_langs) l WHERE l !~ '^[a-z]{2,3}(-[A-Z]{2})?$')
    OR NOT studio.studio_trends_text_list_ok(v_markets,20,80) OR NOT studio.studio_trends_text_list_ok(v_topics,20,80)
    OR v_cad NOT BETWEEN 60 AND 1440 OR v_budget > 10000 OR v_budget < 1 THEN
    RAISE EXCEPTION 'invalid_monitor' USING ERRCODE='22023';
  END IF;
  -- One run reserves several calls; a smaller daily budget could never run. Say so clearly, with the minimum.
  IF v_budget < studio.studio_trends_min_daily_budget(p_platform,p_scope) THEN
    RAISE EXCEPTION 'daily_budget_too_low' USING ERRCODE='22023', DETAIL=jsonb_build_object('minimum',studio.studio_trends_min_daily_budget(p_platform,p_scope),'given',v_budget)::text;
  END IF;
  IF p_connection_id IS NOT NULL THEN
    ref := studio.studio_trends_parse_connection_id(p_connection_id);
    IF ref IS NULL OR ref->>'app' <> p_app OR ref->>'platform' <> p_platform THEN RAISE EXCEPTION 'invalid_monitor' USING ERRCODE='22023'; END IF;
  END IF;
  PERFORM 1 FROM studio.studio_records r WHERE r.location_id=p_location_id AND r.id=p_channel_record_id AND r.kind='channel' AND r.deleted_at IS NULL FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'channel_not_found' USING ERRCODE='22023'; END IF;

  IF p_monitor_id IS NULL THEN
    v_id := gen_random_uuid();
    BEGIN
      INSERT INTO studio.studio_trends_monitors(location_id,id,app,channel_record_id,platform,account_type,scope,external_account_id,connection_id,fields,
          languages,markets,topics,cadence_minutes,daily_call_budget,created_by)
        VALUES (p_location_id,v_id,p_app,p_channel_record_id,p_platform,p_account_type,p_scope,v_ext,p_connection_id,v_fields,v_langs,v_markets,v_topics,
          v_cad,v_budget,p_user) RETURNING * INTO m;
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION 'monitor_exists' USING ERRCODE='23505', DETAIL=(SELECT jsonb_build_object('monitorId',x.id,'status',x.status)::text
        FROM studio.studio_trends_monitors x WHERE x.location_id=p_location_id AND x.platform=p_platform AND x.scope=p_scope
          AND x.external_account_id=v_ext AND x.status<>'revoked');
    END;
  ELSE
    IF m.consent_version > 0 AND (m.channel_record_id, m.platform, m.account_type, m.scope, m.external_account_id)
         IS DISTINCT FROM (p_channel_record_id, p_platform, p_account_type, p_scope, v_ext) THEN
      RAISE EXCEPTION 'identity_immutable' USING ERRCODE='22023';
    END IF;
    BEGIN
      UPDATE studio.studio_trends_monitors x SET channel_record_id=p_channel_record_id, platform=p_platform, account_type=p_account_type, scope=p_scope,
          external_account_id=v_ext, connection_id=p_connection_id, fields=v_fields, languages=v_langs, markets=v_markets, topics=v_topics,
          cadence_minutes=v_cad, daily_call_budget=v_budget, version=x.version+1, updated_at=now()
       WHERE x.location_id=p_location_id AND x.id=p_monitor_id RETURNING * INTO m;
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION 'monitor_exists' USING ERRCODE='23505';
    END;
  END IF;
  RETURN jsonb_build_object('monitorId',m.id,'status',m.status,'version',m.version,'consentVersion',m.consent_version);
END $$;

-- Start (or start again after a change): grants a new consent version bound to the connection version the caller authorized.
-- The TypeScript service has already authorized monitor.schedule at stage dispatch and passes the grant's evidence ids and operations.
CREATE FUNCTION studio.studio_trends_monitor_start(p_location_id text, p_app text, p_user text, p_monitor_id uuid, p_expected_version bigint,
  p_connection_version uuid, p_evidence_ids text[], p_operations text[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m studio.studio_trends_monitors%rowtype; v_version bigint; v_reason text;
BEGIN
  PERFORM studio.studio_trends_require_member(p_location_id,p_app,p_user,true);
  PERFORM studio.studio_trends_require_enabled(p_location_id);
  SELECT * INTO m FROM studio.studio_trends_monitors x WHERE x.location_id=p_location_id AND x.id=p_monitor_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'monitor_not_found' USING ERRCODE='P0002'; END IF;
  IF p_expected_version IS DISTINCT FROM m.version THEN
    RAISE EXCEPTION 'version_conflict' USING ERRCODE='40001', DETAIL=jsonb_build_object('status',m.status,'version',m.version)::text;
  END IF;
  IF m.status = 'revoked' THEN RAISE EXCEPTION 'monitor_revoked' USING ERRCODE='55000'; END IF;
  IF m.status = 'active' THEN
    RETURN jsonb_build_object('monitorId',m.id,'status',m.status,'version',m.version,'consentVersion',m.consent_version,'changed',false);
  END IF;
  IF p_evidence_ids IS NULL OR cardinality(p_evidence_ids) NOT BETWEEN 1 AND 20 OR array_position(p_evidence_ids,NULL) IS NOT NULL
    OR EXISTS (SELECT 1 FROM unnest(p_evidence_ids) e WHERE char_length(e) NOT BETWEEN 1 AND 200 OR e ~ '[[:cntrl:]]')
    OR p_operations IS NULL OR cardinality(p_operations) NOT BETWEEN 1 AND 20 OR array_position(p_operations,NULL) IS NOT NULL
    OR EXISTS (SELECT 1 FROM unnest(p_operations) o WHERE o !~ '^[a-z][a-z0-9_.]{0,59}$')
    OR cardinality(m.fields) = 0 OR (m.connection_id IS NULL) <> (p_connection_version IS NULL) THEN
    RAISE EXCEPTION 'invalid_start' USING ERRCODE='22023';
  END IF;
  IF m.daily_call_budget < studio.studio_trends_min_daily_budget(m.platform,m.scope) THEN
    RAISE EXCEPTION 'daily_budget_too_low' USING ERRCODE='22023', DETAIL=jsonb_build_object('minimum',studio.studio_trends_min_daily_budget(m.platform,m.scope),'given',m.daily_call_budget)::text;
  END IF;
  PERFORM 1 FROM studio.studio_records r WHERE r.location_id=p_location_id AND r.id=m.channel_record_id AND r.kind='channel' AND r.deleted_at IS NULL FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'channel_not_found' USING ERRCODE='55000'; END IF;
  IF m.connection_id IS NOT NULL THEN
    v_reason := studio.studio_trends_connection_usable(p_app,p_location_id,p_user,m.connection_id,p_connection_version);
    IF v_reason IS NOT NULL THEN RAISE EXCEPTION '%', v_reason USING ERRCODE='55000'; END IF;
  END IF;
  SELECT coalesce(max(c.version),0)+1 INTO v_version FROM studio.studio_trends_monitor_consents c WHERE c.location_id=p_location_id AND c.monitor_id=p_monitor_id;
  INSERT INTO studio.studio_trends_monitor_consents(location_id,monitor_id,version,granted_by,connection_id,connection_version,evidence_ids,fields,operations,route,daily_call_budget)
    VALUES (p_location_id,p_monitor_id,v_version,p_user,m.connection_id,p_connection_version,p_evidence_ids,m.fields,p_operations,m.route,m.daily_call_budget);
  INSERT INTO studio.studio_trends_monitor_cursors(location_id,monitor_id) VALUES (p_location_id,p_monitor_id) ON CONFLICT DO NOTHING;
  UPDATE studio.studio_trends_monitors x SET status='active', status_reason=NULL, consent_version=v_version, started_by=p_user, next_run_at=now(),
      idle_streak=0, failure_streak=0, backoff_until=NULL, budget_hold_until=NULL, version=x.version+1, updated_at=now()
   WHERE x.location_id=p_location_id AND x.id=p_monitor_id RETURNING * INTO m;
  RETURN jsonb_build_object('monitorId',m.id,'status',m.status,'version',m.version,'consentVersion',m.consent_version,'changed',true,'nextRunAt',m.next_run_at);
END $$;

-- Stopping is always allowed for an admin, even when Trends is off.
CREATE FUNCTION studio.studio_trends_monitor_pause(p_location_id text, p_app text, p_user text, p_monitor_id uuid, p_expected_version bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m studio.studio_trends_monitors%rowtype;
BEGIN
  PERFORM studio.studio_trends_require_member(p_location_id,p_app,p_user,true);
  SELECT * INTO m FROM studio.studio_trends_monitors x WHERE x.location_id=p_location_id AND x.id=p_monitor_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'monitor_not_found' USING ERRCODE='P0002'; END IF;
  IF p_expected_version IS NOT NULL AND p_expected_version <> m.version THEN
    RAISE EXCEPTION 'version_conflict' USING ERRCODE='40001', DETAIL=jsonb_build_object('status',m.status,'version',m.version)::text;
  END IF;
  IF m.status <> 'active' THEN
    IF m.status = 'paused' THEN RETURN jsonb_build_object('monitorId',m.id,'status',m.status,'version',m.version,'changed',false); END IF;
    RAISE EXCEPTION 'monitor_not_active' USING ERRCODE='55000';
  END IF;
  PERFORM studio.studio_trends_cancel_runs(p_location_id,p_monitor_id,'paused',false);
  UPDATE studio.studio_trends_monitors x SET status='paused', status_reason='paused_by_admin', version=x.version+1, updated_at=now()
   WHERE x.location_id=p_location_id AND x.id=p_monitor_id RETURNING * INTO m;
  RETURN jsonb_build_object('monitorId',m.id,'status',m.status,'version',m.version,'changed',true);
END $$;

-- Resume with the same consent: nothing may have changed (fields, route, budget, connection and its version), and the admin who started
-- the monitor must still be an admin. Otherwise the monitor must be started again.
CREATE FUNCTION studio.studio_trends_monitor_resume(p_location_id text, p_app text, p_user text, p_monitor_id uuid, p_expected_version bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m studio.studio_trends_monitors%rowtype; c studio.studio_trends_monitor_consents%rowtype; v_reason text;
BEGIN
  PERFORM studio.studio_trends_require_member(p_location_id,p_app,p_user,true);
  PERFORM studio.studio_trends_require_enabled(p_location_id);
  SELECT * INTO m FROM studio.studio_trends_monitors x WHERE x.location_id=p_location_id AND x.id=p_monitor_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'monitor_not_found' USING ERRCODE='P0002'; END IF;
  IF p_expected_version IS NOT NULL AND p_expected_version <> m.version THEN
    RAISE EXCEPTION 'version_conflict' USING ERRCODE='40001', DETAIL=jsonb_build_object('status',m.status,'version',m.version)::text;
  END IF;
  IF m.status = 'active' THEN RETURN jsonb_build_object('monitorId',m.id,'status',m.status,'version',m.version,'consentVersion',m.consent_version,'changed',false); END IF;
  IF m.status <> 'paused' THEN RAISE EXCEPTION 'monitor_not_paused' USING ERRCODE='55000'; END IF;
  IF NOT studio.studio_trends_admin_ok(p_location_id,p_app,m.started_by) THEN RAISE EXCEPTION 'start_again' USING ERRCODE='55000'; END IF;
  SELECT * INTO c FROM studio.studio_trends_monitor_consents x WHERE x.location_id=p_location_id AND x.monitor_id=p_monitor_id AND x.version=m.consent_version;
  IF NOT FOUND OR c.revoked_at IS NOT NULL OR c.fields IS DISTINCT FROM m.fields OR c.route IS DISTINCT FROM m.route
    OR c.daily_call_budget IS DISTINCT FROM m.daily_call_budget OR c.connection_id IS DISTINCT FROM m.connection_id THEN
    RAISE EXCEPTION 'consent_required' USING ERRCODE='55000';
  END IF;
  IF m.daily_call_budget < studio.studio_trends_min_daily_budget(m.platform,m.scope) THEN
    RAISE EXCEPTION 'daily_budget_too_low' USING ERRCODE='22023', DETAIL=jsonb_build_object('minimum',studio.studio_trends_min_daily_budget(m.platform,m.scope),'given',m.daily_call_budget)::text;
  END IF;
  PERFORM 1 FROM studio.studio_records r WHERE r.location_id=p_location_id AND r.id=m.channel_record_id AND r.kind='channel' AND r.deleted_at IS NULL FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'channel_not_found' USING ERRCODE='55000'; END IF;
  IF m.connection_id IS NOT NULL THEN
    v_reason := studio.studio_trends_connection_usable(p_app,p_location_id,m.started_by,m.connection_id,c.connection_version);
    IF v_reason IS NOT NULL THEN RAISE EXCEPTION '%', v_reason USING ERRCODE='55000'; END IF;
  END IF;
  UPDATE studio.studio_trends_monitors x SET status='active', status_reason=NULL, next_run_at=greatest(now(),coalesce(x.backoff_until,now())),
      version=x.version+1, updated_at=now()
   WHERE x.location_id=p_location_id AND x.id=p_monitor_id RETURNING * INTO m;
  RETURN jsonb_build_object('monitorId',m.id,'status',m.status,'version',m.version,'consentVersion',m.consent_version,'changed',true,'nextRunAt',m.next_run_at);
END $$;

-- Withdraws consent for good: records the revocation, cancels queued runs and their queued jobs, clears the cursor, stops WebSub.
CREATE FUNCTION studio.studio_trends_monitor_revoke(p_location_id text, p_app text, p_user text, p_monitor_id uuid, p_expected_version bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m studio.studio_trends_monitors%rowtype; v_cancelled integer;
BEGIN
  PERFORM studio.studio_trends_require_member(p_location_id,p_app,p_user,true);
  SELECT * INTO m FROM studio.studio_trends_monitors x WHERE x.location_id=p_location_id AND x.id=p_monitor_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'monitor_not_found' USING ERRCODE='P0002'; END IF;
  IF p_expected_version IS NOT NULL AND p_expected_version <> m.version THEN
    RAISE EXCEPTION 'version_conflict' USING ERRCODE='40001', DETAIL=jsonb_build_object('status',m.status,'version',m.version)::text;
  END IF;
  IF m.status = 'revoked' THEN RETURN jsonb_build_object('monitorId',m.id,'status',m.status,'version',m.version,'changed',false); END IF;
  v_cancelled := studio.studio_trends_cancel_runs(p_location_id,p_monitor_id,'revoked',true);
  UPDATE studio.studio_trends_monitor_consents c SET revoked_at=now(), revoked_by=p_user
   WHERE c.location_id=p_location_id AND c.monitor_id=p_monitor_id AND c.revoked_at IS NULL;
  UPDATE studio.studio_trends_monitor_cursors c SET cursor=NULL, version=c.version+1, updated_at=now() WHERE c.location_id=p_location_id AND c.monitor_id=p_monitor_id;
  UPDATE studio.studio_trends_youtube_subscriptions s SET status='revoked', updated_at=now()
   WHERE s.location_id=p_location_id AND s.monitor_id=p_monitor_id AND s.status<>'revoked';
  UPDATE studio.studio_trends_monitors x SET status='revoked', status_reason='revoked_by_admin', next_run_at=NULL, backoff_until=NULL, budget_hold_until=NULL,
      version=x.version+1, updated_at=now()
   WHERE x.location_id=p_location_id AND x.id=p_monitor_id RETURNING * INTO m;
  RETURN jsonb_build_object('monitorId',m.id,'status',m.status,'version',m.version,'changed',true,'runsCancelled',v_cancelled);
END $$;

-- Refresh: due now, unless a run is in progress, the monitor is in backoff, or today's budget forbids it.
CREATE FUNCTION studio.studio_trends_monitor_refresh(p_location_id text, p_app text, p_user text, p_monitor_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m studio.studio_trends_monitors%rowtype; v_day date:=(now() AT TIME ZONE 'UTC')::date; v_used integer;
BEGIN
  PERFORM studio.studio_trends_require_member(p_location_id,p_app,p_user,true);
  PERFORM studio.studio_trends_require_enabled(p_location_id);
  SELECT * INTO m FROM studio.studio_trends_monitors x WHERE x.location_id=p_location_id AND x.id=p_monitor_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'monitor_not_found' USING ERRCODE='P0002'; END IF;
  IF m.status <> 'active' THEN RAISE EXCEPTION 'monitor_not_active' USING ERRCODE='55000'; END IF;
  IF EXISTS (SELECT 1 FROM studio.studio_trends_monitor_runs r WHERE r.location_id=p_location_id AND r.monitor_id=p_monitor_id AND r.status IN ('queued','running')) THEN
    RETURN jsonb_build_object('monitorId',m.id,'outcome','running');
  END IF;
  IF m.backoff_until IS NOT NULL AND m.backoff_until > now() THEN
    RETURN jsonb_build_object('monitorId',m.id,'outcome','backoff','until',m.backoff_until);
  END IF;
  SELECT coalesce(u.units,0) INTO v_used FROM (SELECT 1) one LEFT JOIN studio.studio_trends_budget_usage u
    ON u.location_id=p_location_id AND u.day=v_day AND u.budget_key='monitor:'||p_monitor_id;
  IF m.budget_hold_until > now() THEN
    RETURN jsonb_build_object('monitorId',m.id,'outcome','budget','until',m.budget_hold_until);
  END IF;
  IF v_used + studio.studio_trends_min_daily_budget(m.platform,m.scope) > m.daily_call_budget THEN
    RETURN jsonb_build_object('monitorId',m.id,'outcome','budget','until',((v_day+1)::timestamp AT TIME ZONE 'UTC'));
  END IF;
  UPDATE studio.studio_trends_monitors x SET next_run_at=now(), updated_at=now() WHERE x.location_id=p_location_id AND x.id=p_monitor_id RETURNING * INTO m;
  RETURN jsonb_build_object('monitorId',m.id,'outcome','scheduled','nextRunAt',m.next_run_at);
END $$;

-- Member read: monitors with coverage fields and the last success. The connection id (it names the owner) is shown to admins only.
CREATE FUNCTION studio.studio_trends_monitor_list(p_location_id text, p_app text, p_user text, p_monitor_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_role text; v_day date:=(now() AT TIME ZONE 'UTC')::date; v_enabled boolean; v_out jsonb;
BEGIN
  v_role := studio.studio_trends_require_member(p_location_id,p_app,p_user,false);
  SELECT coalesce((SELECT s.enabled FROM studio.studio_trends_settings s WHERE s.location_id=p_location_id),false) INTO v_enabled;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id',m.id,'platform',m.platform,'accountType',m.account_type,'scope',m.scope,'externalAccountId',m.external_account_id,
      'channelRecordId',m.channel_record_id,'route',m.route,'status',m.status,'statusReason',m.status_reason,'consentVersion',m.consent_version,
      'fields',to_jsonb(m.fields),'languages',to_jsonb(m.languages),'markets',to_jsonb(m.markets),'topics',to_jsonb(m.topics),
      'cadenceMinutes',m.cadence_minutes,'dailyCallBudget',m.daily_call_budget,'nextRunAt',m.next_run_at,'backoffUntil',m.backoff_until,
      'lastSuccessAt',m.last_success_at,'lastErrorCode',m.last_error_code,'lastErrorAt',m.last_error_at,'idleStreak',m.idle_streak,
      'version',m.version,'hasConnection',m.connection_id IS NOT NULL,'connectionPlatform',m.platform,
      'connectionOwnedByCaller',m.connection_id IS NOT NULL AND right(m.connection_id, char_length(m.app)+char_length(p_user)+2) = ':'||m.app||':'||p_user,
      'connectionId',CASE WHEN v_role='ADMIN' THEN m.connection_id END,
      'trendsEnabled',v_enabled,
      'callsToday',coalesce((SELECT u.units FROM studio.studio_trends_budget_usage u WHERE u.location_id=m.location_id AND u.day=v_day AND u.budget_key='monitor:'||m.id),0),
      'coverage',jsonb_build_object(
        'postsTracked',(SELECT count(*) FROM studio.studio_trends_origins o WHERE o.location_id=m.location_id AND o.monitor_id=m.id),
        'observations',(SELECT count(*) FROM studio.studio_trends_observations o WHERE o.location_id=m.location_id AND o.monitor_id=m.id),
        'lastObservedAt',(SELECT max(o.observed_at) FROM studio.studio_trends_observations o WHERE o.location_id=m.location_id AND o.monitor_id=m.id),
        'checksPlanned',(SELECT count(*) FROM studio.studio_trends_observation_plan p WHERE p.location_id=m.location_id AND p.monitor_id=m.id AND p.status='planned'),
        'checksDone',(SELECT count(*) FROM studio.studio_trends_observation_plan p WHERE p.location_id=m.location_id AND p.monitor_id=m.id AND p.status='done'),
        'checksMissed',(SELECT count(*) FROM studio.studio_trends_observation_plan p WHERE p.location_id=m.location_id AND p.monitor_id=m.id AND p.status='missed'),
        'checksSkippedBudget',(SELECT count(*) FROM studio.studio_trends_observation_plan p WHERE p.location_id=m.location_id AND p.monitor_id=m.id AND p.status='skipped_budget'),
        'nextCheckAt',(SELECT min(p.due_at) FROM studio.studio_trends_observation_plan p WHERE p.location_id=m.location_id AND p.monitor_id=m.id AND p.status='planned')))
    ORDER BY m.created_at, m.id), '[]'::jsonb) INTO v_out
    FROM studio.studio_trends_monitors m WHERE m.location_id=p_location_id AND (p_monitor_id IS NULL OR m.id=p_monitor_id);
  RETURN v_out;
END $$;

-- ---- Worker fences ----------------------------------------------------------------------------------------------------------------

-- Lock order everywhere: membership (share) -> monitor -> run -> job. Raises lease_lost (40001). Returns the run; callers decide what else to check.
CREATE FUNCTION studio.studio_trends_fence_lock(p_location text, p_run uuid, p_job uuid, p_worker text, p_lease uuid)
RETURNS studio.studio_trends_monitor_runs LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r studio.studio_trends_monitor_runs%rowtype; v_monitor uuid; v_starter text; v_app text; j studio.studio_jobs%rowtype;
BEGIN
  IF p_location IS NULL OR p_run IS NULL OR p_job IS NULL OR p_worker IS NULL OR p_worker !~ '^[A-Za-z0-9:._-]{1,100}$' OR p_lease IS NULL THEN
    RAISE EXCEPTION 'invalid_fence' USING ERRCODE='22023';
  END IF;
  SELECT x.monitor_id INTO v_monitor FROM studio.studio_trends_monitor_runs x WHERE x.location_id=p_location AND x.id=p_run AND x.job_id=p_job;
  IF NOT FOUND THEN RAISE EXCEPTION 'run_missing' USING ERRCODE='P0002'; END IF;
  SELECT mo.started_by, mo.app INTO v_starter, v_app FROM studio.studio_trends_monitors mo WHERE mo.location_id=p_location AND mo.id=v_monitor;
  PERFORM studio.studio_trends_admin_ok(p_location,v_app,v_starter);
  PERFORM 1 FROM studio.studio_trends_monitors mo WHERE mo.location_id=p_location AND mo.id=v_monitor FOR UPDATE;
  SELECT * INTO r FROM studio.studio_trends_monitor_runs x WHERE x.location_id=p_location AND x.id=p_run FOR UPDATE;
  SELECT * INTO j FROM studio.studio_jobs b WHERE b.id=p_job AND b.location_id=p_location FOR UPDATE;
  IF NOT FOUND OR j.kind <> 'studio.trends_monitor' OR j.payload->>'runId' IS DISTINCT FROM p_run::text OR j.status <> 'running'
    OR j.lease_owner IS DISTINCT FROM p_worker OR j.lease_token IS DISTINCT FROM p_lease OR j.lease_expires_at <= pg_catalog.clock_timestamp() THEN
    RAISE EXCEPTION 'lease_lost' USING ERRCODE='40001';
  END IF;
  RETURN r;
END $$;

-- Authority at the moment of the write: admin membership of the starter, Trends on, run and monitor live, consent and connection unchanged.
CREATE FUNCTION studio.studio_trends_fence_authority(p_run studio.studio_trends_monitor_runs) RETURNS studio.studio_trends_monitors
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m studio.studio_trends_monitors%rowtype; v uuid; ref jsonb;
BEGIN
  SELECT * INTO m FROM studio.studio_trends_monitors x WHERE x.location_id=p_run.location_id AND x.id=p_run.monitor_id;
  IF m.started_by IS NULL OR NOT studio.studio_trends_admin_ok(m.location_id,m.app,m.started_by) THEN
    RAISE EXCEPTION 'authority_lost' USING ERRCODE='42501';
  END IF;
  PERFORM studio.studio_trends_require_enabled(m.location_id);
  IF p_run.status NOT IN ('queued','running') THEN RAISE EXCEPTION 'run_not_active' USING ERRCODE='42501'; END IF;
  IF m.status <> 'active' THEN RAISE EXCEPTION 'monitor_not_active' USING ERRCODE='42501'; END IF;
  IF m.consent_version <> p_run.consent_version OR NOT EXISTS (SELECT 1 FROM studio.studio_trends_monitor_consents c
      WHERE c.location_id=m.location_id AND c.monitor_id=m.id AND c.version=p_run.consent_version AND c.revoked_at IS NULL
      AND c.connection_id IS NOT DISTINCT FROM p_run.connection_id AND c.connection_version IS NOT DISTINCT FROM p_run.connection_version
      AND c.fields=m.fields AND c.route=m.route AND c.daily_call_budget=m.daily_call_budget) THEN
    RAISE EXCEPTION 'consent_changed' USING ERRCODE='TR001';
  END IF;
  IF m.connection_id IS DISTINCT FROM p_run.connection_id THEN RAISE EXCEPTION 'consent_changed' USING ERRCODE='TR001'; END IF;
  PERFORM 1 FROM studio.studio_records x WHERE x.location_id=m.location_id AND x.id=m.channel_record_id AND x.kind='channel' AND x.deleted_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'channel_removed' USING ERRCODE='42501'; END IF;
  IF p_run.connection_id IS NOT NULL THEN
    v := studio.studio_trends_connection_version(m.app,p_run.connection_id);
    IF v IS NULL THEN RAISE EXCEPTION 'connection_unavailable' USING ERRCODE='42501'; END IF;
    IF v <> p_run.connection_version THEN RAISE EXCEPTION 'connection_version_changed' USING ERRCODE='TR001'; END IF;
    ref := studio.studio_trends_parse_connection_id(p_run.connection_id);
    IF ref->>'user' <> m.started_by AND NOT (m.location_id = ANY (studio.studio_trends_connection_shared_locations(m.app,p_run.connection_id,v))) THEN
      RAISE EXCEPTION 'share_revoked' USING ERRCODE='42501';
    END IF;
  END IF;
  RETURN m;
END $$;

-- Reserve one actual outbound request before it starts. Attempts share the same reservation.
-- Token refreshes use the same authority and lease fence and do not consume Data API quota.
CREATE FUNCTION studio.studio_trends_before_request(p_location text, p_run uuid, p_job uuid, p_worker text, p_lease uuid, p_charge boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r studio.studio_trends_monitor_runs%rowtype;
BEGIN
  r := studio.studio_trends_fence_lock(p_location,p_run,p_job,p_worker,p_lease);
  PERFORM studio.studio_trends_fence_authority(r);
  IF r.status <> 'running' THEN RAISE EXCEPTION 'run_not_active' USING ERRCODE='42501'; END IF;
  IF p_charge THEN
    IF r.calls_used >= r.reserved_units OR r.budget_day <> (clock_timestamp() AT TIME ZONE 'UTC')::date OR EXISTS (
      SELECT 1 FROM jsonb_array_elements(r.budget_keys) k WHERE k->>'key'='global:youtube_project'
        AND (k->>'day')::date <> (clock_timestamp() AT TIME ZONE 'America/Los_Angeles')::date
    ) THEN RAISE EXCEPTION 'budget_exhausted' USING ERRCODE='TR002'; END IF;
    UPDATE studio.studio_trends_monitor_runs x SET calls_used=x.calls_used+1 WHERE x.location_id=p_location AND x.id=p_run;
  END IF;
  RETURN true;
END $$;

CREATE FUNCTION studio.studio_trends_claim_due_monitors(p_now timestamptz, p_limit integer, p_caps jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  m studio.studio_trends_monitors%rowtype; c studio.studio_trends_monitor_consents%rowtype; cur studio.studio_trends_monitor_cursors%rowtype;
  j studio.studio_jobs%rowtype;
  v_day date; v_next_day timestamptz; v_calls integer; v_call_ceiling integer; v_claimed jsonb:='[]'::jsonb; v_n integer:=0; v_paused integer:=0; v_budget integer:=0;
  v_reaped integer:=0; v_mode text; v_reason text; v_provider text; v_cap_conn integer; v_cap_loc integer; v_used_mon integer; v_used_conn bigint;
  v_used_loc integer; v_keys jsonb; v_run uuid; v_next timestamptz; v_pause text; v_cap_app integer; v_used_app integer; v_app_key text;
  v_project_day date; v_cap_project integer; v_used_project integer; v_project_hold timestamptz;
  ended_run studio.studio_trends_monitor_runs%rowtype;
BEGIN
  IF p_now IS NULL OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 OR p_caps IS NULL OR jsonb_typeof(p_caps) <> 'object' THEN
    RAISE EXCEPTION 'invalid_claim' USING ERRCODE='22023';
  END IF;
  v_call_ceiling := coalesce((p_caps->>'callsPerRun')::integer, 1);
  IF v_call_ceiling NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'invalid_claim' USING ERRCODE='22023'; END IF;
  v_cap_conn := CASE WHEN jsonb_typeof(p_caps->'connectionDaily') = 'number' THEN (p_caps->>'connectionDaily')::integer END;
  v_day := (p_now AT TIME ZONE 'UTC')::date;
  v_next_day := ((v_day + 1)::timestamp AT TIME ZONE 'UTC');
  v_project_day := (p_now AT TIME ZONE 'America/Los_Angeles')::date;
  v_cap_project := CASE WHEN jsonb_typeof(p_caps->'youtubeProjectDaily') = 'number' THEN (p_caps->>'youtubeProjectDaily')::integer END;

  -- Checks whose tolerance window has passed are missed.
  UPDATE studio.studio_trends_observation_plan p SET status='missed'
   WHERE p.status='planned' AND p.window_end < p_now AND (p.location_id,p.contender_id,p.checkpoint_hours) IN
     (SELECT x.location_id,x.contender_id,x.checkpoint_hours FROM studio.studio_trends_observation_plan x WHERE x.status='planned' AND x.window_end < p_now ORDER BY x.window_end LIMIT 5000);
  -- A run whose job ended without a commit must not block its monitor for ever.
  FOR ended_run IN
    SELECT r.* FROM studio.studio_trends_monitor_runs r JOIN studio.studio_jobs b ON b.id=r.job_id
     WHERE r.status IN ('queued','running') AND b.status IN ('succeeded','failed','cancelled') ORDER BY r.created_at LIMIT 200 FOR UPDATE OF r SKIP LOCKED
  LOOP
    PERFORM studio.studio_trends_budget_settle(ended_run,0,false);
    UPDATE studio.studio_trends_monitor_runs r SET status='failed', error_code='job_ended', finished_at=now()
      WHERE r.location_id=ended_run.location_id AND r.id=ended_run.id;
    v_reaped := v_reaped + 1;
  END LOOP;

  FOR m IN
    WITH cand AS (
      SELECT x.location_id, x.id AS monitor_id, x.next_run_at AS due FROM studio.studio_trends_monitors x WHERE x.status='active' AND x.next_run_at <= p_now
      UNION ALL
      SELECT p.location_id, p.monitor_id, p.due_at FROM studio.studio_trends_observation_plan p WHERE p.status='planned' AND p.due_at <= p_now AND p.window_end >= p_now
    ), pick AS (SELECT cand.location_id, cand.monitor_id, min(cand.due) AS due FROM cand GROUP BY cand.location_id, cand.monitor_id)
    SELECT mo.* FROM studio.studio_trends_monitors mo
      JOIN pick ON pick.location_id=mo.location_id AND pick.monitor_id=mo.id
      JOIN studio.studio_trends_settings s ON s.location_id=mo.location_id AND s.enabled
     WHERE mo.status='active' AND (mo.backoff_until IS NULL OR mo.backoff_until <= p_now) AND (mo.budget_hold_until IS NULL OR mo.budget_hold_until <= p_now)
       AND NOT EXISTS (SELECT 1 FROM studio.studio_trends_monitor_runs r WHERE r.location_id=mo.location_id AND r.monitor_id=mo.id AND r.status IN ('queued','running'))
     ORDER BY pick.due, mo.location_id, mo.id LIMIT p_limit * 4 FOR UPDATE OF mo SKIP LOCKED
  LOOP
    EXIT WHEN v_n >= p_limit;
    -- Another claimer may have committed a run between this query's snapshot and the row lock.
    IF EXISTS (SELECT 1 FROM studio.studio_trends_monitor_runs r WHERE r.location_id=m.location_id AND r.monitor_id=m.id AND r.status IN ('queued','running')) THEN CONTINUE; END IF;
    v_mode := CASE WHEN m.next_run_at <= p_now THEN 'discover' ELSE 'observe' END;
    v_pause := NULL;
    IF m.started_by IS NULL OR NOT studio.studio_trends_admin_ok(m.location_id,m.app,m.started_by) THEN v_pause := 'authority_lost'; END IF;
    IF v_pause IS NULL THEN
      SELECT * INTO c FROM studio.studio_trends_monitor_consents x WHERE x.location_id=m.location_id AND x.monitor_id=m.id AND x.version=m.consent_version;
      IF NOT FOUND OR c.revoked_at IS NOT NULL THEN v_pause := 'consent_missing';
      ELSIF c.connection_id IS DISTINCT FROM m.connection_id THEN v_pause := 'consent_missing'; END IF;
    END IF;
    IF v_pause IS NULL AND m.connection_id IS NOT NULL THEN
      v_reason := studio.studio_trends_connection_usable(m.app,m.location_id,m.started_by,m.connection_id,c.connection_version);
      IF v_reason = 'connection_version_changed' THEN v_pause := 'connection_changed'; ELSIF v_reason IS NOT NULL THEN v_pause := 'connection_revoked'; END IF;
    END IF;
    IF v_pause IS NULL AND NOT EXISTS (SELECT 1 FROM studio.studio_records r WHERE r.location_id=m.location_id AND r.id=m.channel_record_id AND r.kind='channel' AND r.deleted_at IS NULL) THEN
      v_pause := 'channel_removed';
    END IF;
    -- A monitor whose daily budget is below one run's reservation can never run: pause it with a reason instead of skipping it every day.
    IF v_pause IS NULL AND m.daily_call_budget < studio.studio_trends_min_daily_budget(m.platform,m.scope) THEN v_pause := 'daily_budget_too_low'; END IF;
    IF v_pause IS NOT NULL THEN
      UPDATE studio.studio_trends_monitors x SET status='paused', status_reason=v_pause, version=x.version+1, updated_at=now() WHERE x.location_id=m.location_id AND x.id=m.id;
      v_paused := v_paused + 1;
      CONTINUE;
    END IF;

    v_calls := least(v_call_ceiling, m.daily_call_budget, CASE
      WHEN m.platform='instagram' AND m.scope='own_account' AND 'account.read_own_insights'=ANY(c.operations) THEN 4
      WHEN m.platform='youtube' AND v_mode='observe' THEN 1
      ELSE studio.studio_trends_min_daily_budget(m.platform,m.scope) END);
    -- Budgets: monitor, connection (all Locations) and Location per provider. A missing cap is a zero cap.
    v_provider := studio.studio_trends_provider_of(m.platform);
    v_cap_loc := CASE WHEN jsonb_typeof(p_caps->'locationDaily'->v_provider) = 'number' THEN (p_caps->'locationDaily'->>v_provider)::integer END;
    -- The provider-wide cap of the app (all Locations together). A missing cap is a zero cap, like every other cap.
    v_cap_app := CASE WHEN jsonb_typeof(p_caps->'appDaily'->v_provider) = 'number' THEN (p_caps->'appDaily'->>v_provider)::integer END;
    v_app_key := 'global:'||m.app||':'||v_provider;
    IF m.connection_id IS NOT NULL AND NOT pg_try_advisory_xact_lock(hashtextextended('trends-budget:'||m.app||':'||m.connection_id,0)) THEN CONTINUE; END IF;
    IF NOT pg_try_advisory_xact_lock(hashtextextended('trends-budget:'||v_app_key,0)) THEN CONTINUE; END IF;
    v_project_hold := NULL;
    IF v_provider='google' THEN
      IF NOT pg_try_advisory_xact_lock(hashtextextended('trends-budget:global:youtube_project',0)) THEN CONTINUE; END IF;
      SELECT coalesce((SELECT a.units FROM studio.studio_trends_app_usage a WHERE a.day=v_project_day AND a.budget_key='global:youtube_project'),0) INTO v_used_project;
      IF v_cap_project IS NULL OR v_used_project + v_calls > v_cap_project THEN
        v_project_hold := ((v_project_day + 1)::timestamp AT TIME ZONE 'America/Los_Angeles');
      END IF;
    END IF;
    SELECT coalesce((SELECT a.units FROM studio.studio_trends_app_usage a WHERE a.day=v_day AND a.budget_key=v_app_key),0) INTO v_used_app;
    SELECT coalesce((SELECT u.units FROM studio.studio_trends_budget_usage u WHERE u.location_id=m.location_id AND u.day=v_day AND u.budget_key='monitor:'||m.id),0),
           coalesce((SELECT u.units FROM studio.studio_trends_budget_usage u WHERE u.location_id=m.location_id AND u.day=v_day AND u.budget_key='location:'||v_provider),0),
           CASE WHEN m.connection_id IS NOT NULL THEN coalesce((SELECT sum(u.units) FROM studio.studio_trends_budget_usage u WHERE u.day=v_day AND u.budget_key='connection:'||m.connection_id),0) ELSE 0 END
      INTO v_used_mon, v_used_loc, v_used_conn;
    IF m.platform='instagram' AND v_calls > 1 THEN
      v_calls := greatest(1, least(v_calls, m.daily_call_budget - v_used_mon, v_cap_loc - v_used_loc, v_cap_app - v_used_app,
        CASE WHEN m.connection_id IS NOT NULL THEN v_cap_conn - v_used_conn END));
    END IF;
    IF v_used_mon + v_calls > m.daily_call_budget OR v_cap_loc IS NULL OR v_used_loc + v_calls > v_cap_loc
      OR v_cap_app IS NULL OR v_used_app + v_calls > v_cap_app
      OR (m.connection_id IS NOT NULL AND (v_cap_conn IS NULL OR v_used_conn + v_calls > v_cap_conn)) THEN
      v_project_hold := greatest(v_project_hold,v_next_day);
    END IF;
    IF v_project_hold IS NOT NULL THEN
      UPDATE studio.studio_trends_observation_plan p SET status='skipped_budget'
       WHERE p.location_id=m.location_id AND p.monitor_id=m.id AND p.status='planned' AND p.due_at <= p_now AND p.window_end < v_project_hold;
      UPDATE studio.studio_trends_monitors x SET budget_hold_until=v_project_hold, next_run_at=greatest(x.next_run_at,v_project_hold), updated_at=now()
       WHERE x.location_id=m.location_id AND x.id=m.id;
      v_budget := v_budget + 1;
      CONTINUE;
    END IF;

    v_keys := '[]'::jsonb;
    IF m.connection_id IS NOT NULL THEN v_keys := v_keys || jsonb_build_array(jsonb_build_object('key','connection:'||m.connection_id,'cap',v_cap_conn)); END IF;
    IF v_provider='google' THEN
      v_keys := v_keys || jsonb_build_array(jsonb_build_object('key','global:youtube_project','cap',v_cap_project,'day',v_project_day));
    END IF;
    v_keys := v_keys || jsonb_build_array(jsonb_build_object('key',v_app_key,'cap',v_cap_app), jsonb_build_object('key','location:'||v_provider,'cap',v_cap_loc),
      jsonb_build_object('key','monitor:'||m.id,'cap',m.daily_call_budget));
    SELECT * INTO cur FROM studio.studio_trends_monitor_cursors x WHERE x.location_id=m.location_id AND x.monitor_id=m.id;
    v_run := gen_random_uuid();
    INSERT INTO studio.studio_trends_monitor_runs(location_id,id,monitor_id,mode,cursor_in,consent_version,connection_id,connection_version,budget_day,budget_keys,reserved_units)
      VALUES (m.location_id,v_run,m.id,v_mode,cur.cursor,m.consent_version,m.connection_id,c.connection_version,v_day,v_keys,v_calls);
    j := studio.studio_enqueue_job(m.location_id,'studio.trends_monitor',jsonb_build_object('runId',v_run,'monitorId',m.id),'trends-monitor:'||v_run,m.started_by,3);
    UPDATE studio.studio_trends_monitor_runs r SET job_id=j.id WHERE r.location_id=m.location_id AND r.id=v_run;
    IF m.connection_id IS NOT NULL THEN PERFORM studio.studio_trends_usage_add(m.location_id,v_day,'connection:'||m.connection_id,v_calls); END IF;
    IF v_provider='google' THEN PERFORM studio.studio_trends_usage_add(m.location_id,v_project_day,'global:youtube_project',v_calls); END IF;
    PERFORM studio.studio_trends_usage_add(m.location_id,v_day,v_app_key,v_calls);
    PERFORM studio.studio_trends_usage_add(m.location_id,v_day,'location:'||v_provider,v_calls);
    PERFORM studio.studio_trends_usage_add(m.location_id,v_day,'monitor:'||m.id,v_calls);
    -- Idle backoff: cadence x 2^min(idle_streak,4), at most 24 h. A discover claim moves the due time at once; the commit sets the final one.
    v_next := CASE WHEN v_mode='discover' THEN p_now + least(interval '24 hours', m.cadence_minutes * interval '1 minute' * (2 ^ least(m.idle_streak,4))) ELSE m.next_run_at END;
    UPDATE studio.studio_trends_monitors x SET next_run_at=v_next, updated_at=now() WHERE x.location_id=m.location_id AND x.id=m.id;
    v_claimed := v_claimed || jsonb_build_array(jsonb_build_object('location_id',m.location_id,'monitor_id',m.id,'run_id',v_run,'job_id',j.id,
      'started_by',m.started_by,'connection_id',m.connection_id,'connection_version',c.connection_version,'mode',v_mode,'platform',m.platform,
      'account_type',m.account_type,'scope',m.scope,'app',m.app,'fields',m.fields,'operations',c.operations,'evidence_ids',c.evidence_ids));
    v_n := v_n + 1;
  END LOOP;
  RETURN jsonb_build_object('claimed',v_claimed,'skipped_budget',v_budget,'paused',v_paused,'reaped_runs',v_reaped);
END $$;

-- The dispatch check in TypeScript denied a claimed run: cancel it and its queued job, optionally pause the monitor with the reason.
CREATE FUNCTION studio.studio_trends_dispatch_denied(p_location_id text, p_run_id uuid, p_reason text, p_pause boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r studio.studio_trends_monitor_runs%rowtype; v_n integer:=0;
BEGIN
  IF p_location_id IS NULL OR p_run_id IS NULL OR p_reason IS NULL OR p_reason !~ '^[a-z][a-z0-9_]{0,63}$' THEN RAISE EXCEPTION 'invalid_dispatch' USING ERRCODE='22023'; END IF;
  SELECT * INTO r FROM studio.studio_trends_monitor_runs x WHERE x.location_id=p_location_id AND x.id=p_run_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'run_missing' USING ERRCODE='P0002'; END IF;
  PERFORM 1 FROM studio.studio_trends_monitors mo WHERE mo.location_id=p_location_id AND mo.id=r.monitor_id FOR UPDATE;
  SELECT * INTO r FROM studio.studio_trends_monitor_runs x WHERE x.location_id=p_location_id AND x.id=p_run_id FOR UPDATE;
  IF r.status NOT IN ('queued','running') OR NOT EXISTS (
    SELECT 1 FROM studio.studio_trends_monitors x WHERE x.location_id=p_location_id AND x.id=r.monitor_id AND x.consent_version=r.consent_version
  ) THEN RETURN jsonb_build_object('cancelled',false); END IF;
  IF r.status = 'queued' THEN v_n := studio.studio_trends_cancel_runs(p_location_id,r.monitor_id,p_reason,false); END IF;
  IF coalesce(p_pause,false) THEN
    UPDATE studio.studio_trends_monitors x SET status='paused', status_reason=p_reason, version=x.version+1, updated_at=now()
     WHERE x.location_id=p_location_id AND x.id=r.monitor_id AND x.status='active';
  END IF;
  RETURN jsonb_build_object('cancelled',v_n > 0);
END $$;

CREATE FUNCTION studio.studio_trends_begin_run(p_location text, p_run uuid, p_job uuid, p_worker text, p_lease uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r studio.studio_trends_monitor_runs%rowtype; m studio.studio_trends_monitors%rowtype; c studio.studio_trends_monitor_consents%rowtype;
  cur studio.studio_trends_monitor_cursors%rowtype; v_checks jsonb;
BEGIN
  r := studio.studio_trends_fence_lock(p_location,p_run,p_job,p_worker,p_lease);
  IF r.status = 'committed' THEN RETURN jsonb_build_object('outcome','already_committed'); END IF;
  m := studio.studio_trends_fence_authority(r);
  UPDATE studio.studio_trends_monitor_runs x SET status='running', started_at=coalesce(x.started_at,now()) WHERE x.location_id=p_location AND x.id=p_run;
  SELECT * INTO c FROM studio.studio_trends_monitor_consents x WHERE x.location_id=p_location AND x.monitor_id=m.id AND x.version=r.consent_version;
  INSERT INTO studio.studio_trends_monitor_cursors(location_id,monitor_id) VALUES (p_location,m.id) ON CONFLICT DO NOTHING;
  SELECT * INTO cur FROM studio.studio_trends_monitor_cursors x WHERE x.location_id=p_location AND x.monitor_id=m.id;
  SELECT coalesce(jsonb_agg(jsonb_build_object('externalId',d.external_id,'checkpointHours',d.checkpoint_hours,'dueAt',d.due_at,'contenderId',d.contender_id) ORDER BY d.due_at, d.contender_id),'[]'::jsonb)
    INTO v_checks FROM (SELECT p.contender_id, p.checkpoint_hours, p.due_at, ct.external_id FROM studio.studio_trends_observation_plan p
      JOIN studio.studio_trends_contenders ct ON ct.location_id=p.location_id AND ct.id=p.contender_id
     WHERE p.location_id=p_location AND p.monitor_id=m.id AND p.status='planned' AND p.due_at <= now() AND p.window_end >= now()
       AND ct.external_id IS NOT NULL AND ct.visibility <> 'removed' ORDER BY p.due_at, p.contender_id LIMIT 50) d;
  RETURN jsonb_build_object('outcome','ready','runId',r.id,'monitorId',m.id,'mode',r.mode,'app',m.app,'platform',m.platform,'accountType',m.account_type,
    'scope',m.scope,'externalAccountId',m.external_account_id,'connectionId',r.connection_id,'connectionVersion',r.connection_version,'route',m.route,
    'fields',to_jsonb(m.fields),'languages',to_jsonb(m.languages),'markets',to_jsonb(m.markets),'topics',to_jsonb(m.topics),
    'cadenceMinutes',m.cadence_minutes,'dailyCallBudget',m.daily_call_budget,'consentVersion',r.consent_version,'startedBy',m.started_by,
    'evidenceIds',to_jsonb(c.evidence_ids),'operations',to_jsonb(c.operations),'cursor',cur.cursor,'cursorVersion',cur.version,'reservedCalls',r.reserved_units,
    'dueChecks',v_checks);
END $$;

CREATE FUNCTION studio.studio_trends_commit_page(p_location text, p_run uuid, p_job uuid, p_worker text, p_lease uuid, p_expected_cursor_version bigint,
  p_next_cursor text, p_posts jsonb, p_observations jsonb, p_calls integer, p_meta jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  r studio.studio_trends_monitor_runs%rowtype; m studio.studio_trends_monitors%rowtype; cur studio.studio_trends_monitor_cursors%rowtype;
  c studio.studio_trends_contenders%rowtype; v_now timestamptz:=now();
  post jsonb; ob jsonb; v_ext text; v_url text; v_format text; v_author text; v_author_id text; v_published timestamptz; v_vis text; v_display jsonb;
  v_delete_by timestamptz; v_evidence text; v_state text; v_prec text; v_def text; v_metric text; v_value numeric; v_obs_at timestamptz;
  v_age bigint; v_check integer; v_backfill boolean; v_url_re constant text:='^https://[^/?#[:space:][:cntrl:]]+([/?#][^[:space:][:cntrl:]]*)?$';
  v_found_other uuid; v_first boolean; v_ins integer; h integer; v_due timestamptz; v_wend timestamptz; v_removed text; v_nrem integer:=0;
  v_new integer:=0; v_upd integer:=0; v_conflicts integer:=0; v_obs integer:=0; v_unknown integer:=0; v_planned integer:=0; v_done integer:=0;
  v_idle integer; v_next timestamptz; v_seen jsonb:='[]'::jsonb; v_evidence_ids text[];
  v_notification_ids jsonb; v_notification_cutoff timestamptz;
BEGIN
  IF p_expected_cursor_version IS NULL OR p_expected_cursor_version < 1
    OR (p_next_cursor IS NOT NULL AND (char_length(p_next_cursor) > 4096 OR p_next_cursor ~ '[[:cntrl:]]'))
    OR p_posts IS NULL OR jsonb_typeof(p_posts) <> 'array' OR jsonb_array_length(p_posts) > 200
    OR p_observations IS NULL OR jsonb_typeof(p_observations) <> 'array' OR jsonb_array_length(p_observations) > 1000
    OR p_calls IS NULL OR p_calls NOT BETWEEN 0 AND 1000
    OR (p_meta IS NOT NULL AND (jsonb_typeof(p_meta) <> 'object' OR octet_length(p_meta::text) > 8192)) THEN
    RAISE EXCEPTION 'invalid_page' USING ERRCODE='22023';
  END IF;
  r := studio.studio_trends_fence_lock(p_location,p_run,p_job,p_worker,p_lease);
  IF r.status = 'committed' THEN RETURN jsonb_build_object('outcome','already_committed'); END IF;
  m := studio.studio_trends_fence_authority(r);
  INSERT INTO studio.studio_trends_monitor_cursors(location_id,monitor_id) VALUES (p_location,m.id) ON CONFLICT DO NOTHING;
  SELECT * INTO cur FROM studio.studio_trends_monitor_cursors x WHERE x.location_id=p_location AND x.monitor_id=m.id FOR UPDATE;
  IF cur.version IS DISTINCT FROM p_expected_cursor_version THEN
    RETURN jsonb_build_object('outcome','already_committed','reason','stale_cursor');
  END IF;

  SELECT consent.evidence_ids INTO v_evidence_ids FROM studio.studio_trends_monitor_consents consent
    WHERE consent.location_id=p_location AND consent.monitor_id=m.id AND consent.version=r.consent_version;
  v_notification_ids := p_meta->'notifiedVideoIds';
  v_notification_cutoff := studio.studio_trends_try_timestamptz(p_meta->>'notificationCutoff');
  IF v_notification_ids IS NOT NULL AND (
    m.platform <> 'youtube' OR r.mode <> 'discover' OR v_notification_cutoff IS NULL OR v_notification_cutoff > v_now
    OR jsonb_typeof(v_notification_ids) <> 'array'
  ) THEN RAISE EXCEPTION 'invalid_page' USING ERRCODE='22023'; END IF;
  IF v_notification_ids IS NOT NULL AND (
    jsonb_array_length(v_notification_ids) > 25
    OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(v_notification_ids) id WHERE id IS NULL OR id !~ '^[A-Za-z0-9_-]{11}$')
  ) THEN RAISE EXCEPTION 'invalid_page' USING ERRCODE='22023'; END IF;

  -- Posts: upsert contenders, never the review state, the imported source or the user-entered topic, language and market.
  FOR post IN SELECT x FROM jsonb_array_elements(p_posts) x LOOP
    v_ext := post->>'externalId'; v_url := post->>'canonicalUrl'; v_format := coalesce(post->>'format','unknown');
    v_author := nullif(btrim(post->>'author'),''); v_author_id := nullif(btrim(post->>'authorExternalId'),'');
    v_published := CASE WHEN post ? 'publishedAt' AND jsonb_typeof(post->'publishedAt') <> 'null' THEN studio.studio_trends_try_timestamptz(post->>'publishedAt') END;
    v_vis := coalesce(post->>'visibility','visible'); v_display := CASE WHEN jsonb_typeof(post->'displayFields') = 'object' THEN post->'displayFields' END;
    v_delete_by := studio.studio_trends_try_timestamptz(post->>'deleteBy'); v_evidence := post->>'evidenceId';
    IF jsonb_typeof(post) <> 'object' OR v_ext IS NULL OR char_length(v_ext) NOT BETWEEN 1 AND 255 OR v_ext ~ '[[:cntrl:]]'
      OR v_url IS NULL OR char_length(v_url) > 2048 OR v_url !~ v_url_re
      OR v_format NOT IN ('reel','short','long_video','live','image','carousel','text','story','unknown') OR v_vis NOT IN ('visible','hidden','removed')
      OR (v_author IS NOT NULL AND (char_length(v_author) > 200 OR v_author ~ '[[:cntrl:]]'))
      OR (v_author_id IS NOT NULL AND (char_length(v_author_id) > 255 OR v_author_id ~ '[[:cntrl:]]'))
      OR (post ? 'publishedAt' AND jsonb_typeof(post->'publishedAt') <> 'null' AND (v_published IS NULL OR v_published > v_now + interval '5 minutes' OR v_published < timestamptz '2005-01-01'))
      OR (post ? 'displayFields' AND jsonb_typeof(post->'displayFields') NOT IN ('object','null'))
      OR v_delete_by IS NULL OR v_delete_by <= v_now OR v_delete_by > v_now + interval '400 days'
      OR v_evidence IS NULL OR NOT (v_evidence = ANY (v_evidence_ids)) THEN
      RAISE EXCEPTION 'invalid_post' USING ERRCODE='22023';
    END IF;
    SELECT * INTO c FROM studio.studio_trends_contenders x WHERE x.location_id=p_location AND x.platform=m.platform AND x.link_kind='post' AND x.external_id=v_ext FOR UPDATE;
    IF NOT FOUND THEN
      SELECT x.* INTO c FROM studio.studio_trends_contenders x WHERE x.location_id=p_location AND x.canonical_url=v_url FOR UPDATE;
      IF NOT FOUND THEN
        SELECT x.* INTO c FROM studio.studio_trends_contenders x JOIN studio.studio_trends_contender_aliases a ON a.location_id=x.location_id AND a.contender_id=x.id
         WHERE a.location_id=p_location AND a.alias_url=v_url ORDER BY x.created_at, x.id LIMIT 1 FOR UPDATE OF x;
      END IF;
      IF FOUND THEN
        -- A link that a person added without a post id: the monitor learns its identity. Anything else is another post.
        IF c.platform <> m.platform OR c.link_kind <> 'post' OR c.external_id IS NOT NULL THEN v_conflicts := v_conflicts + 1; CONTINUE; END IF;
        UPDATE studio.studio_trends_contenders x SET external_id=v_ext WHERE x.location_id=c.location_id AND x.id=c.id;
        v_upd := v_upd + 1;
      END IF;
    END IF;
    IF c.id IS NULL THEN
      c.id := gen_random_uuid();
      INSERT INTO studio.studio_trends_contenders(location_id,id,app,platform,link_kind,external_id,canonical_url,format,author,evidence_id,provenance,created_by_clerk_user_id)
        VALUES (p_location,c.id,m.app,m.platform,'post',v_ext,v_url,v_format,v_author,v_evidence,'scheduled_monitor',m.started_by);
      INSERT INTO studio.studio_trends_reviews(location_id,contender_id) VALUES (p_location,c.id);
      INSERT INTO studio.studio_trends_review_events(location_id,contender_id,action,from_state,to_state,actor) VALUES (p_location,c.id,'add',NULL,'new',m.started_by);
      INSERT INTO studio.studio_trends_contender_aliases(location_id,alias_url,contender_id) VALUES (p_location,v_url,c.id) ON CONFLICT (location_id,alias_url) DO NOTHING;
      v_new := v_new + 1;
    ELSIF c.external_id IS NOT NULL THEN
      v_upd := v_upd + 1;
    END IF;
    UPDATE studio.studio_trends_contenders x SET
        author = CASE WHEN x.provenance='scheduled_monitor' THEN v_author ELSE x.author END, author_external_id = v_author_id,
        published_at = v_published, format = CASE WHEN x.provenance='scheduled_monitor' THEN v_format ELSE x.format END,
        display_fields = v_display, display_delete_by = v_delete_by,
        visibility = v_vis, deleted_at_provider = CASE WHEN v_vis = 'removed' THEN coalesce(x.deleted_at_provider, v_now) ELSE NULL END,
        monitor_delete_by = greatest(coalesce(x.monitor_delete_by, '-infinity'::timestamptz), v_delete_by), updated_at = v_now
     WHERE x.location_id=p_location AND x.id=c.id RETURNING * INTO c;
    INSERT INTO studio.studio_trends_origins(location_id,contender_id,origin,monitor_id,submitted_url,actor)
      VALUES (p_location,c.id,'monitor',m.id,c.canonical_url,m.started_by) ON CONFLICT (location_id,contender_id,monitor_id) WHERE monitor_id IS NOT NULL DO NOTHING;
    GET DIAGNOSTICS v_ins = ROW_COUNT;
    v_first := v_ins = 1;
    IF v_vis = 'removed' THEN
      UPDATE studio.studio_trends_observation_plan p SET status='missed' WHERE p.location_id=p_location AND p.contender_id=c.id AND p.status='planned';
    ELSIF v_first AND c.published_at IS NOT NULL THEN
      -- Checkpoints still reachable at first sight are planned; earlier ones are not reconstructed.
      FOREACH h IN ARRAY ARRAY[1,3,6,12,24,48,72,168] LOOP
        v_due := c.published_at + h * interval '1 hour'; v_wend := v_due + (h * 0.15) * interval '1 hour';
        IF v_now <= v_wend THEN
          INSERT INTO studio.studio_trends_observation_plan(location_id,contender_id,checkpoint_hours,monitor_id,due_at,window_end)
            VALUES (p_location,c.id,h,m.id,v_due,v_wend) ON CONFLICT DO NOTHING;
          GET DIAGNOSTICS v_ins = ROW_COUNT; v_planned := v_planned + v_ins;
        END IF;
      END LOOP;
    END IF;
  END LOOP;

  -- Removals reported by the provider (asked for but not returned, or reported deleted). Never recorded as a count of zero.
  IF p_meta IS NOT NULL AND jsonb_typeof(p_meta->'removedExternalIds') = 'array' THEN
    IF jsonb_array_length(p_meta->'removedExternalIds') > 200 THEN RAISE EXCEPTION 'invalid_page' USING ERRCODE='22023'; END IF;
    FOR v_removed IN SELECT jsonb_array_elements_text(p_meta->'removedExternalIds') LOOP
      UPDATE studio.studio_trends_contenders x SET visibility='removed', deleted_at_provider=coalesce(x.deleted_at_provider,v_now), updated_at=v_now
       WHERE x.location_id=p_location AND x.platform=m.platform AND x.link_kind='post' AND x.external_id=v_removed
         AND EXISTS (SELECT 1 FROM studio.studio_trends_origins o WHERE o.location_id=x.location_id AND o.contender_id=x.id AND o.monitor_id=m.id)
       RETURNING x.id INTO v_found_other;
      IF v_found_other IS NOT NULL THEN
        v_nrem := v_nrem + 1;
        UPDATE studio.studio_trends_observation_plan p SET status='missed' WHERE p.location_id=p_location AND p.contender_id=v_found_other AND p.status='planned';
        v_found_other := NULL;
      END IF;
    END LOOP;
  END IF;

  -- Observations: stored as given, one row per run, contender and metric; a later correction is a new row, never an overwrite.
  FOR ob IN SELECT x FROM jsonb_array_elements(p_observations) x LOOP
    v_ext := ob->>'externalId'; v_metric := ob->>'metric'; v_state := ob->>'state'; v_prec := coalesce(ob->>'precision','unknown'); v_def := ob->>'definition';
    v_obs_at := studio.studio_trends_try_timestamptz(ob->>'observedAt'); v_delete_by := studio.studio_trends_try_timestamptz(ob->>'deleteBy'); v_evidence := ob->>'evidenceId';
    v_value := CASE WHEN jsonb_typeof(ob->'value') = 'number' THEN (ob->>'value')::numeric END;
    IF jsonb_typeof(ob) <> 'object' OR v_ext IS NULL OR char_length(v_ext) NOT BETWEEN 1 AND 255 OR v_metric IS NULL OR v_metric !~ '^[a-z][a-z0-9_]{0,39}$'
      OR v_state IS NULL OR v_state NOT IN ('observed','hidden','unavailable') OR v_prec NOT IN ('exact','rounded','abbreviated','unknown')
      OR v_def IS NULL OR char_length(v_def) NOT BETWEEN 1 AND 200 OR v_def ~ '[[:cntrl:]]'
      OR (v_state = 'observed') <> (v_value IS NOT NULL) OR (v_value IS NOT NULL AND v_value < 0)
      OR (ob ? 'value' AND jsonb_typeof(ob->'value') NOT IN ('number','null'))
      OR v_obs_at IS NULL OR v_obs_at < r.created_at - interval '5 minutes' OR v_obs_at > v_now + interval '1 minute'
      OR v_delete_by IS NULL OR v_delete_by <= v_obs_at OR v_delete_by <= v_now OR v_delete_by > v_now + interval '400 days'
      OR v_evidence IS NULL OR NOT (v_evidence = ANY (v_evidence_ids)) THEN
      RAISE EXCEPTION 'invalid_observation' USING ERRCODE='22023';
    END IF;
    SELECT x.* INTO c FROM studio.studio_trends_contenders x
     WHERE x.location_id=p_location AND x.platform=m.platform AND x.link_kind='post' AND x.external_id=v_ext
       AND EXISTS (SELECT 1 FROM studio.studio_trends_origins o WHERE o.location_id=x.location_id AND o.contender_id=x.id AND o.monitor_id=m.id) FOR UPDATE OF x;
    IF NOT FOUND THEN v_unknown := v_unknown + 1; CONTINUE; END IF;
    v_age := CASE WHEN c.published_at IS NOT NULL AND v_obs_at >= c.published_at THEN floor(extract(epoch FROM (v_obs_at - c.published_at)))::bigint END;
    v_check := NULL;
    IF v_age IS NOT NULL THEN
      SELECT x.h INTO v_check FROM unnest(ARRAY[1,3,6,12,24,48,72,168]) x(h) WHERE v_age >= x.h * 3600 * 0.85 AND v_age <= x.h * 3600 * 1.15 LIMIT 1;
    END IF;
    -- The first sight of a post that is already older than its first checkpoint's tolerance is a backfill: earlier counts cannot be recovered.
    v_backfill := v_age IS NOT NULL AND v_age > 3600 * 1.15
      AND NOT EXISTS (SELECT 1 FROM studio.studio_trends_observations o WHERE o.location_id=p_location AND o.contender_id=c.id AND o.run_id IS DISTINCT FROM p_run);
    INSERT INTO studio.studio_trends_observations(location_id,contender_id,monitor_id,run_id,metric,definition,precision,state,value,observed_at,published_at,age_seconds,
        checkpoint_hours,is_backfill,evidence_id,connection_version,consent_version,delete_by)
      VALUES (p_location,c.id,m.id,p_run,v_metric,v_def,v_prec,v_state,v_value,v_obs_at,c.published_at,v_age,v_check,v_backfill,v_evidence,r.connection_version,
        r.consent_version,v_delete_by)
      ON CONFLICT (location_id,run_id,contender_id,metric) DO NOTHING;
    GET DIAGNOSTICS v_ins = ROW_COUNT;
    IF v_ins = 1 THEN
      v_obs := v_obs + 1;
      UPDATE studio.studio_trends_contenders x SET monitor_delete_by=greatest(coalesce(x.monitor_delete_by,'-infinity'::timestamptz),v_delete_by) WHERE x.location_id=p_location AND x.id=c.id;
      IF v_check IS NOT NULL THEN
        UPDATE studio.studio_trends_observation_plan p SET status='done', observation_run_id=p_run
         WHERE p.location_id=p_location AND p.contender_id=c.id AND p.checkpoint_hours=v_check AND p.status='planned';
        GET DIAGNOSTICS v_ins = ROW_COUNT; v_done := v_done + v_ins;
      END IF;
    END IF;
  END LOOP;

  -- Budget, cursor, run and monitor state, in this transaction.
  PERFORM studio.studio_trends_budget_settle(r,p_calls,true);
  UPDATE studio.studio_trends_monitor_cursors x SET cursor=p_next_cursor, version=x.version+1, updated_at=v_now WHERE x.location_id=p_location AND x.monitor_id=m.id;
  UPDATE studio.studio_trends_monitor_runs x SET status='committed', cursor_out=p_next_cursor, calls_used=greatest(p_calls,r.calls_used), posts_seen=jsonb_array_length(p_posts),
      observations_written=v_obs, meta=p_meta, finished_at=v_now, started_at=coalesce(x.started_at,v_now) WHERE x.location_id=p_location AND x.id=p_run;
  v_idle := CASE WHEN r.mode <> 'discover' THEN m.idle_streak WHEN v_new > 0 THEN 0 ELSE m.idle_streak + 1 END;
  v_next := CASE WHEN r.mode <> 'discover' THEN m.next_run_at WHEN p_next_cursor IS NOT NULL THEN v_now
    ELSE v_now + least(interval '24 hours', m.cadence_minutes * interval '1 minute' * (2 ^ least(v_idle,4))) END;
  UPDATE studio.studio_trends_monitors x SET last_success_at=v_now, failure_streak=0, backoff_until=NULL, idle_streak=v_idle, next_run_at=v_next, updated_at=v_now
   WHERE x.location_id=p_location AND x.id=m.id;
  IF v_notification_ids IS NOT NULL THEN
    UPDATE studio.studio_trends_notifications n SET processed_at=v_now
     WHERE n.location_id=p_location AND n.monitor_id=m.id AND n.processed_at IS NULL AND n.received_at <= v_notification_cutoff AND v_notification_ids ? n.video_id;
  END IF;
  IF m.platform='youtube' AND EXISTS (SELECT 1 FROM studio.studio_trends_notifications n
      WHERE n.location_id=p_location AND n.monitor_id=m.id AND n.processed_at IS NULL) THEN
    UPDATE studio.studio_trends_monitors x SET next_run_at=least(x.next_run_at,v_now + interval '1 minute')
     WHERE x.location_id=p_location AND x.id=m.id RETURNING x.next_run_at INTO v_next;
  END IF;
  RETURN jsonb_build_object('outcome','committed','postsNew',v_new,'postsUpdated',v_upd,'postsConflicting',v_conflicts,'removed',v_nrem,
    'observationsWritten',v_obs,'observationsSkipped',v_unknown,'checksPlanned',v_planned,'checksDone',v_done,'cursorVersion',cur.version+1,'nextRunAt',v_next);
END $$;

-- Record a failed run. code 'rate_limited' backs the monitor off (retry-after seconds, default 15 min, at most 24 h); 'auth', 'permission' and 'not_found'
-- (the whole target is gone) pause it.
-- Any other code with p_retryable backs off exponentially (5 min x 2^failures, at most 6 h). p_calls settles the reserved calls (a refund when lower).
CREATE FUNCTION studio.studio_trends_fail_run(p_location text, p_run uuid, p_job uuid, p_worker text, p_lease uuid, p_code text, p_retryable boolean,
  p_retry_after_seconds integer, p_calls integer DEFAULT 0, p_pause_reason text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r studio.studio_trends_monitor_runs%rowtype; m studio.studio_trends_monitors%rowtype; v_backoff timestamptz; v_pause text; v_now timestamptz:=now();
BEGIN
  IF p_code IS NULL OR p_code !~ '^[a-z][a-z0-9_]{0,63}$' OR p_calls IS NULL OR p_calls NOT BETWEEN 0 AND 1000
    OR (p_retry_after_seconds IS NOT NULL AND p_retry_after_seconds < 0) OR (p_pause_reason IS NOT NULL AND p_pause_reason !~ '^[a-z][a-z0-9_]{0,63}$') THEN
    RAISE EXCEPTION 'invalid_failure' USING ERRCODE='22023';
  END IF;
  r := studio.studio_trends_fence_lock(p_location,p_run,p_job,p_worker,p_lease);
  IF r.status = 'committed' THEN RETURN jsonb_build_object('outcome','already_committed'); END IF;
  IF r.status IN ('failed','cancelled') THEN RETURN jsonb_build_object('outcome','already_closed'); END IF;
  SELECT * INTO m FROM studio.studio_trends_monitors x WHERE x.location_id=p_location AND x.id=r.monitor_id;
  PERFORM studio.studio_trends_budget_settle(r,p_calls,false);
  UPDATE studio.studio_trends_monitor_runs x SET status='failed', error_code=p_code, calls_used=greatest(p_calls,r.calls_used), finished_at=v_now WHERE x.location_id=p_location AND x.id=p_run;
  IF p_code = 'rate_limited' THEN
    v_backoff := v_now + greatest(60, least(86400, coalesce(p_retry_after_seconds, 900))) * interval '1 second';
  ELSIF coalesce(p_retryable,false) THEN
    v_backoff := v_now + CASE WHEN p_retry_after_seconds IS NOT NULL THEN least(86400, greatest(1, p_retry_after_seconds)) * interval '1 second'
      ELSE least(interval '6 hours', interval '5 minutes' * (2 ^ least(m.failure_streak,6))) END;
  END IF;
  -- not_found here means the whole target is gone (a deleted channel or account): retrying every cadence would only spend calls. A single removed
  -- post is not a failure: the adapter reports it in removedExternalIds and the run commits.
  IF p_code IN ('auth','permission','not_found') AND m.status = 'active' THEN
    v_pause := coalesce(p_pause_reason, CASE p_code WHEN 'auth' THEN 'connection_needs_reconnect' WHEN 'not_found' THEN 'target_not_found' ELSE 'permission_denied' END);
  END IF;
  UPDATE studio.studio_trends_monitors x SET last_error_code=p_code, last_error_at=v_now, failure_streak=x.failure_streak+1,
      backoff_until=coalesce(v_backoff, x.backoff_until), next_run_at=CASE WHEN v_backoff IS NOT NULL AND x.next_run_at IS NOT NULL THEN greatest(x.next_run_at,v_backoff) ELSE x.next_run_at END,
      status=CASE WHEN v_pause IS NOT NULL THEN 'paused' ELSE x.status END, status_reason=CASE WHEN v_pause IS NOT NULL THEN v_pause ELSE x.status_reason END,
      version=CASE WHEN v_pause IS NOT NULL THEN x.version+1 ELSE x.version END, updated_at=v_now
   WHERE x.location_id=p_location AND x.id=r.monitor_id;
  RETURN jsonb_build_object('outcome','failed','paused',v_pause IS NOT NULL,'pauseReason',v_pause,'backoffUntil',v_backoff);
END $$;

-- ---- YouTube WebSub ---------------------------------------------------------------------------------------------------------------

-- A pushed notification marks the monitor due soon (at least a minute out, never before its backoff or budget hold, never on a budget-spent day).
-- It never writes contenders or observations. A duplicate is a no-op.
CREATE FUNCTION studio.studio_trends_record_youtube_notification(p_token_hash text, p_video_id text, p_updated timestamptz) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE sub studio.studio_trends_youtube_subscriptions%rowtype; m studio.studio_trends_monitors%rowtype; v_ins integer; v_due timestamptz; v_day date:=(now() AT TIME ZONE 'UTC')::date; v_used integer;
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' OR p_video_id IS NULL OR p_video_id !~ '^[A-Za-z0-9_-]{11}$'
    OR p_updated IS NULL OR p_updated > now() + interval '1 day' THEN
    RAISE EXCEPTION 'invalid_notification' USING ERRCODE='22023';
  END IF;
  SELECT * INTO sub FROM studio.studio_trends_youtube_subscriptions s WHERE s.callback_token_hash=p_token_hash AND s.status='active' AND s.lease_expires_at > now();
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unknown_subscription'); END IF;
  SELECT * INTO m FROM studio.studio_trends_monitors x WHERE x.location_id=sub.location_id AND x.id=sub.monitor_id FOR UPDATE;
  IF m.status <> 'active' OR NOT EXISTS (SELECT 1 FROM studio.studio_trends_settings s WHERE s.location_id=m.location_id AND s.enabled) THEN
    RETURN jsonb_build_object('outcome','inactive');
  END IF;
  PERFORM 1 FROM studio.studio_trends_youtube_subscriptions s WHERE s.location_id=m.location_id AND s.monitor_id=m.id
    AND s.callback_token_hash=p_token_hash AND s.status='active' AND s.lease_expires_at > now() FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unknown_subscription'); END IF;
  INSERT INTO studio.studio_trends_notifications(location_id,monitor_id,video_id,published_or_updated) VALUES (sub.location_id,sub.monitor_id,p_video_id,p_updated) ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS v_ins = ROW_COUNT;
  IF v_ins = 0 THEN RETURN jsonb_build_object('outcome','duplicate'); END IF;
  SELECT coalesce(u.units,0) INTO v_used FROM (SELECT 1) one LEFT JOIN studio.studio_trends_budget_usage u ON u.location_id=m.location_id AND u.day=v_day AND u.budget_key='monitor:'||m.id;
  v_due := greatest(now() + interval '1 minute', coalesce(m.backoff_until, now()), coalesce(m.budget_hold_until, now()));
  IF v_used >= m.daily_call_budget THEN v_due := greatest(v_due, ((v_day + 1)::timestamp AT TIME ZONE 'UTC')); END IF;
  UPDATE studio.studio_trends_monitors x SET next_run_at=least(x.next_run_at, v_due), updated_at=now() WHERE x.location_id=m.location_id AND x.id=m.id RETURNING * INTO m;
  RETURN jsonb_build_object('outcome','accepted','dueAt',m.next_run_at);
END $$;

-- Subscription upkeep for the worker (T4). The secret is stored only as ciphertext.
CREATE FUNCTION studio.studio_trends_youtube_subscription_save(p_location_id text, p_monitor_id uuid, p_topic_url text, p_callback_token_hash text,
  p_secret_cipher jsonb, p_lease_expires_at timestamptz, p_status text, p_consent_version bigint DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m studio.studio_trends_monitors%rowtype;
BEGIN
  IF p_status IS NULL OR p_status NOT IN ('pending','active') OR p_lease_expires_at IS NULL OR p_lease_expires_at <= now() THEN RAISE EXCEPTION 'invalid_subscription' USING ERRCODE='22023'; END IF;
  SELECT * INTO m FROM studio.studio_trends_monitors x WHERE x.location_id=p_location_id AND x.id=p_monitor_id AND x.platform='youtube' FOR SHARE;
  IF NOT FOUND OR m.status <> 'active' OR p_topic_url IS DISTINCT FROM
    'https://www.youtube.com/xml/feeds/videos.xml?channel_id='||m.external_account_id THEN RETURN false; END IF;
  IF p_consent_version IS NOT NULL AND (m.consent_version <> p_consent_version OR NOT EXISTS (
      SELECT 1 FROM studio.studio_trends_monitor_consents c JOIN studio.studio_trends_settings t ON t.location_id=c.location_id AND t.enabled
       WHERE c.location_id=p_location_id AND c.monitor_id=p_monitor_id AND c.version=p_consent_version AND c.revoked_at IS NULL
    )) THEN RETURN false; END IF;
  INSERT INTO studio.studio_trends_youtube_subscriptions(location_id,monitor_id,topic_url,callback_token_hash,secret_cipher,lease_expires_at,status)
    VALUES (p_location_id,p_monitor_id,p_topic_url,p_callback_token_hash,p_secret_cipher,p_lease_expires_at,p_status)
    ON CONFLICT (location_id,monitor_id) DO UPDATE SET topic_url=excluded.topic_url, callback_token_hash=excluded.callback_token_hash, secret_cipher=excluded.secret_cipher,
      lease_expires_at=excluded.lease_expires_at, status=excluded.status, unsubscribed_at=NULL, updated_at=now()
    WHERE p_consent_version IS NULL OR studio.studio_trends_youtube_subscriptions.status IN ('expired','revoked')
      OR (studio.studio_trends_youtube_subscriptions.status='pending' AND studio.studio_trends_youtube_subscriptions.lease_expires_at <= now())
      OR (studio.studio_trends_youtube_subscriptions.status='active' AND studio.studio_trends_youtube_subscriptions.lease_expires_at <= now() + interval '1 day');
  RETURN FOUND;
END $$;

CREATE FUNCTION studio.studio_trends_youtube_subscription_lookup(p_token_hash text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT coalesce((SELECT jsonb_build_object('locationId',s.location_id,'monitorId',s.monitor_id,'status',s.status,'leaseExpiresAt',s.lease_expires_at,
      'topicUrl',s.topic_url,'secretCipher',s.secret_cipher,'monitorStatus',m.status)
    FROM studio.studio_trends_youtube_subscriptions s JOIN studio.studio_trends_monitors m ON m.location_id=s.location_id AND m.id=s.monitor_id
   WHERE s.callback_token_hash=p_token_hash), 'null'::jsonb)
$$;

-- What the worker should do next: subscribe (active YouTube monitor without a live lease), renew (lease ends within p_within_seconds),
-- unsubscribe (revoked or paused monitors whose subscription is still on).
CREATE FUNCTION studio.studio_trends_youtube_subscriptions_due(p_now timestamptz, p_within_seconds integer, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v jsonb;
BEGIN
  IF p_now IS NULL OR p_within_seconds IS NULL OR p_within_seconds NOT BETWEEN 0 AND 604800 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'invalid_subscription' USING ERRCODE='22023';
  END IF;
  SELECT coalesce(jsonb_agg(t ORDER BY t->>'locationId', t->>'monitorId'),'[]'::jsonb) INTO v FROM (
    SELECT jsonb_build_object('locationId',m.location_id,'monitorId',m.id,'externalAccountId',m.external_account_id,
        'action',CASE WHEN s.location_id IS NULL OR s.status IN ('expired','revoked') OR s.lease_expires_at <= p_now THEN 'subscribe' ELSE 'renew' END) AS t
      FROM studio.studio_trends_monitors m
      JOIN studio.studio_trends_settings st ON st.location_id=m.location_id AND st.enabled
      LEFT JOIN studio.studio_trends_youtube_subscriptions s ON s.location_id=m.location_id AND s.monitor_id=m.id
     WHERE m.platform='youtube' AND m.status='active'
       AND (s.location_id IS NULL OR s.status='expired' OR (s.status='revoked' AND s.unsubscribed_at IS NOT NULL)
         OR (s.status='pending' AND s.lease_expires_at <= p_now)
         OR (s.status='active' AND s.lease_expires_at <= p_now + p_within_seconds * interval '1 second'))
    UNION ALL
    SELECT jsonb_build_object('locationId',s.location_id,'monitorId',s.monitor_id,'externalAccountId',m.external_account_id,'action','unsubscribe')
      FROM studio.studio_trends_youtube_subscriptions s JOIN studio.studio_trends_monitors m ON m.location_id=s.location_id AND m.id=s.monitor_id
     WHERE s.unsubscribed_at IS NULL AND (m.status IN ('revoked','paused') OR s.status='revoked'
       OR NOT EXISTS (SELECT 1 FROM studio.studio_trends_settings t WHERE t.location_id=m.location_id AND t.enabled))
    LIMIT p_limit) x;
  RETURN v;
END $$;

CREATE FUNCTION studio.studio_trends_youtube_subscription_mark(p_location_id text, p_monitor_id uuid, p_status text, p_lease_expires_at timestamptz, p_unsubscribed boolean, p_token_hash text DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF p_status IS NULL OR p_status NOT IN ('pending','active','expired','revoked') THEN RAISE EXCEPTION 'invalid_subscription' USING ERRCODE='22023'; END IF;
  PERFORM 1 FROM studio.studio_trends_monitors m WHERE m.location_id=p_location_id AND m.id=p_monitor_id
    AND (p_status <> 'active' OR (m.status='active' AND EXISTS (SELECT 1 FROM studio.studio_trends_settings t WHERE t.location_id=m.location_id AND t.enabled)))
    AND (NOT coalesce(p_unsubscribed,false) OR m.status <> 'active' OR NOT EXISTS
      (SELECT 1 FROM studio.studio_trends_settings t WHERE t.location_id=m.location_id AND t.enabled) OR EXISTS
      (SELECT 1 FROM studio.studio_trends_youtube_subscriptions s WHERE s.location_id=m.location_id AND s.monitor_id=m.id AND s.status='revoked'))
    FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE studio.studio_trends_youtube_subscriptions s SET status=p_status, lease_expires_at=coalesce(p_lease_expires_at,s.lease_expires_at),
      unsubscribed_at=CASE WHEN coalesce(p_unsubscribed,false) THEN now() ELSE s.unsubscribed_at END, updated_at=now()
   WHERE s.location_id=p_location_id AND s.monitor_id=p_monitor_id
     AND (p_token_hash IS NULL OR (s.callback_token_hash=p_token_hash
       AND ((p_status='expired' AND s.status='pending')
         OR (p_status='active' AND s.status IN ('pending','active') AND s.lease_expires_at > now()))));
  RETURN FOUND;
END $$;

-- ---- Retention --------------------------------------------------------------------------------------------------------------------

-- Runs on every tick, whatever the monitor status and whether Trends is on. Limits each step to p_limit rows. Never deletes shortlisted or
-- imported contenders, Library sources or user notes. A contender that only a monitor found, with no decision beyond new or dismissed and
-- no data left, is removed together with its seen state, aliases and review rows.
CREATE FUNCTION studio.studio_trends_purge_expired(p_now timestamptz, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_missed integer; v_obs integer; v_display integer; v_cont integer; v_notes integer; v_usage integer; v_app_usage integer; v_runs integer;
BEGIN
  IF p_now IS NULL OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 5000 THEN RAISE EXCEPTION 'invalid_purge' USING ERRCODE='22023'; END IF;
  UPDATE studio.studio_trends_observation_plan p SET status='missed'
   WHERE p.status='planned' AND p.window_end < p_now AND (p.location_id,p.contender_id,p.checkpoint_hours) IN
     (SELECT x.location_id,x.contender_id,x.checkpoint_hours FROM studio.studio_trends_observation_plan x WHERE x.status='planned' AND x.window_end < p_now ORDER BY x.window_end LIMIT p_limit);
  GET DIAGNOSTICS v_missed = ROW_COUNT;
  DELETE FROM studio.studio_trends_observations o WHERE (o.location_id,o.id) IN
    (SELECT x.location_id,x.id FROM studio.studio_trends_observations x WHERE x.delete_by <= p_now ORDER BY x.delete_by LIMIT p_limit);
  GET DIAGNOSTICS v_obs = ROW_COUNT;
  UPDATE studio.studio_trends_contenders c SET display_fields=NULL, display_delete_by=NULL, updated_at=now(),
    author=CASE WHEN c.provenance='scheduled_monitor' THEN NULL ELSE c.author END, author_external_id=NULL, published_at=NULL,
    format=CASE WHEN c.provenance='scheduled_monitor' THEN 'unknown' ELSE c.format END
   WHERE c.display_delete_by <= p_now AND (c.location_id,c.id) IN
    (SELECT x.location_id,x.id FROM studio.studio_trends_contenders x WHERE x.display_delete_by <= p_now
     ORDER BY x.display_delete_by LIMIT p_limit);
  GET DIAGNOSTICS v_display = ROW_COUNT;
  WITH gone AS (
    SELECT c.location_id, c.id FROM studio.studio_trends_contenders c
      JOIN studio.studio_trends_reviews rv ON rv.location_id=c.location_id AND rv.contender_id=c.id
     WHERE c.provenance='scheduled_monitor' AND c.monitor_delete_by IS NOT NULL AND c.monitor_delete_by <= p_now AND rv.state IN ('new','dismissed')
       AND NOT EXISTS (SELECT 1 FROM studio.studio_trends_origins o WHERE o.location_id=c.location_id AND o.contender_id=c.id AND o.origin IN ('paste','share'))
       AND NOT EXISTS (SELECT 1 FROM studio.studio_trends_observations ob WHERE ob.location_id=c.location_id AND ob.contender_id=c.id AND ob.delete_by > p_now)
     ORDER BY c.monitor_delete_by LIMIT p_limit FOR UPDATE OF c, rv SKIP LOCKED)
  DELETE FROM studio.studio_trends_contenders c USING gone WHERE c.location_id=gone.location_id AND c.id=gone.id;
  GET DIAGNOSTICS v_cont = ROW_COUNT;
  DELETE FROM studio.studio_trends_notifications n WHERE (n.location_id,n.monitor_id,n.video_id,n.published_or_updated) IN
    (SELECT x.location_id,x.monitor_id,x.video_id,x.published_or_updated FROM studio.studio_trends_notifications x WHERE x.received_at < p_now - interval '14 days' LIMIT p_limit);
  GET DIAGNOSTICS v_notes = ROW_COUNT;
  DELETE FROM studio.studio_trends_budget_usage u WHERE (u.location_id,u.day,u.budget_key) IN
    (SELECT x.location_id,x.day,x.budget_key FROM studio.studio_trends_budget_usage x WHERE x.day < (p_now AT TIME ZONE 'UTC')::date - 8 LIMIT p_limit);
  GET DIAGNOSTICS v_usage = ROW_COUNT;
  DELETE FROM studio.studio_trends_app_usage a WHERE (a.day,a.budget_key) IN
    (SELECT x.day,x.budget_key FROM studio.studio_trends_app_usage x WHERE x.day < (p_now AT TIME ZONE 'UTC')::date - 8 LIMIT p_limit);
  GET DIAGNOSTICS v_app_usage = ROW_COUNT;
  DELETE FROM studio.studio_trends_monitor_runs r WHERE (r.location_id,r.id) IN
    (SELECT x.location_id,x.id FROM studio.studio_trends_monitor_runs x WHERE x.status IN ('committed','failed','cancelled') AND x.finished_at < p_now - interval '90 days' LIMIT p_limit);
  GET DIAGNOSTICS v_runs = ROW_COUNT;
  RETURN jsonb_build_object('planMissed',v_missed,'observationsDeleted',v_obs,'displayCleared',v_display,'contendersDeleted',v_cont,
    'notificationsDeleted',v_notes,'usageDeleted',v_usage + v_app_usage,'runsDeleted',v_runs);
END $$;

-- ---- Phase 4 query contract -------------------------------------------------------------------------------------------------------

-- Non-expired observations observed at or before p_as_of (no look-ahead), for members of a Location where Trends is on and whose monitor consent
-- was not revoked. p_filters (all optional): platform, format, channel (monitor account id), metric, monitorId, contenderId, checkpointHours,
-- backfill (boolean), since and until (observed_at bounds), limit (1..20000, default 5000). Ordered by contender, metric, observed_at, id.
CREATE FUNCTION studio.studio_trends_observation_series(p_location_id text, p_app text, p_user text, p_filters jsonb, p_as_of timestamptz)
RETURNS TABLE (observation_id bigint, contender_id uuid, monitor_id uuid, platform text, format text, channel text, author text, metric text, definition text,
  "precision" text, state text, value numeric, observed_at timestamptz, published_at timestamptz, age_seconds bigint, checkpoint_hours integer,
  is_backfill boolean, evidence_id text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
#variable_conflict use_column
DECLARE f jsonb:=coalesce(p_filters,'{}'::jsonb); v_limit integer; v_since timestamptz; v_until timestamptz; v_monitor uuid; v_contender uuid; v_check integer; v_back boolean;
BEGIN
  PERFORM studio.studio_trends_require_member(p_location_id,p_app,p_user,false);
  PERFORM studio.studio_trends_require_enabled(p_location_id);
  IF p_as_of IS NULL OR jsonb_typeof(f) <> 'object' THEN RAISE EXCEPTION 'invalid_filters' USING ERRCODE='22023'; END IF;
  BEGIN
    v_limit := coalesce((f->>'limit')::integer, 5000);
    v_since := (f->>'since')::timestamptz; v_until := (f->>'until')::timestamptz;
    v_monitor := (f->>'monitorId')::uuid; v_contender := (f->>'contenderId')::uuid;
    v_check := (f->>'checkpointHours')::integer; v_back := (f->>'backfill')::boolean;
  EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'invalid_filters' USING ERRCODE='22023';
  END;
  IF v_limit NOT BETWEEN 1 AND 20000 OR (f ? 'platform' AND f->>'platform' NOT IN ('instagram','tiktok','facebook','youtube')) THEN
    RAISE EXCEPTION 'invalid_filters' USING ERRCODE='22023';
  END IF;
  RETURN QUERY
    SELECT o.id, o.contender_id, o.monitor_id, ct.platform, ct.format, mo.external_account_id, ct.author, o.metric, o.definition, o.precision, o.state, o.value,
        o.observed_at, o.published_at, o.age_seconds, o.checkpoint_hours, o.is_backfill, o.evidence_id
      FROM studio.studio_trends_observations o
      JOIN studio.studio_trends_contenders ct ON ct.location_id=o.location_id AND ct.id=o.contender_id
      JOIN studio.studio_trends_monitors mo ON mo.location_id=o.location_id AND mo.id=o.monitor_id
      JOIN studio.studio_trends_monitor_consents cs ON cs.location_id=o.location_id AND cs.monitor_id=o.monitor_id AND cs.version=o.consent_version
     WHERE o.location_id=p_location_id AND o.observed_at <= p_as_of AND o.delete_by > now() AND cs.revoked_at IS NULL
       AND (NOT f ? 'platform' OR ct.platform = f->>'platform') AND (NOT f ? 'format' OR ct.format = f->>'format')
       AND (NOT f ? 'channel' OR mo.external_account_id = f->>'channel') AND (NOT f ? 'metric' OR o.metric = f->>'metric')
       AND (v_monitor IS NULL OR o.monitor_id = v_monitor) AND (v_contender IS NULL OR o.contender_id = v_contender)
       AND (v_check IS NULL OR o.checkpoint_hours = v_check) AND (v_back IS NULL OR o.is_backfill = v_back)
       AND (v_since IS NULL OR o.observed_at >= v_since) AND (v_until IS NULL OR o.observed_at <= v_until)
     ORDER BY o.contender_id, o.metric, o.observed_at, o.id LIMIT v_limit;
END $$;

-- ---- Privileges --------------------------------------------------------------------------------------------------------------------

REVOKE ALL ON FUNCTION studio.studio_trends_text_list_ok(text[],integer,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_consents_append_only() FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_provider_of(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_try_timestamptz(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_connection_version(text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_connection_usable(text,text,text,text,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_admin_ok(text,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_usage_add(text,date,text,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_min_daily_budget(text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_budget_settle(studio.studio_trends_monitor_runs,integer,boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_cancel_runs(text,uuid,text,boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_connections_revoked(text,text,text[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_fence_lock(text,uuid,uuid,text,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_fence_authority(studio.studio_trends_monitor_runs) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_set_preferences(text,text,text,text[],text[],text[],bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_monitor_save(text,text,text,uuid,bigint,uuid,text,text,text,text,text,text[],text[],text[],text[],integer,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_monitor_start(text,text,text,uuid,bigint,uuid,text[],text[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_monitor_pause(text,text,text,uuid,bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_monitor_resume(text,text,text,uuid,bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_monitor_revoke(text,text,text,uuid,bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_monitor_refresh(text,text,text,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_monitor_list(text,text,text,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_claim_due_monitors(timestamptz,integer,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_dispatch_denied(text,uuid,text,boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_before_request(text,uuid,uuid,text,uuid,boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_begin_run(text,uuid,uuid,text,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_commit_page(text,uuid,uuid,text,uuid,bigint,text,jsonb,jsonb,integer,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_fail_run(text,uuid,uuid,text,uuid,text,boolean,integer,integer,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_record_youtube_notification(text,text,timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_youtube_subscription_save(text,uuid,text,text,jsonb,timestamptz,text,bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_youtube_subscription_lookup(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_youtube_subscriptions_due(timestamptz,integer,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_youtube_subscription_mark(text,uuid,text,timestamptz,boolean,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_purge_expired(timestamptz,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_observation_series(text,text,text,jsonb,timestamptz) FROM PUBLIC;
DO $$
DECLARE f text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN
    FOREACH f IN ARRAY ARRAY[
      'studio.studio_trends_set_preferences(text,text,text,text[],text[],text[],bigint)',
      'studio.studio_trends_monitor_save(text,text,text,uuid,bigint,uuid,text,text,text,text,text,text[],text[],text[],text[],integer,integer)',
      'studio.studio_trends_monitor_start(text,text,text,uuid,bigint,uuid,text[],text[])',
      'studio.studio_trends_monitor_pause(text,text,text,uuid,bigint)',
      'studio.studio_trends_monitor_resume(text,text,text,uuid,bigint)',
      'studio.studio_trends_monitor_revoke(text,text,text,uuid,bigint)',
      'studio.studio_trends_monitor_refresh(text,text,text,uuid)',
      'studio.studio_trends_monitor_list(text,text,text,uuid)',
      'studio.studio_trends_claim_due_monitors(timestamptz,integer,jsonb)',
      'studio.studio_trends_dispatch_denied(text,uuid,text,boolean)',
      'studio.studio_trends_before_request(text,uuid,uuid,text,uuid,boolean)',
      'studio.studio_trends_begin_run(text,uuid,uuid,text,uuid)',
      'studio.studio_trends_commit_page(text,uuid,uuid,text,uuid,bigint,text,jsonb,jsonb,integer,jsonb)',
      'studio.studio_trends_fail_run(text,uuid,uuid,text,uuid,text,boolean,integer,integer,text)',
      'studio.studio_trends_record_youtube_notification(text,text,timestamptz)',
      'studio.studio_trends_youtube_subscription_save(text,uuid,text,text,jsonb,timestamptz,text,bigint)',
      'studio.studio_trends_youtube_subscription_lookup(text)',
      'studio.studio_trends_youtube_subscriptions_due(timestamptz,integer,integer)',
      'studio.studio_trends_youtube_subscription_mark(text,uuid,text,timestamptz,boolean,text)',
      'studio.studio_trends_purge_expired(timestamptz,integer)',
      'studio.studio_trends_observation_series(text,text,text,jsonb,timestamptz)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
    END LOOP;
  END IF;
END $$;

COMMIT;
