BEGIN;

ALTER TABLE studio.studio_trends_settings
  ADD COLUMN ranking_rules jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(ranking_rules) = 'object');

CREATE TABLE studio.studio_trends_personal_preferences (
  location_id text NOT NULL REFERENCES public."Location"(id) ON DELETE CASCADE,
  actor text NOT NULL,
  version bigint NOT NULL CHECK (version > 0),
  preferences jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (location_id, actor)
);

CREATE TABLE studio.studio_trends_feedback_events (
  location_id text NOT NULL,
  contender_id uuid NOT NULL,
  actor text NOT NULL,
  action text NOT NULL,
  usefulness text,
  review_version bigint NOT NULL CHECK (review_version > 0),
  version bigint NOT NULL CHECK (version > 0),
  request_key uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (location_id, actor, request_key),
  UNIQUE (location_id, contender_id, actor, action, version),
  FOREIGN KEY (location_id, contender_id) REFERENCES studio.studio_trends_contenders(location_id, id) ON DELETE CASCADE,
  CHECK ((action = 'used_as_idea' AND usefulness IS NULL AND version = 1)
      OR (action = 'usefulness' AND usefulness IS NOT NULL AND usefulness IN ('useful', 'not_useful')))
);

ALTER TABLE studio.studio_trends_personal_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio.studio_trends_feedback_events ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION studio.studio_trends_ranking_list_ok(p_values jsonb, p_max integer, p_len integer, p_language boolean DEFAULT false)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
BEGIN
  IF jsonb_typeof(p_values) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
  RETURN jsonb_array_length(p_values) <= p_max AND NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_values) AS x(value)
    WHERE jsonb_typeof(value) <> 'string' OR char_length(btrim(value #>> '{}')) NOT BETWEEN 1 AND p_len
      OR value #>> '{}' ~ '[[:cntrl:]]' OR (p_language AND value #>> '{}' !~ '^[a-z]{2,3}(-[A-Z]{2})?$')
  );
END $$;

CREATE FUNCTION studio.studio_trends_read_ranking_preferences(p_location_id text, p_app text, p_user text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
  PERFORM studio.studio_trends_require_member(p_location_id,p_app,p_user);
  PERFORM studio.studio_trends_require_enabled(p_location_id);
  SELECT jsonb_build_object(
    'team', s.ranking_rules || jsonb_build_object('version',s.version,'topics',s.topics,'markets',s.markets,'languages',s.languages),
    'personal', coalesce(p.preferences, '{}') || jsonb_build_object('version',coalesce(p.version,0))
  ) INTO STRICT result
  FROM studio.studio_trends_settings s LEFT JOIN studio.studio_trends_personal_preferences p
    ON p.location_id=s.location_id AND p.actor=p_user
  WHERE s.location_id=p_location_id AND s.app=p_app;
  RETURN result;
END $$;

CREATE FUNCTION studio.studio_trends_set_ranking_preferences(p_location_id text, p_app text, p_user text,
  p_scope text, p_expected_version bigint, p_preferences jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE new_version bigint;
BEGIN
  IF p_scope IS NULL OR p_scope NOT IN ('team','personal') OR p_expected_version IS NULL OR p_expected_version < 0
    OR jsonb_typeof(p_preferences) IS DISTINCT FROM 'object' OR octet_length(p_preferences::text) > 16000
    OR (p_preferences - ARRAY['topics','markets','languages','excludedTopics','excludedMarkets','excludedLanguages','aliases']) <> '{}'
    OR NOT studio.studio_trends_ranking_list_ok(p_preferences->'topics',20,80)
    OR NOT studio.studio_trends_ranking_list_ok(p_preferences->'markets',20,80)
    OR NOT studio.studio_trends_ranking_list_ok(p_preferences->'languages',10,12,true)
    OR NOT studio.studio_trends_ranking_list_ok(p_preferences->'excludedTopics',20,80)
    OR NOT studio.studio_trends_ranking_list_ok(p_preferences->'excludedMarkets',20,80)
    OR NOT studio.studio_trends_ranking_list_ok(p_preferences->'excludedLanguages',10,12,true)
    OR jsonb_typeof(p_preferences->'aliases') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'invalid_preferences' USING ERRCODE='22023';
  END IF;
  IF jsonb_array_length(p_preferences->'aliases') > 20 OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_preferences->'aliases') AS x(value)
    WHERE CASE WHEN jsonb_typeof(value)='object' THEN
      (value - ARRAY['topic','phrases']) <> '{}' OR NOT studio.studio_trends_ranking_list_ok(jsonb_build_array(value->'topic'),1,80)
        OR NOT studio.studio_trends_ranking_list_ok(value->'phrases',8,80)
      ELSE true END
  ) THEN
    RAISE EXCEPTION 'invalid_aliases' USING ERRCODE='22023';
  END IF;
  PERFORM studio.studio_trends_require_member(p_location_id,p_app,p_user,p_scope='team');
  IF p_scope='team' THEN
    -- Lock through UPDATE. Taking a shared settings lock first would deadlock simultaneous admin edits.
    UPDATE studio.studio_trends_settings s SET
      topics=ARRAY(SELECT jsonb_array_elements_text(p_preferences->'topics')),
      markets=ARRAY(SELECT jsonb_array_elements_text(p_preferences->'markets')),
      languages=ARRAY(SELECT jsonb_array_elements_text(p_preferences->'languages')),
      ranking_rules=p_preferences - ARRAY['topics','markets','languages'],
      version=s.version+1, updated_by_clerk_user_id=p_user, updated_at=clock_timestamp()
      WHERE s.location_id=p_location_id AND s.app=p_app AND s.enabled AND s.version=p_expected_version
      RETURNING s.version INTO new_version;
    IF new_version IS NULL THEN PERFORM studio.studio_trends_require_enabled(p_location_id); END IF;
  ELSE
    PERFORM studio.studio_trends_require_enabled(p_location_id);
    IF p_expected_version=0 THEN
      INSERT INTO studio.studio_trends_personal_preferences(location_id,actor,version,preferences)
        VALUES (p_location_id,p_user,1,p_preferences) ON CONFLICT DO NOTHING
        RETURNING version INTO new_version;
    ELSE
      UPDATE studio.studio_trends_personal_preferences p
        SET preferences=p_preferences, version=p.version+1, updated_at=clock_timestamp()
        WHERE p.location_id=p_location_id AND p.actor=p_user AND p.version=p_expected_version
        RETURNING p.version INTO new_version;
    END IF;
  END IF;
  IF new_version IS NULL THEN RAISE EXCEPTION 'version_conflict' USING ERRCODE='40001'; END IF;
  RETURN p_preferences || jsonb_build_object('version',new_version);
END $$;

CREATE FUNCTION studio.studio_trends_feedback_value(p_event studio.studio_trends_feedback_events)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT CASE WHEN p_event.version IS NOT NULL THEN
    jsonb_build_object('action',p_event.action,'value',p_event.usefulness,'version',p_event.version,'recordedAt',p_event.recorded_at)
  END
$$;

CREATE FUNCTION studio.studio_trends_feedback_review(p_location_id text,p_app text,p_contender_id uuid)
RETURNS studio.studio_trends_reviews LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE contender studio.studio_trends_contenders%rowtype;
DECLARE review studio.studio_trends_reviews%rowtype;
BEGIN
  SELECT c.* INTO contender FROM studio.studio_trends_contenders c
  WHERE c.location_id=p_location_id AND c.app=p_app AND c.id=p_contender_id
  FOR SHARE;
  IF contender.id IS NULL OR contender.visibility<>'visible' OR contender.deleted_at_provider IS NOT NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE='P0002';
  END IF;
  SELECT r.* INTO review FROM studio.studio_trends_reviews r
  WHERE r.location_id=p_location_id AND r.contender_id=p_contender_id
  FOR UPDATE;
  IF review.version IS NULL OR (contender.provenance='scheduled_monitor'
    AND (contender.monitor_delete_by IS NULL OR contender.monitor_delete_by<=clock_timestamp())) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE='P0002';
  END IF;
  RETURN review;
END $$;

CREATE FUNCTION studio.studio_trends_read_feedback(p_location_id text,p_app text,p_user text,p_contender_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE review_version bigint;
BEGIN
  PERFORM studio.studio_trends_require_member(p_location_id,p_app,p_user);
  PERFORM studio.studio_trends_require_enabled(p_location_id);
  SELECT r.version INTO review_version FROM studio.studio_trends_reviews r
  JOIN studio.studio_trends_contenders c ON c.location_id=r.location_id AND c.id=r.contender_id
  WHERE c.location_id=p_location_id AND c.app=p_app AND c.id=p_contender_id
    AND c.visibility='visible' AND c.deleted_at_provider IS NULL
    AND (c.provenance='manual_link' OR c.monitor_delete_by > clock_timestamp());
  IF review_version IS NULL THEN RAISE EXCEPTION 'not_found' USING ERRCODE='P0002'; END IF;
  RETURN jsonb_build_object('reviewVersion',review_version,
    'usedAsIdea',(SELECT studio.studio_trends_feedback_value(e) FROM studio.studio_trends_feedback_events e
      WHERE e.location_id=p_location_id AND e.contender_id=p_contender_id AND e.actor=p_user AND e.action='used_as_idea'),
    'usefulness',(SELECT studio.studio_trends_feedback_value(e) FROM studio.studio_trends_feedback_events e
      WHERE e.location_id=p_location_id AND e.contender_id=p_contender_id AND e.actor=p_user AND e.action='usefulness'
      ORDER BY e.version DESC LIMIT 1));
END $$;

CREATE FUNCTION studio.studio_trends_record_feedback(p_location_id text,p_app text,p_user text,p_contender_id uuid,
  p_request_key uuid,p_action text,p_usefulness text,p_review_version bigint,p_expected_version bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE receipt studio.studio_trends_feedback_events%rowtype; review studio.studio_trends_reviews%rowtype; current_version bigint;
BEGIN
  IF p_request_key IS NULL OR p_review_version IS NULL OR p_review_version < 1 OR p_expected_version IS NULL OR p_expected_version < 0
    OR ((p_action='used_as_idea' AND p_usefulness IS NULL AND p_expected_version=0)
      OR (p_action='usefulness' AND p_usefulness IN ('useful','not_useful'))) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'invalid_feedback' USING ERRCODE='22023';
  END IF;
  PERFORM studio.studio_trends_require_member(p_location_id,p_app,p_user);
  PERFORM studio.studio_trends_require_enabled(p_location_id);
  PERFORM pg_advisory_xact_lock(hashtextextended(jsonb_build_array('trends-feedback',p_location_id,p_user,p_request_key)::text,0));
  review := studio.studio_trends_feedback_review(p_location_id,p_app,p_contender_id);
  SELECT * INTO receipt FROM studio.studio_trends_feedback_events e
    WHERE e.location_id=p_location_id AND e.actor=p_user AND e.request_key=p_request_key;
  IF FOUND THEN
    IF (receipt.contender_id,receipt.action,receipt.usefulness,receipt.review_version,receipt.version)
      IS DISTINCT FROM (p_contender_id,p_action,p_usefulness,p_review_version,p_expected_version+1) THEN
      RAISE EXCEPTION 'request_key_reused' USING ERRCODE='23505';
    END IF;
    RETURN studio.studio_trends_feedback_value(receipt);
  END IF;
  SELECT coalesce(max(e.version),0) INTO current_version FROM studio.studio_trends_feedback_events e
    WHERE e.location_id=p_location_id AND e.contender_id=p_contender_id AND e.actor=p_user AND e.action=p_action;
  IF review.version<>p_review_version OR current_version<>p_expected_version THEN
    RAISE EXCEPTION 'version_conflict' USING ERRCODE='40001';
  END IF;
  INSERT INTO studio.studio_trends_feedback_events(location_id,contender_id,actor,action,usefulness,review_version,version,request_key)
    VALUES(p_location_id,p_contender_id,p_user,p_action,p_usefulness,p_review_version,p_expected_version+1,p_request_key)
    RETURNING * INTO receipt;
  RETURN studio.studio_trends_feedback_value(receipt);
END $$;

REVOKE ALL ON studio.studio_trends_personal_preferences, studio.studio_trends_feedback_events FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_trends_ranking_list_ok(jsonb,integer,integer,boolean),
  studio.studio_trends_feedback_value(studio.studio_trends_feedback_events), studio.studio_trends_feedback_review(text,text,uuid),
  studio.studio_trends_read_ranking_preferences(text,text,text), studio.studio_trends_set_ranking_preferences(text,text,text,text,bigint,jsonb),
  studio.studio_trends_read_feedback(text,text,text,uuid), studio.studio_trends_record_feedback(text,text,text,uuid,uuid,text,text,bigint,bigint)
FROM PUBLIC;

DO $$
DECLARE role_name text;
DECLARE fn text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','estio_app') LOOP
    EXECUTE format('REVOKE ALL ON studio.studio_trends_personal_preferences, studio.studio_trends_feedback_events FROM %I',role_name);
    FOREACH fn IN ARRAY ARRAY[
      'studio.studio_trends_ranking_list_ok(jsonb,integer,integer,boolean)',
      'studio.studio_trends_feedback_value(studio.studio_trends_feedback_events)',
      'studio.studio_trends_feedback_review(text,text,uuid)',
      'studio.studio_trends_read_ranking_preferences(text,text,text)',
      'studio.studio_trends_set_ranking_preferences(text,text,text,text,bigint,jsonb)',
      'studio.studio_trends_read_feedback(text,text,text,uuid)',
      'studio.studio_trends_record_feedback(text,text,text,uuid,uuid,text,text,bigint,bigint)'
    ] LOOP
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I',fn,role_name);
    END LOOP;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='estio_app') THEN
    GRANT EXECUTE ON FUNCTION studio.studio_trends_read_ranking_preferences(text,text,text),
      studio.studio_trends_set_ranking_preferences(text,text,text,text,bigint,jsonb),
      studio.studio_trends_read_feedback(text,text,text,uuid),
      studio.studio_trends_record_feedback(text,text,text,uuid,uuid,text,text,bigint,bigint) TO estio_app;
  END IF;
END $$;

COMMIT;
