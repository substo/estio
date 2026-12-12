-- A Library import learns through ONE Knowledge agent run, started when the transcript is saved. The slides follow as a second run
-- that reads only the on-screen text. A subject that applies automatically applies the run without review. What the runs taught
-- and the notices for the owner come from SQL, with nothing polling.

-- Drives one agent run to completion the way the paired Mac does. Returns the text the agent read.
CREATE OR REPLACE FUNCTION public.test_import_agent_run(p_token text, p_job uuid, p_target uuid, p_quote text, p_statement text, p_alongside boolean DEFAULT false)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE claim jsonb; body jsonb; response jsonb; part_id uuid; receipt uuid; read_text text; ids jsonb;
BEGIN
 claim:=studio.studio_priority_device_command(p_token,'substo','claim',jsonb_build_object('workerId','kb-import','limit',1,
   'leaseSeconds',90,'knowledgeAgentReady',true,'importKnowledgeOnly',p_alongside))->0;
 ASSERT claim->>'id'=p_job::text,'Claimed another job: '||coalesce(claim::text,'nothing');
 body:=jsonb_build_object('workerId','kb-import','jobId',claim->'id','leaseToken',claim->'lease_token','capability',claim#>'{payload,capability}');
 response:=studio.studio_knowledge_agent_device_command(p_token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','read_thread','input','{}'));
 read_text:=response::text;
 ids:=(SELECT jsonb_agg(p->>'partId') FROM jsonb_array_elements(response->'parts') p);
 IF p_quote IS NOT NULL THEN
  part_id:=(SELECT (p->>'partId')::uuid FROM jsonb_array_elements(response->'parts') p WHERE position(p_quote in p->>'text')>0 LIMIT 1);
  response:=studio.studio_knowledge_agent_device_command(p_token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','propose_change','input',jsonb_build_object(
    'requestKey','import-'||p_job,'operation','insert','targetTopicId',p_target,'text',p_statement,
    'reason','The talk states it.','evidenceRefs',jsonb_build_array(jsonb_build_object('chunkId',part_id,'quote',p_quote)))));
  receipt:=(response->>'proposalId')::uuid;
 END IF;
 response:=studio.studio_knowledge_agent_device_command(p_token,'substo','knowledge_agent_tool',body||jsonb_build_object('tool','complete_intake','input',jsonb_build_object(
   'processedPartIds',ids,'proposalIds',CASE WHEN receipt IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(receipt) END,'skipReason','Nothing else is new.')));
 body:=body||jsonb_build_object('result',jsonb_build_object('capability',body->'capability','provider','codex','model','native-default',
   'knowledgeAgent',true,'usage','{"input":0,"cached":0,"output":0}'::jsonb,'wallMs',0));
 ASSERT studio.studio_knowledge_agent_device_command(p_token,'substo','complete',body)='true','The run did not complete';
 RETURN read_text;
END $$;

DO $$
DECLARE loc text:='kb-import-sql'; actor text:='kb-import-owner'; token text:=repeat('c4',32);
 fixture jsonb; subject uuid; alerts uuid; video uuid:=gen_random_uuid(); tid uuid:=gen_random_uuid(); r jsonb; body_job uuid; slides_job uuid;
 quote text:='Frost alerts now go out when the orchard drops below 1°C for ten minutes.'; slide_quote text:='Alert limit 1°C for 10 minutes';
 seen text; media uuid; vjob uuid; lease uuid:=gen_random_uuid(); vbody jsonb; version_before bigint; n integer; notice record; library_before integer;
BEGIN
 fixture:=public.test_knowledge_agent_fixture(loc,actor,'codex',token,'KBMPQRTV');
 subject:=(fixture->>'subject')::uuid; alerts:=(fixture->>'alerts')::uuid;
 UPDATE studio.studio_devices SET seen_at=statement_timestamp(),report=report||'{"knowledgeAgentConversationVersion":1}'::jsonb WHERE id=(fixture->>'device')::uuid;
 PERFORM studio.studio_save_record(loc,video,'reference','Frost talk',jsonb_build_object('url','https://www.youtube.com/watch?v=abcdefghijk',
   'platform','youtube','format','video','description','Short description of the talk'),0,actor);
 SELECT count(*) INTO library_before FROM studio.studio_records WHERE location_id=loc;
 INSERT INTO studio.studio_video_transcriptions(location_id,id,record_id,video_id,origin,actor_app,actor_id,request_key,status)
 VALUES(loc,tid,video,'abcdefghijk','paste','substo',actor,'import-1','running');

 -- The import asks to learn. The transcript is on its way, so nothing is queued and the description is not read.
 r:=studio.studio_request_import_knowledge(loc,'substo',actor,video,tid,NULL);
 ASSERT r->>'state'='waiting' AND (r->>'subjectId')::uuid=subject,r::text;
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_jobs WHERE location_id=loc AND kind IN ('studio.knowledge_agent','studio.import_knowledge','studio.knowledge_curate'));
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_import_notices WHERE location_id=loc),'A waiting import notified';
 -- Asking again changes nothing.
 ASSERT studio.studio_request_import_knowledge(loc,'substo',actor,video,tid,NULL)->>'state'='waiting';
 ASSERT (SELECT count(*) FROM studio.studio_knowledge_imports WHERE location_id=loc)=1;

 -- The Mac saved the transcript chunks and says so. The run starts now, while the slide scan is still running.
 INSERT INTO studio.studio_video_transcript_chunks(location_id,transcription_id,chunk_index,segments) VALUES
  (loc,tid,0,jsonb_build_array(jsonb_build_object('start',0,'end',5,'text','Welcome back to the orchard channel.'))),
  (loc,tid,1,jsonb_build_array(jsonb_build_object('start',5,'end',12,'text',quote),jsonb_build_object('start',12,'end',20,'text','We also talk about pruning calendars and soil samples.')));
 -- The Mac's own call: a running transcription job with a lease, and the new operation through the device chain.
 INSERT INTO studio.studio_jobs(location_id,kind,payload,idempotency_key,created_by_clerk_user_id,status,execution_target,device_id,lease_owner,lease_token,lease_expires_at,attempts,max_attempts)
 VALUES(loc,'studio.video_transcribe',jsonb_build_object('transcriptionId',tid,'recordId',video),'import-video-'||tid,actor,'running','device',(fixture->>'device')::uuid,'kb-import',lease,clock_timestamp()+interval '5 minutes',1,3)
 RETURNING id INTO vjob;
 UPDATE studio.studio_video_transcriptions SET job_id=vjob,device_id=(fixture->>'device')::uuid WHERE id=tid;
 vbody:=jsonb_build_object('workerId','kb-import','jobId',vjob,'leaseToken',lease);
 BEGIN PERFORM studio.studio_priority_device_command(token,'substo','video_transcript_saved',vbody||'{"chunkCount":3}'); ASSERT false,'Missing chunks were accepted';
 EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
 BEGIN PERFORM studio.studio_priority_device_command(token,'substo','video_transcript_saved',vbody||jsonb_build_object('leaseToken',gen_random_uuid(),'chunkCount',2)); ASSERT false,'A stale lease was accepted';
 EXCEPTION WHEN SQLSTATE '40001' THEN NULL; END;
 ASSERT studio.studio_priority_device_command(token,'substo','video_transcript_saved',vbody||'{"chunkCount":2}')='true','The transcript was not applied';
 ASSERT (SELECT transcript_applied AND status='running' FROM studio.studio_video_transcriptions WHERE id=tid),'The transcription must still be running';
 ASSERT (SELECT payload->>'transcript' LIKE '%'||quote||'%' AND payload->>'transcriptionId'=tid::text FROM studio.studio_records WHERE location_id=loc AND id=video);
 SELECT body_job_id INTO body_job FROM studio.studio_knowledge_imports WHERE location_id=loc AND record_id=video;
 ASSERT body_job IS NOT NULL,'No run started when the transcript was saved';
 ASSERT (SELECT kind='studio.knowledge_agent' AND payload->>'update'='true' AND payload->>'authority'='community' AND NOT payload ? 'part' AND execution_target='device'
   FROM studio.studio_jobs WHERE id=body_job);
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_jobs WHERE location_id=loc AND kind IN ('studio.import_knowledge','studio.knowledge_curate','studio.knowledge_extract'));
 -- Saving the same transcript again is harmless.
 ASSERT studio.studio_priority_device_command(token,'substo','video_transcript_saved',vbody||'{"chunkCount":2}')='true';
 ASSERT (SELECT count(*) FROM studio.studio_jobs WHERE location_id=loc AND kind='studio.knowledge_agent')=1;
 -- A normal claim and a different worker cannot overlap the video.
 ASSERT studio.studio_priority_device_command(token,'substo','claim',
   '{"workerId":"kb-import","limit":1,"leaseSeconds":90,"knowledgeAgentReady":true}')='[]'::jsonb;
 ASSERT studio.studio_priority_device_command(token,'substo','claim',
   '{"workerId":"other-worker","limit":1,"leaseSeconds":90,"knowledgeAgentReady":true,"importKnowledgeOnly":true}')='[]'::jsonb;
 -- A summary finished while the run works. The record version moves; the run keeps working on the text it read.
 UPDATE studio.studio_records SET payload=payload||'{"aiSummary":"A talk about frost alerts."}',version=version+1 WHERE location_id=loc AND id=video;
 seen:=public.test_import_agent_run(token,body_job,alerts,quote,'Frost alerts go out when the orchard stays below 1°C for ten minutes.',true);
 ASSERT position(quote in seen)>0 AND position('Short description' in seen)=0,'The run read the transcript';
 ASSERT (SELECT count(*)=1 AND bool_and(status='proposed') FROM studio.studio_knowledge_updates WHERE location_id=loc AND produced_by_job_id=body_job),
   'A subject that asks first keeps the proposal for review';
 -- The talk is taught but the scan is still running: nothing is announced yet.
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_import_notices WHERE location_id=loc),'Announced before the import finished';

 -- The scan finishes with one slide that has text. The transcript is already there and is not rewritten.
 version_before:=(SELECT version FROM studio.studio_records WHERE location_id=loc AND id=video);
 INSERT INTO studio.studio_media_objects(location_id,bucket_id,object_key,original_filename,content_type,byte_size,sha256,created_by_clerk_user_id)
 VALUES(loc,'frames-test',loc||'/video-frames/'||tid||'/0-'||repeat('a',64)||'.jpg','frame-00000.jpg','image/jpeg',1000,repeat('a',64),actor) RETURNING id INTO media;
 INSERT INTO studio.studio_video_frames(location_id,transcription_id,frame_index,time_seconds,scene_start,scene_end,ocr_text,audio_context,selection,sha256,byte_size,content_type,object_key,status,bucket_id,media_object_id)
 VALUES(loc,tid,0,65,60,80,slide_quote||'. Sensors report every minute while the orchard is occupied.','', 'settled-visual-change',repeat('a',64),1000,'image/jpeg',loc||'/video-frames/'||tid||'/0-'||repeat('a',64)||'.jpg','verified','frames-test',media);
 UPDATE studio.studio_jobs SET status='succeeded',finished_at=clock_timestamp(),lease_owner=NULL,lease_expires_at=NULL WHERE id=vjob;
 UPDATE studio.studio_video_transcriptions SET status='ready',visual_status='ready',frame_count=1,completed_at=clock_timestamp() WHERE id=tid;
 ASSERT (SELECT version FROM studio.studio_records WHERE location_id=loc AND id=video)=version_before;
 SELECT slides_job_id INTO slides_job FROM studio.studio_knowledge_imports WHERE location_id=loc AND record_id=video;
 ASSERT slides_job IS NOT NULL AND slides_job<>body_job,'The slides did not get a follow-up run';
 ASSERT (SELECT payload->>'part'='slides' AND payload->>'update'='true' FROM studio.studio_jobs WHERE id=slides_job);
 ASSERT (SELECT part='slides' FROM studio.studio_knowledge_agent_intakes WHERE job_id=slides_job);
 seen:=public.test_import_agent_run(token,slides_job,alerts,NULL,NULL);
 ASSERT position(slide_quote in seen)>0 AND position('Welcome back' in seen)=0,'The slides run reads only the slide text';
 ASSERT position('Frost alerts go out when the orchard stays below' in seen)>0,'The slides run does not see what the talk run proposed';
 -- Everything finished: one notice asks the owner to review, with what was taught.
 SELECT * INTO notice FROM studio.studio_knowledge_import_notices WHERE location_id=loc AND record_id=video;
 ASSERT notice.kind='review' AND (notice.payload->>'review')::int=1 AND (notice.payload->>'added')::int=0 AND notice.payload->>'subject' IS NOT NULL,notice::text;
 ASSERT (SELECT count(*) FROM studio.studio_knowledge_import_notices WHERE location_id=loc)=1;
 -- A repeat of the same finished import changes nothing.
 PERFORM studio.studio_import_knowledge_advance(loc,video);
 ASSERT (SELECT count(*) FROM studio.studio_knowledge_import_notices WHERE location_id=loc)=1 AND (SELECT count(*) FROM studio.studio_jobs WHERE location_id=loc AND kind='studio.knowledge_agent')=2;
 ASSERT (SELECT count(*) FROM studio.studio_records WHERE location_id=loc)=library_before,'The runs wrote Library records';
END $$;

-- A subject that applies automatically applies an import run's updates without review, and nothing stays to review.
DO $$
DECLARE loc text:='kb-import-sql'; actor text:='kb-import-owner'; token text:=repeat('c4',32);
 subject uuid; alerts uuid; page uuid:=gen_random_uuid(); r jsonb; job uuid; quote text:='Sensors in the orchard report every minute while the grove is occupied.'; notice record;
BEGIN
 SELECT id INTO subject FROM studio.studio_knowledge_topics WHERE location_id=loc AND id=subject_id;
 SELECT t.id INTO alerts FROM studio.studio_knowledge_topics t WHERE t.location_id=loc AND t.subject_id=subject AND t.id<>subject LIMIT 1;
 UPDATE studio.studio_knowledge_topics SET payload=jsonb_set(payload,'{subject,outlineAutoApply}','true') WHERE location_id=loc AND id=subject;
 PERFORM studio.studio_save_record(loc,page,'reference','Sensor notes',jsonb_build_object('url','https://example.com/sensors','platform','web','format','article',
   'description','Orchard notes.'||E'\n\n'||quote||E'\n\n'||'Closing words.'),0,actor);
 -- A page has its text already: the run is queued at once.
 r:=studio.studio_request_import_knowledge(loc,'substo',actor,page,NULL,subject);
 ASSERT r->>'state'='started',r::text;
 SELECT body_job_id INTO job FROM studio.studio_knowledge_imports WHERE location_id=loc AND record_id=page;
 PERFORM public.test_import_agent_run(token,job,alerts,quote,'Sensors report every minute while the grove is occupied.');
 ASSERT (SELECT count(*)=1 AND bool_and(status='auto_applied') FROM studio.studio_knowledge_updates WHERE location_id=loc AND produced_by_job_id=job),
   (SELECT string_agg(status,',') FROM studio.studio_knowledge_updates WHERE location_id=loc AND produced_by_job_id=job);
 ASSERT EXISTS (SELECT 1 FROM studio.studio_knowledge_insights WHERE location_id=loc AND status='approved' AND statement LIKE 'Sensors report every minute%');
 SELECT * INTO notice FROM studio.studio_knowledge_import_notices WHERE location_id=loc AND record_id=page;
 ASSERT notice.kind='done' AND (notice.payload->>'added')::int=1 AND (notice.payload->>'review')::int=0,notice::text;
 UPDATE studio.studio_knowledge_topics SET payload=jsonb_set(payload,'{subject,outlineAutoApply}','false') WHERE location_id=loc AND id=subject;
END $$;

-- Needs the owner: no Mac ready, a failed run, and no subject. Each is noticed once, and a Mac that returns starts the import.
DO $$
DECLARE loc text:='kb-import-sql'; actor text:='kb-import-owner'; token text:=repeat('c4',32); device uuid;
 subject uuid; page uuid:=gen_random_uuid(); r jsonb; job uuid; empty_loc text:='kb-import-empty';
BEGIN
 SELECT id INTO subject FROM studio.studio_knowledge_topics WHERE location_id=loc AND id=subject_id LIMIT 1;
 SELECT id INTO device FROM studio.studio_devices WHERE location_id=loc LIMIT 1;
 UPDATE studio.studio_devices SET seen_at=clock_timestamp()-interval '3 days',report=report-'knowledgeAgentConversationVersion' WHERE id=device;
 PERFORM studio.studio_save_record(loc,page,'reference','Offline page',jsonb_build_object('url','https://example.com/offline','platform','web','format','article',
   'description','A page that waits for the Mac.'),0,actor);
 r:=studio.studio_request_import_knowledge(loc,'substo',actor,page,NULL,subject);
 ASSERT r->>'state'='blocked',r::text;
 ASSERT (SELECT count(*)=1 AND bool_and(kind='blocked' AND ref='mac') FROM studio.studio_knowledge_import_notices WHERE location_id=loc AND record_id=page);
 PERFORM studio.studio_import_knowledge_nudge();
 PERFORM studio.studio_import_knowledge_nudge();
 ASSERT (SELECT count(*) FROM studio.studio_knowledge_import_notices WHERE location_id=loc AND record_id=page)=1,'A repeat noticed again';
 -- The Mac returns during backoff. The next due sweep starts the import.
 UPDATE studio.studio_devices SET seen_at=statement_timestamp(),report=report||'{"knowledgeAgentConversationVersion":1}'::jsonb WHERE id=device;
 PERFORM studio.studio_import_knowledge_nudge();
 ASSERT (SELECT body_job_id IS NULL AND retry_count=1 FROM studio.studio_knowledge_imports WHERE location_id=loc AND record_id=page);
 UPDATE studio.studio_knowledge_imports SET retry_after=statement_timestamp() WHERE location_id=loc AND record_id=page;
 PERFORM studio.studio_import_knowledge_nudge();
 SELECT body_job_id INTO job FROM studio.studio_knowledge_imports WHERE location_id=loc AND record_id=page;
 ASSERT job IS NOT NULL,'The waiting import did not start when the Mac returned';
 -- An expired lease is fenced out and replaced. A later sweep cannot create a duplicate.
 UPDATE studio.studio_jobs SET status='running',attempts=1,lease_owner='expired-fixture',
   lease_token=gen_random_uuid(),lease_expires_at=statement_timestamp()-interval '1 second' WHERE id=job;
 UPDATE studio.studio_knowledge_imports SET retry_after=statement_timestamp() WHERE location_id=loc AND record_id=page;
 PERFORM studio.studio_import_knowledge_nudge();
 ASSERT (SELECT status='failed' AND lease_token IS NULL FROM studio.studio_jobs WHERE id=job);
 SELECT body_job_id INTO STRICT device FROM studio.studio_knowledge_imports WHERE location_id=loc AND record_id=page;
 ASSERT device IS DISTINCT FROM job;
 PERFORM studio.studio_import_knowledge_nudge();
 ASSERT (SELECT body_job_id=device FROM studio.studio_knowledge_imports WHERE location_id=loc AND record_id=page);
 job:=device;
 -- The run fails for good: the owner is told, once.
 UPDATE studio.studio_jobs SET status='failed',finished_at=clock_timestamp(),last_error_code='knowledge_comparison_failed',last_error_message='The paired Mac stopped.' WHERE id=job;
 ASSERT (SELECT count(*)=1 AND bool_and(kind='failed' AND payload->>'step'='knowledge') FROM studio.studio_knowledge_import_notices WHERE location_id=loc AND record_id=page AND kind='failed' AND ref=job::text);
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_import_notices WHERE location_id=loc AND record_id=page AND kind IN ('done','review'));
 -- A Location without any subject cannot learn: the request says so and records nothing.
 PERFORM studio.studio_create_substo_location(empty_loc,'Empty fixture',actor);
 PERFORM studio.studio_save_record(empty_loc,gen_random_uuid(),'reference','x',jsonb_build_object('url','https://example.com/x','platform','web','description','text'),0,actor);
 r:=studio.studio_request_import_knowledge(empty_loc,'substo',actor,(SELECT id FROM studio.studio_records WHERE location_id=empty_loc LIMIT 1),NULL,NULL);
 ASSERT r->>'state'='no_subject',r::text;
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_imports WHERE location_id=empty_loc);
 ASSERT EXISTS (SELECT 1 FROM studio.studio_knowledge_import_notices WHERE location_id=empty_loc AND kind='blocked' AND ref='no_subject');
END $$;

-- Old stages are not reachable from the import request: the intake chokepoint is the one entry.
DO $$
BEGIN
 ASSERT (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='studio' AND p.proname='studio_queue_knowledge_intake')=1,
   'The intake chokepoint must have one signature';
END $$;

-- Unattended learning waits for the paired Mac. No job reaches a paid route on its own, and a Mac that is offline or
-- ineligible leaves the job queued instead of failing it.
DO $$
BEGIN
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_jobs WHERE kind='studio.knowledge_agent'
   AND (execution_target IS DISTINCT FROM 'device' OR route::text ~* '(openai|gemini)_key')),
   'A Knowledge agent job reached a paid route';
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_jobs WHERE kind='studio.knowledge_agent' AND status='failed'
   AND last_error_code IN ('no_route','no_eligible_route','device_offline')),
   'A job failed because no connection was ready instead of waiting';
END $$;
