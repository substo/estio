-- A current-time check can include undated revisions. Explicit historical readers
-- keep their existing rule for undated evidence.
CREATE FUNCTION studio.studio_knowledge_effective_revision_on(s studio.studio_knowledge_statements,p_day date,p_include_undated boolean)
RETURNS bigint LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT candidate.revision_no
 FROM LATERAL (
   SELECT r.revision_no,m.effective_until
   FROM studio.studio_knowledge_statement_revisions r
   CROSS JOIN LATERAL studio.studio_knowledge_revision_effect(s.location_id,s.id,r.revision_no) m
   WHERE (r.location_id,r.statement_id)=(s.location_id,s.id) AND r.original_status='approved'
     AND s.status='approved' AND s.superseded_by IS NULL
     AND (m.effective_from<=p_day OR m.effective_from IS NULL AND p_include_undated)
     AND NOT EXISTS (SELECT FROM studio.studio_knowledge_change_effects e
       JOIN studio.studio_knowledge_changes c ON (c.location_id,c.id)=(e.location_id,e.change_id)
       WHERE (e.location_id,e.statement_id,e.new_revision)=(s.location_id,s.id,r.revision_no)
         AND c.undone_by_change_id IS NOT NULL)
   ORDER BY r.revision_no DESC LIMIT 1
 ) candidate
 WHERE (candidate.effective_until IS NULL OR candidate.effective_until>p_day)
   AND NOT studio.studio_knowledge_erasure_fenced(s.location_id,'revision',s.id||'/'||candidate.revision_no)
$$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_effective_revision(s studio.studio_knowledge_statements,p_day date DEFAULT NULL)
RETURNS bigint LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT studio.studio_knowledge_effective_revision_on(s,coalesce(p_day,(statement_timestamp() AT TIME ZONE 'UTC')::date),p_day IS NULL)
$$;

CREATE FUNCTION studio.studio_knowledge_maintenance_due(p_location text,p_subject uuid,p_now timestamptz,p_limit integer)
RETURNS TABLE(statement_id uuid,revision bigint,stored_head bigint,topic_id uuid,refresh_after timestamptz)
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT s.id,v.revision,s.head_revision,s.topic_id,m.refresh_after
 FROM studio.studio_knowledge_statements s
 CROSS JOIN LATERAL (SELECT studio.studio_knowledge_effective_revision_on(s,(p_now AT TIME ZONE 'UTC')::date,true) AS revision) v
 CROSS JOIN LATERAL studio.studio_knowledge_revision_effect(s.location_id,s.id,v.revision) m
 WHERE (s.location_id,s.subject_id)=(p_location,p_subject) AND v.revision IS NOT NULL AND m.refresh_after<=p_now
   AND studio.studio_knowledge_code_revision_current(s.location_id,s.id,v.revision)
 ORDER BY m.refresh_after,s.id LIMIT p_limit
$$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_due_facts(p_location text,p_app text,p_user text,p_subject uuid,p_now timestamptz,p_limit integer DEFAULT 40)
RETURNS TABLE(statement_id uuid,revision bigint,topic_id uuid,refresh_after timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
 RETURN QUERY SELECT d.statement_id,d.revision,d.topic_id,d.refresh_after
 FROM studio.studio_knowledge_maintenance_due(p_location,p_subject,coalesce(p_now,statement_timestamp()),
   least(greatest(coalesce(p_limit,40),1),100)) d;
END $$;

CREATE TABLE studio.studio_knowledge_maintenance_runs (
 location_id text NOT NULL,
 subject_id uuid NOT NULL,
 job_id uuid PRIMARY KEY,
 app text NOT NULL CHECK (app IN ('estio','substo')),
 actor text NOT NULL,
 member_id text NOT NULL,
 member_role text NOT NULL CHECK (member_role IN ('owner','admin')),
 decision_at timestamptz,
 consent_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 comparison_hash text NOT NULL,
 read_lease uuid,
 outcome text CHECK (outcome IN ('unchanged','pending','applied','dismissed','stale')),
 proposal jsonb,
 preview_token text,
 pin_approval boolean NOT NULL DEFAULT false,
 history_id uuid,
 decided_at timestamptz,
 FOREIGN KEY (location_id,subject_id) REFERENCES studio.studio_knowledge_topics(location_id,id) ON DELETE CASCADE,
 FOREIGN KEY (location_id,job_id) REFERENCES studio.studio_jobs(location_id,id) ON DELETE CASCADE
);
CREATE INDEX studio_knowledge_maintenance_subject_runs
 ON studio.studio_knowledge_maintenance_runs(location_id,subject_id,created_at DESC,job_id);
ALTER TABLE studio.studio_knowledge_maintenance_runs ENABLE ROW LEVEL SECURITY;

CREATE TABLE studio.studio_knowledge_maintenance_checks (
 location_id text NOT NULL,
 statement_id uuid NOT NULL,
 revision bigint NOT NULL,
 stored_head bigint NOT NULL,
 watch_id uuid NOT NULL,
 job_id uuid NOT NULL,
 requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (location_id,statement_id,revision,watch_id),
 FOREIGN KEY (location_id,statement_id,revision) REFERENCES studio.studio_knowledge_statement_revisions(location_id,statement_id,revision_no) ON DELETE CASCADE,
 FOREIGN KEY (location_id,job_id) REFERENCES studio.studio_jobs(location_id,id) ON DELETE CASCADE
);
ALTER TABLE studio.studio_knowledge_maintenance_checks ENABLE ROW LEVEL SECURITY;

-- Browse shared, retained evidence only. A complete outline is required for a
-- structural proposal. Subjects with device-local material stay in manual review.
CREATE FUNCTION studio.studio_knowledge_maintenance_shared(p_location text,p_subject uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT NOT EXISTS (SELECT FROM studio.studio_knowledge_topics t
   WHERE (t.location_id,t.subject_id)=(p_location,p_subject) AND t.merged_into IS NULL
     AND t.payload->>'visibility' IN ('private','restricted'))
 AND NOT EXISTS (SELECT FROM studio.studio_knowledge_subject_sources s
   WHERE (s.location_id,s.subject_id)=(p_location,p_subject)
     AND (s.visibility='restricted' OR s.locator#>>'{grant,policy,localOnly}'='true'))
 AND NOT EXISTS (SELECT FROM studio.studio_knowledge_paste_submissions s
   JOIN studio.studio_knowledge_paste_runs r ON (r.location_id,r.submission_id)=(s.location_id,s.id)
   WHERE (s.location_id,s.subject_id)=(p_location,p_subject) AND r.local_only)
 AND NOT EXISTS (SELECT FROM studio.studio_knowledge_current_facts f
   LEFT JOIN studio.studio_knowledge_statement_evidence e
     ON (e.location_id,e.statement_id,e.revision_no)=(f.location_id,f.id,f.version)
   LEFT JOIN studio.studio_knowledge_excerpts x ON (x.location_id,x.id)=(e.location_id,e.excerpt_id)
   WHERE (f.location_id,f.subject_id)=(p_location,p_subject) AND EXISTS (
     SELECT FROM unnest(ARRAY[f.payload,e.payload,e.snapshot,x.meta]) data WHERE data->>'visibility' IN ('private','restricted')))
$$;

CREATE FUNCTION studio.studio_knowledge_maintenance_context(p_location text,p_subject uuid,p_app text,p_actor text,p_member text)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 WITH outline AS MATERIALIZED (
   SELECT t.id,t.parent_id,left(t.payload->>'name',120) AS name,t.structure_version,t.name_pinned,t.position_pinned
   FROM studio.studio_knowledge_topics t
   WHERE (t.location_id,t.subject_id)=(p_location,p_subject) AND t.merged_into IS NULL
   ORDER BY t.depth,t.id LIMIT 41
 ), facts AS MATERIALIZED (
   SELECT f.id,f.topic_id,f.version,s.head_revision,s.placement_version,f.statement,e.evidence_id,e.quote,
     row_number() OVER (PARTITION BY f.topic_id ORDER BY f.version DESC,f.id) AS position
   FROM studio.studio_knowledge_current_facts f
   JOIN studio.studio_knowledge_statements s ON (s.location_id,s.id)=(f.location_id,f.id)
   JOIN outline t ON t.id=f.topic_id
   JOIN LATERAL (
     SELECT e.evidence_id,e.quote FROM studio.studio_knowledge_research_evidence e
     WHERE (e.location_id,e.statement_id,e.version)=(f.location_id,f.id,f.version) AND NOT e.unverified_by_code
       AND NOT studio.studio_knowledge_erasure_fenced(e.location_id,'citation',e.statement_id||'/'||e.version||'/'||e.evidence_id)
     ORDER BY e.evidence_id LIMIT 1
   ) e ON true
   WHERE (f.location_id,f.subject_id)=(p_location,p_subject)
 ), sampled AS (
   SELECT * FROM facts WHERE position<=4 ORDER BY position,topic_id LIMIT 48
 ), prefs AS (
   SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'version',r.version,'text',r.instruction) ORDER BY r.id),'[]') AS items
   FROM studio.studio_knowledge_editorial_rules r
   WHERE (r.location_id,r.subject_id,r.member_id)=(p_location,p_subject,p_member)
     AND studio.studio_knowledge_editorial_available(r,p_app,p_actor)
 )
 SELECT jsonb_build_object(
   'outline',(SELECT jsonb_agg(jsonb_build_object('id',id,'parentId',parent_id,'name',name,'version',structure_version,
     'namePinned',name_pinned,'positionPinned',position_pinned) ORDER BY id) FROM outline),
   'facts',(SELECT jsonb_agg(jsonb_build_object('id',id,'topicId',topic_id,'revision',version,
     'text',left(statement,200),'evidenceId',evidence_id,'quote',left(quote,240)) ORDER BY topic_id,position) FROM sampled),
   'editorial',(SELECT items FROM prefs),
   'mode',CASE WHEN studio.studio_knowledge_resolve_learning_mode(p_location,p_subject,'{}')->>'mode'='ask'
     THEN 'ask' ELSE studio.studio_knowledge_resolve_learning_mode(p_location,p_subject,
       ARRAY(SELECT s.id FROM studio.studio_knowledge_subject_sources s WHERE (s.location_id,s.subject_id)=(p_location,p_subject)
         AND s.retired_at IS NULL))->>'mode' END,
   'state',(SELECT md5(coalesce(string_agg(jsonb_build_array(s.id,s.topic_id,s.head_revision,s.placement_version,s.status,
     s.superseded_by,studio.studio_knowledge_effective_revision(s),f.evidence_id)::text,',' ORDER BY s.id),''))
     FROM studio.studio_knowledge_statements s LEFT JOIN facts f ON f.id=s.id
     WHERE (s.location_id,s.subject_id)=(p_location,p_subject))
 )
 WHERE studio.studio_knowledge_maintenance_shared(p_location,p_subject)
   AND (SELECT count(*) FROM outline) BETWEEN 2 AND 40 AND EXISTS (SELECT FROM sampled)
$$;

CREATE FUNCTION studio.studio_knowledge_maintenance_hash(p_context jsonb)
RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
 SELECT encode(sha256(convert_to(p_context::text,'UTF8')),'hex')
$$;

-- A check is attached to one saved source and one effective revision. The
-- watch remains responsible for authorization, backoff and evidence capture.
CREATE FUNCTION studio.studio_knowledge_maintenance_watch(p_location text,p_subject uuid,p_statement uuid,p_revision bigint)
RETURNS SETOF studio.studio_knowledge_watches LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT DISTINCT w.*
 FROM studio.studio_knowledge_statement_evidence e
 JOIN studio.studio_knowledge_excerpts x ON (x.location_id,x.id)=(e.location_id,e.excerpt_id)
 JOIN studio.studio_knowledge_excerpts original ON (original.location_id,original.id)=(e.location_id,e.source_id)
 JOIN studio.studio_knowledge_subject_sources s ON (s.location_id,s.id,s.subject_id)=(x.location_id,x.source_id,p_subject)
 JOIN studio.studio_knowledge_watches w ON (w.location_id,w.id,w.subject_id)=(s.location_id,s.watch_id,s.subject_id)
 JOIN studio.studio_location_members m
   ON (m.location_id,m.location_app,m.clerk_user_id)=(w.location_id,w.target#>>'{_watch,app}',w.target#>>'{_watch,actor}')
 WHERE (e.location_id,e.statement_id,e.revision_no)=(p_location,p_statement,p_revision)
   AND studio.studio_knowledge_research_topic_visible(p_location,p_subject)
   AND w.enabled AND s.enabled AND s.visibility IS DISTINCT FROM 'restricted' AND NOT w.authorization_revoked
   AND w.source_type='web_page' AND original.meta#>>'{knowledgeWatch,id}'=w.id::text
   AND studio.studio_knowledge_discovery_in_scope(w,original)
   AND m.role IN ('owner','admin')
   AND NOT studio.studio_knowledge_erasure_fenced(p_location,'watch',w.id::text)
   AND NOT studio.studio_knowledge_erasure_fenced(p_location,'excerpt',x.id::text)
   AND NOT studio.studio_knowledge_erasure_fenced(p_location,'excerpt',original.id::text)
$$;

CREATE FUNCTION studio.studio_knowledge_maintenance_recheck(p_location text,p_app text,p_actor text,p_subject uuid,p_now timestamptz)
RETURNS integer LANGUAGE plpgsql SET search_path='' AS $$
DECLARE due record; w studio.studio_knowledge_watches; watch_job uuid; n integer:=0;
BEGIN
 FOR due IN SELECT d.*, candidate.id AS watch_id
   FROM studio.studio_knowledge_maintenance_due(p_location,p_subject,p_now,NULL) d
   CROSS JOIN LATERAL studio.studio_knowledge_maintenance_watch(p_location,p_subject,d.statement_id,d.revision) candidate
   WHERE (candidate.target#>>'{_watch,app}',candidate.target#>>'{_watch,actor}')=(p_app,p_actor)
     AND (candidate.last_checked_at IS NULL OR candidate.last_checked_at<d.refresh_after)
     AND candidate.last_error IS NULL AND NOT EXISTS (
       SELECT FROM studio.studio_knowledge_maintenance_checks c
       WHERE (c.location_id,c.statement_id,c.revision,c.watch_id)=(p_location,d.statement_id,d.revision,candidate.id))
   ORDER BY d.refresh_after,d.statement_id,candidate.id LIMIT 4
 LOOP
   SELECT * INTO w FROM studio.studio_knowledge_watches
   WHERE (location_id,id)=(p_location,due.watch_id) AND enabled AND NOT authorization_revoked
     AND (target#>>'{_watch,app}',target#>>'{_watch,actor}')=(p_app,p_actor)
   FOR UPDATE SKIP LOCKED;
   IF NOT FOUND THEN CONTINUE; END IF;
   PERFORM 1 FROM studio.studio_knowledge_statements s WHERE (s.location_id,s.subject_id,s.id,s.head_revision)=
     (p_location,p_subject,due.statement_id,due.stored_head)
     AND studio.studio_knowledge_effective_revision_on(s,(p_now AT TIME ZONE 'UTC')::date,true)=due.revision FOR SHARE;
   IF NOT FOUND OR NOT EXISTS (
     SELECT FROM studio.studio_knowledge_maintenance_watch(p_location,p_subject,due.statement_id,due.revision) a WHERE a.id=w.id)
   THEN CONTINUE; END IF;
   IF coalesce((w.target#>>'{_watch,leaseUntil}')::timestamptz,'-infinity')<=clock_timestamp() THEN
     watch_job:=studio.studio_queue_knowledge_watch(w);
     n:=n+1;
   ELSE
     SELECT id INTO watch_job FROM studio.studio_jobs WHERE location_id=p_location
       AND idempotency_key='knowledge-watch:'||(w.target#>>'{_watch,token}') AND status IN ('queued','running');
   END IF;
   IF watch_job IS NOT NULL THEN
     INSERT INTO studio.studio_knowledge_maintenance_checks(location_id,statement_id,revision,stored_head,watch_id,job_id)
     VALUES(p_location,due.statement_id,due.revision,due.stored_head,w.id,watch_job) ON CONFLICT DO NOTHING;
   END IF;
 END LOOP;
 RETURN n;
END $$;

CREATE FUNCTION studio.studio_knowledge_maintenance_authority(r studio.studio_knowledge_maintenance_runs)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS (SELECT FROM studio.studio_location_members m
     WHERE (m.location_id,m.location_app,m.clerk_user_id,m.id)=(r.location_id,r.app,r.actor,r.member_id)
       AND m.role=r.member_role
       AND (m.role='owner' OR EXISTS (SELECT FROM studio.studio_knowledge_decision_makers d
        WHERE (d.location_id,d.app,d.clerk_user_id,d.designated_at)=(r.location_id,r.app,r.actor,r.decision_at)
          AND d.revoked_at IS NULL)))
   AND (r.consent_at IS NULL OR EXISTS (SELECT FROM studio.studio_knowledge_subscription_optins o
     WHERE (o.location_id,o.app,o.clerk_user_id,o.opted_in_at)=(r.location_id,r.app,r.actor,r.consent_at) AND o.revoked_at IS NULL AND o.membership_id=r.member_id))
$$;

CREATE FUNCTION studio.studio_lock_knowledge_maintenance_authority(r studio.studio_knowledge_maintenance_runs)
RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(r.location_id,r.app,r.actor,true);
 PERFORM 1 FROM studio.studio_knowledge_decision_makers
   WHERE (location_id,app,clerk_user_id,designated_at)=(r.location_id,r.app,r.actor,r.decision_at) AND revoked_at IS NULL FOR SHARE;
 PERFORM 1 FROM studio.studio_knowledge_subscription_optins
   WHERE (location_id,app,clerk_user_id,opted_in_at,membership_id)=(r.location_id,r.app,r.actor,r.consent_at,r.member_id)
     AND revoked_at IS NULL FOR SHARE;
 RETURN studio.studio_knowledge_maintenance_authority(r);
END $$;

CREATE FUNCTION studio.studio_knowledge_maintenance_device(j studio.studio_jobs,d studio.studio_devices)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS (SELECT FROM studio.studio_knowledge_maintenance_runs r
   WHERE (r.location_id,r.job_id,r.app,r.actor)=(j.location_id,j.id,d.app,d.created_by)
     AND d.report->>'knowledgeMaintenanceVersion'='1'
     AND studio.studio_knowledge_maintenance_authority(r)
     AND studio.studio_knowledge_maintenance_shared(r.location_id,r.subject_id))
$$;

CREATE FUNCTION studio.studio_knowledge_maintenance_changed(p_location text,p_subject uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS (
   SELECT FROM studio.studio_knowledge_changes c
   WHERE (c.location_id,c.subject_id)=(p_location,p_subject) AND c.status='applied' AND c.kind IN ('add','revise','merge','undo')
     AND c.decided_at>coalesce((SELECT max(r.created_at) FROM studio.studio_knowledge_maintenance_runs r
       WHERE (r.location_id,r.subject_id)=(p_location,p_subject)),'-infinity')
   LIMIT 1 OFFSET 3
 )
$$;

CREATE FUNCTION studio.studio_knowledge_maintenance_refresh_candidates(p_limit integer)
RETURNS TABLE(location_id text,subject_id uuid,app text,actor text)
LANGUAGE sql STABLE SET search_path='' AS $$
 WITH due AS (
   SELECT t.location_id,t.subject_id,min(b.updated_at) AS age FROM studio.studio_knowledge_briefs b
   JOIN studio.studio_knowledge_topics t ON (t.location_id,t.id)=(b.location_id,b.topic_id)
   CROSS JOIN LATERAL (
     SELECT o.children FROM studio.studio_knowledge_overview_stamps o
     WHERE (o.location_id,o.topic_id)=(t.location_id,t.id) ORDER BY o.generation DESC LIMIT 1
   ) stamp
   WHERE t.subject_id IS NOT NULL AND t.merged_into IS NULL AND NOT b.stale AND NOT studio.studio_knowledge_brief_pinned(b)
     AND studio.studio_knowledge_maintenance_shared(t.location_id,t.subject_id)
     AND stamp.children->'statements' IS DISTINCT FROM studio.studio_knowledge_overview_children(t.location_id,t.id)->'statements'
   GROUP BY t.location_id,t.subject_id
 )
 SELECT due.location_id,due.subject_id,a.app,a.actor FROM due
 CROSS JOIN LATERAL studio.studio_knowledge_synthesis_authorizer(due.location_id,due.subject_id) a
 JOIN studio.studio_location_members m ON (m.location_id,m.location_app,m.clerk_user_id)=(due.location_id,a.app,a.actor)
 WHERE m.role IN ('owner','admin')
 ORDER BY due.age,due.location_id,due.subject_id LIMIT p_limit
$$;

CREATE INDEX studio_knowledge_maintenance_refresh_deadline
 ON studio.studio_knowledge_change_effects(refresh_after,location_id,statement_id) WHERE refresh_after IS NOT NULL;

CREATE FUNCTION studio.studio_knowledge_maintenance_source_candidates(p_limit integer)
RETURNS TABLE(location_id text,subject_id uuid,app text,actor text)
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT e.location_id,s.subject_id,w.target#>>'{_watch,app}',w.target#>>'{_watch,actor}'
 FROM studio.studio_knowledge_change_effects e
 JOIN studio.studio_knowledge_statements s ON (s.location_id,s.id)=(e.location_id,e.statement_id)
 CROSS JOIN LATERAL studio.studio_knowledge_maintenance_watch(e.location_id,s.subject_id,e.statement_id,e.new_revision) w
 WHERE e.refresh_after<=statement_timestamp() AND s.subject_id IS NOT NULL
   AND (w.last_checked_at IS NULL OR w.last_checked_at<e.refresh_after) AND w.last_error IS NULL
   AND e.new_revision=studio.studio_knowledge_effective_revision(s)
   AND studio.studio_knowledge_code_revision_current(e.location_id,e.statement_id,e.new_revision)
   AND studio.studio_knowledge_maintenance_shared(e.location_id,s.subject_id)
   AND NOT EXISTS (SELECT FROM studio.studio_knowledge_maintenance_checks c
     WHERE (c.location_id,c.statement_id,c.revision,c.watch_id)=(e.location_id,e.statement_id,e.new_revision,w.id))
 GROUP BY e.location_id,s.subject_id,w.target#>>'{_watch,app}',w.target#>>'{_watch,actor}'
 ORDER BY min(e.refresh_after),e.location_id,s.subject_id LIMIT p_limit
$$;

CREATE FUNCTION studio.studio_knowledge_maintenance_candidates(p_limit integer)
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
         AND (j.status IN ('queued','running') OR r.outcome='pending' OR r.created_at>statement_timestamp()-interval '1 day'))
     AND studio.studio_pick_knowledge_agent_device(t.location_id,a.app,a.actor,'knowledgeMaintenanceVersion',ARRAY['1']) IS NOT NULL
     AND studio.studio_knowledge_maintenance_context(t.location_id,t.id,a.app,a.actor,m.id) IS NOT NULL
   ORDER BY t.location_id,t.id LIMIT least(greatest(p_limit,0),12)
 ) structural
$$;

CREATE FUNCTION studio.studio_knowledge_subject_maintenance(
 p_location text,p_app text,p_user text,p_subject uuid,p_request uuid,p_action text,p_run uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE member text; member_role text; decision_at timestamptz; consent timestamptz;
 context jsonb; digest text; command jsonb; result jsonb; r studio.studio_knowledge_maintenance_runs;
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
     digest:=studio.studio_knowledge_maintenance_hash(studio.studio_knowledge_maintenance_context(p_location,p_subject,r.app,r.actor,r.member_id));
     IF studio.studio_knowledge_maintenance_authority(r) AND digest=r.comparison_hash THEN
       plan:=studio.studio_knowledge_structure_plan(p_location,p_subject,r.proposal->'change');
     ELSE r.outcome:='stale'; END IF;
   END IF;
   RETURN jsonb_build_object('runId',r.job_id,'state',coalesce(r.outcome,job.status),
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
   digest:=studio.studio_knowledge_maintenance_hash(studio.studio_knowledge_maintenance_context(p_location,p_subject,r.app,r.actor,r.member_id));
   run_outcome:=CASE WHEN p_action='dismiss' THEN 'dismissed'
     WHEN digest IS DISTINCT FROM r.comparison_hash OR NOT studio.studio_lock_knowledge_maintenance_authority(r) THEN 'stale'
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

   context:=studio.studio_knowledge_maintenance_context(p_location,p_subject,p_app,p_user,member);
   digest:=studio.studio_knowledge_maintenance_hash(context);
   SELECT run.* INTO r FROM studio.studio_knowledge_maintenance_runs run JOIN studio.studio_jobs j ON j.id=run.job_id
   WHERE (run.location_id,run.subject_id)=(p_location,p_subject)
     AND (j.status IN ('queued','running') OR run.outcome='pending')
   ORDER BY run.created_at DESC LIMIT 1 FOR UPDATE OF run;
   IF FOUND AND r.outcome='pending' AND (NOT studio.studio_knowledge_maintenance_authority(r) OR
       r.comparison_hash IS DISTINCT FROM studio.studio_knowledge_maintenance_hash(
         studio.studio_knowledge_maintenance_context(p_location,p_subject,r.app,r.actor,r.member_id))) THEN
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
   IF r.job_id IS NOT NULL THEN
     run_outcome:='busy';
   ELSIF context IS NULL THEN
     run_outcome:=CASE WHEN studio.studio_knowledge_maintenance_shared(p_location,p_subject) THEN 'insufficient_context' ELSE 'manual_only' END;
   ELSIF EXISTS (SELECT FROM studio.studio_knowledge_maintenance_runs run
     WHERE (run.location_id,run.subject_id,run.comparison_hash)=(p_location,p_subject,digest)
       AND (run.outcome IN ('unchanged','applied','dismissed') OR p_action='schedule')) THEN
     run_outcome:='unchanged';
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
       INSERT INTO studio.studio_knowledge_maintenance_runs(location_id,subject_id,job_id,app,actor,member_id,member_role,decision_at,consent_at,comparison_hash)
       VALUES(p_location,p_subject,job.id,p_app,p_user,member,member_role,decision_at,consent,digest);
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

CREATE FUNCTION studio.studio_knowledge_maintenance_read(j studio.studio_jobs)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE r studio.studio_knowledge_maintenance_runs; context jsonb;
BEGIN
 SELECT * INTO STRICT r FROM studio.studio_knowledge_maintenance_runs WHERE job_id=j.id FOR UPDATE;
 IF NOT studio.studio_lock_knowledge_maintenance_authority(r) THEN
   RAISE EXCEPTION 'Maintenance authorization changed' USING ERRCODE='KA008';
 END IF;
 context:=studio.studio_knowledge_maintenance_context(r.location_id,r.subject_id,r.app,r.actor,r.member_id);
 IF studio.studio_knowledge_maintenance_hash(context) IS DISTINCT FROM r.comparison_hash
 THEN RAISE EXCEPTION 'The comparison context changed' USING ERRCODE='KA002'; END IF;
 UPDATE studio.studio_knowledge_maintenance_runs SET read_lease=j.lease_token WHERE job_id=j.id;
 RETURN context-ARRAY['state','mode'];
END $$;

CREATE FUNCTION studio.studio_finish_knowledge_maintenance(j studio.studio_jobs,p_result jsonb)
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
 context:=studio.studio_knowledge_maintenance_context(r.location_id,r.subject_id,r.app,r.actor,r.member_id);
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
   pinned:=(plan->>'blocked')::boolean;
   -- Require review when a structural change would also affect Statements
   -- outside the evidence sample. Pins always require explicit approval.
   SELECT NOT EXISTS (SELECT FROM studio.studio_knowledge_statements s
     WHERE (s.location_id,s.subject_id)=(r.location_id,r.subject_id) AND s.status='approved' AND s.superseded_by IS NULL
       AND (s.topic_id=topic OR op IN ('move','merge') AND (plan->'branch' ? s.topic_id::text OR s.topic_id=dest))
       AND NOT facts @> jsonb_build_array(jsonb_build_object('id',s.id,'topicId',s.topic_id))
   ) INTO covered;
   IF NOT pinned AND covered AND context->>'mode'='auto' THEN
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

DO $migration$
DECLARE def text; patched text;
BEGIN
 def:=pg_get_functiondef('studio.studio_knowledge_agent_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
 patched:=replace(def,$old$       AND (p_body->>'importKnowledgeOnly' IS DISTINCT FROM 'true' OR EXISTS ($old$,
   $new$       AND (NOT payload ? 'maintenanceVersion' OR (p_body->>'knowledgeMaintenanceVersion'='1'
           AND NOT d.report ? 'knowledgeBackgroundWait' AND studio.studio_knowledge_maintenance_device(studio_jobs,d)))
       AND (p_body->>'importKnowledgeOnly' IS DISTINCT FROM 'true' OR EXISTS ($new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing maintenance claim fence'; END IF;
 def:=patched;
 patched:=replace(def,$old$CASE WHEN payload ? 'projectPass' THEN 1 ELSE 0 END,created_at,id$old$,
   $new$CASE WHEN payload ? 'answerVersion' THEN 0 WHEN payload ? 'maintenanceVersion' THEN 3
           WHEN payload ? 'projectPass' THEN 2 ELSE 1 END,created_at,id$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing maintenance priority'; END IF;
 def:=patched;
 patched:=replace(def,$old$         UPDATE studio.studio_knowledge_agent_intakes SET capability=gen_random_uuid()$old$,
   $new$         IF j.payload ? 'maintenanceVersion' THEN
           INSERT INTO studio.studio_job_events(job_id,location_id,attempt,event,worker_id)
             VALUES(j.id,j.location_id,j.attempts,'started',j.lease_owner);
           RETURN jsonb_build_array(to_jsonb(j)||jsonb_build_object('payload',j.payload||jsonb_build_object('capability',j.lease_token)));
         END IF;
         UPDATE studio.studio_knowledge_agent_intakes SET capability=gen_random_uuid()$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing maintenance lease'; END IF;
 def:=patched;
 patched:=replace(def,$old$       IF p_operation='extend' THEN$old$,
   $new$       IF j.payload ? 'maintenanceVersion' THEN
         IF p_operation='fail' THEN
           RETURN to_jsonb(studio.studio_fail_job(j.id,j.lease_owner,j.lease_token,p_body#>>'{failure,code}',
             'The Mac stopped before completing the outline comparison.',false,NULL));
         END IF;
         IF NOT studio.studio_knowledge_maintenance_device(j,d)
           OR NOT EXISTS (SELECT FROM studio.studio_knowledge_agent_locations WHERE location_id=d.location_id) THEN
           IF tool_mode THEN RAISE EXCEPTION 'Maintenance permission changed' USING ERRCODE='KA008'; END IF;
           RETURN 'false';
         END IF;
         IF p_operation<>'extend' AND (CASE WHEN tool_mode THEN p_body->>'capability'
            ELSE p_body#>>'{result,capability}' END)::uuid IS DISTINCT FROM j.lease_token
         THEN RAISE EXCEPTION 'Maintenance lease changed' USING ERRCODE='KA008'; END IF;
         IF tool_mode THEN
           IF p_body->>'tool' IS DISTINCT FROM 'read_maintenance_context'
           THEN RAISE EXCEPTION 'This maintenance job can only read its own comparison' USING ERRCODE='KA001'; END IF;
           RETURN studio.studio_knowledge_maintenance_read(j);
         END IF;
         IF p_operation='complete' THEN RETURN to_jsonb(studio.studio_finish_knowledge_maintenance(j,p_body->'result')); END IF;
       END IF;
       IF p_operation='extend' THEN$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing maintenance operation fence'; END IF;
 EXECUTE patched;

 -- A one-time approval temporarily releases pins inside the same atomic
 -- write. Reuse the normal trigger and restore surviving pins before recording
 -- the after-state. Undo checks that exact after-state and restores old pins.
 def:=pg_get_functiondef('studio.studio_knowledge_structure_write(text,text,text,uuid,uuid,jsonb,text,jsonb)'::regprocedure);
 patched:=replace(def,$old$IF (plan->>'blocked')::boolean THEN RAISE EXCEPTION 'A topic pin blocks this change' USING ERRCODE='KST01'; END IF;$old$,
   $new$IF (plan->>'blocked')::boolean THEN
      IF p_command->>'action' IS DISTINCT FROM 'maintenance.approved' THEN
        RAISE EXCEPTION 'A topic pin blocks this change' USING ERRCODE='KST01';
      END IF;
      UPDATE studio.studio_knowledge_topics SET
        name_pinned=name_pinned AND NOT (id=topic AND operation IN ('rename','merge')),
        position_pinned=position_pinned AND operation NOT IN ('move','merge')
      WHERE location_id=p_location AND id=ANY(branch)
        AND (name_pinned AND id=topic AND operation IN ('rename','merge') OR position_pinned AND operation IN ('move','merge'));
    END IF;$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing structure pin fence'; END IF;
 def:=patched;
 patched:=replace(def,$old$    UPDATE studio.studio_knowledge_topics t SET
      parent_id=(s.value->>'parent')::uuid$old$,
   $new$    IF EXISTS (SELECT FROM studio.studio_knowledge_commands c WHERE (c.location_id,c.request_id)=(p_location,prior.id)
      AND c.request->>'action'='maintenance.approved') THEN
      UPDATE studio.studio_knowledge_topics SET name_pinned=false,position_pinned=false
      WHERE location_id=p_location AND (id=ANY(branch) OR id=topic) AND (name_pinned OR position_pinned);
    END IF;
    UPDATE studio.studio_knowledge_topics t SET
      parent_id=(s.value->>'parent')::uuid$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing maintenance Undo pin fence'; END IF;
 def:=patched;
 patched:=replace(def,$old$  after_state:=studio.studio_knowledge_structure_state$old$,
   $new$  IF operation<>'undo' AND (plan->>'blocked')::boolean AND p_command->>'action'='maintenance.approved' THEN
    UPDATE studio.studio_knowledge_topics t SET name_pinned=(s.value->>'namePinned')::boolean,
      position_pinned=(s.value->>'positionPinned')::boolean
    FROM jsonb_each(before_state->'nodes') s
    WHERE (t.location_id,t.id)=(p_location,s.key::uuid) AND t.merged_into IS NULL AND t.id=ANY(branch)
      AND (t.name_pinned,t.position_pinned) IS DISTINCT FROM
        ((s.value->>'namePinned')::boolean,(s.value->>'positionPinned')::boolean);
  END IF;
  after_state:=studio.studio_knowledge_structure_state$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing maintenance pin restoration'; END IF;
 EXECUTE patched;

 -- A new source observation can recheck the effective fact. If a scheduled
 -- revision is stored above it, leave both versions intact for human review.
 def:=pg_get_functiondef('studio.studio_knowledge_apply_proposal(text,text,text,uuid,uuid,text,text)'::regprocedure);
 patched:=replace(def,$old$OR s.head_revision<>expected OR NOT studio.studio_knowledge_code_current(p_location,target)$old$,
   $new$OR s.head_revision<>expected OR NOT studio.studio_knowledge_code_current(p_location,target)
      OR proposal ? 'sourceIntakeJobId' AND op IN ('revise','merge','confirm')
         AND (studio.studio_knowledge_revision_effect(p_location,s.id,s.head_revision)).effective_from
           >(statement_timestamp() AT TIME ZONE 'UTC')::date$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing scheduled-head source write fence'; END IF;
 EXECUTE patched;
END $migration$;

REVOKE ALL ON FUNCTION studio.studio_knowledge_effective_revision_on(studio.studio_knowledge_statements,date,boolean),
 studio.studio_knowledge_maintenance_due(text,uuid,timestamptz,integer),
 studio.studio_knowledge_maintenance_shared(text,uuid),
 studio.studio_knowledge_maintenance_context(text,uuid,text,text,text),
 studio.studio_knowledge_maintenance_hash(jsonb),
 studio.studio_knowledge_maintenance_watch(text,uuid,uuid,bigint),
 studio.studio_knowledge_maintenance_recheck(text,text,text,uuid,timestamptz),
 studio.studio_knowledge_maintenance_authority(studio.studio_knowledge_maintenance_runs),
 studio.studio_lock_knowledge_maintenance_authority(studio.studio_knowledge_maintenance_runs),
 studio.studio_knowledge_maintenance_device(studio.studio_jobs,studio.studio_devices),
 studio.studio_knowledge_maintenance_changed(text,uuid),
 studio.studio_knowledge_maintenance_refresh_candidates(integer),
 studio.studio_knowledge_maintenance_source_candidates(integer),
 studio.studio_knowledge_maintenance_candidates(integer),
 studio.studio_knowledge_subject_maintenance(text,text,text,uuid,uuid,text,uuid),
 studio.studio_knowledge_maintenance_read(studio.studio_jobs),
 studio.studio_finish_knowledge_maintenance(studio.studio_jobs,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_knowledge_maintenance_candidates(integer),
 studio.studio_knowledge_subject_maintenance(text,text,text,uuid,uuid,text,uuid) TO service_role;
