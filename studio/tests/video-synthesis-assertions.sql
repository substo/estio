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
ROLLBACK;
