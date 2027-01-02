-- A paired Mac with a saved project and no editing agent. The test runs in
-- its own transaction so no synthetic work reaches the other device suites.
BEGIN;
DO $$
DECLARE
 loc text := 'ed000000-0000-4000-8000-0000000000e7';
 rec uuid := gen_random_uuid();
 token text := repeat('9',64);
 secret text := encode(sha256(convert_to('TVMAAAAC','UTF8')),'hex');
 mac uuid;
 other_mac uuid;
 job uuid;
 r jsonb;
 claim jsonb := '{"workerId":"mac","limit":1,"leaseSeconds":120,"assembleReady":false}';
BEGIN
 PERFORM studio.studio_create_substo_location(loc,'Editor test','editor-owner');
 r := studio.studio_device_pair_start('substo','Test Mac','macOS',secret,'TVMAAAAC');
 PERFORM studio.studio_device_pairing_action(loc,'substo','editor-owner','approve','TVMAAAAC',gen_random_uuid());
 r := studio.studio_device_pair_poll('substo',(r->>'pairingId')::uuid,secret,token);
 mac := (r->>'deviceId')::uuid;
 UPDATE studio.studio_devices SET processing_enabled=true, seen_at=clock_timestamp(),
   report='{"handlers":["studio.video_assemble","studio.video_edit","studio.open_editor"],"videoAssembly":{"ready":false,"editorReady":true}}' WHERE id=mac;
 INSERT INTO studio.studio_records(location_id,id,kind,title,payload) VALUES(loc,rec,'content','Test','{"script":"One."}');
 INSERT INTO studio.studio_jobs(location_id,kind,status,execution_target,device_id,payload,result,created_by_clerk_user_id,finished_at)
 VALUES(loc,'studio.video_assemble','succeeded','device',mac,jsonb_build_object('recordId',rec),'{"assembly":{"projectKept":true}}','editor-owner',now());
 BEGIN
   PERFORM studio.studio_request_video_edit(loc,'substo','editor-owner',rec,'Trim');
   RAISE EXCEPTION 'Editor readiness authorized agent edits';
 EXCEPTION WHEN SQLSTATE 'VE013' THEN NULL;
 END;
 -- Both jobs precede Open. Neither can be leased on the editor flag alone.
 INSERT INTO studio.studio_jobs(location_id,kind,execution_target,device_id,payload,created_by_clerk_user_id,created_at)
 SELECT loc,kind,'device',mac,'{}','editor-owner',now()-interval '1 minute'
 FROM unnest(ARRAY['studio.video_assemble','studio.video_edit']) kind;
 -- A newer paired Mac has the whole toolchain but no copy of this project.
 secret := encode(sha256(convert_to('TVMAAAAD','UTF8')),'hex');
 r := studio.studio_device_pair_start('substo','Another Mac','macOS',secret,'TVMAAAAD');
 PERFORM studio.studio_device_pairing_action(loc,'substo','editor-owner','approve','TVMAAAAD',gen_random_uuid());
 r := studio.studio_device_pair_poll('substo',(r->>'pairingId')::uuid,secret,repeat('8',64));
 other_mac := (r->>'deviceId')::uuid;
 UPDATE studio.studio_devices SET processing_enabled=true, seen_at=clock_timestamp(),
   report='{"handlers":["studio.open_editor"],"videoAssembly":{"ready":true}}' WHERE id=other_mac;
 r := studio.studio_request_open_editor(loc,'substo','editor-owner',rec);
 job := (r->>'jobId')::uuid;
 IF NOT EXISTS (SELECT FROM studio.studio_jobs WHERE id=job AND device_id=mac) THEN
   RAISE EXCEPTION 'Sent the project to the wrong Mac';
 END IF;
 IF studio.studio_request_open_editor(loc,'substo','editor-owner',rec)->>'reused' IS DISTINCT FROM 'true' THEN
   RAISE EXCEPTION 'A repeated request created duplicate work';
 END IF;
 IF studio.studio_video_assembly_device_command(token,'substo','claim',claim) <> '[]' THEN
   RAISE EXCEPTION 'No ready tools but received work';
 END IF;
 claim := claim || '{"editorReady":true}';
 r := studio.studio_video_assembly_device_command(token,'substo','claim',claim);
 IF r#>>'{0,id}' IS DISTINCT FROM job::text OR r#>>'{0,kind}' IS DISTINCT FROM 'studio.open_editor' THEN
   RAISE EXCEPTION 'Expected the editor job only, got %', r;
 END IF;
 IF studio.studio_video_assembly_device_command(token,'substo','complete',jsonb_build_object(
   'workerId','mac','jobId',job,'leaseToken',r#>>'{0,lease_token}','result','{"editor":{"opened":true,"projectName":"Test"}}'::jsonb)) IS DISTINCT FROM 'true'::jsonb THEN
   RAISE EXCEPTION 'Could not complete the editor job';
 END IF;
 IF studio.studio_video_assembly_device_command(token,'substo','claim',claim) <> '[]' THEN
   RAISE EXCEPTION 'Editor-only claim leaked assembly work';
 END IF;
 UPDATE studio.studio_devices SET report='{"handlers":["studio.open_editor"],"videoAssembly":{"ready":false}}' WHERE id=mac;
 BEGIN
   PERFORM studio.studio_request_open_editor(loc,'substo','editor-owner',rec);
   RAISE EXCEPTION 'Unready legacy worker accepted';
 EXCEPTION WHEN SQLSTATE 'VE015' THEN NULL;
 END;
 UPDATE studio.studio_devices SET report='{"handlers":["studio.open_editor"],"videoAssembly":{"ready":true}}' WHERE id=mac;
 PERFORM studio.studio_request_open_editor(loc,'substo','editor-owner',rec);
 UPDATE studio.studio_devices SET processing_enabled=false WHERE id=mac;
 BEGIN
   PERFORM studio.studio_request_open_editor(loc,'substo','editor-owner',rec);
   RAISE EXCEPTION 'Open ignored consent withdrawal';
 EXCEPTION WHEN SQLSTATE 'VE012' THEN NULL;
 END;
END $$;
ROLLBACK;
