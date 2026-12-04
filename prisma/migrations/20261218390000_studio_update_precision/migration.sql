-- Knowledge updates name where they go, say what they are about, and revise the takeaway they extend.
-- The thread-learning comparison now sees the whole topic subtree, so an update can target a subtopic takeaway
-- (not only takeaways held directly by the focused topic) and carries its full revised text and a one-line summary.

ALTER TABLE studio.studio_knowledge_updates
  ADD COLUMN IF NOT EXISTS proposed_summary text CHECK (proposed_summary IS NULL OR char_length(proposed_summary) BETWEEN 1 AND 200);

-- Whether p_topic is p_root or below it, within one subject.
CREATE OR REPLACE FUNCTION studio.studio_knowledge_topic_within(p_location text,p_subject uuid,p_root uuid,p_topic uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 WITH RECURSIVE up AS (
   SELECT t.id,t.parent_id,1 AS n FROM studio.studio_knowledge_topics t
   WHERE t.location_id=p_location AND t.subject_id=p_subject AND t.id=p_topic
   UNION ALL
   SELECT t.id,t.parent_id,up.n+1 FROM studio.studio_knowledge_topics t JOIN up ON t.id=up.parent_id
   WHERE t.location_id=p_location AND t.subject_id=p_subject AND up.n<10
 ) SELECT EXISTS (SELECT 1 FROM up WHERE id=p_root)
$$;
REVOKE ALL ON FUNCTION studio.studio_knowledge_topic_within(text,uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.studio_knowledge_topic_within(text,uuid,uuid,uuid) TO service_role;

-- Comparison jobs carry the subtree and overview, and run only on a companion that understands them.
DO $migration$
DECLARE def text; patched text;
BEGIN
 def:=pg_get_functiondef('studio.studio_knowledge_local_project_job(text,uuid,uuid,uuid,uuid,uuid,uuid,text,jsonb,jsonb,jsonb)'::regprocedure);
 patched:=replace(def,'octet_length(p_context::text)>45000','octet_length(p_context::text)>60000');
 patched:=replace(patched,$sql$x.report->>'knowledgeLocalProjectVersion'='1'$sql$,$sql$x.report->>'knowledgeLocalProjectVersion'='1' AND x.report->>'knowledgeUpdatePrecisionVersion'='1'$sql$);
 IF patched=def OR patched NOT LIKE '%knowledgeUpdatePrecisionVersion%' OR patched NOT LIKE '%>60000%' THEN RAISE EXCEPTION 'Missing Local project job envelope'; END IF;
 EXECUTE patched;
 def:=pg_get_functiondef('studio.studio_knowledge_repository_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
 patched:=replace(def,'NOT BETWEEN 1 AND 55000','NOT BETWEEN 1 AND 160000');
 IF patched=def THEN RAISE EXCEPTION 'Missing Local project result envelope'; END IF;
 EXECUTE patched;

 SELECT pg_get_constraintdef(oid) INTO def FROM pg_constraint
 WHERE conrelid='studio.studio_jobs'::regclass AND conname='studio_jobs_result_check';
 patched:=replace(def,'THEN 55000','THEN 160000');
 IF def IS NULL OR patched=def THEN RAISE EXCEPTION 'Missing Local project result constraint'; END IF;
 ALTER TABLE studio.studio_jobs DROP CONSTRAINT studio_jobs_result_check;
 EXECUTE 'ALTER TABLE studio.studio_jobs ADD CONSTRAINT studio_jobs_result_check '||patched||' NOT VALID';
END $migration$;

CREATE OR REPLACE FUNCTION studio.studio_save_knowledge_local_project(p_location text, p_watch uuid, p_token uuid, p_worker_lease uuid, p_comparison uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $fn$
DECLARE w studio.studio_knowledge_watches%rowtype; j studio.studio_jobs%rowtype; extraction studio.studio_jobs%rowtype;
 r studio.studio_records%rowtype; item jsonb; candidate jsonb; existing jsonb; actor text; app_name text; key text; mode text;
 u uuid; target uuid; focus uuid; placed uuid; pinned_version bigint; refs jsonb; citation jsonb;
BEGIN
 w:=studio.studio_lock_knowledge_watch(p_location,p_watch,p_token,p_worker_lease);
 IF w.id IS NULL OR p_worker_lease IS NULL OR w.source_type<>'agent_conversations' THEN RETURN false; END IF;
 SELECT * INTO j FROM studio.studio_jobs WHERE location_id=p_location AND id=p_comparison
   AND kind='studio.knowledge_repository' AND payload->>'phase'='compare' AND status='succeeded'
   AND payload->>'token'=p_token::text AND payload->>'watchId'=p_watch::text;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO extraction FROM studio.studio_jobs WHERE location_id=p_location AND id=(j.payload->>'extractionId')::uuid;
 SELECT * INTO r FROM studio.studio_records WHERE location_id=p_location AND id=(j.payload->>'recordId')::uuid
   AND NOT archived AND deleted_at IS NULL AND version=(j.payload->>'version')::bigint AND payload#>>'{knowledgeWatch,id}'=p_watch::text FOR SHARE;
 IF NOT FOUND THEN RETURN false; END IF;
 actor:=w.target#>>'{_watch,actor}'; app_name:=w.target#>>'{_watch,app}';
 PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0));
 INSERT INTO studio.studio_knowledge_sources(location_id,id,payload,total_units,covered_units)
 VALUES (p_location,r.id,jsonb_build_object('id',r.id,'title',r.title,'origin','local_project'),
    jsonb_array_length(extraction.payload->'turns'),0) ON CONFLICT(location_id,id) DO NOTHING;
 FOR item IN SELECT value FROM jsonb_array_elements(j.result->'items') LOOP
   mode:=CASE item->>'action' WHEN 'add' THEN 'add' WHEN 'update' THEN 'revise'
     WHEN 'confirm' THEN 'corroborate' WHEN 'contradict' THEN 'contradict' END;
   IF mode IS NULL THEN CONTINUE; END IF;
   SELECT value INTO candidate FROM jsonb_array_elements(j.payload->'candidates')
   WHERE value-ARRAY['action','reason','targetId','targetVersion','topicId','revised','summary']=item-ARRAY['action','reason','targetId','targetVersion','topicId','revised','summary'] LIMIT 1;
   IF NOT FOUND THEN RAISE EXCEPTION 'Comparison changed the evidence' USING ERRCODE='22023'; END IF;
   IF jsonb_typeof(item->'message') IS DISTINCT FROM 'number' OR NOT (item->>'message' ~ '^[0-9]{1,3}$') THEN
     RAISE EXCEPTION 'Invalid conversation citation' USING ERRCODE='22023';
   END IF;
   citation:=extraction.payload->'turns'->((item->>'message')::integer);
   IF citation IS NULL OR position((item->>'quote') IN (citation->>'text'))=0
     OR citation->>'conversation' IS DISTINCT FROM item->>'conversation' OR citation->>'timestamp' IS DISTINCT FROM item->>'timestamp'
     OR (item->>'kind'='owner_quote' AND citation->>'role' IS DISTINCT FROM 'user')
     OR (item->>'kind'='owner_quote' AND item->>'quote' IS DISTINCT FROM item->>'statement')
     OR (item->>'kind'='behaviour' AND coalesce(item->>'code','') !~ '^[^:]+:[1-9][0-9]{0,5}$')
   THEN RAISE EXCEPTION 'Unsupported conversation evidence' USING ERRCODE='22023'; END IF;

   target:=(item->>'targetId')::uuid;
   focus:=(w.target#>>'{_learning,topicId}')::uuid;
   IF focus IS NOT NULL AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_topics t
      WHERE t.location_id=p_location AND t.subject_id=w.subject_id AND t.id=focus) THEN
     CONTINUE;
   END IF; pinned_version:=(item->>'targetVersion')::bigint;
   key:='local-project:'||p_watch||':'||md5((item->>'conversation')||':'||(item->>'timestamp')||':'||(item->>'statement')||':'||coalesce(target::text,''));
   IF mode<>'add' THEN
     SELECT value INTO existing FROM jsonb_array_elements(j.payload#>'{context,current}')
       WHERE value->>'id'=target::text AND value->>'version'=pinned_version::text;
     IF NOT FOUND THEN RAISE EXCEPTION 'Comparison target unavailable' USING ERRCODE='22023'; END IF;
     IF NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_insights WHERE location_id=p_location
       AND id=target AND subject_id=w.subject_id AND status='approved' AND version=pinned_version
       AND (focus IS NULL OR studio.studio_knowledge_topic_within(p_location,w.subject_id,focus,topic_id))) THEN
       CONTINUE;
     END IF;
     -- A change to an existing takeaway sits where that takeaway is.
     SELECT topic_id INTO placed FROM studio.studio_knowledge_insights WHERE location_id=p_location AND id=target;
   ELSIF EXISTS (SELECT 1 FROM studio.studio_knowledge_insights i WHERE i.location_id=p_location AND i.subject_id=w.subject_id
     AND i.status='approved' AND lower(i.statement)=lower(item->>'statement')) OR EXISTS (
       SELECT 1 FROM studio.studio_knowledge_updates v WHERE v.location_id=p_location AND v.subject_id=w.subject_id
       AND v.status='proposed' AND v.idempotency_key<>key AND lower(v.proposed_statement)=lower(item->>'statement')) THEN CONTINUE;
   ELSE
     -- An addition goes to the subtopic the comparison named, when it is inside the focused topic, otherwise to the focused topic.
     placed:=focus;
     IF coalesce(item->>'topicId','') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND EXISTS (
       SELECT 1 FROM studio.studio_knowledge_topics t WHERE t.location_id=p_location AND t.subject_id=w.subject_id
       AND t.id=(item->>'topicId')::uuid AND (focus IS NULL OR studio.studio_knowledge_topic_within(p_location,w.subject_id,focus,t.id))) THEN
       placed:=(item->>'topicId')::uuid;
     END IF;
   END IF;
   refs:=jsonb_build_array(jsonb_build_object('authority',w.authority,'watchId',p_watch,'sourceId',r.id,
     'citation',jsonb_strip_nulls(jsonb_build_object('source_version',r.version,'quote',item->>'quote',
       'conversationId',item->>'conversation','conversationAt',item->>'timestamp','speaker',item->>'speaker',
       'pathLine',item->>'code','commit',CASE WHEN item->>'code' IS NOT NULL THEN j.result->>'commit' END))));
   INSERT INTO studio.studio_knowledge_updates(location_id,subject_id,topic_id,action,target_insight_id,target_version,
     proposed_statement,proposed_kind,proposed_lens,proposed_topic_path,evidence_refs,reasoning,authority,produced_by_job_id,model,idempotency_key,proposed_summary)
   VALUES (p_location,w.subject_id,placed,mode,target,pinned_version,
     CASE WHEN mode='revise' THEN coalesce(nullif(btrim(item->>'revised'),''),item->>'statement') ELSE item->>'statement' END,
     CASE WHEN item->>'kind'='open_item' THEN 'question' ELSE 'claim' END,item->>'lens',CASE WHEN placed IS NULL THEN item->'topic' ELSE '[]'::jsonb END,
     refs,item->>'reason',w.authority,j.id,j.result->>'model',key,left(nullif(btrim(item->>'summary'),''),200))
   ON CONFLICT(location_id,idempotency_key) DO NOTHING RETURNING id INTO u;
   IF w.trust_auto_apply AND mode<>'contradict' AND w.target#>>'{_watch,quickTest}' IS DISTINCT FROM 'true' THEN
     IF u IS NULL THEN
       SELECT id INTO u FROM studio.studio_knowledge_updates WHERE location_id=p_location AND idempotency_key=key
         AND status='proposed' AND action=mode AND target_insight_id IS NOT DISTINCT FROM target
         AND target_version IS NOT DISTINCT FROM pinned_version;
     END IF;
     IF u IS NOT NULL THEN PERFORM studio.studio_apply_knowledge_update(p_location,app_name,actor,u,u,'auto','{}'); END IF;
   END IF;
 END LOOP;
 RETURN true;
END $fn$;
