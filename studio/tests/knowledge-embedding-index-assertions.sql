BEGIN;

DO $$
DECLARE
  loc text := 'kb-phase2-eval'; outside_loc text := loc||'-foreign';
  profile uuid := md5('embedding-profile')::uuid; wrong_profile uuid := md5('embedding-other-profile')::uuid;
  active_gen uuid := md5('embedding-active')::uuid;
  next_gen uuid := md5('embedding-next')::uuid; other_gen uuid := md5('embedding-other')::uuid;
  text_a uuid := md5('kb-phase2-eval:statement:retention')::uuid;
  text_b uuid := md5('kb-phase2-eval:statement:email-recovery')::uuid;
  foreign_evidence uuid := md5('kb-phase2-eval:statement:foreign-retention')::uuid;
  different_subject uuid := md5('kb-phase2-eval:statement:juniper-retention')::uuid;
  config jsonb := '{"fileHashes":{"model":"test-fixture"},"tokenizer":"test","queryPrefix":"query: ","passagePrefix":"passage: ","pooling":"mean","normalized":true}';
  subj uuid; rival_subj uuid; template record; new_evidence uuid := gen_random_uuid(); found record;
BEGIN
  ASSERT (SELECT extnamespace::regnamespace::text FROM pg_extension WHERE extname='vector')='test_vector';
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_embedding_generations);
  ASSERT NOT has_table_privilege('service_role','studio.studio_knowledge_embedding_vectors','SELECT');
  ASSERT NOT has_function_privilege('service_role','studio.studio_knowledge_exact_cosine(text,uuid,uuid,uuid,test_vector.vector,integer)','EXECUTE');

  SELECT subject_id INTO STRICT subj FROM studio.studio_knowledge_statements WHERE location_id=loc AND id=text_a;
  SELECT subject_id INTO STRICT rival_subj FROM studio.studio_knowledge_statements WHERE location_id=loc AND id=different_subject;
  INSERT INTO studio.studio_knowledge_embedding_profiles(location_id,id,model_id,model_revision,adapter_version,dimensions,encoding)
  VALUES (loc,profile,'fixture','1','1',3,config),
    (loc,wrong_profile,'fixture','2','1',3,config),
    (outside_loc,profile,'fixture','1','1',3,config);
  INSERT INTO studio.studio_knowledge_embedding_generations(location_id,id,profile_id,dimensions)
  VALUES (loc,active_gen,profile,3),(loc,next_gen,profile,3),(loc,other_gen,profile,3),(outside_loc,active_gen,profile,3);

  BEGIN
    INSERT INTO studio.studio_knowledge_embedding_generations(location_id,profile_id,dimensions) VALUES (loc,profile,2);
    RAISE EXCEPTION 'A generation used different dimensions from its profile';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  BEGIN
    INSERT INTO studio.studio_knowledge_embedding_generations(location_id,profile_id,dimensions) VALUES (outside_loc,wrong_profile,3);
    RAISE EXCEPTION 'A generation used another Location profile';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;

  -- Run the same scoped passage backfill twice. Retrying creates one passage per revision and subject.
  FOR retry IN 1..2 LOOP
    INSERT INTO studio.studio_knowledge_embedding_passages
    SELECT location_id,subject_id,statement_id,revision_no,0,0,octet_length(convert_to(full_text,'UTF8')),sha256(convert_to(full_text,'UTF8'))
    FROM studio.studio_knowledge_lexical_heads
    WHERE location_id IN (loc,outside_loc) AND statement_id IN (text_a,text_b,foreign_evidence,different_subject)
    ON CONFLICT DO NOTHING;
  END LOOP;
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_embedding_passages)=4;

  SELECT * INTO STRICT template FROM studio.studio_knowledge_embedding_passages WHERE location_id=loc AND statement_id=text_a;
  BEGIN
    INSERT INTO studio.studio_knowledge_embedding_passages VALUES (loc,rival_subj,text_a,1,1,0,template.byte_end,template.input_hash);
    RAISE EXCEPTION 'A passage crossed subjects';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    INSERT INTO studio.studio_knowledge_embedding_passages VALUES (loc,subj,text_a,1,1,0,template.byte_end,sha256('wrong'::bytea));
    RAISE EXCEPTION 'A passage used a different input hash';
  EXCEPTION WHEN check_violation THEN NULL; END;

  FOR retry IN 1..2 LOOP
    INSERT INTO studio.studio_knowledge_embedding_work(location_id,subject_id,generation_id,statement_id,revision_no,passage_no,input_hash)
    SELECT location_id,subject_id,active_gen,statement_id,revision_no,passage_no,input_hash
    FROM studio.studio_knowledge_embedding_passages ON CONFLICT DO NOTHING;
    INSERT INTO studio.studio_knowledge_embedding_vectors
    SELECT location_id,subject_id,active_gen,profile,3,statement_id,revision_no,passage_no,input_hash,
      CASE statement_id WHEN text_a THEN '[3,4,0]' WHEN text_b THEN '[0,1,0]' ELSE '[1,0,0]' END::test_vector.vector
    FROM studio.studio_knowledge_embedding_passages ON CONFLICT DO NOTHING;
  END LOOP;
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_embedding_work)=4;
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_embedding_vectors)=4;

  BEGIN
    INSERT INTO studio.studio_knowledge_embedding_vectors VALUES
      (loc,subj,next_gen,wrong_profile,3,text_a,1,0,template.input_hash,'[1,0,0]');
    RAISE EXCEPTION 'A vector used a profile from another generation';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  BEGIN
    INSERT INTO studio.studio_knowledge_embedding_vectors VALUES
      (loc,subj,next_gen,profile,3,text_a,1,0,template.input_hash,'[1,0]');
    RAISE EXCEPTION 'A vector with the wrong dimensions was accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    INSERT INTO studio.studio_knowledge_embedding_vectors VALUES
      (loc,subj,next_gen,profile,3,text_a,1,0,template.input_hash,'[0,0,0]');
    RAISE EXCEPTION 'A zero vector was accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    INSERT INTO studio.studio_knowledge_embedding_vectors VALUES
      (loc,subj,next_gen,profile,3,text_a,1,0,template.input_hash,'[NaN,0,0]');
    RAISE EXCEPTION 'A non-finite vector was accepted';
  EXCEPTION WHEN data_exception THEN NULL; END;
  BEGIN
    INSERT INTO studio.studio_knowledge_embedding_vectors VALUES
      (loc,subj,next_gen,profile,3,text_a,1,0,sha256('wrong'::bytea),'[1,0,0]');
    RAISE EXCEPTION 'A vector used a different input hash than its passage';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;

  INSERT INTO studio.studio_knowledge_embedding_checkpoints(location_id,generation_id,phase,cursor)
  VALUES (loc,next_gen,'backfill',jsonb_build_object('statementId',text_a));
  ASSERT (SELECT cursor->>'statementId' FROM studio.studio_knowledge_embedding_checkpoints WHERE location_id=loc AND generation_id=next_gen)=text_a::text;
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_exact_cosine(loc,subj,active_gen,profile,'[1,0,0]',1));

  UPDATE studio.studio_knowledge_embedding_generations SET state='active' WHERE id=active_gen AND location_id IN (loc,outside_loc);
  SELECT * INTO STRICT found FROM studio.studio_knowledge_exact_cosine(loc,subj,active_gen,profile,'[1,0,0]',1);
  ASSERT found.statement_id=text_a AND abs(found.distance-0.4)<0.00001;
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_exact_cosine(outside_loc,subj,active_gen,profile,'[1,0,0]',1));
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_exact_cosine(loc,subj,active_gen,profile,'[1,0]',1));
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_exact_cosine(loc,subj,active_gen,wrong_profile,'[1,0,0]',1));

  -- An evidence-only revision changes the head even when the passage bytes and vector input hash are equal.
  INSERT INTO studio.studio_knowledge_statement_revisions
    (location_id,statement_id,revision_no,full_text,levels,level_state,reason,original_status)
  SELECT loc,text_a,2,full_text,replace(levels::text,md5('kb-phase2-eval:evidence:retention')::uuid::text,new_evidence::text)::jsonb,
    'current','Test new head','approved'
  FROM studio.studio_knowledge_statement_revisions WHERE location_id=loc AND statement_id=text_a AND revision_no=1;
  INSERT INTO studio.studio_knowledge_statement_evidence(location_id,statement_id,revision_no,evidence_id,payload,snapshot,authority)
  SELECT loc,text_a,2,new_evidence,payload,snapshot,authority FROM studio.studio_knowledge_statement_evidence
    WHERE location_id=loc AND statement_id=text_a AND revision_no=1;
  UPDATE studio.studio_knowledge_statements SET head_revision=2 WHERE location_id=loc AND id=text_a;
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_exact_cosine(loc,subj,active_gen,profile,'[1,0,0]',8) r WHERE r.statement_id=text_a);
  BEGIN
    INSERT INTO studio.studio_knowledge_embedding_vectors VALUES
      (loc,subj,next_gen,profile,3,text_a,1,0,template.input_hash,'[1,0,0]');
    RAISE EXCEPTION 'A stale head accepted a vector';
  EXCEPTION WHEN check_violation THEN NULL; END;
  ASSERT EXISTS (SELECT FROM studio.studio_knowledge_read(loc,subj,'search_knowledge','{"query":"production folders"}','owner') r
    WHERE r->'items' @> jsonb_build_array(jsonb_build_object('id',text_a,'revision',2)));
END $$;
COMMIT;
