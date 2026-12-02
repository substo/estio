-- A pre-Phase 8 outline is still readable with its original contract.
DO $$
DECLARE loc text:='content-knowledge-location'; actor text:='content-knowledge-owner';
  source uuid:=gen_random_uuid(); device uuid; token text:=repeat('d2',32); subject uuid;
  intake uuid; outline uuid; curator uuid; lease uuid:=gen_random_uuid(); save_job uuid; batch jsonb;
  cmd jsonb; claim jsonb; body jsonb; snap jsonb; f jsonb; out jsonb; citation jsonb; review uuid;
  transcript text:='Intro. Measure every missed call. Compare it with the customer log. Publish the difference. Wrap up.';
  expected text:=E'Measure every missed call.\nCompare it with the customer log.\nPublish the difference.';
BEGIN
 ASSERT EXISTS (SELECT 1 FROM studio.studio_idea_reviews WHERE prompt_version='studio.knowledge-extract.v3' AND NOT snapshot ? 'evidenceVersion');
 PERFORM studio.studio_create_substo_location(loc,'Content Knowledge fixture',actor);
 device:=pg_temp.pair_text_device(loc,actor,'PHASEABC',token);
 UPDATE studio.studio_devices SET report=report||'{"knowledgeCurationVersion":1,"knowledgeOutlineVersion":2,"knowledgeCuratorVersion":1}' WHERE id=device;
 subject:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'AI services','market',studio.studio_knowledge_lenses())->>'topicId')::uuid;
 INSERT INTO studio.studio_records(location_id,id,kind,title,payload)
 VALUES(loc,source,'reference','Example with timed transcript',jsonb_build_object('transcript',transcript,'transcriptEvidence',jsonb_build_object(
   'textSha256',encode(sha256(convert_to(transcript,'UTF8')),'hex'),
   'segments','[
    {"text":"Intro. Measure every missed call.","start":10,"end":20},
    {"text":"Compare it with the customer log.","start":20,"end":35},
    {"text":"Publish the difference. Wrap up.","start":35,"end":57}
   ]'::jsonb,'frames','[{"ocr":"Slide title","time":19,"end":22}]'::jsonb)));

 cmd:=jsonb_build_object('requestId',gen_random_uuid(),'sourceId',source,'expectedVersion',1,'mode','record_text','inputId','transcript',
   'curationVersion',1,'provider','subscription','confirmSubscription',true);
 BEGIN
   PERFORM studio.studio_enqueue_knowledge_outline(loc,'substo',actor,cmd);
   RAISE EXCEPTION 'Old companion accepted a span extraction';
 EXCEPTION WHEN SQLSTATE 'P2011' THEN NULL; END;
 BEGIN
   PERFORM studio.studio_enqueue_knowledge_outline(loc,'substo',actor,cmd||'{"provider":"location_order","route":{"candidates":[{"kind":"device_codex","model":null}]}}');
   RAISE EXCEPTION 'Old companion accepted a routed span extraction';
 EXCEPTION WHEN SQLSTATE 'P2020' THEN NULL; END;
 UPDATE studio.studio_devices SET report=report||'{"knowledgeEvidenceVersion":2}' WHERE id=device;
 intake:=studio.studio_queue_knowledge_intake(loc,'substo',actor,source,subject,NULL,'community');
 ASSERT intake=studio.studio_queue_knowledge_intake(loc,'substo',actor,source,subject,NULL,'community');
 PERFORM pg_temp.lease_curator_fixture(intake,lease);
 outline:=(studio.studio_start_import_knowledge(intake,'curator-fixture',lease)->>'outlineId')::uuid;
 ASSERT outline IS NOT NULL;
 claim:=studio.studio_text_device_command(token,'substo','claim','{"workerId":"evidence-mac","limit":1,"leaseSeconds":60,"textReady":true}')->0;
 snap:=claim#>'{payload,snapshot}';
 review:=(claim#>>'{payload,reviewId}')::uuid;
 ASSERT claim#>>'{payload,promptVersion}'='studio.knowledge-extract.v4' AND snap->>'evidenceVersion'='2';
 ASSERT snap#>>'{units,1,evidenceType}'='ocr';
 f:=jsonb_build_object('kind','method','unitId',snap#>>'{units,0,id}','endUnitId',snap#>>'{units,3,id}',
   'statement','Measure missed calls and reconcile them with the customer log.',
   'quote','Measure every missed call.','endQuote','Publish the difference.','evidenceRole','explanation',
   'suggestedTopic','Call reporting','topicPath','["Call reporting","Reconciliation"]'::jsonb,
   'curation','{"featured":true,"use":"Track missed calls","equivalentPoint":null,"basis":"advice"}'::jsonb);
 out:=jsonb_build_object('findings',jsonb_build_array(f));
 BEGIN PERFORM studio.studio_validate_text_run_result('knowledge_extract',jsonb_set(out,'{findings,0,endQuote}','"Invented."'),snap);
   RAISE EXCEPTION 'Fabricated end anchor accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM studio.studio_validate_text_run_result('knowledge_extract',out,snap #- '{units,2}');
   RAISE EXCEPTION 'Noncontiguous range accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM studio.studio_validate_text_run_result('knowledge_extract',out,jsonb_set(snap,'{units,3,endSeconds}','110'));
   RAISE EXCEPTION 'Oversized duration accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM studio.studio_validate_text_run_result('knowledge_extract',jsonb_set(out,'{findings,0,evidenceRole}','"proof"'),snap);
   RAISE EXCEPTION 'A proof accepted a range';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 PERFORM studio.studio_validate_text_run_result('knowledge_extract',jsonb_build_object('findings',jsonb_build_array(
   (f-'endUnitId'-'endQuote')||jsonb_build_object('quote',repeat('Long explanation. ',45)))),
   jsonb_set(snap,'{units,0,text}',to_jsonb(repeat('Long explanation. ',45))));
 body:=jsonb_build_object('workerId','evidence-mac','jobId',claim->>'id','leaseToken',claim->>'lease_token');
 ASSERT studio.studio_text_device_command(token,'substo','complete',body||jsonb_build_object('result',
   jsonb_build_object('output',out,'provider','codex','model','native-default')))='true';
 ASSERT studio.studio_curator_outline_complete(loc,outline) AND studio.studio_curator_outline_current(loc,outline);
 ASSERT studio.studio_complete_job(intake,'curator-fixture',lease,jsonb_build_object('outlineId',outline));
 SELECT id INTO STRICT curator FROM studio.studio_jobs WHERE location_id=loc AND payload->>'outlineId'=outline::text
   AND kind='studio.knowledge_curate';
 PERFORM pg_temp.lease_curator_fixture(curator,lease);
 citation:=studio.studio_prepare_knowledge_curator(curator,'curator-fixture',lease)#>'{snapshot,findings,0,citation}';
 ASSERT citation->>'quote'=expected AND citation->>'start_sec'='10' AND citation->>'end_sec'='57'
   AND citation->>'evidence_role'='explanation' AND citation->>'basis'='advice';
 ASSERT studio.studio_findings_for_idea(loc,source,outline,jsonb_build_array(jsonb_build_object('reviewId',review,'index',0)))#>>'{0,text}'=expected;
 PERFORM studio.studio_change_knowledge_outline(loc,'substo',actor,jsonb_build_object(
   'action','approve','requestId',gen_random_uuid(),'outlineId',outline,'confirmApproval',true,
   'selections',jsonb_build_array(jsonb_build_object('reviewId',review,'index',0))));
 SELECT payload INTO STRICT citation FROM studio.studio_knowledge_evidence WHERE location_id=loc;
 ASSERT citation->>'quote'=expected AND citation->>'end_sec'='57' AND citation->>'evidence_role'='explanation';
 -- A real Curator save carries the normalized citation into an approval-gated proposal.
 batch:=studio.studio_prepare_knowledge_curator(curator,'curator-fixture',lease)->'snapshot';
 ASSERT studio.studio_admit_knowledge_curator_batches(curator,'curator-fixture',lease,jsonb_build_array(batch),
   '{"candidates":[{"kind":"device_codex","model":null}]}')=1;
 ASSERT studio.studio_complete_job(curator,'curator-fixture',lease,'{"batches":1}');
 claim:=studio.studio_text_device_command(token,'substo','claim','{"workerId":"evidence-mac","limit":1,"leaseSeconds":60,"textReady":true}')->0;
 review:=(claim#>>'{payload,reviewId}')::uuid;
 out:=jsonb_build_object('decisions',jsonb_build_array(jsonb_build_object(
   'finding_id',batch#>>'{findings,0,id}','action','add','candidate_id',NULL,'topic_path','["Call reporting"]'::jsonb,
   'lens','how_to','entities','[]'::jsonb,'reasoning','Useful reporting procedure.')));
 body:=jsonb_build_object('workerId','evidence-mac','jobId',claim->>'id','leaseToken',claim->>'lease_token');
 ASSERT studio.studio_text_device_command(token,'substo','complete',body||jsonb_build_object('result',
   jsonb_build_object('output',out,'provider','codex','model','native-default')))='true';
 SELECT id INTO STRICT save_job FROM studio.studio_jobs WHERE location_id=loc AND payload->>'curatorReviewId'=review::text;
 PERFORM pg_temp.lease_curator_fixture(save_job,lease);
 out:=studio.studio_save_knowledge_curator(save_job,'curator-fixture',lease,'{}');
 ASSERT out @> '{"inserted":1,"autoApplied":0}';
 ASSERT studio.studio_complete_job(save_job,'curator-fixture',lease,out);
 SELECT evidence_refs#>'{0,citation}' INTO STRICT citation FROM studio.studio_knowledge_updates WHERE location_id=loc AND status='proposed';
 ASSERT citation->>'quote'=expected AND citation->>'end_sec'='57' AND citation->>'evidence_role'='explanation';

END $$;
SELECT 'Studio content Knowledge assertions passed' AS result;
