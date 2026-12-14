-- Project registration lives on the existing typed subject source. A job carries one immutable grant.
ALTER TABLE studio.studio_knowledge_agent_intakes
  ADD COLUMN project_commit text,
  ADD COLUMN project_progress jsonb NOT NULL DEFAULT '{}';

CREATE FUNCTION studio.studio_knowledge_project_root_allowed(d studio.studio_devices, root text)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce((d.report->'knowledgeConversationCheckouts') ? root,false)
   AND (NOT coalesce(d.desired_config ? 'knowledgeRepositories',false)
     OR coalesce((d.desired_config->'knowledgeRepositories') ? root,false));
$$;

CREATE FUNCTION studio.studio_knowledge_project_route(d studio.studio_devices, grant_data jsonb)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object('candidates',coalesce(jsonb_agg(step ORDER BY n),'[]'::jsonb))
 FROM jsonb_array_elements(coalesce(studio.studio_knowledge_agent_route(d)->'candidates','[]')) WITH ORDINALITY AS steps(step,n)
 WHERE grant_data#>>'{policy,localOnly}'='false'
   AND (step->>'kind',step->>'deviceId') IN (('device_codex',d.id::text),('device_claude',d.id::text))
   AND (grant_data#>'{policy,providers}') ? substring(step->>'kind' from 8);
$$;

CREATE FUNCTION studio.studio_knowledge_project_current(j studio.studio_jobs,d studio.studio_devices)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(j.payload->>'learn'='true' AND g->>'version'='1' AND d.report->>'knowledgeProjectAccessVersion'='1'
   AND j.location_id=d.location_id AND j.device_id=d.id AND j.created_by_clerk_user_id=d.created_by
   AND (g->>'locationId',g->>'app',g->>'deviceId',g->>'requester',g->>'subjectId')
       =(j.location_id,d.app,d.id::text,d.created_by,j.payload->>'subjectId')
   AND g#>>'{policy,localOnly}'='false'
   AND studio.studio_knowledge_project_root_allowed(d,g#>>'{policy,root}')
   AND d.report->'knowledgeProjectRoots'->>(g#>>'{policy,root}')=g->>'rootId'
   AND EXISTS (SELECT FROM studio.studio_knowledge_subject_sources s
     JOIN studio.studio_knowledge_topics t ON (t.location_id,t.id)=(s.location_id,s.subject_id)
     WHERE s.location_id=j.location_id AND s.id::text=g->>'id' AND s.kind='local_project' AND s.enabled AND s.binned_at IS NULL AND s.retired_at IS NULL
       AND s.subject_id::text=g->>'subjectId' AND t.subject_id=t.id AND s.locator->'grant'=g
       AND s.locator->>'deviceConfigVersion'=d.config_version::text)
   AND EXISTS (SELECT FROM studio.studio_location_members m
     WHERE (m.location_id,m.location_app,m.clerk_user_id)=(j.location_id,d.app,d.created_by)
       AND m.role IN ('owner','admin')),false)
 FROM (SELECT j.payload->'projectAccess' AS g) scope;
$$;

ALTER FUNCTION studio.studio_start_knowledge_learn_project(text,text,text,uuid,uuid,text) RENAME TO studio_enqueue_registered_project_overview;
REVOKE ALL ON FUNCTION studio.studio_enqueue_registered_project_overview(text,text,text,uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION studio.studio_start_knowledge_learn_project(p_location text,p_app text,p_user text,p_request uuid,p_subject uuid,p_project jsonb,p_device uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d studio.studio_devices; src studio.studio_knowledge_subject_sources; root text:=p_project->>'root'; ref text:=p_project->>'ref';
  label text; source_id uuid; response jsonb; grant_data jsonb; plan jsonb; command jsonb;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
 IF jsonb_typeof(p_project) IS DISTINCT FROM 'object' OR octet_length(p_project::text)>26000
   OR root IS NULL OR root !~ '^/[^[:cntrl:]]+$' OR root LIKE '%//' OR root ~ '(/\.\.?(/|$)|/$)'
   OR length(root)>1024 OR ref IS NULL OR ref !~ '^refs/(heads|remotes)/[A-Za-z0-9_./-]+$'
   OR length(ref)>160 OR ref LIKE '%..%' OR ref LIKE '%//%' OR ref ~ '(/\.|\.lock(/|$)|[./]$)'
   OR jsonb_typeof(p_project->'localOnly') IS DISTINCT FROM 'boolean'
   OR jsonb_typeof(p_project->'providers') IS DISTINCT FROM 'array'
   OR NOT '["codex","claude"]'::jsonb @> (p_project->'providers')
   OR jsonb_typeof(p_project->'conversationProviders') IS DISTINCT FROM 'array'
   OR NOT '["t3","codex","claude"]'::jsonb @> (p_project->'conversationProviders')
   OR jsonb_typeof(p_project->'conversationRoots') IS DISTINCT FROM 'array'
   OR jsonb_typeof(p_project->'include') IS DISTINCT FROM 'array'
   OR jsonb_typeof(p_project->'exclude') IS DISTINCT FROM 'array'
   OR jsonb_typeof(p_project->'preferences') IS DISTINCT FROM 'string' OR length(p_project->>'preferences')>600 THEN
   RAISE EXCEPTION 'Invalid project scope' USING ERRCODE='22023';
 END IF;
 command:=jsonb_build_object('actor',p_user,'app',p_app,'action','knowledge.register_project','subject',p_subject,'device',p_device,'policy',p_project);
 response:=studio.studio_knowledge_request_replay(p_location,p_request,command);
 IF response IS NOT NULL THEN RETURN response||'{"reused":true}'; END IF;
 PERFORM 1 FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=p_subject AND subject_id=id FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Subject unavailable' USING ERRCODE='P0002'; END IF;
 SELECT * INTO d FROM studio.studio_devices
  WHERE (id,location_id,app,created_by)=(p_device,p_location,p_app,p_user)
    AND revoked_at IS NULL AND report->>'knowledgeProjectAccessVersion'='1' FOR SHARE;
 IF NOT FOUND OR NOT studio.studio_knowledge_project_root_allowed(d,root)
   OR coalesce(d.report->'knowledgeProjectRoots'->>root,'') !~ '^[a-f0-9]{64}$' THEN
   RETURN jsonb_build_object('outcome','unavailable');
 END IF;
 -- Stable per Mac, exact root and ref. The label is for display, never used to open a checkout.
 label:='Project '||substr(encode(sha256(convert_to(d.id::text||chr(10)||root||chr(10)||ref,'UTF8')),'hex'),1,24);
 source_id:=studio.studio_knowledge_ensure_source(p_location,p_subject,'local_project',label);
 SELECT * INTO STRICT src FROM studio.studio_knowledge_subject_sources
   WHERE location_id=p_location AND id=source_id FOR UPDATE;
 IF NOT src.enabled OR src.binned_at IS NOT NULL OR src.retired_at IS NOT NULL THEN RAISE EXCEPTION 'Project source is paused' USING ERRCODE='KA001'; END IF;
 grant_data:=jsonb_build_object('version',1,'id',src.id,'locationId',p_location,'app',p_app,'subjectId',p_subject,
   'requester',p_user,'deviceId',p_device,'policy',p_project,'rootId',d.report->'knowledgeProjectRoots'->>root,
   'registration',CASE WHEN src.locator#>'{grant,policy}'=p_project AND src.locator->>'deviceConfigVersion'=d.config_version::text
       AND src.locator#>>'{grant,rootId}'=d.report->'knowledgeProjectRoots'->>root
      THEN (src.locator#>>'{grant,registration}')::uuid ELSE gen_random_uuid() END);
 UPDATE studio.studio_knowledge_subject_sources SET locator=jsonb_build_object('grant',grant_data,'deviceConfigVersion',d.config_version),
   cursor=CASE WHEN locator#>'{grant,policy}'=p_project AND locator#>>'{grant,rootId}'=grant_data->>'rootId' THEN cursor
     ELSE nullif(cursor-ARRAY['areas','commit','learnedAt'],'{}'::jsonb) END
 WHERE location_id=p_location AND id=src.id;
 plan:=studio.studio_knowledge_project_route(d,grant_data);
 IF p_project->>'localOnly'='true' THEN
   response:=jsonb_build_object('outcome','local_only');
 ELSIF plan->'candidates'='[]'::jsonb THEN
   response:=jsonb_build_object('outcome','unavailable');
 ELSE
   response:=studio.studio_enqueue_registered_project_overview(p_location,p_app,p_user,md5('project-overview:'||p_request::text)::uuid,p_subject,label);
   IF response->>'outcome'='queued' THEN
     UPDATE studio.studio_jobs SET payload=payload||jsonb_build_object('projectAccess',grant_data),device_id=d.id,route=plan
       WHERE location_id=p_location AND id=(response->>'jobId')::uuid;
   END IF;
 END IF;
 IF response->>'outcome' IN ('queued','local_only') THEN
   INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result) VALUES(p_location,p_request,command,response);
 END IF;
 RETURN response;
END $$;
REVOKE ALL ON FUNCTION studio.studio_start_knowledge_learn_project(text,text,text,uuid,uuid,jsonb,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_start_knowledge_learn_project(text,text,text,uuid,uuid,jsonb,uuid) TO service_role;

CREATE FUNCTION studio.studio_knowledge_project_tool(j studio.studio_jobs,i studio.studio_knowledge_agent_intakes,p_tool text,a jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE g jsonb:=j.payload->'projectAccess'; src uuid:=(g->>'id')::uuid; commit text:=a->>'commit'; saved jsonb; item record;
BEGIN
 IF g IS NULL THEN RAISE EXCEPTION 'Project tool unavailable' USING ERRCODE='KA004'; END IF;
 -- An authorization check may also run after intake was staged, before final completion.
 IF p_tool='project_access' THEN
   IF commit IS NOT NULL THEN
     IF commit !~ '^[a-f0-9]{40}([a-f0-9]{24})?$' OR i.project_commit IS NOT NULL AND i.project_commit<>commit THEN
       RAISE EXCEPTION 'Project revision changed' USING ERRCODE='KA008';
     END IF;
     IF i.project_commit IS NULL THEN
       UPDATE studio.studio_knowledge_agent_intakes SET project_commit=commit WHERE location_id=i.location_id AND id=i.id;
     END IF;
   END IF;
   RETURN jsonb_build_object('grant',g,'commit',coalesce(i.project_commit,commit));
 END IF;
 IF i.project_commit IS NULL OR i.final_request IS NOT NULL THEN
   RAISE EXCEPTION 'Project snapshot unavailable' USING ERRCODE='KA004';
 END IF;
 IF p_tool='read_project_map' THEN
   SELECT cursor INTO saved FROM studio.studio_knowledge_subject_sources WHERE location_id=j.location_id AND id=src;
   RETURN jsonb_build_object('savedAreas',coalesce(saved->'areas','{}'),'savedCommit',saved->>'commit');
 END IF;
 IF commit IS DISTINCT FROM i.project_commit OR jsonb_typeof(a->'areas') IS DISTINCT FROM 'object' THEN
   RAISE EXCEPTION 'Invalid project progress' USING ERRCODE='KA004';
 END IF;
 IF (SELECT count(*) FROM jsonb_object_keys(a->'areas')) NOT BETWEEN 1 AND 8 THEN
   RAISE EXCEPTION 'Invalid project progress' USING ERRCODE='KA004';
 END IF;
 saved:='{}';
 FOR item IN SELECT key,value FROM jsonb_each(a->'areas') LOOP
   IF item.key !~ '^[][A-Za-z0-9_./()@+ -]{1,120}$' OR item.key LIKE '%..%' OR item.key LIKE '/%'
      OR jsonb_typeof(item.value)<>'string' OR item.value#>>'{}' !~ '^[a-f0-9]{16}$' THEN
     RAISE EXCEPTION 'Invalid project progress' USING ERRCODE='KA004';
   END IF;
   saved:=saved||jsonb_build_object(item.key,jsonb_build_object('fingerprint',item.value#>>'{}','at',clock_timestamp()));
 END LOOP;
 IF (SELECT count(*) FROM jsonb_object_keys(i.project_progress||saved))>8 THEN
   RAISE EXCEPTION 'Too many project areas in one run' USING ERRCODE='KA004';
 END IF;
 UPDATE studio.studio_knowledge_agent_intakes SET project_progress=project_progress||saved WHERE location_id=i.location_id AND id=i.id;
 RETURN jsonb_build_object('staged', (SELECT count(*) FROM jsonb_object_keys(saved)));
END $$;

CREATE FUNCTION studio.studio_finish_project_overview(j studio.studio_jobs,i studio.studio_knowledge_agent_intakes,p_result jsonb)
RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
DECLARE src uuid:=(j.payload#>>'{projectAccess,id}')::uuid;
BEGIN
 IF src IS NOT NULL AND (i.project_commit IS NULL
   OR NOT (j.payload#>'{projectAccess,policy,providers}') ? coalesce(p_result->>'provider','')) THEN
   RAISE EXCEPTION 'Project completion is outside the grant' USING ERRCODE='KA008';
 END IF;
 IF NOT studio.studio_complete_knowledge_agent(j,i,p_result) THEN RETURN false; END IF;
 IF src IS NOT NULL AND i.project_progress<>'{}'::jsonb THEN
   UPDATE studio.studio_knowledge_subject_sources SET cursor=coalesce(cursor,'{}'::jsonb)||jsonb_build_object(
     'areas',coalesce(cursor->'areas','{}')||i.project_progress,'commit',i.project_commit,'learnedAt',clock_timestamp())
   WHERE location_id=j.location_id AND id=src;
 END IF;
 RETURN true;
END $$;

-- Fence the existing authentication, admission and completion in the same transaction as the lease.
DO $migration$
DECLARE def text; patched text;
BEGIN
 def:=pg_get_functiondef('studio.studio_knowledge_agent_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
 patched:=replace(def,$old$p_body->>'knowledgeAgentReady'='true' AND ($old$,
   $new$p_body->>'knowledgeAgentReady'='true' AND p_body->>'knowledgeProjectAccessVersion'='1'
     AND d.report->>'knowledgeProjectAccessVersion'='1' AND ($new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing Knowledge readiness gate'; END IF;
 def:=patched;
 patched:=replace(def,$old$AND (NOT payload ? 'sourceKind'$old$,
   $new$AND (NOT payload ?| ARRAY['learn','projectAccess'] OR
           studio.studio_knowledge_project_current(studio_jobs,d)
           AND studio.studio_knowledge_project_route(d,payload->'projectAccess')->'candidates'<>'[]'::jsonb)
         AND (NOT payload ? 'sourceKind'$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing project claim gate'; END IF;
 def:=patched;
 patched:=replace(def,$old$ELSE studio.studio_knowledge_agent_route(d) END)||coalesce(paste_grant,'{}'::jsonb),$old$,
   $new$WHEN j.payload ? 'projectAccess' THEN studio.studio_knowledge_project_route(d,j.payload->'projectAccess')
             ELSE studio.studio_knowledge_agent_route(d) END)||coalesce(paste_grant,'{}'::jsonb)||'{"knowledgeProjectAccessVersion":1}'::jsonb,$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing project route selection'; END IF;
 def:=patched;
 patched:=replace(def,$old$read_parts='{}',staged='{}',final_request=NULL WHERE$old$,
   $new$read_parts='{}',staged='{}',final_request=NULL,project_commit=NULL,project_progress='{}' WHERE$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing project claim reset'; END IF;
 def:=patched;
 patched:=replace(def,$old$SELECT * INTO j FROM studio.studio_jobs WHERE id=v_job_id FOR UPDATE;$old$,
   $new$SELECT * INTO j FROM studio.studio_jobs WHERE id=v_job_id FOR UPDATE;
       IF p_operation<>'fail' THEN
         IF j.payload ? 'projectAccess' THEN
           PERFORM 1 FROM studio.studio_knowledge_subject_sources WHERE location_id=j.location_id
             AND id=(j.payload#>>'{projectAccess,id}')::uuid FOR UPDATE;
         END IF;
         IF j.route->>'knowledgeProjectAccessVersion' IS DISTINCT FROM '1'
           OR d.report->>'knowledgeProjectAccessVersion' IS DISTINCT FROM '1'
           OR j.payload ?| ARRAY['learn','projectAccess'] AND NOT studio.studio_knowledge_project_current(j,d) THEN
           IF tool_mode THEN RAISE EXCEPTION 'Project access contract unavailable' USING ERRCODE='KA008'; END IF;
           RETURN 'false';
         END IF;
       END IF;$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing current grant fence'; END IF;
 def:=patched;
 patched:=replace(def,$old$IF tool_mode THEN RETURN studio.studio_knowledge_agent_tool(j,intake,p_body->>'tool',p_body->'input'); END IF;$old$,
   $new$IF tool_mode THEN
         IF p_body->>'tool' IN ('read_code','read_project_map','save_project_progress','project_access') THEN
           IF p_body->>'tool'='read_code' THEN RAISE EXCEPTION 'Code is read only on the authorized Mac' USING ERRCODE='KA004'; END IF;
           RETURN studio.studio_knowledge_project_tool(j,intake,p_body->>'tool',p_body->'input');
         END IF;
         RETURN studio.studio_knowledge_agent_tool(j,intake,p_body->>'tool',p_body->'input');
       END IF;$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing project tool fence'; END IF;
 def:=patched;
 patched:=replace(def,'RETURN to_jsonb(studio.studio_complete_knowledge_agent(j,intake,p_body->''result''));',
   'RETURN to_jsonb(studio.studio_finish_project_overview(j,intake,p_body->''result''));');
 IF patched=def THEN RAISE EXCEPTION 'Missing project completion fence'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_knowledge_agent_proposal(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)'::regprocedure);
 patched:=replace(def,$old$IF j.payload->>'learn' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Code citations are for project learning runs'$old$,
   $new$IF NOT j.payload ? 'projectAccess' OR p_intake.project_commit IS NULL OR coalesce(ref->>'blob','') !~ '^[a-f0-9]{40}([a-f0-9]{24})?$'
     OR EXISTS (SELECT FROM jsonb_array_elements_text(j.payload#>'{projectAccess,policy,exclude}') AS excluded(path)
       WHERE cp=excluded.path OR starts_with(cp,excluded.path||'/'))
     OR j.payload#>'{projectAccess,policy,include}'<>'[]'::jsonb AND NOT EXISTS (
       SELECT FROM jsonb_array_elements_text(j.payload#>'{projectAccess,policy,include}') AS included(path)
       WHERE cp=included.path OR starts_with(cp,included.path||'/'))
     THEN RAISE EXCEPTION 'Code citations require an authorized project snapshot'$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing code citation fence'; END IF;
 def:=patched;
 patched:=replace(def,$old$studio.studio_knowledge_ensure_source(j.location_id,subject,'local_project',j.payload->>'projectName'),btrim(cq),$old$,
   $new$(j.payload#>>'{projectAccess,id}')::uuid,btrim(cq),$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing project evidence source'; END IF;
 def:=patched;
 patched:=replace(def,$old$'path',cp,'line_start',cf,'line_end',ct$old$,
   $new$'path',cp,'line_start',cf,'line_end',ct,'commit',p_intake.project_commit,'blob',ref->>'blob'$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing project evidence position'; END IF;
 def:=patched;
 def:=replace(def,$old$cp||':'||cf||'-'||ct$old$,
   $new$(j.payload#>>'{projectAccess,id}')||':'||p_intake.project_commit||':'||(ref->>'blob')||':'||cp||':'||cf||'-'||ct$new$);
 EXECUTE def;
END $migration$;

REVOKE ALL ON FUNCTION studio.studio_knowledge_project_root_allowed(studio.studio_devices,text),
 studio.studio_knowledge_project_route(studio.studio_devices,jsonb), studio.studio_knowledge_project_current(studio.studio_jobs,studio.studio_devices),
 studio.studio_knowledge_project_tool(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb),
 studio.studio_finish_project_overview(studio.studio_jobs,studio.studio_knowledge_agent_intakes,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_feature_card_route(d studio.studio_devices) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$ SELECT NULL::jsonb $$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_feature_card_device_command(
 p_token_hash text,p_app text,p_operation text,p_body jsonb,p_estio_authorized_by text DEFAULT NULL,p_observed jsonb DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d studio.studio_devices; j studio.studio_jobs;
BEGIN
 IF p_operation IN ('extend','complete','fail') THEN
   SELECT * INTO d FROM studio.studio_devices WHERE token_hash=p_token_hash AND app=p_app AND revoked_at IS NULL;
   IF NOT FOUND OR (d.app='estio' AND p_estio_authorized_by IS DISTINCT FROM d.created_by) THEN
     RAISE EXCEPTION 'Device authentication failed' USING ERRCODE='42501';
   END IF;
   SELECT * INTO j FROM studio.studio_jobs WHERE id=(p_body->>'jobId')::uuid AND location_id=d.location_id
      AND device_id=d.id AND created_by_clerk_user_id=d.created_by AND kind='studio.knowledge_feature_card';
   IF FOUND THEN
     IF p_operation<>'fail' THEN RETURN 'false'; END IF;
     RETURN to_jsonb(studio.studio_fail_job(j.id,p_body->>'workerId',(p_body->>'leaseToken')::uuid,
       'knowledge_project_contract_retired','Use Learn project overview for committed code evidence.',false,NULL));
   END IF;
 END IF;
 RETURN studio.studio_knowledge_triage_device_command(p_token_hash,p_app,p_operation,p_body,p_estio_authorized_by,p_observed);
END $$;


DO $migration$
DECLARE def text; patched text;
BEGIN
 def:=pg_get_functiondef('studio.studio_read_knowledge_answer_before_turns(text,text,text,uuid)'::regprocedure);
 patched:=replace(def,$old$'status','done','reply',reply,$old$,
   $new$'status','done','reply',reply,'provider',CASE WHEN j.payload ? 'projectAccess' THEN j.result->>'provider' END,$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing project result provider'; END IF;
 EXECUTE patched;
END $migration$;
