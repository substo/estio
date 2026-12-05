-- Bullets and headline written with a proposal apply at once on Keep; edited text and older proposals fall back.
DO $$
DECLARE loc text:='review-levels'; owner_id text:='review-owner'; subject uuid; topic uuid; t1 uuid; t2 uuid; u1 uuid; u2 uuid; u3 uuid;
 text1 text:='Keeping an update as written applies its bullets and headline straight away.';
 good jsonb:='{"headline":"Keep applies bullets at once","bullets":["**Keep is instant:** the bullets arrive with the proposal.\n- Edited text regenerates.","**Order:** topic and subject overviews follow.","**Skip:** dismisses the update."]}';
 res jsonb; chain uuid;
BEGIN
 -- The relaxed bullet shape: labels, up to three sub-bullets, no CR, old single lines.
 ASSERT studio.studio_valid_reading_levels(good);
 ASSERT studio.studio_valid_reading_levels('{"headline":"h","bullets":["Plain one.","Plain two.","Plain three."]}');
 ASSERT NOT studio.studio_valid_reading_levels('{"headline":"h","bullets":["a\n- 1\n- 2\n- 3\n- 4","b","c"]}');
 ASSERT NOT studio.studio_valid_reading_levels('{"headline":"h\nx","bullets":["a","b","c"]}');
 ASSERT NOT studio.studio_valid_reading_levels('{"headline":"h","bullets":["a\r\n- 1","b","c"]}');

 PERFORM studio.studio_create_substo_location(loc,'Review',owner_id);
 subject:=(studio.studio_create_knowledge_subject(loc,'substo',owner_id,gen_random_uuid(),'Reviews','product',ARRAY['feature'])->>'topicId')::uuid;
 topic:=(studio.studio_create_knowledge_topic(loc,'substo',owner_id,gen_random_uuid(),subject,subject,'Keep')->>'topicId')::uuid;
 t1:=studio.studio_record_learn_takeaway(loc,topic,'substo',owner_id,text1,'{}','feature');
 t2:=studio.studio_record_learn_takeaway(loc,topic,'substo',owner_id,'Skipping dismisses an update.','{}','feature');
 INSERT INTO studio.studio_knowledge_updates(location_id,subject_id,topic_id,action,target_insight_id,target_version,proposed_statement,proposed_kind,status,reasoning,authority,idempotency_key,decided_by,decided_at,decision,pilot_change)
 VALUES (loc,subject,topic,'add',NULL,NULL,text1,'claim','applied','why','internal','k1',owner_id,clock_timestamp(),'{}'::jsonb,jsonb_build_object('input',jsonb_build_object('text',text1,'levels',good))) RETURNING id INTO u1;
 INSERT INTO studio.studio_knowledge_updates(location_id,subject_id,topic_id,action,target_insight_id,target_version,proposed_statement,proposed_kind,status,reasoning,authority,idempotency_key,decided_by,decided_at,decision,pilot_change)
 VALUES (loc,subject,topic,'add',NULL,NULL,'Skipping dismisses an update.','claim','applied','why','internal','k2',owner_id,clock_timestamp(),'{}'::jsonb,jsonb_build_object('input',jsonb_build_object('text','Skipping dismisses an update.')))
 RETURNING id INTO u2;
 INSERT INTO studio.studio_knowledge_updates(location_id,subject_id,topic_id,action,target_insight_id,target_version,proposed_statement,proposed_kind,status,reasoning,authority,idempotency_key,decided_by,decided_at,decision,pilot_change)
 VALUES (loc,subject,topic,'add',NULL,NULL,'Something else entirely.','claim','applied','why','internal','k3',owner_id,clock_timestamp(),'{}'::jsonb,jsonb_build_object('input',jsonb_build_object('text','Something else entirely.','levels',good)))
 RETURNING id INTO u3;

 -- Matching text with written levels: saved as the takeaway's levels, step 2 applied, parent step next.
 res:=studio.studio_apply_prepared_update_levels(loc,'substo',owner_id,u1,t1);
 ASSERT res->>'outcome'='prepared',res::text;
 chain:=(res->>'chainId')::uuid;
 ASSERT (SELECT levels=good AND state='current' FROM studio.studio_knowledge_reading_levels WHERE location_id=loc AND target_kind='takeaway' AND target_id=t1);
 ASSERT (SELECT status='applied' AND decision='update' FROM studio.studio_knowledge_cascades WHERE chain_id=chain AND step=2);
 ASSERT (SELECT status<>'applied' FROM studio.studio_knowledge_cascades WHERE chain_id=chain AND step=3);
 -- No levels written (an older proposal): fall back, nothing saved.
 res:=studio.studio_apply_prepared_update_levels(loc,'substo',owner_id,u2,t2);
 ASSERT res->>'outcome'='none' AND res->>'why'='not_written',res::text;
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_reading_levels WHERE location_id=loc AND target_id=t2);
 -- The owner edited the text: the levels were written for other wording, so they are not used.
 res:=studio.studio_apply_prepared_update_levels(loc,'substo',owner_id,u3,t2);
 ASSERT res->>'outcome'='none' AND res->>'why'='edited',res::text;
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_reading_levels WHERE location_id=loc AND target_id=t2);
END $$;
