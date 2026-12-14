-- Local project processing uses the installed Research selection on the
-- registered Mac. Keep the existing subscription consent filter for other grants.
CREATE OR REPLACE FUNCTION studio.studio_knowledge_project_route(d studio.studio_devices, grant_data jsonb)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT CASE WHEN grant_data#>>'{policy,localOnly}'='true' THEN
   CASE WHEN d.report->>'knowledgeProjectOllamaVersion'='1'
     AND d.id::text=grant_data->>'deviceId' AND d.created_by=grant_data->>'requester' THEN
     jsonb_build_object('candidates',studio.studio_paste_device_route(d,d.created_by,true)->'candidates',
       'knowledgeProjectOllamaVersion',1)
   ELSE '{"candidates":[]}'::jsonb END
 ELSE (
   SELECT jsonb_build_object('candidates',coalesce(jsonb_agg(step ORDER BY n),'[]'::jsonb))
   FROM jsonb_array_elements(coalesce(studio.studio_knowledge_agent_route(d)->'candidates','[]')) WITH ORDINALITY AS steps(step,n)
   WHERE grant_data#>>'{policy,localOnly}'='false'
     AND (step->>'kind',step->>'deviceId') IN (('device_codex',d.id::text),('device_claude',d.id::text))
     AND (grant_data#>'{policy,providers}') ? substring(step->>'kind' from 8)
 ) END
$$;

DO $migration$
DECLARE def text; patched text;
BEGIN
 def:=pg_get_functiondef('studio.studio_knowledge_project_current(studio.studio_jobs,studio.studio_devices)'::regprocedure);
 patched:=replace(def,$old$AND g#>>'{policy,localOnly}'='false'$old$,
   $new$AND jsonb_typeof(g#>'{policy,localOnly}')='boolean'$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing project grant policy check'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_start_knowledge_learn_project(text,text,text,uuid,uuid,jsonb,uuid)'::regprocedure);
 patched:=replace(def,$old$IF p_project->>'localOnly'='true' THEN$old$,
   $new$IF p_project->>'localOnly'='true' AND (d.report->>'knowledgeProjectOllamaVersion' IS DISTINCT FROM '1'
   OR d.report->>'knowledgeProjectOverviewVersion' IS DISTINCT FROM '1'
   OR d.report->>'knowledgeProjectContinuationVersion' IS DISTINCT FROM '1') THEN$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing overview local readiness'; END IF;
 def:=patched;
 patched:=replace(def,$old$OR plan->'candidates'='[]'::jsonb THEN$old$,
   $new$OR p_project->>'localOnly'='false' AND plan->'candidates'='[]'::jsonb THEN$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing overview wait for selected model'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_enqueue_registered_project_overview(text,text,text,uuid,uuid,text)'::regprocedure);
 patched:=replace(def,$old$ SELECT d.id,r.plan INTO device,plan FROM studio.studio_devices d
 CROSS JOIN LATERAL (SELECT studio.studio_knowledge_agent_route(d) AS plan) r
 WHERE d.location_id=p_location AND d.app=p_app AND d.created_by=p_user AND jsonb_array_length(r.plan->'candidates')>0
 ORDER BY d.seen_at DESC,d.id LIMIT 1;$old$,
   $new$ SELECT d.id,studio.studio_knowledge_project_route(d,s.locator->'grant') INTO device,plan
 FROM studio.studio_knowledge_subject_sources s
 JOIN studio.studio_devices d ON d.id::text=s.locator#>>'{grant,deviceId}'
 WHERE (s.location_id,s.subject_id,s.kind,s.name)=(p_location,p_subject,'local_project',project)
    AND (d.location_id,d.app,d.created_by)=(p_location,p_app,p_user) AND d.revoked_at IS NULL;$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing registered overview device check'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_start_knowledge_project_topic(text,text,text,uuid,uuid,uuid,uuid)'::regprocedure);
 patched:=replace(def,$old$IF g#>>'{policy,localOnly}'='true' THEN RETURN '{"outcome":"local_only"}'; END IF;$old$,
   $new$IF g#>>'{policy,localOnly}'='true' AND d.report->>'knowledgeProjectOllamaVersion' IS DISTINCT FROM '1' THEN
     RETURN '{"outcome":"local_only"}';
   END IF;$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing topic local readiness'; END IF;
 def:=patched;
 patched:=replace(def,$old$OR plan->'candidates'='[]'::jsonb THEN$old$,
   $new$OR g#>>'{policy,localOnly}'='false' AND plan->'candidates'='[]'::jsonb THEN$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing topic wait for selected model'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_knowledge_agent_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
 patched:=replace(def,$old$ELSE (studio.studio_knowledge_agent_route(d)#>>'{candidates,0,kind}') IS NOT NULL END$old$,
   $new$WHEN payload#>>'{projectAccess,policy,localOnly}'='true' THEN p_body->>'knowledgeProjectOllamaVersion'='1'
           ELSE (studio.studio_knowledge_agent_route(d)#>>'{candidates,0,kind}') IS NOT NULL END$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing local-only project claim'; END IF;
 def:=patched;
 patched:=replace(def,$old$OR j.route->>'knowledgeProjectContinuationVersion' IS DISTINCT FROM '1'$old$,
   $new$OR j.route->>'knowledgeProjectContinuationVersion' IS DISTINCT FROM '1'
         OR j.payload#>>'{projectAccess,policy,localOnly}'='true' AND (
            d.report->>'knowledgeProjectOllamaVersion' IS DISTINCT FROM '1'
            OR j.route->>'knowledgeProjectOllamaVersion' IS DISTINCT FROM '1'
            OR jsonb_array_length(j.route->'candidates') IS DISTINCT FROM 1
            OR j.route#>>'{candidates,0,kind}' IS DISTINCT FROM 'device_ollama'
            OR j.route#>>'{candidates,0,deviceId}' IS DISTINCT FROM d.id::text)$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing local-only project lease fence'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_finish_project_overview(studio.studio_jobs,studio.studio_knowledge_agent_intakes,jsonb)'::regprocedure);
 patched:=replace(def,$old$OR NOT (g#>'{policy,providers}') ? coalesce(p_result->>'provider','')$old$,
   $new$OR (CASE WHEN g#>>'{policy,localOnly}'='true' THEN
       p_result->>'provider' IS DISTINCT FROM 'ollama'
       OR p_result->>'actualModel' IS DISTINCT FROM p_result->>'model'
       OR jsonb_typeof(p_result->'usage') IS DISTINCT FROM 'object'
     ELSE NOT (g#>'{policy,providers}') ? coalesce(p_result->>'provider','') END)$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing local-only project receipt fence'; END IF;
 EXECUTE patched;

 -- Pending local-only evidence cannot be sent through subscription Discuss.
 def:=pg_get_functiondef('studio.studio_knowledge_discussion_context(studio.studio_knowledge_answer_turns)'::regprocedure);
 patched:=replace(def,$old$AND r.local_only) THEN RETURN NULL; END IF;$old$,
   $new$AND r.local_only) OR EXISTS (
     SELECT FROM studio.studio_jobs j WHERE j.location_id=c.location_id
       AND j.id::text=c.receipt->>'sourceIntakeJobId'
       AND j.payload#>>'{projectAccess,policy,localOnly}'='true'
   ) THEN RETURN NULL; END IF;$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing local-only project discussion fence'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_ask_knowledge(text,text,text,uuid,uuid,uuid,text,text,uuid,integer)'::regprocedure);
 patched:=replace(def,$old$IF NOT FOUND OR p_scope<>'subject' THEN$old$,
   $new$IF NOT FOUND OR p_scope<>'subject' OR EXISTS (
     SELECT FROM studio.studio_jobs j WHERE j.location_id=discussion.location_id
       AND j.id::text=discussion.receipt->>'sourceIntakeJobId'
       AND j.payload#>>'{projectAccess,policy,localOnly}'='true'
   ) THEN$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing local-only project discussion admission fence'; END IF;
 EXECUTE patched;
END $migration$;

-- Establish smaller immutable sections for new local-only pastes. The normal
-- intake path still owns content identity, redaction, receipts and the cursor.
DO $migration$
DECLARE def text; patched text;
BEGIN
 def:=pg_get_functiondef('studio.studio_queue_knowledge_intake(text,text,text,uuid,uuid,uuid,bytea)'::regprocedure);
 patched:=replace(def,$old$studio.studio_queue_knowledge_intake(p_location text, p_app text, p_actor text, p_subject uuid, p_topic uuid, p_submission uuid, p_content bytea)$old$,
   $new$studio.studio_store_knowledge_paste(p_location text, p_app text, p_actor text, p_subject uuid, p_topic uuid, p_submission uuid, p_content bytea, unit_bytes integer)$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing paste storage command'; END IF;
 EXECUTE replace(replace(replace(patched,'32768','unit_bytes'),'16385','unit_bytes / 2 + 1'),'16384','unit_bytes / 2');

 def:=pg_get_functiondef('studio.studio_queue_knowledge_intake(text,text,text,uuid,uuid,uuid,bytea,text,boolean)'::regprocedure);
 patched:=replace(def,$old$  PERFORM studio.studio_queue_knowledge_intake(p_location,p_app,p_actor,p_subject,p_topic,p_submission,p_content,p_display);$old$,
   $new$  IF existing IS NULL AND p_local_only THEN
    PERFORM studio.studio_store_knowledge_paste(p_location,p_app,p_actor,p_subject,p_topic,p_submission,p_content,4096);
  END IF;
  PERFORM studio.studio_queue_knowledge_intake(p_location,p_app,p_actor,p_subject,p_topic,p_submission,p_content,p_display);$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing local-only paste sizing'; END IF;
 EXECUTE patched;
END $migration$;

REVOKE ALL ON FUNCTION studio.studio_store_knowledge_paste(text,text,text,uuid,uuid,uuid,bytea,integer)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION studio.studio_queue_knowledge_intake(
  p_location text, p_app text, p_actor text, p_subject uuid, p_topic uuid, p_submission uuid, p_content bytea
) RETURNS uuid LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT studio.studio_store_knowledge_paste(p_location,p_app,p_actor,p_subject,p_topic,p_submission,p_content,32768)
$$;
