DO $$
DECLARE loc text:='cited-levels-test'; actor text:='cited-levels-owner';
 subject uuid; other_subject uuid; child uuid; leaf uuid; takeaway uuid; other_takeaway uuid;
 device uuid; job_id uuid; token text:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''); claim jsonb; body jsonb; result jsonb;
 route jsonb:='{"candidates":[{"kind":"device_codex","model":"test-cited-model"}]}';
 device_report jsonb:='{"handlers":["studio.text_run"],"textRouteVersion":1,"knowledgeReadingLevelsVersion":1,"codex":{"ready":true,"authenticated":true,"loginMethod":"chatgpt"},"capacity":{"codex":true}}';
 cited_levels jsonb; output jsonb; request uuid:=gen_random_uuid(); brief text; parent_brief text;
BEGIN
 PERFORM studio.studio_create_substo_location(loc,'Cited levels',actor);
 subject:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Test subject','product',ARRAY['feature'])->>'topicId')::uuid;
 other_subject:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Other subject','product',ARRAY['feature'])->>'topicId')::uuid;
 child:=(studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,subject,'Child topic')->>'topicId')::uuid;
 leaf:=(studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,child,'Leaf topic')->>'topicId')::uuid;
 takeaway:=studio.studio_record_learn_takeaway(loc,leaf,'substo',actor,'Keep controls compact.','{}','feature');
 other_takeaway:=studio.studio_record_learn_takeaway(loc,other_subject,'substo',actor,'An unrelated finding.','{}','feature');
 brief:=format('Keep controls compact [t:%s]. Preserve visible focus. Use plain labels.',takeaway);
 parent_brief:=format('Give controls concise labels [t:%s].',takeaway);
 PERFORM studio.studio_edit_knowledge_brief(loc,'substo',actor,gen_random_uuid(),subject,
   jsonb_build_object('headline','Overview','summary','Control design','brief',parent_brief));
 PERFORM studio.studio_edit_knowledge_brief(loc,'substo',actor,gen_random_uuid(),leaf,
   jsonb_build_object('headline','Controls','summary','Control design','brief',brief));
 PERFORM studio.studio_edit_knowledge_brief(loc,'substo',actor,gen_random_uuid(),other_subject,
   jsonb_build_object('headline','Other overview','summary','Out of scope','brief','An unrelated finding.'));
 PERFORM studio.studio_regenerate_reading_levels(loc,'substo',actor,gen_random_uuid(),other_subject);
 result:=studio.studio_regenerate_reading_levels(loc,'substo',actor,request,subject);
 ASSERT studio.studio_regenerate_reading_levels(loc,'substo',actor,request,subject)=result;
 ASSERT (SELECT array_agg(target_id ORDER BY target_id)=ARRAY(SELECT unnest(ARRAY[subject,leaf,takeaway]) ORDER BY 1)
   FROM studio.studio_pending_subject_reading_levels(loc,subject));
 ASSERT (SELECT count(*)=2 FROM studio.studio_pending_subject_reading_levels(loc,other_subject));

 device:=pg_temp.pair_route_device(loc,actor,'KNCYBBBB',token,device_report);
 ASSERT studio.studio_queue_reading_levels(loc,'substo',actor,gen_random_uuid(),'topic',leaf,route)->>'outcome'='route_unavailable';
 UPDATE studio.studio_devices SET report=studio.studio_devices.report||'{"knowledgeReadingLevelsVersion":2}'::jsonb WHERE id=device;
 result:=studio.studio_queue_reading_levels(loc,'substo',actor,gen_random_uuid(),'topic',leaf,route);
 ASSERT result->>'outcome'='queued',result::text;
 job_id:=(result->>'jobId')::uuid;
 ASSERT (SELECT payload->>'promptVersion'='studio.knowledge-reading-levels.v2'
   AND payload#>>'{snapshot,text}'=brief FROM studio.studio_jobs WHERE id=job_id);
 ASSERT studio.studio_queue_reading_levels(loc,'substo',actor,gen_random_uuid(),'topic',leaf,route)=result;

 claim:=studio.studio_text_device_command(token,'substo','claim','{"workerId":"cite-mac","limit":1,"leaseSeconds":60,"textReady":true}');
 ASSERT (claim->0->>'id')::uuid=job_id,claim::text;
 cited_levels:=jsonb_build_object('headline','Control design','bullets',jsonb_build_array(
  jsonb_build_object('text','Keep controls compact.','citations',ARRAY[takeaway]),
  '{"text":"Preserve visible focus.","citations":[]}'::jsonb,'{"text":"Use plain labels.","citations":[]}'::jsonb));
 output:=jsonb_build_object('levels',cited_levels,'parent',NULL,'fullText',NULL);
 body:=jsonb_build_object('workerId','cite-mac','jobId',job_id,'leaseToken',claim->0->>'lease_token','result',
   jsonb_build_object('output',output,'provider','codex','model','test-cited-model'));
 BEGIN
   PERFORM studio.studio_text_device_command(token,'substo','complete',jsonb_set(body,'{result,output,levels,bullets,0,citations,0}',to_jsonb(other_takeaway)));
   RAISE EXCEPTION 'A takeaway unknown to the source was accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN
   PERFORM studio.studio_text_device_command(token,'substo','complete',
     jsonb_set(body,'{result,output,levels,bullets,0,text}',to_jsonb(brief)));
   RAISE EXCEPTION 'An inline marker was accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 ASSERT studio.studio_text_device_command(token,'substo','complete',body)='true'::jsonb;
 ASSERT (SELECT l.levels=cited_levels AND l.state='current' AND NOT l.regenerate
   FROM studio.studio_knowledge_reading_levels l WHERE l.target_id=leaf);
 ASSERT (SELECT count(*)=2 FROM studio.studio_pending_subject_reading_levels(loc,subject));
 ASSERT (SELECT count(*)=2 FROM studio.studio_pending_subject_reading_levels(loc,other_subject));

 -- Legacy jobs also remain executable after the companion upgrade.
 result:=studio.studio_queue_reading_levels(loc,'substo',actor,gen_random_uuid(),'takeaway',other_takeaway,route);
 ASSERT result->>'outcome'='queued',result::text;
 job_id:=(result->>'jobId')::uuid;
 ASSERT (SELECT payload->>'promptVersion'='studio.knowledge-reading-levels.v1'
   FROM studio.studio_jobs WHERE id=job_id);

 PERFORM studio.studio_validate_reading_level_result(jsonb_set(output,'{parent}',cited_levels),
   jsonb_build_object('direction','derive','text',brief,'citationVersion',1,'parentId',subject,'parent',
     jsonb_build_object('overview',jsonb_build_object('brief',parent_brief))));
 BEGIN
   PERFORM studio.studio_validate_reading_level_result(jsonb_set(output,'{parent}',cited_levels),
     jsonb_build_object('direction','derive','text',brief,'citationVersion',1,'parentId',subject,'parent',
       '{"overview":{"brief":"No markers."}}'::jsonb));
   RAISE EXCEPTION 'Parent reused citations from the target source';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END $$;
