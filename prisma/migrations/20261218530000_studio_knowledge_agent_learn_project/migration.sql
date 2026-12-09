-- Learn a project overview on the single Knowledge agent. A learn run is an answer-only agent job on the paired Mac. It
-- reads the allow-listed checkout through read_code and the project map, proposes cited takeaways through the existing
-- proposal flow, and stores progress as a cursor on the subject's typed Local project source. Code evidence is saved as
-- excerpts under that source, never as Library records, and nothing records who asked for it.

-- Start a learn run. p_project is the project folder name (also the source name); it is never a path.
CREATE FUNCTION studio.studio_start_knowledge_learn_project(p_location text,p_app text,p_user text,p_request uuid,p_subject uuid,p_project text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE project text; body text; rec uuid; job uuid; device uuid; plan jsonb; command jsonb; result jsonb; subject_name text;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
 project:=btrim(coalesce(p_project,''));
 IF project !~ '^[A-Za-z0-9][A-Za-z0-9._ -]{0,119}$' OR project LIKE '%..%' THEN RAISE EXCEPTION 'Invalid project folder name' USING ERRCODE='22023'; END IF;
 command:=jsonb_build_object('actor',p_user,'app',p_app,'action','knowledge.learn_project','subject',p_subject,'project',project);
 result:=studio.studio_knowledge_request_replay(p_location,p_request,command);
 IF result IS NOT NULL THEN RETURN result||'{"reused":true}'; END IF;
 SELECT payload->>'name' INTO subject_name FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=p_subject AND subject_id=id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Subject unavailable' USING ERRCODE='P0002'; END IF;
 IF NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_agent_locations WHERE location_id=p_location) THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
 SELECT d.id,r.plan INTO device,plan FROM studio.studio_devices d
 CROSS JOIN LATERAL (SELECT studio.studio_knowledge_agent_route(d) AS plan) r
 WHERE d.location_id=p_location AND d.app=p_app AND d.created_by=p_user AND jsonb_array_length(r.plan->'candidates')>0
 ORDER BY d.seen_at DESC,d.id LIMIT 1;
 IF device IS NULL THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
 body:='Learn the project overview of "'||project||'" for "'||subject_name||E'".\n'
   ||E'Follow the "Learn a project overview" steps: read the project map, read the changed areas with read_code, and propose cited takeaways for what the project is, its pages and features, its routes, and its design and brand. Cite exact code quotes with codePath, from, to and quote. Save progress with save_project_progress for every area you finish.';
 rec:=md5('knowledge-learn-project:'||p_location||':'||p_request)::uuid;
 rec:=studio.studio_knowledge_save_excerpt(p_location,p_subject,
   studio.studio_knowledge_ensure_source(p_location,p_subject,'pasted_notes','Project overview request'),body,
   jsonb_build_object('pastedAt',clock_timestamp(),'chat',true,'learnProject',true),
   jsonb_build_object('origin','learn_project','_title','Project overview request'),rec);
 PERFORM studio.studio_knowledge_ensure_source(p_location,p_subject,'local_project',project);
 job:=(studio.studio_enqueue_job(p_location,'studio.knowledge_agent',jsonb_build_object('subjectId',p_subject,'topicId',p_subject,
   'sourceRevisionId',p_request,'answerOnly',true,'learn',true,'projectName',project,'promptVersion','studio.knowledge-agent.v1'),
   'knowledge-agent:'||p_request,p_user,1)).id;
 UPDATE studio.studio_jobs SET execution_target='device',device_id=device,route=plan WHERE id=job;
 INSERT INTO studio.studio_knowledge_agent_intakes(location_id,id,source_id,source_version,body_hash,job_id)
 SELECT p_location,p_request,rec,version,encode(sha256(convert_to(body,'UTF8')),'hex'),job FROM studio.studio_knowledge_source_record(p_location,rec);
 result:=jsonb_build_object('outcome','queued','jobId',job,'learn',true);
 INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result) VALUES(p_location,p_request,command,result);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION studio.studio_start_knowledge_learn_project(text,text,text,uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.studio_start_knowledge_learn_project(text,text,text,uuid,uuid,text) TO service_role;

-- The two learn-only tools, ahead of the existing dispatcher. read_project_map returns the saved cursor (the companion
-- joins it with the local map); save_project_progress stores the fingerprint of each finished area.
ALTER FUNCTION studio.studio_knowledge_agent_tool(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)
 RENAME TO studio_knowledge_agent_tool_before_learn;
REVOKE ALL ON FUNCTION studio.studio_knowledge_agent_tool_before_learn(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb) FROM PUBLIC;

CREATE FUNCTION studio.studio_knowledge_agent_tool(j studio.studio_jobs,p_intake studio.studio_knowledge_agent_intakes,p_tool text,a jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE subject uuid:=(j.payload->>'subjectId')::uuid; src uuid; saved jsonb; item record; updated integer:=0;
BEGIN
 IF p_tool NOT IN ('read_project_map','save_project_progress') THEN
   RETURN studio.studio_knowledge_agent_tool_before_learn(j,p_intake,p_tool,a);
 END IF;
 IF j.payload->>'learn' IS DISTINCT FROM 'true' OR p_intake.final_request IS NOT NULL THEN
   RAISE EXCEPTION 'Project tool unavailable' USING ERRCODE='KA004';
 END IF;
 PERFORM 1 FROM studio.studio_knowledge_topics WHERE location_id=j.location_id AND id=subject AND subject_id=id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Subject unavailable' USING ERRCODE='KA001'; END IF;
 src:=studio.studio_knowledge_ensure_source(j.location_id,subject,'local_project',j.payload->>'projectName');
 IF p_tool='read_project_map' THEN
   RETURN jsonb_build_object('projectName',j.payload->>'projectName',
     'savedAreas',coalesce((SELECT cursor->'areas' FROM studio.studio_knowledge_subject_sources WHERE location_id=j.location_id AND id=src),'{}'),
     'savedCommit',(SELECT cursor->>'commit' FROM studio.studio_knowledge_subject_sources WHERE location_id=j.location_id AND id=src));
 END IF;
 IF jsonb_typeof(a->'areas') IS DISTINCT FROM 'object' OR (SELECT count(*) FROM jsonb_object_keys(a->'areas')) NOT BETWEEN 1 AND 8
   OR (a ? 'commit' AND a->>'commit' !~ '^[a-f0-9]{7,64}$') THEN
   RAISE EXCEPTION 'Invalid project progress' USING ERRCODE='KA004';
 END IF;
 saved:='{}';
 FOR item IN SELECT key,value FROM jsonb_each(a->'areas') LOOP
   IF item.key !~ '^[][A-Za-z0-9_./()@+ -]{1,120}$' OR item.key LIKE '%..%' OR item.key LIKE '/%' OR jsonb_typeof(item.value)<>'string' OR item.value#>>'{}' !~ '^[a-f0-9]{8,64}$' THEN
     RAISE EXCEPTION 'Invalid project progress' USING ERRCODE='KA004';
   END IF;
   saved:=saved||jsonb_build_object(item.key,jsonb_build_object('fingerprint',item.value#>>'{}','at',clock_timestamp()));
   updated:=updated+1;
 END LOOP;
 UPDATE studio.studio_knowledge_subject_sources SET cursor=jsonb_strip_nulls(jsonb_build_object(
     'areas',coalesce(cursor->'areas','{}')||saved,'commit',coalesce(a->>'commit',cursor->>'commit'),'learnedAt',clock_timestamp()))
 WHERE location_id=j.location_id AND id=src;
 RETURN jsonb_build_object('saved',updated);
END $$;
REVOKE ALL ON FUNCTION studio.studio_knowledge_agent_tool(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb) FROM PUBLIC;

-- Proposals may cite code: a path, its line span and an exact quote the companion has verified against the checkout. The
-- quote is saved as an excerpt under the subject's Local project source (named for the project folder).
DO $migration$
DECLARE def text; patched text;
BEGIN
 def:=pg_get_functiondef('studio.studio_knowledge_agent_proposal(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)'::regprocedure);
 patched:=replace(def,$old$IF ref ? 'chunkId' THEN$old$,$new$IF ref ? 'codePath' THEN
     DECLARE cp text:=ref->>'codePath'; cq text:=ref->>'quote'; cf integer; ct integer; ex uuid;
     BEGIN
       IF j.payload->>'learn' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Code citations are for project learning runs' USING ERRCODE='KA003'; END IF;
       IF jsonb_typeof(ref->'from')<>'number' OR jsonb_typeof(ref->'to')<>'number' THEN RAISE EXCEPTION 'Cite the line span' USING ERRCODE='KA003'; END IF;
       cf:=(ref->>'from')::integer; ct:=(ref->>'to')::integer;
       IF cp !~ '^[][A-Za-z0-9_./()@+ -]{1,255}$' OR cp LIKE '%..%' OR cp LIKE '/%'
         OR cp ~* '(^|/)(\.env[^/]*|[^/]*secret[^/]*|[^/]*credential[^/]*|[^/]*\.pem|[^/]*\.key|id_rsa[^/]*)$'
         OR cf<1 OR ct<cf OR ct-cf>149 OR cq IS NULL OR char_length(btrim(cq)) NOT BETWEEN 1 AND 1200
         OR cq ~* 'BEGIN [A-Z ]*PRIVATE KEY|sk-[A-Za-z0-9]{20,}|(password|passwd|secret|api[_-]?key|token)\s*[:=]\s*[''"][^''"]{8,}' THEN
         RAISE EXCEPTION 'Invalid code citation' USING ERRCODE='KA003';
       END IF;
       ex:=studio.studio_knowledge_save_excerpt(j.location_id,subject,
         studio.studio_knowledge_ensure_source(j.location_id,subject,'local_project',j.payload->>'projectName'),btrim(cq),
         jsonb_build_object('path',cp,'line_start',cf,'line_end',ct),
         jsonb_build_object('_title',cp,'origin','knowledge_agent_code'),NULL,cp||':'||cf||'-'||ct);
       citations:=citations||jsonb_build_array(jsonb_build_object('sourceId',ex,'authority','internal','citation',
         jsonb_build_object('quote',btrim(cq),'path',cp,'line_start',cf,'line_end',ct,'origin','knowledge_agent_code')));
       anchored:=true;
     END;
   ELSIF ref ? 'chunkId' THEN$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing code citations'; END IF;
 EXECUTE patched;
END $migration$;
