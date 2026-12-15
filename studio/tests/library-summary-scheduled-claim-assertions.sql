BEGIN;
DO $$
DECLARE
 loc text:='summary-slide-failure-fixture';
 actor text:='summary-slide-owner';
 token text:=encode(sha256(convert_to('summary-slide-failure-fixture','UTF8')),'hex');
 source uuid:=gen_random_uuid();
 run uuid:=gen_random_uuid();
 device uuid;
 claim jsonb;
 body jsonb:='{"workerId":"summary-fixture","limit":1,"leaseSeconds":90,"resourceMode":"normal","summaryReady":true,"textReady":true}';
BEGIN
 PERFORM studio.studio_create_substo_location(loc,'Summary fixture',actor);
 device:=public.test_knowledge_agent_pair(loc,actor,'SMRVFQHP',token);
 UPDATE studio.studio_devices SET seen_at=statement_timestamp(),
   report=jsonb_set(report,'{handlers}',report->'handlers'||'["studio.library_summary"]'::jsonb)
     || '{"deviceAiRouteVersion":1}'::jsonb WHERE id=device;
 ASSERT (SELECT processing_enabled AND NOT paused AND 'studio.library_summary'=any(allowed_kinds)
   AND desired_config#>>'{features,text}'='true' FROM studio.studio_devices WHERE id=device);
 PERFORM studio.studio_save_record(loc,source,'reference','Frost talk',
   '{"platform":"youtube","format":"video","transcript":"Frost alerts help protect the orchard."}',0,actor);
 INSERT INTO studio.studio_video_transcriptions
   (location_id,id,record_id,video_id,origin,actor_app,actor_id,request_key,status,visual_status,visual_error,transcript_applied)
 VALUES (loc,run,source,'abcdefghijk','paste','substo',actor,'summary-fixture','partial','failed','No available video quality fits.',true);

 ASSERT studio.studio_request_library_summary(loc,'substo',actor,source)->>'summaryStatus'='waiting_for_device';
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_jobs WHERE location_id=loc);
 ASSERT studio.studio_claim_scheduled_device(token,'substo',body||'{"resourceMode":"light"}',NULL,NULL)->'jobs'='[]';
 ASSERT studio.studio_claim_scheduled_device(token,'substo',body||'{"summaryReady":false}',NULL,NULL)->'jobs'='[]';
 claim:=studio.studio_claim_scheduled_device(token,'substo',body,NULL,NULL)#>'{jobs,0}';
 ASSERT claim->>'kind'='studio.library_summary','A pending summary must wake an otherwise idle claim';
 ASSERT claim#>>'{payload,recordId}'=source::text;
 ASSERT claim#>>'{payload,transcript}'='Frost alerts help protect the orchard.';
 ASSERT studio.studio_priority_device_command(token,'substo','complete',jsonb_build_object(
   'workerId','summary-fixture','jobId',claim->'id','leaseToken',claim->'lease_token',
   'result','{"summary":"The talk explains frost alerts.","provider":"codex","model":"native-default"}'::jsonb))='true';
 ASSERT (SELECT payload->>'summaryStatus'='ready' AND payload->>'summaryBasis'='transcript'
   FROM studio.studio_records WHERE location_id=loc AND id=source);
 ASSERT (SELECT status='partial' AND visual_status='failed' AND frame_count=0 FROM studio.studio_video_transcriptions WHERE id=run);
 ASSERT studio.studio_claim_scheduled_device(token,'substo',body,NULL,NULL)->'jobs'='[]';
END $$;
ROLLBACK;
