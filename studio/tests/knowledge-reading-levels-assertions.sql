DO $$
DECLARE loc text:='reading-levels-test'; owner_id text:='reading-owner'; subject uuid; topic uuid; leaf uuid;
 i_id uuid; second_id uuid; device uuid; j_id uuid; req uuid:=gen_random_uuid();
 result jsonb; claimed jsonb; complete_body jsonb; edit_fence jsonb; update_id uuid;
 route jsonb:='{"candidates":[{"kind":"device_codex","model":"test-level-model"}]}';
 device_report jsonb:='{"handlers":["studio.text_run"],"textRouteVersion":1,"codex":{"ready":true,"authenticated":true,"loginMethod":"chatgpt"},"capacity":{"codex":true}}';
 levels jsonb:='{"headline":"Choose how to water the orchard","bullets":["Use drip irrigation at the roots.","Check the soil before each watering.","Reduce watering after rain."]}';
 parent_levels jsonb:='{"headline":"Keep orchard records and water according to conditions","bullets":["Track each tree.","Use drip irrigation at its roots.","Adjust the schedule when it rains."]}';
 output jsonb; token text:=repeat('fb',32);
BEGIN
 output:=jsonb_build_object('levels',levels,'parent',parent_levels,'fullText',NULL);
 PERFORM studio.studio_create_substo_location(loc,'Reading levels',owner_id);
 PERFORM public.test_member(loc,'reading-member','member');
 subject:=(studio.studio_create_knowledge_subject(loc,'substo',owner_id,gen_random_uuid(),'Orchard','product',ARRAY['feature'])->>'topicId')::uuid;
 topic:=(studio.studio_create_knowledge_topic(loc,'substo',owner_id,gen_random_uuid(),subject,subject,'Care')->>'topicId')::uuid;
 leaf:=(studio.studio_create_knowledge_topic(loc,'substo',owner_id,gen_random_uuid(),subject,topic,'Irrigation')->>'topicId')::uuid;
 i_id:=studio.studio_record_learn_takeaway(loc,leaf,'substo',owner_id,
   'Use drip irrigation. Check soil at the roots and water less after rain.','{}','feature');
 second_id:=studio.studio_record_learn_takeaway(loc,leaf,'substo',owner_id,
   'Record irrigation and rainfall once a week.','{}','feature');
 ASSERT NOT has_function_privilege('authenticated','studio.studio_confirm_learn_owner_takeaway(text,text,text,uuid,uuid,uuid,uuid)','execute');
 BEGIN
   PERFORM studio.studio_confirm_learn_owner_takeaway(loc,'substo','reading-member',req,subject,topic,i_id);
   RAISE EXCEPTION 'Member re-attributed the takeaway';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 result:=studio.studio_confirm_learn_owner_takeaway(loc,'substo',owner_id,req,subject,topic,i_id);
 ASSERT result=studio.studio_confirm_learn_owner_takeaway(loc,'substo',owner_id,req,subject,topic,i_id);
 ASSERT (SELECT (payload->>'origin',status,unconfirmed)=('owner_authored','approved',false)
   FROM studio.studio_knowledge_insights WHERE id=i_id);
 ASSERT (SELECT count(*)=1 FROM studio.studio_knowledge_reviews WHERE insight_id=i_id AND payload->>'action'='confirm_owner_authorship');

 device:=pg_temp.pair_route_device(loc,owner_id,'KNWSAAAA',token,device_report);
 ASSERT studio.studio_queue_reading_levels(loc,'substo',owner_id,gen_random_uuid(),'takeaway',i_id,route,true)->>'outcome'='route_unavailable';
 UPDATE studio.studio_devices SET report=studio.studio_devices.report||'{"knowledgeReadingLevelsVersion":1}' WHERE id=device;
 ASSERT studio.studio_queue_reading_levels(loc,'substo',owner_id,gen_random_uuid(),'takeaway',i_id,
   '{"candidates":[{"kind":"openai_key"}]}',true)->>'outcome'='route_unavailable';
 result:=studio.studio_queue_reading_levels(loc,'substo',owner_id,gen_random_uuid(),'takeaway',i_id,route,true);
 ASSERT result->>'outcome'='queued',result::text;
 j_id:=(result->>'jobId')::uuid;
 claimed:=studio.studio_text_device_command(token,'substo','claim','{"workerId":"reading-mac","limit":1,"leaseSeconds":60,"textReady":true}');
 ASSERT (claimed->0->>'id')::uuid=j_id,claimed::text;
 complete_body:=jsonb_build_object('workerId','reading-mac','jobId',j_id,'leaseToken',claimed->0->>'lease_token','result',
   jsonb_build_object('output',output,'provider','codex','model','test-level-model'));
 BEGIN
   PERFORM studio.studio_text_device_command(token,'substo','complete',jsonb_set(complete_body,'{result,output,levels,bullets}','["Too few"]'));
   RAISE EXCEPTION 'Invalid bullets accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 ASSERT studio.studio_text_device_command(token,'substo','complete',complete_body)='true'::jsonb;
 ASSERT (SELECT state='current' AND l.levels=output->'levels' FROM studio.studio_knowledge_reading_levels l WHERE target_id=i_id);
 ASSERT (SELECT l.levels=parent_levels FROM studio.studio_knowledge_reading_levels l WHERE target_id=topic);
 ASSERT studio.studio_queue_reading_levels(loc,'substo',owner_id,gen_random_uuid(),'takeaway',i_id,route,true)->>'outcome'='current';

 SELECT jsonb_build_object('version',i.version::text,'revision',l.updated_at::text) INTO edit_fence
 FROM studio.studio_knowledge_insights i JOIN studio.studio_knowledge_reading_levels l ON l.location_id=i.location_id AND l.target_id=i.id
 WHERE i.id=i_id;
 PERFORM studio.studio_change_reading_levels(loc,'substo',owner_id,gen_random_uuid(),'takeaway',i_id,'editText',
   edit_fence||'{"text":"Water weekly in dry months. Check for rain first."}');
 ASSERT EXISTS (SELECT 1 FROM studio.studio_due_reading_levels() WHERE target_id=i_id AND actor=owner_id);
 result:=studio.studio_queue_reading_levels(loc,'substo',owner_id,gen_random_uuid(),'takeaway',i_id,route);
 j_id:=(result->>'jobId')::uuid;
 claimed:=studio.studio_text_device_command(token,'substo','claim','{"workerId":"reading-mac","limit":1,"leaseSeconds":60,"textReady":true}');
 ASSERT (claimed->0->>'id')::uuid=j_id,claimed::text;
 complete_body:=jsonb_build_object('workerId','reading-mac','jobId',j_id,'leaseToken',claimed->0->>'lease_token','result',
   jsonb_build_object('output',output,'provider','codex','model','test-level-model'));
 ASSERT studio.studio_text_device_command(token,'substo','complete',complete_body)='true'::jsonb;
 ASSERT (SELECT state='review' FROM studio.studio_knowledge_reading_levels WHERE target_id=i_id);
 BEGIN
   PERFORM studio.studio_change_reading_levels(loc,'substo',owner_id,gen_random_uuid(),'takeaway',i_id,'accept',
     jsonb_build_object('jobId',gen_random_uuid()));
   RAISE EXCEPTION 'Stale proposal accepted';
 EXCEPTION WHEN serialization_failure THEN NULL; END;
 PERFORM studio.studio_change_reading_levels(loc,'substo',owner_id,gen_random_uuid(),'takeaway',i_id,'accept',
   jsonb_build_object('jobId',j_id,'output',jsonb_set(output,'{levels,headline}','"Weekly watering depends on rainfall"')));
 ASSERT (SELECT status='approved' AND statement='Water weekly in dry months. Check for rain first.'
   FROM studio.studio_knowledge_insights WHERE id=i_id);
 ASSERT (SELECT l.levels->>'headline'='Weekly watering depends on rainfall' FROM studio.studio_knowledge_reading_levels l WHERE target_id=i_id);

 SELECT jsonb_build_object('version',i.version::text,'revision',l.updated_at::text) INTO edit_fence
 FROM studio.studio_knowledge_insights i JOIN studio.studio_knowledge_reading_levels l ON l.location_id=i.location_id AND l.target_id=i.id
 WHERE i.id=i_id;
 PERFORM studio.studio_change_reading_levels(loc,'substo',owner_id,gen_random_uuid(),'takeaway',i_id,'editLevels',
   edit_fence||jsonb_build_object('levels',levels));
 ASSERT (SELECT status='approved' AND statement='Water weekly in dry months. Check for rain first.'
   FROM studio.studio_knowledge_insights WHERE id=i_id);
 ASSERT (SELECT state='full' FROM studio.studio_knowledge_reading_levels WHERE target_id=i_id);
 result:=studio.studio_queue_reading_levels(loc,'substo',owner_id,gen_random_uuid(),'takeaway',i_id,route);
 j_id:=(result->>'jobId')::uuid;
 claimed:=studio.studio_text_device_command(token,'substo','claim','{"workerId":"reading-mac","limit":1,"leaseSeconds":60,"textReady":true}');
 ASSERT (claimed->0->>'id')::uuid=j_id,claimed::text;
 complete_body:=jsonb_build_object('workerId','reading-mac','jobId',j_id,'leaseToken',claimed->0->>'lease_token','result',
   '{"output":{"levels":null,"parent":null,"fullText":"Water with drip irrigation after checking soil and rainfall."},"provider":"codex","model":"test-level-model"}'::jsonb);
 ASSERT studio.studio_text_device_command(token,'substo','complete',complete_body)='true'::jsonb;
 PERFORM studio.studio_change_reading_levels(loc,'substo',owner_id,gen_random_uuid(),'takeaway',i_id,'skip',jsonb_build_object('jobId',j_id));
 ASSERT (SELECT state='full' AND job_id IS NULL FROM studio.studio_knowledge_reading_levels WHERE target_id=i_id);

 PERFORM studio.studio_change_reading_levels(loc,'substo',owner_id,gen_random_uuid(),'topic',subject,'policy','{"autoApply":true}');
 PERFORM studio.studio_edit_knowledge_brief(loc,'substo',owner_id,gen_random_uuid(),leaf,
   '{"headline":"Notes on watering","summary":"Make observations before watering.","brief":"Check soil before watering. Consider rainfall."}');
 ASSERT EXISTS (SELECT 1 FROM studio.studio_due_reading_levels() WHERE target_id=leaf AND actor=owner_id);
 result:=studio.studio_queue_reading_levels(loc,'substo',owner_id,gen_random_uuid(),'topic',leaf,route);
 j_id:=(result->>'jobId')::uuid;
 claimed:=studio.studio_text_device_command(token,'substo','claim','{"workerId":"reading-mac","limit":1,"leaseSeconds":60,"textReady":true}');
 ASSERT (claimed->0->>'id')::uuid=j_id,claimed::text;
 complete_body:=jsonb_build_object('workerId','reading-mac','jobId',j_id,'leaseToken',claimed->0->>'lease_token','result',
   jsonb_build_object('output',output,'provider','codex','model','test-level-model'));
 ASSERT studio.studio_text_device_command(token,'substo','complete',complete_body)='true'::jsonb;
 ASSERT (SELECT state='current' AND l.levels=output->'levels' FROM studio.studio_knowledge_reading_levels l WHERE target_id=leaf);
 -- Ask AI applies an ordinary update. The replacement's saved reviewer authorizes the level cascade.
 INSERT INTO studio.studio_knowledge_updates(location_id,subject_id,topic_id,action,target_insight_id,target_version,
   proposed_statement,proposed_lens,authority,evidence_refs,reasoning,idempotency_key)
 SELECT loc,subject,leaf,'revise',id,version,'Record both irrigation and rainfall every Monday.','feature','internal',
   jsonb_build_array(jsonb_build_object('sourceId',source_id,'authority','internal','citation',jsonb_build_object('quote',statement))),
   'Owner approved edit','reading-level-ai' FROM studio.studio_knowledge_insights WHERE id=second_id RETURNING id INTO update_id;
 result:=studio.studio_apply_knowledge_update(loc,'substo',owner_id,gen_random_uuid(),update_id,'owner');
 ASSERT EXISTS (SELECT 1 FROM studio.studio_due_reading_levels() WHERE target_id=(result->>'newInsightId')::uuid AND actor=owner_id);
 RAISE NOTICE 'Knowledge reading level SQL assertions passed';
END $$;
