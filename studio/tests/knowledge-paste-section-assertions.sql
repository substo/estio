BEGIN;
DO $$
DECLARE
  loc text := 'kb-paste-sections';
  actor text := 'kb-paste-requester';
  token text := repeat('a9', 32);
  second_token text := repeat('b8', 32);
  other_token text := repeat('c7', 32);
  fixture jsonb;
  subject uuid;
  submission uuid := gen_random_uuid();
  source_version uuid;
  second_device uuid;
  other_device uuid;
  owner_device uuid;
  job uuid;
  raw bytea;
  display text;
  claim jsonb;
  claim_input jsonb := '{"workerId":"first-worker","limit":1,"leaseSeconds":90,"knowledgeAgentReady":true}';
  body jsonb;
  stale jsonb;
  read_input jsonb;
  response jsonb;
  complete_input jsonb;
  change_input jsonb;
  part_id uuid;
  receipt uuid;
  boundary integer := 0;
  current_token text := token;
  quote text := '🌱 Orchard frost threshold.';
  stored bytea;
BEGIN
  fixture := public.test_knowledge_agent_fixture(loc, actor, 'codex', token, 'KBMPQSRT');
  subject := (fixture->>'subject')::uuid;
  owner_device := (fixture->>'device')::uuid;
  second_device := public.test_knowledge_agent_pair(loc, actor, 'KBMPQSRC', second_token);
  INSERT INTO studio.studio_location_members(location_id, location_app, clerk_user_id, role)
    VALUES (loc, 'substo', 'kb-paste-other', 'admin');
  other_device := public.test_knowledge_agent_pair(loc, 'kb-paste-other', 'KBMPQSRD', other_token);
  UPDATE studio.studio_devices d SET seen_at = statement_timestamp(), report = owner.report
  FROM studio.studio_devices owner WHERE owner.id = owner_device AND d.id IN (second_device, other_device);
  UPDATE studio.studio_devices SET report = report || '{"knowledgeAgentPasteVersion":1}'
  WHERE id IN (second_device, other_device);

  -- One oversized paragraph, split mid-code-point at the nominal boundary, with a NUL and a literal backslash.
  raw := convert_to(repeat('x', 32767) || quote || repeat('y', 32754), 'UTF8')
    || decode('0000','hex') || convert_to($text$\000 end$text$, 'UTF8');
  display := repeat('x', 32767) || quote || repeat('y', 32754) || '��' || $text$\000 end$text$;
  ASSERT studio.studio_knowledge_paste_text(raw) = display, 'Text conversion corrupted the paste';
  PERFORM studio.studio_queue_knowledge_intake(loc, 'substo', actor, subject, NULL, submission, raw);
  PERFORM studio.studio_queue_knowledge_intake(loc, 'substo', actor, subject, NULL, submission, raw, display);
  PERFORM studio.studio_queue_knowledge_intake(loc, 'substo', actor, subject, NULL, submission, raw, display);
  SELECT job_id, version_id INTO STRICT job, source_version FROM studio.studio_knowledge_paste_runs WHERE location_id = loc;
  ASSERT (SELECT run_after = 'infinity' FROM studio.studio_jobs WHERE id = job);
  ASSERT studio.studio_priority_device_command(other_token, 'substo', 'claim', claim_input) = '[]', 'Used another account subscription';
  ASSERT studio.studio_priority_device_command(token, 'substo', 'claim', claim_input) = '[]', 'An old companion claimed a paste';
  UPDATE studio.studio_devices SET report = report || '{"knowledgeAgentPasteVersion":1}' WHERE id = owner_device;

  FOR ordinal IN 0..2 LOOP
    IF ordinal = 2 THEN
      current_token := second_token;
      claim_input := claim_input || '{"workerId":"second-worker"}';
    END IF;
    claim := studio.studio_priority_device_command(current_token, 'substo', 'claim', claim_input)->0;
    ASSERT claim->>'id' = job::text, format('Section %s did not claim the same job (status %s)', ordinal, (SELECT status FROM studio.studio_jobs WHERE id = job));
    body := jsonb_build_object('jobId', job, 'workerId', claim_input->'workerId', 'leaseToken', claim->'lease_token',
      'capability', claim#>'{payload,capability}');
    read_input := jsonb_build_object('tool', 'read_source_chunk', 'input', jsonb_build_object('sourceRevisionId', source_version));
    IF ordinal = 2 THEN
      ASSERT body->'leaseToken' <> stale->'leaseToken', 'Renewal reused the old lease';
      BEGIN
        PERFORM studio.studio_knowledge_agent_device_command(token, 'substo', 'knowledge_agent_tool', stale || read_input);
        ASSERT false, 'An expired worker read a section';
      EXCEPTION WHEN SQLSTATE 'KA001' OR SQLSTATE 'KA008' THEN NULL;
      END;
      BEGIN
        PERFORM studio.studio_knowledge_agent_device_command(second_token, 'substo', 'knowledge_agent_tool', stale || read_input);
        ASSERT false, 'The replacement device accepted the old lease';
      EXCEPTION WHEN SQLSTATE 'KA008' THEN NULL;
      END;
    END IF;
    response := studio.studio_knowledge_agent_device_command(current_token, 'substo', 'knowledge_agent_tool', body || read_input);
    ASSERT (response->>'ordinal')::integer = ordinal AND (response->>'startByte')::integer = boundary;
    ASSERT (response->>'endByte')::integer - boundary BETWEEN 1 AND 32768 AND response->'nextCursor' = 'null';
    boundary := (response->>'endByte')::integer;
    part_id := (response->>'partId')::uuid;
    receipt := NULL;
    IF ordinal = 1 THEN
      change_input := jsonb_build_object('tool', 'propose_change', 'input', jsonb_build_object(
        'requestKey', 'keep-frost', 'operation', 'insert', 'targetTopicId', subject, 'text', 'A frost threshold applies.',
        'reason', 'The passage defines this threshold.',
        'evidenceRefs', jsonb_build_array(jsonb_build_object('chunkId', part_id, 'quote', quote))));
      response := studio.studio_knowledge_agent_device_command(current_token, 'substo', 'knowledge_agent_tool', body || change_input);
      receipt := (response->>'proposalId')::uuid;
      ASSERT receipt IS NOT NULL AND response =
        studio.studio_knowledge_agent_device_command(current_token, 'substo', 'knowledge_agent_tool', body || change_input);
    END IF;
    complete_input := jsonb_build_object('tool', 'complete_intake', 'input', jsonb_build_object('processedPartIds', jsonb_build_array(part_id),
      'proposalIds', CASE WHEN receipt IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(receipt) END,
      'skipReason', 'No other durable change.'));
    response := studio.studio_knowledge_agent_device_command(current_token, 'substo', 'knowledge_agent_tool', body || complete_input);
    ASSERT response->>'completeRequested' = 'true' AND response =
      studio.studio_knowledge_agent_device_command(current_token, 'substo', 'knowledge_agent_tool', body || complete_input);
    IF ordinal = 1 THEN
      stale := body;
      UPDATE studio.studio_jobs SET lease_expires_at = clock_timestamp() - interval '1 second' WHERE id = job;
      ASSERT studio.studio_priority_device_command(other_token, 'substo', 'claim', claim_input) = '[]',
        'Expired continuation used an unrelated subscription';
    ELSE
      ASSERT studio.studio_priority_device_command(current_token, 'substo', 'complete', body || jsonb_build_object('result',
        jsonb_build_object('capability', body->'capability', 'provider', 'codex', 'model', 'native-default'))) = 'true';
    END IF;
  END LOOP;
  ASSERT boundary = octet_length(raw) AND (SELECT status = 'succeeded' FROM studio.studio_jobs WHERE id = job);
  SELECT string_agg(u.body, ''::bytea ORDER BY u.ordinal) INTO stored
  FROM studio.studio_knowledge_paste_sections s JOIN studio.studio_knowledge_paste_units u USING (location_id, version_id, ordinal)
  WHERE s.location_id = loc AND s.version_id = source_version;
  ASSERT stored = raw, 'Checkpoint coverage did not reconstruct the source';
  ASSERT (SELECT count(*) = 3 AND sum(jsonb_array_length(outcomes->'proposals')) = 1
    FROM studio.studio_knowledge_paste_sections WHERE location_id = loc AND version_id = source_version);
  ASSERT (SELECT outcomes#>>'{proposals,0,evidence,0,citation,startByte}' = '0'
      AND (outcomes#>>'{proposals,0,evidence,0,citation,endByte}')::integer = octet_length(quote)
    FROM studio.studio_knowledge_paste_sections WHERE location_id = loc AND version_id = source_version AND ordinal = 1);
  ASSERT NOT studio.studio_knowledge_v2_reader_enabled();
  ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_statements WHERE location_id = loc);
END $$;
ROLLBACK;
