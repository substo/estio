-- Storage only. This migration registers no profiles, generations, jobs or reader routes.
DO $migration$
DECLARE vector_schema text;
BEGIN
  SELECT n.nspname INTO vector_schema
  FROM pg_catalog.pg_extension e JOIN pg_catalog.pg_namespace n ON n.oid=e.extnamespace
  WHERE e.extname='vector';
  IF vector_schema IS NULL THEN
    IF NOT EXISTS (SELECT FROM pg_catalog.pg_available_extensions WHERE name='vector') THEN
      RAISE EXCEPTION 'pgvector is unavailable on this server' USING ERRCODE='0A000';
    END IF;
    RAISE EXCEPTION 'Install the available pgvector extension before migrating the Knowledge index' USING ERRCODE='0A000';
  END IF;
  IF NOT has_schema_privilege(vector_schema,'USAGE') OR
    NOT has_type_privilege(to_regtype(format('%I.vector',vector_schema)),'USAGE') THEN
    RAISE EXCEPTION 'Migration role needs USAGE on the installed pgvector schema and type' USING ERRCODE='42501';
  END IF;

  CREATE TABLE studio.studio_knowledge_embedding_profiles (
    location_id text NOT NULL REFERENCES public."Location"(id),
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    model_id text NOT NULL CHECK (btrim(model_id)<>''),
    model_revision text NOT NULL CHECK (btrim(model_revision)<>''),
    adapter_version text NOT NULL CHECK (btrim(adapter_version)<>''),
    dimensions integer NOT NULL CHECK (dimensions BETWEEN 1 AND 16000),
    encoding jsonb NOT NULL CHECK ((
      jsonb_typeof(encoding->'fileHashes')='object' AND encoding->'fileHashes'<>'{}'
      AND jsonb_typeof(encoding->'tokenizer')='string'
      AND jsonb_typeof(encoding->'queryPrefix')='string' AND jsonb_typeof(encoding->'passagePrefix')='string'
      AND jsonb_typeof(encoding->'pooling')='string' AND jsonb_typeof(encoding->'normalized')='boolean'
    ) IS TRUE),
    PRIMARY KEY (location_id,id),
    UNIQUE (location_id,id,dimensions)
  );
  CREATE TRIGGER studio_immutable_knowledge_embedding_profile BEFORE UPDATE ON studio.studio_knowledge_embedding_profiles
    FOR EACH ROW EXECUTE FUNCTION studio.studio_reject_knowledge_history_mutation();

  CREATE TABLE studio.studio_knowledge_embedding_generations (
    location_id text NOT NULL,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    profile_id uuid NOT NULL,
    dimensions integer NOT NULL,
    state text NOT NULL DEFAULT 'building' CHECK (state IN ('building','active','retired')),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (location_id,id),
    UNIQUE (location_id,id,profile_id,dimensions),
    FOREIGN KEY (location_id,profile_id,dimensions) REFERENCES studio.studio_knowledge_embedding_profiles(location_id,id,dimensions)
  );
  CREATE TRIGGER studio_immutable_knowledge_embedding_generation BEFORE UPDATE OF location_id,id,profile_id,dimensions
    ON studio.studio_knowledge_embedding_generations
    FOR EACH ROW EXECUTE FUNCTION studio.studio_reject_knowledge_history_mutation();
  CREATE UNIQUE INDEX studio_knowledge_one_active_embedding_generation
    ON studio.studio_knowledge_embedding_generations(location_id) WHERE state='active';

  CREATE TABLE studio.studio_knowledge_embedding_passages (
    location_id text NOT NULL,
    subject_id uuid NOT NULL,
    statement_id uuid NOT NULL,
    revision_no bigint NOT NULL,
    passage_no integer NOT NULL CHECK (passage_no>=0),
    byte_start integer NOT NULL CHECK (byte_start>=0),
    byte_end integer NOT NULL CHECK (byte_end>byte_start AND byte_end-byte_start<=16000),
    input_hash bytea NOT NULL CHECK (octet_length(input_hash)=32),
    PRIMARY KEY (location_id,subject_id,statement_id,revision_no,passage_no),
    UNIQUE (location_id,subject_id,statement_id,revision_no,passage_no,input_hash),
    FOREIGN KEY (location_id,subject_id) REFERENCES studio.studio_knowledge_topics(location_id,id),
    FOREIGN KEY (location_id,statement_id,revision_no)
      REFERENCES studio.studio_knowledge_statement_revisions(location_id,statement_id,revision_no)
  );

  EXECUTE format($ddl$
    CREATE TABLE studio.studio_knowledge_embedding_vectors (
      location_id text NOT NULL,
      subject_id uuid NOT NULL,
      generation_id uuid NOT NULL,
      profile_id uuid NOT NULL,
      dimensions integer NOT NULL,
      statement_id uuid NOT NULL,
      revision_no bigint NOT NULL,
      passage_no integer NOT NULL,
      input_hash bytea NOT NULL,
      embedding %1$I.vector NOT NULL CHECK (%1$I.vector_dims(embedding)=dimensions AND %1$I.vector_norm(embedding)>0),
      PRIMARY KEY (location_id,generation_id,subject_id,statement_id,revision_no,passage_no),
      FOREIGN KEY (location_id,generation_id,profile_id,dimensions)
        REFERENCES studio.studio_knowledge_embedding_generations(location_id,id,profile_id,dimensions),
      FOREIGN KEY (location_id,subject_id,statement_id,revision_no,passage_no,input_hash)
        REFERENCES studio.studio_knowledge_embedding_passages(location_id,subject_id,statement_id,revision_no,passage_no,input_hash)
    )
  $ddl$,vector_schema);

  CREATE TABLE studio.studio_knowledge_embedding_work (
    location_id text NOT NULL,
    subject_id uuid NOT NULL,
    generation_id uuid NOT NULL,
    statement_id uuid NOT NULL,
    revision_no bigint NOT NULL,
    passage_no integer NOT NULL,
    input_hash bytea NOT NULL,
    state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','leased','completed','obsolete')),
    available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    lease_token uuid,
    lease_expires_at timestamptz,
    CHECK (CASE WHEN state='leased' THEN lease_token IS NOT NULL AND lease_expires_at IS NOT NULL
      ELSE lease_token IS NULL AND lease_expires_at IS NULL END),
    PRIMARY KEY (location_id,generation_id,subject_id,statement_id,revision_no,passage_no),
    FOREIGN KEY (location_id,generation_id) REFERENCES studio.studio_knowledge_embedding_generations(location_id,id),
    FOREIGN KEY (location_id,subject_id,statement_id,revision_no,passage_no,input_hash)
      REFERENCES studio.studio_knowledge_embedding_passages(location_id,subject_id,statement_id,revision_no,passage_no,input_hash)
  );
  CREATE TRIGGER studio_immutable_knowledge_embedding_work_key
    BEFORE UPDATE OF location_id,subject_id,generation_id,statement_id,revision_no,passage_no,input_hash
    ON studio.studio_knowledge_embedding_work
    FOR EACH ROW EXECUTE FUNCTION studio.studio_reject_knowledge_history_mutation();
  CREATE INDEX studio_knowledge_embedding_work_ready_idx
    ON studio.studio_knowledge_embedding_work(location_id,generation_id,available_at) WHERE state='queued';

  CREATE TABLE studio.studio_knowledge_embedding_checkpoints (
    location_id text NOT NULL,
    generation_id uuid NOT NULL,
    phase text NOT NULL CHECK (phase IN ('backfill','replay','reconcile')),
    cursor jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(cursor)='object'),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    completed_at timestamptz,
    PRIMARY KEY (location_id,generation_id,phase),
    FOREIGN KEY (location_id,generation_id) REFERENCES studio.studio_knowledge_embedding_generations(location_id,id)
  );

  -- Serialize against head changes, including topic moves, while admitting new index writes.
  CREATE FUNCTION studio.studio_lock_knowledge_embedding_head(p_location text,p_subject uuid,p_statement uuid,p_revision bigint)
  RETURNS boolean LANGUAGE sql SET search_path='' AS $head$
    SELECT true FROM studio.studio_knowledge_statements s
    WHERE (s.location_id,s.subject_id,s.id,s.head_revision)=(p_location,p_subject,p_statement,p_revision)
      AND s.status='approved' AND s.superseded_by IS NULL
      AND studio.studio_knowledge_code_current(s.location_id,s.id)
    FOR SHARE OF s
  $head$;

  CREATE FUNCTION studio.studio_check_knowledge_embedding_passage() RETURNS trigger
  LANGUAGE plpgsql SET search_path='' AS $passage$
  DECLARE source_bytes bytea; passage_bytes bytea;
  BEGIN
    IF studio.studio_lock_knowledge_embedding_head(NEW.location_id,NEW.subject_id,NEW.statement_id,NEW.revision_no) IS NOT TRUE THEN
      RAISE EXCEPTION 'Passage head is stale or outside this subject' USING ERRCODE='23514';
    END IF;
    SELECT convert_to(full_text,'UTF8') INTO STRICT source_bytes FROM studio.studio_knowledge_statement_revisions
    WHERE (location_id,statement_id,revision_no)=(NEW.location_id,NEW.statement_id,NEW.revision_no);
    IF NEW.byte_end>octet_length(source_bytes) THEN
      RAISE EXCEPTION 'Passage range exceeds the saved revision' USING ERRCODE='23514';
    END IF;
    passage_bytes:=substring(source_bytes FROM NEW.byte_start+1 FOR NEW.byte_end-NEW.byte_start);
    PERFORM convert_from(passage_bytes,'UTF8');
    IF sha256(passage_bytes) IS DISTINCT FROM NEW.input_hash THEN
      RAISE EXCEPTION 'Passage hash differs from the saved revision text' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END $passage$;

  CREATE FUNCTION studio.studio_check_knowledge_embedding_write() RETURNS trigger
  LANGUAGE plpgsql SET search_path='' AS $write$
  BEGIN
    PERFORM 1 FROM studio.studio_knowledge_embedding_generations g
    WHERE (g.location_id,g.id)=(NEW.location_id,NEW.generation_id) AND g.state IN ('building','active')
    FOR SHARE OF g;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Embedding generation is outside this Location or retired' USING ERRCODE='23514';
    END IF;
    IF studio.studio_lock_knowledge_embedding_head(NEW.location_id,NEW.subject_id,NEW.statement_id,NEW.revision_no) IS NOT TRUE THEN
      RAISE EXCEPTION 'Embedding head is stale or outside this subject' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END $write$;

  CREATE TRIGGER studio_check_knowledge_embedding_passage BEFORE INSERT ON studio.studio_knowledge_embedding_passages
    FOR EACH ROW EXECUTE FUNCTION studio.studio_check_knowledge_embedding_passage();
  CREATE TRIGGER studio_check_knowledge_embedding_vector BEFORE INSERT ON studio.studio_knowledge_embedding_vectors
    FOR EACH ROW EXECUTE FUNCTION studio.studio_check_knowledge_embedding_write();
  CREATE TRIGGER studio_check_knowledge_embedding_work BEFORE INSERT ON studio.studio_knowledge_embedding_work
    FOR EACH ROW EXECUTE FUNCTION studio.studio_check_knowledge_embedding_write();
  CREATE TRIGGER studio_immutable_knowledge_embedding_passage BEFORE UPDATE ON studio.studio_knowledge_embedding_passages
    FOR EACH ROW EXECUTE FUNCTION studio.studio_reject_knowledge_history_mutation();
  CREATE TRIGGER studio_immutable_knowledge_embedding_vector BEFORE UPDATE ON studio.studio_knowledge_embedding_vectors
    FOR EACH ROW EXECUTE FUNCTION studio.studio_reject_knowledge_history_mutation();

  -- Only the matching active generation and current subject heads can enter the exact distance calculation.
  EXECUTE format($ddl$
    CREATE FUNCTION studio.studio_knowledge_exact_cosine(
      p_location text,p_subject uuid,p_generation uuid,p_profile uuid,p_query %1$I.vector,p_limit integer
    ) RETURNS TABLE(statement_id uuid,revision_no bigint,passage_no integer,input_hash bytea,distance double precision)
    LANGUAGE sql STABLE SET search_path='' AS $search$
      WITH scoped AS MATERIALIZED (
        SELECT v.statement_id,v.revision_no,v.passage_no,v.input_hash,v.embedding
        FROM studio.studio_knowledge_embedding_generations g
        JOIN studio.studio_knowledge_embedding_vectors v ON (v.location_id,v.generation_id)=(g.location_id,g.id)
        JOIN studio.studio_knowledge_lexical_heads h ON (h.location_id,h.subject_id,h.statement_id,h.revision_no)=
          (v.location_id,v.subject_id,v.statement_id,v.revision_no)
        WHERE g.location_id=p_location AND g.id=p_generation AND g.profile_id=p_profile AND g.state='active'
          AND v.subject_id=p_subject AND %1$I.vector_dims(p_query)=g.dimensions AND %1$I.vector_norm(p_query)>0
          AND studio.studio_knowledge_code_current(h.location_id,h.statement_id)
      )
      SELECT s.statement_id,s.revision_no,s.passage_no,s.input_hash,s.embedding OPERATOR(%1$I.<=>) p_query AS distance
      FROM scoped s
      ORDER BY distance,s.statement_id,s.revision_no,s.passage_no
      LIMIT least(greatest(coalesce(p_limit,40),0),40)
    $search$;
    REVOKE ALL ON FUNCTION studio.studio_knowledge_exact_cosine(text,uuid,uuid,uuid,%1$I.vector,integer)
      FROM PUBLIC,anon,authenticated,service_role
  $ddl$,vector_schema);

  ALTER TABLE studio.studio_knowledge_embedding_profiles ENABLE ROW LEVEL SECURITY;
  ALTER TABLE studio.studio_knowledge_embedding_generations ENABLE ROW LEVEL SECURITY;
  ALTER TABLE studio.studio_knowledge_embedding_passages ENABLE ROW LEVEL SECURITY;
  ALTER TABLE studio.studio_knowledge_embedding_vectors ENABLE ROW LEVEL SECURITY;
  ALTER TABLE studio.studio_knowledge_embedding_work ENABLE ROW LEVEL SECURITY;
  ALTER TABLE studio.studio_knowledge_embedding_checkpoints ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON studio.studio_knowledge_embedding_profiles,studio.studio_knowledge_embedding_generations,
    studio.studio_knowledge_embedding_passages,studio.studio_knowledge_embedding_vectors,
    studio.studio_knowledge_embedding_work,studio.studio_knowledge_embedding_checkpoints FROM PUBLIC,anon,authenticated,service_role;
  REVOKE ALL ON FUNCTION studio.studio_lock_knowledge_embedding_head(text,uuid,uuid,bigint),
    studio.studio_check_knowledge_embedding_passage(),studio.studio_check_knowledge_embedding_write()
    FROM PUBLIC,anon,authenticated,service_role;
END $migration$;
