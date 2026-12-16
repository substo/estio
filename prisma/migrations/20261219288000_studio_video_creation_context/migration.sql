-- Keep the selected video material with its turn for retry, follow-up rounds and citation navigation.
ALTER TABLE studio.studio_agent_turns ADD COLUMN video_brief jsonb
  CHECK (video_brief IS NULL OR (jsonb_typeof(video_brief)='object' AND octet_length(video_brief::text)<=23000));

-- Text admission already serializes review creation and locks the selected device. Its manager check
-- needs a stable Location and role, but must not upgrade the Location lock after taking the review lock.
CREATE FUNCTION studio.studio_lock_text_ai_manager(p_location text,p_app text,p_user text)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  PERFORM studio.studio_lock_location_member(p_location,p_app,p_user);
  PERFORM FROM studio.studio_locations WHERE location_id=p_location AND app=p_app FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'AI settings access denied' USING ERRCODE='42501'; END IF;
  IF p_app='substo' AND NOT EXISTS (
    SELECT FROM studio.studio_location_members
    WHERE location_id=p_location AND location_app=p_app AND clerk_user_id=p_user AND role IN ('owner','admin')
  ) THEN RAISE EXCEPTION 'AI settings require a location owner or admin' USING ERRCODE='42501'; END IF;
END $$;

-- Keep both the explicit subscription path and the ordered Mac route on the same lock order.
DO $migration$
DECLARE target regprocedure; definition text; revised text;
BEGIN
  FOREACH target IN ARRAY ARRAY[
    'studio.studio_enqueue_routed_text_run_before_chain(text,text,text,text,jsonb)',
    'studio.studio_admit_text_route_before_synthesis(text,text,text,uuid,jsonb,jsonb,text)'
  ]::regprocedure[] LOOP
    definition:=pg_get_functiondef(target);
    revised:=replace(definition,'studio.studio_lock_ai_manager(','studio.studio_lock_text_ai_manager(');
    IF revised=definition THEN RAISE EXCEPTION 'Missing text admission manager lock: %',target; END IF;
    EXECUTE revised;
  END LOOP;
END $migration$;

-- Fence the linked source at admission and whenever the normal queue builds a new round.
CREATE FUNCTION studio.studio_lock_agent_video_source(p_location text,p_app text,p_record uuid,p_brief jsonb)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE selected_source uuid := (p_brief->>'sourceId')::uuid; outline_id uuid;
BEGIN
  PERFORM FROM studio.studio_records s
    JOIN studio.studio_record_links l ON l.location_id=s.location_id AND l.target_id=s.id AND l.source_id=p_record
    WHERE s.location_id=p_location AND s.id=selected_source AND s.kind='reference' AND NOT s.archived AND s.deleted_at IS NULL
      AND s.version=(p_brief#>>'{command,sourceVersion}')::bigint
    FOR SHARE OF s,l;
  IF NOT FOUND THEN RAISE EXCEPTION 'Video link or source is no longer current' USING ERRCODE='SV001'; END IF;

  SELECT o.id INTO outline_id FROM studio.studio_knowledge_outlines o
    WHERE o.location_id=p_location AND o.actor_app=p_app AND o.source_id=selected_source
    ORDER BY o.created_at DESC,o.id LIMIT 1 FOR SHARE;
  IF outline_id IS DISTINCT FROM (p_brief#>>'{command,outlineId}')::uuid THEN
    RAISE EXCEPTION 'Video outline is no longer current' USING ERRCODE='SV001';
  END IF;
END $$;

CREATE FUNCTION studio.studio_agent_begin_video_turn(p_location text,p_app text,p_actor text,p_record uuid,p_turn uuid,
  p_message text,p_provider text,p_target integer,p_selection jsonb,p_evidence uuid[],p_scope text,p_video_brief jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE begun jsonb; prior jsonb; existing boolean;
BEGIN
  PERFORM studio.studio_lock_location_member(p_location,p_app,p_actor);
  PERFORM pg_advisory_xact_lock(hashtextextended('agent:'||p_location||':'||p_record::text,0));
  SELECT t.video_brief INTO prior FROM studio.studio_agent_turns t WHERE t.id=p_turn;
  existing:=FOUND;
  IF existing AND prior IS DISTINCT FROM p_video_brief THEN
    RAISE EXCEPTION 'Message video brief already used' USING ERRCODE='23505';
  END IF;
  IF p_video_brief IS NOT NULL THEN
    IF p_evidence IS NOT NULL OR p_selection IS NOT NULL OR p_scope IS DISTINCT FROM 'internal'
      OR jsonb_typeof(p_video_brief#>'{observation,items}') IS DISTINCT FROM 'array'
      OR jsonb_array_length(p_video_brief#>'{observation,items}')<1 THEN
      RAISE EXCEPTION 'Invalid video brief context' USING ERRCODE='22023';
    END IF;
    PERFORM studio.studio_lock_agent_video_source(p_location,p_app,p_record,p_video_brief);
  END IF;
  begun:=studio.studio_agent_begin_scoped_turn(p_location,p_app,p_actor,p_record,p_turn,p_message,p_provider,p_target,p_selection,p_evidence,p_scope);
  IF NOT existing AND p_video_brief IS NOT NULL THEN
    UPDATE studio.studio_agent_turns SET video_brief=p_video_brief WHERE id=p_turn;
  END IF;
  RETURN begun;
END $$;

-- Wait for any first-round snapshot holding a share lock on this turn, then check its committed review.
CREATE FUNCTION studio.studio_agent_fail_unqueued_turn(p_location text,p_app text,p_actor text,p_turn uuid,
  p_request uuid,p_error text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE t studio.studio_agent_turns%rowtype;
BEGIN
  PERFORM studio.studio_lock_location_member(p_location,p_app,p_actor);
  SELECT * INTO t FROM studio.studio_agent_turns
    WHERE id=p_turn AND location_id=p_location AND actor_app=p_app AND created_by_clerk_user_id=p_actor FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF t.status='running' AND jsonb_array_length(t.rounds)=0 AND NOT EXISTS (
    SELECT FROM studio.studio_idea_reviews r
    WHERE r.location_id=p_location AND r.request_id=p_request AND r.actor_app=p_app AND r.created_by_clerk_user_id=p_actor
      AND r.workflow='script_brief' AND r.snapshot->>'mode'='studio_agent'
      AND r.snapshot#>>'{operation,turnId}'=p_turn::text AND r.snapshot#>>'{operation,round}'='1'
  ) THEN
    RETURN studio.studio_agent_fail_turn(p_location,p_app,p_actor,p_turn,p_error);
  END IF;
  RETURN to_jsonb(t);
END $$;

ALTER FUNCTION studio.studio_build_selected_text_snapshot(text,jsonb,text,text) RENAME TO studio_build_snapshot_before_video_brief;
CREATE FUNCTION studio.studio_build_selected_text_snapshot(p_location_id text,p_selection jsonb,p_focus text,p_workflow text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE snap jsonb; turn studio.studio_agent_turns%rowtype; prior studio.studio_agent_turns%rowtype;
BEGIN
  snap:=studio.studio_build_snapshot_before_video_brief(p_location_id,p_selection,p_focus,p_workflow);
  IF snap->>'mode' IS DISTINCT FROM 'studio_agent' THEN RETURN snap; END IF;
  SELECT * INTO turn FROM studio.studio_agent_turns WHERE location_id=p_location_id AND id=(snap#>>'{operation,turnId}')::uuid;
  IF turn.video_brief IS NULL THEN RETURN snap; END IF;
  PERFORM studio.studio_lock_agent_video_source(p_location_id,turn.actor_app,turn.record_id,turn.video_brief);
  -- Keep the current stage text, template and selected material. Continue the conversation only when
  -- the immediately preceding message used exactly the same video brief.
  snap:=snap||jsonb_build_object('sources','[]'::jsonb,'conversation','[]'::jsonb,'decisions','[]'::jsonb,'plan','[]'::jsonb,
    'observations',jsonb_build_array(jsonb_build_object('round',0,'tool',NULL,'result',turn.video_brief->'observation'))||(snap->'observations'));
  snap:=jsonb_set(snap,'{ideas,0,sources}','[]'::jsonb);
  SELECT * INTO prior FROM studio.studio_agent_turns t
    WHERE t.location_id=p_location_id AND t.record_id=turn.record_id AND t.actor_app=turn.actor_app
      AND t.created_by_clerk_user_id=turn.created_by_clerk_user_id AND t.seq<turn.seq
    ORDER BY t.seq DESC LIMIT 1;
  IF prior.status='done' AND prior.video_brief=turn.video_brief THEN
    snap:=snap||jsonb_build_object(
      'conversation',jsonb_build_array(jsonb_build_object('owner',left(prior.message,500),
        'assistant',left(prior.result->>'reply',700),'proposed','[]'::jsonb)),
      'decisions',coalesce(prior.result->'decisions','[]'::jsonb));
  END IF;
  IF octet_length(snap::text)>23000 THEN snap:=snap-'ourBusiness'; END IF;
  IF octet_length(snap::text)>23000 THEN RAISE EXCEPTION 'Video brief exceeds the bounded review size' USING ERRCODE='SV002'; END IF;
  RETURN snap;
END $$;

REVOKE ALL ON FUNCTION studio.studio_lock_text_ai_manager(text,text,text),
  studio.studio_lock_agent_video_source(text,text,uuid,jsonb),
  studio.studio_agent_begin_video_turn(text,text,text,uuid,uuid,text,text,integer,jsonb,uuid[],text,jsonb),
  studio.studio_agent_fail_unqueued_turn(text,text,text,uuid,uuid,text),
  studio.studio_build_selected_text_snapshot(text,jsonb,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_build_snapshot_before_video_brief(text,jsonb,text,text) FROM service_role;
GRANT EXECUTE ON FUNCTION studio.studio_agent_begin_video_turn(text,text,text,uuid,uuid,text,text,integer,jsonb,uuid[],text,jsonb),
  studio.studio_agent_fail_unqueued_turn(text,text,text,uuid,uuid,text),
  studio.studio_build_selected_text_snapshot(text,jsonb,text,text) TO service_role;
