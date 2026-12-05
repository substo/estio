-- Reviewing a Knowledge update.
-- 1. The agent writes the headline and bullets with each proposal (propose_change input "levels"). Keep applies them at once
--    when the text is kept as written; edited text or an older proposal without levels starts the ordinary cascade step.
-- 2. Bullets may carry a bold label ("**Keep is instant:** …") and up to three sub-bullets, each on its own line starting "- ".
--    Earlier single-line bullets stay valid. The headline remains one line.

CREATE OR REPLACE FUNCTION studio.studio_valid_reading_levels(p_levels jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
BEGIN
 IF jsonb_typeof(p_levels) IS DISTINCT FROM 'object' OR p_levels-ARRAY['headline','bullets']<>'{}'
  OR jsonb_typeof(p_levels->'headline') IS DISTINCT FROM 'string'
  OR char_length(btrim(p_levels->>'headline')) NOT BETWEEN 1 AND 100 OR p_levels->>'headline' ~ '[\r\n]'
  OR jsonb_typeof(p_levels->'bullets') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
 IF p_levels::text ~ '\[[a-zA-Z]{1,3}:[0-9a-fA-F-]{8,40}\]' THEN RETURN false; END IF;
 RETURN jsonb_array_length(p_levels->'bullets') BETWEEN 3 AND 6
  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_levels->'bullets') b
   WHERE jsonb_typeof(b)<>'string' OR char_length(btrim(b#>>'{}')) NOT BETWEEN 1 AND 1200
     OR btrim(b#>>'{}') !~ '^[^\r\n]+(\n- [^\r\n]+){0,3}$');
END $$;

-- Keep as written: the levels the agent wrote with the proposal are saved for the new takeaway and cascade step 2 is recorded
-- as done, so only the topic and subject overview checks remain. Anything else returns "none" and the caller starts the
-- ordinary cascade.
CREATE FUNCTION studio.studio_apply_prepared_update_levels(p_location text,p_app text,p_user text,p_update uuid,p_insight uuid,p_route jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE u studio.studio_knowledge_updates%rowtype; i studio.studio_knowledge_insights%rowtype;
 levels jsonb; chain uuid; before_text text; advanced text;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
 SELECT * INTO u FROM studio.studio_knowledge_updates WHERE location_id=p_location AND id=p_update
   AND status IN ('applied','auto_applied') AND action IN ('add','revise') FOR UPDATE;
 IF NOT FOUND OR p_insight IS NULL THEN RETURN jsonb_build_object('outcome','none'); END IF;
 levels:=u.pilot_change#>'{input,levels}';
 IF jsonb_typeof(levels) IS DISTINCT FROM 'object' THEN RETURN jsonb_build_object('outcome','none','why','not_written'); END IF;
 SELECT * INTO i FROM studio.studio_knowledge_insights WHERE location_id=p_location AND id=p_insight AND status='approved' AND superseded_by IS NULL;
 IF NOT FOUND OR NOT studio.studio_same_level_text(i.statement,u.pilot_change#>>'{input,text}') THEN
   RETURN jsonb_build_object('outcome','none','why','edited');
 END IF;
 IF cardinality(studio.studio_reading_level_citation_ids(i.statement))>0
   OR NOT studio.studio_valid_reading_levels(levels)
   OR NOT studio.studio_reading_levels_faithful(levels,i.statement) THEN
   RETURN jsonb_build_object('outcome','none','why','invalid');
 END IF;
 INSERT INTO studio.studio_knowledge_reading_levels(location_id,target_kind,target_id,levels,state,actor,app)
 VALUES(p_location,'takeaway',p_insight,levels,'current',p_user,p_app)
 ON CONFLICT(location_id,target_kind,target_id) DO UPDATE SET levels=excluded.levels,state='current',job_id=NULL,
   regenerate=false,updated_at=clock_timestamp();
 PERFORM studio.studio_knowledge_update_audit(p_location,p_app,p_user,gen_random_uuid(),p_update,p_insight,'reading_levels','approved',
   jsonb_build_object('decision','update','reason','Written with the proposal.','levels',levels));
 before_text:=coalesce(u.pilot_change#>>'{before,text}',
   (SELECT t.statement FROM studio.studio_knowledge_insights t WHERE t.location_id=p_location AND t.id=u.target_insight_id),'');
 chain:=studio.studio_create_knowledge_cascade(p_location,p_app,p_user,p_insight,i.topic_id,before_text,i.statement);
 IF chain IS NULL THEN RETURN jsonb_build_object('outcome','prepared','chainId',NULL); END IF;
 UPDATE studio.studio_knowledge_cascades SET status='applied',decision='update',
   reason='Bullets and headline were written with the proposal.',updated_at=clock_timestamp()
 WHERE location_id=p_location AND chain_id=chain AND step=2;
 advanced:=studio.studio_advance_knowledge_cascade(p_location,chain,p_route,false);
 RETURN jsonb_build_object('outcome','prepared','chainId',chain,'advanced',advanced,'decision','update');
END $$;

REVOKE ALL ON FUNCTION studio.studio_apply_prepared_update_levels(text,text,text,uuid,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.studio_apply_prepared_update_levels(text,text,text,uuid,uuid,jsonb) TO service_role;
