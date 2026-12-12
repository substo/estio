CREATE TABLE studio.studio_knowledge_paste_submissions (
  location_id text NOT NULL REFERENCES public."Location"(id),
  id uuid NOT NULL,
  subject_id uuid NOT NULL,
  topic_id uuid NOT NULL,
  actor_app text NOT NULL CHECK (actor_app IN ('estio', 'substo')),
  actor_clerk_user_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (location_id, id)
);

CREATE TABLE studio.studio_knowledge_paste_versions (
  location_id text NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  submission_id uuid NOT NULL,
  byte_length integer NOT NULL CHECK (byte_length BETWEEN 1 AND 5000000),
  sha256 bytea NOT NULL CHECK (octet_length(sha256) = 32),
  PRIMARY KEY (location_id, id),
  UNIQUE (location_id, submission_id),
  FOREIGN KEY (location_id, submission_id) REFERENCES studio.studio_knowledge_paste_submissions(location_id, id)
);

CREATE TABLE studio.studio_knowledge_paste_units (
  location_id text NOT NULL,
  version_id uuid NOT NULL,
  ordinal integer NOT NULL CHECK (ordinal >= 0),
  byte_start integer NOT NULL CHECK (byte_start >= 0),
  body bytea NOT NULL CHECK (octet_length(body) BETWEEN 1 AND 32768),
  PRIMARY KEY (location_id, version_id, ordinal),
  FOREIGN KEY (location_id, version_id) REFERENCES studio.studio_knowledge_paste_versions(location_id, id)
);

ALTER TABLE studio.studio_knowledge_paste_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio.studio_knowledge_paste_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio.studio_knowledge_paste_units ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION studio.studio_reject_knowledge_paste_edit() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'Stored paste content is immutable' USING ERRCODE = '55000';
END $$;

CREATE TRIGGER studio_knowledge_paste_submissions_immutable BEFORE UPDATE OR DELETE
  ON studio.studio_knowledge_paste_submissions FOR EACH ROW EXECUTE FUNCTION studio.studio_reject_knowledge_paste_edit();
CREATE TRIGGER studio_knowledge_paste_versions_immutable BEFORE UPDATE OR DELETE
  ON studio.studio_knowledge_paste_versions FOR EACH ROW EXECUTE FUNCTION studio.studio_reject_knowledge_paste_edit();
CREATE TRIGGER studio_knowledge_paste_units_immutable BEFORE UPDATE OR DELETE
  ON studio.studio_knowledge_paste_units FOR EACH ROW EXECUTE FUNCTION studio.studio_reject_knowledge_paste_edit();

-- Paste intake accepts an authenticated, UTF-8 encoded body. It records a receipt
-- even when no device or model is available. Section processing uses this receipt.
CREATE FUNCTION studio.studio_queue_knowledge_intake(
  p_location text, p_app text, p_actor text, p_subject uuid, p_topic uuid, p_submission uuid, p_content bytea
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  prior record;
  content_size integer := octet_length(p_content);
  content_hash bytea;
  topic uuid := coalesce(p_topic, p_subject);
  version_id uuid;
  unit_start integer := 0;
  unit_end integer;
  unit_number integer := 0;
  delimiter integer;
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location, p_app, p_actor, false);
  IF p_submission IS NULL OR content_size IS NULL OR content_size NOT BETWEEN 1 AND 5000000 THEN
    RAISE EXCEPTION 'Invalid paste submission' USING ERRCODE = '22023';
  END IF;

  content_hash := sha256(p_content);
  PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-paste:' || p_location || ':' || p_submission, 0));
  SELECT s.actor_app, s.actor_clerk_user_id, s.subject_id, s.topic_id, v.sha256, v.byte_length INTO prior
  FROM studio.studio_knowledge_paste_submissions s
  JOIN studio.studio_knowledge_paste_versions v ON (v.location_id, v.submission_id) = (s.location_id, s.id)
  WHERE s.location_id = p_location AND s.id = p_submission;
  IF FOUND THEN
    IF (prior.actor_app, prior.actor_clerk_user_id, prior.subject_id, prior.topic_id, prior.sha256, prior.byte_length)
      IS DISTINCT FROM (p_app, p_actor, p_subject, topic, content_hash, content_size) THEN
      RAISE EXCEPTION 'Paste submission ID already used' USING ERRCODE = '23505';
    END IF;
    RETURN p_submission;
  END IF;

  -- Verify placement at submission time. Preserve that placement if the topic is later removed.
  PERFORM 1 FROM studio.studio_knowledge_topics
  WHERE location_id = p_location AND id = p_subject AND subject_id = id FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Subject unavailable' USING ERRCODE = 'P0002'; END IF;
  PERFORM 1 FROM studio.studio_knowledge_topics
  WHERE location_id = p_location AND id = topic AND subject_id = p_subject FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Topic unavailable' USING ERRCODE = 'P0002'; END IF;

  INSERT INTO studio.studio_knowledge_paste_submissions (location_id, id, subject_id, topic_id, actor_app, actor_clerk_user_id)
  VALUES (p_location, p_submission, p_subject, topic, p_app, p_actor);
  INSERT INTO studio.studio_knowledge_paste_versions (location_id, submission_id, byte_length, sha256)
  VALUES (p_location, p_submission, content_size, content_hash) RETURNING id INTO version_id;

  WHILE unit_start < content_size LOOP
    unit_end := least(unit_start + 32768, content_size);
    IF unit_end < content_size THEN
      -- Prefer a paragraph boundary in the latter half of this window. Keep the delimiter.
      delimiter := position(decode('0d0a0d0a', 'hex') IN substring(p_content FROM unit_start + 16385 FOR 16384));
      IF delimiter > 0 THEN
        unit_end := unit_start + 16384 + delimiter + 3;
      ELSE
        delimiter := position(decode('0a0a', 'hex') IN substring(p_content FROM unit_start + 16385 FOR 16384));
        IF delimiter > 0 THEN unit_end := unit_start + 16384 + delimiter + 1; END IF;
      END IF;
      -- A hard cut must start the next unit at a UTF-8 code point.
      WHILE get_byte(p_content, unit_end) BETWEEN 128 AND 191 LOOP
        unit_end := unit_end - 1;
      END LOOP;
    END IF;
    INSERT INTO studio.studio_knowledge_paste_units (location_id, version_id, ordinal, byte_start, body)
    VALUES (p_location, version_id, unit_number, unit_start, substring(p_content FROM unit_start + 1 FOR unit_end - unit_start));
    unit_start := unit_end;
    unit_number := unit_number + 1;
  END LOOP;
  RETURN p_submission;
END $$;

REVOKE ALL ON FUNCTION studio.studio_reject_knowledge_paste_edit() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION studio.studio_queue_knowledge_intake(text,text,text,uuid,uuid,uuid,bytea) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION studio.studio_queue_knowledge_intake(text,text,text,uuid,uuid,uuid,bytea) TO service_role;
GRANT SELECT ON studio.studio_knowledge_paste_submissions, studio.studio_knowledge_paste_versions,
  studio.studio_knowledge_paste_units TO service_role;
