CREATE UNIQUE INDEX studio_knowledge_one_building_embedding_generation
  ON studio.studio_knowledge_embedding_generations(location_id) WHERE state='building';

-- One pending delta per head. The event token prevents replay from acknowledging a concurrent edit.
CREATE TABLE studio.studio_knowledge_embedding_deltas (
  location_id text NOT NULL,
  statement_id uuid NOT NULL,
  event_token uuid NOT NULL DEFAULT gen_random_uuid(),
  PRIMARY KEY (location_id,statement_id)
);
ALTER TABLE studio.studio_knowledge_embedding_deltas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON studio.studio_knowledge_embedding_deltas FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION studio.studio_mark_knowledge_embedding_head() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF TG_OP='UPDATE' AND (OLD.subject_id,OLD.revision_no,OLD.full_text) IS NOT DISTINCT FROM
    (NEW.subject_id,NEW.revision_no,NEW.full_text) THEN RETURN NULL; END IF;
  INSERT INTO studio.studio_knowledge_embedding_deltas(location_id,statement_id)
  VALUES (coalesce(NEW.location_id,OLD.location_id),coalesce(NEW.statement_id,OLD.statement_id))
  ON CONFLICT (location_id,statement_id) DO UPDATE SET event_token=excluded.event_token;
  RETURN NULL;
END $$;
CREATE TRIGGER studio_mark_knowledge_embedding_head
  AFTER INSERT OR UPDATE OR DELETE ON studio.studio_knowledge_lexical_heads
  FOR EACH ROW EXECUTE FUNCTION studio.studio_mark_knowledge_embedding_head();

-- UTF-8 byte ranges over the saved revision. Prefer sentence breaks, then words.
-- Cap input at 480 bytes so even byte-level tokens fit the pinned tokenizer window.
CREATE FUNCTION studio.studio_knowledge_embedding_ranges(p_text text)
RETURNS TABLE(passage_no integer,byte_start integer,byte_end integer,input_hash bytea)
LANGUAGE plpgsql IMMUTABLE STRICT SET search_path='' AS $$
DECLARE chunk text; remainder text:=p_text; boundary text;
BEGIN
  passage_no:=0;
  byte_start:=0;
  WHILE remainder<>'' LOOP
    chunk:=left(remainder,480);
    WHILE octet_length(chunk)>480 LOOP chunk:=left(chunk,char_length(chunk)-1); END LOOP;
    IF chunk<>remainder THEN
      boundary:=substring(chunk FROM '^(.+[.!?。！？][[:space:]]+)');
      chunk:=coalesce(boundary,substring(chunk FROM '^(.+[^[:space:]][[:space:]]+)'),chunk);
    END IF;
    byte_end:=byte_start+octet_length(chunk);
    input_hash:=sha256(convert_to(chunk,'UTF8'));
    RETURN NEXT;
    remainder:=substr(remainder,char_length(chunk)+1);
    byte_start:=byte_end;
    passage_no:=passage_no+1;
  END LOOP;
END $$;

CREATE FUNCTION studio.studio_enqueue_knowledge_embedding_head(
  p_head studio.studio_knowledge_lexical_heads,p_generation uuid
) RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF p_head.full_text='' OR studio.studio_lock_knowledge_embedding_head(
    p_head.location_id,p_head.subject_id,p_head.statement_id,p_head.revision_no) IS NOT TRUE THEN RETURN; END IF;

  INSERT INTO studio.studio_knowledge_embedding_passages(location_id,subject_id,statement_id,revision_no,
    passage_no,byte_start,byte_end,input_hash)
  SELECT p_head.location_id,p_head.subject_id,p_head.statement_id,p_head.revision_no,r.*
  FROM studio.studio_knowledge_embedding_ranges(p_head.full_text) r
  ON CONFLICT DO NOTHING;

  INSERT INTO studio.studio_knowledge_embedding_work(location_id,subject_id,generation_id,statement_id,revision_no,passage_no,input_hash)
  SELECT p.location_id,p.subject_id,p_generation,p.statement_id,p.revision_no,p.passage_no,p.input_hash
  FROM studio.studio_knowledge_embedding_passages p
  WHERE (p.location_id,p.subject_id,p.statement_id,p.revision_no)=
    (p_head.location_id,p_head.subject_id,p_head.statement_id,p_head.revision_no)
  ON CONFLICT (location_id,generation_id,subject_id,statement_id,revision_no,passage_no) DO UPDATE
    SET state='queued',available_at=clock_timestamp()
    WHERE studio_knowledge_embedding_work.state='obsolete';
END $$;

CREATE FUNCTION studio.studio_start_knowledge_embedding_generation(p_location text,p_profile uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE generation uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-embeddings:'||p_location,0));
  SELECT id INTO generation FROM studio.studio_knowledge_embedding_generations
  WHERE location_id=p_location AND state='building' AND profile_id=p_profile;
  IF FOUND THEN RETURN generation; END IF;

  -- Leave the active generation in service while the new profile builds.
  UPDATE studio.studio_knowledge_embedding_generations SET state='retired'
  WHERE location_id=p_location AND state='building';
  INSERT INTO studio.studio_knowledge_embedding_generations(location_id,profile_id,dimensions)
  SELECT location_id,id,dimensions FROM studio.studio_knowledge_embedding_profiles
  WHERE (location_id,id)=(p_location,p_profile)
  RETURNING id INTO generation;
  IF NOT FOUND THEN RAISE EXCEPTION 'Embedding profile unavailable' USING ERRCODE='22023'; END IF;
  INSERT INTO studio.studio_knowledge_embedding_checkpoints(location_id,generation_id,phase)
  VALUES(p_location,generation,'backfill'),(p_location,generation,'replay'),(p_location,generation,'reconcile');
  RETURN generation;
END $$;

CREATE FUNCTION studio.studio_advance_knowledge_embeddings(p_location text)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  building uuid;
  generation uuid;
  head studio.studio_knowledge_lexical_heads;
  event record;
  previous uuid;
  last_id uuid;
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtextextended('knowledge-embeddings:'||p_location,0)) THEN RETURN; END IF;
  IF NOT EXISTS (SELECT FROM studio.studio_knowledge_embedding_generations
    WHERE location_id=p_location AND state IN ('active','building')) THEN
    PERFORM studio.studio_start_knowledge_embedding_generation(p_location,studio.studio_knowledge_e5_profile(p_location));
  END IF;

  SELECT id INTO building FROM studio.studio_knowledge_embedding_generations WHERE location_id=p_location AND state='building';
  SELECT (cursor->>'statementId')::uuid INTO previous FROM studio.studio_knowledge_embedding_checkpoints
  WHERE location_id=p_location AND generation_id=building AND phase='backfill' AND completed_at IS NULL;
  IF FOUND THEN
    FOR head IN
      SELECT h.* FROM studio.studio_knowledge_lexical_heads h
      JOIN studio.studio_knowledge_statements s ON (s.location_id,s.id)=(h.location_id,h.statement_id)
      WHERE h.location_id=p_location AND (previous IS NULL OR h.statement_id>previous)
        AND studio.studio_knowledge_code_current(h.location_id,h.statement_id)
      ORDER BY h.statement_id LIMIT 24 FOR SHARE OF s SKIP LOCKED
    LOOP
      PERFORM studio.studio_enqueue_knowledge_embedding_head(head,building);
      last_id:=head.statement_id;
    END LOOP;
    UPDATE studio.studio_knowledge_embedding_checkpoints
    SET cursor=CASE WHEN last_id IS NULL THEN cursor ELSE jsonb_build_object('statementId',last_id) END,
      updated_at=clock_timestamp(),completed_at=CASE WHEN last_id IS NULL THEN clock_timestamp() END
    WHERE location_id=p_location AND generation_id=building AND phase='backfill';
  END IF;

  FOR event IN SELECT * FROM studio.studio_knowledge_embedding_deltas
    WHERE location_id=p_location ORDER BY statement_id LIMIT 24
  LOOP
    -- Lock the Statement before deleting its event. Head writers use the same order.
    PERFORM FROM studio.studio_knowledge_statements s WHERE (s.location_id,s.id)=(p_location,event.statement_id)
    FOR SHARE SKIP LOCKED;
    IF NOT FOUND AND EXISTS (SELECT FROM studio.studio_knowledge_statements s
      WHERE (s.location_id,s.id)=(p_location,event.statement_id)) THEN CONTINUE; END IF;

    SELECT * INTO head FROM studio.studio_knowledge_lexical_heads
    WHERE (location_id,statement_id)=(p_location,event.statement_id);
    IF FOUND AND studio.studio_knowledge_code_current(head.location_id,head.statement_id) THEN
      FOR generation IN SELECT id FROM studio.studio_knowledge_embedding_generations
        WHERE location_id=p_location AND state IN ('active','building')
      LOOP
        PERFORM studio.studio_enqueue_knowledge_embedding_head(head,generation);
      END LOOP;
    END IF;
    DELETE FROM studio.studio_knowledge_embedding_deltas
    WHERE (location_id,statement_id,event_token)=(p_location,event.statement_id,event.event_token);
  END LOOP;

  IF EXISTS (SELECT FROM studio.studio_knowledge_embedding_checkpoints
    WHERE location_id=p_location AND generation_id=building AND phase='backfill' AND completed_at IS NOT NULL)
    AND NOT EXISTS (SELECT FROM studio.studio_knowledge_embedding_deltas WHERE location_id=p_location) THEN
    UPDATE studio.studio_knowledge_embedding_checkpoints SET updated_at=clock_timestamp()
    WHERE location_id=p_location AND generation_id=building AND phase='replay';

    -- Repair a backfill row skipped under a concurrent Statement lock.
    FOR head IN
      SELECT h.* FROM studio.studio_knowledge_lexical_heads h
      JOIN studio.studio_knowledge_statements s ON (s.location_id,s.id)=(h.location_id,h.statement_id)
      WHERE h.location_id=p_location AND h.full_text<>'' AND studio.studio_knowledge_code_current(h.location_id,h.statement_id)
        AND NOT EXISTS (SELECT FROM studio.studio_knowledge_embedding_work w
          WHERE (w.location_id,w.generation_id,w.subject_id,w.statement_id,w.revision_no)=
            (h.location_id,building,h.subject_id,h.statement_id,h.revision_no) AND w.state<>'obsolete')
      ORDER BY h.statement_id LIMIT 24 FOR SHARE OF s SKIP LOCKED
    LOOP
      PERFORM studio.studio_enqueue_knowledge_embedding_head(head,building);
    END LOOP;

    -- The coverage gate uses one fresh snapshot, and current-head joins also fence every read.
    IF NOT EXISTS (
      SELECT FROM studio.studio_knowledge_lexical_heads h
      WHERE h.location_id=p_location AND h.full_text<>'' AND studio.studio_knowledge_code_current(h.location_id,h.statement_id)
        AND (NOT EXISTS (SELECT FROM studio.studio_knowledge_embedding_passages p
          WHERE (p.location_id,p.subject_id,p.statement_id,p.revision_no)=(h.location_id,h.subject_id,h.statement_id,h.revision_no))
          OR EXISTS (SELECT FROM studio.studio_knowledge_embedding_passages p
            WHERE (p.location_id,p.subject_id,p.statement_id,p.revision_no)=(h.location_id,h.subject_id,h.statement_id,h.revision_no)
              AND NOT EXISTS (SELECT FROM studio.studio_knowledge_embedding_vectors v
                WHERE (v.location_id,v.generation_id,v.subject_id,v.statement_id,v.revision_no,v.passage_no,v.input_hash)=
                  (p.location_id,building,p.subject_id,p.statement_id,p.revision_no,p.passage_no,p.input_hash))))
    ) AND NOT EXISTS (SELECT FROM studio.studio_knowledge_embedding_deltas WHERE location_id=p_location) THEN
      UPDATE studio.studio_knowledge_embedding_generations SET state='retired'
      WHERE location_id=p_location AND state='active';
      UPDATE studio.studio_knowledge_embedding_generations SET state='active'
      WHERE location_id=p_location AND id=building;
      UPDATE studio.studio_knowledge_embedding_checkpoints SET completed_at=clock_timestamp(),updated_at=clock_timestamp()
      WHERE location_id=p_location AND generation_id=building AND phase IN ('replay','reconcile');
    END IF;
  END IF;

  -- MVCC retains deleted rows for readers that still see the prior generation. Keep each cleanup bounded.
  DELETE FROM studio.studio_knowledge_embedding_vectors WHERE ctid IN (
    SELECT v.ctid FROM studio.studio_knowledge_embedding_vectors v
    JOIN studio.studio_knowledge_embedding_generations g ON (g.location_id,g.id)=(v.location_id,v.generation_id)
    WHERE v.location_id=p_location AND (g.state='retired' OR NOT EXISTS (
      SELECT FROM studio.studio_knowledge_lexical_heads h
      WHERE (h.location_id,h.subject_id,h.statement_id,h.revision_no)=(v.location_id,v.subject_id,v.statement_id,v.revision_no)))
    LIMIT 48
  );
  DELETE FROM studio.studio_knowledge_embedding_work WHERE ctid IN (
    SELECT w.ctid FROM studio.studio_knowledge_embedding_work w
    JOIN studio.studio_knowledge_embedding_generations g ON (g.location_id,g.id)=(w.location_id,w.generation_id)
    WHERE w.location_id=p_location AND (w.state<>'leased' OR w.lease_expires_at<=clock_timestamp())
      AND (g.state='retired' OR NOT EXISTS (SELECT FROM studio.studio_knowledge_lexical_heads h
        WHERE (h.location_id,h.subject_id,h.statement_id,h.revision_no)=(w.location_id,w.subject_id,w.statement_id,w.revision_no)))
    LIMIT 48
  );
END $$;

CREATE FUNCTION studio.studio_poll_knowledge_embeddings(p_token_hash text,p_app text,p_estio_authorized_by text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d studio.studio_devices;
BEGIN
  d:=studio.studio_knowledge_embedding_device(p_token_hash,p_app,p_estio_authorized_by);
  IF d.id IS NULL THEN RETURN NULL; END IF;
  PERFORM studio.studio_advance_knowledge_embeddings(d.location_id);
  RETURN studio.studio_claim_knowledge_embeddings(p_token_hash,p_app,p_estio_authorized_by);
END $$;

REVOKE ALL ON FUNCTION studio.studio_mark_knowledge_embedding_head(),studio.studio_knowledge_embedding_ranges(text),
  studio.studio_enqueue_knowledge_embedding_head(studio.studio_knowledge_lexical_heads,uuid),
  studio.studio_start_knowledge_embedding_generation(text,uuid),studio.studio_advance_knowledge_embeddings(text),
  studio.studio_poll_knowledge_embeddings(text,text,text),studio.studio_claim_knowledge_embeddings(text,text,text)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_poll_knowledge_embeddings(text,text,text),
  studio.studio_start_knowledge_embedding_generation(text,uuid) TO service_role;
