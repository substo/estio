-- A source details run uses the requesting Mac's lease, stores batches before completion and survives duplicate delivery.
DO $$
<<source_details_assert>>
DECLARE
 loc text:='cc000000-0000-4000-8000-0000000000b1';
 owner_id text:='cs-owner';
 h text:=repeat('a',64);
 other text:=repeat('c',64);
 source_id uuid:=gen_random_uuid();
 import_id uuid:=gen_random_uuid();
 device_id uuid;
 import_job studio.studio_jobs%rowtype;
 url text:='https://www.youtube.com/watch?v=dQw4w9WgXcQ';
 req uuid:=gen_random_uuid();
 base jsonb:='{"workerId":"mac","leaseSeconds":120,"limit":1,"sourceDetailsReady":true}';
 claim jsonb;
 lease jsonb;
 batch jsonb;
 j uuid;
 outcome jsonb;
 held_request uuid:=gen_random_uuid();
 held_command jsonb;
BEGIN
 UPDATE studio.studio_devices SET processing_enabled=true,paused=false,
  report='{"handlers":["studio.source_details"],"sourceDetailsReady":true,"sourceCommentsVersion":1}'
  WHERE token_hash=h RETURNING id INTO device_id;
 INSERT INTO studio.studio_records(location_id,id,kind,title,payload)
  VALUES(loc,source_id,'reference','Fixture',jsonb_build_object('url',url));
 IF has_table_privilege('authenticated','studio.studio_source_details_comments','SELECT')
   OR has_function_privilege('authenticated','studio.studio_source_details_device_command(text,text,text,jsonb,text,jsonb)','EXECUTE')
 THEN RAISE EXCEPTION 'Source details permissions leaked'; END IF;
 BEGIN
  PERFORM studio.studio_request_source_details(loc,'substo','cs-other',source_id,url,url,gen_random_uuid(),'comments');
  RAISE EXCEPTION 'A foreign Location account could enqueue a fetch';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 j:=(studio.studio_request_source_details(loc,'substo',owner_id,source_id,url,url,req)->>'jobId')::uuid;
 IF j IS NULL OR j IS DISTINCT FROM (studio.studio_request_source_details(loc,'substo',owner_id,source_id,url,url,gen_random_uuid())->>'jobId')::uuid
 THEN RAISE EXCEPTION 'Active fetch was not reused'; END IF;
 claim:=studio.studio_source_details_device_command(h,'substo','claim',base||'{"sourceMetadataReady":true,"backgroundAutomationReady":false}');
 IF claim#>>'{0,id}'=j::text OR NOT EXISTS (SELECT FROM studio.studio_jobs WHERE id=j AND status='queued' AND attempts=0)
 THEN RAISE EXCEPTION 'An explicit hold was ignored before the Mac report was updated'; END IF;
 claim:=studio.studio_source_details_device_command(h,'substo','claim',base);
 IF claim#>>'{0,id}' IS DISTINCT FROM j::text THEN RAISE EXCEPTION 'Companion 111-compatible claim failed: %',claim; END IF;
 lease:=jsonb_build_object('workerId','mac','jobId',j,'leaseToken',claim#>>'{0,lease_token}');
 IF studio.studio_source_details_device_command(h,'substo','source_details_batch',lease||'{"meta":{"title":"Fixture details"}}')<>'true'::jsonb
 THEN RAISE EXCEPTION 'Metadata not saved'; END IF;
 batch:=lease||'{"rows":[{"id":"parent111","text":"First"},{"id":"parent111.reply","parentId":"parent111","text":"Reply"}]}';
 IF studio.studio_source_details_device_command(other,'substo','source_details_batch',batch)<>'false'::jsonb
   OR studio.studio_source_details_device_command(h,'substo','source_details_batch',batch||jsonb_build_object('leaseToken',gen_random_uuid()))<>'false'::jsonb
 THEN RAISE EXCEPTION 'Invalid device or lease wrote rows'; END IF;
 FOR n IN 1..2 LOOP
  IF studio.studio_source_details_device_command(h,'substo','source_details_batch',batch)<>'true'::jsonb
  THEN RAISE EXCEPTION 'Batch was rejected'; END IF;
 END LOOP;
 IF (SELECT count(*) FROM studio.studio_source_details_comments WHERE job_id=j)<>2
   OR (SELECT result->>'replies' FROM studio.studio_jobs WHERE id=j)<>'1'
   OR (SELECT result->>'comments' FROM studio.studio_jobs WHERE id=j)<>'1'
 THEN RAISE EXCEPTION 'Live rows or counts incorrect'; END IF;
 PERFORM studio.studio_source_details_device_command(h,'substo','source_details_batch',lease||'{"outcome":"limited","reason":"Fixture limit","unresolved":0}');
 PERFORM studio.studio_source_details_device_command(h,'substo','complete',lease||'{"result":{"sourceDetailsDone":true}}');
 SELECT result INTO outcome FROM studio.studio_jobs WHERE id=j AND status='succeeded';
 IF outcome IS NULL OR outcome->>'outcome'<>'limited' OR outcome#>>'{meta,title}'<>'Fixture details'
 THEN RAISE EXCEPTION 'Completed result incorrect: %',outcome; END IF;
 IF studio.studio_source_details_device_command(h,'substo','source_details_batch',batch)<>'false'::jsonb
   OR j IS DISTINCT FROM (studio.studio_request_source_details(loc,'substo',owner_id,source_id,url,url,req)->>'jobId')::uuid
 THEN RAISE EXCEPTION 'Terminal job accepted a late write or duplicate request'; END IF;
 -- Store a comment through the real import lease. Browser re-fetches share its identity.
 import_job:=studio.studio_enqueue_job(loc,'studio.video_transcribe',jsonb_build_object('transcriptionId',import_id),
   'source-comments-fixture:'||import_id,owner_id,1);
 UPDATE studio.studio_jobs SET execution_target='device',device_id=source_details_assert.device_id,status='running',
   lease_owner='mac',lease_token=gen_random_uuid(),lease_expires_at=clock_timestamp()+interval '2 minutes'
   WHERE id=import_job.id RETURNING * INTO import_job;
 INSERT INTO studio.studio_video_transcriptions(location_id,id,record_id,video_id,origin,actor_app,actor_id,request_key,job_id,status)
   VALUES(loc,import_id,source_id,'dQw4w9WgXcQ','paste','substo',owner_id,import_id::text,import_job.id,'running');
 IF studio.studio_video_save_meta(h,'substo',jsonb_build_object('jobId',import_job.id,'workerId','mac','leaseToken',import_job.lease_token,
   'meta','{"comments":[{"id":"parent111","text":"Import duplicate"},{"id":"import222","text":"From import"}]}'::jsonb))<>'true'
 THEN RAISE EXCEPTION 'Import refused to save comments'; END IF;
 PERFORM studio.studio_complete_job(import_job.id,'mac',import_job.lease_token,'{}');
 -- A standalone re-fetch skips metadata and keeps the original text, order, and reply.
 j:=(studio.studio_request_source_details(loc,'substo',owner_id,source_id,url,url,gen_random_uuid(),'comments')->>'jobId')::uuid;
 claim:=studio.studio_source_details_device_command(h,'substo','claim',base);
 IF claim#>>'{0,id}' IS DISTINCT FROM j::text OR claim#>>'{0,payload,mode}' IS DISTINCT FROM 'comments'
 THEN RAISE EXCEPTION 'Standalone fetch was not claimed'; END IF;
 lease:=jsonb_build_object('workerId','mac','jobId',j,'leaseToken',claim#>>'{0,lease_token}');
 batch:=lease||'{"meta":{"title":"Do not overwrite details"},"rows":[{"id":"parent111","text":"Changed"},{"id":"parent111.reply","parentId":"parent111","text":"Changed reply"},{"id":"parent111.reply2","parentId":"parent111","text":"New reply"},{"id":"import222","text":"Import duplicate"},{"id":"parent222","text":"New comment"}]}';
 PERFORM studio.studio_source_details_device_command(h,'substo','source_details_batch',batch);
 PERFORM studio.studio_source_details_device_command(h,'substo','source_details_batch',batch);
 SELECT result INTO outcome FROM studio.studio_jobs WHERE id=j;
 IF outcome ? 'meta' OR outcome->>'comments' IS DISTINCT FROM '1' OR outcome->>'replies' IS DISTINCT FROM '1'
   OR (SELECT array_agg(data->>'text' ORDER BY position) FROM studio.studio_source_details_comments
        WHERE (location_id,record_id,video_id)=(loc,source_id,'dQw4w9WgXcQ'))
      IS DISTINCT FROM ARRAY['First','Reply','From import','New reply','New comment']
 THEN RAISE EXCEPTION 'Comment identity, ordering, or per-run count failed: %',outcome; END IF;
 PERFORM studio.studio_source_details_device_command(h,'substo','source_details_batch',lease||'{"outcome":"reached_end","unresolved":0,"reportedCommentCount":5}');
 PERFORM studio.studio_source_details_device_command(h,'substo','complete',lease||'{"result":{"sourceDetailsDone":true}}');
 IF (SELECT result->>'reportedCommentCount' FROM studio.studio_jobs WHERE id=j AND status='succeeded') IS DISTINCT FROM '5'
 THEN RAISE EXCEPTION 'The reported YouTube count did not persist'; END IF;
 j:=(studio.studio_request_source_details(loc,'substo',owner_id,source_id,url,url,gen_random_uuid(),'comments')->>'jobId')::uuid;
 claim:=studio.studio_source_details_device_command(h,'substo','claim',base);
 lease:=jsonb_build_object('workerId','mac','jobId',j,'leaseToken',claim#>>'{0,lease_token}');
 PERFORM studio.studio_source_details_device_command(h,'substo','source_details_batch',lease||(batch-'workerId'-'jobId'-'leaseToken'));
 SELECT result INTO outcome FROM studio.studio_jobs WHERE id=j;
 IF outcome->>'comments' IS DISTINCT FROM '0' OR outcome->>'replies' IS DISTINCT FROM '0'
 THEN RAISE EXCEPTION 'A repeated fetch saved duplicate rows: %',outcome; END IF;
 PERFORM studio.studio_source_details_device_command(h,'substo','source_details_batch',lease||'{"outcome":"limited","unresolved":0,"reportedCommentCount":7}');
 PERFORM studio.studio_source_details_device_command(h,'substo','complete',lease||'{"result":{"sourceDetailsDone":true}}');
 -- Reload totals independently of job progress. A new fetch can update YouTube's count without inserting rows.
 IF (SELECT count(*) FROM studio.studio_source_details_comments
     WHERE (location_id,record_id,video_id)=(loc,source_id,'dQw4w9WgXcQ'))<>5
   OR (SELECT result->>'reportedCommentCount' FROM studio.studio_jobs WHERE id=j AND status='succeeded') IS DISTINCT FROM '7'
 THEN RAISE EXCEPTION 'Repeat did not preserve saved rows and refresh the reported total'; END IF;
 -- Updated Macs leave locally held work queued before issuing a lease.
 UPDATE studio.studio_devices SET report=report||'{"automation":{"protocol":1}}' WHERE token_hash=h;
 j:=(studio.studio_request_source_details(loc,'substo',owner_id,source_id,url,url,held_request,'comments')->>'jobId')::uuid;
 -- This is the pending payload written by the previous web release.
 UPDATE studio.studio_jobs SET payload=payload-'automationBucket' WHERE id=j;
 claim:=studio.studio_source_details_device_command(h,'substo','claim',base||'{"sourceCommentsReady":false,"sourceMetadataReady":true}');
 IF claim#>>'{0,id}'=j::text OR NOT EXISTS (SELECT FROM studio.studio_jobs WHERE id=j AND status='queued' AND attempts=0)
   OR j IS DISTINCT FROM (studio.studio_request_source_details(loc,'substo',owner_id,source_id,url,url,gen_random_uuid(),'comments')->>'jobId')::uuid
 THEN RAISE EXCEPTION 'A locally held fetch was claimed, counted, or duplicated'; END IF;

 claim:=studio.studio_source_details_device_command(h,'substo','claim',base||'{"sourceCommentsReady":true}');
 lease:=jsonb_build_object('workerId','mac','jobId',j,'leaseToken',claim#>>'{0,lease_token}');
 IF claim#>>'{0,id}' IS DISTINCT FROM j::text THEN RAISE EXCEPTION 'Eligible fetch was not claimed'; END IF;
 PERFORM studio.studio_source_details_device_command(h,'substo','source_details_batch',lease||'{"rows":[{"id":"held-then-resumed","text":"Kept while held"}]}');
 UPDATE studio.studio_devices SET report=report||'{"automation":{"protocol":2}}' WHERE token_hash=h;
 held_command:=lease||'{"failure":{"code":"automation_rate_limit","message":"YouTube rate-limited this Mac.","retryable":true}}';
 BEGIN
  PERFORM studio.studio_source_details_device_command(other,'substo','fail',held_command);
  RAISE EXCEPTION 'A foreign device could report a hold';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 IF studio.studio_source_details_device_command(h,'substo','fail',held_command||jsonb_build_object('leaseToken',gen_random_uuid()))<>'"lease_lost"'
 THEN RAISE EXCEPTION 'A stale device lease deferred a fetch'; END IF;
 outcome:=studio.studio_source_details_device_command(h,'substo','fail',held_command);
 IF outcome<>'"deferred"' THEN RAISE EXCEPTION 'Expected deferral, got %',outcome; END IF;
 outcome:=studio.studio_source_details_device_command(h,'substo','fail',held_command);
 IF outcome<>'"lease_lost"'
   OR NOT EXISTS (SELECT FROM studio.studio_jobs WHERE id=j AND status='queued' AND attempts=0 AND lease_owner IS NULL AND run_after>clock_timestamp())
   OR NOT EXISTS (SELECT FROM studio.studio_source_details_comments WHERE job_id=j AND item_key='held-then-resumed')
 THEN RAISE EXCEPTION 'Deferred fetch lost its queue position, attempt, or saved comments'; END IF;
 UPDATE studio.studio_jobs SET run_after=clock_timestamp() WHERE id=j;
 claim:=studio.studio_source_details_device_command(h,'substo','claim',base||'{"sourceCommentsReady":true}');
 IF claim#>>'{0,id}' IS DISTINCT FROM j::text OR claim#>>'{0,attempts}' IS DISTINCT FROM '1'
   OR claim#>>'{0,lease_token}' IS NOT DISTINCT FROM lease->>'leaseToken'
 THEN RAISE EXCEPTION 'Deferred fetch did not resume with one attempt and a new lease'; END IF;
 lease:=lease||jsonb_build_object('leaseToken',claim#>>'{0,lease_token}');
 outcome:=studio.studio_source_details_device_command(h,'substo','fail',lease||'{"failure":{"code":"local_policy","message":"Processing is paused.","retryable":false}}');
 IF outcome<>'"deferred"' THEN RAISE EXCEPTION 'A processing gate change must also release its claim'; END IF;
 UPDATE studio.studio_jobs SET run_after=clock_timestamp() WHERE id=j;
 claim:=studio.studio_source_details_device_command(h,'substo','claim',base||'{"sourceCommentsReady":true}');
 lease:=lease||jsonb_build_object('leaseToken',claim#>>'{0,lease_token}');
 PERFORM studio.studio_source_details_device_command(h,'substo','source_details_batch',lease||'{"rows":[{"id":"held-then-resumed","text":"Changed on resume"}]}');
 PERFORM studio.studio_source_details_device_command(h,'substo','source_details_batch',lease||'{"outcome":"limited"}');
 PERFORM studio.studio_source_details_device_command(h,'substo','complete',lease||'{"result":{"sourceDetailsDone":true}}');
 IF (SELECT count(*) FROM studio.studio_source_details_comments WHERE job_id=j AND item_key='held-then-resumed' AND data->>'text'='Kept while held')<>1
   OR j IS DISTINCT FROM (studio.studio_request_source_details(loc,'substo',owner_id,source_id,url,url,held_request,'comments')->>'jobId')::uuid
 THEN RAISE EXCEPTION 'A completion replay duplicated the job or its comments'; END IF;
 j:=(studio.studio_request_source_details(loc,'substo',owner_id,source_id,url,url,gen_random_uuid(),'comments')->>'jobId')::uuid;
 claim:=studio.studio_source_details_device_command(h,'substo','claim',base||'{"sourceCommentsReady":true}');
 UPDATE studio.studio_devices SET processing_enabled=false WHERE token_hash=h;
 IF claim#>>'{0,id}' IS DISTINCT FROM j::text OR (SELECT status FROM studio.studio_jobs WHERE id=j)<>'cancelled'
 THEN RAISE EXCEPTION 'Turning off processing did not stop the fetch'; END IF;
 -- The existing seven-argument watch call uses the background allowance in protocol 2.
 UPDATE studio.studio_devices SET processing_enabled=true WHERE token_hash=h;
 j:=(studio.studio_request_source_details(loc,'substo',owner_id,source_id,url,url,gen_random_uuid())->>'jobId')::uuid;
 claim:=studio.studio_source_details_device_command(h,'substo','claim',
   base||'{"sourceCommentsReady":true,"sourceMetadataReady":true,"backgroundAutomationReady":false}');
 IF claim#>>'{0,id}'=j::text OR NOT EXISTS (SELECT FROM studio.studio_jobs WHERE id=j AND status='queued' AND attempts=0)
 THEN RAISE EXCEPTION 'A background watch used the interactive allowance'; END IF;
 claim:=studio.studio_source_details_device_command(h,'substo','claim',
   base||'{"sourceCommentsReady":false,"sourceMetadataReady":false,"backgroundAutomationReady":true}');
 IF claim#>>'{0,id}' IS DISTINCT FROM j::text OR claim#>>'{0,payload,mode}' IS DISTINCT FROM 'details'
   OR claim#>>'{0,payload,automationBucket}' IS DISTINCT FROM 'background' THEN
   RAISE EXCEPTION 'Background watch lost its details handler or budget';
 END IF;
 lease:=jsonb_build_object('workerId','mac','jobId',j,'leaseToken',claim#>>'{0,lease_token}');
 PERFORM studio.studio_source_details_device_command(h,'substo','source_details_batch',lease||'{"outcome":"reached_end"}');
 PERFORM studio.studio_source_details_device_command(h,'substo','complete',lease||'{"result":{"sourceDetailsDone":true}}');
END $$;

-- Both protocol generations use the same video authorization and lease fences.
DO $$
DECLARE
 loc text:='cc000000-0000-4000-8000-0000000000b1';
 owner_id text:='cs-owner';
 h text:=repeat('a',64);
 mac_id uuid;
 imported uuid:=gen_random_uuid();
 explicit uuid:=gen_random_uuid();
 import_run uuid;
 import_job uuid;
 explicit_job uuid;
 source_job uuid;
 result jsonb;
 lease jsonb;
 body jsonb:='{"workerId":"mac","leaseSeconds":120,"limit":1,"videoReady":true,"backgroundAutomationReady":false,"videoMediaReady":true}';
 failure jsonb:='{"failure":{"code":"automation_verification","message":"YouTube asked for verification.","retryable":false}}';
BEGIN
 UPDATE studio.studio_devices SET processing_enabled=true,paused=false,
   desired_config='{"features":{"text":true,"transcription":true},"textProvider":"codex","textModel":null}',
   config_version=2,applied_config_version=2,config_status='applied',
   report='{"handlers":["studio.video_transcribe"],"video":{"ready":true},"automation":{"protocol":2}}'
   WHERE token_hash=h RETURNING id INTO mac_id;
 INSERT INTO studio.studio_records(location_id,id,kind,title,payload) VALUES
  (loc,imported,'reference','Import test','{"url":"https://www.youtube.com/watch?v=aaaaaaaaaaa"}'),
  (loc,explicit,'reference','Transcription test','{"url":"https://www.youtube.com/watch?v=bbbbbbbbbbb"}');
 result:=studio.studio_enqueue_video_transcription(loc,'substo',owner_id,
   jsonb_build_object('recordId',imported,'origin','paste','requestKey',gen_random_uuid()::text));
 import_job:=(result->>'jobId')::uuid;
 import_run:=(result->>'transcriptionId')::uuid;
 result:=studio.studio_enqueue_video_transcription(loc,'substo',owner_id,
   jsonb_build_object('recordId',explicit,'origin','suggestion','requestKey',gen_random_uuid()::text));
 explicit_job:=(result->>'jobId')::uuid;
 IF import_job IS NULL OR explicit_job IS NULL THEN RAISE EXCEPTION 'Missing jobs'; END IF;

 source_job:=(studio.studio_enqueue_job(loc,'studio.source_details','{}',gen_random_uuid()::text,owner_id,1)).id;
 UPDATE studio.studio_jobs SET execution_target='device',device_id=mac_id,status='running',attempts=1,lease_owner='mac',
   lease_expires_at=clock_timestamp()+interval '2 minutes' WHERE id=source_job;
 IF studio.studio_priority_device_command(h,'substo','claim',body||'{"ownerVideoOnly":true}')<>'[]'
 THEN RAISE EXCEPTION 'A video claim overlapped a running source fetch'; END IF;
 UPDATE studio.studio_jobs SET status='cancelled',lease_owner=null,lease_expires_at=null,finished_at=clock_timestamp() WHERE id=source_job;
 IF NOT studio.studio_video_pacing_ready('{"correctionOnly":true}',body||'{"videoMediaReady":false}','{"automation":{"protocol":2}}')
 THEN RAISE EXCEPTION 'A saved-transcript correction used the network allowance'; END IF;

 result:=studio.studio_priority_device_command(h,'substo','claim',body);
 IF result#>>'{0,id}' IS DISTINCT FROM explicit_job::text
   OR NOT EXISTS (SELECT FROM studio.studio_jobs WHERE id=import_job AND status='queued' AND attempts=0)
 THEN RAISE EXCEPTION 'Held import used an attempt or blocked explicit work: %',result; END IF;
 lease:=jsonb_build_object('workerId','mac','jobId',explicit_job,'leaseToken',result#>>'{0,lease_token}');
 IF studio.studio_video_device_command(h,'substo','claim',body||'{"backgroundAutomationReady":true}')<>'[]'
 THEN RAISE EXCEPTION 'A second transcription was claimed concurrently'; END IF;
 PERFORM studio.studio_video_device_command(h,'substo','fail',lease||'{"failure":{"code":"video_no_transcript","message":"Fixture finished.","retryable":false}}');

 result:=studio.studio_video_device_command(h,'substo','claim',body||'{"backgroundAutomationReady":true}');
 lease:=jsonb_build_object('workerId','mac','jobId',import_job,'leaseToken',result#>>'{0,lease_token}');
 IF result#>>'{0,id}' IS DISTINCT FROM import_job::text THEN RAISE EXCEPTION 'Eligible import did not resume'; END IF;
 IF studio.studio_video_device_command(h,'substo','fail',lease||failure||jsonb_build_object('leaseToken',gen_random_uuid()))<>'"lease_lost"'
   OR studio.studio_video_device_command(h,'substo','fail',lease||failure)<>'"deferred"'
   OR studio.studio_video_device_command(h,'substo','fail',lease||failure)<>'"lease_lost"'
 THEN RAISE EXCEPTION 'Verification deferral broke the lease fence'; END IF;
 IF NOT EXISTS (SELECT FROM studio.studio_jobs WHERE id=import_job AND status='queued' AND attempts=0 AND run_after>clock_timestamp())
   OR NOT EXISTS (SELECT FROM studio.studio_video_transcriptions WHERE id=import_run AND status='queued')
 THEN RAISE EXCEPTION 'Verification deferral changed the import attempt or status'; END IF;

 UPDATE studio.studio_jobs SET run_after=clock_timestamp() WHERE id=import_job;
 IF studio.studio_video_device_command(h,'substo','claim',body)<>'[]'
 THEN RAISE EXCEPTION 'A reported hold did not survive queue deferral'; END IF;
 UPDATE studio.studio_devices SET report=report||'{"automation":{"protocol":1}}' WHERE id=mac_id;
 result:=studio.studio_video_device_command(h,'substo','claim',body);
 IF result<>'[]' THEN RAISE EXCEPTION 'An explicit video hold was ignored with a stale protocol 1 report'; END IF;
 result:=studio.studio_video_device_command(h,'substo','claim',body-'backgroundAutomationReady'-'videoMediaReady');
 IF result#>>'{0,id}' IS DISTINCT FROM import_job::text OR result#>>'{0,attempts}' IS DISTINCT FROM '1'
   OR result#>>'{0,lease_token}' IS NOT DISTINCT FROM lease->>'leaseToken'
 THEN RAISE EXCEPTION 'Protocol 1 could not claim with its existing payload'; END IF;
 lease:=lease||jsonb_build_object('leaseToken',result#>>'{0,lease_token}');
 PERFORM studio.studio_video_device_command(h,'substo','fail',lease||'{"failure":{"code":"video_no_transcript","message":"Fixture finished.","retryable":false}}');
END $$;
