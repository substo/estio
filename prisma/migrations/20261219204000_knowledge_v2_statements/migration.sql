-- Add inactive Knowledge v2 storage. Legacy readers and writers remain authoritative.
CREATE TABLE studio.studio_knowledge_statements (
  location_id text NOT NULL REFERENCES public."Location"(id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  legacy_insight_id uuid,
  subject_id uuid,
  topic_id uuid,
  status text NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'superseded')),
  -- The original source key can identify a Library record or an excerpt.
  source_id uuid,
  authority text NOT NULL CHECK (authority = ANY(studio.studio_knowledge_authorities())),
  lens text,
  valid_from timestamptz,
  payload jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(payload) = 'object'),
  superseded_by uuid,
  head_revision bigint NOT NULL,
  PRIMARY KEY (location_id, id),
  FOREIGN KEY (location_id, legacy_insight_id) REFERENCES studio.studio_knowledge_insights(location_id, id),
  FOREIGN KEY (location_id, topic_id) REFERENCES studio.studio_knowledge_topics(location_id, id),
  FOREIGN KEY (location_id, topic_id, subject_id) REFERENCES studio.studio_knowledge_topics(location_id, id, subject_id),
  FOREIGN KEY (location_id, superseded_by) REFERENCES studio.studio_knowledge_statements(location_id, id)
    DEFERRABLE INITIALLY DEFERRED,
  CHECK (legacy_insight_id IS NULL OR legacy_insight_id = id),
  CHECK (subject_id IS NULL OR topic_id IS NOT NULL),
  CHECK (legacy_insight_id IS NOT NULL OR status <> 'approved' OR subject_id IS NOT NULL)
);

CREATE TABLE studio.studio_knowledge_statement_revisions (
  location_id text NOT NULL REFERENCES public."Location"(id),
  statement_id uuid NOT NULL,
  revision_no bigint NOT NULL CHECK (revision_no > 0),
  full_text text NOT NULL,
  levels jsonb CHECK (levels IS NULL OR jsonb_typeof(levels) = 'object'),
  level_state text,
  reason text NOT NULL,
  original_status text NOT NULL CHECK (original_status IN ('pending', 'approved', 'rejected', 'superseded')),
  actor_clerk_user_id text,
  actor_app text CHECK (actor_app IN ('estio', 'substo')),
  created_at timestamptz,
  created_xact_id xid8 NOT NULL,
  PRIMARY KEY (location_id, statement_id, revision_no),
  FOREIGN KEY (location_id, statement_id) REFERENCES studio.studio_knowledge_statements(location_id, id)
);

-- Only the Statement's own revision can satisfy its head, even when revision numbers repeat.
ALTER TABLE studio.studio_knowledge_statements
  ADD CONSTRAINT studio_knowledge_statement_head_fk FOREIGN KEY (location_id, id, head_revision)
    REFERENCES studio.studio_knowledge_statement_revisions(location_id, statement_id, revision_no)
    DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE studio.studio_knowledge_statement_evidence (
  location_id text NOT NULL REFERENCES public."Location"(id),
  statement_id uuid NOT NULL,
  revision_no bigint NOT NULL,
  evidence_id uuid NOT NULL DEFAULT gen_random_uuid(),
  legacy_evidence_id uuid,
  excerpt_id uuid,
  source_id uuid,
  payload jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(payload) = 'object'),
  -- Save the descriptors used by the citation at capture time, including source, quote and position.
  snapshot jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(snapshot) = 'object'),
  authority text NOT NULL CHECK (authority = ANY(studio.studio_knowledge_authorities())),
  relation text NOT NULL DEFAULT 'unspecified',
  actor_clerk_user_id text,
  actor_app text CHECK (actor_app IN ('estio', 'substo')),
  captured_at timestamptz,
  PRIMARY KEY (location_id, statement_id, revision_no, evidence_id),
  FOREIGN KEY (location_id, statement_id, revision_no)
    REFERENCES studio.studio_knowledge_statement_revisions(location_id, statement_id, revision_no),
  FOREIGN KEY (location_id, excerpt_id) REFERENCES studio.studio_knowledge_excerpts(location_id, id),
  FOREIGN KEY (location_id, legacy_evidence_id) REFERENCES studio.studio_knowledge_evidence(location_id, id),
  CHECK (legacy_evidence_id IS NULL OR legacy_evidence_id = evidence_id)
);

CREATE INDEX studio_knowledge_statements_topic_idx ON studio.studio_knowledge_statements(location_id, topic_id, subject_id);
CREATE INDEX studio_knowledge_statements_successor_idx ON studio.studio_knowledge_statements(location_id, superseded_by);
CREATE INDEX studio_knowledge_statements_legacy_idx ON studio.studio_knowledge_statements(location_id, legacy_insight_id);
CREATE INDEX studio_knowledge_statement_evidence_excerpt_idx
  ON studio.studio_knowledge_statement_evidence(location_id, excerpt_id);
CREATE INDEX studio_knowledge_statement_evidence_legacy_idx
  ON studio.studio_knowledge_statement_evidence(location_id, legacy_evidence_id);

CREATE FUNCTION studio.studio_stamp_knowledge_revision() RETURNS trigger
LANGUAGE plpgsql SET search_path TO '' AS $$
BEGIN
  NEW.created_xact_id := pg_current_xact_id();
  RETURN NEW;
END $$;

CREATE FUNCTION studio.studio_check_knowledge_revision_evidence() RETURNS trigger
LANGUAGE plpgsql SET search_path TO '' AS $$
DECLARE revision_xact_id xid8;
BEGIN
  SELECT r.created_xact_id INTO revision_xact_id
  FROM studio.studio_knowledge_statement_revisions r
  WHERE (r.location_id, r.statement_id, r.revision_no) = (NEW.location_id, NEW.statement_id, NEW.revision_no);
  -- Reject a row invisible to this transaction even if a concurrent insert can satisfy the foreign key.
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Knowledge revision unavailable for evidence' USING ERRCODE = '23503';
  END IF;
  IF revision_xact_id <> pg_current_xact_id() THEN
    RAISE EXCEPTION 'Cannot add evidence to a sealed Knowledge revision' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION studio.studio_reject_knowledge_history_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path TO '' AS $$
BEGIN
  RAISE EXCEPTION 'Knowledge revision history is immutable' USING ERRCODE = '55000';
END $$;

CREATE TRIGGER studio_stamp_knowledge_revision BEFORE INSERT ON studio.studio_knowledge_statement_revisions
  FOR EACH ROW EXECUTE FUNCTION studio.studio_stamp_knowledge_revision();
CREATE TRIGGER studio_check_knowledge_revision_evidence BEFORE INSERT ON studio.studio_knowledge_statement_evidence
  FOR EACH ROW EXECUTE FUNCTION studio.studio_check_knowledge_revision_evidence();
CREATE TRIGGER studio_seal_knowledge_revisions BEFORE UPDATE OR DELETE ON studio.studio_knowledge_statement_revisions
  FOR EACH ROW EXECUTE FUNCTION studio.studio_reject_knowledge_history_mutation();
CREATE TRIGGER studio_seal_knowledge_evidence BEFORE UPDATE OR DELETE ON studio.studio_knowledge_statement_evidence
  FOR EACH ROW EXECUTE FUNCTION studio.studio_reject_knowledge_history_mutation();
CREATE TRIGGER studio_preserve_knowledge_revisions BEFORE TRUNCATE ON studio.studio_knowledge_statement_revisions
  FOR EACH STATEMENT EXECUTE FUNCTION studio.studio_reject_knowledge_history_mutation();
CREATE TRIGGER studio_preserve_knowledge_evidence BEFORE TRUNCATE ON studio.studio_knowledge_statement_evidence
  FOR EACH STATEMENT EXECUTE FUNCTION studio.studio_reject_knowledge_history_mutation();

ALTER TABLE studio.studio_knowledge_statements ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio.studio_knowledge_statement_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio.studio_knowledge_statement_evidence ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON studio.studio_knowledge_statements, studio.studio_knowledge_statement_revisions,
  studio.studio_knowledge_statement_evidence FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION studio.studio_stamp_knowledge_revision(), studio.studio_check_knowledge_revision_evidence(),
  studio.studio_reject_knowledge_history_mutation() FROM PUBLIC, anon, authenticated, service_role;
