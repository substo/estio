-- Collection retains its checkout and watch fences. A successful collection only authorizes the
-- immutable conversation source saved by that watch; it cannot grant arbitrary device reads.
CREATE FUNCTION studio.studio_queue_knowledge_thread_agent(
 p_location text,p_watch uuid,p_token uuid,p_worker_lease uuid,p_collection uuid,p_source uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w studio.studio_knowledge_watches%rowtype; collection studio.studio_jobs%rowtype;
 r studio.studio_records%rowtype; j studio.studio_jobs%rowtype; d studio.studio_devices%rowtype;
 source_kind text; focus uuid; rev uuid; digest text; plan jsonb;
BEGIN
 w:=studio.studio_lock_knowledge_watch(p_location,p_watch,p_token,p_worker_lease);
 IF w.id IS NULL OR p_worker_lease IS NULL OR w.source_type<>'agent_conversations' OR NOT EXISTS (
   SELECT 1 FROM studio.studio_knowledge_agent_locations WHERE location_id=p_location
 ) THEN RAISE EXCEPTION 'Conversation agent is unavailable for this source' USING ERRCODE='42501'; END IF;
 SELECT * INTO collection FROM studio.studio_jobs WHERE location_id=p_location AND id=p_collection
   AND kind='studio.knowledge_repository' AND status='succeeded' AND execution_target='device'
   AND created_by_clerk_user_id=w.target#>>'{_watch,actor}'
   AND payload @> jsonb_build_object('watchId',p_watch,'token',p_token,'conversationAgent',true);
 IF NOT FOUND THEN RAISE EXCEPTION 'Conversation collection unavailable' USING ERRCODE='KA005'; END IF;
 SELECT * INTO r FROM studio.studio_records WHERE location_id=p_location AND id=p_source
   AND kind='reference' AND NOT archived AND payload#>>'{knowledgeWatch,id}'=p_watch::text
   AND payload#>>'{importEvidence,sourceType}'='agent_conversations' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Conversation evidence unavailable' USING ERRCODE='KA005'; END IF;
 digest:=encode(sha256(convert_to(r.payload->>'description','UTF8')),'hex');
 IF digest IS NULL OR digest IS DISTINCT FROM r.payload#>>'{knowledgeWatch,fingerprint}'
   OR NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_agent_parts(r.id,r.payload->>'description'))
   OR octet_length(r.payload->>'description')>245000 THEN
   RAISE EXCEPTION 'Conversation evidence changed or exceeded its bounds' USING ERRCODE='KA005';
 END IF;
 SELECT a.* INTO j FROM studio.studio_knowledge_agent_intakes i JOIN studio.studio_jobs a ON a.id=i.job_id
 WHERE i.location_id=p_location AND i.source_id=r.id AND i.source_version=r.version AND i.body_hash=digest
   AND (a.status IN ('queued','running','succeeded') OR a.payload->>'collectionId'=p_collection::text)
 ORDER BY a.created_at DESC LIMIT 1;
 IF FOUND THEN RETURN jsonb_build_object('id',j.id,'status',j.status); END IF;
 SELECT * INTO d FROM studio.studio_devices WHERE id=collection.device_id AND location_id=p_location
   AND app=w.target#>>'{_watch,app}' AND created_by=collection.created_by_clerk_user_id
   AND report->>'knowledgeAgentConversationVersion'='1' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Update and restart the paired Mac companion' USING ERRCODE='KW004'; END IF;
 plan:=studio.studio_knowledge_agent_route(d);
 IF coalesce(jsonb_array_length(plan->'candidates'),0)=0 THEN RETURN NULL; END IF;
 source_kind:=coalesce(w.target#>>'{_learning,kind}','watch');
 focus:=coalesce((w.target#>>'{_learning,topicId}')::uuid,w.subject_id);
 IF studio.studio_knowledge_agent_path(p_location,w.subject_id,focus) IS NULL THEN
   RAISE EXCEPTION 'Knowledge scope changed' USING ERRCODE='KA001';
 END IF;
 rev:=md5(jsonb_build_array(p_location,r.id,r.version,digest,p_collection)::text)::uuid;
 j:=studio.studio_enqueue_job(p_location,'studio.knowledge_agent',jsonb_build_object(
   'subjectId',w.subject_id,'topicId',focus,'sourceRevisionId',rev,'sourceKind',source_kind,
   'watchId',w.id,'collectionId',p_collection,'promptVersion','studio.knowledge-agent.v1'),
   'knowledge-agent:'||rev,d.created_by,1);
 UPDATE studio.studio_jobs SET execution_target='device',device_id=d.id,route=plan WHERE id=j.id;
 INSERT INTO studio.studio_knowledge_agent_intakes(location_id,id,source_id,source_version,body_hash,job_id)
 VALUES(p_location,rev,r.id,r.version,digest,j.id);
 RETURN jsonb_build_object('id',j.id,'status',j.status);
END $$;
REVOKE ALL ON FUNCTION studio.studio_queue_knowledge_thread_agent(text,uuid,uuid,uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.studio_queue_knowledge_thread_agent(text,uuid,uuid,uuid,uuid,uuid) TO service_role;

DO $migration$
DECLARE def text; patched text;
BEGIN
 def:=pg_get_functiondef('studio.studio_knowledge_watch_companion_job(text,uuid,uuid,uuid,uuid,text)'::regprocedure);
 patched:=replace(def,$old$key text; actor text; actor_app text;$old$,
   $new$key text; actor text; actor_app text; use_agent boolean;$new$);
 patched:=replace(patched,$old$PERFORM studio.studio_lock_ai_manager(p_location,actor_app,actor);$old$,$new$
 PERFORM studio.studio_lock_ai_manager(p_location,actor_app,actor);
 use_agent:=w.source_type='agent_conversations' AND (w.target ? '_learning' OR w.target ? '_conversationBaseline')
   AND coalesce(w.target#>>'{_watch,quickTest}','')<>'true'
   AND EXISTS(SELECT 1 FROM studio.studio_knowledge_agent_locations WHERE location_id=p_location);
 $new$);
 patched:=replace(patched,$old$AND x.report->'handlers' ? 'studio.knowledge_repository'$old$,
   $new$AND (NOT use_agent OR x.report->>'knowledgeAgentConversationVersion'='1')
   AND x.report->'handlers' ? 'studio.knowledge_repository'$new$);
 patched:=replace(patched,$old$'sourceType','agent_conversations','localProjectCollection',true,$old$,
   $new$'sourceType','agent_conversations','localProjectCollection',true,'conversationAgent',use_agent,$new$);
 IF patched=def OR patched NOT LIKE '%knowledgeAgentConversationVersion%conversationAgent%' THEN
   RAISE EXCEPTION 'Missing conversation agent collection envelope';
 END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_knowledge_agent_tool_before_duplicate_guard(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)'::regprocedure);
 patched:=replace(def,$old$WHEN 'read_source_chunk' THEN$old$,$new$
 WHEN 'read_thread' THEN
   IF NOT j.payload ? 'sourceKind' THEN RAISE EXCEPTION 'This run has no selected conversation' USING ERRCODE='KA001'; END IF;
   SELECT array_agg(p.part_id ORDER BY p.ordinal),max(p.ordinal),
     jsonb_agg(jsonb_build_object('partId',p.part_id,'ordinal',p.ordinal,'text',p.body,'startChar',p.start_char) ORDER BY p.ordinal)
   INTO received,next_offset,result FROM (
     SELECT * FROM studio.studio_knowledge_agent_parts(p_intake.id,r.payload->>'description') p
     WHERE p.ordinal>offset_n ORDER BY p.ordinal LIMIT 8
   ) p;
   IF result IS NULL THEN RAISE EXCEPTION 'Conversation page unavailable' USING ERRCODE='KA005'; END IF;
   UPDATE studio.studio_knowledge_agent_intakes SET read_parts=ARRAY(SELECT DISTINCT x FROM unnest(read_parts||received) x)
   WHERE location_id=j.location_id AND id=p_intake.id;
   result:=jsonb_build_object('parts',result,'scanText',r.payload->>'description',
     'readHead',r.payload#>'{importEvidence,conversationReadHead}',
     'hasMore',EXISTS(SELECT 1 FROM studio.studio_knowledge_agent_parts(p_intake.id,r.payload->>'description') p WHERE p.ordinal>next_offset));
 WHEN 'read_source_chunk' THEN
   IF j.payload ? 'sourceKind' THEN RAISE EXCEPTION 'Use the conversation tool for this run' USING ERRCODE='KA001'; END IF;
 $new$);
 patched:=replace(patched,$old$skip_reason:=coalesce(a->'skipReasons','{}');$old$,$new$
   skip_reason:=coalesce(a->'skipReasons','{}');
   IF nullif(btrim(a->>'skipReason'),'') IS NOT NULL AND length(a->>'skipReason')<=400 THEN
     SELECT coalesce(jsonb_object_agg(p::text,a->>'skipReason' ORDER BY p),'{}')||skip_reason INTO skip_reason
     FROM unnest(received) p;
     a:=a||jsonb_build_object('skipReasons',skip_reason);
   END IF;
 $new$);
 IF patched=def OR patched NOT LIKE '%read_thread%conversationReadHead%' THEN RAISE EXCEPTION 'Missing conversation read tool'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_knowledge_agent_proposal(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)'::regprocedure);
 patched:=replace(def,$old$IF path IS NULL THEN$old$,$new$
 IF path IS NULL OR (j.payload->>'sourceKind'='topic' AND NOT studio.studio_knowledge_topic_within(
   j.location_id,subject,(j.payload->>'topicId')::uuid,dest)) THEN$new$);
 patched:=replace(patched,$old$IF NOT FOUND THEN RAISE EXCEPTION 'Takeaway is not available in this subject'$old$,$new$
   IF NOT FOUND OR (j.payload->>'sourceKind'='topic' AND NOT studio.studio_knowledge_topic_within(
     j.location_id,subject,(j.payload->>'topicId')::uuid,target_topic)) THEN
     RAISE EXCEPTION 'Takeaway is not available in this subject'$new$);
 patched:=replace(patched,$old$citations:=citations||jsonb_build_array(jsonb_build_object('sourceId',p_intake.source_id,'citation',source_anchor,'authority','internal'));$old$,$new$
     citations:=citations||jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('sourceId',p_intake.source_id,
       'citation',source_anchor,'authority','internal','watchId',j.payload->'watchId')));
 $new$);
 IF patched=def OR patched NOT LIKE '%sourceKind%watchId%' THEN RAISE EXCEPTION 'Missing scoped conversation citations'; END IF;
 EXECUTE patched;
END $migration$;

DO $migration$
DECLARE def text; patched text;
BEGIN
 def:=pg_get_functiondef('studio.studio_complete_knowledge_agent(studio.studio_jobs,studio.studio_knowledge_agent_intakes,jsonb)'::regprocedure);
 patched:=replace(def,$old$SELECT * INTO rec FROM studio.studio_records$old$,$new$
 IF j.payload ? 'watchId' THEN
   PERFORM 1 FROM studio.studio_knowledge_watches w JOIN studio.studio_jobs c
     ON c.location_id=w.location_id AND c.id=(j.payload->>'collectionId')::uuid
   WHERE w.location_id=j.location_id AND w.id=(j.payload->>'watchId')::uuid AND w.enabled
     AND w.target#>>'{_watch,actor}'=j.created_by_clerk_user_id
     AND w.target#>>'{_watch,token}'=c.payload->>'token'
     AND (w.target#>>'{_watch,leaseUntil}')::timestamptz>clock_timestamp() FOR SHARE OF w;
   IF NOT FOUND THEN RAISE EXCEPTION 'The conversation watch lease is no longer active' USING ERRCODE='KA008'; END IF;
 END IF;
 SELECT * INTO rec FROM studio.studio_records$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing completion watch fence'; END IF;
 EXECUTE patched;
END $migration$;

CREATE TABLE studio.studio_knowledge_takeaway_links (
 location_id text NOT NULL,
 from_id uuid NOT NULL,
 to_id uuid NOT NULL,
 relation text NOT NULL CHECK (relation IN ('related_to','implements','contrasts_with')),
 evidence_refs jsonb NOT NULL,
 PRIMARY KEY (location_id,from_id,to_id,relation),
 CHECK (from_id<>to_id),
 FOREIGN KEY (location_id,from_id) REFERENCES studio.studio_knowledge_insights(location_id,id) ON DELETE CASCADE,
 FOREIGN KEY (location_id,to_id) REFERENCES studio.studio_knowledge_insights(location_id,id) ON DELETE CASCADE
);
ALTER TABLE studio.studio_knowledge_takeaway_links ENABLE ROW LEVEL SECURITY;
CREATE INDEX studio_knowledge_takeaway_links_incoming ON studio.studio_knowledge_takeaway_links(location_id,to_id);

DO $migration$
DECLARE def text; patched text;
BEGIN
 def:=pg_get_functiondef('studio.studio_knowledge_agent_tool_before_duplicate_guard(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)'::regprocedure);
 patched:=replace(def,$old$root:=coalesce((a->>'rootId')::uuid,subject);$old$,$new$
 IF p_tool='link' THEN
   IF NOT j.payload ? 'sourceKind' OR a ? 'operation' THEN RAISE EXCEPTION 'Link unavailable' USING ERRCODE='KA004'; END IF;
   p_tool:='propose_change';
   a:=a||'{"operation":"link"}'::jsonb;
 ELSIF p_tool='propose_change' AND a->>'operation'='link' THEN
   RAISE EXCEPTION 'Use the link tool' USING ERRCODE='KA004';
 END IF;
 root:=coalesce((a->>'rootId')::uuid,subject);
 $new$);
 patched:=replace(patched,$old$SELECT DISTINCT other.id FROM studio.studio_knowledge_insight_entities l$old$,$new$
         SELECT other.id FROM studio.studio_knowledge_takeaway_links l
         JOIN studio.studio_knowledge_insights other ON other.location_id=l.location_id
           AND other.id=CASE WHEN l.from_id=i.id THEN l.to_id ELSE l.from_id END
         WHERE l.location_id=j.location_id AND (l.from_id=i.id OR l.to_id=i.id)
           AND other.subject_id=subject AND other.status='approved' AND other.superseded_by IS NULL
           AND studio.studio_knowledge_code_current(j.location_id,other.id)
         UNION
         SELECT other.id FROM studio.studio_knowledge_insight_entities l$new$);
 patched:=replace(patched,$old$AND other.status='approved' AND other.id<>i.id ORDER BY other.id LIMIT 12$old$,
   $new$AND other.status='approved' AND other.id<>i.id ORDER BY id LIMIT 12$new$);
 IF patched=def OR patched NOT LIKE '%Use the link tool%studio_knowledge_takeaway_links%' THEN RAISE EXCEPTION 'Missing link tool'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_knowledge_agent_proposal(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)'::regprocedure);
 patched:=replace(def,$old$WHEN 'merge' THEN cardinality(target_ids)<2$old$,
   $new$WHEN 'link' THEN cardinality(target_ids)<>2 OR coalesce(p_input->>'relation','') NOT IN ('related_to','implements','contrasts_with')
        WHEN 'merge' THEN cardinality(target_ids)<2$new$);
 patched:=replace(patched,$old$op IN ('revise','corroborate','flag_conflict','merge')$old$,
   $new$op IN ('revise','corroborate','flag_conflict','merge','link')$new$);
 patched:=replace(patched,$old$IF NOT anchored THEN$old$,$new$
 IF op='link' AND EXISTS (SELECT 1 FROM studio.studio_knowledge_takeaway_links l
   WHERE l.location_id=j.location_id AND l.from_id=target_ids[1] AND l.to_id=target_ids[2]
     AND l.relation=p_input->>'relation') THEN
   RAISE EXCEPTION 'The relationship already exists' USING ERRCODE='KA004';
 END IF;
 IF NOT anchored THEN$new$);
 patched:=replace(patched,$old$op IN ('move','corroborate')$old$,$new$op IN ('move','corroborate','link')$new$);
 patched:=replace(patched,$old$'destination',path,'retiring',coalesce(victim,'[]')$old$,$new$
   'destination',path,'retiring',CASE WHEN op='link' THEN '[]'::jsonb ELSE coalesce(victim,'[]') END,
   'linked',CASE WHEN op='link' THEN victim->0 END$new$);
 IF patched=def OR patched NOT LIKE '%WHEN ''link''%The relationship already exists%' THEN RAISE EXCEPTION 'Missing link proposal'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_complete_knowledge_agent(studio.studio_jobs,studio.studio_knowledge_agent_intakes,jsonb)'::regprocedure);
 patched:=replace(def,$old$WHEN 'move' THEN 'revise'$old$,$new$WHEN 'link' THEN 'corroborate' WHEN 'move' THEN 'revise'$new$);
 patched:=replace(patched,$old$string_agg(value,' ' ORDER BY key)$old$,$new$string_agg(DISTINCT value,' ' ORDER BY value)$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing link review action'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_apply_knowledge_update(text,text,text,uuid,uuid,text,jsonb)'::regprocedure);
 patched:=replace(def,$old$op NOT IN ('move','merge','create_topic')$old$,$new$op NOT IN ('move','merge','create_topic','link')$new$);
 patched:=replace(patched,$old$(op='move' AND p_edits<>'{}')$old$,$new$(op IN ('move','link') AND p_edits<>'{}')$new$);
 patched:=replace(patched,$old$IF op='merge' THEN
     merged_text$old$,$new$
   IF op='link' THEN
     INSERT INTO studio.studio_knowledge_takeaway_links(location_id,from_id,to_id,relation,evidence_refs)
     VALUES(p_location,target,ids[2],a->>'relation',u.evidence_refs);
   ELSIF op='merge' THEN
     merged_text$new$);
 patched:=replace(patched,$old$studio.studio_knowledge_update_evidence(p_location,u.subject_id,u.evidence_refs)$old$,
   $new$studio.studio_knowledge_update_evidence(p_location,u.subject_id,CASE WHEN op='link' THEN '[]'::jsonb ELSE u.evidence_refs END)$new$);
 IF patched=def OR patched NOT LIKE '%INSERT INTO studio.studio_knowledge_takeaway_links%' THEN RAISE EXCEPTION 'Missing link apply'; END IF;
 EXECUTE patched;
END $migration$;

DO $migration$
DECLARE def text; patched text;
BEGIN
 def:=pg_get_functiondef('studio.studio_request_conversation_learning(text,text,text,uuid,uuid,uuid,text)'::regprocedure);
 patched:=replace(def,$old$terms jsonb; previous jsonb;$old$,$new$terms jsonb; previous jsonb; previous_matches jsonb;$new$);
 patched:=replace(patched,$old$SELECT target#>'{_watch,frontier,0}' INTO previous FROM studio.studio_knowledge_watches$old$,
   $new$SELECT target#>'{_watch,frontier,0}',target#>'{_watch,frontier,2}' INTO previous,previous_matches FROM studio.studio_knowledge_watches$new$);
 patched:=replace(patched,$old$jsonb_build_object('frontier',jsonb_build_array(coalesce(previous,'{}')))$old$,
   $new$jsonb_build_object('frontier',jsonb_build_array(coalesce(previous,'{}'),NULL,coalesce(previous_matches,'[]')))$new$);
 IF patched=def OR patched NOT LIKE '%previous_matches%frontier%previous_matches%' THEN RAISE EXCEPTION 'Missing topic thread checkpoint'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_knowledge_watch_companion_job(text,uuid,uuid,uuid,uuid,text)'::regprocedure);
 patched:=replace(def,$old$'conversationAgent',use_agent,$old$,$new$'conversationAgent',use_agent,
     'topicThreads',CASE WHEN use_agent AND w.target#>>'{_learning,kind}'='topic' THEN
       coalesce(w.target#>'{_watch,frontier,2}','[]') ELSE '[]'::jsonb END,$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing topic conversation reader envelope'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_record_knowledge_watch_check(text,uuid,uuid,uuid,text,text,text,jsonb)'::regprocedure);
 patched:=replace(def,$old$target=jsonb_set(target,'{_watch}',state),last_checked_at=clock_timestamp(),$old$,$new$
   target=jsonb_set(target,'{_watch}',state)||CASE WHEN source_type='agent_conversations' AND target ? '_conversationBaseline'
     AND NOT quick AND p_error IS NULL AND p_cursor IS DISTINCT FROM 'more'
     AND EXISTS (SELECT 1 FROM studio.studio_knowledge_agent_locations WHERE location_id=p_location) THEN
       jsonb_build_object('_conversationCheckedRelease',target->'_conversationRelease')
     ELSE '{}'::jsonb END,last_checked_at=clock_timestamp(),$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing watch release checkpoint'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_claim_due_knowledge_watches(integer)'::regprocedure);
 patched:=replace(def,$old$AND next_run_at<=clock_timestamp()$old$,$new$AND next_run_at<=clock_timestamp()
   AND (source_type<>'agent_conversations' OR NOT target ? '_conversationBaseline'
     OR target->>'_conversationCheckedRelease' IS DISTINCT FROM target->>'_conversationRelease'
     OR NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_agent_locations a WHERE a.location_id=studio_knowledge_watches.location_id))
 $new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing deploy-only watch guard'; END IF;
 EXECUTE patched;
END $migration$;

-- The collector has no model work. Wake it when the Mac's bounded collection or comparison settles,
-- while preserving the original watch token and the normal hosted claim/lease path.
CREATE FUNCTION studio.studio_wake_thread_agent_collector() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE watch_token text;
BEGIN
 IF NEW.kind='studio.knowledge_repository' THEN
   watch_token:=NEW.payload->>'token';
 ELSE
   SELECT payload->>'token' INTO watch_token FROM studio.studio_jobs WHERE location_id=NEW.location_id
     AND id=(NEW.payload->>'collectionId')::uuid AND kind='studio.knowledge_repository';
 END IF;
 UPDATE studio.studio_jobs SET run_after=least(run_after,clock_timestamp())
 WHERE location_id=NEW.location_id AND kind='studio.knowledge_watch' AND status='queued'
   AND idempotency_key='knowledge-watch:'||watch_token;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION studio.studio_wake_thread_agent_collector() FROM PUBLIC;
CREATE TRIGGER studio_wake_thread_agent_collector AFTER UPDATE OF status ON studio.studio_jobs
FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status
 AND NEW.status IN ('succeeded','failed','cancelled')
 AND ((NEW.kind='studio.knowledge_repository' AND NEW.payload @> '{"conversationAgent":true}')
   OR (NEW.kind='studio.knowledge_agent' AND NEW.payload ? 'collectionId')))
EXECUTE FUNCTION studio.studio_wake_thread_agent_collector();

DO $migration$
DECLARE def text; patched text;
BEGIN
 def:=pg_get_functiondef('studio.studio_request_conversation_learning(text,text,text,uuid,uuid,uuid,text)'::regprocedure);
 patched:=replace(def,$old$AND target#>>'{_learning,kind}'='thread' AND target#>>'{_learning,topicId}' IS NOT DISTINCT FROM p_topic::text$old$,$new$
     AND target#>>'{_learning,kind}'='thread'
     AND (target#>>'{_learning,topicId}' IS NOT DISTINCT FROM p_topic::text
       OR EXISTS (SELECT 1 FROM studio.studio_knowledge_agent_locations WHERE location_id=p_location))$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing per-thread learning positions'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_complete_knowledge_agent(studio.studio_jobs,studio.studio_knowledge_agent_intakes,jsonb)'::regprocedure);
 patched:=replace(def,$old$p_result-'capability'||jsonb_build_object('proposed',n,'skipReason',reasons)$old$,$new$
   p_result-'capability'||jsonb_build_object('proposed',n,'skipReason',reasons)||
     CASE WHEN j.payload ? 'sourceKind' THEN jsonb_build_object('readHead',rec.payload#>'{importEvidence,conversationReadHead}') ELSE '{}'::jsonb END$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing atomic conversation receipt'; END IF;
 EXECUTE patched;
END $migration$;

-- Finish the whole named thread before showing review cards. A later batch can replace
-- a provisional proposal after reading the subsequent conversation evidence.
ALTER TABLE studio.studio_knowledge_updates
 DROP CONSTRAINT studio_knowledge_updates_status_check,
 DROP CONSTRAINT studio_knowledge_updates_check2,
 ADD CONSTRAINT studio_knowledge_updates_status_check
 CHECK (status IN ('staged','superseded','proposed','applied','auto_applied','dismissed')),
 ADD CONSTRAINT studio_knowledge_updates_decision_check CHECK (
   (status IN ('staged','proposed') AND decided_by IS NULL AND decided_at IS NULL AND decision IS NULL)
   OR (status='superseded' AND decided_by IS NULL AND decided_at IS NOT NULL AND jsonb_typeof(decision)='object')
   OR (status IN ('applied','auto_applied','dismissed') AND decided_by IS NOT NULL AND decided_at IS NOT NULL AND jsonb_typeof(decision)='object')
 );
CREATE INDEX studio_knowledge_updates_staged_watch ON studio.studio_knowledge_updates(location_id,(pilot_change->>'watchId'))
 WHERE status='staged';

DO $migration$
DECLARE def text; patched text;
BEGIN
 def:=pg_get_functiondef('studio.studio_knowledge_agent_tool_before_duplicate_guard(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)'::regprocedure);
 patched:=replace(def,$old$'readHead',r.payload#>'{importEvidence,conversationReadHead}',$old$,$new$
     'readHead',r.payload#>'{importEvidence,conversationReadHead}',
     'earlierProposals',CASE WHEN offset_n=0 AND j.payload->>'sourceKind'='thread' THEN (
       SELECT coalesce(jsonb_agg(jsonb_build_object('id',u.id,'topicId',u.topic_id,'targetId',u.target_insight_id,
         'operation',u.pilot_change#>>'{input,operation}','text',left(u.proposed_statement,1200)) ORDER BY u.created_at,u.id),'[]')
       FROM studio.studio_knowledge_updates u WHERE u.location_id=j.location_id AND u.subject_id=subject
         AND u.status='staged' AND u.pilot_change->>'watchId'=j.payload->>'watchId'
     ) END,
 $new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing earlier conversation proposals'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_complete_knowledge_agent(studio.studio_jobs,studio.studio_knowledge_agent_intakes,jsonb)'::regprocedure);
 patched:=replace(def,$old$INSERT INTO studio.studio_knowledge_sources(location_id,id,payload,total_units,covered_units)$old$,$new$
 IF p_intake.final_request ? 'supersededProposalIds' THEN
   IF j.payload->>'sourceKind' IS DISTINCT FROM 'thread' OR EXISTS (
     SELECT 1 FROM jsonb_array_elements_text(p_intake.final_request->'supersededProposalIds') x(id)
     WHERE NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_updates u WHERE u.location_id=j.location_id
       AND u.subject_id=subject AND u.id=x.id::uuid AND u.status='staged' AND u.pilot_change->>'watchId'=j.payload->>'watchId')
   ) THEN RAISE EXCEPTION 'Earlier proposal unavailable' USING ERRCODE='KA001'; END IF;
   UPDATE studio.studio_knowledge_updates SET status='superseded',decided_at=clock_timestamp(),
     decision=jsonb_build_object('reason','Superseded by later conversation evidence.')
   WHERE location_id=j.location_id AND status='staged' AND pilot_change->>'watchId'=j.payload->>'watchId'
     AND id IN (SELECT value::uuid FROM jsonb_array_elements_text(p_intake.final_request->'supersededProposalIds'));
 END IF;
 INSERT INTO studio.studio_knowledge_sources(location_id,id,payload,total_units,covered_units)$new$);
 patched:=replace(patched,$old$produced_by_job_id,model,idempotency_key,pilot_change)$old$,
   $new$produced_by_job_id,model,idempotency_key,pilot_change,status)$new$);
 patched:=replace(patched,$old$j.id,p_result->>'model','knowledge-agent:'||claim_id,change-'evidence');$old$,$new$
     j.id,p_result->>'model','knowledge-agent:'||claim_id,
     (change-'evidence')||jsonb_strip_nulls(jsonb_build_object('watchId',j.payload->'watchId')),
     CASE WHEN j.payload->>'sourceKind'='thread' THEN 'staged' ELSE 'proposed' END);$new$);
 IF patched=def OR patched NOT LIKE '%supersededProposalIds%pilot_change,status%' THEN RAISE EXCEPTION 'Missing named thread staging'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_record_knowledge_watch_check(text,uuid,uuid,uuid,text,text,text,jsonb)'::regprocedure);
 patched:=replace(def,$old$-- A conversation backlog chains the next batch$old$,$new$
 IF w.target#>>'{_learning,kind}'='thread' AND p_error IS NULL AND p_cursor IS DISTINCT FROM 'more' THEN
   UPDATE studio.studio_knowledge_updates SET status='proposed'
   WHERE location_id=p_location AND subject_id=w.subject_id AND status='staged' AND pilot_change->>'watchId'=p_watch::text;
 END IF;
 -- A conversation backlog chains the next batch$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing named thread publication checkpoint'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_request_conversation_learning(text,text,text,uuid,uuid,uuid,text)'::regprocedure);
 patched:=replace(def,$old$AND target->>'repoPath'=source.target->>'repoPath' AND last_checked_at IS NOT NULL$old$,
   $new$AND target->>'repoPath'=source.target->>'repoPath' AND last_checked_at IS NOT NULL
     AND (last_error IS NULL OR NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_agent_locations WHERE location_id=p_location))$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing completed named thread checkpoint guard'; END IF;
 EXECUTE patched;
END $migration$;

-- An explicitly configured model always wins. The smaller model is only used for
-- a single takeaway on a route-aware Codex companion that advertises it.
DO $migration$
DECLARE def text; patched text;
BEGIN
 def:=pg_get_functiondef('studio.studio_admit_text_route_before_synthesis(text,text,text,uuid,jsonb,jsonb,text)'::regprocedure);
 patched:=replace(def,$old$coalesce(c->>'model',d.desired_config->>'textModel')$old$,$new$
 coalesce(c->>'model',d.desired_config->>'textModel',CASE WHEN p='codex'
   AND run.prompt_version='studio.knowledge-reading-levels.v3'
   AND run.snapshot#>>'{cascade,step}'='levels' AND run.snapshot->>'targetKind'='takeaway'
   AND d.report->>'knowledgeTakeawayModelVersion'='1'
   AND d.report#>'{codex,models}' ? 'gpt-6-luna' THEN 'gpt-6-luna' END)$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing takeaway model admission'; END IF;
 EXECUTE patched;
END $migration$;

DO $migration$
DECLARE def text; patched text;
BEGIN
 def:=pg_get_functiondef('studio.studio_knowledge_agent_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
 patched:=replace(def,$old$AND status='queued' AND run_after<=clock_timestamp()
       ORDER BY created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED$old$,$new$
         AND status='queued' AND run_after<=clock_timestamp()
         AND (NOT payload ? 'sourceKind' OR d.report->>'knowledgeAgentConversationVersion'='1')
       ORDER BY created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing conversation companion claim fence'; END IF;
 EXECUTE patched;
END $migration$;
