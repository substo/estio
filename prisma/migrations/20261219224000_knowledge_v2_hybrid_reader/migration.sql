DO $migration$
DECLARE ns text;
BEGIN
  SELECT n.nspname INTO STRICT ns FROM pg_catalog.pg_extension e
    JOIN pg_catalog.pg_namespace n ON n.oid=e.extnamespace WHERE e.extname='vector';
  EXECUTE format($ddl$
    CREATE FUNCTION studio.studio_search_knowledge_hybrid(
      p_location text,p_subject uuid,p_input jsonb,p_query jsonb,p_vector_only boolean DEFAULT false
    ) RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' AS $search$
    DECLARE
      root uuid:=coalesce((p_input->>'rootId')::uuid,p_subject);
      descendants boolean:=coalesce((p_input->>'includeDescendants')::boolean,true);
      result_limit integer:=least(greatest(coalesce((p_input->>'limit')::int,8),1),8);
      query %1$I.vector;
      generation uuid;
      result jsonb;
    BEGIN
      IF studio.studio_knowledge_v2_reader_enabled() AND p_query->>'profile'='e5-onnx-cpu-v1'
        AND NOT (p_input ?| ARRAY['cursor','asOf','relatedTo']) THEN
        SELECT g.id INTO generation FROM studio.studio_knowledge_embedding_generations g
        WHERE g.location_id=p_location AND g.state='active' AND g.dimensions=384
          AND g.profile_id=md5('knowledge:e5-onnx-cpu-v1:'||p_location)::uuid;
      END IF;

      IF generation IS NOT NULL THEN
        query:=(p_query->'vector')::text::%1$I.vector;
      END IF;
      IF generation IS NULL OR query IS NULL OR %1$I.vector_dims(query)<>384 OR abs(%1$I.vector_norm(query)-1)>=0.001 THEN
        RETURN studio.studio_knowledge_read(p_location,p_subject,'search_knowledge',
          p_input||jsonb_build_object('limit',result_limit),'owner');
      END IF;
      IF studio.studio_knowledge_agent_path(p_location,p_subject,root) IS NULL THEN
        RAISE EXCEPTION 'Topic unavailable in this subject' USING ERRCODE='KA001';
      END IF;

      WITH RECURSIVE branch AS (
        SELECT id FROM studio.studio_knowledge_topics WHERE (location_id,subject_id,id)=(p_location,p_subject,root)
        UNION ALL
        SELECT t.id FROM studio.studio_knowledge_topics t JOIN branch b ON t.parent_id=b.id
        WHERE descendants AND (t.location_id,t.subject_id)=(p_location,p_subject)
      ), scoped AS MATERIALIZED (
        SELECT h.statement_id AS id,h.revision_no,h.topic_id,h.full_text,s.valid_from,s.authority
        FROM studio.studio_knowledge_lexical_heads h JOIN branch b ON b.id=h.topic_id
        JOIN studio.studio_knowledge_statements s ON (s.location_id,s.id,s.head_revision)=(h.location_id,h.statement_id,h.revision_no)
        WHERE (h.location_id,h.subject_id)=(p_location,p_subject)
          AND s.status='approved' AND s.superseded_by IS NULL
          AND studio.studio_knowledge_code_current(h.location_id,h.statement_id)
      ), lexical AS (
        SELECT (entry->>'id')::uuid AS id,ordinality AS rank
        FROM jsonb_array_elements(studio.studio_knowledge_statement_search(
          p_location,p_subject,root,descendants,p_input->>'query',NULL,NULL,0,40)->'items') WITH ORDINALITY AS l(entry,ordinality)
        WHERE NOT p_vector_only
      ), scoped_vectors AS MATERIALIZED (
        SELECT v.statement_id AS id,v.embedding
        FROM studio.studio_knowledge_embedding_vectors v JOIN scoped s ON (s.id,s.revision_no)=(v.statement_id,v.revision_no)
        WHERE (v.location_id,v.subject_id,v.generation_id)=(p_location,p_subject,generation)
      ), nearest AS (
        SELECT id,min(embedding OPERATOR(%1$I.<=>) query) AS distance
        FROM scoped_vectors
        GROUP BY id ORDER BY distance,id LIMIT 40
      ), semantic AS (
        SELECT id,row_number() OVER (ORDER BY distance,id) AS rank FROM nearest
      ), fused AS (
        SELECT s.id,l.rank AS lexical_rank,v.rank AS vector_rank,
          coalesce(1.0/(60+l.rank),0)+coalesce(1.0/(60+v.rank),0) AS score
        FROM lexical l FULL JOIN semantic v USING(id)
        JOIN scoped s ON s.id=coalesce(l.id,v.id)
      ), seeds AS MATERIALIZED (
        SELECT * FROM fused ORDER BY score DESC,id LIMIT result_limit
      ), linked AS (
        SELECT neighbor.id,max(seed.score) AS parent_score
        FROM seeds seed
        CROSS JOIN LATERAL (
          SELECT edge.id FROM (
            SELECT to_id AS id FROM studio.studio_knowledge_statement_links
            WHERE (location_id,from_id)=(p_location,seed.id) AND removed_by_change_id IS NULL
            UNION
            SELECT from_id FROM studio.studio_knowledge_statement_links
            WHERE (location_id,to_id)=(p_location,seed.id) AND removed_by_change_id IS NULL
          ) edge JOIN scoped visible ON visible.id=edge.id
          WHERE NOT EXISTS (SELECT FROM seeds WHERE id=edge.id)
          ORDER BY edge.id LIMIT 4
        ) neighbor
        WHERE NOT p_vector_only
        GROUP BY neighbor.id
      ), ranked AS (
        SELECT id,lexical_rank,vector_rank,score,false AS expanded FROM seeds
        UNION ALL
        SELECT id,NULL,NULL,parent_score,true FROM linked
      ), page AS (
        SELECT r.*,jsonb_build_object('id',s.id,'revision',s.revision_no,'topicId',s.topic_id,
          'path',studio.studio_knowledge_agent_path(p_location,p_subject,s.topic_id),'snippet',s.full_text,
          'validFrom',s.valid_from,'authority',s.authority,'lexicalRank',r.lexical_rank,'vectorRank',r.vector_rank,
          'expanded',r.expanded,'evidenceRefs',studio.studio_knowledge_statement_evidence_ids(p_location,s.id,s.revision_no)) AS item
        FROM ranked r JOIN scoped s USING(id)
        ORDER BY r.expanded,r.score DESC,r.id LIMIT result_limit
      )
      SELECT jsonb_build_object('items',coalesce(jsonb_agg(item ORDER BY expanded,score DESC,id),'[]'),
        'mode',CASE WHEN p_vector_only THEN 'vector' ELSE 'hybrid_rrf' END,
        'generation',generation,'eligibleCount',(SELECT count(*) FROM scoped),'hasMore',false) INTO result
      FROM page;
      RETURN result;
    END $search$
  $ddl$,ns);
END $migration$;

-- Server callers supply their authenticated Location and actor. The vector is a separate, trusted input.
CREATE FUNCTION studio.studio_read_knowledge_hybrid(
  p_location text,p_app text,p_user text,p_subject uuid,p_input jsonb,p_query jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,false);
  RETURN studio.studio_search_knowledge_hybrid(p_location,p_subject,p_input,
    CASE WHEN studio.studio_knowledge_embedding_route_enabled(p_location) THEN p_query END);
END $$;

-- The existing device dispatcher has already checked membership, job ownership, the run capability and the job lease.
ALTER FUNCTION studio.studio_knowledge_agent_tool(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)
  RENAME TO studio_knowledge_agent_tool_before_hybrid;

CREATE FUNCTION studio.studio_knowledge_agent_tool(j studio.studio_jobs,i studio.studio_knowledge_agent_intakes,p_tool text,a jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE d studio.studio_devices;
BEGIN
  IF p_tool='search_knowledge' AND j.payload->>'answerOnly'='true' AND j.payload->>'setup' IS DISTINCT FROM 'true'
    AND NOT j.payload ? 'pasteSubmissionId'
    AND a ? '_queryEmbedding' THEN
    SELECT * INTO d FROM studio.studio_devices WHERE id=j.device_id AND location_id=j.location_id AND created_by=j.created_by_clerk_user_id;
    IF FOUND THEN d:=studio.studio_knowledge_embedding_device(d.token_hash,d.app,d.created_by); END IF;
    IF d.id IS NOT NULL THEN
      RETURN studio.studio_search_knowledge_hybrid(j.location_id,(j.payload->>'subjectId')::uuid,a-'_queryEmbedding',a->'_queryEmbedding');
    END IF;
  END IF;
  RETURN studio.studio_knowledge_agent_tool_before_hybrid(j,i,p_tool,a-'_queryEmbedding');
END $$;

REVOKE ALL ON FUNCTION studio.studio_search_knowledge_hybrid(text,uuid,jsonb,jsonb,boolean),
  studio.studio_read_knowledge_hybrid(text,text,text,uuid,jsonb,jsonb),
  studio.studio_knowledge_agent_tool(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_read_knowledge_hybrid(text,text,text,uuid,jsonb,jsonb) TO service_role;
