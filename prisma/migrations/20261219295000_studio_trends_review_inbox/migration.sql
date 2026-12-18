-- Studio Trends phase 2: review inbox and safe link import.
-- Purely additive. A contender is a link that a team member added by hand. Nothing here fetches, monitors,
-- scores or processes anything, and no function creates a studio_jobs row, a summary request or a notice.
-- Error codes: 42501 not a member / not an admin, 55000 trends_disabled, 40001 version conflict or illegal
-- transition (the current {"state","version"} is in the error DETAIL), 23505 request_key_reused,
-- 22023 malformed input, P0002 contender not found in this Location.
BEGIN;

CREATE TABLE studio.studio_trends_settings (
  location_id text PRIMARY KEY REFERENCES public."Location"(id) ON DELETE CASCADE,
  app text NOT NULL CHECK (app IN ('estio','substo')),
  enabled boolean NOT NULL DEFAULT false,
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_by_clerk_user_id text NOT NULL CHECK (btrim(updated_by_clerk_user_id) <> ''),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE studio.studio_trends_contenders (
  location_id text NOT NULL REFERENCES public."Location"(id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  app text NOT NULL CHECK (app IN ('estio','substo')),
  platform text NOT NULL CHECK (platform IN ('instagram','tiktok','facebook','youtube')),
  link_kind text NOT NULL CHECK (link_kind IN ('post','profile','short_link')),
  external_id text CHECK (external_id IS NULL OR (char_length(external_id) BETWEEN 1 AND 255 AND external_id !~ '[[:cntrl:]]')),
  canonical_url text NOT NULL CHECK (char_length(canonical_url) <= 2048 AND canonical_url ~ '^https://[^/?#[:space:][:cntrl:]]+([/?#][^[:space:][:cntrl:]]*)?$'),
  format text NOT NULL CHECK (format IN ('reel','short','long_video','live','image','carousel','text','story','unknown')),
  author text CHECK (author IS NULL OR (char_length(author) BETWEEN 1 AND 200 AND author !~ '[[:cntrl:]]')),
  evidence_id text NOT NULL CHECK (char_length(evidence_id) BETWEEN 1 AND 200 AND evidence_id !~ '[[:cntrl:]]'),
  provenance text NOT NULL DEFAULT 'manual_link' CHECK (provenance = 'manual_link'),
  topic text CHECK (topic IS NULL OR (char_length(topic) BETWEEN 1 AND 80 AND topic !~ '[[:cntrl:]]')),
  language text CHECK (language IS NULL OR language ~ '^[a-z]{2,3}(-[A-Z]{2})?$'),
  market text CHECK (market IS NULL OR (char_length(market) BETWEEN 1 AND 80 AND market !~ '[[:cntrl:]]')),
  created_by_clerk_user_id text NOT NULL CHECK (btrim(created_by_clerk_user_id) <> ''),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (location_id, id)
);
CREATE UNIQUE INDEX studio_trends_contenders_external_idx
  ON studio.studio_trends_contenders (location_id, platform, link_kind, external_id) WHERE external_id IS NOT NULL;
CREATE UNIQUE INDEX studio_trends_contenders_canonical_idx ON studio.studio_trends_contenders (location_id, canonical_url);
CREATE INDEX studio_trends_contenders_feed_idx ON studio.studio_trends_contenders (location_id, created_at DESC, id DESC);
CREATE INDEX studio_trends_contenders_creator_idx ON studio.studio_trends_contenders (location_id, platform, lower(author));

CREATE TABLE studio.studio_trends_contender_aliases (
  location_id text NOT NULL,
  alias_url text NOT NULL CHECK (char_length(alias_url) <= 2048 AND alias_url ~ '^https://[^/?#[:space:][:cntrl:]]+([/?#][^[:space:][:cntrl:]]*)?$'),
  contender_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (location_id, alias_url),
  FOREIGN KEY (location_id, contender_id) REFERENCES studio.studio_trends_contenders (location_id, id) ON DELETE CASCADE
);
CREATE INDEX studio_trends_aliases_contender_idx ON studio.studio_trends_contender_aliases (location_id, contender_id);

CREATE TABLE studio.studio_trends_origins (
  location_id text NOT NULL,
  id bigint GENERATED ALWAYS AS IDENTITY,
  contender_id uuid NOT NULL,
  origin text NOT NULL CHECK (origin IN ('paste','share')),
  request_key uuid NOT NULL,
  submitted_url text NOT NULL CHECK (char_length(submitted_url) <= 2048 AND submitted_url ~ '^https://[^/?#[:space:][:cntrl:]]+([/?#][^[:space:][:cntrl:]]*)?$'),
  actor text NOT NULL CHECK (btrim(actor) <> ''),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (location_id, id),
  UNIQUE (location_id, request_key),
  FOREIGN KEY (location_id, contender_id) REFERENCES studio.studio_trends_contenders (location_id, id) ON DELETE CASCADE
);
CREATE INDEX studio_trends_origins_contender_idx ON studio.studio_trends_origins (location_id, contender_id, id);

CREATE TABLE studio.studio_trends_reviews (
  location_id text NOT NULL,
  contender_id uuid NOT NULL,
  state text NOT NULL DEFAULT 'new' CHECK (state IN ('new','shortlisted','dismissed','imported')),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  previous_state text CHECK (previous_state IS NULL OR previous_state IN ('new','shortlisted','dismissed','imported')),
  decided_by text,
  decided_at timestamptz,
  dismiss_reason text CHECK (dismiss_reason IS NULL OR (state = 'dismissed' AND dismiss_reason IN ('off_topic','already_seen','low_quality','other'))),
  source_record_id uuid,
  PRIMARY KEY (location_id, contender_id),
  FOREIGN KEY (location_id, contender_id) REFERENCES studio.studio_trends_contenders (location_id, id) ON DELETE CASCADE,
  FOREIGN KEY (location_id, source_record_id) REFERENCES studio.studio_records (location_id, id) ON DELETE SET NULL (source_record_id)
);
CREATE INDEX studio_trends_reviews_state_idx ON studio.studio_trends_reviews (location_id, state);
CREATE INDEX studio_trends_reviews_source_idx ON studio.studio_trends_reviews (location_id, source_record_id) WHERE source_record_id IS NOT NULL;

CREATE TABLE studio.studio_trends_review_events (
  location_id text NOT NULL,
  id bigint GENERATED ALWAYS AS IDENTITY,
  contender_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('add','shortlist','dismiss','restore','import')),
  from_state text,
  to_state text NOT NULL,
  reason text,
  actor text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (location_id, id),
  FOREIGN KEY (location_id, contender_id) REFERENCES studio.studio_trends_contenders (location_id, id) ON DELETE CASCADE
);
CREATE INDEX studio_trends_review_events_contender_idx ON studio.studio_trends_review_events (location_id, contender_id, id);

CREATE TABLE studio.studio_trends_seen (
  location_id text NOT NULL,
  contender_id uuid NOT NULL,
  clerk_user_id text NOT NULL CHECK (btrim(clerk_user_id) <> ''),
  app text NOT NULL CHECK (app IN ('estio','substo')),
  seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (location_id, contender_id, clerk_user_id),
  FOREIGN KEY (location_id, contender_id) REFERENCES studio.studio_trends_contenders (location_id, id) ON DELETE CASCADE
);

-- Feedback rows are append-only. Deleting a Location or contender still cascades.
CREATE FUNCTION studio.studio_trends_events_append_only() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN RAISE EXCEPTION 'Trends review events are append-only' USING ERRCODE='55000'; END $$;
CREATE TRIGGER studio_trends_events_append_only BEFORE UPDATE ON studio.studio_trends_review_events
  FOR EACH ROW EXECUTE FUNCTION studio.studio_trends_events_append_only();

REVOKE ALL ON studio.studio_trends_settings, studio.studio_trends_contenders, studio.studio_trends_contender_aliases,
  studio.studio_trends_origins, studio.studio_trends_reviews, studio.studio_trends_review_events, studio.studio_trends_seen
  FROM PUBLIC;
-- Portable PostgreSQL: the legacy API roles are revoked only where they exist.
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=r) THEN
      EXECUTE format('REVOKE ALL ON studio.studio_trends_settings, studio.studio_trends_contenders, studio.studio_trends_contender_aliases,
        studio.studio_trends_origins, studio.studio_trends_reviews, studio.studio_trends_review_events, studio.studio_trends_seen FROM %I', r);
    END IF;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION studio.studio_trends_events_append_only() FROM PUBLIC;

-- Membership fence. Locks the same-realm role, user and Location rows (as the Library import fence does), checks the
-- profile, and returns the role ('ADMIN' or 'MEMBER'). Platform-admin access without a membership row does not count.
CREATE FUNCTION studio.studio_trends_require_member(p_location_id text, p_app text, p_user text, p_admin boolean DEFAULT false)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_role text;
BEGIN
  IF p_location_id IS NULL OR btrim(p_location_id)='' OR p_app IS NULL OR p_app NOT IN ('estio','substo')
    OR p_user IS NULL OR btrim(p_user)='' THEN
    RAISE EXCEPTION 'invalid_principal' USING ERRCODE='22023';
  END IF;
  SELECT m.role::text INTO v_role
    FROM public."UserLocationRole" m
    JOIN public."User" u ON u.id=m."userId"
    JOIN public."Location" l ON l.id=m."locationId"
   WHERE m."locationId"=p_location_id AND u."clerkId"=p_user AND u."authRealm"::text=p_app AND l."authRealm"::text=p_app
   FOR SHARE OF m,u,l;
  IF v_role IS NULL THEN RAISE EXCEPTION 'not_member' USING ERRCODE='42501'; END IF;
  PERFORM studio.platform_require_active_profile(p_app,p_user);
  IF coalesce(p_admin,false) AND v_role<>'ADMIN' THEN RAISE EXCEPTION 'admin_required' USING ERRCODE='42501'; END IF;
  RETURN v_role;
END $$;

-- Mutations need the Location switch on. The share lock makes a concurrent switch-off wait for, or fence, this write.
CREATE FUNCTION studio.studio_trends_require_enabled(p_location_id text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM 1 FROM studio.studio_trends_settings s WHERE s.location_id=p_location_id AND s.enabled FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'trends_disabled' USING ERRCODE='55000'; END IF;
END $$;

-- p_expected_version 0 means "no settings row yet". Turning Trends off keeps every row.
CREATE FUNCTION studio.studio_trends_set_enabled(p_location_id text, p_app text, p_user text, p_enabled boolean, p_expected_version bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s studio.studio_trends_settings%rowtype;
BEGIN
  PERFORM studio.studio_trends_require_member(p_location_id,p_app,p_user,true);
  IF p_enabled IS NULL OR p_expected_version IS NULL OR p_expected_version < 0 THEN
    RAISE EXCEPTION 'invalid_settings' USING ERRCODE='22023';
  END IF;
  IF p_expected_version = 0 THEN
    INSERT INTO studio.studio_trends_settings(location_id,app,enabled,version,updated_by_clerk_user_id)
      VALUES (p_location_id,p_app,p_enabled,1,p_user) ON CONFLICT (location_id) DO NOTHING RETURNING * INTO s;
  ELSE
    UPDATE studio.studio_trends_settings x SET enabled=p_enabled, version=x.version+1, updated_by_clerk_user_id=p_user, updated_at=now()
      WHERE x.location_id=p_location_id AND x.version=p_expected_version RETURNING * INTO s;
  END IF;
  IF s.location_id IS NULL THEN
    SELECT * INTO s FROM studio.studio_trends_settings x WHERE x.location_id=p_location_id;
    RAISE EXCEPTION 'version_conflict' USING ERRCODE='40001',
      DETAIL=jsonb_build_object('enabled',coalesce(s.enabled,false),'version',coalesce(s.version,0))::text;
  END IF;
  RETURN jsonb_build_object('enabled',s.enabled,'version',s.version);
END $$;

CREATE FUNCTION studio.studio_trends_submit_link(p_location_id text, p_app text, p_user text, p_request_key uuid, p_origin text,
  p_platform text, p_link_kind text, p_external_id text, p_canonical_url text, p_submitted_url text, p_format text,
  p_author text, p_evidence_id text, p_topic text, p_language text, p_market text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_ext text:=nullif(btrim(p_external_id),''); v_author text:=nullif(btrim(p_author),'');
  v_topic text:=nullif(btrim(p_topic),''); v_language text:=nullif(btrim(p_language),''); v_market text:=nullif(btrim(p_market),'');
  v_url_re constant text:='^https://[^/?#[:space:][:cntrl:]]+([/?#][^[:space:][:cntrl:]]*)?$';
  v_id uuid; v_created boolean:=false; o studio.studio_trends_origins%rowtype; rv studio.studio_trends_reviews%rowtype;
BEGIN
  PERFORM studio.studio_trends_require_member(p_location_id,p_app,p_user,false);
  PERFORM studio.studio_trends_require_enabled(p_location_id);
  IF p_request_key IS NULL OR p_origin IS NULL OR p_origin NOT IN ('paste','share')
    OR p_platform IS NULL OR p_platform NOT IN ('instagram','tiktok','facebook','youtube')
    OR p_link_kind IS NULL OR p_link_kind NOT IN ('post','profile','short_link')
    OR p_format IS NULL OR p_format NOT IN ('reel','short','long_video','live','image','carousel','text','story','unknown')
    OR p_canonical_url IS NULL OR char_length(p_canonical_url)>2048 OR p_canonical_url !~ v_url_re
    OR p_submitted_url IS NULL OR char_length(p_submitted_url)>2048 OR p_submitted_url !~ v_url_re
    OR (v_ext IS NOT NULL AND (char_length(v_ext)>255 OR v_ext ~ '[[:cntrl:]]'))
    OR (v_author IS NOT NULL AND (char_length(v_author)>200 OR v_author ~ '[[:cntrl:]]'))
    OR p_evidence_id IS NULL OR btrim(p_evidence_id)='' OR char_length(p_evidence_id)>200 OR p_evidence_id ~ '[[:cntrl:]]'
    OR (v_topic IS NOT NULL AND (char_length(v_topic)>80 OR v_topic ~ '[[:cntrl:]]'))
    OR (v_market IS NOT NULL AND (char_length(v_market)>80 OR v_market ~ '[[:cntrl:]]'))
    OR (v_language IS NOT NULL AND v_language !~ '^[a-z]{2,3}(-[A-Z]{2})?$') THEN
    RAISE EXCEPTION 'invalid_link' USING ERRCODE='22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('trends-intake:'||p_location_id,0));

  SELECT * INTO o FROM studio.studio_trends_origins x WHERE x.location_id=p_location_id AND x.request_key=p_request_key;
  IF FOUND THEN
    IF o.submitted_url IS DISTINCT FROM p_submitted_url OR o.actor IS DISTINCT FROM p_user THEN
      RAISE EXCEPTION 'request_key_reused' USING ERRCODE='23505';
    END IF;
    SELECT * INTO rv FROM studio.studio_trends_reviews r WHERE r.location_id=p_location_id AND r.contender_id=o.contender_id;
    RETURN jsonb_build_object('contenderId',o.contender_id,
      'created',NOT EXISTS (SELECT 1 FROM studio.studio_trends_origins e WHERE e.location_id=p_location_id AND e.contender_id=o.contender_id AND e.id<o.id),
      'state',rv.state,'version',rv.version);
  END IF;

  IF v_ext IS NOT NULL THEN
    SELECT c.id INTO v_id FROM studio.studio_trends_contenders c
     WHERE c.location_id=p_location_id AND c.platform=p_platform AND c.link_kind=p_link_kind AND c.external_id=v_ext;
  END IF;
  IF v_id IS NULL THEN
    SELECT c.id INTO v_id FROM studio.studio_trends_contenders c WHERE c.location_id=p_location_id AND c.canonical_url=p_canonical_url;
  END IF;
  IF v_id IS NULL THEN
    SELECT a.contender_id INTO v_id FROM studio.studio_trends_contender_aliases a
     WHERE a.location_id=p_location_id AND a.alias_url IN (p_canonical_url,p_submitted_url) ORDER BY a.created_at, a.alias_url LIMIT 1;
  END IF;

  IF v_id IS NULL THEN
    v_id:=gen_random_uuid(); v_created:=true;
    INSERT INTO studio.studio_trends_contenders(location_id,id,app,platform,link_kind,external_id,canonical_url,format,author,evidence_id,
      topic,language,market,created_by_clerk_user_id)
      VALUES (p_location_id,v_id,p_app,p_platform,p_link_kind,v_ext,p_canonical_url,p_format,v_author,p_evidence_id,v_topic,v_language,v_market,p_user);
    INSERT INTO studio.studio_trends_reviews(location_id,contender_id) VALUES (p_location_id,v_id);
    INSERT INTO studio.studio_trends_review_events(location_id,contender_id,action,from_state,to_state,actor)
      VALUES (p_location_id,v_id,'add',NULL,'new',p_user);
  END IF;
  INSERT INTO studio.studio_trends_origins(location_id,contender_id,origin,request_key,submitted_url,actor)
    VALUES (p_location_id,v_id,p_origin,p_request_key,p_submitted_url,p_user);
  INSERT INTO studio.studio_trends_contender_aliases(location_id,alias_url,contender_id)
    SELECT p_location_id,u,v_id FROM (SELECT DISTINCT unnest(ARRAY[p_canonical_url,p_submitted_url]) u) x
    ON CONFLICT (location_id,alias_url) DO NOTHING;
  SELECT * INTO rv FROM studio.studio_trends_reviews r WHERE r.location_id=p_location_id AND r.contender_id=v_id;
  RETURN jsonb_build_object('contenderId',v_id,'created',v_created,'state',rv.state,'version',rv.version);
END $$;

CREATE FUNCTION studio.studio_trends_decide(p_location_id text, p_app text, p_user text, p_contender_id uuid, p_action text,
  p_expected_version bigint, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE rv studio.studio_trends_reviews%rowtype; v_reason text:=nullif(btrim(p_reason),''); v_to text; v_legal boolean:=false;
BEGIN
  PERFORM studio.studio_trends_require_member(p_location_id,p_app,p_user,false);
  PERFORM studio.studio_trends_require_enabled(p_location_id);
  IF p_contender_id IS NULL OR p_action IS NULL OR p_action NOT IN ('shortlist','dismiss','restore')
    OR p_expected_version IS NULL OR p_expected_version < 1
    OR (v_reason IS NOT NULL AND (p_action<>'dismiss' OR v_reason NOT IN ('off_topic','already_seen','low_quality','other'))) THEN
    RAISE EXCEPTION 'invalid_decision' USING ERRCODE='22023';
  END IF;
  SELECT * INTO rv FROM studio.studio_trends_reviews r WHERE r.location_id=p_location_id AND r.contender_id=p_contender_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'contender_not_found' USING ERRCODE='P0002'; END IF;
  IF p_action='shortlist' THEN v_legal:=rv.state IN ('new','dismissed'); v_to:='shortlisted';
  ELSIF p_action='dismiss' THEN v_legal:=rv.state IN ('new','shortlisted'); v_to:='dismissed';
  ELSE v_legal:=rv.state IN ('shortlisted','dismissed'); v_to:=CASE WHEN rv.previous_state IN ('new','shortlisted','dismissed') THEN rv.previous_state ELSE 'new' END;
  END IF;
  IF rv.version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'version_conflict' USING ERRCODE='40001', DETAIL=jsonb_build_object('state',rv.state,'version',rv.version)::text;
  END IF;
  IF NOT v_legal THEN
    RAISE EXCEPTION 'illegal_transition' USING ERRCODE='40001', DETAIL=jsonb_build_object('state',rv.state,'version',rv.version)::text;
  END IF;
  INSERT INTO studio.studio_trends_review_events(location_id,contender_id,action,from_state,to_state,reason,actor)
    VALUES (p_location_id,p_contender_id,p_action,rv.state,v_to,v_reason,p_user);
  UPDATE studio.studio_trends_reviews r SET state=v_to, previous_state=rv.state, version=rv.version+1, decided_by=p_user, decided_at=now(),
    dismiss_reason=CASE WHEN v_to='dismissed' THEN v_reason END
   WHERE r.location_id=p_location_id AND r.contender_id=p_contender_id RETURNING * INTO rv;
  RETURN jsonb_build_object('state',rv.state,'version',rv.version);
END $$;

-- Seeing is per member and never changes the team decision.
CREATE FUNCTION studio.studio_trends_mark_seen(p_location_id text, p_app text, p_user text, p_contender_ids uuid[])
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE n integer;
BEGIN
  PERFORM studio.studio_trends_require_member(p_location_id,p_app,p_user,false);
  PERFORM studio.studio_trends_require_enabled(p_location_id);
  IF p_contender_ids IS NULL OR cardinality(p_contender_ids) > 100 OR array_position(p_contender_ids,NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'invalid_ids' USING ERRCODE='22023';
  END IF;
  INSERT INTO studio.studio_trends_seen(location_id,contender_id,clerk_user_id,app)
    SELECT c.location_id,c.id,p_user,p_app FROM studio.studio_trends_contenders c
     WHERE c.location_id=p_location_id AND c.id = ANY(p_contender_ids) ORDER BY c.id
    ON CONFLICT (location_id,contender_id,clerk_user_id) DO UPDATE SET seen_at=now();
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- Creates or reuses exactly one Library source and starts no work: no studio_jobs row, summary request or notice.
CREATE FUNCTION studio.studio_trends_import_link(p_location_id text, p_app text, p_user text, p_contender_id uuid, p_expected_version bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  rv studio.studio_trends_reviews%rowtype; c studio.studio_trends_contenders%rowtype;
  v_urls text[]; v_video text; v_re text; v_source uuid; v_reused boolean:=true; v_title text; v_platform text; v_payload jsonb; v_kind text; v_format text;
BEGIN
  PERFORM studio.studio_trends_require_member(p_location_id,p_app,p_user,false);
  PERFORM studio.studio_trends_require_enabled(p_location_id);
  IF p_contender_id IS NULL OR p_expected_version IS NULL OR p_expected_version < 1 THEN
    RAISE EXCEPTION 'invalid_import' USING ERRCODE='22023';
  END IF;
  SELECT * INTO rv FROM studio.studio_trends_reviews r WHERE r.location_id=p_location_id AND r.contender_id=p_contender_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'contender_not_found' USING ERRCODE='P0002'; END IF;
  -- A second click returns the same live source, whatever version the caller holds.
  IF rv.state='imported' AND rv.source_record_id IS NOT NULL THEN
    PERFORM 1 FROM studio.studio_records s WHERE s.location_id=p_location_id AND s.id=rv.source_record_id AND s.deleted_at IS NULL FOR KEY SHARE;
    IF FOUND THEN
      RETURN jsonb_build_object('recordId',rv.source_record_id,'reused',true,'state',rv.state,'version',rv.version);
    END IF;
  END IF;
  IF rv.version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'version_conflict' USING ERRCODE='40001', DETAIL=jsonb_build_object('state',rv.state,'version',rv.version)::text;
  END IF;
  SELECT * INTO c FROM studio.studio_trends_contenders x WHERE x.location_id=p_location_id AND x.id=p_contender_id;
  SELECT coalesce(array_agg(a.alias_url),'{}') || c.canonical_url INTO v_urls
    FROM studio.studio_trends_contender_aliases a WHERE a.location_id=p_location_id AND a.contender_id=p_contender_id;
  IF c.platform='youtube' AND c.link_kind='post' AND c.external_id ~ '^[A-Za-z0-9_-]{11}$' THEN
    v_video:=c.external_id;
    -- Same expression as importStudioLibrary.
    v_re:='^https?://(?:(?:www|m)[.])?(?:youtu[.]be/'||v_video||'(?:[?/#]|$)|youtube[.]com/(?:watch[?](?:[^#]*&)?v='||v_video||'(?:[&#]|$)|(?:shorts|live|embed)/'||v_video||'(?:[?/#]|$)))';
  ELSE v_re:='^$'; END IF;

  -- The same lock as the direct Library import, so both paths see each other's sources.
  PERFORM pg_advisory_xact_lock(hashtextextended('library-import:'||p_location_id,0));
  SELECT s.id INTO v_source FROM studio.studio_records s
   WHERE s.location_id=p_location_id AND s.kind IN ('reference','channel') AND s.deleted_at IS NULL
     AND (s.source_url = ANY(v_urls) OR s.payload->>'url' = ANY(v_urls) OR s.payload->>'sourceUrl' = ANY(v_urls)
       OR (v_video IS NOT NULL AND coalesce(s.source_url,s.payload->>'url',s.payload->>'sourceUrl','') ~ v_re))
   ORDER BY s.created_at, s.id LIMIT 1 FOR KEY SHARE;

  IF v_source IS NULL THEN
    v_reused:=false; v_source:=gen_random_uuid();
    v_platform:=CASE c.platform WHEN 'instagram' THEN 'Instagram' WHEN 'tiktok' THEN 'TikTok' WHEN 'facebook' THEN 'Facebook' ELSE 'YouTube' END;
    v_title:=left(CASE WHEN c.author IS NOT NULL THEN c.author||' on '||v_platform ELSE v_platform||' link' END,180);
    -- Library vocabulary: a profile is a channel; post formats use the Library's own labels. The raw value stays as trendsFormat.
    v_kind:=CASE WHEN c.link_kind='profile' THEN 'channel' ELSE 'reference' END;
    v_format:=CASE WHEN c.link_kind='profile' THEN 'channel' WHEN c.format IN ('short','reel') THEN c.format
      WHEN c.format IN ('long_video','live') OR c.platform='youtube' THEN 'video' ELSE 'post' END;
    v_payload:=jsonb_strip_nulls(jsonb_build_object('url',c.canonical_url,'platform',c.platform,'format',v_format,'trendsFormat',c.format,'channelName',c.author,
      'summaryStatus','not_generated','linkOnly',true,'trendsContenderId',c.id,
      'importEvidence',jsonb_build_object('origin','studio_trends','enrichmentStatus','link_only')));
    PERFORM studio.studio_save_record(p_location_id,v_source,v_kind,v_title,v_payload,0,p_user);
  END IF;

  INSERT INTO studio.studio_trends_review_events(location_id,contender_id,action,from_state,to_state,actor)
    VALUES (p_location_id,p_contender_id,'import',rv.state,'imported',p_user);
  UPDATE studio.studio_trends_reviews r SET state='imported', previous_state=rv.state, version=rv.version+1, decided_by=p_user,
    decided_at=now(), dismiss_reason=NULL, source_record_id=v_source
   WHERE r.location_id=p_location_id AND r.contender_id=p_contender_id RETURNING * INTO rv;
  RETURN jsonb_build_object('recordId',v_source,'reused',v_reused,'state',rv.state,'version',rv.version);
END $$;

REVOKE ALL ON FUNCTION studio.studio_trends_require_member(text,text,text,boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_require_enabled(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_set_enabled(text,text,text,boolean,bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_submit_link(text,text,text,uuid,text,text,text,text,text,text,text,text,text,text,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_decide(text,text,text,uuid,text,bigint,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_mark_seen(text,text,text,uuid[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_import_link(text,text,text,uuid,bigint) FROM PUBLIC;
DO $$
DECLARE f text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN
    FOREACH f IN ARRAY ARRAY['studio.studio_trends_set_enabled(text,text,text,boolean,bigint)','studio.studio_trends_submit_link(text,text,text,uuid,text,text,text,text,text,text,text,text,text,text,text,text)','studio.studio_trends_decide(text,text,text,uuid,text,bigint,text)','studio.studio_trends_mark_seen(text,text,text,uuid[])','studio.studio_trends_import_link(text,text,text,uuid,bigint)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
    END LOOP;
  END IF;
END $$;

COMMIT;
