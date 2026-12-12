-- One accepted setup saves the subject instructions and creates the starting outline.
ALTER TABLE studio.studio_knowledge_setup_proposals
 ADD COLUMN outline jsonb,
 ADD COLUMN applied_outline jsonb;

CREATE FUNCTION studio.studio_validate_knowledge_setup_outline(p_outline jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE node jsonb; parent integer; name text; sibling text; siblings text[]:='{}'; depths integer[]:='{}'; depth integer; outline jsonb:='[]';
BEGIN
 IF jsonb_typeof(p_outline) IS DISTINCT FROM 'array' OR jsonb_array_length(p_outline)>12 THEN
   RAISE EXCEPTION 'Invalid setup outline' USING ERRCODE='KA004';
 END IF;
 FOR node IN SELECT value FROM jsonb_array_elements(p_outline) LOOP
   IF jsonb_typeof(node) IS DISTINCT FROM 'object' OR jsonb_typeof(node->'name') IS DISTINCT FROM 'string' THEN
     RAISE EXCEPTION 'Invalid setup topic' USING ERRCODE='KA004';
   END IF;
   name:=btrim(node->>'name');
   parent:=NULL;
   IF node->>'parentIndex' IS NOT NULL THEN
     IF jsonb_typeof(node->'parentIndex')<>'number' OR node->>'parentIndex' !~ '^[0-9]{1,2}$' THEN
       RAISE EXCEPTION 'Invalid setup parent' USING ERRCODE='KA004';
     END IF;
     parent:=(node->>'parentIndex')::integer;
     IF parent>=cardinality(depths) THEN RAISE EXCEPTION 'Setup parent must come first' USING ERRCODE='KA004'; END IF;
   END IF;
   depth:=coalesce(depths[parent+1],0)+1;
   sibling:=coalesce(parent,-1)::text||':'||studio.studio_knowledge_topic_key(name);
   IF char_length(name) NOT BETWEEN 1 AND 120 OR name ~ '[[:cntrl:]]' OR depth>8 OR sibling=ANY(siblings) THEN
     RAISE EXCEPTION 'Invalid or duplicate setup topic' USING ERRCODE='KA004';
   END IF;
   depths:=array_append(depths,depth);
   siblings:=array_append(siblings,sibling);
   outline:=outline||jsonb_build_array(jsonb_build_object('name',name,'parentIndex',parent));
 END LOOP;
 RETURN outline;
END $$;
REVOKE ALL ON FUNCTION studio.studio_validate_knowledge_setup_outline(jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION studio.studio_start_knowledge_setup(p_location text,p_app text,p_user text,p_request uuid,p_subject uuid,p_note text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE note text; body text; rec uuid; job uuid; command jsonb; result jsonb; subject_name text;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
 note:=nullif(btrim(coalesce(p_note,'')),'');
 IF note IS NOT NULL AND (char_length(note)>2000 OR note ~ '[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]') THEN RAISE EXCEPTION 'Invalid setup note' USING ERRCODE='22023'; END IF;
 command:=jsonb_build_object('actor',p_user,'app',p_app,'action','knowledge.setup','subject',p_subject,'note',note);
 result:=studio.studio_knowledge_request_replay(p_location,p_request,command);
 IF result IS NOT NULL THEN RETURN result||'{"reused":true}'; END IF;
 SELECT payload->>'name' INTO subject_name FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=p_subject AND subject_id=id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Subject unavailable' USING ERRCODE='P0002'; END IF;
 IF NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_agent_locations WHERE location_id=p_location) THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
 -- One current versioned run or review per subject. An explicit new request can retry a failed run.
 SELECT j.id INTO job FROM studio.studio_jobs j
 WHERE j.location_id=p_location AND j.kind='studio.knowledge_agent' AND j.payload->>'subjectId'=p_subject::text
   AND j.payload->>'setupOutlineVersion'='1'
   AND (j.status IN ('queued','running') OR j.status='succeeded' AND EXISTS (
     SELECT 1 FROM studio.studio_knowledge_setup_proposals s
     WHERE s.location_id=p_location AND s.subject_id=p_subject AND s.produced_by_job_id=j.id AND s.status='proposed'))
 ORDER BY j.created_at DESC,j.id DESC LIMIT 1;
 IF FOUND THEN
   result:=jsonb_build_object('outcome','queued','jobId',job,'reused',true);
   INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result) VALUES(p_location,p_request,command,result);
   RETURN result;
 END IF;
 body:='Subject setup for "'||subject_name||E'".\n'
   ||CASE WHEN note IS NULL THEN E'No purpose has been stated yet. Read the outline and infer the subject\'s purpose from its name and contents; say what you assumed.\n'
      ELSE E'Purpose and scope: '||note||E'\n' END
   ||'Read this note and the existing outline. Use propose_setup once for the goal, lenses and topic outline. Suggest sources separately. Complete intake with the source part ID and an empty proposalIds list.';
 rec:=md5('knowledge-setup:'||p_location||':'||p_request)::uuid;
 rec:=studio.studio_knowledge_save_excerpt(p_location,p_subject,
   studio.studio_knowledge_ensure_source(p_location,p_subject,'pasted_notes','Subject setup'),body,
   jsonb_build_object('pastedAt',clock_timestamp(),'chat',true,'setup',true),
   jsonb_build_object('origin','subject_setup','_title','Subject setup'),rec);
 job:=(studio.studio_enqueue_job(p_location,'studio.knowledge_agent',jsonb_build_object('subjectId',p_subject,'topicId',p_subject,
   'sourceRevisionId',p_request,'answerOnly',true,'setup',true,'setupOutlineVersion',1,'setupApp',p_app,'promptVersion','studio.knowledge-agent.v1'),'knowledge-agent:'||p_request,p_user,1)).id;
 -- Park the job until a compatible, ready Mac claims it. The hosted worker never runs it.
 UPDATE studio.studio_jobs SET run_after='infinity' WHERE id=job;
 INSERT INTO studio.studio_knowledge_agent_intakes(location_id,id,source_id,source_version,body_hash,job_id)
 SELECT p_location,p_request,rec,version,encode(sha256(convert_to(body,'UTF8')),'hex'),job FROM studio.studio_knowledge_source_record(p_location,rec);
 result:=jsonb_build_object('outcome','queued','jobId',job);
 INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result) VALUES(p_location,p_request,command,result);
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_agent_tool_before_learn(j studio.studio_jobs,p_intake studio.studio_knowledge_agent_intakes,p_tool text,a jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE subject uuid:=(j.payload->>'subjectId')::uuid; proposal uuid; items jsonb; item jsonb; kept jsonb:='[]'; src text; added integer; platform text; outline jsonb;
BEGIN
 IF j.payload->>'setupOutlineVersion'='1' THEN
   IF p_tool='propose_change' THEN
     RAISE EXCEPTION 'Include starting topics in the setup outline' USING ERRCODE='KA004';
   END IF;
   IF p_tool='complete_intake' AND NOT EXISTS (
     SELECT 1 FROM studio.studio_knowledge_setup_proposals s
     WHERE s.location_id=j.location_id AND s.subject_id=subject AND s.produced_by_job_id=j.id AND s.status='proposed'
   ) THEN
     RAISE EXCEPTION 'Propose the setup before completing intake' USING ERRCODE='KA004';
   END IF;
 END IF;
 IF p_tool NOT IN ('propose_setup','suggest_sources') THEN
   RETURN studio.studio_knowledge_agent_tool_before_setup(j,p_intake,p_tool,a);
 END IF;
 IF j.payload->>'setup' IS DISTINCT FROM 'true' OR p_intake.final_request IS NOT NULL THEN
   RAISE EXCEPTION 'Setup tool unavailable' USING ERRCODE='KA004';
 END IF;
 PERFORM 1 FROM studio.studio_knowledge_topics WHERE location_id=j.location_id AND id=subject AND subject_id=id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Subject unavailable' USING ERRCODE='KA001'; END IF;
 IF p_tool='propose_setup' THEN
   IF jsonb_typeof(a->'lenses') IS DISTINCT FROM 'array' OR jsonb_array_length(a->'lenses') NOT BETWEEN 1 AND 8
     OR NOT to_jsonb(studio.studio_knowledge_lenses()) @> (a->'lenses')
     OR char_length(btrim(coalesce(a->>'goal',''))) NOT BETWEEN 1 AND 400
     OR char_length(btrim(coalesce(a->>'reason',''))) NOT BETWEEN 1 AND 600 THEN
     RAISE EXCEPTION 'Invalid setup proposal' USING ERRCODE='KA004';
   END IF;
   outline:=CASE WHEN j.payload->>'setupOutlineVersion'='1'
     THEN studio.studio_validate_knowledge_setup_outline(a->'outline') END;
   UPDATE studio.studio_knowledge_setup_proposals SET status='superseded',decided_at=clock_timestamp()
   WHERE location_id=j.location_id AND subject_id=subject AND status='proposed';
   INSERT INTO studio.studio_knowledge_setup_proposals(location_id,subject_id,goal,lenses,reason,produced_by_job_id,outline)
   VALUES(j.location_id,subject,btrim(a->>'goal'),ARRAY(SELECT jsonb_array_elements_text(a->'lenses')),btrim(a->>'reason'),j.id,outline)
   RETURNING id INTO proposal;
   RETURN jsonb_build_object('proposalId',proposal,'status','proposed');
 END IF;
 items:=a->'sources';
 IF jsonb_typeof(items) IS DISTINCT FROM 'array' OR jsonb_array_length(items) NOT BETWEEN 1 AND 10 THEN
   RAISE EXCEPTION 'Invalid source suggestions' USING ERRCODE='KA004';
 END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(items) LOOP
   src:=item->>'url';
   platform:=item->>'platform';
   IF src IS NULL OR src !~ '^https?://[^\s]+$' OR char_length(src)>2048 OR platform IS NULL OR item->>'authority' IS NULL THEN
     RAISE EXCEPTION 'Invalid source suggestion' USING ERRCODE='KA004';
   END IF;
   -- Only a canonical channel URL, or a plain public page, can become a watch; everything else is a reference.
   kept:=kept||jsonb_build_array(jsonb_build_object('platform',platform,'url',src,'handle',item->'handle','title',left(item->>'title',180),
     'whyRelevant',left(item->>'whyRelevant',600),'sampleEvidence',jsonb_build_object('url',src,'quote',NULL),'activityHint',NULL,
     'authority',item->>'authority','sourceType',CASE
       WHEN platform='youtube' AND src ~ '^https://www\.youtube\.com/channel/UC[A-Za-z0-9_-]{22}$' THEN 'youtube_channel'
       WHEN platform IN ('website','docs','blog','changelog') AND item->>'sourceType' IN ('web_page','web_section','rss') THEN item->>'sourceType'
       ELSE NULL END));
 END LOOP;
 BEGIN
   added:=studio.studio_record_knowledge_suggestions(j.location_id,subject,NULL,kept);
 EXCEPTION WHEN check_violation OR invalid_parameter_value THEN
   RAISE EXCEPTION 'Invalid source suggestions' USING ERRCODE='KA004';
 END;
 RETURN jsonb_build_object('added',added,'skippedKnownOrDuplicate',jsonb_array_length(kept)-added);
END $$;

CREATE OR REPLACE FUNCTION studio.studio_decide_knowledge_setup(p_location text,p_app text,p_user text,p_request uuid,p_subject uuid,p_proposal uuid,p_decision text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s studio.studio_knowledge_setup_proposals%rowtype; command jsonb; result jsonb; node jsonb; parent uuid; topic uuid; ordinal integer; applied jsonb; ids uuid[]:='{}';
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
 IF p_decision IS NULL OR p_decision NOT IN ('keep','skip') THEN RAISE EXCEPTION 'Invalid decision' USING ERRCODE='22023'; END IF;
 command:=jsonb_build_object('actor',p_user,'app',p_app,'action','setup.decide','subject',p_subject,'proposal',p_proposal,'decision',p_decision);
 result:=studio.studio_knowledge_request_replay(p_location,p_request,command);
 IF result IS NOT NULL THEN RETURN result; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0));
 PERFORM 1 FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=p_subject AND subject_id=id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Subject unavailable' USING ERRCODE='P0002'; END IF;
 SELECT * INTO s FROM studio.studio_knowledge_setup_proposals WHERE location_id=p_location AND subject_id=p_subject AND id=p_proposal FOR UPDATE;
 IF NOT FOUND OR s.status IN ('superseded',CASE p_decision WHEN 'keep' THEN 'skipped' ELSE 'applied' END)
   OR s.status='proposed' AND s.outline IS NOT NULL AND NOT EXISTS (
     SELECT 1 FROM studio.studio_jobs j WHERE j.location_id=p_location AND j.id=s.produced_by_job_id AND j.status='succeeded'
   ) THEN RAISE EXCEPTION 'Setup proposal unavailable' USING ERRCODE='40001'; END IF;
 applied:=s.applied_outline;
 IF p_decision='keep' AND s.status='proposed' THEN
   IF s.outline IS NOT NULL THEN
     applied:='[]';
     FOR node IN SELECT value FROM jsonb_array_elements(s.outline) LOOP
       ordinal:=(node->>'parentIndex')::integer;
       parent:=CASE WHEN ordinal IS NULL THEN p_subject ELSE ids[ordinal+1] END;
       topic:=studio.studio_knowledge_child_topic(p_location,p_subject,parent,node->>'name',p_app,p_user);
       ids:=array_append(ids,topic);
       applied:=applied||jsonb_build_array(jsonb_build_object('id',topic,'parentId',parent,'name',node->>'name'));
     END LOOP;
   END IF;
   UPDATE studio.studio_knowledge_topics SET payload=jsonb_set(payload,'{subject}',(payload->'subject')||jsonb_build_object('goal',s.goal,'lenses',to_jsonb(s.lenses)))
   WHERE location_id=p_location AND id=p_subject;
   PERFORM studio.studio_mark_knowledge_briefs_stale(p_location,ARRAY[p_subject]);
 END IF;
 UPDATE studio.studio_knowledge_setup_proposals SET status=CASE p_decision WHEN 'keep' THEN 'applied' ELSE 'skipped' END,
   decided_by=p_user,decided_at=clock_timestamp(),applied_outline=applied
 WHERE location_id=p_location AND id=s.id AND status='proposed';
 result:=jsonb_build_object('proposalId',s.id,'status',CASE p_decision WHEN 'keep' THEN 'applied' ELSE 'skipped' END);
 IF applied IS NOT NULL THEN result:=result||jsonb_build_object('outline',applied); END IF;
 INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result) VALUES(p_location,p_request,command,result);
 RETURN result;
END $$;

-- Reuse the setup reader for review and progress. New proposals appear after the producing lease completes.
CREATE OR REPLACE FUNCTION studio.studio_read_knowledge_setup(p_location text,p_app text,p_user text,p_subject uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE proposal jsonb; job_status text;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
 SELECT jsonb_build_object('status','ready','id',s.id,'goal',s.goal,'lenses',to_jsonb(s.lenses),'reason',s.reason,
   'outline',coalesce(s.outline,'[]')) INTO proposal
 FROM studio.studio_knowledge_setup_proposals s
 LEFT JOIN studio.studio_jobs j ON j.location_id=s.location_id AND j.id=s.produced_by_job_id
 WHERE s.location_id=p_location AND s.subject_id=p_subject AND s.status='proposed'
   AND (s.outline IS NULL OR j.status='succeeded');
 IF FOUND THEN RETURN proposal; END IF;
 SELECT j.status INTO job_status FROM studio.studio_jobs j
 WHERE j.location_id=p_location AND j.kind='studio.knowledge_agent' AND j.payload->>'subjectId'=p_subject::text
   AND j.payload->>'setupOutlineVersion'='1' AND j.payload->>'setupApp'=p_app
 ORDER BY j.created_at DESC,j.id DESC LIMIT 1;
 IF job_status IN ('queued','running') THEN RETURN jsonb_build_object('status',job_status); END IF;
 IF job_status IN ('failed','cancelled') THEN RETURN '{"status":"failed"}'; END IF;
 RETURN NULL;
END $$;

-- Snapshot instructions at claim. The starting outline follows accepted topic IDs through later renames and moves.
CREATE FUNCTION studio.studio_knowledge_setup_instructions(p_location text,p_subject uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object('goal',root.payload#>'{subject,goal}','lenses',root.payload#>'{subject,lenses}',
   'outline',coalesce((
     SELECT jsonb_agg(jsonb_build_object('id',t.id,'parentId',t.parent_id,'name',t.payload->>'name') ORDER BY item.ordinality)
     FROM (
       SELECT s.applied_outline FROM studio.studio_knowledge_setup_proposals s
       WHERE s.location_id=p_location AND s.subject_id=p_subject AND s.status='applied' AND s.applied_outline IS NOT NULL
       ORDER BY s.decided_at DESC,s.id DESC LIMIT 1
     ) accepted
     CROSS JOIN LATERAL jsonb_array_elements(accepted.applied_outline) WITH ORDINALITY AS item(node,ordinality)
     JOIN studio.studio_knowledge_topics t ON t.location_id=p_location AND t.subject_id=p_subject AND t.id=(item.node->>'id')::uuid
   ),'[]'))
 FROM studio.studio_knowledge_topics root WHERE root.location_id=p_location AND root.id=p_subject AND root.subject_id=root.id;
$$;
REVOKE ALL ON FUNCTION studio.studio_knowledge_setup_instructions(text,uuid) FROM PUBLIC;

DO $migration$
DECLARE def text; patched text;
BEGIN
 -- A run's pinned input still uses the scoped intake reader, including when the v2 Statement reader is on.
 def:=pg_get_functiondef('studio.studio_knowledge_agent_tool_before_setup(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)'::regprocedure);
 patched:=replace(def,$old$AND p_tool IN ('list_outline','search_knowledge','read_section','read_source_chunk')$old$,
   $new$AND (p_tool IN ('list_outline','search_knowledge','read_section')
      OR p_tool='read_source_chunk' AND a->>'sourceRevisionId' IS DISTINCT FROM p_intake.id::text)$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing scoped input reader'; END IF;
 EXECUTE patched;

 -- Only a ready, compatible device owned by the setup requester can claim a parked setup.
 def:=pg_get_functiondef('studio.studio_knowledge_agent_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
 patched:=replace(def,$old$SELECT * INTO j FROM studio.studio_jobs WHERE location_id=d.location_id AND device_id=d.id$old$,
   $new$SELECT * INTO j FROM studio.studio_jobs WHERE location_id=d.location_id
         AND (device_id=d.id AND NOT payload ? 'setupOutlineVersion'
           OR payload->>'setupOutlineVersion'='1' AND payload->>'setupApp'=d.app
             AND d.report->>'knowledgeAgentSetupOutlineVersion'='1'
             AND created_by_clerk_user_id=d.created_by
             AND EXISTS (SELECT 1 FROM studio.studio_location_members m
               WHERE m.location_id=d.location_id AND m.location_app=d.app AND m.clerk_user_id=d.created_by AND m.role IN ('owner','admin')))$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing Knowledge claim selector'; END IF;
 def:=patched;
 patched:=regexp_replace(def,$old$AND execution_target='device' AND kind='studio.knowledge_agent'\s+AND status='queued'$old$,
   $new$AND (execution_target='device' OR payload ? 'setupOutlineVersion') AND kind='studio.knowledge_agent'
         AND status='queued'$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing Knowledge claim execution scope'; END IF;
 def:=patched;
 patched:=replace(def,$old$AND status='queued' AND run_after<=clock_timestamp()$old$,
   $new$AND status='queued' AND (run_after<=clock_timestamp() OR payload ? 'setupOutlineVersion' AND run_after='infinity')$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing Knowledge queue time filter'; END IF;
 def:=patched;
 patched:=replace(def,$old$UPDATE studio.studio_jobs SET status='running',attempts=attempts+1$old$,
   $new$UPDATE studio.studio_jobs SET status='running',execution_target='device',device_id=d.id,
           run_after=CASE WHEN j.payload ? 'setupOutlineVersion' THEN statement_timestamp() ELSE j.run_after END,
           attempts=attempts+1$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing Knowledge lease update'; END IF;
 def:=patched;
 patched:=replace(def,$old$route=CASE WHEN EXISTS (SELECT 1 FROM studio.studio_knowledge_imports$old$,
   $new$route=CASE WHEN j.payload ? 'setupOutlineVersion' OR EXISTS (SELECT 1 FROM studio.studio_knowledge_imports$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing Knowledge route update'; END IF;
 def:=patched;
 patched:=replace(def,$old$jsonb_build_object('capability',intake.capability)$old$,
   $new$jsonb_build_object('capability',intake.capability,'subjectInstructions',studio.studio_knowledge_setup_instructions(
           j.location_id,(j.payload->>'subjectId')::uuid))$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing Knowledge claim context'; END IF;
 EXECUTE patched;

 -- Let an unbound setup reach the standard claim even when the device has no bound work.
 def:=pg_get_functiondef('studio.studio_priority_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
 patched:=replace(def,$old$  if not exists (select 1 from studio.studio_jobs where device_id=d.id and status='queued' and run_after<=statement_timestamp())$old$,
   $new$  if not exists (select 1 from studio.studio_jobs j where j.location_id=d.location_id and j.status='queued'
    and (j.device_id=d.id and j.run_after<=statement_timestamp()
      or p_body->>'knowledgeAgentReady'='true' and d.report->>'knowledgeAgentSetupOutlineVersion'='1'
        and j.kind='studio.knowledge_agent' and j.payload->>'setupOutlineVersion'='1'
        and j.payload->>'setupApp'=d.app and j.created_by_clerk_user_id=d.created_by))$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing Knowledge empty queue check'; END IF;
 EXECUTE patched;
END $migration$;
