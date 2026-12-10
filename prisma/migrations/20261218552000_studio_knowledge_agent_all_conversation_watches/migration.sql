-- Every coding-conversation collection in an agent Location reads through the Knowledge agent, not only the opted-in learning
-- scopes and baselines. A plain conversation watch (and its quick test) now compares each conversation with approved Knowledge
-- on the paired Mac instead of the previous local-project comparison.
DO $migration$
DECLARE def text; patched text;
BEGIN
 def:=pg_get_functiondef('studio.studio_knowledge_watch_companion_job(text,uuid,uuid,uuid,uuid,text)'::regprocedure);
 patched:=replace(def,$old$use_agent:=w.source_type='agent_conversations' AND (w.target ? '_learning' OR w.target ? '_conversationBaseline')
   AND coalesce(w.target#>>'{_watch,quickTest}','')<>'true'
   AND EXISTS(SELECT 1 FROM studio.studio_knowledge_agent_locations WHERE location_id=p_location);$old$,
   $new$use_agent:=w.source_type='agent_conversations'
   AND EXISTS(SELECT 1 FROM studio.studio_knowledge_agent_locations WHERE location_id=p_location);$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing conversation agent condition'; END IF;
 EXECUTE patched;
END $migration$;
