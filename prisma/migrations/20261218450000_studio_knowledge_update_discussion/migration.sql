-- Discussing a pending update runs the single Knowledge agent on a short source that holds the update and the owner's message.
-- The agent answers in its completion reply and may stage a revised proposal. Reading the result replaces the pending update.

CREATE FUNCTION studio.studio_discuss_knowledge_update(p_location text,p_app text,p_user text,p_request uuid,p_update uuid,p_message text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE u studio.studio_knowledge_updates%rowtype; msg text; body text; before_text text; rec uuid; job uuid; device uuid; plan jsonb;
 command jsonb; result jsonb; topic uuid; topic_name text;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,false);
 msg:=btrim(p_message);
 IF msg IS NULL OR char_length(msg) NOT BETWEEN 1 AND 2000 OR msg ~ '[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]' THEN
   RAISE EXCEPTION 'Invalid message' USING ERRCODE='22023';
 END IF;
 command:=jsonb_build_object('actor',p_user,'app',p_app,'action','update.discuss','update',p_update,'message',msg);
 result:=studio.studio_knowledge_request_replay(p_location,p_request,command);
 IF result IS NOT NULL THEN RETURN result||'{"reused":true}'; END IF;
 SELECT * INTO u FROM studio.studio_knowledge_updates WHERE location_id=p_location AND id=p_update AND status='proposed' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Update unavailable' USING ERRCODE='40001'; END IF;
 topic:=coalesce(u.topic_id,u.subject_id);
 SELECT payload->>'name' INTO topic_name FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=topic;
 IF NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_agent_locations WHERE location_id=p_location) THEN
   RETURN jsonb_build_object('outcome','unavailable');
 END IF;
 SELECT d.id,r.plan INTO device,plan FROM studio.studio_devices d
 CROSS JOIN LATERAL (SELECT studio.studio_knowledge_agent_route(d) AS plan) r
 WHERE d.location_id=p_location AND d.app=p_app AND d.created_by=p_user AND jsonb_array_length(r.plan->'candidates')>0
 ORDER BY d.seen_at DESC,d.id LIMIT 1;
 IF device IS NULL THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
 before_text:=coalesce(u.pilot_change#>>'{before,text}','');
 body:=E'The owner is discussing a pending Knowledge update. Owner message: '||msg||E'\n\nPending update ('||u.action||E')\n'
   ||'Topic id: '||topic::text||' ('||coalesce(topic_name,'topic')||E')\n'
   ||'Target takeaway id: '||coalesce(u.target_insight_id::text,'none, this adds a new takeaway')||E'\n'
   ||'Currently approved text: '||coalesce(nullif(before_text,''),'none')||E'\n'
   ||'Proposed text: '||coalesce(u.proposed_statement,'')||E'\n'
   ||'Why it was proposed: '||coalesce(u.reasoning,'')||E'\n\n'
   ||E'Answer the owner in plain words, in under 120 words, using the approved Knowledge and the code. If they ask for a correction, narrowing or split, stage one revised proposal with propose_change (revise the target takeaway, or insert a new one) and cite the owner message as the evidence quote. Otherwise stage nothing and say why in the skip reason.';
 rec:=md5('knowledge-update-discussion:'||p_location||':'||p_request)::uuid;
 INSERT INTO studio.studio_records(location_id,id,kind,title,payload,created_by_clerk_user_id)
 VALUES(p_location,rec,'reference',left('Discussion of an update on '||coalesce(nullif(btrim(topic_name),''),'this subject'),160),
   jsonb_build_object('origin','owner_statement','description',body,'importEvidence',jsonb_build_object('method','owner_chat_statement','authority','internal',
     'subjectId',u.subject_id,'topicId',topic)),p_user)
 ON CONFLICT(location_id,id) DO NOTHING;
 job:=(studio.studio_enqueue_job(p_location,'studio.knowledge_agent',jsonb_build_object(
   'subjectId',u.subject_id,'topicId',topic,'sourceRevisionId',p_request,'discussUpdateId',p_update,
   'promptVersion','studio.knowledge-agent.v1'),'knowledge-agent:'||p_request,p_user,1)).id;
 UPDATE studio.studio_jobs SET execution_target='device',device_id=device,route=plan WHERE id=job;
 INSERT INTO studio.studio_knowledge_agent_intakes(location_id,id,source_id,source_version,body_hash,job_id)
 SELECT p_location,p_request,rec,version,encode(sha256(convert_to(body,'UTF8')),'hex'),job FROM studio.studio_records WHERE location_id=p_location AND id=rec;
 result:=jsonb_build_object('outcome','queued','jobId',job);
 INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result) VALUES(p_location,p_request,command,result);
 RETURN result;
END $$;

-- The reply, and the revised proposal if the agent staged one. A revision replaces the pending update, which is then superseded.
CREATE FUNCTION studio.studio_read_knowledge_discussion(p_location text,p_app text,p_user text,p_update uuid,p_job uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j studio.studio_jobs%rowtype; n studio.studio_knowledge_updates%rowtype;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,false);
 SELECT * INTO j FROM studio.studio_jobs WHERE location_id=p_location AND id=p_job AND kind='studio.knowledge_agent'
   AND created_by_clerk_user_id=p_user AND payload->>'discussUpdateId'=p_update::text;
 IF NOT FOUND THEN RAISE EXCEPTION 'Discussion unavailable' USING ERRCODE='P0002'; END IF;
 IF j.status IN ('queued','running') THEN RETURN jsonb_build_object('status','working'); END IF;
 IF j.status<>'succeeded' THEN RETURN jsonb_build_object('status','failed'); END IF;
 SELECT * INTO n FROM studio.studio_knowledge_updates WHERE location_id=p_location AND produced_by_job_id=p_job AND status='proposed'
   ORDER BY created_at,id LIMIT 1;
 IF FOUND THEN
   UPDATE studio.studio_knowledge_updates SET status='superseded',decided_at=clock_timestamp(),decision=jsonb_build_object('reason','Revised in discussion','revisedBy',n.id)
   WHERE location_id=p_location AND id=p_update AND status='proposed';
 END IF;
 RETURN jsonb_build_object('status','done','reply',j.result->>'reply','skipReason',j.result->>'skipReason',
   'revised',CASE WHEN n.id IS NOT NULL THEN jsonb_build_object('id',n.id,'action',n.action,'before',n.pilot_change#>>'{before,text}',
     'after',n.proposed_statement,'reasoning',n.reasoning,'topicId',n.topic_id) END);
END $$;

REVOKE ALL ON FUNCTION studio.studio_discuss_knowledge_update(text,text,text,uuid,uuid,text),studio.studio_read_knowledge_discussion(text,text,text,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.studio_discuss_knowledge_update(text,text,text,uuid,uuid,text),studio.studio_read_knowledge_discussion(text,text,text,uuid,uuid) TO service_role;
