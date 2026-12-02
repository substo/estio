BEGIN;

CREATE INDEX studio_source_assist_history_idx ON studio.studio_idea_reviews(
 location_id,actor_app,created_by_clerk_user_id,(snapshot#>>'{source,id}'),created_at DESC,id DESC
) WHERE workflow='knowledge_extract' AND snapshot->>'mode'='source_assist';

CREATE OR REPLACE FUNCTION studio.studio_build_selected_text_snapshot(p_location_id text,p_selection jsonb,p_focus text,p_workflow text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE snap jsonb; root studio.studio_knowledge_topics%rowtype; pending jsonb; chat jsonb;
BEGIN
 snap:=studio.studio_build_snapshot_before_setup(p_location_id,p_selection,p_focus,p_workflow);
 IF snap->>'mode' IS DISTINCT FROM 'studio_agent' THEN RETURN snap; END IF;
 SELECT t.* INTO root FROM studio.studio_knowledge_topics t JOIN studio.studio_records r USING(location_id,id)
 WHERE t.location_id=p_location_id AND t.id::text=snap#>>'{ideas,0,id}' AND t.subject_id=t.id AND r.payload->'knowledgeSetup'='true';
 IF NOT FOUND THEN RETURN snap; END IF;
 chat:=jsonb_build_object('subjectId',root.id,'name',root.payload->>'name','savedPlan',root.setup_application->'plan');
 snap:=(snap-ARRAY['ourBusiness','profile','template','sources','audience','researchScope','researchTopics','webSources','length'])
   ||jsonb_build_object('knowledgeConsumerVersion',1,'contract',4,'sources','[]'::jsonb,'knowledgeSetup',chat);
 -- A first round already queued before this migration retains its existing contract.
 IF EXISTS (SELECT 1 FROM studio.studio_idea_reviews r
   WHERE r.location_id=p_location_id AND r.prompt_version='studio.agent.v5'
     AND r.snapshot#>>'{operation,turnId}'=snap#>>'{operation,turnId}'
     AND r.snapshot#>>'{operation,round}'='1' AND r.snapshot ? 'knowledgeSetup') THEN
   RETURN snap||jsonb_build_object('observations','[]'::jsonb);
 END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(u) ORDER BY u.created_at DESC,u.id),'[]'::jsonb) INTO pending FROM (
   SELECT id,action,left(proposed_statement,240) AS statement,left(reasoning,200) AS reasoning,created_at
   FROM studio.studio_knowledge_updates WHERE location_id=p_location_id AND subject_id=root.id AND status='proposed'
   ORDER BY created_at DESC,id LIMIT 4
 ) u;
 snap:=snap||jsonb_build_object('knowledgeChatVersion',1);
 chat:=chat||jsonb_build_object('pendingUpdates',pending);
 IF octet_length(jsonb_set(snap,'{knowledgeSetup}',chat)::text)<=23000 THEN
   snap:=jsonb_set(snap,'{knowledgeSetup}',chat);
 END IF;
 IF octet_length(snap::text)>24000 THEN RAISE EXCEPTION 'Subject conversation exceeds the bounded review size' USING ERRCODE='22023'; END IF;
 RETURN snap;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_stamp_knowledge_consumer_prompt() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF NEW.snapshot->>'knowledgeChatVersion'='1' THEN NEW.prompt_version:='studio.agent.v6';
 ELSIF NEW.snapshot->>'knowledgeConsumerVersion'='1' THEN NEW.prompt_version:='studio.agent.v5';
 ELSIF NEW.snapshot ? 'ourBusiness' OR NEW.snapshot->>'researchScope'='internal_and_web' THEN
   NEW.prompt_version:=CASE NEW.prompt_version
      WHEN 'studio.creation.v1' THEN 'studio.creation.v2'
      WHEN 'studio.idea-review.v2' THEN 'studio.idea-review.v3'
      WHEN 'studio.script-brief.v2' THEN 'studio.script-brief.v3'
      ELSE NEW.prompt_version END;
 END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_agent_record_step(p_location text,p_app text,p_actor text,p_turn uuid,p_round integer,p_review uuid,p_observation jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE t studio.studio_agent_turns%rowtype; run studio.studio_idea_reviews%rowtype;
BEGIN
  PERFORM studio.studio_lock_location_member(p_location,p_app,p_actor);
  SELECT * INTO t FROM studio.studio_agent_turns WHERE id=p_turn AND location_id=p_location AND actor_app=p_app AND created_by_clerk_user_id=p_actor FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Message unavailable' USING ERRCODE='40001'; END IF;
  IF t.status<>'running' OR jsonb_array_length(t.rounds)>=p_round THEN RETURN to_jsonb(t); END IF;
  IF p_round NOT BETWEEN 1 AND 4 OR jsonb_array_length(t.rounds)<>p_round-1 THEN RAISE EXCEPTION 'Round out of order' USING ERRCODE='40001'; END IF;
  SELECT * INTO run FROM studio.studio_idea_reviews WHERE id=p_review AND location_id=p_location AND actor_app=p_app AND created_by_clerk_user_id=p_actor
    AND workflow='script_brief' AND prompt_version IN ('studio.agent.v1','studio.agent.v2','studio.agent.v3','studio.agent.v4','studio.agent.v5','studio.agent.v6') AND snapshot#>>'{operation,turnId}'=p_turn::text
    AND snapshot#>>'{operation,round}'=p_round::text AND result IS NOT NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Round result unavailable' USING ERRCODE='40001'; END IF;
  IF run.result->>'step'='tool' THEN
    IF p_observation IS NULL OR jsonb_typeof(p_observation)<>'object' OR octet_length(p_observation::text)>5000 OR p_round>=4 THEN
      RAISE EXCEPTION 'Invalid tool observation' USING ERRCODE='22023';
    END IF;
    UPDATE studio.studio_agent_turns SET updated_at=clock_timestamp(),
      rounds=rounds||jsonb_build_array(jsonb_build_object('round',p_round,'reviewId',p_review,'tool',run.result->'tool','observation',p_observation))
      WHERE id=t.id RETURNING * INTO t;
  ELSIF p_observation->>'lengthRevision'='true' THEN
    -- The reply missed the requested length by a meaningful margin: keep the turn running and ask once more with the measured gap.
    IF jsonb_typeof(p_observation)<>'object' OR octet_length(p_observation::text)>5000 OR p_round>3 THEN
      RAISE EXCEPTION 'Invalid length revision' USING ERRCODE='22023';
    END IF;
    UPDATE studio.studio_agent_turns SET updated_at=clock_timestamp(),
      rounds=rounds||jsonb_build_array(jsonb_build_object('round',p_round,'reviewId',p_review,'tool',NULL,'observation',p_observation))
      WHERE id=t.id RETURNING * INTO t;
  ELSE
    UPDATE studio.studio_agent_turns SET status='done',updated_at=clock_timestamp(),
      rounds=rounds||jsonb_build_array(jsonb_build_object('round',p_round,'reviewId',p_review,'tool',NULL,'observation',NULL)),
      result=run.result-'step'-'tool' WHERE id=t.id RETURNING * INTO t;
  END IF;
  RETURN to_jsonb(t);
END;
$$;

CREATE OR REPLACE FUNCTION studio.studio_apply_knowledge_setup(p_location text,p_app text,p_user text,p_request uuid,p_subject uuid,p_turn uuid,p_index integer,p_undo boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE root studio.studio_knowledge_topics%rowtype; command jsonb; result jsonb; proposal jsonb; plan jsonb;
 topic_name text; created_topic_id uuid; created jsonb:='[]'; old_plan jsonb; child jsonb;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
 command:=jsonb_build_object('actor',p_user,'app',p_app,'action','discovery.setup','subject',p_subject,'turn',p_turn,'index',p_index,'undo',p_undo);
 result:=studio.studio_knowledge_request_replay(p_location,p_request,command);
 IF result IS NOT NULL THEN RETURN result; END IF;
 SELECT * INTO root FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=p_subject AND subject_id=id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Subject unavailable' USING ERRCODE='P0002'; END IF;
 SELECT t.result->'proposals'->p_index INTO proposal FROM studio.studio_agent_turns t
 JOIN studio.studio_idea_reviews r ON r.location_id=t.location_id AND r.id=(t.rounds#>>'{0,reviewId}')::uuid
 WHERE t.location_id=p_location AND t.record_id=p_subject AND t.id=p_turn AND t.status='done'
   AND t.actor_app=p_app AND t.created_by_clerk_user_id=p_user AND p_index=0
   AND r.snapshot#>>'{knowledgeSetup,subjectId}'=p_subject::text AND r.prompt_version IN ('studio.agent.v5','studio.agent.v6');
 IF proposal->>'stage' IS DISTINCT FROM 'Concept' THEN RAISE EXCEPTION 'Setup proposal unavailable' USING ERRCODE='P0002'; END IF;
 IF p_undo THEN
   IF root.setup_application->>'turnId' IS DISTINCT FROM p_turn::text THEN
     RAISE EXCEPTION 'This setup changed' USING ERRCODE='40001';
   END IF;
   plan:=root.setup_application->'plan';
   IF root.payload#>'{subject,lenses}' IS DISTINCT FROM plan->'lenses' OR
      root.payload#>'{subject,goal}' IS DISTINCT FROM plan->'goal' THEN
     RAISE EXCEPTION 'This setup changed' USING ERRCODE='40001';
   END IF;
   FOR child IN SELECT value FROM jsonb_array_elements(root.setup_application->'created') LOOP
     created_topic_id:=(child->>'id')::uuid;
     PERFORM 1 FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=created_topic_id AND parent_id=p_subject
       AND payload->>'name'=child->>'name' FOR UPDATE;
     IF NOT FOUND OR EXISTS (SELECT 1 FROM studio.studio_knowledge_topics WHERE location_id=p_location AND parent_id=created_topic_id)
       OR EXISTS (SELECT 1 FROM studio.studio_knowledge_insights WHERE location_id=p_location AND topic_id=created_topic_id)
       OR EXISTS (SELECT 1 FROM studio.studio_knowledge_updates WHERE location_id=p_location AND topic_id=created_topic_id)
       OR EXISTS (SELECT 1 FROM studio.studio_knowledge_briefs WHERE location_id=p_location AND topic_id=created_topic_id) THEN
       RAISE EXCEPTION 'A proposed topic has since changed or gained Knowledge' USING ERRCODE='40001';
     END IF;
     DELETE FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=created_topic_id;
   END LOOP;
   old_plan:=root.setup_application->'previous';
   UPDATE studio.studio_knowledge_topics SET setup_application=NULL,
     payload=jsonb_set(payload,'{subject}',((payload->'subject')-'goal'::text)||old_plan)
   WHERE location_id=p_location AND id=p_subject;
 ELSE
   IF root.setup_application IS NOT NULL THEN RAISE EXCEPTION 'Undo the current setup first' USING ERRCODE='40001'; END IF;
   plan:=(proposal->>'text')::jsonb;
   IF jsonb_typeof(plan) IS DISTINCT FROM 'object' OR (plan-ARRAY['goal','lenses','topics'])<>'{}'::jsonb
      OR jsonb_typeof(plan->'goal') IS DISTINCT FROM 'string' OR char_length(btrim(plan->>'goal')) NOT BETWEEN 1 AND 400
      OR jsonb_typeof(plan->'lenses') IS DISTINCT FROM 'array' OR jsonb_array_length(plan->'lenses') NOT BETWEEN 1 AND 8
      OR NOT to_jsonb(studio.studio_knowledge_lenses()) @> (plan->'lenses')
      OR jsonb_typeof(plan->'topics') IS DISTINCT FROM 'array' OR jsonb_array_length(plan->'topics') NOT BETWEEN 1 AND 5
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(plan->'topics') x WHERE jsonb_typeof(x)<>'string')
   THEN RAISE EXCEPTION 'Invalid subject plan' USING ERRCODE='22023'; END IF;
   FOR topic_name IN SELECT value FROM jsonb_array_elements_text(plan->'topics') LOOP
     IF EXISTS (SELECT 1 FROM studio.studio_knowledge_topics WHERE location_id=p_location AND parent_id=p_subject
      AND studio.studio_knowledge_topic_key(payload->>'name')=studio.studio_knowledge_topic_key(topic_name)) THEN CONTINUE; END IF;
     created_topic_id:=studio.studio_knowledge_child_topic(p_location,p_subject,p_subject,topic_name,p_app,p_user);
     created:=created||jsonb_build_array(jsonb_build_object('id',created_topic_id,'name',btrim(topic_name)));
   END LOOP;
   UPDATE studio.studio_knowledge_topics SET setup_application=jsonb_build_object(
     'turnId',p_turn,'plan',plan,'created',created,'previous',jsonb_strip_nulls(jsonb_build_object(
       'lenses',payload#>'{subject,lenses}','goal',payload#>'{subject,goal}'))),
     payload=jsonb_set(payload,'{subject}',(payload->'subject')||jsonb_build_object('goal',plan->'goal','lenses',plan->'lenses'))
   WHERE location_id=p_location AND id=p_subject;
 END IF;
 PERFORM studio.studio_mark_knowledge_briefs_stale(p_location,ARRAY[p_subject]);
 result:=jsonb_build_object('turnId',CASE WHEN p_undo THEN NULL ELSE p_turn END);
 INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result) VALUES(p_location,p_request,command,result);
 RETURN result;
END $$;

ALTER FUNCTION studio.studio_pick_text_device(text,text,text,text,jsonb,jsonb,text,uuid) RENAME TO studio_pick_text_device_before_knowledge_chat;
CREATE FUNCTION studio.studio_pick_text_device(p_location text,p_app text,p_user text,p_workflow text,p_command jsonb,p_snapshot jsonb,p_provider text,p_device uuid)
RETURNS studio.studio_devices LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT d.* FROM studio.studio_pick_text_device_before_knowledge_chat(p_location,p_app,p_user,p_workflow,p_command,p_snapshot,p_provider,p_device) d
 WHERE p_snapshot->>'knowledgeChatVersion' IS DISTINCT FROM '1' OR d.report->>'knowledgeChatVersion'='1'
$$;
REVOKE ALL ON FUNCTION studio.studio_pick_text_device(text,text,text,text,jsonb,jsonb,text,uuid) FROM PUBLIC;

COMMIT;
