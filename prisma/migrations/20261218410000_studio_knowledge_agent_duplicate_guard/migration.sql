-- A new takeaway may not restate something an approved takeaway anywhere in the subject already says,
-- even when that statement sits inside a longer takeaway in another topic. The agent gets the existing
-- home back and must corroborate it, revise it or skip. This holds regardless of what the model searched.
ALTER FUNCTION studio.studio_knowledge_agent_tool(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)
 RENAME TO studio_knowledge_agent_tool_before_duplicate_guard;
REVOKE ALL ON FUNCTION studio.studio_knowledge_agent_tool_before_duplicate_guard(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb) FROM PUBLIC;

DO $migration$
DECLARE ext text;
BEGIN
 SELECT n.nspname INTO STRICT ext FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace WHERE e.extname='pg_trgm';
 EXECUTE format($definition$
 CREATE FUNCTION studio.studio_knowledge_agent_tool(j studio.studio_jobs,
  p_intake studio.studio_knowledge_agent_intakes,p_tool text,a jsonb)
 RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $fn$
 DECLARE subject uuid:=(j.payload->>'subjectId')::uuid; dup record; names text;
 BEGIN
  IF p_tool='propose_change' AND a->>'operation'='insert' AND p_intake.final_request IS NULL
    AND NOT p_intake.staged ? (a->>'requestKey') AND char_length(coalesce(a->>'text',''))>0 THEN
    SELECT i.id,i.version,i.topic_id,i.statement,%1$I.word_similarity(a->>'text',i.statement) AS score INTO dup
    FROM studio.studio_knowledge_insights i
    WHERE i.location_id=j.location_id AND i.subject_id=subject AND i.status='approved' AND i.superseded_by IS NULL
      AND studio.studio_knowledge_code_current(j.location_id,i.id)
      AND %1$I.word_similarity(a->>'text',i.statement)>=0.6
    ORDER BY score DESC,i.id LIMIT 1;
    IF FOUND THEN
      SELECT string_agg(p->>'name',' > ' ORDER BY ordinality) INTO names
      FROM jsonb_array_elements(coalesce(studio.studio_knowledge_agent_path(j.location_id,subject,dup.topic_id),'[]')) WITH ORDINALITY AS x(p,ordinality);
      RETURN jsonb_build_object('error','already_stated',
        'message','Approved Knowledge already states this in "'||coalesce(names,'this subject')||'". Do not insert it again. Corroborate that takeaway if the paste independently supports it, or skip it with a reason. Revise it only if the paste changes what it says. Insert only the part the takeaway does not already say.',
        'existing',jsonb_build_object('id',dup.id,'revision',dup.version,'topicId',dup.topic_id,'path',names,
          'snippet',left(dup.statement,300)));
    END IF;
  END IF;
  RETURN studio.studio_knowledge_agent_tool_before_duplicate_guard(j,p_intake,p_tool,a);
 END $fn$;
 $definition$,ext);
END $migration$;
REVOKE ALL ON FUNCTION studio.studio_knowledge_agent_tool(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb) FROM PUBLIC;
