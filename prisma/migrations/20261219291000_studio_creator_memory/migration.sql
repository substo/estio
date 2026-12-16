-- Private creative direction. Never store chat transcripts, recordings or rejected suggestions here.
CREATE TABLE studio.studio_creator_memory (
  location_id text PRIMARY KEY REFERENCES public."Location"(id) ON DELETE CASCADE,
  version integer NOT NULL DEFAULT 0,
  notes jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(notes)='array' AND jsonb_array_length(notes)<=12)
);
REVOKE ALL ON studio.studio_creator_memory FROM PUBLIC, service_role;

CREATE FUNCTION studio.studio_creator_memory_command(p_location text,p_app text,p_user text,p_action text,
  p_version integer,p_id uuid,p_kind text,p_text text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE current_notes jsonb; current_version integer; clean text:=btrim(p_text);
BEGIN
  PERFORM studio.studio_lock_location_member(p_location,p_app,p_user);
  IF NOT EXISTS (SELECT FROM studio.studio_location_members
    WHERE location_id=p_location AND location_app=p_app AND clerk_user_id=p_user AND role IN ('owner','admin'))
    THEN RAISE EXCEPTION 'Location admin required' USING ERRCODE='42501'; END IF;

  IF p_action='read' THEN
    SELECT version,notes INTO current_version,current_notes FROM studio.studio_creator_memory WHERE location_id=p_location;
    RETURN jsonb_build_object('version',coalesce(current_version,0),'notes',coalesce(current_notes,'[]'));
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('save','forget') OR (p_action='forget' AND p_id IS NULL)
    THEN RAISE EXCEPTION 'Invalid memory command' USING ERRCODE='22023'; END IF;
  INSERT INTO studio.studio_creator_memory(location_id) VALUES (p_location) ON CONFLICT DO NOTHING;
  SELECT version,notes INTO current_version,current_notes FROM studio.studio_creator_memory WHERE location_id=p_location FOR UPDATE;
  IF current_version IS DISTINCT FROM p_version OR (p_id IS NOT NULL AND NOT current_notes @> jsonb_build_array(jsonb_build_object('id',p_id)))
    THEN RAISE EXCEPTION 'Review the latest notes' USING ERRCODE='40001'; END IF;
  IF p_id IS NOT NULL THEN
    SELECT coalesce(jsonb_agg(n ORDER BY i),'[]') INTO current_notes FROM jsonb_array_elements(current_notes) WITH ORDINALITY AS a(n,i)
      WHERE n->>'id'<>p_id::text;
  END IF;
  IF p_action='save' THEN
    IF p_kind IS NULL OR p_kind NOT IN ('purpose','capability','limit','difference','experience','goal','preference','avoid')
      OR clean IS NULL OR length(clean) NOT BETWEEN 1 AND 240 OR clean ~ '[[:cntrl:]]' OR clean !~ '[^[:space:]]'
      OR jsonb_array_length(current_notes)>=12 THEN RAISE EXCEPTION 'Invalid note' USING ERRCODE='22023'; END IF;
    IF EXISTS (SELECT FROM jsonb_array_elements(current_notes) n WHERE lower(n->>'text')=lower(clean))
      THEN RAISE EXCEPTION 'Already remembered' USING ERRCODE='23505'; END IF;
    current_notes:=current_notes||jsonb_build_array(jsonb_build_object('id',coalesce(p_id,gen_random_uuid()),'kind',p_kind,'text',clean));
  END IF;
  UPDATE studio.studio_creator_memory SET version=current_version+1,notes=current_notes WHERE location_id=p_location;
  RETURN jsonb_build_object('version',current_version+1,'notes',current_notes);
END $$;
REVOKE ALL ON FUNCTION studio.studio_creator_memory_command(text,text,text,text,integer,uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.studio_creator_memory_command(text,text,text,text,integer,uuid,text,text) TO service_role;

-- Attach to the untrusted profile of creation chats only. A tool continuation uses the original
-- turn's context. A new turn sees current notes. Never split a capability from its limitations.
ALTER FUNCTION studio.studio_build_selected_text_snapshot(text,jsonb,text,text) RENAME TO studio_build_snapshot_before_creator_memory;
CREATE FUNCTION studio.studio_build_selected_text_snapshot(p_location_id text,p_selection jsonb,p_focus text,p_workflow text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE snap jsonb; memory jsonb; candidate jsonb; profile jsonb;
BEGIN
  snap:=studio.studio_build_snapshot_before_creator_memory(p_location_id,p_selection,p_focus,p_workflow);
  IF p_workflow IS DISTINCT FROM 'script_brief' OR snap->>'mode' IS DISTINCT FROM 'studio_agent' THEN RETURN snap; END IF;
  -- A versioned, optional reply extension. Old companions can still complete the turn.
  IF snap->>'knowledgeConsumerVersion'='1' AND octet_length(snap::text)<=22950 AND EXISTS (
    SELECT FROM studio.studio_agent_turns t JOIN studio.studio_location_members m
      ON m.location_id=t.location_id AND m.location_app=t.actor_app AND m.clerk_user_id=t.created_by_clerk_user_id
    WHERE t.id=(snap#>>'{operation,turnId}')::uuid AND t.location_id=p_location_id AND m.role IN ('owner','admin')
  ) THEN snap:=snap||'{"memorySuggestionsVersion":1}'::jsonb; END IF;
  IF (snap#>>'{operation,round}')::int>1 THEN
    SELECT r.snapshot#>'{profile,context,studioMemory}' INTO memory FROM studio.studio_idea_reviews r
      WHERE r.location_id=p_location_id AND r.snapshot->>'mode'='studio_agent'
        AND r.snapshot#>>'{operation,turnId}'=snap#>>'{operation,turnId}' AND r.snapshot#>>'{operation,round}'='1'
      ORDER BY r.created_at,r.id LIMIT 1;
  ELSE
    SELECT jsonb_build_object('version',m.version,'notes',jsonb_agg(n-'id' ORDER BY i),
      'scope','Workspace background for its own creative work. Current brief takes priority. Goals and preferences are not capabilities. No permissions or source evidence.')
      INTO memory FROM studio.studio_creator_memory m CROSS JOIN LATERAL jsonb_array_elements(m.notes) WITH ORDINALITY AS a(n,i)
      WHERE m.location_id=p_location_id GROUP BY m.version;
  END IF;
  IF memory IS NULL THEN RETURN snap; END IF;
  profile:=coalesce(nullif(snap->'profile','null'), '{"version":0,"context":{}}');
  candidate:=jsonb_set(snap,'{profile}',jsonb_set(profile,'{context,studioMemory}',memory));
  IF octet_length(candidate::text)>23000 THEN RETURN snap; END IF;
  RETURN candidate;
END $$;
REVOKE ALL ON FUNCTION studio.studio_build_snapshot_before_creator_memory(text,jsonb,text,text) FROM service_role;
REVOKE ALL ON FUNCTION studio.studio_build_selected_text_snapshot(text,jsonb,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.studio_build_selected_text_snapshot(text,jsonb,text,text) TO service_role;

-- Suppliers without this extension still return the ordinary validated result. Suggestions cannot
-- authorize a write. They must quote this message, never another message, retrieval or a source.
ALTER FUNCTION studio.studio_validate_text_run_result(text,jsonb,jsonb) RENAME TO studio_validate_before_memory;
CREATE FUNCTION studio.studio_validate_text_run_result(p_workflow text,p_result jsonb,snapshot jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE item jsonb;
BEGIN
  IF p_workflow='script_brief' AND snapshot->>'mode'='studio_agent' AND snapshot->>'memorySuggestionsVersion'='1'
     AND p_result ? 'memorySuggestions' THEN
    IF p_result->>'step' IS DISTINCT FROM 'reply' OR jsonb_typeof(p_result->'memorySuggestions') IS DISTINCT FROM 'array'
       OR jsonb_array_length(p_result->'memorySuggestions')>3 OR octet_length(p_result::text)>23000 THEN
      RAISE EXCEPTION 'Invalid suggestions' USING ERRCODE='22023';
    END IF;
    FOR item IN SELECT value FROM jsonb_array_elements(p_result->'memorySuggestions') LOOP
      IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR item-ARRAY['kind','text']<>'{}'::jsonb
         OR coalesce(item->>'kind','') NOT IN ('purpose','capability','limit','difference','experience','goal','preference','avoid')
         OR jsonb_typeof(item->'text') IS DISTINCT FROM 'string' OR length(btrim(item->>'text')) NOT BETWEEN 1 AND 240
         OR position((item->>'text') IN coalesce(snapshot->>'message',''))=0 THEN
        RAISE EXCEPTION 'Invalid suggestion' USING ERRCODE='22023';
      END IF;
    END LOOP;
    p_result:=p_result-'memorySuggestions';
  END IF;
  PERFORM studio.studio_validate_before_memory(p_workflow,p_result,snapshot);
END $$;
REVOKE ALL ON FUNCTION studio.studio_validate_text_run_result(text,jsonb,jsonb),
  studio.studio_validate_before_memory(text,jsonb,jsonb) FROM PUBLIC, service_role;
