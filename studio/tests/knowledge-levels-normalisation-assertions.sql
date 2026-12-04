DO $$
DECLARE loc text:='levels-fix-test'; owner_id text:='levels-fix-owner'; subject uuid; topic uuid; leaf uuid; ids uuid[]:='{}'; one uuid;
 device uuid; j_id uuid; result jsonb; claimed jsonb; body jsonb; token text:=repeat('fc',32); request uuid:=gen_random_uuid();
 route jsonb:='{"candidates":[{"kind":"device_codex","model":"test-level-model"}]}';
 device_report jsonb:='{"handlers":["studio.text_run"],"textRouteVersion":1,"knowledgeReadingLevelsVersion":1,"codex":{"ready":true,"authenticated":true,"loginMethod":"chatgpt"},"capacity":{"codex":true}}';
 brief text:='Principles: serve the primary task first. [t:0a081964-4d60-47c9-81a4-df18e0a2a005] [t:89b325fa-48a2-a140-9e0c3b2b1d35]'||E'\n'||
   'The Knowledge palette and focus tokens are adopted and live. Planned: extend them to other pages. [t:9a31a6db-d688-4aaf-8ca6-b2f54064ff40]'||E'\n'||'Naming: each concept has one name.';
 wrong jsonb:='{"headline":"Planned design and naming rules for app surfaces","bullets":["Visual reference is planned for Knowledge.","Naming is settled.","Focus tokens exist."]}';
 marked jsonb:='{"headline":"Design principles and naming","bullets":["Serve the task first. [t:0a081964-4d60-47c9-81a4-df18e0a2a005]","Palette is live.","Names are single."]}';
 good jsonb:='{"headline":"Design principles, visual language and naming rules","bullets":["Serve the primary task first.","The palette and focus tokens are adopted. Planned: extend them to other pages.","Each concept has one name."]}';
 design_source text:='The principles, visual reference, components and patterns are adopted and live. Planned: roll the visual reference out to the other pages.';
 design_levels jsonb:='{"headline":"Design and brand","bullets":["The design principles are live.","The visual reference is adopted.","Rolling the visual reference out to other pages is planned."]}';
 export_source text:='The UPCOMING export for these pages is planned.';
 export_levels jsonb:='{"headline":"Page export","bullets":["A Page is planned.","The export is planned.","The export concerns pages."]}';
 n integer; t1 uuid; t2 uuid; real_brief text;
BEGIN
 -- Pure validators
 ASSERT studio.studio_strip_citation_tokens('Serve the task. [t:0a081964-4d60-47c9-81a4-df18e0a2a005] [t:89b325fa-48a2-a140-9e0c3b2b1d35]')='Serve the task.';
 ASSERT NOT studio.studio_valid_reading_levels(marked);
 ASSERT studio.studio_valid_reading_levels(good);
 ASSERT NOT studio.studio_reading_levels_faithful(wrong,brief);
 ASSERT studio.studio_reading_levels_faithful(good,brief);
 ASSERT studio.studio_reading_levels_faithful('{"headline":"A proposed offer","bullets":["The offer is proposed.","x","y"]}','The offer is proposed and unconfirmed.');
 ASSERT studio.studio_reading_levels_faithful(
   '{"headline":"Page reading levels and context export","bullets":["Pages have a headline and bullets.","The full text adds detail.","A one-step context export for a page is planned."]}',
   'Pages have a headline and bullets. The full text adds detail. Planned: a one-step context export for a page.');
 ASSERT studio.studio_reading_levels_faithful(
   '{"headline":"Capturing and finding notes","bullets":["Notes are captured in full and readers can scan the summary.","Searchable tags are planned.","The paragraph section is planned as the stored unit because sections retain context."]}',
   'Notes are captured in full. Readers can scan the summary. Planned: searchable tags, and the paragraph section as the stored unit, because sections retain context.');
 ASSERT studio.studio_reading_levels_faithful(design_levels,design_source);
 ASSERT NOT studio.studio_reading_levels_faithful(
   jsonb_set(design_levels,'{bullets,3}','"Components and patterns are planned."'),design_source);
 ASSERT studio.studio_reading_levels_faithful(export_levels,export_source);
 ASSERT NOT studio.studio_reading_levels_faithful(
   jsonb_set(export_levels,'{bullets,0}','"The export is planned and these upcoming UI components are planned."'),export_source);
 BEGIN
   PERFORM studio.studio_validate_reading_level_result(jsonb_build_object('levels',wrong,'parent',NULL,'fullText',NULL),
     jsonb_build_object('direction','derive','targetKind','topic','text',brief));
   RAISE EXCEPTION 'Certainty change accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

 PERFORM studio.studio_create_substo_location(loc,'Levels fix',owner_id);
 subject:=(studio.studio_create_knowledge_subject(loc,'substo',owner_id,gen_random_uuid(),'Substo','product',ARRAY['feature'])->>'topicId')::uuid;
 topic:=(studio.studio_create_knowledge_topic(loc,'substo',owner_id,gen_random_uuid(),subject,subject,'Design and brand')->>'topicId')::uuid;
 leaf:=(studio.studio_create_knowledge_topic(loc,'substo',owner_id,gen_random_uuid(),subject,topic,'Voice')->>'topicId')::uuid;
 PERFORM studio.studio_change_reading_levels(loc,'substo',owner_id,gen_random_uuid(),'topic',subject,'policy','{"autoApply":true}');
 t1:=studio.studio_record_learn_takeaway(loc,topic,'substo',owner_id,'Serve the primary task first.','{}','feature');
 t2:=studio.studio_record_learn_takeaway(loc,topic,'substo',owner_id,'The palette and focus tokens are live.','{}','feature');
 real_brief:=replace(replace(brief,'0a081964-4d60-47c9-81a4-df18e0a2a005',t1::text),'9a31a6db-d688-4aaf-8ca6-b2f54064ff40',t2::text);
 real_brief:=replace(real_brief,' [t:89b325fa-48a2-a140-9e0c3b2b1d35]','');
 PERFORM studio.studio_edit_knowledge_brief(loc,'substo',owner_id,gen_random_uuid(),topic,
   jsonb_build_object('headline','Design and brand','summary','Rules','brief',real_brief));
 device:=pg_temp.pair_route_device(loc,owner_id,'KNWSBBBB',token,device_report);

 -- The model never sees citation markers, and unclean or unfaithful output is rejected
 result:=studio.studio_queue_reading_levels(loc,'substo',owner_id,gen_random_uuid(),'topic',topic,route);
 ASSERT result->>'outcome'='queued',result::text;
 j_id:=(result->>'jobId')::uuid;
 ASSERT (SELECT payload#>>'{snapshot,text}' !~ '\[t:' AND payload#>>'{snapshot,text}' LIKE 'Principles: serve the primary task first.%'
   FROM studio.studio_jobs WHERE id=j_id);
 claimed:=studio.studio_text_device_command(token,'substo','claim','{"workerId":"fix-mac","limit":1,"leaseSeconds":60,"textReady":true}');
 ASSERT (claimed->0->>'id')::uuid=j_id,claimed::text;
 body:=jsonb_build_object('workerId','fix-mac','jobId',j_id,'leaseToken',claimed->0->>'lease_token','result',
   jsonb_build_object('output',jsonb_build_object('levels',marked,'parent',NULL,'fullText',NULL),'provider','codex','model','test-level-model'));
 BEGIN PERFORM studio.studio_text_device_command(token,'substo','complete',body); RAISE EXCEPTION 'Marker output accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM studio.studio_text_device_command(token,'substo','complete',jsonb_set(body,'{result,output,levels}',wrong));
   RAISE EXCEPTION 'Wrong meaning accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 ASSERT studio.studio_text_device_command(token,'substo','complete',jsonb_set(body,'{result,output,levels}',good))='true'::jsonb;
 ASSERT (SELECT state='current' AND levels=good FROM studio.studio_knowledge_reading_levels WHERE target_id=topic);

 -- Regeneration resets a whole branch from the current full text, applies without review, and is idempotent
 one:=studio.studio_record_learn_takeaway(loc,leaf,'substo',owner_id,'Be clear, practical and candid.','{}','feature');
 request:=gen_random_uuid();
 result:=studio.studio_regenerate_reading_levels(loc,'substo',owner_id,request,subject);
 ASSERT (result->>'takeaways')::int=3 AND (result->>'topics')::int=1,result::text;
 ASSERT result=studio.studio_regenerate_reading_levels(loc,'substo',owner_id,request,subject);
 ASSERT (SELECT count(*)=4 FROM studio.studio_knowledge_reading_levels WHERE state='derive' AND regenerate AND job_id IS NULL);
 BEGIN PERFORM studio.studio_regenerate_reading_levels(loc,'substo','levels-fix-nobody',gen_random_uuid(),subject);
   RAISE EXCEPTION 'Stranger regenerated levels'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 result:=studio.studio_queue_reading_levels(loc,'substo',owner_id,gen_random_uuid(),'topic',topic,route);
 ASSERT result->>'outcome'='queued';
 j_id:=(result->>'jobId')::uuid;
 ASSERT (SELECT payload#>>'{snapshot,backfill}'='true' FROM studio.studio_jobs WHERE id=j_id);
 claimed:=studio.studio_text_device_command(token,'substo','claim','{"workerId":"fix-mac","limit":1,"leaseSeconds":60,"textReady":true}');
 body:=jsonb_build_object('workerId','fix-mac','jobId',j_id,'leaseToken',claimed->0->>'lease_token','result',
   jsonb_build_object('output',jsonb_build_object('levels',good,'parent',NULL,'fullText',NULL),'provider','codex','model','test-level-model'));
 ASSERT studio.studio_text_device_command(token,'substo','complete',body)='true'::jsonb;
 ASSERT (SELECT state='current' AND NOT regenerate FROM studio.studio_knowledge_reading_levels WHERE target_id=topic);

 -- Existing generated levels with markers or changed certainty are discarded by the normalisation pass; categories stay few
 FOR n IN 1..9 LOOP
   ids:=ids||studio.studio_record_learn_takeaway(loc,leaf,'substo',owner_id,'Category sample '||n||'.','{}','feature');
   UPDATE studio.studio_knowledge_insights SET payload=payload||jsonb_build_object('category','Label '||n) WHERE id=ids[n];
 END LOOP;
 ASSERT (SELECT count(DISTINCT lower(payload->>'category'))<=7 FROM studio.studio_knowledge_insights WHERE subject_id=subject AND payload->>'category' IS NOT NULL);
 UPDATE studio.studio_knowledge_insights SET payload=payload||'{"category":"LABEL 1"}' WHERE id=ids[2];
 ASSERT (SELECT payload->>'category'='Label 1' FROM studio.studio_knowledge_insights WHERE id=ids[2]);
 UPDATE studio.studio_knowledge_insights SET payload=payload||'{"category":"Label 1"}' WHERE id=ids[3];
 request:=gen_random_uuid();
 result:=studio.studio_consolidate_knowledge_categories(loc,'substo',owner_id,request,subject);
 ASSERT result=studio.studio_consolidate_knowledge_categories(loc,'substo',owner_id,request,subject);
 ASSERT (SELECT count(*)=0 FROM studio.studio_knowledge_insights WHERE subject_id=subject AND payload->>'category' IS NOT NULL),
   'fewer than three repeated categories leave only lens labels';
 ASSERT (SELECT count(*)>=1 FROM studio.studio_knowledge_reviews WHERE payload->>'action'='consolidate_category');
 ASSERT (SELECT statement='Category sample 1.' FROM studio.studio_knowledge_insights WHERE id=ids[1]);
 RAISE NOTICE 'Knowledge levels normalisation SQL assertions passed';
END $$;
