BEGIN;

DO $$
DECLARE
  loc text := 'kb-phase2-eval';
  actor text := 'kb-phase2-eval-owner';
  token text := repeat('ac',32);
  other_token text := repeat('bd',32);
  prof uuid;
  active_id uuid;
  shadow_id uuid;
  work jsonb;
  vector jsonb := ('[1'||repeat(',0',383)||']')::jsonb;
  vectors jsonb;
  changed uuid := md5('kb-phase2-eval:statement:retention')::uuid;
  archived uuid := md5('kb-phase2-eval:statement:email-recovery')::uuid;
  subj uuid;
BEGIN
  SELECT subject_id INTO subj FROM studio.studio_knowledge_lexical_heads WHERE location_id=loc AND statement_id=changed;
  ASSERT NOT has_function_privilege('authenticated','studio.studio_poll_knowledge_embeddings(text,text,text)','EXECUTE');
  ASSERT (SELECT max(byte_end) FROM studio.studio_knowledge_embedding_ranges(repeat('ά句. ',200)))=octet_length(repeat('ά句. ',200));
  ASSERT (SELECT max(byte_end-byte_start) FROM studio.studio_knowledge_embedding_ranges(repeat('μεγάλο. ',200)))<=480;

  INSERT INTO studio.studio_devices(location_id,app,name,created_by,token_hash,request_id,processing_enabled,seen_at,
    desired_config,config_status,config_version,applied_config_version,report)
  VALUES (loc,'substo','Test Mac',actor,token,gen_random_uuid(),true,clock_timestamp(),
    '{"models":["multilingual-e5-small"]}','applied',1,1,'{"healthy":true}'),
    (loc,'substo','Other test Mac',actor,other_token,gen_random_uuid(),true,clock_timestamp(),
    '{"models":["multilingual-e5-small"]}','applied',1,1,'{"healthy":true,"knowledgeEmbeddingProfile":"e5-onnx-cpu-v1"}');

  ASSERT studio.studio_poll_knowledge_embeddings(token,'substo',NULL) IS NULL; -- old companion
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_embedding_generations WHERE location_id=loc);
  UPDATE studio.studio_devices SET report=report||'{"knowledgeEmbeddingProfile":"e5-onnx-cpu-v1"}' WHERE token_hash=token;
  work:=studio.studio_poll_knowledge_embeddings(token,'substo',NULL);
  ASSERT work IS NOT NULL AND work->>'profile'='e5-onnx-cpu-v1';
  ASSERT jsonb_array_length(work->'passages')<=8;
  ASSERT NOT EXISTS (SELECT FROM jsonb_array_elements_text(work->'passages') s(input)
    WHERE NOT EXISTS (SELECT FROM studio.studio_knowledge_lexical_heads h WHERE h.location_id=loc AND h.full_text=s.input));
  ASSERT studio.studio_claim_knowledge_embeddings(token,'substo',NULL) IS NULL;

  SELECT jsonb_agg(vector) INTO vectors FROM jsonb_array_elements(work->'passages');
  ASSERT NOT studio.studio_return_knowledge_embeddings(other_token,'substo',NULL,(work-'passages')||jsonb_build_object('vectors',vectors));
  INSERT INTO public.settings_documents(scope_type,scope_id,domain,payload)
  VALUES ('LOCATION',loc,'location.ai','{"aiRouting":{"knowledgeEmbeddingOrder":[]}}');
  ASSERT NOT studio.studio_return_knowledge_embeddings(token,'substo',NULL,(work-'passages')||jsonb_build_object('vectors',vectors));
  ASSERT studio.studio_poll_knowledge_embeddings(other_token,'substo',NULL) IS NULL;
  UPDATE public.settings_documents SET payload='{"aiRouting":{"knowledgeEmbeddingOrder":["device_local_e5"]}}' WHERE scope_type='LOCATION' AND scope_id=loc AND domain='location.ai';
  UPDATE studio.studio_devices SET desired_config='{}',config_version=2 WHERE token_hash=token;
  ASSERT NOT studio.studio_return_knowledge_embeddings(token,'substo',NULL,(work-'passages')||jsonb_build_object('vectors',vectors));
  UPDATE studio.studio_devices SET desired_config='{"models":["multilingual-e5-small"]}',applied_config_version=2 WHERE token_hash=token;
  UPDATE studio.studio_devices SET seen_at=clock_timestamp()-interval '2 minutes' WHERE token_hash=token;
  ASSERT studio.studio_poll_knowledge_embeddings(token,'substo',NULL) IS NULL;
  UPDATE studio.studio_devices SET seen_at=clock_timestamp() WHERE token_hash=token;
  UPDATE studio.studio_knowledge_embedding_work SET lease_expires_at=clock_timestamp()-interval '1 second'
    WHERE lease_token=(work->>'lease')::uuid;
  BEGIN
    PERFORM studio.studio_return_knowledge_embeddings(token,'substo',NULL,(work-'passages')||jsonb_build_object('vectors',vectors));
    RAISE EXCEPTION 'Expired lease returned work';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
  ASSERT (studio.studio_knowledge_read(loc,subj,'search_knowledge','{"query":"production folders"}','owner')->>'mode')='fts_trigram';

  -- Change a head while the initial backfill is in progress. Replay indexes the new revision.
  INSERT INTO studio.studio_knowledge_statement_revisions
    (location_id,statement_id,revision_no,full_text,levels,level_state,reason,original_status)
  SELECT loc,changed,2,'Production folders can be restored for two weeks.',levels,level_state,'Reindex fixture','approved'
  FROM studio.studio_knowledge_statement_revisions WHERE (location_id,statement_id,revision_no)=(loc,changed,1);
  UPDATE studio.studio_knowledge_statements SET head_revision=2 WHERE (location_id,id)=(loc,changed);
  UPDATE studio.studio_knowledge_statements SET status='rejected' WHERE (location_id,id)=(loc,archived);

  FOR tick IN 1..16 LOOP
    work:=studio.studio_poll_knowledge_embeddings(other_token,'substo',NULL);
    IF work IS NOT NULL THEN
      SELECT jsonb_agg(vector) INTO vectors FROM jsonb_array_elements(work->'passages');
      ASSERT studio.studio_return_knowledge_embeddings(other_token,'substo',NULL,(work-'passages')||jsonb_build_object('vectors',vectors));
    END IF;
  END LOOP;
  SELECT id,profile_id INTO STRICT active_id,prof FROM studio.studio_knowledge_embedding_generations
    WHERE location_id=loc AND state='active';
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_embedding_vectors WHERE location_id=loc AND generation_id=active_id)=
    (SELECT count(*) FROM studio.studio_knowledge_lexical_heads WHERE location_id=loc);
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_embedding_vectors WHERE location_id=loc
    AND ((statement_id=changed AND revision_no=1) OR statement_id=archived));
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_embedding_checkpoints
    WHERE location_id=loc AND generation_id=active_id AND completed_at IS NOT NULL)=3;

  -- A differently pinned encoder starts a shadow generation. This worker cannot claim it.
  INSERT INTO studio.studio_knowledge_embedding_profiles(location_id,id,model_id,model_revision,adapter_version,dimensions,encoding)
  SELECT location_id,gen_random_uuid(),model_id,'new-pin','new-adapter',dimensions,encoding
  FROM studio.studio_knowledge_embedding_profiles WHERE (location_id,id)=(loc,prof)
  RETURNING id INTO prof;
  shadow_id:=studio.studio_start_knowledge_embedding_generation(loc,prof);
  ASSERT studio.studio_poll_knowledge_embeddings(token,'substo',NULL) IS NULL;
  ASSERT (SELECT state FROM studio.studio_knowledge_embedding_generations WHERE (location_id,id)=(loc,active_id))='active';
  ASSERT (SELECT state FROM studio.studio_knowledge_embedding_generations WHERE (location_id,id)=(loc,shadow_id))='building';
END $$;

ROLLBACK;
