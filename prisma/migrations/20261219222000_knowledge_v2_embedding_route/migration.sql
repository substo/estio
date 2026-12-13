ALTER TABLE studio.studio_knowledge_embedding_work ADD COLUMN device_id uuid;
CREATE INDEX studio_knowledge_embedding_work_lease
  ON studio.studio_knowledge_embedding_work(location_id,lease_token) WHERE state='leased';

CREATE FUNCTION studio.studio_knowledge_e5_profile(p_location text) RETURNS uuid
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE profile uuid := md5('knowledge:e5-onnx-cpu-v1:'||p_location)::uuid;
BEGIN
  INSERT INTO studio.studio_knowledge_embedding_profiles(location_id,id,model_id,model_revision,adapter_version,dimensions,encoding)
  VALUES (p_location,profile,'intfloat/multilingual-e5-small','0a68dcd3dad5b4962a78daa930087728292b241d','e5-onnx-cpu-v1',384,
    '{"fileHashes":{"onnx/model.onnx":"ca456c06b3a9505ddfd9131408916dd79290368331e7d76bb621f1cba6bc8665","onnx/tokenizer.json":"0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39"},
      "tokenizer":"onnx/tokenizer.json; tokenizers 0.22.1; max 512 tokens","queryPrefix":"query: ","passagePrefix":"passage: ",
      "pooling":"attention-mask mean of last_hidden_state","normalized":true,"runtime":"onnxruntime 1.23.2 CPU"}')
  ON CONFLICT (location_id,id) DO NOTHING;
  RETURN profile;
END $$;

CREATE FUNCTION studio.studio_knowledge_embedding_route_enabled(p_location text) RETURNS boolean
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE route_order jsonb;
BEGIN
  SELECT payload#>'{aiRouting,knowledgeEmbeddingOrder}' INTO route_order
  FROM public.settings_documents WHERE scope_type='LOCATION' AND scope_id=p_location AND domain='location.ai'
  FOR SHARE;
  RETURN coalesce(route_order,'["device_local_e5"]')='["device_local_e5"]';
END $$;

CREATE FUNCTION studio.studio_knowledge_embedding_device(p_token_hash text,p_app text,p_estio_authorized_by text)
RETURNS studio.studio_devices LANGUAGE plpgsql SET search_path='' AS $$
DECLARE d studio.studio_devices;
BEGIN
  SELECT * INTO d FROM studio.studio_devices
  WHERE token_hash=p_token_hash AND app=p_app AND revoked_at IS NULL;
  IF NOT FOUND OR (d.app='estio' AND d.created_by IS DISTINCT FROM p_estio_authorized_by) THEN
    RAISE EXCEPTION 'Embedding device unavailable' USING ERRCODE='42501';
  END IF;
  PERFORM studio.studio_lock_knowledge_actor(d.location_id,d.app,d.created_by,false);
  SELECT * INTO d FROM studio.studio_devices candidate
  WHERE candidate.id=d.id AND candidate.token_hash=p_token_hash AND candidate.revoked_at IS NULL
  FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Embedding device unavailable' USING ERRCODE='42501'; END IF;
  IF NOT d.processing_enabled OR d.paused OR d.seen_at IS NULL OR d.seen_at<clock_timestamp()-interval '90 seconds'
    OR d.config_status<>'applied' OR d.config_version<>d.applied_config_version
    OR NOT coalesce(d.desired_config->'models' ? 'multilingual-e5-small',false)
    OR d.report->>'knowledgeEmbeddingProfile' IS DISTINCT FROM 'e5-onnx-cpu-v1'
    OR d.report->>'healthy' IS DISTINCT FROM 'true' OR d.report->>'draining'='true'
    OR coalesce(d.report->'processingBlocked','[]')<>'[]'
  THEN RETURN NULL; END IF;
  IF NOT studio.studio_knowledge_embedding_route_enabled(d.location_id) THEN RETURN NULL; END IF;
  RETURN d;
END $$;

CREATE FUNCTION studio.studio_claim_knowledge_embeddings(p_token_hash text,p_app text,p_estio_authorized_by text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d studio.studio_devices; lease uuid:=gen_random_uuid(); passages jsonb;
BEGIN
  d:=studio.studio_knowledge_embedding_device(p_token_hash,p_app,p_estio_authorized_by);
  IF d.id IS NULL THEN RETURN NULL; END IF;
  IF NOT pg_try_advisory_xact_lock(hashtextextended('knowledge-embeddings:'||d.location_id,0)) THEN RETURN NULL; END IF;
  IF EXISTS (SELECT FROM studio.studio_knowledge_embedding_work w
    WHERE w.location_id=d.location_id AND w.device_id=d.id AND w.state='leased' AND w.lease_expires_at>clock_timestamp()) THEN
    RETURN NULL;
  END IF;

  WITH selected AS (
    SELECT w.location_id,w.generation_id,w.subject_id,w.statement_id,w.revision_no,w.passage_no,
      convert_from(substring(convert_to(h.full_text,'UTF8') FROM p.byte_start+1 FOR p.byte_end-p.byte_start),'UTF8') AS input
    FROM studio.studio_knowledge_embedding_work w
    JOIN studio.studio_knowledge_embedding_generations g ON (g.location_id,g.id)=(w.location_id,w.generation_id)
    JOIN studio.studio_knowledge_embedding_profiles f ON (f.location_id,f.id)=(g.location_id,g.profile_id)
    JOIN studio.studio_knowledge_embedding_passages p ON (p.location_id,p.subject_id,p.statement_id,p.revision_no,p.passage_no)=
      (w.location_id,w.subject_id,w.statement_id,w.revision_no,w.passage_no)
    JOIN studio.studio_knowledge_lexical_heads h ON (h.location_id,h.subject_id,h.statement_id,h.revision_no)=(w.location_id,w.subject_id,w.statement_id,w.revision_no)
    WHERE w.location_id=d.location_id AND g.state IN ('active','building') AND f.adapter_version='e5-onnx-cpu-v1'
      AND f.id=md5('knowledge:e5-onnx-cpu-v1:'||d.location_id)::uuid
      AND studio.studio_knowledge_code_current(h.location_id,h.statement_id)
      AND (w.state='queued' AND w.available_at<=clock_timestamp()
        OR w.state='leased' AND w.lease_expires_at<=clock_timestamp())
    ORDER BY w.available_at,w.generation_id,w.statement_id,w.revision_no,w.passage_no LIMIT 8
    FOR UPDATE OF w SKIP LOCKED
  ), leased AS (
    UPDATE studio.studio_knowledge_embedding_work w
    SET state='leased',device_id=d.id,lease_token=lease,lease_expires_at=clock_timestamp()+interval '60 seconds'
    FROM selected s WHERE (w.location_id,w.generation_id,w.subject_id,w.statement_id,w.revision_no,w.passage_no)=
      (s.location_id,s.generation_id,s.subject_id,s.statement_id,s.revision_no,s.passage_no)
    RETURNING s.*
  )
  SELECT jsonb_agg(input ORDER BY generation_id,statement_id,revision_no,passage_no) INTO passages FROM leased;
  IF passages IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('lease',lease,'profile','e5-onnx-cpu-v1','passages',passages);
END $$;

DO $migration$
DECLARE ns text;
BEGIN
  SELECT n.nspname INTO STRICT ns FROM pg_catalog.pg_extension e
    JOIN pg_catalog.pg_namespace n ON n.oid=e.extnamespace WHERE e.extname='vector';
  EXECUTE format($ddl$
    CREATE FUNCTION studio.studio_return_knowledge_embeddings(p_token_hash text,p_app text,p_estio_authorized_by text,p_body jsonb)
    RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $return$
    DECLARE d studio.studio_devices; w record; item %1$I.vector; lease uuid; position integer:=0; wanted integer;
    BEGIN
      d:=studio.studio_knowledge_embedding_device(p_token_hash,p_app,p_estio_authorized_by);
      IF d.id IS NULL THEN RETURN false; END IF;
      lease:=(p_body->>'lease')::uuid;
      IF p_body->>'profile' IS DISTINCT FROM 'e5-onnx-cpu-v1' OR jsonb_typeof(p_body->'vectors') IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'Invalid embeddings' USING ERRCODE='22023';
      END IF;
      wanted:=jsonb_array_length(p_body->'vectors');
      IF wanted NOT BETWEEN 1 AND 8 THEN RAISE EXCEPTION 'Invalid embedding batch size' USING ERRCODE='22023'; END IF;
      PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-embeddings:'||d.location_id,0));
      IF (SELECT count(*) FROM studio.studio_knowledge_embedding_work
          WHERE location_id=d.location_id AND device_id=d.id AND lease_token=lease AND state='leased')<>wanted THEN
        RETURN false;
      END IF;
      FOR w IN
        SELECT work.*,g.state AS generation_state,g.profile_id,g.dimensions
        FROM studio.studio_knowledge_embedding_work work
        JOIN studio.studio_knowledge_embedding_generations g ON (g.location_id,g.id)=(work.location_id,work.generation_id)
        WHERE work.location_id=d.location_id AND work.device_id=d.id AND work.lease_token=lease AND work.state='leased'
        ORDER BY work.generation_id,work.statement_id,work.revision_no,work.passage_no FOR UPDATE OF work
      LOOP
        IF w.lease_expires_at<=clock_timestamp() OR w.generation_state='retired'
          OR w.profile_id<>md5('knowledge:e5-onnx-cpu-v1:'||d.location_id)::uuid THEN
          RAISE EXCEPTION 'Embedding lease expired or profile changed' USING ERRCODE='40001';
        END IF;
        item:=(p_body->'vectors'->position)::text::%1$I.vector;
        position:=position+1;
        IF item IS NULL OR %1$I.vector_dims(item)<>w.dimensions OR abs(%1$I.vector_norm(item)-1)>=0.001 THEN
          RAISE EXCEPTION 'Invalid embedding vector' USING ERRCODE='22023';
        END IF;
        IF studio.studio_lock_knowledge_embedding_head(w.location_id,w.subject_id,w.statement_id,w.revision_no) IS TRUE THEN
          INSERT INTO studio.studio_knowledge_embedding_vectors(location_id,subject_id,generation_id,profile_id,dimensions,
            statement_id,revision_no,passage_no,input_hash,embedding)
          VALUES(w.location_id,w.subject_id,w.generation_id,w.profile_id,w.dimensions,w.statement_id,w.revision_no,w.passage_no,w.input_hash,item)
          ON CONFLICT DO NOTHING;
          UPDATE studio.studio_knowledge_embedding_work SET state='completed',lease_token=NULL,lease_expires_at=NULL
          WHERE (location_id,generation_id,subject_id,statement_id,revision_no,passage_no)=
            (w.location_id,w.generation_id,w.subject_id,w.statement_id,w.revision_no,w.passage_no);
        ELSE
          UPDATE studio.studio_knowledge_embedding_work SET state='obsolete',lease_token=NULL,lease_expires_at=NULL
          WHERE (location_id,generation_id,subject_id,statement_id,revision_no,passage_no)=
            (w.location_id,w.generation_id,w.subject_id,w.statement_id,w.revision_no,w.passage_no);
        END IF;
      END LOOP;
      RETURN true;
    END $return$
  $ddl$,ns);
END $migration$;

REVOKE ALL ON FUNCTION studio.studio_knowledge_e5_profile(text),studio.studio_knowledge_embedding_route_enabled(text),studio.studio_knowledge_embedding_device(text,text,text),
  studio.studio_claim_knowledge_embeddings(text,text,text),studio.studio_return_knowledge_embeddings(text,text,text,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_claim_knowledge_embeddings(text,text,text),
  studio.studio_return_knowledge_embeddings(text,text,text,jsonb) TO service_role;
