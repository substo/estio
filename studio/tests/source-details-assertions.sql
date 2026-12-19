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
BEGIN
 UPDATE studio.studio_devices SET processing_enabled=true,paused=false,
  report='{"handlers":["studio.source_details"],"sourceDetailsReady":true,"sourceCommentsVersion":1}'
  WHERE token_hash=h RETURNING id INTO device_id;
 INSERT INTO studio.studio_records(location_id,id,kind,title,payload)
  VALUES(loc,source_id,'reference','Fixture',jsonb_build_object('url',url));
 IF has_table_privilege('authenticated','studio.studio_source_details_comments','SELECT')
   OR has_function_privilege('authenticated','studio.studio_source_details_device_command(text,text,text,jsonb,text,jsonb)','EXECUTE')
 THEN RAISE EXCEPTION 'Source details permissions leaked'; END IF;
 j:=(studio.studio_request_source_details(loc,'substo',owner_id,source_id,url,url,req)->>'jobId')::uuid;
 IF j IS NULL OR j IS DISTINCT FROM (studio.studio_request_source_details(loc,'substo',owner_id,source_id,url,url,gen_random_uuid())->>'jobId')::uuid
 THEN RAISE EXCEPTION 'Active fetch was not reused'; END IF;
 claim:=studio.studio_source_details_device_command(h,'substo','claim',base);
 IF claim#>>'{0,id}' IS DISTINCT FROM j::text THEN RAISE EXCEPTION 'Unexpected claim: %',claim; END IF;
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
 j:=(studio.studio_request_source_details(loc,'substo',owner_id,source_id,url,url,gen_random_uuid(),'comments')->>'jobId')::uuid;
 claim:=studio.studio_source_details_device_command(h,'substo','claim',base);
 UPDATE studio.studio_devices SET processing_enabled=false WHERE token_hash=h;
 IF claim#>>'{0,id}' IS DISTINCT FROM j::text OR (SELECT status FROM studio.studio_jobs WHERE id=j)<>'cancelled'
 THEN RAISE EXCEPTION 'Turning off processing did not stop the fetch'; END IF;
END $$;
