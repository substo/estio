-- Subject setup on the single Knowledge agent. A setup run is an answer-only agent job that may also propose the subject's
-- goal and lenses and suggest sources. Topics use the existing create_topic proposals. Nothing records who said what:
-- the goal, lenses and suggestions carry their rationale and the producing job, and nothing else.

CREATE TABLE studio.studio_knowledge_setup_proposals (
 location_id text NOT NULL,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 subject_id uuid NOT NULL,
 goal text NOT NULL CHECK (char_length(btrim(goal)) BETWEEN 1 AND 400),
 lenses text[] NOT NULL CHECK (cardinality(lenses) BETWEEN 1 AND 8),
 reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 600),
 produced_by_job_id uuid,
 status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','applied','skipped','superseded')),
 decided_by text,
 decided_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (location_id,id),
 FOREIGN KEY (location_id,subject_id) REFERENCES studio.studio_knowledge_topics(location_id,id) ON DELETE CASCADE,
 FOREIGN KEY (produced_by_job_id) REFERENCES studio.studio_jobs(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX studio_knowledge_setup_one_pending ON studio.studio_knowledge_setup_proposals(location_id,subject_id) WHERE status='proposed';
ALTER TABLE studio.studio_knowledge_setup_proposals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON studio.studio_knowledge_setup_proposals FROM PUBLIC;
GRANT SELECT ON studio.studio_knowledge_setup_proposals TO service_role;

-- Start a setup run on the paired Mac. The run reads the outline, proposes topics through create_topic, and uses
-- propose_setup and suggest_sources for the goal, lenses and sources.
CREATE FUNCTION studio.studio_start_knowledge_setup(p_location text,p_app text,p_user text,p_request uuid,p_subject uuid,p_note text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE note text; body text; rec uuid; job uuid; device uuid; plan jsonb; command jsonb; result jsonb; subject_name text;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
 note:=nullif(btrim(coalesce(p_note,'')),'');
 IF note IS NOT NULL AND (char_length(note)>2000 OR note ~ '[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]') THEN RAISE EXCEPTION 'Invalid setup note' USING ERRCODE='22023'; END IF;
 command:=jsonb_build_object('actor',p_user,'app',p_app,'action','knowledge.setup','subject',p_subject,'note',note);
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
 body:='Subject setup for "'||subject_name||E'".\n'
   ||CASE WHEN note IS NULL THEN E'No purpose has been stated yet. Read the outline and infer the subject\'s purpose from its name and contents; say what you assumed.\n'
      ELSE E'Purpose and scope: '||note||E'\n' END
   ||E'Set up this subject using the "Set up a subject" steps. Propose its goal and lenses with propose_setup, starting topics with create_topic through propose_change, and sources with suggest_sources. Cite exact quotes from this text as evidence for topic proposals. Then call complete_intake with the part id from read_source_chunk in processedPartIds, the receipts of your create_topic proposals in proposalIds (the propose_setup id is not one), and skipReason "Subject setup". Give a short plain reply saying what you proposed and that nothing changes until it is kept.';
 rec:=md5('knowledge-setup:'||p_location||':'||p_request)::uuid;
 rec:=studio.studio_knowledge_save_excerpt(p_location,p_subject,
   studio.studio_knowledge_ensure_source(p_location,p_subject,'pasted_notes','Subject setup'),body,
   jsonb_build_object('pastedAt',clock_timestamp(),'chat',true,'setup',true),
   jsonb_build_object('origin','subject_setup','_title','Subject setup'),rec);
 job:=(studio.studio_enqueue_job(p_location,'studio.knowledge_agent',jsonb_build_object('subjectId',p_subject,'topicId',p_subject,
   'sourceRevisionId',p_request,'answerOnly',true,'setup',true,'promptVersion','studio.knowledge-agent.v1'),'knowledge-agent:'||p_request,p_user,1)).id;
 UPDATE studio.studio_jobs SET execution_target='device',device_id=device,route=plan WHERE id=job;
 INSERT INTO studio.studio_knowledge_agent_intakes(location_id,id,source_id,source_version,body_hash,job_id)
 SELECT p_location,p_request,rec,version,encode(sha256(convert_to(body,'UTF8')),'hex'),job FROM studio.studio_knowledge_source_record(p_location,rec);
 result:=jsonb_build_object('outcome','queued','jobId',job);
 INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result) VALUES(p_location,p_request,command,result);
 RETURN result;
END $$;

-- The two setup-only agent tools, ahead of the existing tool dispatcher.
ALTER FUNCTION studio.studio_knowledge_agent_tool(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)
 RENAME TO studio_knowledge_agent_tool_before_setup;
REVOKE ALL ON FUNCTION studio.studio_knowledge_agent_tool_before_setup(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb) FROM PUBLIC;

CREATE FUNCTION studio.studio_knowledge_agent_tool(j studio.studio_jobs,p_intake studio.studio_knowledge_agent_intakes,p_tool text,a jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE subject uuid:=(j.payload->>'subjectId')::uuid; proposal uuid; items jsonb; item jsonb; kept jsonb:='[]'; src text; added integer; platform text;
BEGIN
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
   UPDATE studio.studio_knowledge_setup_proposals SET status='superseded',decided_at=clock_timestamp()
   WHERE location_id=j.location_id AND subject_id=subject AND status='proposed';
   INSERT INTO studio.studio_knowledge_setup_proposals(location_id,subject_id,goal,lenses,reason,produced_by_job_id)
   VALUES(j.location_id,subject,btrim(a->>'goal'),ARRAY(SELECT jsonb_array_elements_text(a->'lenses')),btrim(a->>'reason'),j.id)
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
REVOKE ALL ON FUNCTION studio.studio_knowledge_agent_tool(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb) FROM PUBLIC;

-- The owner's decision on a proposed goal and lenses. Keep applies them to the subject; Skip leaves the subject unchanged.
CREATE FUNCTION studio.studio_decide_knowledge_setup(p_location text,p_app text,p_user text,p_request uuid,p_subject uuid,p_proposal uuid,p_decision text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s studio.studio_knowledge_setup_proposals%rowtype; command jsonb; result jsonb;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
 IF p_decision NOT IN ('keep','skip') THEN RAISE EXCEPTION 'Invalid decision' USING ERRCODE='22023'; END IF;
 command:=jsonb_build_object('actor',p_user,'app',p_app,'action','setup.decide','subject',p_subject,'proposal',p_proposal,'decision',p_decision);
 result:=studio.studio_knowledge_request_replay(p_location,p_request,command);
 IF result IS NOT NULL THEN RETURN result; END IF;
 PERFORM 1 FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=p_subject AND subject_id=id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Subject unavailable' USING ERRCODE='P0002'; END IF;
 SELECT * INTO s FROM studio.studio_knowledge_setup_proposals WHERE location_id=p_location AND subject_id=p_subject AND id=p_proposal FOR UPDATE;
 IF NOT FOUND OR s.status<>'proposed' THEN RAISE EXCEPTION 'Setup proposal unavailable' USING ERRCODE='40001'; END IF;
 IF p_decision='keep' THEN
   UPDATE studio.studio_knowledge_topics SET payload=jsonb_set(payload,'{subject}',(payload->'subject')||jsonb_build_object('goal',s.goal,'lenses',to_jsonb(s.lenses)))
   WHERE location_id=p_location AND id=p_subject;
   PERFORM studio.studio_mark_knowledge_briefs_stale(p_location,ARRAY[p_subject]);
 END IF;
 UPDATE studio.studio_knowledge_setup_proposals SET status=CASE p_decision WHEN 'keep' THEN 'applied' ELSE 'skipped' END,
   decided_by=p_user,decided_at=clock_timestamp() WHERE location_id=p_location AND id=s.id;
 result:=jsonb_build_object('proposalId',s.id,'status',CASE p_decision WHEN 'keep' THEN 'applied' ELSE 'skipped' END);
 INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result) VALUES(p_location,p_request,command,result);
 RETURN result;
END $$;

-- The pending goal and lenses proposal for a subject, if any.
CREATE FUNCTION studio.studio_read_knowledge_setup(p_location text,p_app text,p_user text,p_subject uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,false);
 RETURN (SELECT jsonb_build_object('id',s.id,'goal',s.goal,'lenses',to_jsonb(s.lenses),'reason',s.reason)
   FROM studio.studio_knowledge_setup_proposals s WHERE s.location_id=p_location AND s.subject_id=p_subject AND s.status='proposed');
END $$;

REVOKE ALL ON FUNCTION studio.studio_start_knowledge_setup(text,text,text,uuid,uuid,text),
 studio.studio_decide_knowledge_setup(text,text,text,uuid,uuid,uuid,text),
 studio.studio_read_knowledge_setup(text,text,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.studio_start_knowledge_setup(text,text,text,uuid,uuid,text),
 studio.studio_decide_knowledge_setup(text,text,text,uuid,uuid,uuid,text),
 studio.studio_read_knowledge_setup(text,text,text,uuid) TO service_role;

-- Nightly retention prune for every Location that has excerpts past the retention. It reuses the per-Location prune, which
-- keeps cited, approved, proposed and in-use excerpts, so running it twice removes nothing more.
CREATE FUNCTION studio.studio_knowledge_prune_all_excerpts(p_retention interval DEFAULT '30 days') RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE loc text; removed integer:=0;
BEGIN
 FOR loc IN SELECT DISTINCT x.location_id FROM studio.studio_knowledge_excerpts x
   WHERE x.created_at < clock_timestamp() - p_retention ORDER BY 1 LOOP
   removed:=removed+studio.studio_knowledge_prune_excerpts(loc,p_retention);
 END LOOP;
 RETURN removed;
END $$;
REVOKE ALL ON FUNCTION studio.studio_knowledge_prune_all_excerpts(interval) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.studio_knowledge_prune_all_excerpts(interval) TO service_role;
