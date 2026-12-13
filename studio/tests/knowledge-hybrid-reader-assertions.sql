BEGIN;

DO $$
DECLARE
  loc text:='kb-phase2-eval';
  actor text:='kb-phase2-eval-owner';
  a uuid:=md5('kb-phase2-eval:statement:retention')::uuid;
  b uuid:=md5('kb-phase2-eval:statement:email-recovery')::uuid;
  c uuid:=md5('kb-phase2-eval:statement:staging-retention')::uuid;
  excluded uuid:=md5('kb-phase2-eval:statement:juniper-retention')::uuid;
  subj uuid;
  generation uuid;
  profile uuid;
  change uuid;
  q jsonb:=jsonb_build_object('profile','e5-onnx-cpu-v1','vector',('[1'||repeat(',0',383)||']')::jsonb);
  input jsonb:='{"query":"zzzzzyyyyy none"}';
  res jsonb;
BEGIN
  SELECT subject_id INTO STRICT subj FROM studio.studio_knowledge_lexical_heads WHERE (location_id,statement_id)=(loc,a);
  ASSERT NOT has_function_privilege('authenticated','studio.studio_read_knowledge_hybrid(text,text,text,uuid,jsonb,jsonb)','EXECUTE');
  ASSERT studio.studio_read_knowledge_hybrid(loc,'substo',actor,subj,input,q)->>'mode'='fts_trigram';
  BEGIN
    PERFORM studio.studio_read_knowledge_hybrid(loc,'substo','foreign-actor',subj,input,q);
    RAISE EXCEPTION 'A nonmember read the hybrid index';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  profile:=studio.studio_knowledge_e5_profile(loc);
  generation:=studio.studio_start_knowledge_embedding_generation(loc,profile);
  PERFORM studio.studio_advance_knowledge_embeddings(loc);

  -- One correct head and a closer head from a different subject. Duplicate passages give one vote.
  INSERT INTO studio.studio_knowledge_embedding_passages
    (location_id,subject_id,statement_id,revision_no,passage_no,byte_start,byte_end,input_hash)
  SELECT location_id,subject_id,statement_id,revision_no,9,byte_start,byte_end,input_hash
  FROM studio.studio_knowledge_embedding_passages WHERE location_id=loc AND statement_id=a;
  INSERT INTO studio.studio_knowledge_embedding_vectors
  SELECT p.location_id,p.subject_id,generation,profile,384,p.statement_id,p.revision_no,p.passage_no,p.input_hash,
    CASE WHEN p.statement_id=excluded THEN (q->'vector')::text
      ELSE '[0,1'||repeat(',0',382)||']' END::test_vector.vector
  FROM studio.studio_knowledge_embedding_passages p WHERE p.location_id=loc AND p.statement_id IN (a,excluded);
  UPDATE studio.studio_knowledge_embedding_generations SET state='active' WHERE (location_id,id)=(loc,generation);

  INSERT INTO studio.studio_knowledge_changes(location_id,idempotency_key,request_id,kind,status,subject_id,mode,actor_app,actor_clerk_user_id)
  VALUES(loc,'batch-b-graph-fixture',gen_random_uuid(),'link','applied',subj,'owner','substo',actor) RETURNING id INTO change;
  INSERT INTO studio.studio_knowledge_statement_links(location_id,from_id,to_id,relation,evidence,added_by_change_id)
  VALUES(loc,a,b,'related_to','[]',change),(loc,b,c,'related_to','[]',change),(loc,a,excluded,'related_to','[]',change);

  res:=studio.studio_read_knowledge_hybrid(loc,'substo',actor,subj,input,q);
  ASSERT res->>'mode'='hybrid_rrf';
  ASSERT jsonb_array_length(res->'items')=2;
  ASSERT res#>>'{items,0,id}'=a::text AND res#>>'{items,0,vectorRank}'='1';
  ASSERT res#>>'{items,0,lexicalRank}' IS NULL;
  ASSERT res#>>'{items,1,id}'=b::text AND res#>>'{items,1,expanded}'='true';
  ASSERT NOT res->'items' @> jsonb_build_array(jsonb_build_object('id',excluded));
  ASSERT studio.studio_read_knowledge_hybrid(loc,'substo',actor,subj,input,q||'{"profile":"other"}')->>'mode'='fts_trigram';

  -- A lexical-only hit and a vector-only hit at rank one have equal RRF scores.
  res:=studio.studio_read_knowledge_hybrid(loc,'substo',actor,subj,'{"query":"\"staging folders\""}',q);
  ASSERT (res#>>'{items,0,id}')::uuid=least(a,c);
  ASSERT (res#>>'{items,1,id}')::uuid=greatest(a,c);
END $$;

ROLLBACK;
