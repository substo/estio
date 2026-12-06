-- One Knowledge chat: the agent decides per message whether to answer or to propose changes from pasted text.

CREATE OR REPLACE FUNCTION studio.studio_ask_knowledge(p_location text,p_app text,p_user text,p_request uuid,p_subject uuid,p_topic uuid,p_question text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE q text; body text; rec uuid; job uuid; device uuid; plan jsonb; command jsonb; result jsonb; topic uuid;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,false);
 q:=btrim(p_question);
 IF q IS NULL OR char_length(q) NOT BETWEEN 1 AND 2000 OR q ~ '[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]' THEN RAISE EXCEPTION 'Invalid question' USING ERRCODE='22023'; END IF;
 command:=jsonb_build_object('actor',p_user,'app',p_app,'action','knowledge.ask','subject',p_subject,'topic',p_topic,'question',q);
 result:=studio.studio_knowledge_request_replay(p_location,p_request,command);
 IF result IS NOT NULL THEN RETURN result||'{"reused":true}'; END IF;
 IF NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=p_subject AND subject_id=id) THEN
   RAISE EXCEPTION 'Subject unavailable' USING ERRCODE='P0002';
 END IF;
 topic:=coalesce(p_topic,p_subject);
 IF NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=topic AND subject_id=p_subject) THEN
   RAISE EXCEPTION 'Topic does not belong to this subject' USING ERRCODE='P0002';
 END IF;
 IF NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_agent_locations WHERE location_id=p_location) THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
 SELECT d.id,r.plan INTO device,plan FROM studio.studio_devices d
 CROSS JOIN LATERAL (SELECT studio.studio_knowledge_agent_route(d) AS plan) r
 WHERE d.location_id=p_location AND d.app=p_app AND d.created_by=p_user AND jsonb_array_length(r.plan->'candidates')>0
 ORDER BY d.seen_at DESC,d.id LIMIT 1;
 IF device IS NULL THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
 body:=E'The owner wrote this message in the Knowledge chat: '||q||E'\n\nFocus topic id: '||topic::text||E'\n\n'
   ||E'Decide what the message is. If it asks a question, answer in plain words, in under 150 words, using only approved Knowledge (list_outline, search_knowledge, read_section) and the code (read_code) where it is about how the product works now. After each claim put the supporting section id in square brackets, the full id exactly as returned by the tools, for example [3f2a9c1e-0000-4000-8000-000000000000]. If Knowledge does not cover it, say so. If it contains a passage to record (pasted text, a correction, a new fact), treat the owner message as the evidence: do not look for the claim in the code or refuse because the code does not show it. Compare it with approved Knowledge, skip duplicates, and stage the smallest durable changes with propose_change, citing exact quotes from this message, then say in one sentence what you proposed. If it is only a question, stage nothing and give the skip reason "Question answered".';
 rec:=md5('knowledge-ask:'||p_location||':'||p_request)::uuid;
 INSERT INTO studio.studio_records(location_id,id,kind,title,payload,created_by_clerk_user_id)
 VALUES(p_location,rec,'reference','Knowledge question',jsonb_build_object('origin','owner_statement','description',body,
   'importEvidence',jsonb_build_object('method','owner_chat_statement','authority','internal','subjectId',p_subject,'topicId',topic)),p_user)
 ON CONFLICT(location_id,id) DO NOTHING;
 job:=(studio.studio_enqueue_job(p_location,'studio.knowledge_agent',jsonb_build_object('subjectId',p_subject,'topicId',topic,
   'sourceRevisionId',p_request,'answerOnly',true,'promptVersion','studio.knowledge-agent.v1'),'knowledge-agent:'||p_request,p_user,1)).id;
 UPDATE studio.studio_jobs SET execution_target='device',device_id=device,route=plan WHERE id=job;
 INSERT INTO studio.studio_knowledge_agent_intakes(location_id,id,source_id,source_version,body_hash,job_id)
 SELECT p_location,p_request,rec,version,encode(sha256(convert_to(body,'UTF8')),'hex'),job FROM studio.studio_records WHERE location_id=p_location AND id=rec;
 result:=jsonb_build_object('outcome','queued','jobId',job);
 INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result) VALUES(p_location,p_request,command,result);
 RETURN result;
END $$;

-- The answer and the approved sections it cites. Cited ids that are not approved sections of the subject are dropped.
CREATE OR REPLACE FUNCTION studio.studio_read_knowledge_answer(p_location text,p_app text,p_user text,p_job uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j studio.studio_jobs%rowtype; subject uuid; reply text;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,false);
 SELECT * INTO j FROM studio.studio_jobs WHERE location_id=p_location AND id=p_job AND kind='studio.knowledge_agent'
   AND created_by_clerk_user_id=p_user AND payload->>'answerOnly'='true';
 IF NOT FOUND THEN RAISE EXCEPTION 'Answer unavailable' USING ERRCODE='P0002'; END IF;
 IF j.status IN ('queued','running') THEN RETURN jsonb_build_object('status','working'); END IF;
 IF j.status<>'succeeded' THEN RETURN jsonb_build_object('status','failed'); END IF;
 subject:=(j.payload->>'subjectId')::uuid;
 reply:=j.result->>'reply';
 RETURN jsonb_build_object('status','done','reply',reply,'proposed',(SELECT count(*) FROM studio.studio_knowledge_updates u WHERE u.location_id=p_location AND u.produced_by_job_id=p_job AND u.status='proposed'),'firstUpdateId',(SELECT u.id FROM studio.studio_knowledge_updates u WHERE u.location_id=p_location AND u.produced_by_job_id=p_job AND u.status='proposed' ORDER BY u.created_at,u.id LIMIT 1),'citations',coalesce((
   SELECT jsonb_agg(jsonb_build_object('id',i.id,'text',left(i.statement,200),'path',(
     SELECT string_agg(p->>'name',' › ' ORDER BY ordinality) FROM jsonb_array_elements(coalesce(studio.studio_knowledge_agent_path(p_location,subject,i.topic_id),'[]')) WITH ORDINALITY x(p,ordinality)))
     ORDER BY i.id)
   FROM (SELECT DISTINCT m[1]::uuid AS id FROM regexp_matches(coalesce(reply,''),'([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})','g') m) c
   JOIN studio.studio_knowledge_insights i ON i.location_id=p_location AND i.id=c.id AND i.subject_id=subject AND i.status='approved' AND i.superseded_by IS NULL),'[]'));
END $$;


REVOKE ALL ON FUNCTION studio.studio_ask_knowledge(text,text,text,uuid,uuid,uuid,text),studio.studio_read_knowledge_answer(text,text,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.studio_ask_knowledge(text,text,text,uuid,uuid,uuid,text),studio.studio_read_knowledge_answer(text,text,text,uuid) TO service_role;
