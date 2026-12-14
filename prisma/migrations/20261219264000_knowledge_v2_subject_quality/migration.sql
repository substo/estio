-- A current, shared-source view of one subject. Keep job, decision, effect
-- and citation denominators independent. Return counts only.
CREATE FUNCTION studio.studio_knowledge_subject_quality(p_location text,p_app text,p_user text,p_subject uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE until_at timestamptz:=clock_timestamp(); since_at timestamptz:=until_at-interval '720 hours';
  member text; shared_outline boolean;
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
  IF NOT studio.studio_knowledge_v2_reader_enabled() OR NOT EXISTS (
    SELECT FROM studio.studio_knowledge_topics t
    WHERE (t.location_id,t.id,t.subject_id)=(p_location,p_subject,p_subject)
      AND studio.studio_knowledge_research_topic_visible(t.location_id,t.id)
  ) THEN RETURN NULL; END IF;
  SELECT id INTO STRICT member FROM studio.studio_location_members
    WHERE (location_id,location_app,clerk_user_id)=(p_location,p_app,p_user);
  shared_outline:=studio.studio_knowledge_maintenance_shared(p_location,p_subject);

  RETURN (
    WITH pastes AS MATERIALIZED (
      SELECT r.job_id,r.version_id
      FROM studio.studio_knowledge_paste_submissions s
      JOIN studio.studio_knowledge_paste_runs r ON (r.location_id,r.submission_id)=(s.location_id,s.id)
      WHERE (s.location_id,s.subject_id,s.actor_app)=(p_location,p_subject,p_app) AND NOT r.local_only
        AND studio.studio_knowledge_topic_scope(p_location,p_subject,s.topic_id)=0
        AND studio.studio_knowledge_research_topic_visible(p_location,
          studio.studio_knowledge_current_topic(p_location,p_subject,s.topic_id))
        AND NOT studio.studio_knowledge_erasure_fenced(p_location,'job',r.job_id::text)
        AND studio.studio_knowledge_paste_version_active(p_location,r.version_id)
        AND NOT studio.studio_knowledge_erasure_fenced(p_location,'paste',s.id::text)
    ), sources AS MATERIALIZED (
      SELECT i.*,i AS intake,r.payload->>'transcriptionId' AS transcription,
        r.payload->>'format'='video' OR studio.studio_video_id_of(r.source_url) IS NOT NULL AS video
      FROM studio.studio_jobs j
      JOIN studio.studio_knowledge_agent_intakes i ON (i.location_id,i.job_id)=(j.location_id,j.id)
      JOIN studio.studio_knowledge_subject_sources s
        ON (s.location_id,s.subject_id,s.id::text)=(j.location_id,p_subject,i.source_item->>'bindingId')
      LEFT JOIN studio.studio_knowledge_watches w ON (w.location_id,w.id)=(s.location_id,s.watch_id)
      CROSS JOIN LATERAL studio.studio_knowledge_source_record(i.location_id,i.source_id) r
      WHERE j.location_id=p_location AND j.payload->>'subjectId'=p_subject::text AND i.source_item->>'app'=p_app
        AND NOT j.payload ? 'projectAccess' AND j.payload->>'localOnly' IS DISTINCT FROM 'true'
        AND s.visibility='location' AND s.enabled AND s.binned_at IS NULL AND s.detached_at IS NULL AND s.retired_at IS NULL
        AND s.locator#>>'{grant,policy,localOnly}' IS DISTINCT FROM 'true'
        AND (s.watch_id IS NULL AND s.library_record_id=i.source_id OR
          w.enabled AND NOT w.authorization_revoked AND w.source_type IN ('web_page','web_section','rss','youtube_comments')
          AND w.target#>>'{_watch,app}'=p_app AND studio.studio_knowledge_is_decision_maker(
            w.location_id,p_app,w.target#>>'{_watch,actor}')
          AND NOT studio.studio_knowledge_erasure_fenced(p_location,'watch',w.id::text)
          AND EXISTS (SELECT FROM studio.studio_knowledge_excerpts x
            WHERE (x.location_id,x.id,x.source_id)=(i.location_id,i.source_id,s.id)
              AND studio.studio_knowledge_discovery_in_scope(w,x)))
        AND NOT studio.studio_knowledge_erasure_fenced(p_location,'job',j.id::text)
        AND NOT studio.studio_knowledge_erasure_fenced(p_location,'excerpt',i.source_id::text)
        AND r.kind='reference' AND NOT r.archived AND r.deleted_at IS NULL
        AND coalesce(r.payload->>'visibility','') NOT IN ('private','restricted')
    ), maintenance AS MATERIALIZED (
      SELECT m.* FROM studio.studio_knowledge_maintenance_runs m
      WHERE shared_outline AND (m.location_id,m.subject_id,m.app)=(p_location,p_subject,p_app)
        AND NOT studio.studio_knowledge_erasure_fenced(p_location,'job',m.job_id::text)
        AND m.created_at>=since_at AND m.created_at<until_at
    ), jobs AS MATERIALIZED (
      SELECT j.* FROM studio.studio_jobs j
      WHERE j.location_id=p_location AND j.created_at>=since_at AND j.created_at<until_at
        AND NOT studio.studio_knowledge_erasure_fenced(p_location,'job',j.id::text)
        AND (j.id IN (SELECT job_id FROM pastes UNION ALL SELECT job_id FROM sources UNION ALL SELECT job_id FROM maintenance))
    ), usage AS MATERIALIZED (
      SELECT u.job_id,count(*) AS leases,
        count(*) FILTER (WHERE u.input_tokens IS NOT NULL AND u.output_tokens IS NOT NULL OR (u.token_allowance=0 AND u.completion_hash IS NOT NULL)) AS measured,
        sum(CASE WHEN (u.token_allowance=0 AND u.completion_hash IS NOT NULL) THEN 0 ELSE u.input_tokens END) AS input,
        sum(CASE WHEN (u.token_allowance=0 AND u.completion_hash IS NOT NULL) THEN 0 ELSE u.cached_tokens END) AS cached,
        count(*) FILTER (WHERE u.cached_tokens IS NOT NULL OR (u.token_allowance=0 AND u.completion_hash IS NOT NULL)) AS cached_measured,
        sum(CASE WHEN (u.token_allowance=0 AND u.completion_hash IS NOT NULL) THEN 0 ELSE u.output_tokens END) AS output,
        sum(CASE WHEN (u.token_allowance=0 AND u.completion_hash IS NOT NULL) THEN 0 ELSE u.input_tokens::bigint+u.output_tokens END) AS tokens
      FROM studio.studio_knowledge_run_usage u JOIN jobs j ON (j.location_id,j.id)=(u.location_id,u.job_id)
      WHERE u.started_at<until_at
      GROUP BY u.job_id
    ), expired AS (
      SELECT DISTINCT e.job_id FROM studio.studio_job_events e JOIN jobs j
        ON (j.location_id,j.id)=(e.location_id,e.job_id)
      WHERE e.event='lease_expired' AND e.at>=since_at AND e.at<until_at
    ), source_coverage AS MATERIALIZED (
      SELECT i.job_id,i.source_outcome,count(part.part_id) AS units,
        count(part.part_id) FILTER (WHERE i.source_outcome->'units' ? part.part_id::text) AS checked
      FROM sources i JOIN jobs j ON (j.location_id,j.id)=(i.location_id,i.job_id) AND j.status='succeeded'
      CROSS JOIN LATERAL studio.studio_knowledge_source_record(i.location_id,i.source_id) r
      LEFT JOIN LATERAL (
        SELECT p.part_id FROM studio.studio_knowledge_source_version(r,i.part) v
        CROSS JOIN LATERAL studio.studio_knowledge_intake_parts(i.intake,v.body) p
        WHERE v.fingerprint=i.source_fingerprint
      ) part ON true
      GROUP BY i.job_id,i.source_outcome
    ), coverage AS (
      SELECT count(*) AS units,count(s.ordinal) AS checked
      FROM pastes p JOIN jobs j ON j.id=p.job_id AND j.status='succeeded'
      JOIN studio.studio_knowledge_paste_units u ON (u.location_id,u.version_id)=(p_location,p.version_id)
      LEFT JOIN studio.studio_knowledge_paste_sections s ON (s.location_id,s.version_id,s.ordinal)=(u.location_id,u.version_id,u.ordinal)
      UNION ALL
      SELECT units,checked FROM source_coverage WHERE jsonb_typeof(source_outcome->'units')='array'
    ), videos AS (
      SELECT i.record_id, v.duration_seconds, sum(u.tokens) AS tokens,
        bool_and(j.id IS NOT NULL AND j.status='succeeded' AND u.leases>=j.attempts AND u.measured=u.leases) IS TRUE
          AND count(*) FILTER (WHERE j.id IS NULL OR u.job_id IS NULL)=0 AS complete_usage
      FROM studio.studio_knowledge_imports i
      CROSS JOIN LATERAL unnest(ARRAY[i.body_job_id,i.slides_job_id]) job(id)
      JOIN sources s ON (s.location_id,s.job_id)=(i.location_id,job.id)
      LEFT JOIN jobs j ON j.id=job.id
      LEFT JOIN usage u ON u.job_id=job.id
      LEFT JOIN studio.studio_video_transcriptions v ON (v.location_id,v.record_id,v.id)=(i.location_id,i.record_id,i.transcription_id)
        AND v.id::text=s.transcription AND v.transcript_applied
      WHERE (i.location_id,i.subject_id,i.app)=(p_location,p_subject,p_app)
        AND i.requested_at>=since_at AND i.requested_at<until_at
      GROUP BY i.record_id,v.duration_seconds,i.body_job_id,i.slides_job_id
      HAVING count(*)=num_nonnulls(i.body_job_id,i.slides_job_id) AND bool_or(job.id=i.body_job_id)
        AND bool_or(s.video OR i.transcription_id IS NOT NULL)
    ), candidates AS MATERIALIZED (
      SELECT c.* FROM studio.studio_knowledge_changes c
      WHERE (c.location_id,c.subject_id,c.actor_app)=(p_location,p_subject,p_app)
        AND coalesce(c.decided_at,c.created_at)>=since_at AND coalesce(c.decided_at,c.created_at)<until_at
        AND c.kind<>'undo' AND c.receipt IS NOT NULL
        AND coalesce(c.result->>'outcome','')<>'erased'
        AND coalesce(c.result->>'reason','')<>'source_removed'
        AND NOT studio.studio_knowledge_erasure_fenced(p_location,'change',c.id::text)
        AND NOT studio.studio_knowledge_erasure_fenced(p_location,'receipt',c.idempotency_key)
        AND (c.paste_version_id IN (SELECT version_id FROM pastes)
          OR c.receipt->>'sourceIntakeJobId' IN (SELECT job_id::text FROM sources))
        AND EXISTS (SELECT FROM studio.studio_knowledge_topics t
          WHERE (t.location_id,t.subject_id,t.id::text)=(p_location,p_subject,c.receipt#>>'{input,targetTopicId}')
            AND studio.studio_knowledge_topic_scope(p_location,p_subject,t.id)=0)
        AND NOT EXISTS (
          SELECT FROM jsonb_array_elements_text(coalesce(c.receipt#>'{input,targetIds}','[]')) target(id)
          WHERE NOT EXISTS (SELECT FROM studio.studio_knowledge_statements st
            WHERE (st.location_id,st.subject_id,st.id::text)=(p_location,p_subject,target.id)
              AND studio.studio_knowledge_research_topic_visible(p_location,st.topic_id)
              AND coalesce(st.payload->>'visibility','') NOT IN ('private','restricted')))
    ), undos AS MATERIALIZED (
      SELECT u.* FROM studio.studio_knowledge_changes u JOIN candidates c
        ON (u.location_id,u.subject_id,u.reverts_change_id)=(c.location_id,c.subject_id,c.id)
      WHERE u.kind='undo' AND u.decided_at>=since_at AND u.decided_at<until_at AND u.result->>'outcome'='undone'
        AND NOT studio.studio_knowledge_erasure_fenced(p_location,'change',u.id::text)
    ), effects AS MATERIALIZED (
      SELECT f.*,coalesce(u.reverts_change_id,f.change_id) AS origin
      FROM studio.studio_knowledge_change_effects f
      LEFT JOIN undos u ON (u.location_id,u.id)=(f.location_id,f.change_id)
      WHERE f.location_id=p_location AND (u.id IS NOT NULL OR f.change_id IN (SELECT id FROM candidates))
    ), citations AS MATERIALIZED (
      SELECT f.origin,f.change_id,e.statement_id,e.revision_no,e.evidence_id,
        CASE WHEN a.unit_kind='paste_unit' AND a.paste_version_id NOT IN (SELECT version_id FROM pastes)
          OR NOT studio.studio_knowledge_research_topic_visible(p_location,st.topic_id)
          THEN 'unavailable' ELSE saved.value->>'status' END AS access,
        CASE WHEN a.status='unverified' THEN false
          WHEN b.body IS NOT NULL AND a.status='verified' THEN
            encode(sha256(b.body),'hex')=a.unit_hash
            AND substring(b.body FROM a.start_byte+1 FOR a.end_byte-a.start_byte)=convert_to(a.quote,'UTF8')
            AND a.quote=saved.value->>'quote'
        END AS position_valid
      FROM effects f JOIN studio.studio_knowledge_statement_evidence e
        ON (e.location_id,e.statement_id,e.revision_no)=(f.location_id,f.statement_id,f.new_revision)
      JOIN studio.studio_knowledge_statements st ON (st.location_id,st.id)=(e.location_id,e.statement_id)
      LEFT JOIN studio.studio_knowledge_quote_anchors a
        ON (a.location_id,a.statement_id,a.revision_no,a.evidence_id)=(e.location_id,e.statement_id,e.revision_no,e.evidence_id)
      LEFT JOIN studio.studio_knowledge_paste_units p
        ON (p.location_id,p.version_id,p.ordinal)=(a.location_id,a.paste_version_id,a.paste_ordinal)
      LEFT JOIN studio.studio_knowledge_excerpts x ON (x.location_id,x.id)=(a.location_id,a.excerpt_id)
      CROSS JOIN LATERAL (SELECT coalesce(p.body,convert_to(x.content,'UTF8')) AS body) b
      CROSS JOIN LATERAL (SELECT studio.studio_knowledge_resolve_evidence_for_reader(
        p_location,p_app,p_user,e.statement_id,e.revision_no,e.evidence_id,true) AS value) saved
    ), decisions AS MATERIALIZED (
      SELECT c.*,EXISTS (SELECT FROM studio.studio_knowledge_commands cmd WHERE cmd.location_id=p_location
        AND cmd.request->>'action'='review.skip' AND cmd.result->>'changeId'=c.id::text
        AND cmd.created_at>=since_at AND cmd.created_at<until_at) AS human_skip
      FROM candidates c
      WHERE NOT EXISTS (SELECT FROM citations e WHERE e.origin=c.id AND e.access IS DISTINCT FROM 'ok')
        AND (c.status='applied' AND c.kind<>'link' OR (
          jsonb_typeof(c.receipt->'evidence')='array' AND jsonb_array_length(c.receipt->'evidence')>0
          AND jsonb_array_length(c.receipt->'evidence')=jsonb_array_length(
            studio.studio_knowledge_pending_quotes(p_location,p_app,p_user,p_subject,c.receipt))))
    ), history AS MATERIALIZED (
      SELECT h.*,cmd.request->>'action' AS action,m.job_id IS NOT NULL AS maintenance
      FROM studio.studio_knowledge_structure_history h
      JOIN studio.studio_knowledge_commands cmd ON (cmd.location_id,cmd.request_id)=(h.location_id,h.id)
      LEFT JOIN studio.studio_knowledge_maintenance_runs m ON (m.location_id,m.history_id)=(h.location_id,h.id)
      WHERE shared_outline AND (h.location_id,h.subject_id,h.actor_app)=(p_location,p_subject,p_app)
        AND h.created_at>=since_at AND h.created_at<until_at
        AND NOT EXISTS (SELECT FROM unnest(array_append(h.affected_topics,h.topic_id)) t(id)
          WHERE studio.studio_knowledge_topic_scope(p_location,p_subject,t.id) IS DISTINCT FROM 0)
    ), checks AS (
      SELECT c.*,j.status FROM studio.studio_knowledge_maintenance_checks c
      JOIN studio.studio_knowledge_statements st ON (st.location_id,st.id)=(c.location_id,c.statement_id)
      JOIN studio.studio_jobs j ON (j.location_id,j.id)=(c.location_id,c.job_id)
      WHERE (c.location_id,st.subject_id)=(p_location,p_subject) AND c.requested_at>=since_at AND c.requested_at<until_at
        AND studio.studio_knowledge_research_topic_visible(p_location,st.topic_id)
        AND EXISTS (SELECT FROM studio.studio_knowledge_research_evidence e
          WHERE (e.location_id,e.statement_id,e.version)=(c.location_id,c.statement_id,c.revision))
        AND EXISTS (SELECT FROM studio.studio_knowledge_maintenance_watch(p_location,p_subject,st.id,c.revision) w
          WHERE w.id=c.watch_id)
    ), spending AS (
      SELECT count(*) FILTER (WHERE u.status='settled') AS settled,
        sum(u.cost_micros) FILTER (WHERE u.status='settled') AS micros,
        count(*) FILTER (WHERE u.status='reserved') AS unresolved
      FROM studio.studio_ai_usage u
      JOIN studio.studio_jobs j ON (j.location_id,j.id)=(u.location_id,u.dispatch_key)
      JOIN studio.studio_knowledge_topics t ON (t.location_id,t.id::text)=(j.location_id,j.payload->>'topicId')
      WHERE shared_outline AND (u.location_id,t.subject_id)=(p_location,p_subject)
        AND studio.studio_knowledge_research_topic_visible(p_location,t.id)
        AND u.operation='crm.knowledge_synthesis' AND u.reserved_at>=since_at AND u.reserved_at<until_at
        AND NOT studio.studio_knowledge_erasure_fenced(p_location,'job',j.id::text)
    )
    SELECT jsonb_build_object('from',since_at,'through',until_at,
      'jobs',(SELECT jsonb_build_object('total',count(*),'succeeded',count(*) FILTER (WHERE status='succeeded'),
        'failed',count(*) FILTER (WHERE status='failed'),'cancelled',count(*) FILTER (WHERE status='cancelled'),
        'retried',count(*) FILTER (WHERE greatest(j.attempts,u.leases)>1),
        'recovered',count(*) FILTER (WHERE greatest(j.attempts,u.leases)>1 AND status='succeeded'),
        'attempted',count(*) FILTER (WHERE greatest(j.attempts,u.leases)>0),
        'failedAttempted',count(*) FILTER (WHERE greatest(j.attempts,u.leases)>0 AND j.status='failed'),
        'expired',(SELECT count(*) FROM expired),
        'expiredRecovered',count(*) FILTER (WHERE j.id IN (SELECT job_id FROM expired) AND j.status='succeeded'),
        'missingReceipts',coalesce(sum(greatest(j.attempts-coalesce(u.leases,0),0)),0)) FROM jobs j LEFT JOIN usage u ON u.job_id=j.id),
      'usage',(SELECT jsonb_build_object('leases',coalesce(sum(leases),0),'measured',coalesce(sum(measured),0),
        'input',sum(input),'cached',sum(cached),'cachedMeasured',coalesce(sum(cached_measured),0),
        'output',sum(output),'tokens',sum(tokens)) FROM usage),
      'videos',(SELECT jsonb_build_object('total',count(*),'durationKnown',count(*) FILTER (WHERE duration_seconds>0),
        'seconds',sum(duration_seconds) FILTER (WHERE duration_seconds>0),
        'matched',count(*) FILTER (WHERE duration_seconds>0 AND complete_usage),
        'matchedSeconds',sum(duration_seconds) FILTER (WHERE duration_seconds>0 AND complete_usage),
        'matchedTokens',sum(tokens) FILTER (WHERE duration_seconds>0 AND complete_usage)) FROM videos),
      'coverage',(SELECT jsonb_build_object('units',sum(units),'checked',sum(checked),
        'unknownSourceRuns',(SELECT count(*) FROM source_coverage WHERE units=0 OR jsonb_typeof(source_outcome->'units') IS DISTINCT FROM 'array'))
        FROM coverage),
      'review',(SELECT jsonb_build_object('pending',count(*) FILTER (WHERE status='pending'),
        'conflicts',count(*) FILTER (WHERE conflict AND status='pending'),
        'humanKept',count(*) FILTER (WHERE status='applied' AND mode='owner' AND NOT receipt ? 'edit'),
        'humanEdited',count(*) FILTER (WHERE status='applied' AND mode='owner' AND receipt ? 'edit'),
        'humanSkipped',count(*) FILTER (WHERE status='dismissed' AND human_skip),
        'otherDismissed',count(*) FILTER (WHERE status='dismissed' AND NOT human_skip),
        'automatic',count(*) FILTER (WHERE status='applied' AND mode='auto'),
        'autoAdd',count(*) FILTER (WHERE status='applied' AND mode='auto' AND kind='add'),
        'autoConfirm',count(*) FILTER (WHERE status='applied' AND mode='auto' AND kind='confirm'),
        'humanUndone',count(*) FILTER (WHERE mode='owner' AND id IN (SELECT reverts_change_id FROM undos)),
        'autoUndone',count(*) FILTER (WHERE mode='auto' AND id IN (SELECT reverts_change_id FROM undos)),
        'changes',count(*)+(SELECT count(*) FROM undos u WHERE u.reverts_change_id IN (SELECT id FROM decisions))) FROM decisions),
      'effects',(SELECT jsonb_build_object('effects',count(*),'statements',count(DISTINCT statement_id))
        FROM effects WHERE origin IN (SELECT id FROM decisions)),
      'citations',(SELECT jsonb_build_object('total',count(*),
        'verified',count(*) FILTER (WHERE position_valid),
        'unverified',count(*) FILTER (WHERE position_valid IS FALSE))
        FROM citations WHERE origin IN (SELECT id FROM decisions)),
      'editorialUnits',(SELECT count(DISTINCT o.unit)
        FROM studio.studio_knowledge_editorial_observations_for(p_location,p_app,p_user,p_subject,member) o
        WHERE o.at>=since_at AND o.at<until_at AND o.active AND o.change_id IN (
          SELECT id FROM decisions UNION ALL SELECT id FROM undos WHERE reverts_change_id IN (SELECT id FROM decisions))),
      'maintenance',CASE WHEN shared_outline THEN (SELECT jsonb_build_object('total',count(*),'scheduled',count(consent_at),
        'failed',count(*) FILTER (WHERE j.status='failed'),'cancelled',count(*) FILTER (WHERE j.status='cancelled'),
        'unchanged',count(*) FILTER (WHERE m.outcome='unchanged'),'pending',count(*) FILTER (WHERE m.outcome='pending'),
        'stale',count(*) FILTER (WHERE m.outcome='stale'),'dismissed',count(*) FILTER (WHERE m.outcome='dismissed'),
        'applied',count(*) FILTER (WHERE m.outcome='applied'),
        'inProgress',count(*) FILTER (WHERE m.outcome IS NULL AND j.status IN ('queued','running')))
        FROM maintenance m JOIN studio.studio_jobs j ON (j.location_id,j.id)=(m.location_id,m.job_id)) END,
      'structure',CASE WHEN shared_outline THEN (SELECT jsonb_build_object(
        'changes',count(*) FILTER (WHERE operation IN ('rename','split','move','merge')),
        'approved',count(*) FILTER (WHERE maintenance AND action='maintenance.approved'),
        'automatic',count(*) FILTER (WHERE maintenance AND action='topic_structure'),
        'autoUndone',count(*) FILTER (WHERE operation='undo' AND reverts IN (
          SELECT id FROM history WHERE maintenance AND action='topic_structure')),
        'undone',count(*) FILTER (WHERE operation='undo' AND reverts IN (
          SELECT id FROM history WHERE operation IN ('rename','split','move','merge')))) FROM history) END,
      'checks',(SELECT jsonb_build_object('facts',count(*),'jobs',count(DISTINCT job_id),
        'finished',count(DISTINCT job_id) FILTER (WHERE status='succeeded')) FROM checks),
      'spending',CASE WHEN shared_outline THEN (SELECT to_jsonb(s) FROM spending s) END
    )
  );
END $$;

REVOKE ALL ON FUNCTION studio.studio_knowledge_subject_quality(text,text,text,uuid)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_knowledge_subject_quality(text,text,text,uuid) TO service_role;
