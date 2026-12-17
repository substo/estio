-- Studio constructs these observations from a versioned synthesis and exact saved
-- quotes. The client supplies a selection and hash, never the serialized context.
-- Keep limits on untrusted inputs and on all other review and job types.
ALTER TABLE studio.studio_agent_turns DROP CONSTRAINT studio_agent_turns_video_brief_check,
  ADD CONSTRAINT studio_agent_turns_video_brief_check CHECK (
    video_brief IS NULL OR (jsonb_typeof(video_brief)='object' AND
      (octet_length(video_brief::text)<=23000 OR
       (video_brief#>'{observation,videoReuse,concepts}' IS NOT NULL AND
        jsonb_typeof(video_brief#>'{observation,videoReuse,concepts}')='array' AND
        coalesce(jsonb_typeof(video_brief#>'{observation,items}')='array',false)))));

ALTER TABLE studio.studio_idea_reviews DROP CONSTRAINT studio_idea_reviews_snapshot_check,
 ADD CONSTRAINT studio_idea_reviews_snapshot_check CHECK (jsonb_typeof(snapshot)='object' AND (coalesce((workflow='script_brief' AND snapshot#>>'{mode}'='studio_agent'
    AND snapshot#>'{observations,0,round}'='0'::jsonb
    AND jsonb_typeof(snapshot#>'{observations,0,result,items}')='array'
    AND jsonb_typeof(snapshot#>'{observations,0,result,videoReuse,concepts}')='array'),false)
  OR octet_length(snapshot::text)<=CASE
  WHEN snapshot->>'knowledgeConversationsVersion'='1' THEN 400000
  WHEN snapshot->>'conversationLearningVersion'='1' THEN 100000 ELSE 24000 END));

ALTER TABLE studio.studio_jobs DROP CONSTRAINT studio_jobs_payload_check,
 ADD CONSTRAINT studio_jobs_payload_check CHECK (jsonb_typeof(payload)='object' AND (coalesce((kind='studio.text_run' AND payload#>>'{snapshot,mode}'='studio_agent'
    AND payload->>'workflow'='script_brief'
    AND payload#>'{snapshot,observations,0,round}'='0'::jsonb
    AND jsonb_typeof(payload#>'{snapshot,observations,0,result,items}')='array'
    AND jsonb_typeof(payload#>'{snapshot,observations,0,result,videoReuse,concepts}')='array'),false)
  OR octet_length(payload::text)<=CASE
  WHEN kind='studio.knowledge_repository' AND payload->>'knowledgeLocalProject'='true' THEN 320000
  WHEN kind='studio.knowledge_repository' AND payload->>'knowledgeLearnProject'='true' THEN 320000
  WHEN kind='studio.knowledge_feature_card' THEN 64000
  WHEN payload#>>'{snapshot,knowledgeConversationsVersion}'='1' THEN 450000
  WHEN payload#>>'{snapshot,conversationLearningVersion}'='1' THEN 105000
  WHEN kind='studio.knowledge_repository' AND payload->>'localProjectCollection'='true' THEN 450000 ELSE 65536 END));

-- Replace in place so the existing owner and grants remain intact.
CREATE OR REPLACE FUNCTION studio.studio_build_snapshot_before_creator_memory(p_location_id text,p_selection jsonb,p_focus text,p_workflow text)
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
      'conversation',jsonb_build_array(jsonb_build_object('owner',prior.message,
        'assistant',prior.result->>'reply','proposed','[]'::jsonb)),
      'decisions',coalesce(prior.result->'decisions','[]'::jsonb));
  END IF;
  RETURN snap;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_build_snapshot_before_video_research(p_location_id text,p_selection jsonb,p_focus text,p_workflow text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE snap jsonb; memory jsonb; candidate jsonb; profile jsonb;
BEGIN
  snap:=studio.studio_build_snapshot_before_creator_memory(p_location_id,p_selection,p_focus,p_workflow);
  IF p_workflow IS DISTINCT FROM 'script_brief' OR snap->>'mode' IS DISTINCT FROM 'studio_agent' THEN RETURN snap; END IF;
  -- A versioned, optional reply extension. Old companions can still complete the turn.
  IF snap->>'knowledgeConsumerVersion'='1' AND (snap#>'{observations,0,result,videoReuse}' IS NOT NULL OR octet_length(snap::text)<=22950) AND EXISTS (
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
  IF snap#>'{observations,0,result,videoReuse}' IS NULL AND octet_length(candidate::text)>23000 THEN RETURN snap; END IF;
  RETURN candidate;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_build_selected_text_snapshot(p_location_id text,p_selection jsonb,p_focus text,p_workflow text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE snap jsonb; turn studio.studio_agent_turns%rowtype; prior studio.studio_agent_turns%rowtype;
  brief text; context jsonb; proposals jsonb;
BEGIN
  snap:=studio.studio_build_snapshot_before_video_research(p_location_id,p_selection,p_focus,p_workflow);
  IF p_workflow IS DISTINCT FROM 'script_brief' OR snap->>'mode' IS DISTINCT FROM 'studio_agent' THEN RETURN snap; END IF;
  SELECT * INTO STRICT turn FROM studio.studio_agent_turns WHERE location_id=p_location_id AND id=(snap#>>'{operation,turnId}')::uuid;
  SELECT coalesce(payload#>>'{creation,brief}','') INTO STRICT brief FROM studio.studio_records
    WHERE location_id=p_location_id AND id=turn.record_id AND deleted_at IS NULL;
  -- The original creation snapshot takes only 600 characters. A selected
  -- brief may contain the outcome or constraints in its final paragraph.
  IF length(brief)>600 AND length(brief)<=4000 THEN
    snap:=jsonb_set(snap,'{draft,brief}',to_jsonb(brief));
  END IF;
  IF turn.video_brief IS NULL THEN
    IF octet_length(snap::text)>24000 THEN RAISE EXCEPTION 'Brief exceeds draft capacity' USING ERRCODE='SV002'; END IF;
    RETURN snap;
  END IF;
  -- A composed card/vote can contain model text. Never propose that text as an admin memory.
  IF turn.video_brief#>>'{command,brainstormRound}'='true' THEN
    snap:=(snap-'memorySuggestionsVersion')||'{"brainstormRound":true}'::jsonb;
  END IF;
  -- Preserve the full reply for a follow-up like "use idea three". Keep
  -- the existing exact-brief, actor, app, draft and immediately-prior fences.
  IF jsonb_array_length(snap->'conversation')=1 THEN
    SELECT * INTO prior FROM studio.studio_agent_turns t
      WHERE t.location_id=p_location_id AND t.record_id=turn.record_id AND t.actor_app=turn.actor_app
        AND t.created_by_clerk_user_id=turn.created_by_clerk_user_id AND t.seq<turn.seq
      ORDER BY t.seq DESC LIMIT 1;
    IF prior.status='done' AND prior.video_brief=turn.video_brief THEN
      SELECT jsonb_agg(p->>'text' ORDER BY n) INTO proposals
        FROM jsonb_array_elements(prior.result->'proposals') WITH ORDINALITY a(p,n)
        WHERE p->>'stage'='Concept';
    END IF;
  END IF;
  IF proposals IS NOT NULL THEN
    snap:=jsonb_set(snap,'{conversation,0,proposed}',proposals);
  END IF;
  IF snap->>'knowledgeConsumerVersion' IS DISTINCT FROM '1' THEN RETURN snap; END IF;
  context:=studio.studio_video_creative_context(p_location_id,turn.created_by_clerk_user_id,turn.record_id,
    concat_ws(' ',turn.video_brief#>>'{observation,videoReuse,title}',turn.video_brief#>>'{command,creative,example}',
      left(turn.message,350),left(brief,300),snap#>>'{profile,context,offer}'));
  RETURN snap||jsonb_build_object('creativeContext',context);
END $$;
