-- Bulk Keep: overview checks of one batch are coalesced per topic and per subject (migration 20261219125000).
create function pg_temp.batch_mdl(p_job uuid) returns text language sql as $$ select coalesce(payload->>'model','native-default') from studio.studio_jobs where id=p_job $$;
DO $$
DECLARE loc text:='batch-test'; owner_id text:='batch-owner'; token text:=repeat('b9',32);
 subject uuid; ta uuid; tb uuid; x1 uuid; x2 uuid; y1 uuid; device uuid; batch uuid; late uuid; chains jsonb;
 c1 uuid; c2 uuid; c3 uuid; c4 uuid; job uuid; claim jsonb; cs record; n integer;
 route jsonb:='{"candidates":[{"kind":"device_codex","model":"test-batch-model"}]}';
 report jsonb:='{"handlers":["studio.text_run"],"textRouteVersion":1,"knowledgeReadingLevelsVersion":3,"codex":{"ready":true,"authenticated":true,"loginMethod":"chatgpt"},"capacity":{"codex":true}}';
 base_levels jsonb:='{"headline":"Overview","bullets":["Water trees at the roots.","Keep a weekly record.","Adjust for rain."]}';
 new_levels jsonb:='{"headline":"Overview now covers drip","bullets":["Water trees with drip irrigation.","Keep a weekly record.","Adjust for rain."]}';
BEGIN
 PERFORM studio.studio_create_substo_location(loc,'Batch',owner_id);
 subject:=(studio.studio_create_knowledge_subject(loc,'substo',owner_id,gen_random_uuid(),'Orchard','product',ARRAY['feature'])->>'topicId')::uuid;
 ta:=(studio.studio_create_knowledge_topic(loc,'substo',owner_id,gen_random_uuid(),subject,subject,'Water')->>'topicId')::uuid;
 tb:=(studio.studio_create_knowledge_topic(loc,'substo',owner_id,gen_random_uuid(),subject,subject,'Pruning')->>'topicId')::uuid;
 x1:=studio.studio_record_learn_takeaway(loc,ta,'substo',owner_id,'Use drip irrigation at the roots.','{}','feature');
 x2:=studio.studio_record_learn_takeaway(loc,ta,'substo',owner_id,'Record rainfall once a week.','{}','feature');
 y1:=studio.studio_record_learn_takeaway(loc,tb,'substo',owner_id,'Prune after harvest.','{}','feature');
 PERFORM studio.studio_edit_knowledge_brief(loc,'substo',owner_id,gen_random_uuid(),ta,jsonb_build_object('headline','Water','summary','Watering','brief','Water trees at the roots.'));
 PERFORM studio.studio_edit_knowledge_brief(loc,'substo',owner_id,gen_random_uuid(),tb,jsonb_build_object('headline','Pruning','summary','Pruning','brief','Prune after harvest.'));
 PERFORM studio.studio_edit_knowledge_brief(loc,'substo',owner_id,gen_random_uuid(),subject,jsonb_build_object('headline','Orchard','summary','The guide','brief','Water and prune.'));
 INSERT INTO studio.studio_knowledge_reading_levels(location_id,target_kind,target_id,levels,state) VALUES
   (loc,'topic',ta,base_levels,'current'),(loc,'topic',tb,base_levels,'current'),(loc,'topic',subject,base_levels,'current'),
   (loc,'takeaway',x1,new_levels,'current'),(loc,'takeaway',x2,new_levels,'current'),(loc,'takeaway',y1,new_levels,'current')
 ON CONFLICT(location_id,target_kind,target_id) DO UPDATE SET levels=excluded.levels,state='current',job_id=NULL;
 device:=pg_temp.pair_route_device(loc,owner_id,'BATCHAAA',token,report);

 -- Chains made while a batch is open join it, and their overview steps wait until it is sealed.
 batch:=studio.studio_open_knowledge_cascade_batch(loc,'substo',owner_id);
 c1:=studio.studio_create_knowledge_cascade(loc,'substo',owner_id,x1,ta,'Old one.','Use drip irrigation at the roots.');
 c2:=studio.studio_create_knowledge_cascade(loc,'substo',owner_id,x2,ta,'Old two.','Record rainfall once a week.');
 c3:=studio.studio_create_knowledge_cascade(loc,'substo',owner_id,y1,tb,'Old three.','Prune after harvest.');
 ASSERT (SELECT count(*)=9 AND bool_and(batch_id=batch) FROM studio.studio_knowledge_cascades WHERE chain_id IN (c1,c2,c3));
 UPDATE studio.studio_knowledge_cascades SET status='applied',decision='update',reason='Written with the proposal.' WHERE chain_id IN (c1,c2,c3) AND step=2;
 ASSERT studio.studio_advance_knowledge_cascade(loc,c1,route)='batch_open','An open batch holds the overview check';
 ASSERT (SELECT count(*)=0 FROM studio.studio_knowledge_cascades WHERE chain_id IN (c1,c2,c3) AND job_id IS NOT NULL);
 chains:=studio.studio_seal_knowledge_cascade_batch(loc,'substo',owner_id,batch)->'chains';
 ASSERT jsonb_array_length(chains)=3,chains::text;
 BEGIN
   PERFORM studio.studio_seal_knowledge_cascade_batch(loc,'substo',owner_id,gen_random_uuid());
   RAISE EXCEPTION 'An unknown batch was sealed';
 EXCEPTION WHEN no_data_found THEN NULL; END;

 -- A chain that is still preparing bullets in the same group holds the group back.
 UPDATE studio.studio_knowledge_cascades SET status='queued' WHERE chain_id=c2 AND step=2;
 ASSERT studio.studio_advance_knowledge_cascade(loc,c1,route)='waiting_peers';
 UPDATE studio.studio_knowledge_cascades SET status='applied' WHERE chain_id=c2 AND step=2;

 -- The last to be ready checks the topic once, with both changes; the other waiting step is covered.
 ASSERT studio.studio_advance_knowledge_cascade(loc,c1,route)='queued';
 SELECT * INTO cs FROM studio.studio_knowledge_cascades WHERE chain_id=c1 AND step=3;
 ASSERT cs.status='queued' AND cs.job_id IS NOT NULL;
 ASSERT (SELECT status='unchanged' AND reason LIKE 'Checked together%' FROM studio.studio_knowledge_cascades WHERE chain_id=c2 AND step=3),'Same-topic step is covered';
 ASSERT (SELECT payload#>>'{snapshot,cascade,after}' LIKE '[Change 1 of 2]%' AND payload#>>'{snapshot,cascade,after}' LIKE '%[Change 2 of 2]%'
   AND payload#>>'{snapshot,cascade,before}' LIKE '%Old two.%' AND payload#>>'{snapshot,targetId}'=ta::text
   FROM studio.studio_jobs WHERE id=cs.job_id),'Both changes reach the one check';
 ASSERT studio.studio_advance_knowledge_cascade(loc,c2,route)<>'queued','The covered chain queues nothing';
 ASSERT studio.studio_advance_knowledge_cascade(loc,c3,route)='queued','Another topic has its own check';
 SELECT count(*) INTO n FROM studio.studio_knowledge_cascades WHERE chain_id IN (c1,c2,c3) AND step=3 AND job_id IS NOT NULL;
 ASSERT n=2,format('One topic check per topic, got %s',n);

 -- Keep both topic checks. The subject overview is then checked once for all three changes.
 FOR cs IN SELECT c.* FROM studio.studio_knowledge_cascades c WHERE c.chain_id IN (c1,c3) AND c.step=3 ORDER BY c.created_at,c.target_id LOOP
   claim:=studio.studio_text_device_command(token,'substo','claim','{"workerId":"batch-mac","limit":1,"leaseSeconds":60,"textReady":true}');
   job:=(claim->0->>'id')::uuid;
   ASSERT job IS NOT NULL,claim::text;
   PERFORM studio.studio_text_device_command(token,'substo','complete',jsonb_build_object('workerId','batch-mac','jobId',job,
     'leaseToken',claim->0->>'lease_token','result',jsonb_build_object('provider','codex','model',pg_temp.batch_mdl(job),'output',
     jsonb_build_object('decision','update','reason','Covered now.','levels',new_levels,'parent',NULL,'fullText',NULL))));
   PERFORM studio.studio_change_reading_levels(loc,'substo',owner_id,gen_random_uuid(),'topic',(SELECT target_id FROM studio.studio_knowledge_cascades WHERE job_id=job),'accept',jsonb_build_object('jobId',job));
 END LOOP;
 SELECT count(*) INTO n FROM studio.studio_knowledge_cascades WHERE chain_id IN (c1,c2,c3) AND step=4 AND job_id IS NOT NULL;
 ASSERT n=1,format('One subject check for the batch, got %s',n);
 SELECT * INTO cs FROM studio.studio_knowledge_cascades WHERE chain_id IN (c1,c2,c3) AND step=4 AND job_id IS NOT NULL;
 ASSERT (SELECT payload#>>'{snapshot,cascade,after}' LIKE '[Change 1 of 2]%' AND payload#>>'{snapshot,targetId}'=subject::text
   FROM studio.studio_jobs WHERE id=cs.job_id),'The subject check carries the changes that changed an overview';
 PERFORM studio.studio_advance_knowledge_cascade(loc,c2,route);
 ASSERT (SELECT status='unchanged' AND reason LIKE 'Checked together%' FROM studio.studio_knowledge_cascades WHERE chain_id=c2 AND step=4);
 ASSERT (SELECT count(*)=1 FROM studio.studio_knowledge_cascades WHERE chain_id IN (c1,c2,c3) AND step=4 AND status='unchanged' AND reason LIKE 'Checked together%'
   AND chain_id<>cs.chain_id) OR (SELECT count(*)>=1 FROM studio.studio_knowledge_cascades WHERE chain_id IN (c1,c2,c3) AND step=4 AND reason LIKE 'Checked together%');

 -- With no batch open, a chain is not held, and a batch that was never sealed releases its checks after five minutes.
 late:=studio.studio_create_knowledge_cascade(loc,'substo',owner_id,x1,ta,'Older.','Newer.');
 ASSERT (SELECT bool_and(batch_id IS NULL) FROM studio.studio_knowledge_cascades WHERE chain_id=late);
 batch:=studio.studio_open_knowledge_cascade_batch(loc,'substo',owner_id);
 c4:=studio.studio_create_knowledge_cascade(loc,'substo',owner_id,y1,tb,'Before.','After.');
 UPDATE studio.studio_knowledge_cascades SET status='applied' WHERE chain_id=c4 AND step=2;
 ASSERT studio.studio_advance_knowledge_cascade(loc,c4,route)='batch_open';
 UPDATE studio.studio_knowledge_cascade_batches SET created_at=clock_timestamp()-interval '6 minutes' WHERE id=batch;
 ASSERT studio.studio_advance_knowledge_cascade(loc,c4,route) IN ('queued','review'),'A stale batch no longer holds checks';
 ASSERT (SELECT sealed_at IS NULL FROM studio.studio_knowledge_cascade_batches WHERE id=batch);
 ASSERT studio.studio_open_knowledge_cascade_batch(loc,'substo',owner_id)<>batch;
 ASSERT (SELECT sealed_at IS NOT NULL FROM studio.studio_knowledge_cascade_batches WHERE id=batch),'Opening a new batch seals the old one';

 -- Only a Location owner or admin can open or seal a batch, and the sweep keeps its fair order.
 BEGIN
   PERFORM studio.studio_open_knowledge_cascade_batch(loc,'substo','not-a-member');
   RAISE EXCEPTION 'A stranger opened a batch';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 ASSERT has_function_privilege('service_role','studio.studio_open_knowledge_cascade_batch(text,text,text)','execute');
 ASSERT NOT has_function_privilege('authenticated','studio.studio_seal_knowledge_cascade_batch(text,text,text,uuid)','execute');
 ASSERT has_function_privilege('service_role','studio.studio_advance_knowledge_cascade(text,uuid,jsonb,boolean)','execute');
 PERFORM 1 FROM studio.studio_due_knowledge_cascades();
 RAISE NOTICE 'Cascade batch assertions passed';
END $$;
