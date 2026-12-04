create function pg_temp.mdl(p_job uuid) returns text language sql as $$ select coalesce(payload->>'model','native-default') from studio.studio_jobs where id=p_job $$;
-- Sequential edit cascade: takeaway levels, then parent overview, then subject overview.
DO $$
DECLARE loc text:='cascade-test'; owner_id text:='cascade-owner'; token text:=repeat('c7',32);
 subject uuid; topic uuid; leaf uuid; t1 uuid; t2 uuid; t3 uuid; t4 uuid; device uuid;
 route jsonb:='{"candidates":[{"kind":"device_codex","model":"test-cascade-model"}]}';
 report jsonb:='{"handlers":["studio.text_run"],"textRouteVersion":1,"knowledgeReadingLevelsVersion":2,"codex":{"ready":true,"authenticated":true,"loginMethod":"chatgpt"},"capacity":{"codex":true}}';
 child_levels jsonb:='{"headline":"Overview of care","bullets":["Water trees at the roots.","Keep a weekly record.","Adjust for rain."]}';
 subject_levels jsonb:='{"headline":"Orchard guide","bullets":["Care comes first.","Records keep it honest.","Rain changes the schedule."]}';
 new_levels jsonb:='{"headline":"Drip irrigation at the roots","bullets":["Use drip irrigation at the roots.","Check the soil before each watering.","Water less after rain."]}';
 new_parent jsonb:='{"headline":"Care now centres on drip irrigation","bullets":["Water trees with drip irrigation at the roots.","Keep a weekly record.","Adjust for rain."]}';
 result jsonb; claim jsonb; body jsonb; job uuid; chain uuid; cs record; lease text;
BEGIN
 PERFORM studio.studio_create_substo_location(loc,'Cascade',owner_id);
 subject:=(studio.studio_create_knowledge_subject(loc,'substo',owner_id,gen_random_uuid(),'Orchard','product',ARRAY['feature'])->>'topicId')::uuid;
 topic:=(studio.studio_create_knowledge_topic(loc,'substo',owner_id,gen_random_uuid(),subject,subject,'Care')->>'topicId')::uuid;
 leaf:=(studio.studio_create_knowledge_topic(loc,'substo',owner_id,gen_random_uuid(),subject,topic,'Irrigation')->>'topicId')::uuid;
 t1:=studio.studio_record_learn_takeaway(loc,leaf,'substo',owner_id,'Use drip irrigation at the roots. Water less after rain.','{}','feature');
 t2:=studio.studio_record_learn_takeaway(loc,leaf,'substo',owner_id,'Record rainfall once a week.','{}','feature');
 t3:=studio.studio_record_learn_takeaway(loc,leaf,'substo',owner_id,'Mulch keeps the soil moist.','{}','feature');
 t4:=studio.studio_record_learn_takeaway(loc,leaf,'substo',owner_id,'Prune after harvest.','{}','feature');
 PERFORM studio.studio_edit_knowledge_brief(loc,'substo',owner_id,gen_random_uuid(),topic,
   jsonb_build_object('headline','Care','summary','Care of the orchard','brief','Water trees at the roots and keep a weekly record.'));
 PERFORM studio.studio_edit_knowledge_brief(loc,'substo',owner_id,gen_random_uuid(),subject,
   jsonb_build_object('headline','Orchard','summary','The orchard guide','brief','Care comes first and records keep it honest.'));
 INSERT INTO studio.studio_knowledge_reading_levels(location_id,target_kind,target_id,levels,state) VALUES
   (loc,'topic',topic,child_levels,'current'),(loc,'topic',subject,subject_levels,'current')
 ON CONFLICT(location_id,target_kind,target_id) DO UPDATE SET levels=excluded.levels,state='current',job_id=NULL;

 device:=pg_temp.pair_route_device(loc,owner_id,'KNCSAAAA',token,report);
 -- A companion without cascade support cannot take the job: the queue reports the route as unavailable and leaves no chain.
 ASSERT studio.studio_queue_reading_levels(loc,'substo',owner_id,gen_random_uuid(),'takeaway',t1,route)->>'outcome'='route_unavailable';
 ASSERT (SELECT count(*)=0 FROM studio.studio_knowledge_cascades WHERE location_id=loc);
 UPDATE studio.studio_devices SET report=studio.studio_devices.report||'{"knowledgeReadingLevelsVersion":3}' WHERE id=device;
 result:=studio.studio_queue_reading_levels(loc,'substo',owner_id,gen_random_uuid(),'takeaway',t1,route);
 ASSERT result->>'outcome'='queued',result::text;
 chain:=(result->>'cascadeId')::uuid;
 job:=(result->>'jobId')::uuid;
 ASSERT (SELECT count(*)=3 FROM studio.studio_knowledge_cascades WHERE chain_id=chain);
 ASSERT (SELECT array_agg(step_kind||':'||status ORDER BY step)=ARRAY['levels:queued','parent:waiting','subject:waiting']
   FROM studio.studio_knowledge_cascades WHERE chain_id=chain),'Only the first step is queued';
 ASSERT (SELECT payload->>'promptVersion'='studio.knowledge-reading-levels.v3' AND payload#>'{snapshot,parent}'='null'
   AND payload#>>'{snapshot,cascade,step}'='levels' FROM studio.studio_jobs WHERE id=job);

 -- Step 2 proposes new levels. Without auto-apply it waits for review and step 3 stays unqueued.
 claim:=studio.studio_text_device_command(token,'substo','claim','{"workerId":"cascade-mac","limit":1,"leaseSeconds":60,"textReady":true}');
 ASSERT (claim->0->>'id')::uuid=job,claim::text;
 lease:=claim->0->>'lease_token';
 body:=jsonb_build_object('workerId','cascade-mac','jobId',job,'leaseToken',lease,'result',jsonb_build_object('provider','codex','model','test-cascade-model',
   'output',jsonb_build_object('decision','unchanged','reason','x','levels',NULL,'parent',NULL,'fullText',NULL)));
 BEGIN
   PERFORM studio.studio_text_device_command(token,'substo','complete',body);
   RAISE EXCEPTION 'Unchanged was accepted without saved levels';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN
   PERFORM studio.studio_text_device_command(token,'substo','complete',jsonb_set(body,'{result,output}',
     jsonb_build_object('decision','update','levels',new_levels,'parent',NULL,'fullText',NULL)));
   RAISE EXCEPTION 'A step without a reason was accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN
   PERFORM studio.studio_text_device_command(token,'substo','complete',jsonb_set(body,'{result,output}',
     jsonb_build_object('decision','update','reason','Rewritten','levels',new_levels,'parent',new_levels,'fullText',NULL)));
   RAISE EXCEPTION 'A step proposed a parent change in the same call';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 ASSERT studio.studio_text_device_command(token,'substo','complete',jsonb_set(body,'{result,output}',
   jsonb_build_object('decision','update','reason','The text now names drip irrigation.','levels',new_levels,'parent',NULL,'fullText',NULL)))='true'::jsonb;
 ASSERT (SELECT array_agg(status ORDER BY step)=ARRAY['review','waiting','waiting'] FROM studio.studio_knowledge_cascades WHERE chain_id=chain),
   'Review holds the chain';
 ASSERT studio.studio_advance_knowledge_cascade(loc,chain)='review';
 ASSERT (SELECT count(*)=0 FROM studio.studio_knowledge_cascades WHERE chain_id=chain AND step>2 AND job_id IS NOT NULL),
   'Later steps are never queued early';
 ASSERT (SELECT state='review' FROM studio.studio_knowledge_reading_levels WHERE target_id=t1);

 -- Keep step 2: only then is the parent overview queued, with the new levels as its input.
 PERFORM studio.studio_change_reading_levels(loc,'substo',owner_id,gen_random_uuid(),'takeaway',t1,'accept',jsonb_build_object('jobId',job));
 ASSERT (SELECT array_agg(status ORDER BY step)=ARRAY['applied','queued','waiting'] FROM studio.studio_knowledge_cascades WHERE chain_id=chain);
 ASSERT (SELECT levels=new_levels AND state='current' FROM studio.studio_knowledge_reading_levels WHERE target_id=t1);
 SELECT * INTO cs FROM studio.studio_knowledge_cascades WHERE chain_id=chain AND step=3;
 ASSERT (SELECT payload#>>'{snapshot,cascade,step}'='parent' AND payload#>>'{snapshot,targetId}'=topic::text
   AND payload#>>'{snapshot,cascade,upstream,headline}'=new_levels->>'headline' AND payload#>'{snapshot,levels}'=child_levels
   FROM studio.studio_jobs WHERE id=cs.job_id);
 job:=cs.job_id;

 -- Step 3 judges the parent overview changed. Review again, then edit before keeping. Step 4 still waits.
 claim:=studio.studio_text_device_command(token,'substo','claim','{"workerId":"cascade-mac","limit":1,"leaseSeconds":60,"textReady":true}');
 ASSERT (claim->0->>'id')::uuid=job,claim::text;
 PERFORM studio.studio_text_device_command(token,'substo','complete',jsonb_build_object('workerId','cascade-mac','jobId',job,
   'leaseToken',claim->0->>'lease_token','result',jsonb_build_object('provider','codex','model',pg_temp.mdl(job),'output',
   jsonb_build_object('decision','update','reason','The overview should mention drip irrigation.','levels',new_parent,'parent',NULL,'fullText',NULL))));
 ASSERT (SELECT array_agg(status ORDER BY step)=ARRAY['applied','review','waiting'] FROM studio.studio_knowledge_cascades WHERE chain_id=chain);
 PERFORM studio.studio_change_reading_levels(loc,'substo',owner_id,gen_random_uuid(),'topic',topic,'accept',
   jsonb_build_object('jobId',job,'output',jsonb_build_object('decision','update','reason','Edited by the owner.',
     'levels',jsonb_set(new_parent,'{headline}','"Care centres on drip irrigation"'),'parent',NULL,'fullText',NULL)));
 ASSERT (SELECT levels->>'headline'='Care centres on drip irrigation' FROM studio.studio_knowledge_reading_levels WHERE target_id=topic);
 ASSERT (SELECT array_agg(status ORDER BY step)=ARRAY['applied','applied','queued'] FROM studio.studio_knowledge_cascades WHERE chain_id=chain);

 -- Step 4: the subject overview is checked last and may stay as it is.
 SELECT * INTO cs FROM studio.studio_knowledge_cascades WHERE chain_id=chain AND step=4;
 ASSERT (SELECT payload#>>'{snapshot,targetId}'=subject::text FROM studio.studio_jobs WHERE id=cs.job_id);
 claim:=studio.studio_text_device_command(token,'substo','claim','{"workerId":"cascade-mac","limit":1,"leaseSeconds":60,"textReady":true}');
 PERFORM studio.studio_text_device_command(token,'substo','complete',jsonb_build_object('workerId','cascade-mac','jobId',cs.job_id,
   'leaseToken',claim->0->>'lease_token','result',jsonb_build_object('provider','codex','model',pg_temp.mdl(cs.job_id),'output',
   jsonb_build_object('decision','unchanged','reason','The subject overview already covers care.','levels',NULL,'parent',NULL,'fullText',NULL))));
 ASSERT (SELECT array_agg(status ORDER BY step)=ARRAY['applied','applied','unchanged'] FROM studio.studio_knowledge_cascades WHERE chain_id=chain),
   'Unchanged needs no review';
 ASSERT (SELECT levels=subject_levels AND state='current' FROM studio.studio_knowledge_reading_levels WHERE target_id=subject);
 ASSERT studio.studio_advance_knowledge_cascade(loc,chain)='complete';

 -- Skipping a proposal stops the chain: later steps are never queued.
 result:=studio.studio_queue_reading_levels(loc,'substo',owner_id,gen_random_uuid(),'takeaway',t2,route);
 chain:=(result->>'cascadeId')::uuid; job:=(result->>'jobId')::uuid;
 claim:=studio.studio_text_device_command(token,'substo','claim','{"workerId":"cascade-mac","limit":1,"leaseSeconds":60,"textReady":true}');
 PERFORM studio.studio_text_device_command(token,'substo','complete',jsonb_build_object('workerId','cascade-mac','jobId',job,
   'leaseToken',claim->0->>'lease_token','result',jsonb_build_object('provider','codex','model',pg_temp.mdl(job),'output',
   jsonb_build_object('decision','update','reason','First levels for this takeaway.','levels',
     '{"headline":"Weekly rainfall record","bullets":["Record rainfall once a week.","Use the record when adjusting watering.","Keep it with the other notes."]}'::jsonb,
     'parent',NULL,'fullText',NULL))));
 PERFORM studio.studio_change_reading_levels(loc,'substo',owner_id,gen_random_uuid(),'takeaway',t2,'skip',jsonb_build_object('jobId',job));
 ASSERT (SELECT array_agg(status ORDER BY step)=ARRAY['skipped','skipped','skipped'] FROM studio.studio_knowledge_cascades WHERE chain_id=chain);
 ASSERT (SELECT count(*)=0 FROM studio.studio_knowledge_cascades WHERE chain_id=chain AND step>2 AND job_id IS NOT NULL);

 -- Auto-apply setting: each step applies when it completes and queues the next one.
 PERFORM studio.studio_change_reading_levels(loc,'substo',owner_id,gen_random_uuid(),'topic',subject,'policy','{"autoApply":true}');
 result:=studio.studio_queue_reading_levels(loc,'substo',owner_id,gen_random_uuid(),'takeaway',t3,route);
 chain:=(result->>'cascadeId')::uuid; job:=(result->>'jobId')::uuid;
 FOR cs IN SELECT * FROM unnest(ARRAY['levels','parent','subject']) AS k(kind) LOOP
   claim:=studio.studio_text_device_command(token,'substo','claim','{"workerId":"cascade-mac","limit":1,"leaseSeconds":60,"textReady":true}');
   ASSERT (claim->0->>'id')::uuid=job,format('step %s: %s',cs.kind,claim::text);
   PERFORM studio.studio_text_device_command(token,'substo','complete',jsonb_build_object('workerId','cascade-mac','jobId',job,
     'leaseToken',claim->0->>'lease_token','result',jsonb_build_object('provider','codex','model',pg_temp.mdl(job),'output',
     jsonb_build_object('decision','update','reason','Mulch is now covered.','levels',
       jsonb_build_object('headline','Mulch and moisture','bullets',jsonb_build_array('Mulch keeps the soil moist.','Moist soil helps the roots.','Apply it after rain.')),
       'parent',NULL,'fullText',NULL))));
   SELECT j.id INTO job FROM studio.studio_knowledge_cascades c JOIN studio.studio_jobs j ON j.id=c.job_id
     WHERE c.chain_id=chain AND c.status='queued';
 END LOOP;
 ASSERT (SELECT array_agg(status ORDER BY step)=ARRAY['applied','applied','applied'] FROM studio.studio_knowledge_cascades WHERE chain_id=chain);
 ASSERT (SELECT levels->>'headline'='Mulch and moisture' FROM studio.studio_knowledge_reading_levels WHERE target_id=subject);

 -- A takeaway edited again while a step runs drops that step and the rest instead of overwriting newer text.
 PERFORM studio.studio_change_reading_levels(loc,'substo',owner_id,gen_random_uuid(),'topic',subject,'policy','{"autoApply":false}');
 result:=studio.studio_queue_reading_levels(loc,'substo',owner_id,gen_random_uuid(),'takeaway',t4,route);
 chain:=(result->>'cascadeId')::uuid; job:=(result->>'jobId')::uuid;
 claim:=studio.studio_text_device_command(token,'substo','claim','{"workerId":"cascade-mac","limit":1,"leaseSeconds":60,"textReady":true}');
 UPDATE studio.studio_knowledge_insights SET statement='Prune after harvest and in late winter.',version=version+1 WHERE id=t4;
 PERFORM studio.studio_text_device_command(token,'substo','complete',jsonb_build_object('workerId','cascade-mac','jobId',job,
   'leaseToken',claim->0->>'lease_token','result',jsonb_build_object('provider','codex','model',pg_temp.mdl(job),'output',
   jsonb_build_object('decision','update','reason','Pruning is covered.','levels',
     '{"headline":"Pruning after harvest","bullets":["Prune after harvest.","Keep cuts clean.","Remove dead wood."]}'::jsonb,'parent',NULL,'fullText',NULL))));
 ASSERT (SELECT array_agg(status ORDER BY step)=ARRAY['skipped','skipped','skipped'] FROM studio.studio_knowledge_cascades WHERE chain_id=chain);

 -- A retired takeaway still re-checks its parent and subject overviews, without a takeaway step.
 chain:=studio.studio_create_knowledge_cascade(loc,'substo',owner_id,NULL,leaf,'Retired statement.',NULL);
 ASSERT (SELECT array_agg(step_kind ORDER BY step)=ARRAY['parent','subject'] FROM studio.studio_knowledge_cascades WHERE chain_id=chain);
 ASSERT studio.studio_advance_knowledge_cascade(loc,chain,route)='queued';
 ASSERT (SELECT array_agg(status ORDER BY step)=ARRAY['queued','waiting'] FROM studio.studio_knowledge_cascades WHERE chain_id=chain);
 BEGIN
   PERFORM studio.studio_start_retire_cascade(loc,'substo',owner_id,gen_random_uuid(),gen_random_uuid());
   RAISE EXCEPTION 'A cascade started without an applied retire update';
 EXCEPTION WHEN no_data_found THEN NULL; END;
 ASSERT has_function_privilege('service_role','studio.studio_advance_knowledge_cascade(text,uuid,jsonb,boolean)','execute');
 ASSERT NOT has_function_privilege('authenticated','studio.studio_advance_knowledge_cascade(text,uuid,jsonb,boolean)','execute');
 ASSERT NOT has_function_privilege('service_role','studio.studio_apply_cascade_output(text,text,text,uuid,jsonb,jsonb)','execute');
END $$;
