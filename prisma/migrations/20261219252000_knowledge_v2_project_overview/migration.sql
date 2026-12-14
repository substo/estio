ALTER TABLE studio.studio_knowledge_agent_intakes ADD COLUMN project_overview jsonb;

-- Keep the existing authenticated tool and lease path. Overview sessions have
-- a separate capability because older companions advance a partial commit.
DO $migration$
DECLARE def text; patched text;
BEGIN
 def:=pg_get_functiondef('studio.studio_knowledge_agent_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
 patched:=replace(def,$old$studio.studio_knowledge_project_current(studio_jobs,d)$old$,
   $new$p_body->>'knowledgeProjectOverviewVersion'='1' AND d.report->>'knowledgeProjectOverviewVersion'='1'
           AND studio.studio_knowledge_project_current(studio_jobs,d)$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing project overview admission'; END IF;
 def:=patched;
 patched:=replace(def,$old$'{"knowledgeProjectAccessVersion":1}'::jsonb,$old$,
   $new$'{"knowledgeProjectAccessVersion":1}'::jsonb||
             CASE WHEN j.payload ? 'projectAccess' THEN '{"knowledgeProjectOverviewVersion":1}'::jsonb ELSE '{}'::jsonb END,$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing project overview lease stamp'; END IF;
 def:=patched;
 patched:=replace(def,$old$project_commit=NULL,project_progress='{}' WHERE$old$,
   $new$project_commit=NULL,project_progress='{}',project_overview=NULL WHERE$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing project overview retry reset'; END IF;
 def:=patched;
 patched:=replace(def,$old$AND NOT studio.studio_knowledge_project_current(j,d)$old$,
   $new$AND (NOT studio.studio_knowledge_project_current(j,d)
             OR j.route->>'knowledgeProjectOverviewVersion' IS DISTINCT FROM '1'
             OR d.report->>'knowledgeProjectOverviewVersion' IS DISTINCT FROM '1')$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing project overview lease fence'; END IF;
 def:=patched;
 patched:=replace(def,$old$'save_project_progress','project_access'$old$,
   $new$'save_project_progress','project_access','read_project_details','project_overview_checkpoint'$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing project overview tool fence'; END IF;
 def:=patched;
 patched:=replace(def,$old$IF p_body->>'tool'='read_code'$old$,
   $new$IF p_body->>'tool' IN ('read_code','read_project_details')$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing project overview local-only read fence'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_start_knowledge_learn_project(text,text,text,uuid,uuid,jsonb,uuid)'::regprocedure);
 patched:=replace(def,$old$ARRAY['areas','commit','learnedAt']$old$,
   $new$ARRAY['areas','commit','learnedAt','overviewRevision','projectOverview','conversationFingerprint','projectHistory']$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing project overview scope reset'; END IF;
 def:=patched;
 patched:=replace(def,$old$ELSIF plan->'candidates'='[]'::jsonb THEN$old$,
   $new$ELSIF d.report->>'knowledgeProjectOverviewVersion' IS DISTINCT FROM '1' OR plan->'candidates'='[]'::jsonb THEN$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing project overview start fence'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_knowledge_project_current(studio.studio_jobs,studio.studio_devices)'::regprocedure);
 patched:=replace(def,$old$s.enabled AND s.binned_at IS NULL AND s.retired_at IS NULL$old$,
   $new$s.enabled AND s.binned_at IS NULL AND s.retired_at IS NULL AND s.detached_at IS NULL AND d.revoked_at IS NULL$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing project source availability fence'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_enqueue_registered_project_overview(text,text,text,uuid,uuid,text)'::regprocedure);
 patched:=replace(def,$old$and its design and brand. Cite exact code quotes with codePath, from, to and quote.$old$,
   $new$and how its modules connect. Follow the overview skill for bounded history, metadata and exact citations.$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing project overview source instructions'; END IF;
 EXECUTE patched;
END $migration$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_project_tool(j studio.studio_jobs,i studio.studio_knowledge_agent_intakes,p_tool text,a jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE g jsonb:=j.payload->'projectAccess'; src uuid:=(g->>'id')::uuid; commit text:=a->>'commit'; saved jsonb; item record;
BEGIN
 IF g IS NULL THEN RAISE EXCEPTION 'Project tool unavailable' USING ERRCODE='KA004'; END IF;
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
   RETURN jsonb_build_object('savedAreas',coalesce(saved->'areas','{}'),'savedCommit',saved->>'commit',
     'overviewRevision',saved->>'overviewRevision','conversationFingerprint',saved->>'conversationFingerprint','projectHistory',saved->'projectHistory');
 END IF;
 IF p_tool='project_overview_checkpoint' THEN
   SELECT cursor INTO saved FROM studio.studio_knowledge_subject_sources WHERE location_id=j.location_id AND id=src;
   IF a->>'base' IS DISTINCT FROM saved->>'overviewRevision' THEN
     RAISE EXCEPTION 'A newer overview finished while this overview was running' USING ERRCODE='KA008';
   END IF;
   IF jsonb_typeof(a->'complete') IS DISTINCT FROM 'boolean'
     OR coalesce(a->>'remaining','') !~ '^[0-9]{1,9}$'
     OR a->>'completed' IS DISTINCT FROM (SELECT count(*)::text FROM jsonb_object_keys(i.project_progress))
     OR a->>'complete'='true' AND (a->>'remaining'<>'0' OR a->>'historyPending' IS DISTINCT FROM 'false')
     OR a ? 'conversationFingerprint' AND coalesce(a->>'conversationFingerprint','') !~ '^[a-f0-9]{64}$'
     OR a ? 'history' AND (a#>>'{history,tip}' IS DISTINCT FROM i.project_commit OR a#>>'{history,base}' IS DISTINCT FROM saved->>'commit'
       OR (a#>>'{history,nextOffset}' IS NULL) IS DISTINCT FROM (a->>'historyPending'='false')) THEN
     RAISE EXCEPTION 'Invalid overview checkpoint' USING ERRCODE='KA004';
   END IF;
   IF a ? 'dependencies' AND (jsonb_typeof(a->'dependencies') IS DISTINCT FROM 'object'
      OR octet_length((a->'dependencies')::text)>40000 OR EXISTS (
        SELECT FROM jsonb_each(a->'dependencies') d WHERE NOT i.project_progress ? d.key
      )) THEN RAISE EXCEPTION 'Invalid project dependency positions' USING ERRCODE='KA004'; END IF;
   UPDATE studio.studio_knowledge_agent_intakes SET project_overview=a-'dependencies',
     project_progress=coalesce((SELECT jsonb_object_agg(p.key,p.value||jsonb_strip_nulls(jsonb_build_object('dependencies',a->'dependencies'->p.key)))
       FROM jsonb_each(i.project_progress) p),'{}')
     WHERE (location_id,id)=(i.location_id,i.id);
   RETURN '{"ready":true}';
 END IF;
 IF p_tool<>'save_project_progress' OR i.project_overview IS NOT NULL OR commit IS DISTINCT FROM i.project_commit
   OR jsonb_typeof(a->'areas') IS DISTINCT FROM 'object' THEN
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
   saved:=saved||jsonb_build_object(item.key,jsonb_build_object('fingerprint',item.value#>>'{}','commit',commit,'at',clock_timestamp()));
 END LOOP;
 IF (SELECT count(*) FROM jsonb_object_keys(i.project_progress||saved))>8 THEN
   RAISE EXCEPTION 'Too many project areas in one run' USING ERRCODE='KA004';
 END IF;
 UPDATE studio.studio_knowledge_agent_intakes SET project_progress=project_progress||saved WHERE (location_id,id)=(i.location_id,i.id);
 RETURN jsonb_build_object('staged', (SELECT count(*) FROM jsonb_object_keys(saved)));
END $$;

DO $migration$
DECLARE def text; patched text;
BEGIN
 def:=pg_get_functiondef('studio.studio_knowledge_agent_proposal(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)'::regprocedure);
 patched:=replace(def,$old$       IF jsonb_typeof(ref->'from')$old$,
   $new$       IF ref ? 'removedFrom' THEN
         IF cp !~ '^[][A-Za-z0-9_./()@+ -]{1,255}$' OR cp LIKE '%..%' OR cp LIKE '/%'
           OR coalesce(ref->>'removedFrom','') !~ '^[a-f0-9]{40}([a-f0-9]{24})?$'
           OR ref->>'removedFrom'=p_intake.project_commit OR cq IS DISTINCT FROM 'Deleted from the committed tree: '||cp THEN
           RAISE EXCEPTION 'Invalid project removal citation' USING ERRCODE='KA003';
         END IF;
         ex:=studio.studio_knowledge_save_excerpt(j.location_id,subject,(j.payload#>>'{projectAccess,id}')::uuid,cq,
           jsonb_build_object('type','project_removal','path',cp,'commit',p_intake.project_commit,'previousCommit',ref->>'removedFrom',
             'previousBlob',ref->>'blob'),
           jsonb_build_object('_title',cp,'origin','knowledge_agent_code'),NULL,
           jsonb_build_array('project_removal',p_intake.project_commit,ref->>'removedFrom',cp,ref->>'blob')::text);
         citations:=citations||jsonb_build_array(jsonb_build_object('sourceId',ex,'authority','internal','citation',
           jsonb_build_object('quote',cq,'path',cp,'origin','knowledge_agent_code')));
         anchored:=true;
       ELSE
       IF jsonb_typeof(ref->'from')$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing project code span validation'; END IF;
 def:=patched;
 patched:=replace(def,$old$       anchored:=true;
     END;$old$,$new$       anchored:=true;
       END IF;
     END;$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing project code anchor'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_knowledge_review_proposal(text,uuid)'::regprocedure);
 patched:=replace(def,$old$i.source_item IS NOT NULL AND i.staged ? p_receipt::text$old$,
   $new$(i.source_item IS NOT NULL OR j.payload ? 'projectAccess') AND i.staged ? p_receipt::text$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing native project receipt loader'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_knowledge_admit_proposal(text,text,text,uuid,uuid)'::regprocedure);
 patched:=replace(def,$old$  IF is_conflict OR v_mode->>'mode'='auto' THEN$old$,
   $new$  IF proposal ? 'projectRegistration' THEN
    v_mode:=jsonb_build_object('mode','ask','origin','source','askSources',jsonb_build_array(proposal#>>'{evidence,0,subjectSourceId}'));
  END IF;
  IF is_conflict OR v_mode->>'mode'='auto' THEN$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing project owner review policy'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_knowledge_apply_proposal(text,text,text,uuid,uuid,text,text)'::regprocedure);
 patched:=replace(def,$old$proposal:=sec.proposal; input:=proposal->'input'; subject:=sec.subject_id;$old$,
   $new$proposal:=sec.proposal; input:=proposal->'input'; subject:=sec.subject_id;
  IF p_mode='owner' AND proposal ? 'projectRegistration' AND NOT EXISTS (
    SELECT FROM studio.studio_jobs j JOIN studio.studio_devices d ON d.id=j.device_id AND d.revoked_at IS NULL
    WHERE j.location_id=p_location AND j.id::text=proposal->>'sourceIntakeJobId'
      AND j.payload#>>'{projectAccess,registration}'=proposal->>'projectRegistration'
      AND studio.studio_knowledge_project_current(j,d)
  ) THEN
    RETURN jsonb_build_object('outcome','stale','receiptId',v_key,'reason','source_unavailable');
  END IF;$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing grant validation at project review'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_knowledge_save_receipt_evidence(text,uuid,bigint,jsonb,uuid[],text,text,uuid,integer,uuid)'::regprocedure);
 patched:=replace(def,$old$coalesce(x.position->>'type' IN ('speech','ocr'),false)$old$,
   $new$coalesce(x.position->>'type' IN ('speech','ocr'),false)
      OR p_proposal ? 'projectRegistration' AND (x.position ?& ARRAY['commit','blob','path','line_start','line_end']
        OR x.position->>'type'='project_removal' AND x.position ?& ARRAY['commit','previousCommit','previousBlob','path'])$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing code citation position validation'; END IF;
 EXECUTE patched;
END $migration$;

CREATE OR REPLACE FUNCTION studio.studio_finish_project_overview(j studio.studio_jobs,i studio.studio_knowledge_agent_intakes,p_result jsonb)
RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
DECLARE g jsonb:=j.payload->'projectAccess'; src uuid:=(g->>'id')::uuid; subject uuid:=(g->>'subjectId')::uuid;
  mark jsonb:=i.project_overview; saved jsonb; wanted jsonb:=i.final_request->'proposalIds'; entry jsonb; a jsonb; op text;
  proposal jsonb; refs jsonb; ref jsonb; x studio.studio_knowledge_excerpts; proposal_key uuid; result jsonb;
  n integer:=0; evidence_ids uuid[]; checkpoint_only boolean:=coalesce(p_result->>'projectUnchanged'='true',false);
BEGIN
 IF src IS NULL THEN
   IF checkpoint_only THEN RAISE EXCEPTION 'Project completion requires a project grant' USING ERRCODE='KA008'; END IF;
   RETURN studio.studio_complete_knowledge_agent(j,i,p_result);
 END IF;
 SELECT cursor INTO saved FROM studio.studio_knowledge_subject_sources WHERE location_id=j.location_id AND id=src FOR UPDATE;
 IF i.project_commit IS NULL OR mark IS NULL OR mark->>'base' IS DISTINCT FROM saved->>'overviewRevision' THEN
   RAISE EXCEPTION 'The project overview position changed before completion' USING ERRCODE='KA008';
 END IF;
 IF checkpoint_only THEN
   IF mark->>'complete' IS DISTINCT FROM 'true' OR i.project_commit IS DISTINCT FROM saved->>'commit'
      OR mark->>'conversationFingerprint' IS DISTINCT FROM saved->>'conversationFingerprint'
      OR i.final_request IS NOT NULL OR i.project_progress<>'{}' OR i.staged<>'{}' THEN
     RAISE EXCEPTION 'The project requires comparison' USING ERRCODE='KA007';
   END IF;
 ELSE
   IF p_result->>'checkpointOnly'='true' OR i.final_request IS NULL
     OR NOT (g#>'{policy,providers}') ? coalesce(p_result->>'provider','')
     OR NOT EXISTS (SELECT FROM jsonb_array_elements(j.route->'candidates') r WHERE r->>'kind'='device_'||(p_result->>'provider')
       AND coalesce(r->>'model','native-default')=p_result->>'model') THEN
     RAISE EXCEPTION 'Missing project receipt or admitted native route' USING ERRCODE='KA007';
   END IF;
   IF NOT studio.studio_knowledge_v2_reader_enabled() THEN
     IF NOT studio.studio_complete_knowledge_agent(j,i,p_result) THEN RETURN false; END IF;
   ELSE
     FOR entry IN SELECT value FROM jsonb_each(i.staged) WHERE wanted ? (value->>'proposalId') ORDER BY key LOOP
       a:=entry->'input'; op:=a->>'operation';
       IF op NOT IN ('insert','revise','merge','corroborate') OR EXISTS (
         SELECT FROM jsonb_array_elements(a->'evidenceRefs') e WHERE NOT e ? 'codePath') THEN
         RAISE EXCEPTION 'Use a supported Statement change with pinned project citations' USING ERRCODE='KA004';
       END IF;
       proposal:=studio.studio_knowledge_agent_proposal(j,i,NULL,a);
       refs:='[]';
       FOR ref IN SELECT value FROM jsonb_array_elements(proposal->'evidence') LOOP
         SELECT * INTO STRICT x FROM studio.studio_knowledge_excerpts
           WHERE (location_id,id,source_id)=(j.location_id,(ref->>'sourceId')::uuid,src);
         refs:=refs||jsonb_build_array(jsonb_build_object('authority','internal','excerptId',x.id,'subjectSourceId',src,
           'title',x.position->>'path','citation',x.position||jsonb_build_object('quote',x.content,'origin','knowledge_agent_code')));
       END LOOP;
       a:=a||jsonb_build_object('operation',CASE op WHEN 'insert' THEN 'add' WHEN 'corroborate' THEN 'confirm' ELSE op END);
       evidence_ids:=ARRAY(SELECT gen_random_uuid() FROM jsonb_array_elements(refs));
       IF op IN ('insert','revise','merge') AND studio.studio_validate_revision_reading_levels(a->>'text',a->'levels',
          evidence_ids,true,evidence_ids) IS NULL THEN
         RAISE EXCEPTION 'Supply cited reading levels for the project Statement' USING ERRCODE='KA004';
       END IF;
       proposal_key:=md5(jsonb_build_array('project',g->'registration',a->'operation',a->'targetTopicId',a->'targetIds',a->'baseVersions',a->'text',
         (SELECT jsonb_agg(jsonb_build_array(e->'codePath',e->'quote')) FROM jsonb_array_elements(a->'evidenceRefs') e))::text)::uuid;
       IF EXISTS (SELECT FROM studio.studio_knowledge_changes WHERE location_id=j.location_id AND idempotency_key=proposal_key::text) THEN CONTINUE; END IF;
       proposal:=proposal||jsonb_build_object('input',a,'evidence',refs,'proposalId',proposal_key,'projectRegistration',g->'registration',
         'sourceIntakeJobId',j.id,'sourceRecordId',src,'sourceVersion',i.project_commit);
       UPDATE studio.studio_knowledge_agent_intakes SET staged=staged||jsonb_build_object(proposal_key::text,proposal)
         WHERE (location_id,id)=(i.location_id,i.id);
       result:=studio.studio_knowledge_admit_proposal(j.location_id,g->>'app',j.created_by_clerk_user_id,proposal_key,proposal_key);
       IF result->>'outcome' IS DISTINCT FROM 'pending' THEN
         RAISE EXCEPTION 'Project proposal needs owner review' USING ERRCODE='KA002';
       END IF;
       n:=n+1;
     END LOOP;
   END IF;
 END IF;
 IF checkpoint_only OR studio.studio_knowledge_v2_reader_enabled() THEN
   IF NOT studio.studio_complete_job(j.id,j.lease_owner,j.lease_token,
      (p_result-'capability')||jsonb_build_object('proposed',n,'projectOverview',mark-ARRAY['base','conversationFingerprint','history'])) THEN
      RAISE EXCEPTION 'Lease expired before finalization' USING ERRCODE='KA008';
   END IF;
   UPDATE studio.studio_knowledge_agent_intakes SET capability=NULL,capability_expires_at=NULL,staged='{}'
     WHERE (location_id,id)=(i.location_id,i.id);
 END IF;
 IF NOT checkpoint_only THEN
   UPDATE studio.studio_knowledge_subject_sources SET cursor=coalesce(cursor,'{}')||jsonb_strip_nulls(jsonb_build_object(
     'areas',coalesce(cursor->'areas','{}')||i.project_progress,
     'commit',CASE WHEN mark->>'complete'='true' THEN i.project_commit END,
     'conversationFingerprint',mark->'conversationFingerprint', 'projectOverview',mark-ARRAY['base','conversationFingerprint','history'], 'overviewRevision',gen_random_uuid(),'learnedAt',clock_timestamp()))
     ||CASE WHEN mark ? 'history' THEN jsonb_build_object('projectHistory',mark->'history') ELSE '{}'::jsonb END
   WHERE location_id=j.location_id AND id=src;
 END IF;
 RETURN true;
END $$;
