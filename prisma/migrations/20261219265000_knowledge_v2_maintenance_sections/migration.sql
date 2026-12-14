ALTER TABLE studio.studio_knowledge_maintenance_runs
 ADD COLUMN section_key text NOT NULL DEFAULT '';

CREATE INDEX studio_knowledge_maintenance_comparisons
 ON studio.studio_knowledge_maintenance_runs(location_id,subject_id,section_key,comparison_hash);

-- Keep a complete outline for small subjects. Otherwise compare up to 32 siblings
-- and include their parent path (up to eight nodes). Assign each topic's evidence
-- to one section so a sparse branch cannot hide later sections with evidence.
CREATE FUNCTION studio.studio_knowledge_maintenance_sections(
 p_location text,p_subject uuid,p_app text,p_actor text,p_member text,p_section text DEFAULT NULL
) RETURNS TABLE(section_key text, context jsonb)
LANGUAGE sql STABLE SET search_path='' AS $$
 WITH RECURSIVE tree AS MATERIALIZED (
   SELECT t.id,t.parent_id,t.depth,left(t.payload->>'name',120) AS name,t.structure_version,t.name_pinned,t.position_pinned,
     t.payload->>'created_at' AS created_at
   FROM studio.studio_knowledge_topics t
   WHERE (t.location_id,t.subject_id)=(p_location,p_subject) AND t.merged_into IS NULL
     AND studio.studio_knowledge_maintenance_shared(p_location,p_subject)
 ), size AS (
   SELECT count(*) AS total FROM tree
 ), batches AS (
   SELECT t.id,t.parent_id,t.depth,(row_number() OVER (PARTITION BY t.parent_id ORDER BY t.created_at NULLS FIRST,t.id)-1)/32 AS batch
   FROM tree t WHERE t.parent_id IS NOT NULL AND (SELECT total FROM size)>40
 ), members AS MATERIALIZED (
   SELECT (b.depth-1)||'/'||b.parent_id||'/'||b.batch AS key,b.id,b.parent_id AS anchor
   FROM batches b
   UNION ALL
   SELECT '0/'||p_subject||'/0',p_subject,p_subject WHERE (SELECT total FROM size)>40
   UNION ALL
   SELECT '',t.id,NULL FROM tree t WHERE (SELECT total FROM size) BETWEEN 2 AND 40
 ), selected AS MATERIALIZED (
   SELECT * FROM members m WHERE p_section IS NULL OR m.key=p_section
 ), paths(key,id) AS (
   SELECT DISTINCT m.key,m.anchor FROM selected m WHERE m.anchor IS NOT NULL
   UNION
   SELECT p.key,t.parent_id FROM paths p JOIN tree t ON t.id=p.id WHERE t.parent_id IS NOT NULL
 ), outline AS MATERIALIZED (
   SELECT m.key,m.id FROM selected m
   UNION
   SELECT p.key,p.id FROM paths p
 ), facts AS MATERIALIZED (
   SELECT m.key,f.id,f.topic_id,f.version,left(f.statement,200) AS statement,e.evidence_id,left(e.quote,240) AS quote,
     row_number() OVER (PARTITION BY m.key,f.topic_id ORDER BY f.version DESC,f.id) AS position
   FROM studio.studio_knowledge_current_facts f
   JOIN selected m ON m.id=f.topic_id
   JOIN LATERAL (
     SELECT e.evidence_id,e.quote FROM studio.studio_knowledge_research_evidence e
     WHERE (e.location_id,e.statement_id,e.version)=(f.location_id,f.id,f.version) AND NOT e.unverified_by_code
       AND NOT studio.studio_knowledge_erasure_fenced(e.location_id,'citation',e.statement_id||'/'||e.version||'/'||e.evidence_id)
     ORDER BY e.evidence_id LIMIT 1
   ) e ON true
   WHERE (f.location_id,f.subject_id)=(p_location,p_subject)
 ), sampled AS (
   SELECT f.*,row_number() OVER (PARTITION BY f.key ORDER BY f.position,f.topic_id) AS slot
   FROM facts f WHERE f.position<=4
 ), evidence AS (
   SELECT f.key,jsonb_agg(jsonb_build_object('id',f.id,'topicId',f.topic_id,'revision',f.version,
     'text',f.statement,'evidenceId',f.evidence_id,'quote',f.quote) ORDER BY f.topic_id,f.position) AS items
   FROM sampled f WHERE f.slot<=48 GROUP BY f.key
 ), prefs AS (
   SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'version',r.version,'text',r.instruction) ORDER BY r.id),'[]') AS items
   FROM studio.studio_knowledge_editorial_rules r
   WHERE (r.location_id,r.subject_id,r.member_id)=(p_location,p_subject,p_member)
     AND studio.studio_knowledge_editorial_available(r,p_app,p_actor)
 ), state AS (
   SELECT o.key,md5(string_agg(jsonb_build_array(s.id,s.topic_id,s.head_revision,s.placement_version,s.status,
     s.superseded_by,studio.studio_knowledge_effective_revision(s),f.evidence_id)::text,',' ORDER BY s.id)) AS digest
   FROM studio.studio_knowledge_statements s
   JOIN (SELECT m.key,m.id FROM selected m WHERE m.key<>''
     UNION ALL SELECT '',NULL WHERE EXISTS (SELECT FROM selected m WHERE m.key='')) o
     ON (o.id=s.topic_id OR o.key='')
   LEFT JOIN facts f ON (f.key,f.id)=(o.key,s.id)
   WHERE (s.location_id,s.subject_id)=(p_location,p_subject)
   GROUP BY o.key
 ), topic_lists AS (
   SELECT o.key,jsonb_agg(jsonb_build_object('id',t.id,'parentId',t.parent_id,'name',t.name,'version',t.structure_version,
     'namePinned',t.name_pinned,'positionPinned',t.position_pinned) ORDER BY t.id) AS items
   FROM outline o JOIN tree t ON t.id=o.id GROUP BY o.key
 ), incomplete AS (
   SELECT m.key,jsonb_agg(m.id ORDER BY m.id) AS ids
   FROM selected m
   WHERE m.key<>'' AND EXISTS (SELECT FROM tree t WHERE t.parent_id=m.id
     AND NOT EXISTS (SELECT FROM outline o WHERE (o.key,o.id)=(m.key,t.id)))
   GROUP BY m.key
 )
 SELECT e.key,jsonb_build_object('outline',l.items,'facts',e.items,'editorial',(SELECT items FROM prefs),
   'mode',CASE WHEN studio.studio_knowledge_resolve_learning_mode(p_location,p_subject,'{}')->>'mode'='ask'
     THEN 'ask' ELSE studio.studio_knowledge_resolve_learning_mode(p_location,p_subject,
       ARRAY(SELECT s.id FROM studio.studio_knowledge_subject_sources s WHERE (s.location_id,s.subject_id)=(p_location,p_subject)
         AND s.retired_at IS NULL))->>'mode' END,
   'state',state.digest)
   || CASE WHEN e.key='' THEN '{}'::jsonb ELSE
     jsonb_build_object('section',jsonb_build_object('incompleteBranches',coalesce(incomplete.ids,'[]'))) END
 FROM evidence e JOIN topic_lists l USING (key) JOIN state USING (key)
 LEFT JOIN incomplete USING (key)
$$;

CREATE FUNCTION studio.studio_knowledge_maintenance_sections_status(
 p_location text,p_subject uuid,p_app text,p_actor text,p_member text
) RETURNS TABLE(section_key text,context jsonb,digest text,compared boolean,last_attempt timestamptz)
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT s.section_key,s.context,h.digest,coalesce(r.compared,false),r.last_attempt
 FROM studio.studio_knowledge_maintenance_sections(p_location,p_subject,p_app,p_actor,p_member) s
 CROSS JOIN LATERAL (SELECT studio.studio_knowledge_maintenance_hash(s.context) AS digest) h
 CROSS JOIN LATERAL (
   SELECT bool_or(r.outcome IN ('unchanged','applied','dismissed')) AS compared,max(r.created_at) AS last_attempt
   FROM studio.studio_knowledge_maintenance_runs r
   WHERE (r.location_id,r.subject_id,r.section_key,r.comparison_hash)=(p_location,p_subject,s.section_key,h.digest)
 ) r
$$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_maintenance_context(p_location text,p_subject uuid,p_app text,p_actor text,p_member text)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT s.context FROM studio.studio_knowledge_maintenance_sections_status(p_location,p_subject,p_app,p_actor,p_member) s
 ORDER BY s.compared,s.last_attempt NULLS FIRST,s.section_key LIMIT 1
$$;

CREATE FUNCTION studio.studio_knowledge_maintenance_run_context(r studio.studio_knowledge_maintenance_runs)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT s.context
 FROM studio.studio_knowledge_maintenance_sections(r.location_id,r.subject_id,r.app,r.actor,r.member_id,r.section_key) s
$$;

-- A sibling outside a section can take the proposed name. Check the same
-- impact token used by Structure History before showing or approving a proposal.
CREATE FUNCTION studio.studio_knowledge_maintenance_pending_plan(r studio.studio_knowledge_maintenance_runs)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE plan jsonb;
BEGIN
 IF NOT studio.studio_knowledge_maintenance_authority(r)
   OR r.comparison_hash IS DISTINCT FROM
      studio.studio_knowledge_maintenance_hash(studio.studio_knowledge_maintenance_run_context(r))
 THEN RETURN NULL; END IF;
 plan:=studio.studio_knowledge_structure_plan(r.location_id,r.subject_id,r.proposal->'change');
 RETURN CASE WHEN plan->>'token'=r.preview_token THEN plan END;
EXCEPTION WHEN unique_violation OR invalid_parameter_value OR no_data_found OR serialization_failure
 OR SQLSTATE 'KST02' THEN RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION
 studio.studio_knowledge_maintenance_sections(text,uuid,text,text,text,text),
 studio.studio_knowledge_maintenance_sections_status(text,uuid,text,text,text),
 studio.studio_knowledge_maintenance_run_context(studio.studio_knowledge_maintenance_runs),
 studio.studio_knowledge_maintenance_pending_plan(studio.studio_knowledge_maintenance_runs)
FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_maintenance_changed(p_location text,p_subject uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 -- Once partial maintenance starts, let scheduling finish the remaining sections.
 SELECT EXISTS (SELECT FROM studio.studio_knowledge_maintenance_runs r
   WHERE (r.location_id,r.subject_id)=(p_location,p_subject) AND r.section_key<>''
     AND EXISTS (SELECT FROM studio.studio_knowledge_topics t
       WHERE (t.location_id,t.subject_id)=(p_location,p_subject) AND t.merged_into IS NULL OFFSET 40))
 OR EXISTS (
   SELECT FROM studio.studio_knowledge_changes c
   WHERE (c.location_id,c.subject_id)=(p_location,p_subject) AND c.status='applied' AND c.kind IN ('add','revise','merge','undo')
     AND c.decided_at>coalesce((SELECT max(r.created_at) FROM studio.studio_knowledge_maintenance_runs r
       WHERE (r.location_id,r.subject_id)=(p_location,p_subject)),'-infinity')
   LIMIT 1 OFFSET 3
 )
$$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_maintenance_candidates(p_limit integer)
RETURNS TABLE(location_id text,subject_id uuid,app text,actor text,work text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT r.location_id,r.subject_id,r.app,r.actor,'summaries'
 FROM studio.studio_knowledge_maintenance_refresh_candidates(least(greatest(p_limit,0),12)) r
 UNION ALL
 SELECT f.location_id,f.subject_id,f.app,f.actor,'facts'
 FROM studio.studio_knowledge_maintenance_source_candidates(least(greatest(p_limit,0),12)) f
 UNION ALL
 SELECT * FROM (
   SELECT t.location_id,t.id,a.app,a.actor,'outline'
   FROM studio.studio_knowledge_topics t
   JOIN studio.studio_knowledge_agent_locations enabled ON enabled.location_id=t.location_id
   CROSS JOIN LATERAL studio.studio_knowledge_synthesis_authorizer(t.location_id,t.id) a
   JOIN studio.studio_knowledge_subscription_optins o ON (o.location_id,o.app,o.clerk_user_id)=(t.location_id,a.app,a.actor)
   JOIN studio.studio_location_members m ON (m.location_id,m.location_app,m.clerk_user_id)=(t.location_id,a.app,a.actor)
   WHERE t.id=t.subject_id AND o.revoked_at IS NULL AND o.membership_id=m.id AND m.role IN ('owner','admin')
     AND studio.studio_knowledge_is_decision_maker(t.location_id,a.app,a.actor)
     AND studio.studio_knowledge_maintenance_changed(t.location_id,t.id)
     AND studio.studio_knowledge_maintenance_shared(t.location_id,t.id)
     AND NOT EXISTS (
       SELECT FROM studio.studio_knowledge_maintenance_runs r JOIN studio.studio_jobs j ON j.id=r.job_id
       WHERE (r.location_id,r.subject_id)=(t.location_id,t.id)
         AND (j.status IN ('queued','running') OR r.outcome='pending' AND studio.studio_knowledge_maintenance_pending_plan(r) IS NOT NULL
         OR r.created_at>statement_timestamp()-interval '1 day'))
     AND studio.studio_pick_knowledge_agent_device(t.location_id,a.app,a.actor,'knowledgeMaintenanceVersion',ARRAY['1']) IS NOT NULL
     AND EXISTS (SELECT FROM studio.studio_knowledge_maintenance_sections_status(t.location_id,t.id,a.app,a.actor,m.id) s
       WHERE s.last_attempt IS NULL)
   ORDER BY t.location_id,t.id LIMIT least(greatest(p_limit,0),12)
 ) structural
$$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_subject_maintenance(
 p_location text,p_app text,p_user text,p_subject uuid,p_request uuid,p_action text,p_run uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE member text; member_role text; decision_at timestamptz; consent timestamptz;
 section text; digest text; compared boolean; coverage jsonb; command jsonb; result jsonb; r studio.studio_knowledge_maintenance_runs;
 job studio.studio_jobs; device uuid; checks int:=0; dirty uuid[]; run_outcome text; plan jsonb;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
 SELECT m.id,m.role INTO STRICT member,member_role FROM studio.studio_location_members m
 WHERE (m.location_id,m.location_app,m.clerk_user_id)=(p_location,p_app,p_user);
 IF NOT studio.studio_knowledge_v2_reader_enabled() OR NOT EXISTS (
   SELECT FROM studio.studio_knowledge_topics WHERE (location_id,subject_id,id)=(p_location,p_subject,p_subject))
 THEN RAISE EXCEPTION 'Subject unavailable' USING ERRCODE='P0002'; END IF;

 IF p_action='read' THEN
   SELECT run.* INTO r FROM studio.studio_knowledge_maintenance_runs run
   WHERE (run.location_id,run.subject_id)=(p_location,p_subject) ORDER BY run.created_at DESC,run.job_id DESC LIMIT 1;
   SELECT * INTO job FROM studio.studio_jobs WHERE id=r.job_id;
   IF r.outcome='pending' THEN
     plan:=studio.studio_knowledge_maintenance_pending_plan(r);
     IF plan IS NULL THEN r.outcome:='stale'; END IF;
   END IF;
   IF EXISTS (SELECT FROM studio.studio_knowledge_topics t
     WHERE (t.location_id,t.subject_id)=(p_location,p_subject) AND t.merged_into IS NULL OFFSET 40) THEN
     SELECT jsonb_build_object('compared',count(*) FILTER (WHERE s.compared),'eligible',count(*))
     INTO coverage
     FROM studio.studio_knowledge_maintenance_sections_status(p_location,p_subject,p_app,p_user,member) s
     WHERE s.section_key<>''
     HAVING count(*)>0;
   END IF;
   RETURN jsonb_build_object('coverage',coverage,'runId',r.job_id,'state',coalesce(r.outcome,job.status),
     'proposal',CASE WHEN plan IS NOT NULL THEN r.proposal END,'pinApproval',r.pin_approval,
     'topicName',plan->>'topicName','destinationName',plan->>'destinationName',
     'canDecide',studio.studio_knowledge_is_decision_maker(p_location,p_app,p_user),
     'due',coalesce((
       SELECT jsonb_agg(jsonb_build_object('id',d.statement_id,'revision',d.revision,'text',left(f.statement,180),
         'topicId',d.topic_id,'evidenceId',ev.evidence_id,'watch',watch.id,'checked',watch.last_checked_at>=d.refresh_after AND watch.last_error IS NULL,
         'checking',EXISTS (SELECT FROM studio.studio_knowledge_maintenance_checks c JOIN studio.studio_jobs j ON j.id=c.job_id
           WHERE (c.location_id,c.statement_id,c.revision,c.watch_id)=(p_location,d.statement_id,d.revision,watch.id)
             AND j.status IN ('queued','running'))) ORDER BY d.refresh_after,d.statement_id)
       FROM studio.studio_knowledge_maintenance_due(p_location,p_subject,statement_timestamp(),40) d
       JOIN studio.studio_knowledge_current_facts f ON (f.location_id,f.id,f.version)=(p_location,d.statement_id,d.revision)
       LEFT JOIN LATERAL (SELECT e.evidence_id FROM studio.studio_knowledge_research_evidence e
         WHERE (e.location_id,e.statement_id,e.version)=(p_location,d.statement_id,d.revision) ORDER BY e.evidence_id LIMIT 1) ev ON true
       LEFT JOIN LATERAL (SELECT w.id,w.last_checked_at,w.last_error
         FROM studio.studio_knowledge_maintenance_watch(p_location,p_subject,d.statement_id,d.revision) w
         ORDER BY w.last_checked_at DESC NULLS LAST,w.id LIMIT 1) watch ON true
       WHERE studio.studio_knowledge_research_topic_visible(p_location,d.topic_id)
         AND f.payload->>'visibility' IS DISTINCT FROM 'private' AND f.payload->>'visibility' IS DISTINCT FROM 'restricted'
     ),'[]'));
 END IF;

 IF p_action IS NULL OR p_action NOT IN ('start','schedule','summaries','facts','approve','dismiss') OR p_request IS NULL
 THEN RAISE EXCEPTION 'Invalid maintenance action' USING ERRCODE='22023'; END IF;
 IF p_action NOT IN ('summaries','facts') AND member_role<>'owner' THEN
   SELECT d.designated_at INTO decision_at FROM studio.studio_knowledge_decision_makers d
   WHERE (d.location_id,d.app,d.clerk_user_id)=(p_location,p_app,p_user) AND d.revoked_at IS NULL FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'A Knowledge decision-maker is required' USING ERRCODE='42501'; END IF;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0));
 command:=jsonb_build_object('action','maintenance.'||p_action,'app',p_app,'actor',p_user,'subject',p_subject,'run',p_run);
 result:=studio.studio_knowledge_request_replay(p_location,p_request,command);
 IF result IS NOT NULL THEN RETURN result; END IF;

 IF p_action IN ('approve','dismiss') THEN
   SELECT * INTO r FROM studio.studio_knowledge_maintenance_runs
   WHERE (location_id,subject_id,job_id)=(p_location,p_subject,p_run) AND studio_knowledge_maintenance_runs.outcome='pending' FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'This proposal is no longer pending' USING ERRCODE='40001'; END IF;
   run_outcome:=CASE WHEN p_action='dismiss' THEN 'dismissed'
     WHEN NOT studio.studio_lock_knowledge_maintenance_authority(r)
       OR studio.studio_knowledge_maintenance_pending_plan(r) IS NULL THEN 'stale'
     ELSE 'applied' END;
   IF run_outcome='applied' THEN
     PERFORM studio.studio_knowledge_structure_write(p_location,p_app,p_user,r.job_id,p_subject,r.proposal->'change',r.preview_token,
       jsonb_build_object('action','maintenance.approved','actor',p_user,'app',p_app,'run',r.job_id));
   END IF;
   UPDATE studio.studio_knowledge_maintenance_runs SET outcome=run_outcome,
     history_id=CASE WHEN run_outcome='applied' THEN r.job_id END,decided_at=clock_timestamp()
   WHERE job_id=r.job_id;
   result:=jsonb_build_object('outcome',run_outcome);
 ELSE
   IF p_action='schedule' THEN
     SELECT opted_in_at INTO consent FROM studio.studio_knowledge_subscription_optins
     WHERE (location_id,app,clerk_user_id,membership_id)=(p_location,p_app,p_user,member) AND revoked_at IS NULL FOR SHARE;
     IF consent IS NULL OR NOT studio.studio_knowledge_maintenance_changed(p_location,p_subject)
       OR EXISTS (SELECT FROM studio.studio_knowledge_maintenance_runs
         WHERE (location_id,subject_id)=(p_location,p_subject) AND created_at>statement_timestamp()-interval '1 day')
     THEN RETURN '{"outcome":"unchanged"}'; END IF;
   END IF;

   IF studio.studio_knowledge_maintenance_shared(p_location,p_subject) THEN
     dirty:=ARRAY(SELECT topic_id FROM studio.studio_knowledge_due_effective_overviews(p_location,p_app,p_user,p_subject,12));
     IF cardinality(dirty)>0 THEN PERFORM studio.studio_knowledge_mark_affected(p_location,'{}',dirty); END IF;
     IF p_action<>'summaries' THEN checks:=studio.studio_knowledge_maintenance_recheck(p_location,p_app,p_user,p_subject,statement_timestamp()); END IF;
   END IF;
   IF p_action IN ('summaries','facts') THEN
     RETURN jsonb_build_object('outcome','refreshed','checks',checks,'summaries',coalesce(cardinality(dirty),0));
   END IF;

   SELECT run.* INTO r FROM studio.studio_knowledge_maintenance_runs run JOIN studio.studio_jobs j ON j.id=run.job_id
   WHERE (run.location_id,run.subject_id)=(p_location,p_subject)
     AND (j.status IN ('queued','running') OR run.outcome='pending')
   ORDER BY run.created_at DESC LIMIT 1 FOR UPDATE OF run;
   IF FOUND AND r.outcome='pending' AND studio.studio_knowledge_maintenance_pending_plan(r) IS NULL THEN
     UPDATE studio.studio_knowledge_maintenance_runs SET outcome='stale',decided_at=clock_timestamp() WHERE job_id=r.job_id;
     r.job_id:=NULL;
   ELSIF FOUND AND r.outcome IS NULL AND (NOT studio.studio_knowledge_maintenance_authority(r)
      OR NOT EXISTS (SELECT FROM studio.studio_jobs j JOIN studio.studio_devices d ON d.id=j.device_id
        WHERE j.id=r.job_id AND d.revoked_at IS NULL)) THEN
     UPDATE studio.studio_jobs SET status='cancelled',last_error_code='knowledge_maintenance_authority_changed',
       finished_at=clock_timestamp(),updated_at=clock_timestamp(),lease_owner=NULL,lease_token=NULL,lease_expires_at=NULL
     WHERE id=r.job_id AND status IN ('queued','running');
     UPDATE studio.studio_knowledge_maintenance_runs SET outcome='stale',decided_at=clock_timestamp() WHERE job_id=r.job_id;
     r.job_id:=NULL;
   END IF;
   IF r.job_id IS NULL THEN
     SELECT s.section_key,s.digest,s.compared INTO section,digest,compared
     FROM studio.studio_knowledge_maintenance_sections_status(p_location,p_subject,p_app,p_user,member) s
     WHERE p_action='start' OR s.last_attempt IS NULL
     ORDER BY s.compared,s.last_attempt NULLS FIRST,s.section_key LIMIT 1;
   END IF;
   IF r.job_id IS NOT NULL THEN
     run_outcome:='busy';
   ELSIF compared THEN
     run_outcome:='unchanged';
   ELSIF digest IS NULL THEN
     run_outcome:=CASE
       WHEN NOT studio.studio_knowledge_maintenance_shared(p_location,p_subject) THEN 'manual_only'
       WHEN p_action='schedule' THEN 'unchanged'
       ELSE 'insufficient_context' END;
   ELSE
     IF EXISTS (SELECT FROM studio.studio_knowledge_agent_locations WHERE location_id=p_location) THEN
       device:=studio.studio_pick_knowledge_agent_device(p_location,p_app,p_user,'knowledgeMaintenanceVersion',ARRAY['1']);
       IF device IS NULL AND p_action='start' THEN
         SELECT d.id INTO device FROM studio.studio_devices d
         WHERE (d.location_id,d.app,d.created_by)=(p_location,p_app,p_user) AND d.revoked_at IS NULL
           AND 'studio.text_run'=ANY(d.allowed_kinds) AND d.report->>'knowledgeMaintenanceVersion'='1'
         ORDER BY d.seen_at DESC NULLS LAST,d.id LIMIT 1;
       END IF;
     END IF;
     IF device IS NOT NULL THEN
       job:=studio.studio_enqueue_job(p_location,'studio.knowledge_agent',jsonb_build_object(
         'subjectId',p_subject,'topicId',p_subject,'maintenanceVersion',1,'promptVersion','studio.knowledge-agent.v1'),
         'knowledge-maintenance:'||p_request,p_user,2);
       UPDATE studio.studio_jobs SET execution_target='device',device_id=device,
         knowledge_ms_left=240000,knowledge_tokens_left=120000 WHERE id=job.id;
       INSERT INTO studio.studio_knowledge_maintenance_runs(location_id,subject_id,job_id,app,actor,member_id,member_role,decision_at,consent_at,comparison_hash,section_key)
       VALUES(p_location,p_subject,job.id,p_app,p_user,member,member_role,decision_at,consent,digest,section);
       run_outcome:='queued';
     ELSE run_outcome:='device_unavailable'; END IF;
   END IF;
   result:=jsonb_build_object('outcome',run_outcome,'jobId',job.id,'checks',checks,'summaries',coalesce(cardinality(dirty),0));
 END IF;
 IF p_action<>'schedule' OR run_outcome='queued' THEN
   INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result) VALUES(p_location,p_request,command,result);
 END IF;
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_maintenance_read(j studio.studio_jobs)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE r studio.studio_knowledge_maintenance_runs; context jsonb;
BEGIN
 SELECT * INTO STRICT r FROM studio.studio_knowledge_maintenance_runs WHERE job_id=j.id FOR UPDATE;
 IF NOT studio.studio_lock_knowledge_maintenance_authority(r) THEN
   RAISE EXCEPTION 'Maintenance authorization changed' USING ERRCODE='KA008';
 END IF;
 context:=studio.studio_knowledge_maintenance_run_context(r);
 IF studio.studio_knowledge_maintenance_hash(context) IS DISTINCT FROM r.comparison_hash
 THEN RAISE EXCEPTION 'The comparison context changed' USING ERRCODE='KA002'; END IF;
 UPDATE studio.studio_knowledge_maintenance_runs SET read_lease=j.lease_token WHERE job_id=j.id;
 RETURN context-ARRAY['state','mode'];
END $$;

CREATE OR REPLACE FUNCTION studio.studio_finish_knowledge_maintenance(j studio.studio_jobs,p_result jsonb)
RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
DECLARE r studio.studio_knowledge_maintenance_runs; context jsonb; plan jsonb; reference jsonb;
 comparison jsonb:=p_result->'maintenance'; change jsonb; op text; topic uuid; dest uuid; ids uuid[];
 refs jsonb; facts jsonb; src_support boolean; dest_support boolean; covered boolean; pinned boolean:=false;
 state text:='unchanged';
BEGIN
 SELECT * INTO STRICT r FROM studio.studio_knowledge_maintenance_runs WHERE job_id=j.id FOR UPDATE;
 IF NOT studio.studio_lock_knowledge_maintenance_authority(r) OR r.read_lease IS DISTINCT FROM j.lease_token
   OR NOT EXISTS (SELECT FROM jsonb_array_elements(j.route->'candidates') c
     WHERE c->>'kind'='device_'||(p_result->>'provider') AND coalesce(c->>'model','native-default')=p_result->>'model')
   OR NOT EXISTS (SELECT FROM studio.studio_knowledge_run_usage u WHERE (u.location_id,u.job_id,u.lease_token)=(j.location_id,j.id,j.lease_token))
 THEN RAISE EXCEPTION 'Maintenance authorization or budget changed' USING ERRCODE='KA008'; END IF;
 PERFORM studio.studio_finish_knowledge_usage(j,p_result);
 context:=studio.studio_knowledge_maintenance_run_context(r);
 IF studio.studio_knowledge_maintenance_hash(context) IS DISTINCT FROM r.comparison_hash THEN
   state:='stale';
 ELSIF jsonb_typeof(comparison) IS DISTINCT FROM 'object' OR NOT comparison ? 'proposal' THEN
   RAISE EXCEPTION 'A comparison result is required' USING ERRCODE='KA004';
 ELSIF comparison->'proposal'<>'null'::jsonb THEN
   comparison:=comparison->'proposal';
   change:=comparison->'change';
   refs:=comparison->'evidence';
   facts:=context->'facts';
   op:=change->>'operation';
   topic:=(change->>'topicId')::uuid;
   dest:=(change->>'destinationId')::uuid;
   IF op IS NULL OR op NOT IN ('rename','split','move','merge') OR char_length(btrim(coalesce(change->>'reason',''))) NOT BETWEEN 10 AND 500
     OR change->>'reason' ~ '[[:cntrl:]]' OR jsonb_typeof(refs) IS DISTINCT FROM 'array'
     OR jsonb_array_length(refs) NOT BETWEEN 1 AND 8
     OR NOT context->'outline' @> jsonb_build_array(jsonb_build_object('id',topic))
     OR (op IN ('move','merge') AND NOT context->'outline' @> jsonb_build_array(jsonb_build_object('id',dest)))
   THEN RAISE EXCEPTION 'Invalid maintenance proposal' USING ERRCODE='KA004'; END IF;
   FOR reference IN SELECT value FROM jsonb_array_elements(refs) LOOP
     IF jsonb_typeof(reference) IS DISTINCT FROM 'object'
       OR reference-ARRAY['id','revision','evidenceId']<>'{}'::jsonb OR NOT (reference ?& ARRAY['id','revision','evidenceId'])
       OR NOT facts @> jsonb_build_array(reference)
     THEN RAISE EXCEPTION 'Use only saved evidence from this comparison' USING ERRCODE='KA003'; END IF;
   END LOOP;
   SELECT bool_or(f->>'topicId'=topic::text),bool_or(f->>'topicId'=dest::text) INTO src_support,dest_support
   FROM jsonb_array_elements(facts) f WHERE EXISTS (SELECT FROM jsonb_array_elements(refs) e WHERE f @> e);
   IF src_support IS DISTINCT FROM true OR op='merge' AND dest_support IS DISTINCT FROM true
     OR op='move' AND dest<>r.subject_id AND dest_support IS DISTINCT FROM true
   THEN RAISE EXCEPTION 'Compare the evidence for both topics' USING ERRCODE='KA003'; END IF;
   IF op='split' THEN
     ids:=ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(change->'statementIds'));
     IF cardinality(ids) NOT BETWEEN 1 AND 24 OR EXISTS (SELECT FROM unnest(ids) id
       WHERE NOT facts @> jsonb_build_array(jsonb_build_object('id',id,'topicId',topic)))
       OR NOT EXISTS (SELECT FROM jsonb_array_elements(facts) f WHERE f->>'topicId'=topic::text AND NOT (f->>'id')::uuid=ANY(ids))
       OR NOT EXISTS (SELECT FROM jsonb_array_elements(refs) e WHERE (e->>'id')::uuid=ANY(ids))
       OR NOT EXISTS (SELECT FROM jsonb_array_elements(refs) e JOIN jsonb_array_elements(facts) f ON f @> e
         WHERE f->>'topicId'=topic::text AND NOT (f->>'id')::uuid=ANY(ids))
     THEN RAISE EXCEPTION 'Compare evidence for both parts of the split' USING ERRCODE='KA003'; END IF;
   END IF;
   IF op='rename' AND EXISTS (SELECT FROM jsonb_array_elements(context->'outline') t
     WHERE t->>'id'=topic::text AND t->>'name'=btrim(change->>'name'))
     OR op='move' AND EXISTS (SELECT FROM jsonb_array_elements(context->'outline') t
       WHERE t->>'id'=topic::text AND t->>'parentId'=dest::text)
   THEN RAISE EXCEPTION 'The outline already matches this proposal' USING ERRCODE='KA004'; END IF;
   plan:=studio.studio_knowledge_structure_plan(r.location_id,r.subject_id,change);
   IF context ? 'section' AND EXISTS (
     SELECT FROM jsonb_array_elements_text(plan->'branch') node
     WHERE NOT context->'outline' @> jsonb_build_array(jsonb_build_object('id',node.value))
   ) THEN RAISE EXCEPTION 'The proposal would change topics outside this section' USING ERRCODE='KA004'; END IF;
   pinned:=(plan->>'blocked')::boolean;
   -- Require review when a structural change would also affect Statements
   -- outside the evidence sample. Pins always require explicit approval.
   SELECT NOT EXISTS (SELECT FROM studio.studio_knowledge_statements s
     WHERE (s.location_id,s.subject_id)=(r.location_id,r.subject_id) AND s.status='approved' AND s.superseded_by IS NULL
       AND (s.topic_id=topic OR op IN ('move','merge') AND (plan->'branch' ? s.topic_id::text OR s.topic_id=dest))
       AND NOT facts @> jsonb_build_array(jsonb_build_object('id',s.id,'topicId',s.topic_id))
   ) INTO covered;
   IF NOT context ? 'section' AND NOT pinned AND covered AND context->>'mode'='auto' THEN
     PERFORM studio.studio_apply_knowledge_structure(r.location_id,r.app,r.actor,j.id,r.subject_id,change,plan->>'token');
     state:='applied';
   ELSE state:='pending'; END IF;
 END IF;
 IF NOT studio.studio_complete_job(j.id,j.lease_owner,j.lease_token,
   (p_result-ARRAY['capability','maintenance'])||jsonb_build_object('maintenanceOutcome',state))
 THEN RAISE EXCEPTION 'Maintenance lease expired' USING ERRCODE='KA008'; END IF;
 UPDATE studio.studio_knowledge_maintenance_runs
 SET outcome=state,proposal=CASE WHEN state IN ('pending','applied') THEN comparison END,
   preview_token=plan->>'token',pin_approval=pinned,history_id=CASE WHEN state='applied' THEN j.id END,
   decided_at=CASE WHEN state<>'pending' THEN clock_timestamp() END
 WHERE job_id=j.id;
 RETURN true;
END $$;
