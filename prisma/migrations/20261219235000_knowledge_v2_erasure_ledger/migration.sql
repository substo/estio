-- Source identity survives ordinary deletion. These IDs contain no source bytes or fingerprints.
ALTER TABLE studio.studio_knowledge_subject_sources
  ADD COLUMN original_watch_id uuid,
  ADD COLUMN original_library_id uuid;

UPDATE studio.studio_knowledge_subject_sources
SET original_watch_id=watch_id,original_library_id=library_record_id
WHERE watch_id IS NOT NULL OR library_record_id IS NOT NULL;

CREATE INDEX studio_knowledge_source_original_watch ON studio.studio_knowledge_subject_sources(location_id,original_watch_id)
  WHERE original_watch_id IS NOT NULL;
CREATE INDEX studio_knowledge_source_original_library ON studio.studio_knowledge_subject_sources(location_id,original_library_id)
  WHERE original_library_id IS NOT NULL;

ALTER TABLE studio.studio_knowledge_removed_library ADD COLUMN original_watch_id uuid;
ALTER TABLE studio.studio_knowledge_source_suggestions ADD COLUMN original_watch_id uuid;
UPDATE studio.studio_knowledge_source_suggestions SET original_watch_id=created_watch_id WHERE created_watch_id IS NOT NULL;

CREATE FUNCTION studio.studio_keep_knowledge_source_identity() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF TG_TABLE_NAME='studio_knowledge_subject_sources' THEN
    NEW.original_watch_id:=coalesce(NEW.watch_id,CASE WHEN TG_OP='UPDATE' THEN OLD.original_watch_id END);
    NEW.original_library_id:=coalesce(NEW.library_record_id,CASE WHEN TG_OP='UPDATE' THEN OLD.original_library_id END);
  ELSIF TG_TABLE_NAME='studio_knowledge_source_suggestions' THEN
    NEW.original_watch_id:=coalesce(NEW.created_watch_id,CASE WHEN TG_OP='UPDATE' THEN OLD.original_watch_id END);
  ELSE
    SELECT (r.payload#>>'{knowledgeWatch,id}')::uuid INTO NEW.original_watch_id
    FROM studio.studio_records r WHERE (r.location_id,r.id)=(NEW.location_id,NEW.record_id)
      AND r.payload#>>'{knowledgeWatch,id}' ~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER studio_keep_knowledge_source_identity BEFORE INSERT OR UPDATE ON studio.studio_knowledge_subject_sources
  FOR EACH ROW EXECUTE FUNCTION studio.studio_keep_knowledge_source_identity();
CREATE TRIGGER studio_keep_knowledge_source_suggestion_identity BEFORE INSERT OR UPDATE ON studio.studio_knowledge_source_suggestions
  FOR EACH ROW EXECUTE FUNCTION studio.studio_keep_knowledge_source_identity();
CREATE TRIGGER studio_keep_knowledge_removed_library_identity BEFORE INSERT ON studio.studio_knowledge_removed_library
  FOR EACH ROW EXECUTE FUNCTION studio.studio_keep_knowledge_source_identity();
REVOKE ALL ON FUNCTION studio.studio_keep_knowledge_source_identity() FROM PUBLIC,anon,authenticated,service_role;

CREATE TABLE studio.studio_knowledge_erasure_requests (
  location_id text NOT NULL,
  id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('paste','watch','library')),
  original_id uuid NOT NULL,
  actor_app text NOT NULL,
  actor_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  database_applied_at timestamptz,
  PRIMARY KEY (location_id,id),
  UNIQUE (location_id,kind,original_id)
);

CREATE TABLE studio.studio_knowledge_erasure_dependencies (
  location_id text NOT NULL,
  request_id uuid NOT NULL,
  kind text NOT NULL,
  address text NOT NULL,
  PRIMARY KEY (location_id,request_id,kind,address),
  FOREIGN KEY (location_id,request_id) REFERENCES studio.studio_knowledge_erasure_requests(location_id,id)
);
CREATE INDEX studio_knowledge_erasure_fence ON studio.studio_knowledge_erasure_dependencies(location_id,kind,address);

CREATE TABLE studio.studio_knowledge_erasure_receipts (
  location_id text NOT NULL,
  request_id uuid NOT NULL,
  store text NOT NULL CHECK (store IN ('object','device','browser','restore','database_retention')),
  address text NOT NULL,
  confirmed_at timestamptz,
  PRIMARY KEY (location_id,request_id,store,address),
  FOREIGN KEY (location_id,request_id) REFERENCES studio.studio_knowledge_erasure_requests(location_id,id)
);

-- A sealed row can only change while this command owns a permit for its exact address and transaction.
-- The permit table has no grants and the command clears its permits before returning.
CREATE TABLE studio.studio_knowledge_erasure_permits (
  transaction_id xid8 NOT NULL,
  location_id text NOT NULL,
  relation name NOT NULL,
  address text NOT NULL,
  PRIMARY KEY (transaction_id,location_id,relation,address)
);

ALTER TABLE studio.studio_knowledge_erasure_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio.studio_knowledge_erasure_dependencies ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio.studio_knowledge_erasure_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio.studio_knowledge_erasure_permits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE studio.studio_knowledge_erasure_requests,studio.studio_knowledge_erasure_dependencies,
  studio.studio_knowledge_erasure_receipts,studio.studio_knowledge_erasure_permits FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION studio.studio_knowledge_erasure_address(p_row jsonb,p_columns text[])
RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
  SELECT string_agg(p_row->>col,'/' ORDER BY n)
  FROM unnest(p_columns) WITH ORDINALITY AS c(col,n)
  HAVING bool_and(p_row->>col IS NOT NULL)
$$;

CREATE FUNCTION studio.studio_knowledge_erasure_permitted(p_location text,p_relation name,p_address text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS (SELECT FROM studio.studio_knowledge_erasure_permits
    WHERE (transaction_id,location_id,relation,address)=(pg_current_xact_id_if_assigned(),p_location,p_relation,p_address))
$$;

-- Preserve the existing seals, including the separate statement-level TRUNCATE guards.
CREATE FUNCTION studio.studio_knowledge_erasure_seal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF studio.studio_knowledge_erasure_permitted(OLD.location_id,TG_TABLE_NAME::name,
    studio.studio_knowledge_erasure_address(to_jsonb(OLD),TG_ARGV)) THEN
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME='studio_knowledge_answer_turns' AND TG_OP='UPDATE' THEN
    IF OLD.answer IS NULL AND NEW.answer IS NOT NULL
        AND to_jsonb(OLD)-'answer'=to_jsonb(NEW)-'answer' THEN RETURN NEW; END IF;
  END IF;
  IF TG_TABLE_NAME='studio_knowledge_paste_versions' THEN
    RAISE EXCEPTION 'Stored paste content is immutable' USING ERRCODE='55000';
  END IF;
  IF TG_TABLE_NAME='studio_knowledge_answer_turns' THEN
    RAISE EXCEPTION 'Knowledge conversation turns are immutable' USING ERRCODE='23514';
  END IF;
  RAISE EXCEPTION 'Knowledge revision history is immutable' USING ERRCODE='55000';
END $$;

DO $migration$
DECLARE seal record;
BEGIN
  FOR seal IN SELECT * FROM (VALUES
    ('studio_knowledge_statement_revisions','studio_seal_knowledge_revisions','statement_id','revision_no',NULL),
    ('studio_knowledge_statement_evidence','studio_seal_knowledge_evidence','statement_id','revision_no','evidence_id'),
    ('studio_knowledge_quote_anchors','studio_seal_knowledge_quote_anchors','statement_id','revision_no','evidence_id'),
    ('studio_knowledge_citation_snapshots','studio_seal_knowledge_citation_snapshots','statement_id','revision_no','evidence_id'),
    ('studio_knowledge_answer_turns','studio_seal_knowledge_answer_turn','request_id',NULL,NULL),
    ('studio_knowledge_owner_decisions','studio_seal_knowledge_owner_decision','turn_id',NULL,NULL),
    ('studio_knowledge_paste_versions','studio_knowledge_paste_versions_immutable','id',NULL,NULL),
    ('studio_knowledge_overview_stamps','studio_preserve_knowledge_overview_stamps','topic_id','generation',NULL)
  ) AS s(relation,trigger_name,a,b,c) LOOP
    EXECUTE format('CREATE OR REPLACE TRIGGER %I BEFORE UPDATE OR DELETE ON studio.%I FOR EACH ROW
      EXECUTE FUNCTION studio.studio_knowledge_erasure_seal(%s)', seal.trigger_name, seal.relation,
      array_to_string(ARRAY[quote_literal(seal.a),quote_literal(seal.b),quote_literal(seal.c)],','));
  END LOOP;
END $migration$;

REVOKE ALL ON FUNCTION studio.studio_knowledge_erasure_address(jsonb,text[]),
  studio.studio_knowledge_erasure_permitted(text,name,text),studio.studio_knowledge_erasure_seal()
  FROM PUBLIC,anon,authenticated,service_role;
