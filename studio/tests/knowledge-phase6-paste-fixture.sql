-- Session-local helpers for Knowledge v2 apply tests: stage a paste through the leased companion tools.
-- Stage one paste through the same leased tools as the companion and return its saved receipt IDs.
CREATE FUNCTION pg_temp.stage(loc text, actor text, token text, subject uuid, topic uuid, passage text, spec jsonb)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  submission uuid := gen_random_uuid();
  paste_version uuid; job uuid; claim jsonb; body jsonb; result jsonb; part_id uuid;
  item jsonb; input jsonb; ids jsonb := '[]'; target text; op text; changed text; levels jsonb;
BEGIN
  PERFORM studio.studio_queue_knowledge_intake(loc,'substo',actor,subject,topic,submission,convert_to(passage,'UTF8'),passage);
  SELECT r.version_id,r.job_id INTO STRICT paste_version,job FROM studio.studio_knowledge_paste_runs r
  WHERE r.location_id=loc AND r.submission_id=submission;
  UPDATE studio.studio_jobs SET run_after=statement_timestamp() WHERE id=job;
  claim := studio.studio_priority_device_command(token,'substo','claim',
    '{"workerId":"kb-apply","limit":1,"leaseSeconds":90,"knowledgeAgentReady":true,"knowledgeProjectAccessVersion":1,"knowledgeAgentBudgetVersion":1,"knowledgeProjectTopicVersion":1,"knowledgeProjectOverviewVersion":1,"knowledgeProjectContinuationVersion":1}')->0;
  ASSERT claim->>'id'=job::text, claim::text;
  body := jsonb_build_object('workerId','kb-apply','jobId',job,'leaseToken',claim->'lease_token','capability',claim#>'{payload,capability}');
  result := studio.studio_priority_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object(
    'tool','read_source_chunk','input',jsonb_build_object('sourceRevisionId',paste_version)));
  part_id := (result->>'partId')::uuid;
  PERFORM studio.studio_priority_device_command(token,'substo','knowledge_agent_tool',body||
    '{"tool":"search_knowledge","input":{"query":"orchard permit price seasonal"}}');
  FOR target IN SELECT jsonb_array_elements_text(spec->'reads') LOOP
    PERFORM studio.studio_priority_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object(
      'tool','read_section','input',jsonb_build_object('id',target)));
  END LOOP;
  FOR item IN SELECT value FROM jsonb_array_elements(spec->'changes') LOOP
    op := item->>'op';
    changed := item->>'text';
    input := jsonb_build_object('requestKey',item->>'key','targetTopicId',topic,'baseVersions',item->'base',
      'reason','The paste supports this change.','evidenceRefs',jsonb_build_array(jsonb_build_object('chunkId',part_id,'quote',item->>'quote')));
    IF op<>'add' THEN input := input||jsonb_build_object('targetIds',item->'targets'); END IF;
    IF changed IS NOT NULL THEN
      levels := jsonb_build_object('headline','Supported change','bullets',jsonb_build_array(
        jsonb_build_object('text','**Source detail:** '||changed,'citations','[0]'::jsonb),
        jsonb_build_object('text','**Product detail:** '||changed,'citations','[0]'::jsonb),
        jsonb_build_object('text','**Related detail:** '||changed,'citations','[0]'::jsonb)),
        'sentenceSpans',jsonb_build_array(jsonb_build_object('start',0,'end',char_length(changed),'citations','[0]'::jsonb)));
      input := input||jsonb_build_object('text',changed,'levels',levels,'independentClaims',jsonb_build_array(changed));
    END IF;
    input := input || coalesce(item->'extra','{}');
    IF item ? 'effectiveDate' THEN input := input||jsonb_build_object('effectiveDate',item->'effectiveDate'); END IF;
    IF item ? 'category' THEN input := input||jsonb_build_object('category',item->'category'); END IF;
    IF item->'conflict'='true'::jsonb THEN input := input||'{"conflict":true}'; END IF;
    IF op='link' THEN input := input||'{"relation":"related_to"}'; ELSE input := input||jsonb_build_object('operation',op); END IF;
    result := studio.studio_priority_device_command(token,'substo','knowledge_agent_tool',body||jsonb_build_object(
      'tool',CASE WHEN op='link' THEN 'link' ELSE 'propose_paste_change' END,'input',input));
    ids := ids||jsonb_build_array(result->'proposalId');
  END LOOP;

  result := jsonb_build_object('result',jsonb_build_object('capability',body->'capability','provider','codex','model','native-default',
    'knowledgeAgent',true,'usage','{"input":401,"cached":5,"output":100}'::jsonb,'wallMs',5,
    'pasteCheckpoint',jsonb_build_object('processedPartIds',jsonb_build_array(part_id),'proposalIds',ids,
    'skipReason','This paste adds no durable information.')));
  ASSERT studio.studio_priority_device_command(token,'substo','complete',body||result)='true';
  ASSERT studio.studio_priority_device_command(token,'substo','complete',body||result)='true';
  RETURN jsonb_build_object('version',paste_version,'receipts',ids);
END $$;

-- The receipt for a request key inside one staged paste.
CREATE FUNCTION pg_temp.receipt(loc text, staged jsonb, request_key text) RETURNS uuid LANGUAGE sql AS $$
  SELECT (p.value->>'proposalId')::uuid FROM studio.studio_knowledge_paste_sections s
  CROSS JOIN LATERAL jsonb_array_elements(s.outcomes->'proposals') p(value)
  WHERE s.location_id=loc AND s.version_id=(staged->>'version')::uuid AND p.value#>>'{input,requestKey}'=request_key
$$;

