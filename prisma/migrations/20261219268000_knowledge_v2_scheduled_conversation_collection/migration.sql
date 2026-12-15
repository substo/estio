-- Conversation collection still uses the repository handler. The retired Local project
-- model workflow is not part of this device contract.
CREATE FUNCTION studio.studio_knowledge_conversation_collection_ready(p_report jsonb,p_target jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT coalesce(
    p_report->>'knowledgeRepositoryVersion'='1'
    AND p_report->>'knowledgeRepositoryReady'='true'
    AND p_report->'handlers' ? 'studio.knowledge_repository'
    AND p_report->>'knowledgeConversationsVersion'='1'
    AND p_report->>'knowledgeAgentConversationVersion'='1'
    AND p_report->'knowledgeConversationCheckouts' ? (p_target->>'repoPath')
    AND (NOT (p_target ? '_learning' OR p_target ? '_conversationBaseline')
      OR p_report->>'knowledgeConversationLearningVersion'='1'),false);
$$;

REVOKE ALL ON FUNCTION studio.studio_knowledge_conversation_collection_ready(jsonb,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;

DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_knowledge_watch_companion_job(text,uuid,uuid,uuid,uuid,text)'::regprocedure);
  patched:=replace(def,$old$ IF FOUND THEN RETURN to_jsonb(j); END IF;$old$,$new$ IF w.source_type='agent_conversations' AND NOT EXISTS (
   SELECT FROM studio.studio_knowledge_agent_locations WHERE location_id=p_location
 ) THEN RAISE EXCEPTION 'The Knowledge agent is disabled for this Location' USING ERRCODE='KW010'; END IF;
 IF j.id IS NOT NULL THEN
   IF w.source_type='agent_conversations' AND (j.payload->>'conversationAgent' IS DISTINCT FROM 'true'
     OR j.payload->>'repoPath' IS DISTINCT FROM w.target->>'repoPath'
     OR NOT EXISTS (
       SELECT FROM studio.studio_devices x WHERE x.id=j.device_id AND x.location_id=p_location AND x.app=actor_app
         AND x.created_by=actor AND x.revoked_at IS NULL AND x.processing_enabled AND NOT x.paused
         AND studio.studio_knowledge_conversation_collection_ready(x.report,w.target) FOR SHARE
     )
   ) THEN RAISE EXCEPTION 'No ready repository companion' USING ERRCODE='KW004'; END IF;
   RETURN to_jsonb(j);
 END IF;$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing conversation collection replay'; END IF;
  def:=patched;
  patched:=replace(def,$old$   AND (w.source_type<>'agent_conversations' OR (x.report->>'knowledgeConversationsVersion'='1' AND x.report->>'knowledgeLocalProjectVersion'='1'
     AND (x.report->'knowledgeConversationCheckouts') ? (w.target->>'repoPath')))$old$,
    $new$   AND (w.source_type<>'agent_conversations' OR studio.studio_knowledge_conversation_collection_ready(x.report,w.target))$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing conversation device selection'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_repository_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
  patched:=replace(def,$old$         AND (s.source_type<>'agent_conversations' OR (x.payload->>'sourceType'='agent_conversations'
           AND d.report->>'knowledgeConversationsVersion'='1' AND d.report->>'knowledgeLocalProjectVersion'='1'
           AND (d.report->'knowledgeConversationCheckouts') ? (x.payload->>'repoPath')))$old$,
    $new$         AND (s.source_type<>'agent_conversations' OR (x.payload @> '{"sourceType":"agent_conversations","conversationAgent":true}'
           AND x.payload->>'repoPath'=s.target->>'repoPath'
           AND studio.studio_knowledge_conversation_collection_ready(d.report,s.target)
           AND EXISTS (SELECT FROM studio.studio_knowledge_agent_locations WHERE location_id=s.location_id)))$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing conversation device claim'; END IF;
  def:=patched;
  patched:=replace(def,$old$       IF p_operation='extend' THEN$old$,$new$       IF w.source_type='agent_conversations' AND p_operation IN ('extend','complete') AND (
         j.payload @> '{"sourceType":"agent_conversations","conversationAgent":true}' IS NOT TRUE
         OR j.payload->>'repoPath' IS DISTINCT FROM w.target->>'repoPath'
         OR NOT studio.studio_knowledge_conversation_collection_ready(d.report,w.target)
         OR NOT EXISTS (SELECT FROM studio.studio_knowledge_agent_locations WHERE location_id=w.location_id)
       ) THEN RETURN 'false'::jsonb; END IF;
       IF p_operation='extend' THEN$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing conversation device lease'; END IF;
  EXECUTE patched;
END $migration$;
