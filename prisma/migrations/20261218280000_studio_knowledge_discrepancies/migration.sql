-- Both producers use the phase 17 question, keyed to one approved takeaway version.
CREATE FUNCTION studio.studio_open_knowledge_discrepancy(
 p_location text,p_subject uuid,p_takeaway uuid,p_version bigint,p_body jsonb
) RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE target_topic uuid; topic_name text; identity_key text;
BEGIN
 IF jsonb_typeof(p_body) IS DISTINCT FROM 'object' OR octet_length(p_body::text)>3500
   OR coalesce(char_length(btrim(p_body->>'text')),0) NOT BETWEEN 1 AND 300
   OR coalesce(char_length(btrim(p_body->>'guess')),0) NOT BETWEEN 1 AND 800
   OR coalesce(char_length(btrim(p_body->>'why')),0) NOT BETWEEN 1 AND 400 THEN
   RAISE EXCEPTION 'Invalid Knowledge discrepancy' USING ERRCODE='22023';
 END IF;
 SELECT i.topic_id,t.payload->>'name' INTO target_topic,topic_name FROM studio.studio_knowledge_insights i
 JOIN studio.studio_knowledge_topics t ON t.location_id=i.location_id AND t.id=i.topic_id
 WHERE i.location_id=p_location AND i.subject_id=p_subject AND i.id=p_takeaway AND i.version=p_version
   AND i.status='approved' AND i.superseded_by IS NULL;
 IF NOT FOUND THEN RETURN; END IF;
 identity_key:=md5('code-discrepancy:'||p_takeaway||':'||p_version);
 INSERT INTO studio.studio_knowledge_learn_questions(location_id,subject_id,topic_id,area,identity,body)
 VALUES(p_location,p_subject,target_topic,topic_name,identity_key,p_body||jsonb_build_object(
   'takeawayId',p_takeaway,'takeawayVersion',p_version))
 ON CONFLICT(location_id,subject_id,identity) DO UPDATE SET body=studio_knowledge_learn_questions.body
   || jsonb_strip_nulls(jsonb_build_object('updateId',excluded.body->'updateId'))
 WHERE studio_knowledge_learn_questions.status='open' AND excluded.body ? 'updateId'
   AND NOT studio_knowledge_learn_questions.body ? 'updateId';
END $$;
REVOKE ALL ON FUNCTION studio.studio_open_knowledge_discrepancy(text,uuid,uuid,bigint,jsonb) FROM PUBLIC;

-- Curator returns a contradiction when committed page evidence disagrees with saved Knowledge.
CREATE FUNCTION studio.studio_curator_discrepancy_question() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE old_statement text; topic_name text; code jsonb:=NEW.evidence_refs#>'{0,citation}';
BEGIN
 IF code->>'code_commit' IS NULL OR code->>'code_route' IS NULL THEN RETURN NEW; END IF;
 SELECT i.statement,t.payload->>'name' INTO old_statement,topic_name FROM studio.studio_knowledge_insights i
 JOIN studio.studio_knowledge_topics t ON t.location_id=i.location_id AND t.id=i.topic_id
 WHERE i.location_id=NEW.location_id AND i.subject_id=NEW.subject_id AND i.id=NEW.target_insight_id;
 IF NOT FOUND THEN RETURN NEW; END IF;
 PERFORM studio.studio_open_knowledge_discrepancy(NEW.location_id,NEW.subject_id,NEW.target_insight_id,NEW.target_version,
   jsonb_build_object('text','Should '||left(topic_name,120)||' work as the current code describes?',
     'guess',left(NEW.proposed_statement,800),'why',left('Current code ('||(code->>'code_route')||'): '||left(NEW.proposed_statement,150)
       ||' Saved Knowledge: '||left(old_statement,160),400), 'findings','[]'::jsonb,
     'updateId',NEW.id,'code',jsonb_build_object('route',code->>'code_route','commit',code->>'code_commit')));
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION studio.studio_curator_discrepancy_question() FROM PUBLIC;

CREATE TRIGGER studio_curator_discrepancy_question
AFTER INSERT ON studio.studio_knowledge_updates FOR EACH ROW
WHEN (NEW.action='contradict' AND NEW.idempotency_key LIKE 'curate:%')
EXECUTE FUNCTION studio.studio_curator_discrepancy_question();

CREATE OR REPLACE FUNCTION studio.studio_record_learn_effects(
 p_run studio.studio_knowledge_learn_projects,p_job uuid,p_effects jsonb
) RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE item jsonb; area_id uuid; source_id uuid; target studio.studio_knowledge_insights%rowtype;
 question_limit integer; proposed_action text; area_result jsonb; key text;
BEGIN
 IF jsonb_typeof(p_effects) IS DISTINCT FROM 'object' OR octet_length(p_effects::text)>105000 THEN
   RAISE EXCEPTION 'Invalid Learn project checkpoint' USING ERRCODE='22023'; END IF;
 IF p_effects ? 'core' THEN
   INSERT INTO studio.studio_knowledge_learn_core(location_id,subject_id,run_id,core)
   VALUES(p_run.location_id,p_run.subject_id,p_run.run_id,p_effects->'core') ON CONFLICT DO NOTHING;
 END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(coalesce(p_effects->'areas','[]')) LOOP
   area_id:=studio.studio_knowledge_child_topic(p_run.location_id,p_run.subject_id,p_run.subject_id,item->>'name',p_run.app,p_run.actor_id);
   INSERT INTO studio.studio_knowledge_learn_areas(location_id,subject_id,topic_id,name,result)
   VALUES(p_run.location_id,p_run.subject_id,area_id,item->>'name',jsonb_build_object('area',item))
   ON CONFLICT(location_id,topic_id) DO UPDATE SET result=studio_knowledge_learn_areas.result||excluded.result,name=excluded.name;
 END LOOP;
 UPDATE studio.studio_knowledge_learn_areas SET stale=true
 WHERE location_id=p_run.location_id AND subject_id=p_run.subject_id AND (p_effects->'stale') ? name;
 IF p_effects ? 'card' THEN
   area_result:=p_effects->'card';
   UPDATE studio.studio_knowledge_learn_areas
   SET result=result||jsonb_build_object('card',area_result->'card','partial',area_result->'partial','reason',area_result->'reason'),
     stale=coalesce((area_result->>'partial')::boolean,true),commit_sha=area_result->>'commit'
   WHERE location_id=p_run.location_id AND subject_id=p_run.subject_id AND name=area_result->>'name'
   RETURNING topic_id INTO area_id;
 END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(coalesce(p_effects->'facts','[]')) LOOP
   IF char_length(item->>'statement') BETWEEN 1 AND 1200 AND item->>'path' ~ '^(identity|offer|audienceMarket|brandVoice)\.[A-Za-z0-9.]{1,140}$' THEN
     PERFORM studio.studio_record_learn_takeaway(p_run.location_id,p_run.subject_id,p_run.app,p_run.actor_id,item->>'statement',
       jsonb_build_object('type','profile','path',item->>'path','version',item->'version'),
       CASE split_part(item->>'path','.',1) WHEN 'audienceMarket' THEN 'audience' WHEN 'offer' THEN 'offer' ELSE 'positioning' END);
   END IF;
 END LOOP;
 SELECT 15-count(*) FILTER (WHERE body->>'runId'=p_run.run_id::text)
 INTO question_limit FROM studio.studio_knowledge_learn_questions WHERE location_id=p_run.location_id AND subject_id=p_run.subject_id;
 IF question_limit>0 THEN
   FOR item IN SELECT value FROM jsonb_array_elements(coalesce(p_effects->'questions','[]'))
     WHERE value ? 'takeawayId' AND value ? 'takeawayVersion' LIMIT question_limit
   LOOP
     PERFORM studio.studio_open_knowledge_discrepancy(p_run.location_id,p_run.subject_id,
       (item->>'takeawayId')::uuid,(item->>'takeawayVersion')::bigint,item||jsonb_build_object('runId',p_run.run_id));
     question_limit:=question_limit-1;
   END LOOP;
   INSERT INTO studio.studio_knowledge_learn_questions(location_id,subject_id,topic_id,area,identity,body)
   SELECT p_run.location_id,p_run.subject_id,coalesce(area_id,p_run.subject_id),area_result->>'name',
     md5(coalesce(q.value->>'profilePath',lower(btrim(q.value->>'text')))),q.value||jsonb_build_object('runId',p_run.run_id)
   FROM jsonb_array_elements(coalesce(p_effects->'questions','[]')) AS q(value)
   WHERE NOT (q.value ? 'takeawayId') AND char_length(q.value->>'text') BETWEEN 1 AND 300 AND char_length(q.value->>'why') BETWEEN 1 AND 400
   LIMIT question_limit
   ON CONFLICT(location_id,subject_id,identity) DO NOTHING;
 END IF;
 IF area_id IS NULL OR NOT p_effects ? 'updates' THEN RETURN; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p_effects->'updates') LOOP
   proposed_action:=item->>'action';
   IF proposed_action NOT IN ('add','corroborate','revise','contradict') OR
      coalesce(char_length(item->>'statement'),0) NOT BETWEEN 1 AND 1200 OR
      coalesce(char_length(item#>>'{citation,quote}'),0) NOT BETWEEN 1 AND 2000 THEN CONTINUE; END IF;
   target:=NULL;
   IF proposed_action<>'add' THEN
     SELECT * INTO target FROM studio.studio_knowledge_insights
     WHERE location_id=p_run.location_id AND subject_id=p_run.subject_id AND status='approved'
       AND id=(item->>'existingId')::uuid AND version=(item->>'version')::bigint;
     IF NOT FOUND THEN CONTINUE; END IF;
   ELSIF EXISTS(SELECT 1 FROM studio.studio_knowledge_insights WHERE location_id=p_run.location_id
      AND subject_id=p_run.subject_id AND status='approved' AND lower(statement)=lower(item->>'statement')) THEN CONTINUE;
   END IF;
   key:='learn-project:'||p_run.subject_id||':'||md5((item->>'statement')||':'||coalesce(target.id::text,''));
   IF EXISTS(SELECT 1 FROM studio.studio_knowledge_updates WHERE location_id=p_run.location_id AND idempotency_key=key) THEN CONTINUE; END IF;
   source_id:=studio.studio_ensure_learn_source(p_run.location_id,area_id,p_run.app,p_run.actor_id,'Local project');
   INSERT INTO studio.studio_knowledge_updates(location_id,subject_id,topic_id,action,target_insight_id,target_version,
     proposed_statement,proposed_kind,proposed_lens,proposed_category,evidence_refs,reasoning,authority,produced_by_job_id,idempotency_key,unconfirmed)
   VALUES(p_run.location_id,p_run.subject_id,area_id,proposed_action,target.id,target.version,item->>'statement',
     'claim',item->>'lens',studio.studio_knowledge_category(item->'category'),jsonb_build_array(jsonb_build_object('sourceId',source_id,'authority','internal','citation',item->'citation')),
     item->>'reason','internal',p_job,key,coalesce((item->>'unconfirmed')::boolean,false)) ON CONFLICT DO NOTHING;
 END LOOP;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_learn_project_answer(
 p_location text,p_subject uuid,p_app text,p_user text,p_id uuid,p_action text,p_answer text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE q studio.studio_knowledge_learn_questions%rowtype; chosen text; profile_path text;
 previous studio.studio_knowledge_insights%rowtype; replacement uuid; linked_update uuid; audit jsonb;
BEGIN
 PERFORM studio.studio_lock_ai_manager(p_location,p_app,p_user);
 PERFORM pg_advisory_xact_lock(hashtextextended('studio-learn:'||p_location||':'||p_subject,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0));
 SELECT * INTO q FROM studio.studio_knowledge_learn_questions WHERE location_id=p_location AND subject_id=p_subject AND id=p_id FOR UPDATE;
 IF NOT FOUND OR q.status<>'open' THEN RETURN false; END IF;
 IF p_action='skip' THEN
   UPDATE studio.studio_knowledge_learn_questions SET status='skipped',answered_by=p_user WHERE location_id=p_location AND id=p_id;
   RETURN true;
 END IF;
 chosen:=btrim(CASE p_action WHEN 'accept' THEN q.body->>'guess' WHEN 'edit' THEN p_answer END);
 IF coalesce(char_length(chosen),0) NOT BETWEEN 1 AND 1200 THEN RAISE EXCEPTION 'An answer is required' USING ERRCODE='22023'; END IF;
 profile_path:=q.body->>'profilePath';
 IF q.body ? 'takeawayId' THEN
   SELECT * INTO previous FROM studio.studio_knowledge_insights
   WHERE location_id=p_location AND id=(q.body->>'takeawayId')::uuid AND subject_id=p_subject AND topic_id=q.topic_id
     AND version=(q.body->>'takeawayVersion')::bigint AND status='approved' AND superseded_by IS NULL FOR UPDATE;
   IF NOT FOUND THEN RETURN false; END IF;
   UPDATE studio.studio_knowledge_insights SET status='superseded',version=version+1
     WHERE location_id=p_location AND id=previous.id;
 END IF;
 replacement:=studio.studio_record_learn_takeaway(p_location,q.topic_id,p_app,p_user,chosen,
   jsonb_build_object('type','owner_answer','questionId',q.id,'question',q.body->>'text','role','owner',
     'code',q.body->'code'),'positioning');
 IF previous.id IS NOT NULL THEN
   linked_update:=(q.body->>'updateId')::uuid;
   UPDATE studio.studio_knowledge_insights SET superseded_by=replacement WHERE location_id=p_location AND id=previous.id;
   audit:=jsonb_build_object('questionId',q.id,'replacementId',replacement,'previousVersion',previous.version);
   PERFORM studio.studio_knowledge_update_audit(p_location,p_app,p_user,NULL,linked_update,previous.id,'revise','approved',audit);
   IF linked_update IS NOT NULL THEN
     UPDATE studio.studio_knowledge_updates SET status='dismissed',decided_by=p_user,decided_at=clock_timestamp(),decision=audit
     WHERE location_id=p_location AND subject_id=p_subject AND id=linked_update AND status='proposed';
   END IF;
 END IF;
 UPDATE studio.studio_knowledge_learn_questions SET status='answered',answered_by=p_user,answer=chosen,
   profile_update=CASE WHEN profile_path IS NOT NULL THEN jsonb_build_object('path',profile_path,'value',chosen,'status','proposed') END
 WHERE location_id=p_location AND id=p_id;
 RETURN true;
END $$;
