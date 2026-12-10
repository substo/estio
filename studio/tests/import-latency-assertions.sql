DO $$
DECLARE
 location text:='ad000000-0000-4000-8000-000000000003';
 source uuid:=gen_random_uuid();
 device uuid;
 video uuid;
 transcription uuid;
 hosted uuid;
 background uuid:=gen_random_uuid();
 command jsonb:='{"workerId":"mac","limit":1,"leaseSeconds":120,"videoReady":true,"ownerVideoOnly":true}';
 result jsonb;
BEGIN
 PERFORM studio.studio_create_substo_location(location,'Queue fixture','import-owner');
 device:=pg_temp.pair_video_device(location,'import-owner','TVTDDDDD',repeat('4',64));
 INSERT INTO studio.studio_records(location_id,id,kind,title,payload)
 VALUES(location,source,'reference','Queue fixture','{"url":"https://www.youtube.com/watch?v=ccccccccccc"}');
 result:=pg_temp.vt(location,'import-owner',source,'paste','queue:test');
 video:=(result->>'jobId')::uuid;
 transcription:=(result->>'transcriptionId')::uuid;
 SELECT id INTO hosted FROM studio.studio_enqueue_job(location,'studio.import_knowledge',jsonb_build_object('transcriptionId',transcription),'intake:test','import-owner',20);
 IF EXISTS(SELECT 1 FROM studio.studio_claim_jobs('hosted',50,60) WHERE id=hosted) THEN
  RAISE EXCEPTION 'A pending transcript occupied a hosted worker';
 END IF;
 INSERT INTO studio.studio_jobs(id,location_id,kind,idempotency_key,execution_target,device_id,created_by_clerk_user_id,status,lease_owner,lease_token,lease_expires_at)
 VALUES(background,location,'studio.text_run','background:test','device',device,'import-owner','running','mac',gen_random_uuid(),clock_timestamp()+interval '10 minutes');
 result:=studio.studio_priority_device_command(repeat('4',64),'substo','claim',command);
 IF result<>'[]'::jsonb THEN RAISE EXCEPTION 'Import overlapped a model job'; END IF;
 UPDATE studio.studio_jobs SET kind='studio.source_details' WHERE id=background;
 result:=studio.studio_priority_device_command(repeat('4',64),'substo','claim',command||'{"workerId":"different"}');
 IF result<>'[]'::jsonb THEN RAISE EXCEPTION 'A second Mac process overlapped a live lease'; END IF;
 result:=studio.studio_priority_device_command(repeat('4',64),'substo','claim',command);
 IF result->0->>'id' IS DISTINCT FROM video::text THEN RAISE EXCEPTION 'The owner import did not overlap lightweight work'; END IF;
 result:=studio.studio_priority_device_command(repeat('4',64),'substo','claim',command);
 IF result<>'[]'::jsonb THEN RAISE EXCEPTION 'The same import was claimed twice'; END IF;
 IF (SELECT status FROM studio.studio_jobs WHERE id=background)<>'running' THEN RAISE EXCEPTION 'The lightweight job was interrupted'; END IF;
 IF EXISTS(SELECT 1 FROM studio.studio_claim_jobs('hosted',50,60) WHERE id=hosted) THEN
  RAISE EXCEPTION 'An in-progress transcript occupied a hosted worker';
 END IF;
 UPDATE studio.studio_video_transcriptions SET status='partial' WHERE id=transcription;
 IF NOT EXISTS(SELECT 1 FROM studio.studio_claim_jobs('hosted',50,60) WHERE id=hosted AND attempts=1) THEN
  RAISE EXCEPTION 'Completed transcript did not release its first handoff attempt';
 END IF;
END $$;
