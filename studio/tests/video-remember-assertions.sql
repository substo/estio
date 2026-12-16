BEGIN;
\ir knowledge-phase4-source-fixture.sql

CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$ SELECT true $$;

CREATE FUNCTION pg_temp.remember_claim(token text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT studio.studio_claim_scheduled_device(token,'substo',
    '{"workerId":"remember-fixture","limit":1,"leaseSeconds":90,"resourceMode":"normal","textReady":true}',NULL,NULL)#>'{jobs,0}'
$$;

CREATE FUNCTION pg_temp.remember_complete(token text,j jsonb,output jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT studio.studio_priority_device_command(token,'substo','complete',jsonb_build_object(
    'workerId','remember-fixture','jobId',j->'id','leaseToken',j->'lease_token',
    'result',jsonb_build_object('output',output,'provider','codex','model','native-default')),NULL,NULL)
$$;

CREATE FUNCTION pg_temp.remember_findings(j jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('findings',jsonb_agg(jsonb_build_object(
    'kind','claim','statement',u->'text','unitId',u->'id','suggestedTopic','Orchard',
    'topicPath','["Orchard"]'::jsonb,'evidenceRole','proof','quote',
    CASE WHEN u->>'text' LIKE 'Résumé. %' THEN substr(u->>'text',9) ELSE u->>'text' END,
    'curation','{"featured":true,"use":"Orchard","equivalentPoint":null,"basis":"speaker_claim"}'::jsonb) ORDER BY n))
  FROM jsonb_array_elements(j#>'{payload,snapshot,units}') WITH ORDINALITY AS units(u,n)
$$;

DO $$
DECLARE loc text:='remember-video-fixture'; actor text:='remember-owner'; member text:='remember-member';
  token text:=encode(sha256(uuid_send(gen_random_uuid())),'hex'); config jsonb; device uuid;
  source uuid:=gen_random_uuid(); capture uuid:=gen_random_uuid(); outline uuid; synth uuid; pre jsonb; j jsonb; newer uuid;
  foreign_config jsonb; foreign_source uuid:=gen_random_uuid(); subject uuid; topic uuid; private_topic uuid;
  transcript text; source_version bigint; cmd jsonb; output jsonb; ready jsonb; key_list jsonb; proof_ref text; slide_ref text;
  proposal jsonb; first_result jsonb; remembered_id uuid; rev uuid; reopened jsonb; e record; changed jsonb;
  original_request uuid:=gen_random_uuid(); job_count int; second_receipt uuid; impact jsonb;
  first_quote constant text:='First test the café soil before watering.';
  late_quote constant text:='After rain, wait unless it is dry.';
  slide_quote constant text:='Saturated soil: wait one day.';
BEGIN
  ASSERT current_setting('server_version_num')::integer/10000=17;
  ASSERT EXISTS (SELECT FROM pg_extension WHERE extname='vector');
  ASSERT NOT has_function_privilege('authenticated','studio.studio_remember_video_concept(text,text,text,uuid,uuid,uuid,integer,uuid,text,uuid)','EXECUTE');
  ASSERT has_function_privilege('service_role','studio.studio_remember_video_concept(text,text,text,uuid,uuid,uuid,integer,uuid,text,uuid)','EXECUTE');

  config:=pg_temp.phase4_source_fixture(loc,actor,'REMVBBKA',token);
  foreign_config:=pg_temp.phase4_source_fixture('remember-foreign','remember-other','REMVBBKB',encode(sha256(uuid_send(gen_random_uuid())),'hex'));
  PERFORM public.test_member(loc,member,'member');
  device:=(config->>'device')::uuid;
  subject:=(config->>'subject')::uuid;
  topic:=(config->>'topic')::uuid;
  private_topic:=(studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,subject,'Private cabinet')->>'topicId')::uuid;
  UPDATE studio.studio_knowledge_topics SET payload=payload||'{"visibility":"private"}' WHERE (location_id,id)=(loc,private_topic);
  UPDATE studio.studio_devices SET report=report||'{"videoSynthesisVersion":1,"deviceAiRouteVersion":1,
    "knowledgeResourceVersion":1,"knowledgeOutlineVersion":2,"knowledgeEvidenceVersion":2,
    "knowledgeCurationVersion":1,"knowledgeTakeawayModelVersion":1,"textRouteVersion":1}',seen_at=statement_timestamp() WHERE id=device;
  DELETE FROM public.settings_documents WHERE scope_type='LOCATION' AND scope_id=loc AND domain='location.ai';
  INSERT INTO public.settings_documents(scope_type,scope_id,domain,payload) VALUES('LOCATION',loc,'location.ai',
    '{"aiRouting":{"chain":[{"kind":"device_codex"}]}}');
  PERFORM studio.studio_save_record(loc,source,'reference','Fictional orchard demonstration',
    '{"url":"https://www.youtube.com/watch?v=fixture4321","platform":"youtube","format":"video"}',0,actor);
  PERFORM studio.studio_save_record('remember-foreign',foreign_source,'reference','Other Location video',
    '{"url":"https://www.youtube.com/watch?v=fixture4322","format":"video"}',0,'remember-other');
  PERFORM pg_temp.phase4_video(loc,actor,source,capture,0.25,8,'Résumé. '||first_quote,slide_quote,true);
  UPDATE studio.studio_video_transcript_chunks SET segments=segments||jsonb_build_array(
    jsonb_build_object('start',12,'end',17,'text','Sponsor message.'),
    jsonb_build_object('start',24,'end',31,'text',late_quote))
    WHERE (location_id,transcription_id)=(loc,capture);
  UPDATE studio.studio_video_transcript_chunks SET segments=segments||(
    SELECT jsonb_agg(jsonb_build_object('start',40+i*3,'end',42+i*3,'text','Additional orchard qualification '||i||'.') ORDER BY i)
    FROM generate_series(1,6) i) WHERE (location_id,transcription_id)=(loc,capture);
  SELECT string_agg(seg->>'text',' ' ORDER BY n) INTO STRICT transcript FROM studio.studio_video_transcript_chunks
    CROSS JOIN LATERAL jsonb_array_elements(segments) WITH ORDINALITY AS entries(seg,n)
    WHERE (location_id,transcription_id)=(loc,capture);
  UPDATE studio.studio_records SET payload=payload||jsonb_build_object('transcript',transcript,'transcriptEvidence',
    jsonb_build_object('textSha256',encode(sha256(convert_to(transcript,'UTF8')),'hex'),
      'segments',(SELECT segments FROM studio.studio_video_transcript_chunks WHERE (location_id,transcription_id)=(loc,capture)),
      'frames',jsonb_build_array(jsonb_build_object('ocr',slide_quote,'time',25,'end',30)))),version=version+1
    WHERE (location_id,id)=(loc,source) RETURNING version INTO source_version;
  cmd:=jsonb_build_object('action','enqueueOutline','sourceId',source,'requestId',gen_random_uuid(),'expectedVersion',source_version,
    'mode','record_text','inputId','transcript','curationVersion',1,'provider','location_order','confirmRoute',true,
    'confirmSubscription',true,'synthesizeVideo',true,
    'route',jsonb_build_object('candidates',jsonb_build_array(jsonb_build_object('kind','device_codex','model',null,'deviceId',device))));
  outline:=(studio.studio_enqueue_knowledge_outline(loc,'substo',actor,cmd)->>'outlineId')::uuid;
  j:=pg_temp.remember_claim(token);
  ASSERT j#>>'{payload,workflow}'='knowledge_extract',j::text;
  ASSERT pg_temp.remember_complete(token,j,pg_temp.remember_findings(j))='true';
  j:=pg_temp.remember_claim(token);
  ASSERT j#>>'{payload,workflow}'='video_synthesis',j::text;

  SELECT jsonb_agg(p->'ref' ORDER BY n),max(p->>'ref') FILTER (WHERE p->>'quote'=late_quote),
    max(p->>'ref') FILTER (WHERE p->>'type'='ocr')
  INTO key_list,proof_ref,slide_ref FROM jsonb_array_elements(j#>'{payload,snapshot,sections,0}') WITH ORDINALITY points(p,n);
  ASSERT key_list->>0 IS NOT NULL AND proof_ref IS NOT NULL AND slide_ref IS NOT NULL,key_list::text;
  output:=jsonb_build_object('overview',jsonb_build_object('title','Orchard overview','text','Seasonal observations.','refs',jsonb_build_array(key_list->0)),
    'concepts',jsonb_build_array(
      jsonb_build_object('title','Moisture check','kind','method','text','The gardener demonstrates a moisture check.',
        'refs',jsonb_build_array(key_list->0,proof_ref),'steps',jsonb_build_array(
          jsonb_build_object('title','Test the soil','text','Check the soil first.','refs',jsonb_build_array(key_list->0)),
          jsonb_build_object('title','Adjust the interval','text','Use the result to decide when to water.','refs',jsonb_build_array(proof_ref))),
        'details',jsonb_build_array(jsonb_build_object('title','Rain exception','text','Wait after rain unless the soil is dry. The slide gives a one-day rule for saturated soil.',
          'refs',jsonb_build_array(proof_ref,slide_ref)))),
      jsonb_build_object('title','Another concept','kind','idea','text',repeat('A separate idea for the fixture. ',17),
        'refs',jsonb_build_array(key_list->0,key_list->2,key_list->3,key_list->4,key_list->5,key_list->6,key_list->7,key_list->8),
        'steps','[]'::jsonb,'details',jsonb_build_array(
          jsonb_build_object('title','First qualification','text',repeat('Separate qualification. ',23),'refs',jsonb_build_array(key_list->9)),
          jsonb_build_object('title','Second qualification','text',repeat('Another qualification. ',23),'refs',jsonb_build_array(key_list->7))))),
    'ideas',jsonb_build_array(jsonb_build_object('title','Creative suggestion','angle','Test an unseen planter.',
      'hook','A proposed question.','payoff','A new creative ending.','refs',jsonb_build_array(proof_ref))));
  ASSERT pg_temp.remember_complete(token,j,output)='true';
  ready:=studio.studio_get_knowledge_outline(loc,'substo',actor,outline)->'synthesis';
  ASSERT ready->>'status'='ready';
  synth:=(ready->>'rememberReadId')::uuid;
  ASSERT synth=(j->>'id')::uuid;
  SELECT count(*) INTO job_count FROM studio.studio_jobs WHERE location_id=loc;

  pre:=studio.studio_remember_video_concept(loc,'substo',member,source,outline,synth,0,topic);
  ASSERT pre->>'path'='Seed library / Seed storage' AND pre->'concept'=output#>'{concepts,0}';
  ASSERT jsonb_array_length(pre->'evidence')=3;
  ASSERT pre#>'{evidence,0,citation,startByte}'=to_jsonb(octet_length('Résumé. '));
  ASSERT pre->'evidence' @> jsonb_build_array(jsonb_build_object('citation',jsonb_build_object('quote',slide_quote,'type','ocr')));
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_changes WHERE location_id=loc);
  BEGIN
    PERFORM studio.studio_remember_video_concept(loc,'substo',actor,source,outline,synth,0,topic,pre->>'token',gen_random_uuid());
    RAISE EXCEPTION 'A preview from a different account was accepted';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
  BEGIN
    PERFORM studio.studio_remember_video_concept(loc,'substo',member,source,outline,synth,1,topic,pre->>'token',gen_random_uuid());
    RAISE EXCEPTION 'A different concept was accepted';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
  BEGIN
    PERFORM studio.studio_remember_video_concept(loc,'substo',member,source,outline,synth,0,private_topic);
    RAISE EXCEPTION 'A member accessed a private destination';
  EXCEPTION WHEN no_data_found THEN NULL; END;
  BEGIN
    PERFORM studio.studio_remember_video_concept(loc,'substo',actor,source,outline,synth,0,(foreign_config->>'topic')::uuid);
    RAISE EXCEPTION 'A foreign destination was accepted';
  EXCEPTION WHEN no_data_found THEN NULL; END;
  BEGIN
    PERFORM studio.studio_remember_video_concept(loc,'substo',actor,foreign_source,outline,synth,0,topic);
    RAISE EXCEPTION 'A foreign video was accepted';
  EXCEPTION WHEN no_data_found THEN NULL; END;
  BEGIN
    PERFORM studio.studio_remember_video_concept(loc,'estio',actor,source,outline,synth,0,topic);
    RAISE EXCEPTION 'Wrong app accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM studio.studio_remember_video_concept(loc,'substo',member,source,outline,synth,2,topic);
    RAISE EXCEPTION 'A creative idea or invalid index was accepted';
  EXCEPTION WHEN no_data_found THEN NULL; END;
  UPDATE studio.studio_knowledge_topics SET payload=payload||'{"name":"Renamed shelf"}' WHERE (location_id,id)=(loc,topic);
  BEGIN
    PERFORM studio.studio_remember_video_concept(loc,'substo',member,source,outline,synth,0,topic,pre->>'token',gen_random_uuid());
    RAISE EXCEPTION 'A renamed destination was accepted';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
  UPDATE studio.studio_knowledge_topics SET payload=payload||'{"name":"Seed storage"}' WHERE (location_id,id)=(loc,topic);

  SET LOCAL ROLE service_role;
  first_result:=studio.studio_remember_video_concept(loc,'substo',member,source,outline,synth,0,topic,pre->>'token',original_request);
  RESET ROLE;
  remembered_id:=(first_result->>'receiptId')::uuid;
  ASSERT first_result->>'state'='pending' AND first_result->>'subjectId'=subject::text;
  ASSERT studio.studio_remember_video_concept(loc,'substo',member,source,outline,synth,0,topic,pre->>'token',original_request)=first_result;
  ASSERT studio.studio_remember_video_concept(loc,'substo',member,source,outline,synth,0,topic,pre->>'token',gen_random_uuid())=first_result;
  pre:=studio.studio_remember_video_concept(loc,'substo',actor,source,outline,synth,0,topic);
  ASSERT studio.studio_remember_video_concept(loc,'substo',actor,source,outline,synth,0,topic,pre->>'token',gen_random_uuid())=first_result;
  SELECT c.receipt INTO STRICT proposal FROM studio.studio_knowledge_changes c WHERE c.location_id=loc AND c.idempotency_key=remembered_id::text;
  ASSERT proposal#>>'{input,text}' LIKE '%'||chr(10)||chr(10)||'1. Test the soil%2. Adjust the interval%Rain exception%';
  ASSERT proposal::text NOT LIKE '%unseen planter%' AND proposal::text NOT LIKE '%Sponsor message%' AND proposal::text NOT LIKE '%Another concept%';
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_statements WHERE location_id=loc);
  ASSERT studio.studio_read_knowledge_pending_quotes(loc,'substo',member,subject,remembered_id)=jsonb_build_array(first_quote,late_quote,slide_quote);
  ASSERT (SELECT count(*)=1 FROM studio.studio_knowledge_changes WHERE location_id=loc);
  ASSERT EXISTS (SELECT FROM studio.studio_knowledge_erasure_graph(loc,'library',source)
    WHERE kind='receipt' AND address=remembered_id::text);

  UPDATE studio.studio_records SET payload=payload||'{"visibility":"restricted"}' WHERE (location_id,id)=(loc,source);
  ASSERT studio.studio_read_knowledge_pending_quotes(loc,'substo',actor,subject,remembered_id)='[]';
  ASSERT studio.studio_apply_knowledge_update(loc,'substo',actor,gen_random_uuid(),remembered_id,'owner','{}')->>'outcome'='stale';
  BEGIN
    PERFORM studio.studio_remember_video_concept(loc,'substo',actor,source,outline,synth,0,topic,pre->>'token',gen_random_uuid());
    RAISE EXCEPTION 'A restricted video was accepted';
  EXCEPTION WHEN no_data_found THEN NULL; END;
  UPDATE studio.studio_records SET payload=payload||'{"visibility":"private"}' WHERE (location_id,id)=(loc,source);
  BEGIN
    PERFORM studio.studio_remember_video_concept(loc,'substo',actor,source,outline,synth,0,topic);
    RAISE EXCEPTION 'A private video was accepted';
  EXCEPTION WHEN no_data_found THEN NULL; END;
  UPDATE studio.studio_records SET payload=payload-'visibility' WHERE (location_id,id)=(loc,source);

  BEGIN
    PERFORM studio.studio_apply_knowledge_update(loc,'substo',actor,gen_random_uuid(),remembered_id,'owner',
      '{"text":"Attempted replacement without original evidence."}');
    RAISE EXCEPTION 'A direct replacement was accepted';
  EXCEPTION WHEN SQLSTATE 'KA004' THEN NULL; END;
  rev:=(studio.studio_apply_knowledge_update(loc,'substo',actor,gen_random_uuid(),remembered_id,'owner','{}')->>'statementId')::uuid;
  ASSERT rev IS NOT NULL;
  SET CONSTRAINTS ALL IMMEDIATE;
  SET CONSTRAINTS ALL DEFERRED;
  ASSERT (SELECT full_text=proposal#>>'{input,text}' AND levels=proposal#>'{input,levels}'
    FROM studio.studio_knowledge_statement_revisions WHERE (location_id,statement_id,revision_no)=(loc,rev,1));
  FOR e IN SELECT evidence_id,source_id,payload FROM studio.studio_knowledge_statement_evidence
    WHERE (location_id,statement_id,revision_no)=(loc,rev,1) LOOP
    reopened:=studio.studio_knowledge_resolve_evidence(loc,'substo',member,rev,1,e.evidence_id);
    ASSERT reopened->>'quote'=e.payload->>'quote' AND reopened#>>'{position,type}'=e.payload->>'type'
      AND reopened#>>'{source,recordId}'=source::text AND reopened#>>'{source,name}'='Fictional orchard demonstration'
      AND reopened#>>'{source,kind}'='library_item' AND reopened->>'positionStatus'='verified_native'
      AND reopened->>'fromSnapshot'='false',reopened::text;
    ASSERT reopened#>'{position,start_sec}'=e.payload->'start_sec' AND reopened->'fingerprint'=e.payload->'sourceVersion';
  END LOOP;
  ASSERT (SELECT count(*)=3 FROM studio.studio_knowledge_quote_anchors WHERE (location_id,statement_id)=(loc,rev));

  ASSERT studio.studio_library_delete_checked(loc,'substo',actor,source,
    studio.studio_library_delete_preview(loc,'substo',actor,source)->>'impactVersion','{}',true,false)->>'outcome'='ok';
  SELECT evidence_id,payload INTO e FROM studio.studio_knowledge_statement_evidence
    WHERE (location_id,statement_id,revision_no)=(loc,rev,1) LIMIT 1;
  reopened:=studio.studio_knowledge_resolve_evidence(loc,'substo',actor,rev,1,e.evidence_id);
  ASSERT reopened#>>'{source,removed}'='true' AND reopened->>'quote'=e.payload->>'quote',reopened::text;
  ASSERT studio.studio_restore_bin_item(loc,'substo',actor,'library',source);

  pre:=studio.studio_remember_video_concept(loc,'substo',actor,source,outline,synth,1,topic);
  second_receipt:=(studio.studio_remember_video_concept(loc,'substo',actor,source,outline,synth,1,topic,
    pre->>'token',gen_random_uuid())->>'receiptId')::uuid;
  ASSERT jsonb_array_length(studio.studio_read_knowledge_pending_quotes(loc,'substo',member,subject,second_receipt))=9;
  ASSERT studio.studio_dismiss_knowledge_update(loc,'substo',actor,gen_random_uuid(),second_receipt)->>'outcome'='dismissed';
  ASSERT studio.studio_remember_video_concept(loc,'substo',actor,source,outline,synth,1,topic,pre->>'token',gen_random_uuid())->>'state'='dismissed';
  ASSERT studio.studio_undo_knowledge_update(loc,'substo',actor,gen_random_uuid(),remembered_id)->>'outcome'='undone';
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_statements WHERE location_id=loc AND status='approved');
  ASSERT (SELECT count(*)=job_count FROM studio.studio_jobs WHERE location_id=loc);
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_subject_sources WHERE location_id=loc);
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_imports WHERE location_id=loc);
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_paste_submissions WHERE location_id=loc);

  pre:=studio.studio_remember_video_concept(loc,'substo',actor,source,outline,synth,1,subject);
  second_receipt:=(studio.studio_remember_video_concept(loc,'substo',actor,source,outline,synth,1,subject,
    pre->>'token',gen_random_uuid())->>'receiptId')::uuid;
  -- A fresh authorized read with identical proof can restore a stale pending
  -- proposal, without making a second proposal or resetting an earlier Skip.
  SELECT version INTO source_version FROM studio.studio_records WHERE (location_id,id)=(loc,source);
  newer:=(studio.studio_enqueue_knowledge_outline(loc,'substo',actor,cmd||jsonb_build_object('requestId',gen_random_uuid(),
    'expectedVersion',source_version))->>'outlineId')::uuid;
  ASSERT newer<>outline;
  ASSERT studio.studio_apply_knowledge_update(loc,'substo',actor,gen_random_uuid(),second_receipt,'owner','{}')->>'outcome'='stale';
  j:=pg_temp.remember_claim(token);
  ASSERT pg_temp.remember_complete(token,j,pg_temp.remember_findings(j))='true';
  j:=pg_temp.remember_claim(token);
  output:=replace(output::text,split_part(key_list->>0,':',2),split_part(j#>>'{payload,snapshot,sections,0,0,ref}',':',2))::jsonb;
  ASSERT pg_temp.remember_complete(token,j,output)='true';
  synth:=(j->>'id')::uuid;
  outline:=newer;
  pre:=studio.studio_remember_video_concept(loc,'substo',actor,source,outline,synth,1,subject);
  ASSERT studio.studio_remember_video_concept(loc,'substo',actor,source,outline,synth,1,subject,pre->>'token',gen_random_uuid())->>'receiptId'=second_receipt::text;
  ASSERT (SELECT count(*)=3 FROM studio.studio_knowledge_changes WHERE location_id=loc AND kind='add');
  ASSERT (SELECT c.receipt#>>'{videoConcept,outlineId}'=newer::text
    FROM studio.studio_knowledge_changes c WHERE c.location_id=loc AND c.idempotency_key=second_receipt::text);
  pre:=studio.studio_remember_video_concept(loc,'substo',actor,source,outline,synth,1,topic);
  ASSERT studio.studio_remember_video_concept(loc,'substo',actor,source,outline,synth,1,topic,pre->>'token',gen_random_uuid())->>'state'='dismissed';
  pre:=studio.studio_remember_video_concept(loc,'substo',actor,source,outline,synth,1,subject);
  changed:=studio.studio_remember_video_concept(loc,'substo',member,source,outline,synth,1,subject);
  DELETE FROM public."UserLocationRole" WHERE "locationId"=loc AND "userId"=(SELECT id FROM public."User" WHERE "clerkId"=member);
  BEGIN
    PERFORM studio.studio_remember_video_concept(loc,'substo',member,source,outline,synth,1,subject,changed->>'token',gen_random_uuid());
    RAISE EXCEPTION 'A former member was accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  UPDATE studio.studio_records SET payload=payload||'{"transcript":"Corrected saved transcript."}' WHERE (location_id,id)=(loc,source);
  ASSERT studio.studio_apply_knowledge_update(loc,'substo',actor,gen_random_uuid(),second_receipt,'owner','{}')->>'outcome'='stale';
  BEGIN
    PERFORM studio.studio_remember_video_concept(loc,'substo',actor,source,outline,synth,1,subject,pre->>'token',gen_random_uuid());
    RAISE EXCEPTION 'Stale synthesis was accepted';
  EXCEPTION WHEN serialization_failure THEN NULL; END;

  impact:=studio.studio_preview_knowledge_erasure(loc,'substo',actor,'library',source);
  ASSERT studio.studio_request_knowledge_erasure(loc,'substo',actor,gen_random_uuid(),'library',source,(impact->>'version')::integer,
    impact->>'stamp')->>'outcome'='accepted';
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_changes WHERE location_id=loc AND receipt IS NOT NULL);
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_quote_anchors WHERE location_id=loc);
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_citation_snapshots WHERE location_id=loc);
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_commands WHERE location_id=loc AND request->>'action'='remember_video_concept');
  RAISE NOTICE 'Remember verified Review, three exact citations, decision replay, access fences and erasure';
END $$;
ROLLBACK;
