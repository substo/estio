BEGIN;
DO $$
DECLARE
 loc text:='video-takeaways-fixture';
 actor text:='video-takeaways-owner';
 token text:=encode(sha256(convert_to(gen_random_uuid()::text,'UTF8')),'hex');
 source uuid:=gen_random_uuid();
 device uuid;
 outline uuid;
 fixture_report jsonb;
 payload jsonb;
 cmd jsonb;
 claim jsonb;
 body jsonb:='{"workerId":"takeaways-fixture","limit":1,"leaseSeconds":90,"resourceMode":"normal","textReady":true}';
 transcript text;
 segments jsonb;
BEGIN
 ASSERT NOT has_function_privilege('service_role','studio.studio_text_device_command_before_stage(text,text,text,jsonb,text)','EXECUTE');
 ASSERT NOT has_function_privilege('authenticated','studio.studio_claim_scheduled_device(text,text,jsonb,text,jsonb)','EXECUTE');
 ASSERT has_function_privilege('service_role','studio.studio_claim_scheduled_device(text,text,jsonb,text,jsonb)','EXECUTE');
 PERFORM studio.studio_create_substo_location(loc,'Video takeaways fixture',actor);
 device:=public.test_knowledge_agent_pair(loc,actor,'TKYVFQHP',token);
 UPDATE studio.studio_devices SET report=report||'{"knowledgeResourceVersion":1,"knowledgeBackgroundWait":"memory_pressure","knowledgeOutlineVersion":2,"knowledgeEvidenceVersion":2,"knowledgeCurationVersion":1,"knowledgeTakeawayModelVersion":1,"textRouteVersion":1}' WHERE id=device RETURNING report INTO fixture_report;
 SELECT string_agg(passage,' ' ORDER BY i),
   jsonb_agg(jsonb_build_object('start',(i-1)*4,'end',i*4,'text',passage) ORDER BY i)
   INTO transcript,segments
 FROM generate_series(1,768) i
 CROSS JOIN LATERAL (SELECT 'Orchard lesson '||i||' explains how frost alerts help protect crops.' AS passage) evidence;
 PERFORM studio.studio_save_record(loc,source,'reference','Frost talk',
   jsonb_build_object('format','video','platform','youtube','transcript',transcript,
     'transcriptEvidence',jsonb_build_object('textSha256',encode(sha256(convert_to(transcript,'UTF8')),'hex'),'segments',segments)),0,actor);
 cmd:=jsonb_build_object('action','enqueueOutline','requestId',gen_random_uuid(),'sourceId',source,'expectedVersion',1,
   'mode','record_text','inputId','transcript','curationVersion',1,'provider','location_order','confirmRoute',true,'confirmSubscription',true,
   'route',jsonb_build_object('candidates',jsonb_build_array(jsonb_build_object('kind','device_codex','model',null,'deviceId',device))));
 -- The original route admission remains strict even while resource pressure is advisory to enqueue.
 UPDATE studio.studio_devices SET report=fixture_report-'knowledgeCurationVersion' WHERE id=device;
 BEGIN
   PERFORM studio.studio_enqueue_knowledge_outline(loc,'substo',actor,cmd);
   RAISE EXCEPTION 'Missing curation capability accepted the pinned prompt';
 EXCEPTION WHEN SQLSTATE 'P2020' THEN NULL;
 END;
 ASSERT NOT EXISTS (SELECT FROM studio.studio_jobs WHERE location_id=loc);
 UPDATE studio.studio_devices SET report=fixture_report WHERE id=device;
 outline:=(studio.studio_enqueue_knowledge_outline(loc,'substo',actor,cmd)->>'outlineId')::uuid;
 ASSERT outline IS NOT NULL;
 ASSERT studio.studio_claim_scheduled_device(token,'substo',body||'{"resourceMode":"interactive"}',NULL,NULL)->'jobs'='[]','interactive should wait';
 ASSERT studio.studio_claim_scheduled_device(token,'substo',body||'{"resourceMode":"light"}',NULL,NULL)->'jobs'='[]','light should wait';
 ASSERT (SELECT count(*)=16 AND bool_and(status='queued' AND attempts=0) FROM studio.studio_jobs WHERE location_id=loc),'wait consumed attempt';
 ASSERT (SELECT string_agg(unit->>'text',' ' ORDER BY (unit->>'unitIndex')::integer)=transcript
   FROM studio.studio_jobs j CROSS JOIN LATERAL jsonb_array_elements(j.payload#>'{snapshot,units}') unit
   WHERE location_id=loc),'batching changed the saved transcript';
 UPDATE studio.studio_devices SET report=report-'knowledgeBackgroundWait' WHERE id=device;
 ASSERT studio.studio_claim_scheduled_device(token,'substo',body||'{"textReady":false}',NULL,NULL)->'jobs'='[]','text readiness bypassed';
 FOR payload IN SELECT value FROM jsonb_array_elements(
   '[{"knowledgeEvidenceVersion":1},{"knowledgeCurationVersion":0},{"knowledgeOutlineVersion":1},{"handlers":[]}]'
 ) LOOP
   UPDATE studio.studio_devices SET report=(fixture_report-'knowledgeBackgroundWait')||payload WHERE id=device;
   ASSERT studio.studio_claim_scheduled_device(token,'substo',body,NULL,NULL)->'jobs'='[]','incompatible scheduled claim took the batch';
   ASSERT studio.studio_priority_device_command(token,'substo','claim',body-'resourceMode',NULL,NULL)='[]','legacy claim took the batch';
   ASSERT (SELECT count(*)=16 AND bool_and(status='queued' AND attempts=0) FROM studio.studio_jobs WHERE location_id=loc);
 END LOOP;
 UPDATE studio.studio_devices SET report=fixture_report-'knowledgeBackgroundWait' WHERE id=device;
 claim:=studio.studio_claim_scheduled_device(token,'substo',body,NULL,NULL)#>'{jobs,0}';
 ASSERT claim->>'kind'='studio.text_run' AND EXISTS (
   SELECT FROM jsonb_array_elements(claim#>'{payload,snapshot,units}') unit
   WHERE unit->>'text'=segments->((unit->>'unitIndex')::integer)->>'text'
 ),'normal did not claim exact transcript';
 ASSERT claim#>>'{payload,promptVersion}'='studio.knowledge-extract.v4';
 ASSERT claim#>>'{payload,provider}'='codex' AND claim#>>'{route,actual,kind}'='device_codex';
 ASSERT studio.studio_claim_scheduled_device(token,'substo',body,NULL,NULL)->'jobs'='[]','a second lease ran alongside this batch';
 ASSERT studio.studio_priority_device_command(token,'substo','complete',jsonb_build_object(
   'workerId','takeaways-fixture','jobId',claim->'id','leaseToken',claim->'lease_token',
   'result',jsonb_build_object('output','{"findings":[]}'::jsonb,'provider','codex','model','native-default')),NULL,NULL)='true';
 ASSERT EXISTS (SELECT FROM jsonb_array_elements(studio.studio_get_knowledge_outline(loc,'substo',actor,outline)->'batches') batch
   WHERE batch->>'jobId'=claim->>'id' AND batch->>'status'='succeeded');
 ASSERT NOT EXISTS (SELECT FROM studio.studio_ai_attempts WHERE location_id=loc);
 ASSERT NOT EXISTS (SELECT FROM studio.studio_ai_usage WHERE location_id=loc);
END $$;
ROLLBACK;
