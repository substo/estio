-- PostgreSQL caps regex repetition at 255, so the {1,1023} path check raised 2201B on every
-- coding-conversation source save. Check the shape with + and the length separately.
CREATE OR REPLACE FUNCTION studio.studio_knowledge_watch_command(
 p_location text,p_app text,p_user text,p_request uuid,p_action text,p_input jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w studio.studio_knowledge_watches%rowtype; command jsonb; result jsonb;
 cfg jsonb; state jsonb; src text; auth text; cadence integer; trust boolean; subject uuid;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
 command:=jsonb_build_object('actor',p_user,'app',p_app,'action','watch.'||p_action,'input',p_input);
 result:=studio.studio_knowledge_request_replay(p_location,p_request,command);
 IF result IS NOT NULL THEN RETURN result; END IF;
 IF p_action IN ('update','approval','enable','delete','run') THEN
   SELECT * INTO w FROM studio.studio_knowledge_watches WHERE location_id=p_location AND id=(p_input->>'id')::uuid
     AND subject_id=(p_input->>'subjectId')::uuid FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Watch unavailable' USING ERRCODE='P0002'; END IF;
 END IF;
 IF p_action IN ('create','update') THEN
   subject:=(p_input->>'subjectId')::uuid;
   src:=coalesce(p_input->>'sourceType',w.source_type);
   auth:=p_input->>'authority';
   cadence:=(p_input->>'cadenceHours')::integer;
   trust:=coalesce((p_input->>'trustAutoApply')::boolean,false);
   cfg:=p_input->'target';
   IF src IS NULL OR src NOT IN ('youtube_channel','web_page','web_section','rss','youtube_comments','repository_docs','agent_conversations')
     OR auth IS NULL OR NOT auth=ANY(studio.studio_knowledge_authorities())
     OR (src='youtube_comments' AND auth<>'community') OR (src IN ('repository_docs','agent_conversations') AND auth<>'internal')
     OR cadence IS NULL OR cadence NOT IN (6,24,168)
     OR jsonb_typeof(cfg) IS DISTINCT FROM 'object' OR cfg ? '_watch' OR octet_length(cfg::text)>8192
   THEN RAISE EXCEPTION 'Invalid watch configuration' USING ERRCODE='22023'; END IF;
   IF src='agent_conversations' THEN
     IF jsonb_typeof(cfg->'agents') IS DISTINCT FROM 'array' OR jsonb_typeof(cfg->'backfillDays') IS DISTINCT FROM 'number'
       OR cfg->>'backfillDays' NOT IN ('7','30','90') OR coalesce(cfg->>'repoPath','') !~ '^/[^[:cntrl:]]+$' OR length(cfg->>'repoPath')>1024
       OR cfg->>'repoPath' ~ '(^|/)\.\.(/|$)' OR cfg - 'repoPath' - 'agents' - 'backfillDays' <> '{}'::jsonb
     THEN RAISE EXCEPTION 'Invalid conversation source configuration' USING ERRCODE='22023'; END IF;
     IF jsonb_array_length(cfg->'agents') NOT BETWEEN 1 AND 3 OR EXISTS (
       SELECT 1 FROM jsonb_array_elements_text(cfg->'agents') a WHERE a IS NULL OR a NOT IN ('claude_code','codex','t3_code'))
     THEN RAISE EXCEPTION 'Invalid conversation agents' USING ERRCODE='22023'; END IF;
     IF NOT EXISTS (SELECT 1 FROM studio.studio_devices d WHERE d.location_id=p_location AND d.app=p_app
       AND d.created_by=p_user AND d.revoked_at IS NULL AND d.report->>'knowledgeConversationsVersion'='1'
       AND (d.report->'knowledgeConversationCheckouts') ? (cfg->>'repoPath'))
     THEN RAISE EXCEPTION 'Checkout is not allowed on the authorizing Mac' USING ERRCODE='KW006'; END IF;
   END IF;
   IF cfg ? 'channelId' THEN
     PERFORM 1 FROM studio.studio_youtube_channels WHERE location_id=p_location AND channel_id=cfg->>'channelId' FOR SHARE;
     IF NOT FOUND THEN RAISE EXCEPTION 'Channel is not approved in this Location' USING ERRCODE='KW001'; END IF;
   END IF;
   IF src='youtube_channel' AND cfg->>'channelId' IS NULL THEN RAISE EXCEPTION 'Channel required' USING ERRCODE='22023'; END IF;
   state:=jsonb_build_object('actor',p_user,'app',p_app);
   IF p_action='create' THEN
     IF (SELECT count(*) FROM studio.studio_knowledge_watches WHERE location_id=p_location)>=100
     THEN RAISE EXCEPTION 'Location watch limit reached' USING ERRCODE='22023'; END IF;
     INSERT INTO studio.studio_knowledge_watches(location_id,subject_id,source_type,target,authority,cadence_hours,trust_auto_apply)
     VALUES(p_location,subject,src,cfg||jsonb_build_object('_watch',state),auth,cadence,trust) RETURNING * INTO w;
   ELSE
     IF w.source_type=src AND w.target-'_watch'=cfg
       AND (src<>'agent_conversations' OR (w.target#>>'{_watch,actor}'=p_user AND w.target#>>'{_watch,app}'=p_app)) THEN
       state:=((w.target->'_watch')-'token'-'leaseUntil')||state;
     END IF;
     UPDATE studio.studio_knowledge_watches SET source_type=src,target=cfg||jsonb_build_object('_watch',state),
       authority=auth,cadence_hours=cadence,trust_auto_apply=trust,next_run_at=clock_timestamp(),last_error=NULL,
       last_fingerprint=CASE WHEN state ? 'items' THEN last_fingerprint END
     WHERE location_id=p_location AND id=w.id RETURNING * INTO w;
   END IF;
 ELSIF p_action='approval' THEN
   IF jsonb_typeof(p_input->'trustAutoApply') IS DISTINCT FROM 'boolean' THEN
     RAISE EXCEPTION 'Approval mode required' USING ERRCODE='22023';
   END IF;
   UPDATE studio.studio_knowledge_watches SET trust_auto_apply=(p_input->>'trustAutoApply')::boolean
   WHERE location_id=p_location AND id=w.id;
 ELSIF p_action='enable' THEN
   IF jsonb_typeof(p_input->'enabled') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'Enabled flag required' USING ERRCODE='22023'; END IF;
   IF w.enabled IS DISTINCT FROM (p_input->>'enabled')::boolean THEN
     UPDATE studio.studio_knowledge_watches SET enabled=(p_input->>'enabled')::boolean,
      target=jsonb_set(target,'{_watch}',(target->'_watch')-'token'-'leaseUntil'),
      next_run_at=CASE WHEN (p_input->>'enabled')::boolean THEN clock_timestamp() ELSE next_run_at END
     WHERE location_id=p_location AND id=w.id RETURNING * INTO w;
   END IF;
 ELSIF p_action='delete' THEN
   DELETE FROM studio.studio_knowledge_watches WHERE location_id=p_location AND id=w.id;
 ELSIF p_action='run' THEN
   IF NOT w.enabled THEN RAISE EXCEPTION 'Enable this watch before running it' USING ERRCODE='KW002'; END IF;
   IF coalesce((w.target#>>'{_watch,leaseUntil}')::timestamptz,'-infinity')<=clock_timestamp() THEN
     PERFORM studio.studio_queue_knowledge_watch(w);
   END IF;
 ELSE
   RAISE EXCEPTION 'Invalid watch action' USING ERRCODE='22023';
 END IF;
 result:=jsonb_build_object('id',w.id);
 INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result) VALUES(p_location,p_request,command,result);
 RETURN result;
END $$;

