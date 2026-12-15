BEGIN;
\ir knowledge-phase4-source-fixture.sql
CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$ SELECT true $$;

CREATE FUNCTION pg_temp.library_checkpoint(p_token text,p_claim jsonb,p_read jsonb,p_topic uuid,p_quote text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE part uuid:=(p_read#>>'{parts,0,partId}')::uuid; receipt jsonb; checkpoint jsonb;
BEGIN
  checkpoint:=jsonb_build_object('processedPartIds',jsonb_build_array(part),'proposalIds','[]'::jsonb,
    'skipReason','This scripted section has no further facts for the subject goal.');
  IF p_quote IS NOT NULL THEN
    receipt:=pg_temp.phase4_tool(p_token,p_claim,'propose_change',jsonb_build_object(
      'requestKey','fact','operation','insert','targetTopicId',p_topic,'baseVersions','{}'::jsonb,
      'text',p_quote,'reason','The fixture source states this fact.',
      'evidenceRefs',jsonb_build_array(jsonb_build_object('chunkId',part,'quote',p_quote))));
    ASSERT receipt ? 'proposalId',receipt::text;
    checkpoint:=(checkpoint-'skipReason')||jsonb_build_object('proposalIds',jsonb_build_array(receipt->'proposalId'));
  END IF;
  RETURN p_claim||jsonb_build_object('result',jsonb_build_object('capability',p_claim->'capability','provider','codex',
    'model','native-default','knowledgeAgent',true,'usage','{"input":1100,"cached":0,"output":125}'::jsonb,'wallMs',5,
    'sourceCheckpoint',checkpoint));
END $$;

CREATE FUNCTION pg_temp.library_destination(p_location text,p_actor text,p_video uuid,p_capture uuid,
  p_subject uuid,p_topic uuid,p_request uuid) RETURNS text LANGUAGE plpgsql AS $$
DECLARE path text;
BEGIN
  IF to_regprocedure('studio.studio_confirm_video_destination(text,text,text,uuid,uuid,jsonb,text,uuid,text)') IS NULL THEN
    RETURN studio.studio_request_import_knowledge(p_location,'substo',p_actor,p_video,p_capture,p_subject)->>'state';
  END IF;
  SELECT t.path INTO STRICT path FROM studio.studio_knowledge_destination_paths(p_location) t WHERE t.id=p_topic;
  RETURN studio.studio_confirm_video_destination(p_location,'substo',p_actor,p_video,p_request,
    jsonb_build_object('kind','existing','id',p_topic,'expectedPath',path),'auto',p_capture,NULL)->>'state';
END $$;

DO $$
DECLARE loc text:='library-section-fixture'; actor text:='library-section-owner';
  token text:=encode(sha256(uuid_send(gen_random_uuid())),'hex'); setup jsonb; subject uuid; topic uuid; mac uuid;
  consent boolean:=to_regprocedure('studio.studio_confirm_video_destination(text,text,text,uuid,uuid,jsonb,text,uuid,text)') IS NOT NULL;
  video uuid; capture uuid; request uuid; fixture integer; duration integer; speech_count integer; frames integer;
  j uuid; body_job uuid; slide_job uuid; late_body_job uuid; part text; kind text; binding uuid; statement record; position jsonb;
  claim jsonb; command jsonb; page jsonb; status text; n integer; total integer; transcript text; quote text; result jsonb;
  stats jsonb; old_id text; unit_count integer; segment_count integer; frame_count integer; occurrence_count integer; seen_occurrences integer; previous numeric;
BEGIN
  setup:=pg_temp.phase4_source_fixture(loc,actor,'KBRSECT4',token);
  subject:=(setup->>'subject')::uuid; topic:=(setup->>'topic')::uuid; mac:=(setup->>'device')::uuid;
  IF consent THEN
    topic:=(studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,topic,'Trays')->>'topicId')::uuid;
  END IF;
  ASSERT current_setting('server_version_num')::integer/10000=17;
  ASSERT EXISTS (SELECT FROM pg_extension WHERE extname='vector');
  FOR fixture IN 1..2 LOOP
    video:=gen_random_uuid(); capture:=gen_random_uuid(); request:=gen_random_uuid();
    duration:=CASE fixture WHEN 1 THEN 1125 ELSE 2396 END;
    speech_count:=CASE fixture WHEN 1 THEN 299 ELSE 311 END;
    frames:=CASE fixture WHEN 1 THEN 70 ELSE 35 END;
    PERFORM studio.studio_save_record(loc,video,'reference','Synthetic video '||fixture,
      jsonb_build_object('url','https://www.youtube.com/watch?v=ZZZZZZZZZ6'||fixture,'platform','youtube','format','video'),0,actor);
    PERFORM pg_temp.phase4_video(loc,actor,video,capture,0.25,8,'Seed trays have a serial plate.',
      CASE fixture WHEN 1 THEN 'Display panel spacing is four millimeters.'
        ELSE 'Greenhouse intake filter uses a paper liner.' END,false);
    DELETE FROM studio.studio_video_transcript_chunks WHERE (location_id,transcription_id)=(loc,capture);
    INSERT INTO studio.studio_video_transcript_chunks(location_id,transcription_id,chunk_index,segments)
    SELECT loc,capture,(s-1)/100,jsonb_agg(jsonb_build_object(
      'start',round((s-1)*duration::numeric/speech_count+0.25,3),
      'end',round(s*duration::numeric/speech_count,3),
      'text',CASE WHEN s=1 AND fixture=1 THEN 'Seed trays have a serial plate.'
        WHEN s=1 THEN 'Greenhouse racks carry a temperature sensor.'
        WHEN s=speech_count AND fixture=2 THEN 'Irrigation pumps stop when the reservoir is empty.'
        ELSE format('Synthetic passage %s. %s',s,repeat('The orchard fixture describes equipment use and storage. ',fixture)) END) ORDER BY s)
    FROM generate_series(1,speech_count) s GROUP BY (s-1)/100;
    UPDATE studio.studio_video_frames SET scene_start=0,scene_end=16,occurrences=jsonb_build_array(
      '{"start":0,"end":16}'::jsonb,jsonb_build_object('start',duration-8,'end',duration))
    WHERE (location_id,transcription_id,frame_index)=(loc,capture,0);
    WITH files AS (
      INSERT INTO studio.studio_media_objects(location_id,bucket_id,object_key,original_filename,content_type,byte_size,sha256,created_by_clerk_user_id)
      SELECT loc,'frames-test',loc||'/video-frames/'||capture||'/'||f||'-'||repeat('a',64)||'.jpg',
        'fixture-frame.jpg','image/jpeg',1,repeat('a',64),actor FROM generate_series(1,frames-1) f
      RETURNING *
    ), frames_with_ids AS (
      SELECT files.*,split_part(split_part(object_key,'/',4),'-',1)::integer AS f FROM files
    )
    INSERT INTO studio.studio_video_frames(location_id,transcription_id,frame_index,time_seconds,scene_start,scene_end,
      ocr_text,selection,sha256,byte_size,content_type,object_key,status,bucket_id,media_object_id)
    SELECT loc,capture,f,f*duration::numeric/frames+0.25,f*duration::numeric/frames,(f+1)*duration::numeric/frames,
      CASE WHEN fixture=1 AND f>=frames-2 THEN '' ELSE format('Slide %s. %s',f,repeat('Orchard demonstration uses calibrated equipment. ',CASE fixture WHEN 1 THEN 17 ELSE 15 END)) END,
      'fixture',sha256,1,'image/jpeg',object_key,'verified','frames-test',id
    FROM frames_with_ids;
    UPDATE studio.studio_video_frames f SET occurrences=jsonb_build_array(
      jsonb_build_object('start',f.scene_start,'end',f.scene_end),
      jsonb_build_object('start',duration-7.5+f.frame_index/10.0,'end',duration-6+f.frame_index/10.0))
    WHERE (f.location_id,f.transcription_id)=(loc,capture)
      AND f.frame_index BETWEEN 1 AND CASE fixture WHEN 1 THEN 6 ELSE 9 END;
    ASSERT (SELECT sum(coalesce(jsonb_array_length(f.occurrences),1))=
      CASE fixture WHEN 1 THEN 77 ELSE 45 END
      FROM studio.studio_video_frames f WHERE (f.location_id,f.transcription_id)=(loc,capture));
    SELECT m.body INTO STRICT transcript FROM studio.studio_records r
      CROSS JOIN LATERAL studio.studio_knowledge_source_media(r,'body') m WHERE (r.location_id,r.id)=(loc,video);
    UPDATE studio.studio_records SET payload=jsonb_set(payload,'{transcript}',to_jsonb(transcript)),version=version+1
      WHERE (location_id,id)=(loc,video);
    IF consent THEN
      ASSERT studio.studio_request_import_knowledge(loc,'substo',actor,video,capture,NULL)->>'state'='library_only';
      ASSERT studio.studio_request_import_knowledge(loc,'substo',actor,video,capture,subject)->>'state'='library_only';
      PERFORM studio.studio_wait_import_transcription(loc,'substo',actor,video,'no_mac',subject);
      PERFORM studio.studio_import_knowledge_nudge(loc);
      ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_imports WHERE (location_id,record_id)=(loc,video));
      ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_agent_intakes WHERE (location_id,source_id)=(loc,video));
      ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_subject_sources WHERE (location_id,library_record_id)=(loc,video));
    END IF;
    IF fixture=1 THEN
      UPDATE studio.studio_video_transcriptions SET visual_status='ready' WHERE (location_id,id)=(loc,capture);
      ASSERT pg_temp.library_destination(loc,actor,video,capture,subject,topic,request)=CASE WHEN consent THEN 'waiting' ELSE 'blocked' END,
        'An old companion must wait for the new Library protocol';
      UPDATE studio.studio_devices SET report=report||'{"knowledgeLibrarySectionsVersion":1}' WHERE id=mac;
    END IF;
    ASSERT pg_temp.library_destination(loc,actor,video,capture,subject,topic,gen_random_uuid())='started';
    SELECT body_job_id INTO STRICT body_job FROM studio.studio_knowledge_imports WHERE (location_id,record_id)=(loc,video);
    IF consent THEN
      ASSERT (SELECT payload->>'topicId'=topic::text AND payload ? 'videoDestinationId' FROM studio.studio_jobs WHERE id=body_job);
      ASSERT pg_temp.library_destination(loc,actor,video,capture,subject,topic,gen_random_uuid())='started';
      ASSERT (SELECT count(*)=1 FROM studio.studio_knowledge_agent_intakes WHERE (location_id,source_id)=(loc,video));
    END IF;
    SELECT id INTO STRICT binding FROM studio.studio_knowledge_subject_sources WHERE (location_id,library_record_id)=(loc,video);

    FOREACH part IN ARRAY ARRAY['body','slides'] LOOP
      IF part='body' THEN j:=body_job;
      ELSE
        IF fixture=2 THEN
          UPDATE studio.studio_video_transcriptions SET visual_status='ready' WHERE (location_id,id)=(loc,capture);
          IF to_regprocedure('studio.studio_knowledge_library_replay(studio.studio_records,text,text,jsonb,jsonb,text,jsonb)') IS NOT NULL THEN
            SELECT body_job_id INTO STRICT late_body_job FROM studio.studio_knowledge_imports WHERE (location_id,record_id)=(loc,video);
            ASSERT late_body_job IS DISTINCT FROM body_job;
            WHILE (SELECT jobs.status FROM studio.studio_jobs jobs WHERE jobs.id=late_body_job)='queued' LOOP
              claim:=pg_temp.phase4_claim(token,late_body_job);
              page:=pg_temp.phase4_tool(token,claim,'read_thread','{}');
              ASSERT jsonb_array_length(page->'related')>0,'An OCR replay must read directly affected speech';
              ASSERT pg_temp.phase4_complete(token,pg_temp.library_checkpoint(token,claim,page,topic));
            END LOOP;
            ASSERT (SELECT jobs.status FROM studio.studio_jobs jobs WHERE jobs.id=late_body_job)='succeeded';
          END IF;
        END IF;
        SELECT slides_job_id INTO STRICT slide_job FROM studio.studio_knowledge_imports WHERE (location_id,record_id)=(loc,video);
        j:=slide_job;
        PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,binding,'ask');
      END IF;
      ASSERT j IS NOT NULL;
      total:=0; n:=0; segment_count:=0; frame_count:=0; occurrence_count:=0; previous:=-1;
      LOOP
        claim:=pg_temp.phase4_claim(token,j);
        page:=pg_temp.phase4_tool(token,claim,'read_thread','{}');
        IF consent AND n=0 AND part='body' THEN
          ASSERT pg_temp.phase4_tool(token,claim,'list_outline','{}')->>'rootId'=topic::text;
          BEGIN
            PERFORM pg_temp.phase4_tool(token,claim,'list_outline',jsonb_build_object('rootId',subject));
            RAISE EXCEPTION 'A video comparison widened its destination';
          EXCEPTION WHEN SQLSTATE 'KA001' OR SQLSTATE 'KA004' THEN NULL; END;
        END IF;
        ASSERT page->>'coverage'='complete' AND page->'nextCursor'='null'
          AND jsonb_array_length(page->'parts')=1 AND octet_length((page-'scanText')::text)<50000,page::text;
        ASSERT (page->>'section')::integer=n+1 AND (page#>>'{unit,start}')::numeric>=previous;
        IF n=1 AND part='body' AND fixture=1 AND total=0 THEN
          old_id:=page#>>'{parts,0,partId}';
          unit_count:=(page->>'totalSections')::integer;
          command:=pg_temp.library_checkpoint(token,claim,page,topic);
          ASSERT studio.studio_priority_device_command(token,'substo','fail',claim||
            '{"failure":{"code":"knowledge_context_limit","message":"Synthetic context limit.","retryable":false}}')='"retry_scheduled"';
          ASSERT NOT pg_temp.phase4_complete(token,command);
          ASSERT (SELECT source_section_cursor=1 AND jsonb_array_length(source_sections->'units')=unit_count+1
            FROM studio.studio_knowledge_agent_intakes WHERE job_id=j);
          total:=unit_count+1;
          CONTINUE;
        END IF;
        IF n=1 AND part='body' AND fixture=1 THEN ASSERT page#>>'{parts,0,partId}'<>old_id; END IF;
        IF n=0 AND part='body' AND fixture=1 THEN
          ASSERT EXISTS (SELECT FROM jsonb_array_elements(page->'related') f WHERE f->>'frameIndex'='0');
          BEGIN
            PERFORM pg_temp.phase4_tool(token,claim,'complete_intake',
              jsonb_build_object('processedPartIds',jsonb_build_array(page#>'{parts,0,partId}'),'proposalIds','[]','skipReason','Stopped.'));
            RAISE EXCEPTION 'The tool bypassed the native completion fence';
          EXCEPTION WHEN SQLSTATE 'KA007' THEN NULL; END;
        END IF;
        IF part='body' AND fixture=1 AND n+1=(page->>'totalSections')::integer THEN
          ASSERT EXISTS (SELECT FROM jsonb_array_elements(page->'related') f WHERE f->>'frameIndex'='0'),
            'The final speech section receives a recurring slide from the start';
        END IF;
        IF part='body' AND fixture=2 THEN ASSERT page->'related'='[]','The body pins its original OCR view'; END IF;
        IF part='slides' THEN ASSERT page->'related'<>'[]','The slide pass reads overlapping speech'; END IF;
        previous:=(page#>>'{unit,start}')::numeric;
        quote:=CASE
          WHEN n=0 AND fixture=1 AND part='body' THEN 'Seed trays have a serial plate.'
          WHEN n=0 AND fixture=1 THEN 'Display panel spacing is four millimeters.'
          WHEN n=0 AND part='body' THEN 'Greenhouse racks carry a temperature sensor.'
          WHEN n=0 THEN 'Greenhouse intake filter uses a paper liner.'
          WHEN fixture=2 AND part='body' AND n+1=(page->>'totalSections')::integer THEN 'Irrigation pumps stop when the reservoir is empty.'
        END;
        command:=pg_temp.library_checkpoint(token,claim,page,topic,quote);
        ASSERT pg_temp.phase4_complete(token,command);
        ASSERT pg_temp.phase4_complete(token,command),'Duplicate receipt must acknowledge without duplicate effects';
        ASSERT NOT pg_temp.phase4_complete(token,jsonb_set(command,'{result,wallMs}','6'));
        n:=n+1;
        IF part='body' THEN segment_count:=segment_count+jsonb_array_length(page#>'{parts,0,positions}');
        ELSE
          frame_count:=frame_count+jsonb_array_length(page#>'{parts,0,positions}');
          SELECT sum(coalesce(jsonb_array_length(f->'occurrences'),1)) INTO seen_occurrences
            FROM jsonb_array_elements(page#>'{parts,0,positions}') f;
          occurrence_count:=occurrence_count+seen_occurrences;
        END IF;
        SELECT runs.status,runs.source_outcome->'progress' INTO STRICT status,stats
        FROM studio.studio_import_result_runs(loc,'substo',actor,video) runs WHERE runs.job_id=j;
        ASSERT stats->>'done'=n::text AND (stats->>'total')::integer>=n,stats::text;
        EXIT WHEN status='succeeded';
        ASSERT status='queued';
        IF n=1 AND part='body' AND fixture=1 THEN
          ASSERT studio.studio_import_taught(loc,video) @> '{"added":1,"updated":0,"review":0}';
        END IF;
        IF n=2 AND part='body' AND fixture=1 THEN
          claim:=pg_temp.phase4_claim(token,j);
          ASSERT studio.studio_priority_device_command(token,'substo','fail',claim||
            '{"failure":{"code":"fixture_disconnect","message":"Synthetic disconnect.","retryable":false}}')='"failed"';
          ASSERT pg_temp.library_destination(loc,actor,video,capture,subject,topic,gen_random_uuid())='started';
          ASSERT (SELECT body_job_id=j FROM studio.studio_knowledge_imports WHERE (location_id,record_id)=(loc,video));
        END IF;
      END LOOP;
      ASSERT n=(stats->>'total')::integer AND n>5;
      ASSERT CASE part WHEN 'body' THEN segment_count=speech_count ELSE frame_count=frames
        AND occurrence_count=CASE fixture WHEN 1 THEN 77 ELSE 45 END END;
      ASSERT (SELECT count(*)=n FROM studio.studio_knowledge_run_usage
        WHERE job_id=j AND elapsed_ms IS NOT NULL AND completion_hash IS NOT NULL);
      ASSERT NOT EXISTS (SELECT FROM studio.studio_ai_usage WHERE location_id=loc AND dispatch_key=j);
      ASSERT (SELECT count(*)=n AND count(DISTINCT unit_id)=n AND count(outcome)=n
        FROM studio.studio_knowledge_library_source_units WHERE job_id=j);
      ASSERT NOT EXISTS (SELECT FROM (
        SELECT (address->>'first')::integer AS first,
          lag((address->>'last')::integer,1,-1) OVER (ORDER BY ordinal) AS previous
        FROM studio.studio_knowledge_library_source_units WHERE job_id=j
      ) coverage WHERE coverage.first<>coverage.previous+1);
      IF fixture=1 AND part='slides' THEN
        ASSERT (SELECT sum(jsonb_array_length(address->'missingOcr'))=2
          FROM studio.studio_knowledge_library_source_units WHERE job_id=j);
      END IF;
      ASSERT (SELECT sum((address->>'last')::integer-(address->>'first')::integer+1)=
          CASE u.part WHEN 'body' THEN speech_count ELSE frames END
        FROM studio.studio_knowledge_library_source_units u WHERE job_id=j GROUP BY u.part);
      RAISE NOTICE 'Synthetic % minute % pass saved % sections and covered % exact positions', duration/60.0,part,n,
        CASE part WHEN 'body' THEN segment_count ELSE frame_count END;
    END LOOP;
    result:=studio.studio_import_taught(loc,video);
    IF consent THEN
      ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_changes c
        WHERE c.location_id=loc AND c.receipt->>'sourceRecordId'=video::text
          AND c.receipt#>>'{input,targetTopicId}' IS DISTINCT FROM topic::text);
      ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_agent_intakes i
        WHERE (i.location_id,i.source_id)=(loc,video)
          AND i.source_item->>'destinationTopicId' IS DISTINCT FROM topic::text);
    END IF;
    ASSERT EXISTS (SELECT FROM studio.studio_knowledge_changes c
      CROSS JOIN LATERAL jsonb_array_elements(c.receipt->'evidence') e
      WHERE c.location_id=loc AND c.status='pending' AND c.receipt->>'sourceIntakeJobId'=slide_job::text
        AND e#>>'{citation,transcriptionId}'=capture::text AND e#>>'{citation,frameIndex}'='0'
        AND e#>>'{citation,type}'='ocr');
    IF fixture=1 THEN
      ASSERT result @> '{"added":1,"updated":0,"review":1}',result::text;
      FOR statement IN SELECT e.statement_id,e.revision_no,e.evidence_id FROM studio.studio_knowledge_statement_evidence e
        WHERE e.location_id=loc AND e.source_id=video LOOP
        position:=studio.studio_knowledge_resolve_evidence(loc,'substo',actor,statement.statement_id,statement.revision_no,statement.evidence_id);
        ASSERT position->>'quote'='Seed trays have a serial plate.' AND position#>>'{position,transcriptionId}'=capture::text
          AND (position#>>'{position,start_sec}')::numeric=0.25,position::text;
      END LOOP;
    ELSE ASSERT result @> '{"added":2,"updated":0,"review":1}',result::text;
    END IF;
    ASSERT NOT EXISTS (SELECT FROM studio.studio_import_result_runs('another-location','substo',actor,video));
  END LOOP;
END $$;
ROLLBACK;
