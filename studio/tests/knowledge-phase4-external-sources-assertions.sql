BEGIN;
\ir knowledge-phase4-source-fixture.sql
\if :{?explicit_video_destinations}
SELECT set_config('studio.test_external_video_suffix','-confirmed',true);
\endif
CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$ SELECT true $$;

CREATE FUNCTION pg_temp.phase4_discover(loc text,actor text,subject uuid,watch uuid,ids jsonb,page text,
  cursor_before text DEFAULT '') RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE token uuid; lease uuid:=gen_random_uuid(); job uuid; dispatch uuid; run uuid; saved jsonb; videos jsonb;
BEGIN
  PERFORM studio.studio_knowledge_watch_command(loc,'substo',actor,gen_random_uuid(),'run',
    jsonb_build_object('id',watch,'subjectId',subject));
  SELECT (target#>>'{_watch,token}')::uuid INTO STRICT token FROM studio.studio_knowledge_watches WHERE (location_id,id)=(loc,watch);
  SELECT id INTO STRICT job FROM studio.studio_jobs WHERE location_id=loc AND idempotency_key='knowledge-watch:'||token;
  UPDATE studio.studio_jobs SET status='running',lease_token=lease,lease_owner='phase4-host',lease_expires_at=clock_timestamp()+interval '10 minutes' WHERE id=job;
  dispatch:=(studio.studio_knowledge_watch_discovery(loc,watch,token,lease)->>'id')::uuid;
  ASSERT (SELECT payload->>'watchPage'=cursor_before FROM studio.studio_jobs WHERE id=dispatch);
  SELECT id INTO STRICT run FROM studio.studio_youtube_schedule_runs WHERE location_id=loc AND job_id=dispatch;
  UPDATE studio.studio_jobs SET status='running',lease_token=lease,lease_owner='phase4-host',lease_expires_at=clock_timestamp()+interval '10 minutes' WHERE id=dispatch;
  ASSERT studio.studio_begin_youtube_discovery(loc,run,dispatch,'phase4-host',lease)->>'outcome'='ready';
  saved:=studio.studio_finish_knowledge_watch_discovery(loc,run,dispatch,'phase4-host',lease,ids,page);
  ASSERT saved=studio.studio_finish_knowledge_watch_discovery(loc,run,dispatch,'phase4-host',lease,'[]','different'),
    'A lost response must reuse the saved records and uploads position';
  videos:=studio.studio_enqueue_discovered_video_transcriptions(loc,run,dispatch,'phase4-host',lease,'{}')->'videos';
  PERFORM studio.studio_attach_youtube_knowledge_intake(loc,run,dispatch,'phase4-host',lease,videos);
  PERFORM studio.studio_attach_youtube_knowledge_intake(loc,run,dispatch,'phase4-host',lease,videos);
  UPDATE studio.studio_jobs SET status='succeeded',finished_at=clock_timestamp(),lease_token=NULL,lease_owner=NULL,lease_expires_at=NULL WHERE id=dispatch;
  ASSERT studio.studio_record_knowledge_watch_check(loc,watch,token,lease,repeat('a',64),NULL,saved->>'nextWatchPage')->>'accepted'='true';
  UPDATE studio.studio_jobs SET status='succeeded',finished_at=clock_timestamp(),lease_token=NULL,lease_owner=NULL,lease_expires_at=NULL WHERE id=job;
  RETURN saved;
END $$;

CREATE FUNCTION pg_temp.phase4_channel_stage(token text,body jsonb,topic uuid,quote text,claim text,shared uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE read jsonb; part text; receipt jsonb; proposals jsonb; target jsonb;
BEGIN
  read:=pg_temp.phase4_tool(token,body,'read_thread','{}');
  ASSERT read->>'coverage'='complete';
  part:=read#>>'{parts,0,partId}';
  IF shared IS NOT NULL THEN
    target:=pg_temp.phase4_tool(token,body,'read_section',jsonb_build_object('id',shared));
    receipt:=pg_temp.phase4_tool(token,body,'propose_change',jsonb_build_object(
      'requestKey','shared','operation','corroborate','targetTopicId',topic,
      'targetIds',jsonb_build_array(shared),'baseVersions',jsonb_build_object(shared,target->'revision'),
      'reason','A second video independently demonstrates the same preparation.',
      'evidenceRefs',jsonb_build_array(jsonb_build_object('chunkId',part,'quote','Dry seeds rest before packing.'))));
    ASSERT receipt ? 'proposalId';
    proposals:=jsonb_build_array(receipt->'proposalId');
  ELSE
    proposals:='[]';
  END IF;
  receipt:=pg_temp.phase4_tool(token,body,'propose_change',jsonb_build_object(
    'requestKey','detail','operation','insert','targetTopicId',topic,'baseVersions','{}'::jsonb,
    'text',claim,'reason','Read the demonstrated preparation in the saved material.',
    'evidenceRefs',jsonb_build_array(jsonb_build_object('chunkId',part,'quote',quote))));
  ASSERT receipt ? 'proposalId';
  PERFORM pg_temp.phase4_tool(token,body,'complete_intake',jsonb_build_object(
    'processedPartIds',jsonb_build_array(part),'proposalIds',proposals||jsonb_build_array(receipt->'proposalId')));
  RETURN body||jsonb_build_object('result',jsonb_build_object('capability',body->'capability','provider','codex',
    'model','native-default','knowledgeAgent',true,'usage','{"input":100,"cached":0,"output":25}'::jsonb,'wallMs',5));
END $$;

DO $$
DECLARE suffix text:=coalesce(current_setting('studio.test_external_video_suffix',true),'');
  loc text:='phase4-external-fixture'||suffix; actor text:='external-owner'||suffix; channel text:='UCeeeeeeeeeeeeeeeeeeeeee';
  a constant text:='channel000A'; b constant text:='channel000B'; c constant text:='channel000C';
  token text:=encode(sha256(uuid_send(gen_random_uuid())),'hex'); grant_version uuid:=gen_random_uuid();
  setup jsonb; subject uuid; topic uuid; watch uuid; input jsonb; found jsonb; claim jsonb; command jsonb;
  record_a uuid; record_b uuid; record_c uuid; capture_a uuid:=gen_random_uuid(); capture_b uuid:=gen_random_uuid();
  capture_c uuid:=gen_random_uuid(); shared uuid; job uuid; failed_job uuid; citation record; proof jsonb;
  other_loc text:='phase4-external-other'||suffix; other_subject uuid; other_watch uuid; media_job uuid;
  result jsonb; scheduled_jobs uuid[]; prior_watch_job uuid; corrected_revision uuid;
BEGIN
  setup:=pg_temp.phase4_source_fixture(loc,actor,CASE WHEN suffix='' THEN 'EXTRNSRC' ELSE 'EXTRNSR4' END,token);
  subject:=(setup->>'subject')::uuid; topic:=(setup->>'topic')::uuid;
  UPDATE studio.studio_devices SET
    desired_config=jsonb_set(desired_config,'{features,transcription}','true'),
    report=report||jsonb_build_object('handlers',(report->'handlers')||'["studio.video_transcribe"]'::jsonb,'video','{"ready":true}'::jsonb)
  WHERE id=(setup->>'device')::uuid;
  INSERT INTO studio.platform_google_youtube_connections(app,clerk_user_id,client_id,refresh_cipher,granted_scopes,version)
  VALUES('substo',actor,'synthetic','{"ciphertext":"sealed","iv":"iv","authTag":"tag","keyId":"fixture"}',
    ARRAY['https://www.googleapis.com/auth/youtube.readonly'],grant_version);
  INSERT INTO studio.studio_youtube_channels(location_id,channel_id,label,approved_by) VALUES(loc,channel,'Fixture channel',actor);
  input:=jsonb_build_object('sourceType','youtube_channel','subjectId',subject,'authority','expert','cadenceHours',6,
    'trustAutoApply',true,'target',jsonb_build_object('channelId',channel));
  watch:=(studio.studio_knowledge_watch_command(loc,'substo',actor,gen_random_uuid(),'create',input)->>'id')::uuid;

  found:=pg_temp.phase4_discover(loc,actor,subject,watch,jsonb_build_array(a,b),'older-page');
  record_a:=(found#>>'{links,0,recordId}')::uuid; record_b:=(found#>>'{links,1,recordId}')::uuid;
  ASSERT (SELECT count(*)=2 FROM studio.studio_knowledge_channel_items WHERE location_id=loc AND watch_id=watch);
  ASSERT NOT EXISTS (SELECT FROM studio.studio_records WHERE location_id=loc AND payload ? 'knowledgeWatch');
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_agent_intakes WHERE location_id=loc), 'Discovery alone is unread';
  ASSERT (SELECT count(*)=2 FROM studio.studio_jobs WHERE location_id=loc AND kind='studio.video_transcribe' AND status='queued'),
    'Replaying a saved discovery still creates one Mac transcription request per video';

  -- An earlier video can fall out of the result while its transcription retries.
  SELECT job_id INTO STRICT media_job FROM studio.studio_video_transcriptions
    WHERE (location_id,record_id,origin)=(loc,record_b,'approved_channel');
  UPDATE studio.studio_jobs SET status='failed',finished_at=clock_timestamp() WHERE id=media_job;
  UPDATE studio.studio_video_transcriptions SET status='failed',error_code='fixture_disconnect'
    WHERE job_id=media_job;
  PERFORM pg_temp.phase4_discover(loc,actor,subject,watch,jsonb_build_array(a),'older-page','older-page');
  ASSERT (SELECT count(*)=1 FROM studio.studio_video_transcriptions
    WHERE (location_id,record_id,origin,status)=(loc,record_b,'approved_channel','queued')),
    'A transient media failure remains eligible outside the latest discovery result';

  -- The saved-media helper supplies exact segments/frames. Fire the same
  -- transcription update trigger used by body completion and delayed OCR.
  PERFORM pg_temp.phase4_video(loc,actor,record_a,capture_a,12.25,15.75,
    'Dry seeds rest before packing. Check the tray seal.','Use waterproof labels.',false);
  UPDATE studio.studio_video_transcriptions SET transcript_applied=false WHERE (location_id,id)=(loc,capture_a);
  UPDATE studio.studio_video_transcriptions SET transcript_applied=true WHERE (location_id,id)=(loc,capture_a);
  SELECT job_id INTO STRICT job FROM studio.studio_knowledge_agent_intakes WHERE (location_id,source_id,part)=(loc,record_a,'body');
  command:=pg_temp.phase4_channel_stage(token,pg_temp.phase4_claim(token,job),topic,'Dry seeds rest before packing.','Dry seeds rest before packing.');
  ASSERT pg_temp.phase4_complete(token,command);
  SELECT statement_id INTO STRICT shared FROM studio.studio_knowledge_statement_evidence WHERE (location_id,source_id)=(loc,record_a);
  UPDATE studio.studio_video_transcriptions SET visual_status='ready' WHERE (location_id,id)=(loc,capture_a);
  SELECT job_id INTO STRICT job FROM studio.studio_knowledge_agent_intakes WHERE (location_id,source_id,part)=(loc,record_a,'slides');
  command:=pg_temp.phase4_stage(token,pg_temp.phase4_claim(token,job),topic,'Use waterproof labels.','Storage labels are waterproof.');
  ASSERT pg_temp.phase4_complete(token,command);

  PERFORM pg_temp.phase4_video(loc,actor,record_b,capture_b,25.25,29.75,
    'Dry seeds rest before packing. Each bag has a batch code.','Slides are still pending.',false);
  UPDATE studio.studio_video_transcriptions SET transcript_applied=false WHERE (location_id,id)=(loc,capture_b);
  UPDATE studio.studio_video_transcriptions SET transcript_applied=true WHERE (location_id,id)=(loc,capture_b);
  SELECT job_id INTO STRICT job FROM studio.studio_knowledge_agent_intakes WHERE (location_id,source_id,part)=(loc,record_b,'body');
  command:=pg_temp.phase4_channel_stage(token,pg_temp.phase4_claim(token,job),topic,
    'Each bag has a batch code.','Each bag has a batch code.',shared);
  ASSERT pg_temp.phase4_complete(token,command);
  ASSERT pg_temp.phase4_complete(token,command);
  ASSERT (SELECT count(*)=3 FROM studio.studio_knowledge_statements WHERE location_id=loc);
  ASSERT (SELECT count(DISTINCT source_id)=2 FROM studio.studio_knowledge_statement_evidence WHERE location_id=loc AND statement_id=shared);
  SELECT array_agg(job_id) INTO scheduled_jobs
    FROM studio.studio_import_result_runs(loc,'substo',actor,record_b) WHERE subject_id=subject;
  ASSERT scheduled_jobs=ARRAY[job];
  result:=studio.studio_import_result_summary(loc,record_b,subject,scheduled_jobs);
  ASSERT result @> '{"added":1,"confirmed":1,"review":0,"duplicates":0}',result::text;
  ASSERT (SELECT count(*)=1 FROM studio.studio_knowledge_import_notices WHERE (location_id,record_id,ref)=(loc,record_b,'scheduled:'||job::text));
  ASSERT (SELECT count(*)=2 FROM studio.studio_knowledge_import_notices WHERE location_id=loc AND record_id=record_a);
  ASSERT (SELECT count(*)=2 FROM studio.studio_import_result_runs(loc,'substo',actor,record_a));
  ASSERT NOT EXISTS (SELECT FROM studio.studio_import_result_runs(loc,'estio',actor,record_b));
  ASSERT NOT EXISTS (SELECT FROM studio.studio_import_result_runs(loc,'substo','unrelated-account',record_b));
  ASSERT NOT EXISTS (SELECT FROM studio.studio_import_result_changes(loc,record_a,subject,scheduled_jobs));
  SELECT revision_no,evidence_id INTO STRICT citation FROM studio.studio_knowledge_statement_evidence
    WHERE (location_id,statement_id,source_id)=(loc,shared,record_b);
  proof:=studio.studio_knowledge_resolve_evidence(loc,'substo',actor,shared,citation.revision_no,citation.evidence_id);
  ASSERT proof->>'status'='ok' AND proof->>'positionStatus'='verified_native'
    AND proof#>>'{source,recordId}'=record_b::text
    AND proof#>>'{position,transcriptionId}'=capture_b::text AND proof#>>'{position,start_sec}'='25.25'
    AND proof->>'quote'='Dry seeds rest before packing.',proof::text;

  other_subject:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),
    'Other seed subject','product',ARRAY['feature'])->>'topicId')::uuid;
  other_watch:=(studio.studio_knowledge_watch_command(loc,'substo',actor,gen_random_uuid(),'create',
    input||jsonb_build_object('subjectId',other_subject))->>'id')::uuid;
  BEGIN
    PERFORM studio.studio_queue_knowledge_intake(loc,'substo',actor,record_a,other_subject,other_watch,'expert'::text,NULL::uuid,'body'::text);
    RAISE EXCEPTION 'A video crossed its watch boundary';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM studio.studio_create_substo_location(other_loc,'Another Location',actor);
  ASSERT NOT EXISTS (SELECT FROM studio.studio_import_result_runs(other_loc,'substo',actor,record_b));
  ASSERT NOT EXISTS (SELECT FROM studio.studio_import_result_changes(loc,record_b,other_subject,scheduled_jobs));
  proof:=studio.studio_knowledge_resolve_evidence(other_loc,'substo',actor,shared,citation.revision_no,citation.evidence_id);
  ASSERT proof->>'status' IS DISTINCT FROM 'ok' AND NOT proof ? 'quote',proof::text;

  found:=pg_temp.phase4_discover(loc,actor,subject,watch,jsonb_build_array(b,a),'', 'older-page');
  ASSERT (found#>>'{links,0,recordId}')::uuid=record_b AND (found#>>'{links,1,recordId}')::uuid=record_a;
  ASSERT (SELECT count(*)=3 FROM studio.studio_knowledge_agent_intakes WHERE location_id=loc);
  found:=pg_temp.phase4_discover(loc,actor,subject,watch,jsonb_build_array(b,c,a),'page-after-late');
  record_c:=(found#>>'{links,1,recordId}')::uuid;
  PERFORM pg_temp.phase4_video(loc,actor,record_c,capture_c,8.5,11.25,
    'The packing date appears on the box.','Slides are still pending.',false);
  UPDATE studio.studio_video_transcriptions SET transcript_applied=false WHERE (location_id,id)=(loc,capture_c);
  UPDATE studio.studio_video_transcriptions SET transcript_applied=true WHERE (location_id,id)=(loc,capture_c);
  SELECT job_id INTO STRICT failed_job FROM studio.studio_knowledge_agent_intakes WHERE (location_id,source_id)=(loc,record_c);
  claim:=pg_temp.phase4_claim(token,failed_job);
  command:=pg_temp.phase4_stage(token,claim,topic);
  UPDATE studio.studio_jobs SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=failed_job;
  ASSERT NOT pg_temp.phase4_complete(token,command);

  -- The late item has now fallen off the result. It remains eligible by association.
  PERFORM pg_temp.phase4_discover(loc,actor,subject,watch,jsonb_build_array(a,b),'','page-after-late');
  SELECT job_id INTO STRICT job FROM studio.studio_knowledge_agent_intakes WHERE (location_id,source_id)=(loc,record_c) AND job_id<>failed_job;
  command:=pg_temp.phase4_stage(token,pg_temp.phase4_claim(token,job),topic,
    'The packing date appears on the box.','The box shows its packing date.');
  ASSERT pg_temp.phase4_complete(token,command) AND pg_temp.phase4_complete(token,command);
  ASSERT (SELECT count(*)=4 FROM studio.studio_knowledge_source_cursor WHERE location_id=loc);
  ASSERT (SELECT count(*)=4 FROM studio.studio_knowledge_statements WHERE location_id=loc);

  UPDATE studio.platform_google_youtube_connections SET version=gen_random_uuid() WHERE (app,clerk_user_id)=('substo',actor);
  ASSERT NOT EXISTS (SELECT FROM studio.studio_import_result_runs(loc,'substo',actor,record_b)), 'The revoked grant must close scheduled results';
  UPDATE studio.studio_video_transcriptions SET visual_status='ready' WHERE (location_id,id)=(loc,capture_c);
  ASSERT (SELECT count(*)=5 FROM studio.studio_knowledge_agent_intakes WHERE location_id=loc), 'A revoked grant cannot offer delayed slides';
  UPDATE studio.platform_google_youtube_connections SET version=grant_version WHERE (app,clerk_user_id)=('substo',actor);
  UPDATE studio.studio_video_transcriptions SET visual_status='ready' WHERE (location_id,id)=(loc,capture_b);
  SELECT job_id INTO STRICT job FROM studio.studio_knowledge_agent_intakes WHERE (location_id,source_id,part)=(loc,record_b,'slides');
  ASSERT (SELECT status='queued' FROM studio.studio_jobs WHERE id=job);
  PERFORM studio.studio_knowledge_watch_command(loc,'substo',actor,gen_random_uuid(),'enable',
    jsonb_build_object('id',watch,'subjectId',subject,'enabled',false));
  ASSERT (SELECT status='cancelled' FROM studio.studio_jobs WHERE id=job), 'Turning off the watch cancels its unread slide lease';
  UPDATE studio.studio_knowledge_watches SET next_run_at=clock_timestamp()-interval '1 day' WHERE (location_id,id)=(loc,watch);
  ASSERT NOT EXISTS (SELECT FROM studio.studio_claim_due_knowledge_watches(25) AS due(job_id)
    JOIN studio.studio_jobs j ON j.id=due.job_id WHERE j.location_id=loc AND j.payload->>'watchId'=watch::text);
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_agent_intakes i JOIN studio.studio_jobs j ON j.id=i.job_id
    WHERE i.location_id=loc AND j.status IN ('queued','running'));

  IF to_regprocedure('studio.studio_confirm_video_destination(text,text,text,uuid,uuid,jsonb,text,uuid,text)') IS NOT NULL THEN
    ASSERT studio.studio_request_import_knowledge(loc,'substo',actor,record_b,capture_b,other_subject)->>'state'='library_only';
    ASSERT NOT EXISTS (SELECT FROM studio.studio_import_result_runs(loc,'substo',actor,record_b) WHERE subject_id=other_subject);
    PERFORM studio.studio_confirm_video_destination(loc,'substo',actor,record_b,gen_random_uuid(),
      jsonb_build_object('kind','existing','id',other_subject,'expectedPath','Other seed subject'),'auto',capture_b,NULL);
    ASSERT (SELECT count(*)=1 FROM studio.studio_import_result_runs(loc,'substo',actor,record_b)
      WHERE subject_id=other_subject AND binding_id IS NOT NULL);
  ELSE
    PERFORM studio.studio_request_import_knowledge(loc,'substo',actor,record_b,capture_b,other_subject);
    ASSERT (SELECT count(*)=1 FROM studio.studio_import_result_runs(loc,'substo',actor,record_b)
      WHERE subject_id=other_subject AND binding_id IS NULL);
  END IF;
  ASSERT NOT EXISTS (SELECT FROM studio.studio_import_result_runs(loc,'substo',actor,record_b) WHERE subject_id=subject);
  PERFORM studio.studio_knowledge_watch_command(loc,'substo',actor,gen_random_uuid(),'enable',
    jsonb_build_object('id',watch,'subjectId',subject,'enabled',true));
  ASSERT (SELECT count(DISTINCT subject_id)=2 FROM studio.studio_import_result_runs(loc,'substo',actor,record_b));
  ASSERT NOT EXISTS (SELECT FROM studio.studio_import_result_changes(loc,record_b,other_subject,scheduled_jobs));
  IF to_regprocedure('studio.studio_knowledge_video_claim_current(studio.studio_jobs)') IS NOT NULL THEN
    UPDATE studio.studio_devices SET report=report||'{"knowledgeLibrarySectionsVersion":1}' WHERE id=(setup->>'device')::uuid;
    SELECT job_id INTO STRICT prior_watch_job FROM studio.studio_knowledge_agent_intakes
      WHERE (location_id,source_id,part)=(loc,record_a,'body');
    UPDATE studio.studio_jobs SET run_after='infinity'
      WHERE location_id=loc AND kind='studio.knowledge_agent' AND status='queued';
    INSERT INTO studio.studio_transcript_correction_revisions(location_id,record_id,capture_id,source_capture_id,
      original_hash,changes,transcript,actor_id)
    SELECT loc,record_a,capture_a,capture_a,md5(r.payload->>'transcript'),
      '[{"chunkIndex":0,"segment":1,"from":0,"through":3,"original":"Dry","replacement":"Clean"}]'::jsonb,
      replace(r.payload->>'transcript','Dry','Clean'),actor
    FROM studio.studio_records r WHERE (r.location_id,r.id)=(loc,record_a) RETURNING id INTO corrected_revision;
    SELECT job_id INTO STRICT job FROM studio.studio_knowledge_agent_intakes
      WHERE (location_id,source_id,part)=(loc,record_a,'body') AND job_id<>prior_watch_job AND source_item->>'watchId'=watch::text;
    UPDATE studio.platform_google_youtube_connections SET version=gen_random_uuid() WHERE (app,clerk_user_id)=('substo',actor);
    ASSERT NOT (SELECT studio.studio_knowledge_video_claim_current(j) FROM studio.studio_jobs j WHERE j.id=job);
    UPDATE studio.platform_google_youtube_connections SET version=grant_version WHERE (app,clerk_user_id)=('substo',actor);
    claim:=pg_temp.phase4_claim(token,job);
    result:=pg_temp.phase4_tool(token,claim,'read_thread','{}');
    ASSERT result#>>'{parts,0,text}' LIKE 'Clean seeds%' AND result#>>'{parts,0,positions,0,correctionRevisionId}'=corrected_revision::text;
    ASSERT (SELECT current.continuation_key=previous.continuation_key
      FROM studio.studio_knowledge_run_usage current CROSS JOIN studio.studio_knowledge_run_usage previous
      WHERE current.job_id=job AND previous.job_id=prior_watch_job);
    ASSERT pg_temp.phase4_complete(token,claim||jsonb_build_object('result',jsonb_build_object(
      'capability',claim->'capability','provider','codex','model','native-default','knowledgeAgent',true,
      'usage','{"input":100,"cached":0,"output":25}'::jsonb,'wallMs',5,
      'sourceCheckpoint',jsonb_build_object('processedPartIds',jsonb_build_array(result#>'{parts,0,partId}'),
        'proposalIds','[]'::jsonb,'skipReason','No further facts for this subject goal.'))));
    ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_imports WHERE (location_id,record_id)=(loc,record_a));
  END IF;
END $$;

DO $$
DECLARE suffix text:=coalesce(current_setting('studio.test_external_video_suffix',true),'');
  loc text:='phase4-web-library'||suffix; actor text:='web-library-owner'||suffix; web_record uuid:=gen_random_uuid(); subject uuid;
  token text:=encode(sha256(uuid_send(gen_random_uuid())),'hex'); ch jsonb; page jsonb; job uuid;
BEGIN
  subject:=(pg_temp.phase4_source_fixture(loc,actor,CASE WHEN suffix='' THEN 'EXTRNWEB' ELSE 'EXTRNWE4' END,token)->>'subject')::uuid;
  PERFORM studio.studio_save_record(loc,web_record,'reference','Packing notes',
    '{"url":"https://vendor.example/docs","platform":"other","description":"Publisher metadata.",
    "websiteText":"Dry seeds rest before packing."}',0,actor);
  ASSERT studio.studio_request_import_knowledge(loc,'substo',actor,web_record,NULL,subject)->>'state'='started';
  SELECT body_job_id INTO STRICT job FROM studio.studio_knowledge_imports i WHERE (i.location_id,i.record_id)=(loc,web_record);
  ch:=pg_temp.phase4_claim(token,job);
  page:=pg_temp.phase4_tool(token,ch,'read_thread','{}');
  ASSERT page#>>'{parts,0,text}'='Dry seeds rest before packing.',page::text;
END $$;
\if :{?phase4_server_results}
COMMIT;
\else
ROLLBACK;
\endif
