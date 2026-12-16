BEGIN;

CREATE FUNCTION pg_temp.synthesis_claim(token text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT studio.studio_claim_scheduled_device(token,'substo',
    '{"workerId":"synthesis-fixture","limit":1,"leaseSeconds":90,"resourceMode":"normal","textReady":true}',NULL,NULL)#>'{jobs,0}'
$$;

CREATE FUNCTION pg_temp.synthesis_complete(token text,j jsonb,output jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT studio.studio_priority_device_command(token,'substo','complete',jsonb_build_object(
    'workerId','synthesis-fixture','jobId',j->'id','leaseToken',j->'lease_token',
    'result',jsonb_build_object('output',output,'provider',j#>'{payload,provider}',
      'model',coalesce(j#>>'{payload,model}','native-default'))),NULL,NULL)
$$;

CREATE FUNCTION pg_temp.synthesis_extract(j jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('findings',jsonb_agg(jsonb_build_object(
    'kind','claim','statement',u->'text','unitId',u->'id','suggestedTopic','Orchard',
    'topicPath','["Orchard"]'::jsonb,'evidenceRole','proof','quote',u->'text',
    'curation','{"featured":true,"use":"Orchard","equivalentPoint":null,"basis":"speaker_claim"}'::jsonb)))
  FROM (SELECT value AS u FROM jsonb_array_elements(j#>'{payload,snapshot,units}') LIMIT 10) points
$$;

DO $$
DECLARE loc text:='video-synthesis-fixture'; actor text:='video-synthesis-owner'; outsider text:='video-synthesis-outsider';
  token text:=encode(sha256(uuid_send(gen_random_uuid())),'hex'); device uuid; source uuid:=gen_random_uuid();
  empty_source uuid:=gen_random_uuid(); outline uuid; empty_outline uuid; extraction_jobs integer;
  j jsonb; start_cmd jsonb; synth_cmd jsonb; v jsonb; s jsonb; output jsonb; transcript text; segments jsonb;
  first_key text; last_key text; seen jsonb:='[]'; stage_refs jsonb; checkpoint integer:=0; previous text;
  accepted jsonb; bad jsonb; req jsonb; initial_payload jsonb; final_retry boolean:=false;
  impact jsonb; erased jsonb; synthesis_ids uuid[];
BEGIN
  ASSERT current_setting('server_version_num')::integer/10000=17;
  ASSERT EXISTS (SELECT FROM pg_extension WHERE extname='vector');
  PERFORM studio.studio_create_substo_location(loc,'Video synthesis fixtures',actor);
  PERFORM public.test_member(loc,outsider,'member');
  device:=public.test_knowledge_agent_pair(loc,actor,'VKSSYNTH',token);
  UPDATE studio.studio_devices SET report=report||'{"videoSynthesisVersion":1,"deviceAiRouteVersion":1,
    "knowledgeResourceVersion":1,"knowledgeOutlineVersion":2,"knowledgeEvidenceVersion":2,
    "knowledgeCurationVersion":1,"knowledgeTakeawayModelVersion":1,"textRouteVersion":1,
    "claude":{"ready":true,"authenticated":true,"loginMethod":"claudeai"},"capacity":{"codex":true,"claude":true}}',
    seen_at=statement_timestamp() WHERE id=device;
  INSERT INTO public.settings_documents(scope_type,scope_id,domain,payload)
    VALUES('LOCATION',loc,'location.ai','{"aiRouting":{"chain":[{"kind":"openai_key"},{"kind":"device_claude"},{"kind":"device_codex"}],
    "taskDefaults":{"summaries":{"device_claude":"fake-synthesis-model"}}}}');

  PERFORM studio.studio_save_record(loc,empty_source,'reference','Empty video evidence',
    '{"format":"video","transcript":"An introduction with no useful points."}',0,actor);
  start_cmd:=jsonb_build_object('action','enqueueOutline','sourceId',empty_source,'requestId',gen_random_uuid(),'expectedVersion',1,
    'mode','record_text','inputId','transcript','curationVersion',1,'provider','location_order','confirmRoute',true,
    'confirmSubscription',true,'synthesizeVideo',true,
    'route',jsonb_build_object('candidates',jsonb_build_array(jsonb_build_object('kind','device_codex','model',null,'deviceId',device))));
  empty_outline:=(studio.studio_enqueue_knowledge_outline(loc,'substo',actor,start_cmd)->>'outlineId')::uuid;
  j:=pg_temp.synthesis_claim(token);
  ASSERT pg_temp.synthesis_complete(token,j,'{"findings":[]}')='true';
  ASSERT studio.studio_get_knowledge_outline(loc,'substo',actor,empty_outline)#>>'{synthesis,status}'='unavailable';
  ASSERT pg_temp.synthesis_claim(token) IS NULL;

  -- More than eight raw groups forces a saved second reduction wave.
  SELECT string_agg(passage,' ' ORDER BY i),
    jsonb_agg(jsonb_build_object('start',(i-1)*4,'end',i*4,'text',passage) ORDER BY i)
  INTO transcript,segments FROM generate_series(1,1100) i
  CROSS JOIN LATERAL (
    SELECT 'Segment '||i||' '||repeat('The orchard observations describe rainfall, watering and local conditions. ',4) AS passage
  ) evidence;
  initial_payload:=jsonb_build_object('format','video','transcript',transcript,'transcriptEvidence',
    jsonb_build_object('textSha256',encode(sha256(convert_to(transcript,'UTF8')),'hex'),'segments',segments));
  PERFORM studio.studio_save_record(loc,source,'reference','Rain timing',initial_payload,0,actor);
  outline:=(studio.studio_enqueue_knowledge_outline(loc,'substo',actor,
    start_cmd||jsonb_build_object('sourceId',source,'requestId',gen_random_uuid()))->>'outlineId')::uuid;
  synth_cmd:=jsonb_build_object('action','synthesizeVideo','outlineId',outline,'requestId',gen_random_uuid(),
    'provider','subscription','confirmSubscription',true);
  BEGIN
    PERFORM studio.studio_start_video_synthesis(loc,'substo',outsider,synth_cmd);
    RAISE EXCEPTION 'Member admitted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM studio.studio_start_video_synthesis(loc,'substo',actor,synth_cmd-'confirmSubscription');
    RAISE EXCEPTION 'Missing consent admitted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM studio.studio_start_video_synthesis('other-location','substo',actor,synth_cmd);
    RAISE EXCEPTION 'Wrong Location admitted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM studio.studio_start_video_synthesis(loc,'substo',actor,synth_cmd);
    RAISE EXCEPTION 'Partial video read admitted';
  EXCEPTION WHEN no_data_found THEN NULL; END;

  v:=studio.studio_get_knowledge_outline(loc,'substo',actor,outline);
  extraction_jobs:=jsonb_array_length(v->'batches');
  FOR i IN 1..extraction_jobs LOOP
    j:=pg_temp.synthesis_claim(token);
    ASSERT j#>>'{payload,workflow}'='knowledge_extract';
    ASSERT pg_temp.synthesis_complete(token,j,pg_temp.synthesis_extract(j))='true';
    IF i<extraction_jobs THEN
      ASSERT NOT studio.studio_get_knowledge_outline(loc,'substo',actor,outline) ? 'synthesis';
    END IF;
  END LOOP;
  ASSERT pg_temp.synthesis_complete(token,j,pg_temp.synthesis_extract(j))='false','duplicate completion was not fenced';
  v:=studio.studio_get_knowledge_outline(loc,'substo',actor,outline);
  first_key:='finding:'||(v#>>'{batches,0,reviewId}')||':0';
  ASSERT v#>>'{synthesis,status}'='queued',coalesce((v->'synthesis')::text,'no state');
  ASSERT (v#>>'{synthesis,total}')::integer>10,'fixture must exercise multiple waves';
  ASSERT (SELECT count(*)=1 FROM studio.studio_jobs WHERE location_id=loc AND payload->>'workflow'='video_synthesis');

  UPDATE studio.studio_devices SET report=report-'videoSynthesisVersion' WHERE id=device;
  ASSERT pg_temp.synthesis_claim(token) IS NULL,'old Companion claimed new stage';
  UPDATE studio.studio_devices SET report=report||'{"videoSynthesisVersion":1}' WHERE id=device;
  accepted:=studio.studio_start_video_synthesis(loc,'substo',actor,synth_cmd);
  ASSERT studio.studio_start_video_synthesis(loc,'substo',actor,synth_cmd)=accepted;
  ASSERT studio.studio_start_video_synthesis(loc,'substo',actor,synth_cmd||jsonb_build_object('requestId',gen_random_uuid()))=accepted;
  ASSERT (SELECT count(*)=1 FROM studio.studio_jobs WHERE location_id=loc AND payload->>'workflow'='video_synthesis');

  LOOP
    j:=pg_temp.synthesis_claim(token);
    ASSERT j#>>'{payload,workflow}'='video_synthesis',coalesce(j::text,'no synthesis job');
    ASSERT j#>>'{payload,provider}'='claude' AND j#>>'{payload,model}'='fake-synthesis-model';
    ASSERT j->>'execution_target'='device' AND (j->'route')::text NOT LIKE '%openai_key%';
    ASSERT octet_length((j#>'{payload,snapshot}')::text)<24000;
    ASSERT studio.studio_get_knowledge_outline(loc,'substo',actor,outline)#>>'{synthesis,status}'='running';
    SELECT jsonb_agg(ref ORDER BY s.n,i.n,k.n) INTO stage_refs
    FROM jsonb_array_elements(j#>'{payload,snapshot,sections}') WITH ORDINALITY s(items,n)
    CROSS JOIN LATERAL jsonb_array_elements(s.items) WITH ORDINALITY i(item,n)
    CROSS JOIN LATERAL jsonb_array_elements(coalesce(i.item->'refs',jsonb_build_array(i.item->'ref'))) WITH ORDINALITY k(ref,n);
    IF j#>>'{payload,snapshot,stage}'='digest' THEN
      seen:=seen||coalesce((SELECT jsonb_agg(item->'ref')
        FROM jsonb_array_elements(j#>'{payload,snapshot,sections}') AS sections(items),jsonb_array_elements(sections.items) item WHERE item ? 'ref'),'[]');
      last_key:=CASE WHEN jsonb_array_length(seen)>0 THEN seen->>-1 ELSE last_key END;
      output:=jsonb_build_object('notes',jsonb_build_array(jsonb_build_object('title','Rain timing',
        'text','Compare moisture before changing irrigation. Conditions vary between sections.',
        'refs',CASE WHEN stage_refs->0=stage_refs->-1 THEN jsonb_build_array(stage_refs->0)
          ELSE jsonb_build_array(stage_refs->0,stage_refs->-1) END)));
      ASSERT pg_temp.synthesis_complete(token,j,output)='true';
      checkpoint:=checkpoint+1;
    ELSE
      ASSERT stage_refs @> jsonb_build_array(first_key,last_key),'cross-wave refs disappeared';
      ASSERT jsonb_array_length(seen)=(SELECT sum(jsonb_array_length(b#>'{result,findings}')) FROM
        jsonb_array_elements(studio.studio_get_knowledge_outline(loc,'substo',actor,outline)->'batches') b),'not all findings were dispatched';
      ASSERT (SELECT count(DISTINCT value) FROM jsonb_array_elements(seen))=jsonb_array_length(seen),'a finding was submitted twice';
      IF final_retry THEN EXIT; END IF;
      ASSERT studio.studio_priority_device_command(token,'substo','fail',jsonb_build_object(
        'workerId','synthesis-fixture','jobId',j->'id','leaseToken',j->'lease_token',
        'failure','{"code":"text_execution_uncertain","message":"fixture stop","retryable":false,"stage":"result_validation"}'::jsonb),NULL,NULL)='"failed"';
      s:=studio.studio_get_knowledge_outline(loc,'substo',actor,outline)->'synthesis';
      ASSERT s->>'status'='failed' AND (s->>'completed')::integer=checkpoint AND NOT s ? 'result';
      ASSERT pg_temp.synthesis_claim(token) IS NULL,'failed generation replayed without consent';
      ASSERT studio.studio_start_video_synthesis(loc,'substo',actor,synth_cmd)=accepted,'old receipt started a retry';
      req:=synth_cmd||jsonb_build_object('requestId',gen_random_uuid());
      previous:=j->>'id';
      ASSERT studio.studio_start_video_synthesis(loc,'substo',actor,req)->>'jobId'<>previous;
      final_retry:=true;
    END IF;
  END LOOP;

  output:=jsonb_build_object('overview',jsonb_build_object('title','Adjust watering after rain',
    'text','Check the soil before adhering to a fixed schedule. The demonstrated result depends on local conditions.',
    'refs',jsonb_build_array(first_key,last_key)),
    'concepts',jsonb_build_array(jsonb_build_object('title','Moisture check','kind','method',
      'text','Use a moisture check to adjust the watering interval.','details','[]'::jsonb,
      'refs',jsonb_build_array(first_key,last_key),'steps',jsonb_build_array(
        jsonb_build_object('title','Check moisture','text','Check the soil after rain.','refs',jsonb_build_array(first_key)),
        jsonb_build_object('title','Adjust the interval','text','Change the schedule based on the check.','refs',jsonb_build_array(last_key))))),
    'ideas',jsonb_build_array(jsonb_build_object('title','Compare two soil types','angle','Test the rule in two planters.',
      'hook','Does the same rain affect them equally?','payoff','Show how viewers can set up their own comparison.',
      'refs',jsonb_build_array(first_key,last_key))));
  bad:=jsonb_set(output,'{concepts,0,steps,1,refs}',jsonb_build_array('finding:'||gen_random_uuid()||':0'));
  BEGIN
    PERFORM pg_temp.synthesis_complete(token,j,bad);
    RAISE EXCEPTION 'Noncurrent finding key was saved';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  ASSERT NOT studio.studio_get_knowledge_outline(loc,'substo',actor,outline)#>'{synthesis}' ? 'result';
  ASSERT pg_temp.synthesis_complete(token,j,output)='true';
  s:=studio.studio_get_knowledge_outline(loc,'substo',outsider,outline)->'synthesis';
  ASSERT s->>'status'='ready' AND s->'result'=output AND (s->>'completed')::integer=checkpoint+1;
  ASSERT s->'completed'=s->'total';
  ASSERT (SELECT count(*)=extraction_jobs+1 FROM studio.studio_idea_reviews WHERE location_id=loc AND workflow='knowledge_extract');
  ASSERT NOT EXISTS (SELECT FROM studio.studio_ai_attempts WHERE location_id=loc);
  ASSERT NOT EXISTS (SELECT FROM studio.studio_ai_usage WHERE location_id=loc);
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_subject_sources WHERE location_id=loc);
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_extraction_findings WHERE location_id=loc);

  -- The erasure traversal sees both the saved model jobs and their private reviews.
  ASSERT (SELECT count(*)=checkpoint+2 FROM studio.studio_knowledge_erasure_graph(loc,'library',source) g
    JOIN studio.studio_idea_reviews r ON r.id::text=g.address AND r.location_id=loc
    WHERE g.kind='extraction_review' AND r.workflow='video_synthesis');

  ASSERT studio.studio_library_delete_checked(loc,'substo',actor,source,
    studio.studio_library_delete_preview(loc,'substo',actor,source)->>'impactVersion','{}',true,false)->>'outcome'='ok';

  s:=studio.studio_get_knowledge_outline(loc,'substo',actor,outline)->'synthesis';
  ASSERT s->>'status'='stale' AND NOT s ? 'result';
  ASSERT studio.studio_restore_bin_item(loc,'substo',actor,'library',source);
  ASSERT studio.studio_get_knowledge_outline(loc,'substo',actor,outline)#>>'{synthesis,status}'='ready';
  UPDATE studio.studio_records SET payload=initial_payload||'{"transcript":"The evidence changed."}' WHERE (location_id,id)=(loc,source);
  s:=studio.studio_get_knowledge_outline(loc,'substo',actor,outline)->'synthesis';
  ASSERT s->>'status'='stale' AND NOT s ? 'result';
  BEGIN
    PERFORM studio.studio_start_video_synthesis(loc,'substo',actor,synth_cmd||jsonb_build_object('requestId',gen_random_uuid()));
    RAISE EXCEPTION 'Stale read admitted';
  EXCEPTION WHEN no_data_found THEN NULL; END;
  SELECT array_agg(id) INTO synthesis_ids FROM studio.studio_jobs WHERE location_id=loc AND payload->>'sourceId'=source::text
    AND payload->>'workflow'='video_synthesis';
  impact:=studio.studio_preview_knowledge_erasure(loc,'substo',actor,'library',source);
  erased:=studio.studio_request_knowledge_erasure(loc,'substo',actor,gen_random_uuid(),'library',source,
    (impact->>'version')::integer,impact->>'stamp');
  ASSERT erased->>'outcome'='accepted',erased::text;
  ASSERT NOT EXISTS (SELECT FROM studio.studio_idea_reviews WHERE location_id=loc AND workflow='video_synthesis');
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_outlines WHERE (location_id,id)=(loc,outline));
  ASSERT (SELECT bool_and(result IS NULL AND payload='{}' AND route IS NULL AND status='cancelled')
    FROM studio.studio_jobs WHERE id=ANY(synthesis_ids));
  RAISE NOTICE 'Video synthesis validated % extraction batches and % durable digest stages',extraction_jobs,checkpoint;
END $$;

DO $$
DECLARE loc text:='video-synthesis-fences'; actor text:='video-synthesis-manager';
  token text:=encode(sha256(uuid_send(gen_random_uuid())),'hex'); device uuid; source uuid:=gen_random_uuid();
  outline uuid; cmd jsonb; j jsonb; state jsonb; current_version bigint; receipt jsonb;
BEGIN
  PERFORM studio.studio_create_substo_location(loc,'Video synthesis fence fixtures',actor);
  device:=public.test_knowledge_agent_pair(loc,actor,'VKSSYNTR',token);
  UPDATE studio.studio_devices SET report=report||'{"videoSynthesisVersion":1,"deviceAiRouteVersion":1,
    "knowledgeOutlineVersion":2,"knowledgeEvidenceVersion":2,"knowledgeCurationVersion":1,"textRouteVersion":1}',
    seen_at=statement_timestamp() WHERE id=device;
  PERFORM studio.studio_save_record(loc,source,'reference','Record revocation',
    '{"format":"video","transcript":"Use the temperature reading to choose the next action."}',0,actor);
  cmd:=jsonb_build_object('action','enqueueOutline','sourceId',source,'expectedVersion',1,'requestId',gen_random_uuid(),
    'mode','record_text','inputId','transcript','curationVersion',1,'provider','location_order','confirmRoute',true,
    'confirmSubscription',true,'synthesizeVideo',true,
    'route',jsonb_build_object('candidates',jsonb_build_array(jsonb_build_object('kind','device_codex','model',null,'deviceId',device))));
  outline:=(studio.studio_enqueue_knowledge_outline(loc,'substo',actor,cmd)->>'outlineId')::uuid;
  j:=pg_temp.synthesis_claim(token);
  ASSERT pg_temp.synthesis_complete(token,j,pg_temp.synthesis_extract(j))='true';
  j:=pg_temp.synthesis_claim(token);
  ASSERT j#>>'{payload,workflow}'='video_synthesis';
  PERFORM studio.studio_save_record(loc,source,'reference','Record revocation',
    '{"transcript":"The new evidence describes a different action."}',1,actor);
  ASSERT pg_temp.synthesis_complete(token,j,'{}')='false';
  ASSERT (SELECT result IS NULL AND last_error_code='video_synthesis_stale' FROM studio.studio_jobs WHERE id=(j->>'id')::uuid);
  ASSERT studio.studio_get_knowledge_outline(loc,'substo',actor,outline)#>>'{synthesis,status}'='stale';

  SELECT version INTO current_version FROM studio.studio_records WHERE (location_id,id)=(loc,source);
  outline:=(studio.studio_enqueue_knowledge_outline(loc,'substo',actor,
    cmd||jsonb_build_object('requestId',gen_random_uuid(),'expectedVersion',current_version))->>'outlineId')::uuid;
  j:=pg_temp.synthesis_claim(token);
  ASSERT pg_temp.synthesis_complete(token,j,pg_temp.synthesis_extract(j))='true';
  j:=pg_temp.synthesis_claim(token);
  ASSERT j#>>'{payload,workflow}'='video_synthesis';
  ASSERT studio.studio_library_delete_checked(loc,'substo',actor,source,
    studio.studio_library_delete_preview(loc,'substo',actor,source)->>'impactVersion','{}',true,false)->>'outcome'='ok';
  ASSERT pg_temp.synthesis_complete(token,j,'{}')='false';
  ASSERT (SELECT status='cancelled' AND result IS NULL FROM studio.studio_jobs WHERE id=(j->>'id')::uuid);
  ASSERT studio.studio_restore_bin_item(loc,'substo',actor,'library',source);
  state:=studio.studio_get_knowledge_outline(loc,'substo',actor,outline)->'synthesis';
  ASSERT state->>'status'='failed' AND NOT state ? 'result';

  receipt:=studio.studio_start_video_synthesis(loc,'substo',actor,jsonb_build_object(
    'action','synthesizeVideo','outlineId',outline,'requestId',gen_random_uuid(),'provider','subscription','confirmSubscription',true));
  j:=pg_temp.synthesis_claim(token);
  ASSERT j->>'id'=receipt->>'jobId';
  DELETE FROM studio.studio_location_members WHERE location_id=loc AND clerk_user_id=actor;
  BEGIN
    PERFORM pg_temp.synthesis_complete(token,j,'{}');
    RAISE EXCEPTION 'Lost membership still had completion authority';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  ASSERT (SELECT result IS NULL FROM studio.studio_jobs WHERE id=(j->>'id')::uuid);
  RAISE NOTICE 'Video synthesis in-flight revision, Bin, restoration, and membership fences passed';
END $$;

CREATE FUNCTION pg_temp.synthesis_heartbeat(token text, report jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT studio.studio_priority_device_command(token,'substo','heartbeat',jsonb_build_object(
    'workerId','synthesis-fixture','release','103','startedAt',transaction_timestamp(),
    'report',report,'configAck','{"version":2,"status":"applied"}'::jsonb),NULL,NULL)
$$;

CREATE TEMP TABLE synthesis_handoff_device(token text, device uuid, report jsonb);

DO $$
DECLARE loc text:='video-synthesis-handoff'; actor text:='video-synthesis-handoff-owner';
  device_token text:=encode(sha256(uuid_send(gen_random_uuid())),'hex'); device uuid; ready_report jsonb;
BEGIN
  PERFORM studio.studio_create_substo_location(loc,'Video synthesis handoff',actor);
  device:=public.test_knowledge_agent_pair(loc,actor,'VKSHNDFR',device_token);
  SELECT d.report||'{"videoSynthesisVersion":1,"deviceAiRouteVersion":1,"textRouteVersion":1,
    "knowledgeOutlineVersion":2,"knowledgeEvidenceVersion":2,"knowledgeCurationVersion":1}'
    INTO ready_report FROM studio.studio_devices d WHERE d.id=device;
  INSERT INTO public.settings_documents(scope_type,scope_id,domain,payload) VALUES (
    'LOCATION',loc,'location.ai','{"aiRouting":{"chain":[{"kind":"device_codex"}]}}');
  INSERT INTO synthesis_handoff_device VALUES (device_token,device,ready_report);
  PERFORM pg_temp.synthesis_heartbeat(device_token,ready_report);
END $$;

CREATE FUNCTION pg_temp.synthesis_handoff(wait_for_route boolean) RETURNS void LANGUAGE plpgsql AS $$
DECLARE loc text:='video-synthesis-handoff'; actor text:='video-synthesis-handoff-owner';
  mac synthesis_handoff_device; source uuid:=gen_random_uuid(); outline uuid;
  transcript text; segments jsonb; cmd jsonb;
  receipt jsonb; retry_cmd jsonb; retry_receipt jsonb; j jsonb; first_job jsonb; second_job jsonb;
  read_view jsonb; cursor_state jsonb; stage_input jsonb; first_note jsonb; second_note jsonb;
  first_ref text; second_ref text; first_quote text; second_quote text; result jsonb;
BEGIN
  SELECT * INTO STRICT mac FROM synthesis_handoff_device;

  SELECT string_agg(passage,' ' ORDER BY i),
    jsonb_agg(jsonb_build_object('start',(i-1)*4,'end',i*4,'text',passage) ORDER BY i)
  INTO transcript,segments FROM generate_series(1,100) i
  CROSS JOIN LATERAL (
    SELECT 'Segment '||i||' '||repeat('The orchard observations describe rainfall, watering and local conditions. ',4) AS passage
  ) evidence;

  PERFORM studio.studio_save_record(loc,source,'reference','Rain timing',jsonb_build_object(
    'format','video','transcript',transcript,'transcriptEvidence',
    jsonb_build_object('textSha256',encode(sha256(convert_to(transcript,'UTF8')),'hex'),'segments',segments)),0,actor);
  cmd:=jsonb_build_object('action','enqueueOutline','sourceId',source,'requestId',gen_random_uuid(),'expectedVersion',1,
    'mode','record_text','inputId','transcript','curationVersion',1,'provider','location_order','confirmRoute',true,
    'confirmSubscription',true,'route',jsonb_build_object('candidates',
      jsonb_build_array(jsonb_build_object('kind','device_codex','model',null,'deviceId',mac.device))));
  outline:=(studio.studio_enqueue_knowledge_outline(loc,'substo',actor,cmd)->>'outlineId')::uuid;
  LOOP
    j:=pg_temp.synthesis_claim(mac.token);
    EXIT WHEN j IS NULL;
    ASSERT j#>>'{payload,workflow}'='knowledge_extract';
    ASSERT pg_temp.synthesis_complete(mac.token,j,pg_temp.synthesis_extract(j))='true';
  END LOOP;
  read_view:=studio.studio_get_knowledge_outline(loc,'substo',actor,outline);
  ASSERT NOT read_view ? 'synthesis', 'opening the completed read started synthesis';
  ASSERT jsonb_array_length(studio.studio_video_synthesis_groups(read_view))=2, 'expected two finding groups';
  cmd:=jsonb_build_object('action','synthesizeVideo','outlineId',outline,'requestId',gen_random_uuid(),
    'provider','subscription','confirmSubscription',true);
  receipt:=studio.studio_start_video_synthesis(loc,'substo',actor,cmd);
  first_job:=pg_temp.synthesis_claim(mac.token);
  ASSERT first_job->>'id'=receipt->>'jobId' AND first_job#>>'{route,actual,kind}'='device_codex';
  ASSERT first_job#>>'{payload,snapshot,stage}'='digest' AND first_job->>'attempts'='1';
  stage_input:=first_job#>'{payload,snapshot,sections,0,0}';
  first_ref:=stage_input->>'ref';
  first_quote:=stage_input->>'quote';
  first_note:=jsonb_build_object('title','Rain timing','text','Check the soil after rain.','refs',jsonb_build_array(first_ref));

  -- Model the time order when Complete starts before a heartbeat that refreshes the
  -- device row. The real heartbeat writes clock_timestamp(), later than this statement.
  PERFORM pg_temp.synthesis_heartbeat(mac.token,CASE WHEN wait_for_route
    THEN jsonb_set(mac.report,'{capacity,codex}','false') ELSE mac.report END);
  ASSERT (SELECT seen_at>statement_timestamp() FROM studio.studio_devices WHERE id=mac.device);
  result:=jsonb_build_object('notes',jsonb_build_array(first_note));
  ASSERT pg_temp.synthesis_complete(mac.token,first_job,result)='true';
  ASSERT pg_temp.synthesis_complete(mac.token,first_job,result)='false';
  SELECT video_synthesis INTO STRICT cursor_state FROM studio.studio_knowledge_outlines WHERE id=outline;
  ASSERT cursor_state->>'stage'='digest' AND cursor_state->>'completed'='1' AND cursor_state->>'total'='3';
  ASSERT jsonb_array_length(cursor_state->'pending')=1 AND cursor_state#>'{digests,0,0}'=first_note;
  ASSERT (SELECT status='succeeded' AND attempts=1 FROM studio.studio_jobs WHERE id=(first_job->>'id')::uuid);
  IF wait_for_route THEN
    ASSERT cursor_state->>'jobId' IS NULL AND pg_temp.synthesis_claim(mac.token) IS NULL;
    ASSERT studio.studio_get_knowledge_outline(loc,'substo',actor,outline)#>>'{synthesis,status}'='failed';
    retry_cmd:=cmd||jsonb_build_object('requestId',gen_random_uuid());
    BEGIN
      PERFORM studio.studio_start_video_synthesis(loc,'substo',actor,retry_cmd);
      RAISE EXCEPTION 'No-capacity retry admitted';
    EXCEPTION WHEN SQLSTATE 'P2020' THEN NULL; END;
    ASSERT (SELECT video_synthesis=cursor_state FROM studio.studio_knowledge_outlines WHERE id=outline);
    PERFORM pg_temp.synthesis_heartbeat(mac.token,mac.report);
    ASSERT studio.studio_start_video_synthesis(loc,'substo',actor,cmd)=receipt;
    ASSERT pg_temp.synthesis_claim(mac.token) IS NULL, 'route recovery or receipt replay restarted the stopped run';
    BEGIN
      PERFORM studio.studio_start_video_synthesis(loc,'substo',actor,retry_cmd-'confirmSubscription');
      RAISE EXCEPTION 'Missing retry consent admitted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    retry_receipt:=studio.studio_start_video_synthesis(loc,'substo',actor,retry_cmd);
    ASSERT studio.studio_start_video_synthesis(loc,'substo',actor,retry_cmd)=retry_receipt;
    ASSERT retry_receipt->>'jobId'<>receipt->>'jobId';
  ELSE
    read_view:=studio.studio_get_knowledge_outline(loc,'substo',actor,outline);
    ASSERT read_view#>>'{synthesis,status}'='queued' AND cursor_state->>'jobId' IS NOT NULL,
      format('the ready Mac did not get the next stage (status %s, successor set %s)',
        read_view#>>'{synthesis,status}',cursor_state->>'jobId' IS NOT NULL);
  END IF;

  second_job:=pg_temp.synthesis_claim(mac.token);
  ASSERT second_job#>>'{payload,snapshot,stage}'='digest' AND second_job#>>'{route,actual,kind}'='device_codex';
  ASSERT second_job#>'{payload,snapshot,sections}'=cursor_state#>'{pending,0}';
  stage_input:=second_job#>'{payload,snapshot,sections,0,0}';
  second_ref:=stage_input->>'ref';
  second_quote:=stage_input->>'quote';
  ASSERT first_ref<>second_ref AND first_quote<>second_quote;
  second_note:=jsonb_build_object('title','Moisture check','text','Vary the interval with the moisture.',
    'refs',jsonb_build_array(second_ref));
  ASSERT pg_temp.synthesis_complete(mac.token,second_job,jsonb_build_object('notes',jsonb_build_array(second_note)))='true';
  j:=pg_temp.synthesis_claim(mac.token);
  ASSERT j#>>'{payload,snapshot,stage}'='final' AND j#>>'{route,actual,kind}'='device_codex';
  ASSERT j#>'{payload,snapshot,sections}'=jsonb_build_array(jsonb_build_array(first_note),jsonb_build_array(second_note));
  result:=jsonb_build_object('overview',jsonb_build_object('title','Rain timing','text','Check moisture after rain.',
    'refs',jsonb_build_array(first_ref,second_ref)), 'concepts',jsonb_build_array(
    jsonb_build_object('title','Moisture check','kind','idea','text','Vary the interval with the moisture.',
      'details','[]'::jsonb,'steps','[]'::jsonb,'refs',jsonb_build_array(first_ref,second_ref))), 'ideas','[]'::jsonb);
  ASSERT pg_temp.synthesis_complete(mac.token,j,result)='true';
  ASSERT pg_temp.synthesis_claim(mac.token) IS NULL;
  read_view:=studio.studio_get_knowledge_outline(loc,'substo',actor,outline);
  ASSERT read_view#>>'{synthesis,status}'='ready' AND read_view#>>'{synthesis,completed}'='3';
  ASSERT read_view#>'{synthesis,result}'=result;
  ASSERT (SELECT jsonb_object_agg('finding:'||(b->>'reviewId')||':'||(n-1), f->'quote')
    FROM jsonb_array_elements(read_view->'batches') AS batch(b)
    CROSS JOIN LATERAL jsonb_array_elements(b#>'{result,findings}') WITH ORDINALITY AS finding(f,n))
    @> jsonb_build_object(first_ref,first_quote,second_ref,second_quote);
  ASSERT (SELECT count(*)=3 AND bool_and(status='succeeded' AND attempts=1 AND execution_target='device'
    AND device_id=mac.device AND created_by_clerk_user_id=actor AND route#>>'{actual,kind}'='device_codex')
    FROM studio.studio_jobs WHERE location_id=loc AND payload->>'outlineId'=outline::text AND payload->>'workflow'='video_synthesis');
  ASSERT NOT EXISTS (SELECT FROM studio.studio_ai_attempts WHERE location_id=loc);
  ASSERT NOT EXISTS (SELECT FROM studio.studio_ai_usage WHERE location_id=loc);
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_subject_sources WHERE location_id=loc);
  RAISE NOTICE 'Video synthesis handoff passed (explicit resume: %)',wait_for_route;
END $$;

SELECT pg_temp.synthesis_handoff(false);
SELECT pg_temp.synthesis_handoff(true);
ROLLBACK;
