BEGIN;
\ir knowledge-phase4-source-fixture.sql

CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$ SELECT true $$;

CREATE FUNCTION pg_temp.corrected_checkpoint(p_token text,p_claim jsonb,p_read jsonb,p_topic uuid,p_quote text DEFAULT NULL,p_text text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE part uuid:=(p_read#>>'{parts,0,partId}')::uuid; proposal jsonb; checkpoint jsonb;
BEGIN
  checkpoint:=jsonb_build_object('processedPartIds',jsonb_build_array(part),'proposalIds','[]'::jsonb,
    'skipReason','No further facts for this subject goal.');
  IF p_quote IS NOT NULL THEN
    proposal:=pg_temp.phase4_tool(p_token,p_claim,'propose_change',jsonb_build_object(
      'requestKey','fact','operation','insert','targetTopicId',p_topic,'baseVersions','{}'::jsonb,
      'text',coalesce(p_text,p_quote),'reason','The fixture source states this fact.',
      'evidenceRefs',jsonb_build_array(jsonb_build_object('chunkId',part,'quote',p_quote))));
    ASSERT proposal ? 'proposalId',proposal::text;
    checkpoint:=(checkpoint-'skipReason')||jsonb_build_object('proposalIds',jsonb_build_array(proposal->'proposalId'));
  END IF;
  RETURN p_claim||jsonb_build_object('result',jsonb_build_object('capability',p_claim->'capability','provider','codex',
    'model','native-default','knowledgeAgent',true,'usage','{"input":1100,"cached":0,"output":125}'::jsonb,'wallMs',5,
    'sourceCheckpoint',checkpoint));
END $$;

CREATE FUNCTION pg_temp.corrected_stale(p_token text,p_command jsonb)
RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  RETURN NOT pg_temp.phase4_complete(p_token,p_command);
EXCEPTION WHEN SQLSTATE 'KA005' OR SQLSTATE 'KA008' THEN
  RETURN true;
END $$;

DO $$
DECLARE loc text:='corrected-video-fixture'; actor text:='corrected-video-owner';
  token text:=encode(sha256(uuid_send(gen_random_uuid())),'hex'); setup jsonb; subject uuid; topic uuid; mac uuid;
  video uuid; old_capture uuid; capture uuid; binding uuid; old_import uuid; old_job studio.studio_jobs;
  transcript text; raw_digest text; speech jsonb; edit jsonb; rev uuid; undo_rev uuid; newer_rev uuid; outline jsonb; review uuid;
  body_job uuid; slide_job uuid; new_body_job uuid; new_slide_job uuid; j uuid; selected uuid;
  claim jsonb; page jsonb; stale jsonb; progress jsonb; saves integer; first_result jsonb; second_result jsonb; third_result jsonb; evidence record;
  fixture integer; duration integer; n integer; stop_at numeric; setting text; quote text; prior_tokens integer;
  original_quote text:='Maubin takes the first measurement.';
  corrected_quote text:='Mobbin Studio takes the first measurement.';
BEGIN
  setup:=pg_temp.phase4_source_fixture(loc,actor,'KBRCAR47',token);
  subject:=(setup->>'subject')::uuid; mac:=(setup->>'device')::uuid;
  topic:=(studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,
    (setup->>'topic')::uuid,'Measurements')->>'topicId')::uuid;
  UPDATE studio.studio_devices SET report=report||'{"knowledgeLibrarySectionsVersion":1}' WHERE id=mac;
  FOR fixture IN 1..2 LOOP
    video:=gen_random_uuid(); old_capture:=gen_random_uuid(); capture:=gen_random_uuid(); binding:=gen_random_uuid();
    duration:=CASE fixture WHEN 1 THEN 1125 ELSE 2396 END;
    n:=CASE fixture WHEN 1 THEN 299 ELSE 311 END;
    stop_at:=round(6*duration::numeric/n,3);
    PERFORM studio.studio_save_record(loc,video,'reference','Corrected video fixture '||fixture,
      jsonb_build_object('url','https://www.youtube.com/watch?v=ZZZZZZZZZ4'||fixture,'platform','youtube','format','video'),0,actor);
    PERFORM pg_temp.phase4_video(loc,actor,video,old_capture,0,1,'Older pass speech.','Older pass slide.',true);
    UPDATE studio.studio_video_transcriptions SET created_at=clock_timestamp()-interval '1 day'
      WHERE (location_id,id)=(loc,old_capture);
    PERFORM pg_temp.phase4_video(loc,actor,video,capture,0,2,'Placeholder speech.','',true);
    UPDATE studio.studio_video_transcriptions SET pass='slides' WHERE (location_id,id)=(loc,capture);
    DELETE FROM studio.studio_video_transcript_chunks WHERE (location_id,transcription_id)=(loc,capture);
    INSERT INTO studio.studio_video_transcript_chunks(location_id,transcription_id,chunk_index,segments)
    SELECT loc,capture,(s-1)/100,jsonb_agg(jsonb_build_object(
      'start',round((s-1)*duration::numeric/n,3),'end',round(s*duration::numeric/n,3),
      'text',CASE WHEN s=1 THEN '🎬 '||original_quote
        WHEN s=6 THEN '🌱 The second seed tray stays on its rack.'
        ELSE 'Passage '||s||' describes the equipment in the synthetic greenhouse.' END) ORDER BY s)
    FROM generate_series(1,n) s GROUP BY (s-1)/100;
    UPDATE studio.studio_video_frames SET scene_start=0,scene_end=stop_at,
      occurrences=jsonb_build_array(jsonb_build_object('start',0,'end',stop_at),
        jsonb_build_object('start',duration-9,'end',duration))
    WHERE (location_id,transcription_id,frame_index)=(loc,capture,0);
    SELECT m.body INTO STRICT transcript FROM studio.studio_records r
      CROSS JOIN LATERAL studio.studio_knowledge_source_media(r,'body') m WHERE (r.location_id,r.id)=(loc,video);
    UPDATE studio.studio_records SET payload=jsonb_set(payload,'{transcript}',to_jsonb(transcript)),version=version+1
      WHERE (location_id,id)=(loc,video);
    SELECT (SELECT md5(jsonb_agg(ch.segments ORDER BY ch.chunk_index)::text)
      FROM studio.studio_video_transcript_chunks ch WHERE (ch.location_id,ch.transcription_id)=(loc,capture)),
      jsonb_agg(s.value||jsonb_build_object('chunkIndex',c.chunk_index,'segment',s.ord) ORDER BY c.chunk_index,s.ord)
    INTO raw_digest,speech
    FROM studio.studio_video_transcript_chunks c
    CROSS JOIN LATERAL jsonb_array_elements(c.segments) WITH ORDINALITY s(value,ord)
    WHERE (c.location_id,c.transcription_id)=(loc,capture)
    GROUP BY c.transcription_id;
    IF fixture=1 THEN
      old_import:=gen_random_uuid();
      old_job:=studio.studio_enqueue_job(loc,'studio.knowledge_agent',jsonb_build_object('subjectId',subject,'update',true),
        'legacy-fixture:'||video,actor,1);
      UPDATE studio.studio_jobs SET status='failed',finished_at=clock_timestamp(),last_error_code='knowledge_context_limit' WHERE id=old_job.id;
      INSERT INTO studio.studio_knowledge_imports(id,location_id,record_id,app,actor,subject_id,transcription_id,body_job_id)
      VALUES(old_import,loc,video,'substo',actor,subject,old_capture,old_job.id);
    END IF;
    ASSERT studio.studio_request_import_knowledge(loc,'substo',actor,video,capture,subject)->>'state'='library_only';
    PERFORM studio.studio_release_video_intake(loc,video,true);
    ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_agent_intakes WHERE (location_id,source_id)=(loc,video));
    IF fixture=2 THEN
      subject:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Second capture','product',ARRAY['feature'])->>'topicId')::uuid;
      topic:=(studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,subject,'Measurements')->>'topicId')::uuid;
      PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,NULL,'ask');
    END IF;
    setting:=CASE fixture WHEN 1 THEN 'auto' ELSE 'ask' END;
    ASSERT studio.studio_confirm_video_destination(loc,'substo',actor,video,binding,
      jsonb_build_object('kind','existing','id',topic,'expectedPath',(SELECT path FROM studio.studio_knowledge_destination_paths(loc) WHERE id=topic)),
      setting,capture,NULL)->>'state'='started';
    SELECT body_job_id INTO STRICT body_job FROM studio.studio_knowledge_imports WHERE id=binding AND transcription_id=capture;
    ASSERT (SELECT confirmed_mode=setting AND destination_id=topic FROM studio.studio_knowledge_imports WHERE id=binding);
    IF fixture=1 THEN
      ASSERT (SELECT destination_id IS NULL AND body_job_id=old_job.id FROM studio.studio_knowledge_imports WHERE id=old_import);
    END IF;
    LOOP
      claim:=pg_temp.phase4_claim(token,body_job);
      page:=pg_temp.phase4_tool(token,claim,'read_thread','{}');
      quote:=CASE WHEN strpos(page#>>'{parts,0,text}',original_quote)>0 AND fixture=1 THEN original_quote END;
      IF quote IS NOT NULL THEN
        ASSERT page#>>'{parts,0,positions,0,transcriptionId}'=capture::text;
      END IF;
      ASSERT pg_temp.phase4_complete(token,pg_temp.corrected_checkpoint(token,claim,page,topic,quote,'The procedure starts with a calibration reading.'));
      EXIT WHEN (SELECT status='succeeded' FROM studio.studio_jobs WHERE id=body_job);
    END LOOP;
    SELECT slides_job_id INTO STRICT slide_job FROM studio.studio_knowledge_imports WHERE id=binding;
    claim:=pg_temp.phase4_claim(token,slide_job);
    page:=pg_temp.phase4_tool(token,claim,'read_thread','{}');
    ASSERT jsonb_array_length(page#>'{parts,0,positions,0,occurrences}')=2;
    stale:=pg_temp.corrected_checkpoint(token,claim,page,topic);
    -- A late verified OCR result adds evidence to a previously empty unit
    -- and to the directly overlapping speech at both appearances.
    UPDATE studio.studio_video_frames SET ocr_text='Mobbin Studio measures the sample.'
    WHERE (location_id,transcription_id,frame_index)=(loc,capture,0);
    PERFORM studio.studio_release_video_intake(loc,video,true);
    ASSERT pg_temp.corrected_stale(token,stale);
    SELECT body_job_id INTO STRICT new_body_job FROM studio.studio_knowledge_imports WHERE id=binding;
    ASSERT new_body_job<>body_job;
    SELECT remaining.tokens_left INTO prior_tokens FROM studio.studio_jobs old
      CROSS JOIN LATERAL studio.studio_knowledge_run_remaining(old,'import:'||video,NULL) remaining WHERE old.id=body_job;
    ASSERT prior_tokens<12000000;
    ASSERT (SELECT count(*) FILTER (WHERE outcome IS NULL) BETWEEN 1 AND 4 AND count(*) FILTER (WHERE outcome IS NOT NULL)>10
      FROM studio.studio_knowledge_library_source_units WHERE job_id=new_body_job);
    ASSERT NOT EXISTS (
      SELECT FROM studio.studio_knowledge_library_source_units u
      WHERE u.job_id=new_body_job AND u.outcome IS NULL AND NOT ((u.address->>'start')::numeric<stop_at
        OR (u.address->>'end')::numeric>duration-9));
    saves:=0;
    LOOP
      ASSERT (SELECT studio.studio_video_job_destination_allowed(a) AND studio.studio_knowledge_video_claim_current(a)
        FROM studio.studio_jobs a WHERE id=new_body_job),'Changed body job does not match the current video';
      claim:=pg_temp.phase4_claim(token,new_body_job);
      page:=pg_temp.phase4_tool(token,claim,'read_thread','{}');
      ASSERT jsonb_array_length(page->'related')>0;
      ASSERT (SELECT continuation_key='import:'||video FROM studio.studio_knowledge_run_usage
        WHERE job_id=new_body_job AND lease_token=(claim->>'leaseToken')::uuid);
      ASSERT pg_temp.phase4_complete(token,pg_temp.corrected_checkpoint(token,claim,page,topic));
      saves:=saves+1;
      SELECT source_outcome->'progress' INTO progress FROM studio.studio_import_result_runs(loc,'substo',actor,video)
        WHERE job_id=new_body_job;
      ASSERT (progress->>'done')::integer=(page->>'section')::integer
        AND (progress->>'done')::integer>saves,progress::text;
      EXIT WHEN (SELECT status='succeeded' FROM studio.studio_jobs WHERE id=new_body_job);
      IF saves=1 THEN
        claim:=pg_temp.phase4_claim(token,new_body_job);
        ASSERT studio.studio_priority_device_command(token,'substo','fail',claim||
          '{"failure":{"code":"fixture_disconnect","message":"Synthetic disconnect.","retryable":false}}')='"failed"';
        ASSERT studio.studio_confirm_video_destination(loc,'substo',actor,video,gen_random_uuid(),
          jsonb_build_object('kind','existing','id',topic,'expectedPath',(SELECT path FROM studio.studio_knowledge_destination_paths(loc) WHERE id=topic)),
          setting,capture,NULL)->>'state'='started';
        ASSERT (SELECT body_job_id=new_body_job FROM studio.studio_knowledge_imports WHERE id=binding);
      END IF;
    END LOOP;
    SELECT slides_job_id INTO STRICT new_slide_job FROM studio.studio_knowledge_imports WHERE id=binding;
    claim:=pg_temp.phase4_claim(token,new_slide_job);
    page:=pg_temp.phase4_tool(token,claim,'read_thread','{}');
    ASSERT page#>>'{parts,0,text}' LIKE '%Mobbin Studio measures the sample.%';
    stale:=pg_temp.corrected_checkpoint(token,claim,page,topic);
    edit:=jsonb_build_array(jsonb_build_object('id','fixture-correction','chunkIndex',0,'segment',1,'from',2,'through',8,
      'original','Maubin','replacement','Mobbin Studio'));
    INSERT INTO studio.studio_transcript_correction_revisions(location_id,record_id,capture_id,source_capture_id,
      original_hash,changes,transcript,actor_id)
    VALUES(loc,video,capture,capture,md5(transcript),edit,studio.studio_render_transcript_correction(speech,edit),actor)
    RETURNING id INTO rev;
    ASSERT pg_temp.corrected_stale(token,stale);
    SELECT body_job_id INTO STRICT j FROM studio.studio_knowledge_imports WHERE id=binding;
    ASSERT j<>new_body_job;
    ASSERT (SELECT count(*) FILTER (WHERE outcome IS NULL)=1 AND count(*) FILTER (WHERE outcome IS NOT NULL)>10
      FROM studio.studio_knowledge_library_source_units WHERE job_id=j);
    claim:=pg_temp.phase4_claim(token,j);
    page:=pg_temp.phase4_tool(token,claim,'read_thread','{}');
    ASSERT page#>>'{parts,0,positions,0,correctionRevisionId}'=rev::text;
    ASSERT page#>>'{parts,0,text}' LIKE '🎬 Mobbin Studio%';
    ASSERT pg_temp.phase4_complete(token,pg_temp.corrected_checkpoint(token,claim,page,topic,corrected_quote));
    ASSERT (SELECT status='succeeded' FROM studio.studio_jobs WHERE id=j);
    PERFORM studio.studio_release_video_intake(loc,video,true);
    ASSERT (SELECT body_job_id=j FROM studio.studio_knowledge_imports WHERE id=binding);
    ASSERT studio.studio_corrected_transcript_quote(loc,video,rev,capture,0,1,2,2+char_length(corrected_quote),corrected_quote);
    ASSERT NOT studio.studio_corrected_transcript_quote(loc,video,rev,old_capture,0,1,2,2+char_length(corrected_quote),corrected_quote);
    ASSERT NOT studio.studio_corrected_transcript_quote(loc,video,rev,capture,0,1,3,3+char_length(corrected_quote),corrected_quote);
    outline:=studio.studio_outline_input(loc,video,NULL,'record_text','transcript');
    ASSERT outline#>>'{units,0,correctionRevisionId}'=rev::text AND outline#>>'{units,0,text}'='🎬 '||corrected_quote;
    INSERT INTO studio.studio_idea_reviews(location_id,request_id,created_by_clerk_user_id,actor_app,request,snapshot,job_id,workflow)
    VALUES(loc,gen_random_uuid(),actor,'substo','{}',jsonb_build_object('mode','outline','units',jsonb_build_array(outline->'units'->0)),
      j,'knowledge_extract') RETURNING id INTO review;
    BEGIN
      UPDATE studio.studio_idea_reviews SET result=jsonb_build_object('findings',jsonb_build_array(
        jsonb_build_object('unitId',outline#>'{units,0,id}','quote',original_quote))) WHERE id=review;
      RAISE EXCEPTION 'A stale raw quote passed corrected outline validation';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
    UPDATE studio.studio_idea_reviews SET result=jsonb_build_object('findings',jsonb_build_array(
      jsonb_build_object('unitId',outline#>'{units,0,id}','quote',corrected_quote))) WHERE id=review;
    DELETE FROM studio.studio_idea_reviews WHERE id=review;
    IF fixture=2 THEN
      ASSERT EXISTS (SELECT FROM studio.studio_knowledge_changes c
        WHERE c.location_id=loc AND c.status='pending' AND c.receipt->>'sourceIntakeJobId'=j::text
          AND c.receipt#>>'{evidence,0,citation,correctionRevisionId}'=rev::text);
      -- Clear the eligible slides job before the next assertion.
      SELECT slides_job_id INTO STRICT selected FROM studio.studio_knowledge_imports WHERE id=binding;
      claim:=pg_temp.phase4_claim(token,selected);
      page:=pg_temp.phase4_tool(token,claim,'read_thread','{}');
      ASSERT pg_temp.phase4_complete(token,pg_temp.corrected_checkpoint(token,claim,page,topic));
    ELSE
      SELECT e.statement_id,e.revision_no,e.evidence_id INTO STRICT evidence
      FROM studio.studio_knowledge_statement_evidence e WHERE e.location_id=loc AND e.source_id=video
        AND e.payload->>'correctionRevisionId'=rev::text;
      first_result:=studio.studio_knowledge_resolve_evidence(loc,'substo',actor,evidence.statement_id,evidence.revision_no,evidence.evidence_id);
      ASSERT first_result->>'quote'=corrected_quote AND first_result->>'positionStatus'='verified_native'
        AND first_result#>>'{position,segmentStart}'='2',first_result::text;
      ASSERT studio.studio_undo_transcript_correction(loc,'substo',actor,video,rev,'fixture-correction');
      SELECT (studio.studio_current_transcript_correction(r)).id INTO undo_rev FROM studio.studio_records r
        WHERE (r.location_id,r.id)=(loc,video);
      ASSERT undo_rev<>rev;
      SELECT body_job_id INTO STRICT selected FROM studio.studio_knowledge_imports WHERE id=binding;
      ASSERT (SELECT status='succeeded' FROM studio.studio_jobs WHERE id=selected);
      ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_run_usage WHERE job_id=selected);
      ASSERT studio.studio_corrected_transcript_quote(loc,video,undo_rev,capture,0,1,2,2+char_length(original_quote),original_quote);
      second_result:=studio.studio_knowledge_resolve_evidence(loc,'substo',actor,evidence.statement_id,evidence.revision_no,evidence.evidence_id);
      ASSERT second_result=first_result;
      ASSERT (SELECT md5(jsonb_agg(c.segments ORDER BY c.chunk_index)::text)=raw_digest
        FROM studio.studio_video_transcript_chunks c
        WHERE (c.location_id,c.transcription_id)=(loc,capture));
      ASSERT EXISTS (SELECT FROM studio.studio_knowledge_statement_evidence e WHERE e.location_id=loc
        AND e.source_id=video AND e.payload->>'quote'=original_quote AND NOT e.payload ? 'correctionRevisionId');
      edit:='[{"id":"later-correction","chunkIndex":0,"segment":6,"from":13,"through":22,"original":"seed tray","replacement":"seed box"}]';
      INSERT INTO studio.studio_transcript_correction_revisions(location_id,record_id,capture_id,source_capture_id,
        original_hash,changes,transcript,actor_id)
      VALUES(loc,video,capture,capture,md5(transcript),edit,studio.studio_render_transcript_correction(speech,edit),actor)
      RETURNING id INTO newer_rev;
      ASSERT studio.studio_corrected_transcript_quote(loc,video,newer_rev,capture,0,6,13,21,'seed box');
      ASSERT NOT studio.studio_corrected_transcript_quote(loc,video,newer_rev,capture,0,1,2,2+char_length(corrected_quote),corrected_quote);
      ASSERT studio.studio_knowledge_resolve_evidence(loc,'substo',actor,evidence.statement_id,evidence.revision_no,evidence.evidence_id)=first_result;
      UPDATE studio.studio_records SET deleted_at=clock_timestamp() WHERE (location_id,id)=(loc,video);
      third_result:=studio.studio_knowledge_resolve_evidence(loc,'substo',actor,evidence.statement_id,evidence.revision_no,evidence.evidence_id);
      ASSERT third_result->>'quote'=corrected_quote AND third_result#>>'{position,correctionRevisionId}'=rev::text,third_result::text;
      BEGIN
        ASSERT studio.studio_knowledge_resolve_evidence(loc,'substo','unknown-account',evidence.statement_id,
          evidence.revision_no,evidence.evidence_id)->>'status'<>'ok';
      EXCEPTION WHEN insufficient_privilege THEN NULL;
      END;
    END IF;
    ASSERT NOT EXISTS (SELECT FROM studio.studio_ai_usage WHERE location_id=loc);
  END LOOP;
END $$;
ROLLBACK;
