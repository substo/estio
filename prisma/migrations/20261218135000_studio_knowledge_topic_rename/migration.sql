BEGIN;

CREATE OR REPLACE FUNCTION studio.studio_rename_knowledge_topic(
 p_location text,p_app text,p_user text,p_request uuid,p_topic uuid,p_name text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE
 v_command jsonb:=jsonb_build_object('actor',p_user,'app',p_app,'action','rename_topic',
   'input',jsonb_build_object('id',p_topic,'name',p_name));
 v_result jsonb;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,false);
 v_result:=studio.studio_knowledge_request_replay(p_location,p_request,v_command);
 IF v_result IS NOT NULL THEN RETURN v_result; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0));

 IF p_name IS NULL OR char_length(btrim(p_name)) NOT BETWEEN 1 AND 120 OR p_name ~ '[[:cntrl:]]' THEN
  RAISE EXCEPTION 'Topic name required' USING ERRCODE='22023';
 END IF;
 UPDATE studio.studio_knowledge_topics SET payload=jsonb_set(payload,'{name}',to_jsonb(btrim(p_name)))
  WHERE location_id=p_location AND id=p_topic AND parent_id IS NOT NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'Topic unavailable' USING ERRCODE='P0002'; END IF;
 PERFORM studio.studio_mark_knowledge_briefs_stale(p_location,ARRAY[p_topic]);

 v_result:=jsonb_build_object('topicId',p_topic);
 INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result)
 VALUES(p_location,p_request,v_command,v_result);
 RETURN v_result;
END $$;

REVOKE ALL ON FUNCTION studio.studio_rename_knowledge_topic(text,text,text,uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.studio_rename_knowledge_topic(text,text,text,uuid,uuid,text) TO service_role;

COMMIT;
