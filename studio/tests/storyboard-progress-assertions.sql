DO $$
DECLARE
  loc text:='cc000000-0000-4000-8000-0000000000b1'; actor text:='cs-owner'; h text:=repeat('a',64);
  id uuid:=gen_random_uuid(); job uuid; command jsonb; state jsonb;
BEGIN
  UPDATE studio.studio_devices SET processing_enabled=true,paused=false,seen_at=clock_timestamp(),
    report='{"handlers":["studio.character_sheet"],"characterSheet":{"ready":true}}' WHERE token_hash=h;
  INSERT INTO studio.studio_records(location_id,id,kind,title,payload) VALUES(loc,id,'content','Storyboard progress fixture','{}');
  job:=(studio.studio_request_storyboard(loc,'substo',actor,id,jsonb_build_array(jsonb_build_object('n',1,'prompt','Fixture image','h',repeat('b',64))),false)->>'jobId')::uuid;
  command:=jsonb_build_object('jobId',job,'workerId','fixture','beat',1,'phase','drawing','elapsedMs',0,'leaseToken',gen_random_uuid());
  IF studio.studio_report_storyboard_progress(h,'substo',command) THEN RAISE EXCEPTION 'Reported before claim'; END IF;
  state:=studio.studio_character_sheet_device_command(h,'substo','claim','{"workerId":"fixture","leaseSeconds":120,"limit":1,"sheetReady":true}');
  IF state#>>'{0,id}' IS DISTINCT FROM job::text THEN RAISE EXCEPTION 'Wrong job claimed: %',state; END IF;
  command:=command||jsonb_build_object('leaseToken',state#>>'{0,lease_token}');
  IF studio.studio_report_storyboard_progress(repeat('c',64),'substo',command)
    OR studio.studio_report_storyboard_progress(h,'substo',command||'{"beat":2}')
    OR NOT studio.studio_report_storyboard_progress(h,'substo',command)
  THEN RAISE EXCEPTION 'Lease or shot fence incorrect'; END IF;
  state:=studio.studio_storyboard_state(loc,'substo',actor,id);
  IF state#>>'{latest,shots,1,phase}' IS DISTINCT FROM 'drawing' OR state#>>'{latest,startedAt}' IS NULL
     OR state#>>'{latest,beats,0,n}' IS DISTINCT FROM '1'
  THEN RAISE EXCEPTION 'Running shot status missing: %',state; END IF;
  IF NOT studio.studio_report_storyboard_progress(h,'substo',command||'{"phase":"ready","elapsedMs":42000}') THEN RAISE EXCEPTION 'Could not report completion'; END IF;
  PERFORM studio.studio_report_storyboard_progress(h,'substo',command||'{"phase":"failed","elapsedMs":48000}');
  IF studio.studio_character_sheet_device_command(h,'substo','complete',command||'{"result":{"sheet":"storyboard","files":["frame-1.png"]}}') IS DISTINCT FROM 'true'::jsonb
  THEN RAISE EXCEPTION 'Could not finish storyboard'; END IF;
  state:=studio.studio_storyboard_state(loc,'substo',actor,id);
  IF state#>>'{latest,shots,1,phase}' IS DISTINCT FROM 'ready' OR state#>>'{latest,shots,1,elapsedMs}' IS DISTINCT FROM '42000'
    OR state#>>'{latest,files,0}' IS DISTINCT FROM 'frame-1.png' OR studio.studio_report_storyboard_progress(h,'substo',command)
  THEN RAISE EXCEPTION 'Completion discarded progress or accepted a late write: %',state; END IF;

  job:=(studio.studio_request_storyboard(loc,'substo',actor,id,
    jsonb_build_array(jsonb_build_object('n',2,'prompt','Second image','h',repeat('c',64)),
      jsonb_build_object('n',3,'prompt','Third image','h',repeat('d',64))),false)->>'jobId')::uuid;
  UPDATE studio.studio_jobs SET created_at=clock_timestamp() WHERE studio_jobs.id=job;
  state:=studio.studio_character_sheet_device_command(h,'substo','claim','{"workerId":"fixture","leaseSeconds":120,"limit":1,"sheetReady":true}');
  command:=command||jsonb_build_object('jobId',job,'leaseToken',state#>>'{0,lease_token}','beat',2,'phase','ready','elapsedMs',51000);
  IF NOT studio.studio_report_storyboard_progress(h,'substo',command) THEN RAISE EXCEPTION 'Could not report partial image'; END IF;
  PERFORM studio.studio_character_sheet_device_command(h,'substo','fail',
    command||'{"failure":{"code":"fixture_limit","message":"Fixture stopped part way through"}}');
  state:=studio.studio_storyboard_state(loc,'substo',actor,id);
  IF state#>>'{latest,status}' IS DISTINCT FROM 'failed' OR state#>>'{ready,0,files,0}' IS DISTINCT FROM 'frame-2.png'
  THEN RAISE EXCEPTION 'An interrupted drawing lost its completed picture: %',state; END IF;
END $$;
