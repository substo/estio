ALTER TABLE studio.studio_knowledge_paste_versions ADD UNIQUE (location_id, submission_id, id);
ALTER TABLE studio.studio_jobs ADD UNIQUE (location_id, id);

CREATE TABLE studio.studio_knowledge_paste_runs (
  location_id text NOT NULL REFERENCES public."Location"(id),
  submission_id uuid NOT NULL,
  version_id uuid NOT NULL,
  job_id uuid NOT NULL,
  next_ordinal integer NOT NULL DEFAULT 0 CHECK (next_ordinal >= 0),
  read_lease uuid,
  staged jsonb NOT NULL DEFAULT '{}',
  redacted_units jsonb NOT NULL,
  PRIMARY KEY (location_id, submission_id),
  UNIQUE (location_id, version_id),
  UNIQUE (location_id, job_id),
  FOREIGN KEY (location_id, submission_id, version_id)
    REFERENCES studio.studio_knowledge_paste_versions(location_id, submission_id, id),
  FOREIGN KEY (location_id, job_id) REFERENCES studio.studio_jobs(location_id, id)
);

CREATE TABLE studio.studio_knowledge_paste_sections (
  location_id text NOT NULL REFERENCES public."Location"(id),
  version_id uuid NOT NULL,
  ordinal integer NOT NULL,
  lease_token uuid NOT NULL,
  request jsonb NOT NULL,
  outcomes jsonb NOT NULL,
  PRIMARY KEY (location_id, version_id, ordinal),
  FOREIGN KEY (location_id, version_id) REFERENCES studio.studio_knowledge_paste_runs(location_id, version_id),
  FOREIGN KEY (location_id, version_id, ordinal)
    REFERENCES studio.studio_knowledge_paste_units(location_id, version_id, ordinal)
);

ALTER TABLE studio.studio_knowledge_paste_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio.studio_knowledge_paste_sections ENABLE ROW LEVEL SECURITY;

-- PostgreSQL text cannot hold NUL. Substitute it in display only, and preserve the original byte offsets.
CREATE FUNCTION studio.studio_knowledge_paste_text(p_body bytea) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path = '' AS $$
  SELECT convert_from(decode(regexp_replace(encode(p_body, 'escape'),
    $pattern$(?<!\\)((?:\\\\)*)\\000$pattern$, $replacement$\1�$replacement$, 'g'), 'escape'), 'UTF8')
$$;

-- The web route supplies an offset-preserving display after redacting the whole paste.
-- Keep it separate from the exact bytes so an earlier storage-only request can replay safely.
CREATE FUNCTION studio.studio_queue_knowledge_intake(
  p_location text, p_app text, p_actor text, p_subject uuid, p_topic uuid, p_submission uuid, p_content bytea, p_display text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  saved_version uuid;
  job uuid;
  unit record;
  unit_text text;
  display_unit text;
  char_start integer := 1;
  redacted_units jsonb := '{}';
BEGIN
  PERFORM studio.studio_queue_knowledge_intake(p_location, p_app, p_actor, p_subject, p_topic, p_submission, p_content);
  IF EXISTS (SELECT 1 FROM studio.studio_knowledge_paste_runs WHERE location_id = p_location AND submission_id = p_submission) THEN
    RETURN p_submission;
  END IF;
  SELECT id INTO STRICT saved_version FROM studio.studio_knowledge_paste_versions
  WHERE location_id = p_location AND submission_id = p_submission;
  FOR unit IN SELECT u.ordinal, u.body FROM studio.studio_knowledge_paste_units u
    WHERE u.location_id = p_location AND u.version_id = saved_version ORDER BY u.ordinal
  LOOP
    unit_text := studio.studio_knowledge_paste_text(unit.body);
    display_unit := substr(p_display, char_start, char_length(unit_text));
    IF char_length(display_unit) IS DISTINCT FROM char_length(unit_text) THEN
      RAISE EXCEPTION 'Invalid paste display length' USING ERRCODE = '22023';
    END IF;
    IF display_unit IS DISTINCT FROM unit_text THEN
      redacted_units := redacted_units || jsonb_build_object(unit.ordinal::text, display_unit);
    END IF;
    char_start := char_start + char_length(unit_text);
  END LOOP;
  IF char_start <> char_length(p_display) + 1 THEN
    RAISE EXCEPTION 'Invalid paste display length' USING ERRCODE = '22023';
  END IF;
  job := (studio.studio_enqueue_job(p_location, 'studio.knowledge_agent', jsonb_build_object(
    'subjectId', p_subject, 'topicId', coalesce(p_topic, p_subject), 'sourceRevisionId', saved_version,
    'pasteSubmissionId', p_submission, 'promptVersion', 'studio.knowledge-agent.v1'),
    'knowledge-paste:' || p_submission, p_actor)).id;
  -- A waiting paste is never eligible for the hosted worker.
  UPDATE studio.studio_jobs SET run_after = 'infinity' WHERE id = job;
  INSERT INTO studio.studio_knowledge_paste_runs (location_id, submission_id, version_id, job_id, redacted_units)
  VALUES (p_location, p_submission, saved_version, job, redacted_units);
  RETURN p_submission;
END $$;

CREATE FUNCTION studio.studio_knowledge_paste_part_id(p_version uuid, p_ordinal integer) RETURNS uuid
LANGUAGE sql IMMUTABLE STRICT SET search_path = '' AS $$
  SELECT md5('knowledge-paste-part:' || p_version || ':' || p_ordinal)::uuid
$$;

-- Bind or rebind only the requester's job, on a fresh claim from a capable paired device.
-- The main Knowledge claim grants the lease and refreshes its capability.
CREATE FUNCTION studio.studio_prepare_knowledge_paste_claim(d studio.studio_devices) RETURNS uuid
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  j studio.studio_jobs;
  plan jsonb;
BEGIN
  IF d.report->>'knowledgeAgentPasteVersion' IS DISTINCT FROM '1'
    OR NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_agent_locations WHERE location_id = d.location_id) THEN
    RETURN NULL;
  END IF;
  plan := studio.studio_knowledge_agent_route(d);
  IF coalesce(jsonb_array_length(plan->'candidates'), 0) = 0 THEN RETURN NULL; END IF;
  PERFORM studio.studio_lock_knowledge_actor(d.location_id, d.app, d.created_by, false);
  SELECT dev.* INTO d FROM studio.studio_devices dev WHERE dev.id = d.id AND dev.revoked_at IS NULL FOR UPDATE;
  IF NOT FOUND OR EXISTS (SELECT 1 FROM studio.studio_jobs WHERE device_id = d.id
    AND status = 'running' AND lease_expires_at > clock_timestamp()) THEN RETURN NULL; END IF;
  SELECT jobs.* INTO j
  FROM studio.studio_jobs jobs
  JOIN studio.studio_knowledge_paste_runs r ON (r.location_id, r.job_id) = (jobs.location_id, jobs.id)
  JOIN studio.studio_knowledge_paste_submissions s ON (s.location_id, s.id) = (r.location_id, r.submission_id)
  WHERE s.location_id = d.location_id AND s.actor_app = d.app AND s.actor_clerk_user_id = d.created_by
    AND jobs.created_by_clerk_user_id = d.created_by
    AND (jobs.status = 'queued' AND (jobs.run_after <= clock_timestamp() OR jobs.run_after = 'infinity')
      OR jobs.status = 'running' AND jobs.lease_expires_at <= clock_timestamp())
  ORDER BY jobs.created_at, jobs.id LIMIT 1 FOR UPDATE OF jobs SKIP LOCKED;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF j.status = 'running' THEN
    INSERT INTO studio.studio_job_events(job_id, location_id, attempt, event, worker_id, error_code)
    VALUES (j.id, j.location_id, j.attempts, 'lease_expired', j.lease_owner, 'worker_lease_expired');
    IF j.attempts >= j.max_attempts THEN
      UPDATE studio.studio_jobs SET status = 'failed', lease_owner = NULL, lease_token = NULL, lease_expires_at = NULL,
        last_error_code = 'worker_lease_expired', last_error_message = 'The Mac stopped before finishing this section.',
        finished_at = clock_timestamp(), updated_at = clock_timestamp() WHERE id = j.id;
      RETURN NULL;
    END IF;
  END IF;
  UPDATE studio.studio_jobs SET status = 'queued', execution_target = 'device', device_id = d.id, route = plan,
    run_after = statement_timestamp(), lease_owner = NULL, lease_token = NULL, lease_expires_at = NULL,
    updated_at = clock_timestamp() WHERE id = j.id;
  RETURN j.id;
END $$;

CREATE FUNCTION studio.studio_knowledge_paste_tool(j studio.studio_jobs, p_tool text, a jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  r studio.studio_knowledge_paste_runs;
  u studio.studio_knowledge_paste_units;
  s studio.studio_knowledge_paste_sections;
  intake studio.studio_knowledge_agent_intakes;
  part_id uuid;
  proposal jsonb;
  receipt uuid;
  selected jsonb;
  skipped text;
  final_section boolean;
  source_bytes integer;
BEGIN
  SELECT * INTO STRICT r FROM studio.studio_knowledge_paste_runs
  WHERE location_id = j.location_id AND job_id = j.id FOR UPDATE;
  SELECT * INTO s FROM studio.studio_knowledge_paste_sections
  WHERE location_id = r.location_id AND version_id = r.version_id
    AND ordinal = r.next_ordinal - 1 AND lease_token = j.lease_token;
  IF p_tool IN ('list_outline', 'search_knowledge', 'read_section')
    OR (p_tool = 'read_source_chunk' AND a->>'sourceRevisionId' IS DISTINCT FROM r.version_id::text) THEN
    RETURN studio.studio_knowledge_read(j.location_id, (j.payload->>'subjectId')::uuid, p_tool, a);
  END IF;

  SELECT * INTO u FROM studio.studio_knowledge_paste_units
  WHERE location_id = r.location_id AND version_id = r.version_id AND ordinal = r.next_ordinal;
  SELECT byte_length INTO STRICT source_bytes FROM studio.studio_knowledge_paste_versions
  WHERE location_id = r.location_id AND submission_id = r.submission_id AND id = r.version_id;
  IF p_tool = 'read_source_chunk' AND (u.ordinal IS NULL OR s.ordinal IS NOT NULL) THEN
    RETURN jsonb_build_object('completeRequested', true, 'coverage', CASE WHEN u.ordinal IS NULL THEN 'complete' ELSE 'partial' END);
  END IF;

  IF p_tool = 'complete_intake' AND s.ordinal IS NOT NULL THEN
    IF s.request IS DISTINCT FROM a THEN RAISE EXCEPTION 'Section already checkpointed' USING ERRCODE = 'KA004'; END IF;
    RETURN jsonb_build_object('completeRequested', true, 'coverage', CASE WHEN u.ordinal IS NULL THEN 'complete' ELSE 'partial' END);
  END IF;
  IF u.ordinal IS NULL OR s.ordinal IS NOT NULL THEN
    RAISE EXCEPTION 'Section already checkpointed' USING ERRCODE = 'KA004';
  END IF;
  part_id := studio.studio_knowledge_paste_part_id(r.version_id, u.ordinal);
  final_section := u.byte_start + octet_length(u.body) = source_bytes;

  CASE p_tool
  WHEN 'read_source_chunk' THEN
    IF a ? 'cursor' OR (a ? 'chunkId' AND a->>'chunkId' IS DISTINCT FROM part_id::text) THEN
      RAISE EXCEPTION 'Only the current paste section can be read' USING ERRCODE = 'KA005';
    END IF;
    UPDATE studio.studio_knowledge_paste_runs SET
      staged = CASE WHEN read_lease = j.lease_token THEN staged ELSE '{}' END, read_lease = j.lease_token
    WHERE location_id = r.location_id AND submission_id = r.submission_id;
    RETURN jsonb_build_object('sourceRevisionId', r.version_id, 'chunkId', part_id, 'partId', part_id,
      'text', coalesce(r.redacted_units->>u.ordinal::text, studio.studio_knowledge_paste_text(u.body)), 'ordinal', u.ordinal,
      'startByte', u.byte_start, 'endByte', u.byte_start + octet_length(u.body), 'sourceBytes', source_bytes,
      'nextCursor', NULL, 'coverage', CASE WHEN final_section THEN 'complete' ELSE 'partial' END);
  WHEN 'propose_change' THEN
    IF r.read_lease IS DISTINCT FROM j.lease_token THEN RAISE EXCEPTION 'Read the section first' USING ERRCODE = 'KA003'; END IF;
    proposal := r.staged->(a->>'requestKey');
    IF proposal IS NOT NULL THEN
      IF proposal->'input' IS DISTINCT FROM a THEN RAISE EXCEPTION 'Request key already used' USING ERRCODE = 'KA004'; END IF;
    ELSE
      IF (SELECT count(*) FROM jsonb_object_keys(r.staged)) >= 20 THEN
        RAISE EXCEPTION 'Section proposal limit reached' USING ERRCODE = 'KA006';
      END IF;
      intake.id := r.version_id;
      intake.read_parts := ARRAY[part_id];
      receipt := md5(part_id || ':' || (a->>'requestKey'))::uuid;
      proposal := studio.studio_knowledge_agent_proposal(j, intake, NULL, a) || jsonb_build_object('proposalId', receipt);
      UPDATE studio.studio_knowledge_paste_runs SET staged = staged || jsonb_build_object(a->>'requestKey', proposal)
      WHERE location_id = r.location_id AND submission_id = r.submission_id;
    END IF;
    RETURN jsonb_build_object('proposalId', proposal->'proposalId', 'affectedSections',
      jsonb_build_array(a->'targetTopicId') || coalesce(a->'targetIds', '[]'));
  WHEN 'complete_intake' THEN
    SELECT coalesce(jsonb_agg(p.value ORDER BY p.value->>'proposalId'), '[]') INTO selected
    FROM jsonb_each(r.staged) p WHERE (a->'proposalIds') ? (p.value->>'proposalId');
    skipped := coalesce(a->'skipReasons'->>part_id::text, a->>'skipReason');
    IF r.read_lease IS DISTINCT FROM j.lease_token OR a->'processedPartIds' IS DISTINCT FROM jsonb_build_array(part_id)
      OR a ? 'supersededProposalIds'
      OR EXISTS (SELECT 1 FROM jsonb_object_keys(coalesce(a->'skipReasons', '{}')) k WHERE k <> part_id::text)
      OR jsonb_array_length(selected) IS DISTINCT FROM jsonb_array_length(a->'proposalIds')
      OR (selected = '[]' AND coalesce(char_length(btrim(skipped)), 0) NOT BETWEEN 1 AND 400) THEN
      RAISE EXCEPTION 'Include the current part and its receipts or skip reason' USING ERRCODE = 'KA007';
    END IF;
    INSERT INTO studio.studio_knowledge_paste_sections (location_id, version_id, ordinal, lease_token, request, outcomes)
    VALUES (r.location_id, r.version_id, u.ordinal, j.lease_token, a,
      jsonb_build_object('proposals', selected, 'skipReason', CASE WHEN selected = '[]' THEN skipped END));
    UPDATE studio.studio_knowledge_paste_runs SET next_ordinal = next_ordinal + 1, read_lease = NULL, staged = '{}'
    WHERE location_id = r.location_id AND submission_id = r.submission_id;
    -- A saved section earns a fresh retry budget even when delivery of completion fails.
    UPDATE studio.studio_jobs SET attempts = 0 WHERE id = j.id;
    RETURN jsonb_build_object('completeRequested', true, 'coverage', CASE WHEN final_section THEN 'complete' ELSE 'partial' END);
  ELSE
    RAISE EXCEPTION 'Tool unavailable for paste intake' USING ERRCODE = 'KA004';
  END CASE;
END $$;

-- Finish the current lease. A partial checkpoint returns the same job to the queue.
CREATE FUNCTION studio.studio_complete_knowledge_paste(j studio.studio_jobs, p_result jsonb) RETURNS boolean
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  r studio.studio_knowledge_paste_runs;
  section_exists boolean;
BEGIN
  SELECT * INTO STRICT r FROM studio.studio_knowledge_paste_runs WHERE location_id = j.location_id AND job_id = j.id FOR UPDATE;
  SELECT EXISTS (SELECT 1 FROM studio.studio_knowledge_paste_units
    WHERE location_id = r.location_id AND version_id = r.version_id AND ordinal = r.next_ordinal) INTO section_exists;
  IF (p_result->>'checkpointOnly' = 'true' AND section_exists)
    OR (p_result->>'checkpointOnly' IS DISTINCT FROM 'true'
    AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(j.route->'candidates') step
      WHERE step->>'kind' = 'device_' || (p_result->>'provider')
        AND coalesce(step->>'model', 'native-default') = p_result->>'model')) THEN
    RAISE EXCEPTION 'Provider was not admitted for this lease' USING ERRCODE = 'KA007';
  END IF;
  IF NOT section_exists THEN
    RETURN studio.studio_complete_job(j.id, j.lease_owner, j.lease_token, jsonb_build_object('processedSections', r.next_ordinal));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_paste_sections
    WHERE location_id = r.location_id AND version_id = r.version_id
      AND ordinal = r.next_ordinal - 1 AND lease_token = j.lease_token) THEN
    RAISE EXCEPTION 'No checkpoint for this lease' USING ERRCODE = 'KA007';
  END IF;
  UPDATE studio.studio_jobs SET status = 'queued', lease_owner = NULL, lease_expires_at = NULL,
    run_after = clock_timestamp(), updated_at = clock_timestamp()
  WHERE id = j.id AND lease_expires_at > clock_timestamp();
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO studio.studio_job_events(job_id, location_id, attempt, event, worker_id)
  VALUES (j.id, j.location_id, j.attempts, 'requeued', j.lease_owner);
  RETURN true;
END $$;

DO $migration$
DECLARE def text; patched text;
BEGIN
  -- Use the same version/placement/citation validation as every Knowledge agent proposal.
  def := pg_get_functiondef('studio.studio_knowledge_agent_proposal(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)'::regprocedure);
  patched := replace(def, $old$ELSIF ref ? 'chunkId' THEN$old$, $new$
   ELSIF ref ? 'chunkId' AND j.payload ? 'pasteSubmissionId' THEN
     DECLARE
       unit studio.studio_knowledge_paste_units;
       quote_body bytea := convert_to(ref->>'quote', 'UTF8');
       start_byte integer;
       display text;
       start_char integer;
     BEGIN
       SELECT u.* INTO unit FROM studio.studio_knowledge_paste_units u
       JOIN studio.studio_knowledge_paste_runs r ON (r.location_id, r.version_id) = (u.location_id, u.version_id)
       WHERE r.location_id = j.location_id AND r.job_id = j.id AND u.ordinal = r.next_ordinal
         AND studio.studio_knowledge_paste_part_id(u.version_id, u.ordinal) = (ref->>'chunkId')::uuid;
       IF NOT FOUND OR quote_body IS NULL OR octet_length(quote_body) = 0 THEN
         RAISE EXCEPTION 'Cite an exact quote from the current part' USING ERRCODE = 'KA003';
       END IF;
       start_byte := position(quote_body IN unit.body) - 1;
       IF start_byte < 0 OR position(quote_body IN substring(unit.body FROM start_byte + 2)) > 0 THEN
         RAISE EXCEPTION 'Cite a unique exact quote from the current part' USING ERRCODE = 'KA003';
       END IF;
       SELECT redacted_units->>unit.ordinal::text INTO display
         FROM studio.studio_knowledge_paste_runs WHERE location_id = j.location_id AND job_id = j.id;
       IF display IS NOT NULL THEN
         start_char := char_length(studio.studio_knowledge_paste_text(substring(unit.body FOR start_byte))) + 1;
         IF substr(display, start_char, char_length(ref->>'quote')) IS DISTINCT FROM ref->>'quote' THEN
           RAISE EXCEPTION 'The quote contains masked material' USING ERRCODE = 'KA003';
         END IF;
       END IF;
       citations := citations || jsonb_build_array(jsonb_build_object('authority', 'internal', 'citation',
         jsonb_build_object('submissionId', j.payload->'pasteSubmissionId', 'sourceRevisionId', unit.version_id,
           'partId', ref->'chunkId', 'ordinal', unit.ordinal, 'quote', ref->'quote',
           'startByte', start_byte, 'endByte', start_byte + octet_length(quote_body))));
       anchored := true;
     END;
   ELSIF ref ? 'chunkId' THEN$new$);
  IF patched = def THEN RAISE EXCEPTION 'Missing Knowledge citation branch'; END IF;
  EXECUTE patched;

  -- Prepare the existing Knowledge claim before the empty-queue fast path.
  def := pg_get_functiondef('studio.studio_priority_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
  patched := replace(def, $old$  if not exists (select 1 from studio.studio_jobs where device_id=d.id and status='queued'$old$,
    $new$  if p_body->>'knowledgeAgentReady'='true' and p_body->>'importKnowledgeOnly' is distinct from 'true'
      and p_body->>'ownerVideoOnly' is distinct from 'true' then
    perform studio.studio_prepare_knowledge_paste_claim(d);
  end if;
  if not exists (select 1 from studio.studio_jobs where device_id=d.id and status='queued'$new$);
  IF patched = def THEN RAISE EXCEPTION 'Missing Knowledge claim fast path'; END IF;
  EXECUTE patched;

  def := pg_get_functiondef('studio.studio_knowledge_agent_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
  patched := replace(def, $old$AND (NOT payload ? 'sourceKind' OR d.report->>'knowledgeAgentConversationVersion'='1')$old$,
    $new$AND (NOT payload ? 'sourceKind' OR d.report->>'knowledgeAgentConversationVersion'='1')
         AND (NOT payload ? 'pasteSubmissionId' OR d.report->>'knowledgeAgentPasteVersion'='1'
           AND EXISTS (SELECT 1 FROM studio.studio_knowledge_paste_submissions s WHERE s.location_id=d.location_id
             AND s.id=(payload->>'pasteSubmissionId')::uuid AND s.actor_app=d.app AND s.actor_clerk_user_id=d.created_by))$new$);
  IF patched = def THEN RAISE EXCEPTION 'Missing Knowledge claim predicate'; END IF;
  def := patched;
  patched := replace(def, $old$         UPDATE studio.studio_knowledge_agent_intakes SET capability=gen_random_uuid()$old$,
    $new$         IF j.payload ? 'pasteSubmissionId' THEN
           INSERT INTO studio.studio_job_events(job_id,location_id,attempt,event,worker_id) VALUES(j.id,j.location_id,j.attempts,'started',j.lease_owner);
           RETURN jsonb_build_array(to_jsonb(j)||jsonb_build_object('payload',j.payload||jsonb_build_object('capability',j.lease_token)));
         END IF;
         UPDATE studio.studio_knowledge_agent_intakes SET capability=gen_random_uuid()$new$);
  IF patched = def THEN RAISE EXCEPTION 'Missing Knowledge claim capability'; END IF;
  def := patched;
  patched := replace(def, $old$       SELECT * INTO STRICT intake FROM studio.studio_knowledge_agent_intakes$old$,
    $new$       IF j.payload ? 'pasteSubmissionId' THEN
         IF NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_paste_submissions s WHERE s.location_id=d.location_id
           AND s.id=(j.payload->>'pasteSubmissionId')::uuid AND s.actor_app=d.app AND s.actor_clerk_user_id=d.created_by)
           OR NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_agent_locations WHERE location_id=d.location_id) THEN
           RAISE EXCEPTION 'Paste is outside device scope' USING ERRCODE='KA001';
         END IF;
         IF p_operation='fail' THEN
           RETURN to_jsonb(studio.studio_fail_job(j.id,j.lease_owner,j.lease_token,p_body#>>'{failure,code}',
             left(p_body#>>'{failure,message}',300),
             coalesce((p_body#>>'{failure,retryable}')::boolean,false)
               OR p_body#>>'{failure,code}' IN ('subscription_capacity','processing_paused'),NULL));
         END IF;
         IF (CASE WHEN tool_mode THEN p_body->>'capability' ELSE p_body#>>'{result,capability}' END)::uuid
           IS DISTINCT FROM j.lease_token THEN
           RAISE EXCEPTION 'Run capability unavailable' USING ERRCODE='KA008';
         END IF;
         IF tool_mode THEN RETURN studio.studio_knowledge_paste_tool(j,p_body->>'tool',p_body->'input'); END IF;
         RETURN to_jsonb(studio.studio_complete_knowledge_paste(j,p_body->'result'));
       END IF;
       SELECT * INTO STRICT intake FROM studio.studio_knowledge_agent_intakes$new$);
  IF patched = def THEN RAISE EXCEPTION 'Missing Knowledge lease dispatch'; END IF;
  EXECUTE patched;
END $migration$;

REVOKE ALL ON FUNCTION studio.studio_knowledge_paste_text(bytea),
  studio.studio_knowledge_paste_part_id(uuid,integer),
  studio.studio_prepare_knowledge_paste_claim(studio.studio_devices),
  studio.studio_knowledge_paste_tool(studio.studio_jobs,text,jsonb),
  studio.studio_complete_knowledge_paste(studio.studio_jobs,jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION studio.studio_queue_knowledge_intake(text,text,text,uuid,uuid,uuid,bytea,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION studio.studio_queue_knowledge_intake(text,text,text,uuid,uuid,uuid,bytea,text) TO service_role;
