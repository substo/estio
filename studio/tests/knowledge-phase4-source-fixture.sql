-- Disposable fixture for the source adapter and import-result tests.
-- The device command consumes scripted results. It makes no provider request.
CREATE FUNCTION pg_temp.phase4_pair(p_location text,p_actor text,p_code text,p_token text)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE mac uuid;
BEGIN
  mac:=public.test_knowledge_agent_pair(p_location,p_actor,p_code,p_token);
  UPDATE studio.studio_devices SET seen_at=statement_timestamp(),report=report||'{"knowledgeAgentVersion":1,"knowledgeAgentBudgetVersion":1,
    "knowledgeAgentConversationVersion":1,"knowledgeProjectAccessVersion":1,"deviceAiRouteVersion":1,"knowledgeAgentProviders":["codex"],
    "handlers":["studio.text_run","studio.knowledge_agent"]}' WHERE id=mac;
  RETURN mac;
END $$;

CREATE FUNCTION pg_temp.phase4_source_fixture(p_location text,p_actor text,p_code text,p_token text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE subject uuid; topic uuid; mac uuid;
BEGIN
  PERFORM studio.studio_create_substo_location(p_location,'Source intake fixture',p_actor);
  subject:=(studio.studio_create_knowledge_subject(p_location,'substo',p_actor,gen_random_uuid(),
    'Seed library','product',ARRAY['feature'])->>'topicId')::uuid;
  topic:=(studio.studio_create_knowledge_topic(p_location,'substo',p_actor,gen_random_uuid(),subject,subject,'Seed storage')->>'topicId')::uuid;
  mac:=pg_temp.phase4_pair(p_location,p_actor,p_code,p_token);
  INSERT INTO studio.studio_knowledge_agent_locations VALUES(p_location) ON CONFLICT DO NOTHING;
  RETURN jsonb_build_object('subject',subject,'topic',topic,'device',mac);
END $$;

CREATE FUNCTION pg_temp.phase4_claim(p_token text,p_job uuid)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE claim jsonb; body jsonb;
BEGIN
  claim:=studio.studio_priority_device_command(p_token,'substo','claim',
    '{"workerId":"phase4-fixture","limit":1,"leaseSeconds":90,"knowledgeAgentReady":true,"knowledgeProjectAccessVersion":1,"knowledgeLibrarySectionsVersion":1}')->0;
  ASSERT claim->>'id'=p_job::text,'Expected the selected source job to lease';
  ASSERT claim#>>'{payload,runBudget,paidMicros}'='0','Source lease must use the existing subscription budget';
  body:=jsonb_build_object('workerId','phase4-fixture','jobId',p_job,'leaseToken',claim->'lease_token',
    'capability',claim#>'{payload,capability}');
  RETURN body;
END $$;

CREATE FUNCTION pg_temp.phase4_tool(p_token text,p_body jsonb,p_tool text,p_input jsonb)
RETURNS jsonb LANGUAGE sql AS $$
  SELECT studio.studio_priority_device_command(p_token,'substo','knowledge_agent_tool',
    p_body||jsonb_build_object('tool',p_tool,'input',p_input))
$$;

CREATE FUNCTION pg_temp.phase4_stage(p_token text,p_body jsonb,p_topic uuid,p_quote text DEFAULT NULL,p_claim text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE parts jsonb; ids jsonb; part text; receipt jsonb; proposals jsonb:='[]';
BEGIN
  parts:=pg_temp.phase4_tool(p_token,p_body,'read_thread','{}');
  ASSERT parts->>'coverage'='complete','Fixture fits one read';
  SELECT jsonb_agg(p->'partId') INTO ids FROM jsonb_array_elements(parts->'parts') p;
  IF p_quote IS NOT NULL THEN
    SELECT p->>'partId' INTO STRICT part FROM jsonb_array_elements(parts->'parts') p WHERE strpos(p->>'text',p_quote)>0;
    receipt:=pg_temp.phase4_tool(p_token,p_body,'propose_change',jsonb_build_object(
      'requestKey','fact','operation','insert','targetTopicId',p_topic,'baseVersions','{}'::jsonb,
      'text',p_claim,'reason','Synthetic fact read from the saved source.',
      'evidenceRefs',jsonb_build_array(jsonb_build_object('chunkId',part,'quote',p_quote))));
    ASSERT receipt ? 'proposalId',receipt::text;
    proposals:=jsonb_build_array(receipt->'proposalId');
  END IF;
  PERFORM pg_temp.phase4_tool(p_token,p_body,'complete_intake',jsonb_build_object('processedPartIds',ids,
    'proposalIds',proposals,'skipReason','No further facts for this subject goal.'));
  RETURN p_body||jsonb_build_object('result',jsonb_build_object('capability',p_body->'capability','provider','codex',
    'model','native-default','knowledgeAgent',true,'usage','{"input":100,"cached":0,"output":25}'::jsonb,'wallMs',5));
END $$;

CREATE FUNCTION pg_temp.phase4_complete(p_token text,p_command jsonb)
RETURNS boolean LANGUAGE sql AS $$
  SELECT studio.studio_priority_device_command(p_token,'substo','complete',p_command)='true'::jsonb
$$;

CREATE FUNCTION pg_temp.phase4_video(p_location text,p_actor text,p_record uuid,p_capture uuid,
  p_start numeric,p_end numeric,p_speech text,p_ocr text,p_slides_ready boolean DEFAULT true)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE stamp text; video text; media uuid; frame_key text;
BEGIN
  SELECT studio.studio_video_id_of(source_url) INTO STRICT video FROM studio.studio_records
    WHERE (location_id,id)=(p_location,p_record);
  INSERT INTO studio.studio_video_transcriptions
    (location_id,id,record_id,video_id,origin,actor_app,actor_id,request_key,status,transcript_applied,visual_status)
  VALUES(p_location,p_capture,p_record,video,'paste','substo',p_actor,p_capture::text,'ready',true,CASE WHEN p_slides_ready THEN 'ready' ELSE 'pending' END);
  INSERT INTO studio.studio_video_transcript_chunks(location_id,transcription_id,chunk_index,segments)
  VALUES(p_location,p_capture,0,jsonb_build_array(jsonb_build_object('start',p_start,'end',p_end,'text',p_speech)));
  frame_key:=p_location||'/video-frames/'||p_capture||'/0-'||repeat('a',64)||'.jpg';
  INSERT INTO studio.studio_media_objects(location_id,bucket_id,object_key,original_filename,content_type,byte_size,sha256,created_by_clerk_user_id)
  VALUES(p_location,'frames-test',frame_key,'fixture-frame.jpg','image/jpeg',1,repeat('a',64),p_actor) RETURNING id INTO media;
  INSERT INTO studio.studio_video_frames(location_id,transcription_id,frame_index,time_seconds,scene_start,scene_end,
    ocr_text,selection,sha256,byte_size,content_type,object_key,status,bucket_id,media_object_id)
  VALUES(p_location,p_capture,0,p_start,p_start,p_end,p_ocr,'fixture',repeat('a',64),1,'image/jpeg',frame_key,'verified','frames-test',media);
  stamp:=lpad(floor(p_start/3600)::text,2,'0')||':'||lpad(floor((p_start%3600)/60)::text,2,'0')||':'||lpad(floor(p_start%60)::text,2,'0');
  UPDATE studio.studio_records SET payload=payload||jsonb_build_object('transcript','['||stamp||'] '||p_speech,
    'transcriptionId',p_capture,'transcriptOrigin','mac_local'),version=version+1
  WHERE (location_id,id)=(p_location,p_record);
END $$;
