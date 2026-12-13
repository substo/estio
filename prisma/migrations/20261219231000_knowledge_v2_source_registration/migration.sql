-- A detached registration keeps its identity and authorization for historical evidence.
ALTER TABLE studio.studio_knowledge_subject_sources
  ADD COLUMN detached_at timestamptz,
  ADD COLUMN binned_at timestamptz,
  ADD COLUMN resume_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN retired_at timestamptz,
  ADD CONSTRAINT studio_knowledge_source_inactive CHECK (
    NOT enabled OR (detached_at IS NULL AND binned_at IS NULL AND retired_at IS NULL)
  );

DROP INDEX studio.studio_knowledge_subject_sources_name_key;
CREATE UNIQUE INDEX studio_knowledge_subject_sources_name_key
  ON studio.studio_knowledge_subject_sources(location_id,coalesce(subject_id,'00000000-0000-0000-0000-000000000000'::uuid),kind,name)
  WHERE watch_id IS NULL AND library_record_id IS NULL AND retired_at IS NULL;

-- Calendar and manual paths still use the same watch. Clearing its token fences a late collector.
CREATE FUNCTION studio.studio_guard_knowledge_watch_registration() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NEW.enabled AND EXISTS (
    SELECT FROM studio.studio_knowledge_subject_sources
    WHERE (location_id,watch_id)=(NEW.location_id,NEW.id)
      AND (detached_at IS NOT NULL OR binned_at IS NOT NULL OR retired_at IS NOT NULL)
  ) THEN RAISE EXCEPTION 'Reattach or restore this source first' USING ERRCODE='KW008'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER studio_guard_knowledge_watch_registration BEFORE UPDATE ON studio.studio_knowledge_watches
FOR EACH ROW EXECUTE FUNCTION studio.studio_guard_knowledge_watch_registration();

-- Imports track their originating watch. Access to an imported record remains independent of the watch.
CREATE FUNCTION studio.studio_knowledge_source_imports(p_location text,p_watch uuid)
RETURNS SETOF studio.studio_records LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT r.* FROM studio.studio_records r WHERE r.location_id=p_location AND r.kind='reference'
    AND r.payload#>>'{knowledgeWatch,id}'=p_watch::text
$$;

CREATE FUNCTION studio.studio_knowledge_source_impact(p_location text,p_bindings uuid[],p_records uuid[])
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
WITH excerpts AS MATERIALIZED (
  SELECT x.id FROM studio.studio_knowledge_excerpts x
  WHERE x.location_id=p_location AND x.source_id=ANY(p_bindings)
), evidence AS MATERIALIZED (
  SELECT e.statement_id,e.revision_no,e.evidence_id,e.relation,s.subject_id,c.source_binding_id
  FROM studio.studio_knowledge_statement_evidence e
  JOIN studio.studio_knowledge_statements s ON (s.location_id,s.id)=(e.location_id,e.statement_id)
  LEFT JOIN studio.studio_knowledge_citation_snapshots c ON (c.location_id,c.statement_id,c.revision_no,c.evidence_id)=(e.location_id,e.statement_id,e.revision_no,e.evidence_id)
  WHERE e.location_id=p_location AND (e.source_id=ANY(p_records) OR e.excerpt_id IN (SELECT id FROM excerpts)
    OR c.source_binding_id=ANY(p_bindings))
), affected AS (
  SELECT DISTINCT h.id,h.head_revision,h.subject_id
  FROM studio.studio_knowledge_statements h JOIN evidence e ON (h.id,h.head_revision)=(e.statement_id,e.revision_no)
  WHERE h.location_id=p_location AND h.status='approved' AND h.superseded_by IS NULL
), sole AS (
  SELECT h.id FROM affected h
  WHERE EXISTS (SELECT FROM evidence e WHERE (e.statement_id,e.revision_no)=(h.id,h.head_revision)
    AND e.relation IN ('supports','unspecified','support'))
  AND NOT EXISTS (
    SELECT FROM studio.studio_knowledge_statement_evidence other
    WHERE (other.location_id,other.statement_id,other.revision_no)=(p_location,h.id,h.head_revision)
      AND other.relation IN ('supports','unspecified','support')
      AND NOT EXISTS (SELECT FROM evidence e WHERE (e.statement_id,e.revision_no,e.evidence_id)=
          (other.statement_id,other.revision_no,other.evidence_id))
  )
), jobs AS (
  SELECT j.id,j.status,j.lease_token FROM studio.studio_knowledge_agent_intakes i
  JOIN studio.studio_jobs j ON (j.location_id,j.id)=(i.location_id,i.job_id)
  WHERE i.location_id=p_location AND (i.source_id=ANY(p_records) OR i.source_id IN (SELECT id FROM excerpts))
    AND j.status IN ('queued','running')
)
SELECT jsonb_build_object(
  'libraryItems',cardinality(p_records),'statements',(SELECT count(*) FROM affected),
  'citations',(SELECT count(*) FROM evidence),'soleSupport',(SELECT count(*) FROM sole),
  'subjects',(SELECT count(DISTINCT subject_id) FROM evidence),
  'restrictedSources',(SELECT count(*) FROM studio.studio_knowledge_subject_sources
    WHERE location_id=p_location AND id=ANY(p_bindings) AND visibility='restricted'),
  'activeJobs',(SELECT count(*) FROM jobs),
  'soleStatementIds',to_jsonb(ARRAY(SELECT id FROM sole ORDER BY id)),
  'stamp',encode(sha256(convert_to(jsonb_build_array(
    (SELECT jsonb_agg(id ORDER BY id) FROM excerpts),
    (SELECT jsonb_agg(to_jsonb(e) ORDER BY statement_id,revision_no,evidence_id) FROM evidence e),
    (SELECT jsonb_agg(to_jsonb(h) ORDER BY id) FROM affected h),
    (SELECT jsonb_agg(id ORDER BY id) FROM sole),
    (SELECT jsonb_agg(to_jsonb(j) ORDER BY id) FROM jobs j),
    (SELECT jsonb_agg(jsonb_build_array(id,version,deleted_at,payload->>'visibility') ORDER BY id)
      FROM studio.studio_records WHERE location_id=p_location AND id=ANY(p_records)),
    (SELECT jsonb_agg(jsonb_build_array(id,visibility) ORDER BY id)
      FROM studio.studio_knowledge_subject_sources WHERE location_id=p_location AND id=ANY(p_bindings))
  )::text,'UTF8')),'hex'))
$$;

CREATE FUNCTION studio.studio_knowledge_watch_impact(p_location text,p_app text,p_user text,p_subject uuid,p_watch uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w studio.studio_knowledge_watches; s studio.studio_knowledge_subject_sources; imports uuid[]; impact jsonb;
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
  SELECT * INTO w FROM studio.studio_knowledge_watches WHERE (location_id,subject_id,id)=(p_location,p_subject,p_watch)
    AND source_type<>'code_changes' AND NOT target ? '_learning';
  SELECT * INTO s FROM studio.studio_knowledge_subject_sources WHERE (location_id,subject_id,watch_id)=(p_location,p_subject,w.id);
  IF s.id IS NULL OR s.retired_at IS NOT NULL THEN RETURN NULL; END IF;
  SELECT coalesce(array_agg(id),'{}') INTO imports FROM studio.studio_knowledge_source_imports(p_location,p_watch);
  impact:=studio.studio_knowledge_source_impact(p_location,ARRAY[s.id]||ARRAY(
    SELECT id FROM studio.studio_knowledge_subject_sources WHERE location_id=p_location AND library_record_id=ANY(imports)),imports);
  RETURN (impact-'soleStatementIds')||jsonb_build_object('enabled',w.enabled,'detached',s.detached_at IS NOT NULL,'binned',s.binned_at IS NOT NULL,
    'stamp',encode(sha256(convert_to(jsonb_build_array(to_jsonb(w),to_jsonb(s),impact)::text,'UTF8')),'hex'));
END $$;

-- Job leases are revoked under their row locks. A completion which has already committed changes the impact.
CREATE FUNCTION studio.studio_cancel_knowledge_source_intake(p_location text,p_subject uuid,p_bindings uuid[],p_records uuid[])
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  UPDATE studio.studio_jobs j
  SET status='cancelled',lease_token=NULL,lease_owner=NULL,lease_expires_at=NULL,
    finished_at=clock_timestamp(),updated_at=clock_timestamp(),last_error_code='knowledge_source_inactive'
  FROM studio.studio_knowledge_agent_intakes i
  WHERE (i.location_id,i.job_id)=(j.location_id,j.id) AND i.location_id=p_location
    AND j.status IN ('queued','running') AND (p_subject IS NULL OR j.payload->>'subjectId'=p_subject::text)
    AND (i.source_id=ANY(p_records) OR EXISTS (
      SELECT FROM studio.studio_knowledge_excerpts x
      WHERE (x.location_id,x.id)=(i.location_id,i.source_id) AND x.source_id=ANY(p_bindings)))
$$;

CREATE FUNCTION studio.studio_change_knowledge_watch_registration(
  p_location text,p_app text,p_user text,p_subject uuid,p_watch uuid,p_request uuid,p_action text,p_stamp text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s studio.studio_knowledge_subject_sources; w studio.studio_knowledge_watches;
  impact jsonb; command jsonb; result jsonb; next_enabled boolean;
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
  IF p_request IS NULL OR p_action IS NULL OR p_action NOT IN ('off','on','detach','reattach','bin','restore') THEN
    RAISE EXCEPTION 'Invalid source action' USING ERRCODE='22023';
  END IF;
  command:=jsonb_build_object('actor',p_user,'app',p_app,'action','watch.registration.'||p_action,
    'subject',p_subject,'watch',p_watch,'stamp',p_stamp);
  SELECT * INTO w FROM studio.studio_knowledge_watches WHERE (location_id,subject_id,id)=(p_location,p_subject,p_watch) FOR UPDATE;
  SELECT * INTO s FROM studio.studio_knowledge_subject_sources WHERE (location_id,subject_id,watch_id)=(p_location,p_subject,w.id) FOR UPDATE;
  result:=studio.studio_knowledge_request_replay(p_location,p_request,command);
  IF result IS NOT NULL THEN RETURN result; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0));
  -- Lock current intakes before checking impact. Competing completion can retry after deadlock detection.
  PERFORM 1 FROM studio.studio_jobs j JOIN studio.studio_knowledge_agent_intakes i ON (i.location_id,i.job_id)=(j.location_id,j.id)
  WHERE j.location_id=p_location AND j.status IN ('queued','running')
    AND j.payload->>'subjectId'=p_subject::text AND (i.source_id IN (
      SELECT id FROM studio.studio_knowledge_excerpts WHERE (location_id,source_id)=(p_location,s.id))
      OR i.source_id IN (SELECT id FROM studio.studio_knowledge_source_imports(p_location,p_watch)))
  ORDER BY j.id FOR UPDATE OF j;
  impact:=studio.studio_knowledge_watch_impact(p_location,p_app,p_user,p_subject,p_watch);
  IF impact IS NULL THEN RETURN '{"outcome":"unavailable"}'; END IF;
  IF impact->>'stamp' IS DISTINCT FROM p_stamp THEN RETURN jsonb_build_object('outcome','stale','impact',impact); END IF;
  IF (s.binned_at IS NOT NULL AND p_action<>'restore') OR
     (s.detached_at IS NOT NULL AND p_action NOT IN ('reattach','bin','restore')) THEN
    RETURN '{"outcome":"unavailable"}';
  END IF;
  IF p_action='restore' AND s.binned_at IS NULL THEN RETURN '{"outcome":"ok"}'; END IF;
  next_enabled:=CASE p_action WHEN 'restore' THEN s.resume_enabled AND s.detached_at IS NULL
    WHEN 'on' THEN true WHEN 'reattach' THEN false ELSE false END;
  IF next_enabled AND w.source_type='agent_conversations' AND NOT EXISTS (
    SELECT FROM studio.studio_devices d JOIN studio.studio_location_members m
      ON (m.location_id,m.location_app,m.clerk_user_id)=(d.location_id,d.app,d.created_by)
    WHERE d.location_id=p_location AND d.app=p_app AND d.created_by=w.target#>>'{_watch,actor}'
      AND d.revoked_at IS NULL AND m.role IN ('owner','admin')
      AND d.report->>'knowledgeConversationsVersion'='1'
      AND (d.report->'knowledgeConversationCheckouts') ? (w.target->>'repoPath')
  ) THEN next_enabled:=false; END IF;
  UPDATE studio.studio_knowledge_subject_sources SET
    enabled=CASE WHEN next_enabled THEN enabled ELSE false END,
    detached_at=CASE WHEN p_action='detach' THEN coalesce(detached_at,clock_timestamp()) WHEN p_action='reattach' THEN NULL ELSE detached_at END,
    binned_at=CASE WHEN p_action='bin' THEN clock_timestamp() WHEN p_action='restore' THEN NULL ELSE binned_at END,
    resume_enabled=CASE WHEN p_action='bin' THEN w.enabled WHEN p_action='restore' THEN false ELSE resume_enabled END
  WHERE (location_id,id)=(p_location,s.id);
  UPDATE studio.studio_knowledge_watches SET enabled=next_enabled,
    target=CASE WHEN target ? '_watch' THEN jsonb_set(target,'{_watch}',(target->'_watch')-ARRAY['token','leaseUntil','quickTest']) ELSE target END,
    next_run_at=CASE WHEN next_enabled THEN clock_timestamp() ELSE next_run_at END
  WHERE (location_id,id)=(p_location,w.id);
  IF NOT next_enabled THEN
    PERFORM studio.studio_cancel_knowledge_source_intake(p_location,p_subject,ARRAY[s.id],
      ARRAY(SELECT id FROM studio.studio_knowledge_source_imports(p_location,p_watch)));
  END IF;
  result:=jsonb_build_object('outcome','ok','enabled',next_enabled);
  INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result) VALUES(p_location,p_request,command,result);
  RETURN result;
END $$;

REVOKE ALL ON FUNCTION studio.studio_guard_knowledge_watch_registration(),studio.studio_knowledge_source_imports(text,uuid),
  studio.studio_knowledge_source_impact(text,uuid[],uuid[]),studio.studio_knowledge_watch_impact(text,text,text,uuid,uuid),
  studio.studio_cancel_knowledge_source_intake(text,uuid,uuid[],uuid[]),
  studio.studio_change_knowledge_watch_registration(text,text,text,uuid,uuid,uuid,text,text)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_knowledge_watch_impact(text,text,text,uuid,uuid),
  studio.studio_change_knowledge_watch_registration(text,text,text,uuid,uuid,uuid,text,text) TO service_role;

-- Keep the watch authorization through intake insertion, so disabling can revoke every committed lease.
CREATE OR REPLACE FUNCTION studio.studio_check_knowledge_intake(p_location text,p_subject uuid,p_watch uuid,p_authority text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF p_authority IS NULL OR NOT p_authority=ANY(studio.studio_knowledge_authorities()) THEN
    RAISE EXCEPTION 'Invalid evidence authority' USING ERRCODE='22023';
  END IF;
  IF NOT EXISTS (SELECT FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=p_subject AND subject_id=id) THEN
    RAISE EXCEPTION 'Subject unavailable' USING ERRCODE='P0002';
  END IF;
  IF p_watch IS NOT NULL THEN
    PERFORM 1 FROM studio.studio_knowledge_watches
    WHERE (location_id,id,subject_id,authority)=(p_location,p_watch,p_subject,p_authority) AND enabled FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Watch unavailable' USING ERRCODE='P0002'; END IF;
  END IF;
END $$;

DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_knowledge_ensure_source(text,uuid,text,text,jsonb,uuid,uuid)'::regprocedure);
  patched:=replace(def,'AND watch_id IS NULL AND library_record_id IS NULL;',
    'AND watch_id IS NULL AND library_record_id IS NULL AND retired_at IS NULL;');
  IF patched=def THEN RAISE EXCEPTION 'Missing live source lookup'; END IF;
  EXECUTE patched;
END $migration$;
