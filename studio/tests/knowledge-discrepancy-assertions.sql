DO $$
DECLARE loc text:='knowledge-discrepancy'; actor text:='discrepancy-owner'; root uuid; topic uuid; previous uuid; newer uuid; source uuid;
 question uuid; proposal uuid; version_at_open bigint; run studio.studio_knowledge_learn_projects%rowtype;
 result jsonb;
BEGIN
 PERFORM studio.studio_create_substo_location(loc,'Knowledge discrepancy',actor);
 root:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Discrepancy','product',ARRAY['feature'])->>'topicId')::uuid;
 result:=studio.studio_record_owner_knowledge(loc,'substo',actor,gen_random_uuid(),root,'Design',
   '[{"statement":"Open on the left.","citations":[{"title":"Design policy","quote":"Open on the left."}]}]');
 topic:=(result->>'topicId')::uuid;
 previous:=(result#>>'{takeawayIds,0}')::uuid;
 SELECT i.source_id,i.version INTO source,version_at_open FROM studio.studio_knowledge_insights i WHERE i.id=previous;

 INSERT INTO studio.studio_knowledge_updates(location_id,subject_id,action,target_insight_id,target_version,
    proposed_statement,proposed_lens,evidence_refs,reasoning,authority,idempotency_key)
 VALUES(loc,root,'contradict',previous,version_at_open,'Open on the right.','feature',
   jsonb_build_array(jsonb_build_object('sourceId',source,'authority','internal','citation',
     jsonb_build_object('quote','Open on the right','code_commit',repeat('a',40),'code_route','/studio/design'))),
   'Current code conflicts','internal','curate:test-code') RETURNING id INTO proposal;

 SELECT id INTO STRICT question FROM studio.studio_knowledge_learn_questions WHERE location_id=loc AND topic_id=topic;
 ASSERT (SELECT body->>'guess'='Open on the right.' AND body->>'updateId'=proposal::text
   FROM studio.studio_knowledge_learn_questions WHERE id=question);
 ASSERT (SELECT status='approved' FROM studio.studio_knowledge_insights WHERE id=previous);

 -- A Learn check of the same version reuses its Curator question.
 run.location_id:=loc; run.subject_id:=root; run.app:='substo'; run.actor_id:=actor; run.run_id:=gen_random_uuid();
 PERFORM studio.studio_record_learn_effects(run,NULL,jsonb_build_object('questions',jsonb_build_array(
   jsonb_build_object('text','Which side should it use?','guess','Open on the right.','why','Code opens on the right.',
     'takeawayId',previous,'takeawayVersion',version_at_open))));
 ASSERT (SELECT count(*) FROM studio.studio_knowledge_learn_questions WHERE location_id=loc)=1;

 BEGIN
   PERFORM studio.studio_learn_project_answer(loc,root,'substo','unrelated',question,'accept',NULL);
   RAISE EXCEPTION 'Non-member resolved a discrepancy';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;

 ASSERT studio.studio_learn_project_answer(loc,root,'substo',actor,question,'edit','Always open on the left.');
 ASSERT NOT studio.studio_learn_project_answer(loc,root,'substo',actor,question,'accept',NULL);
 SELECT superseded_by INTO newer FROM studio.studio_knowledge_insights WHERE id=previous AND status='superseded';
 ASSERT newer IS NOT NULL AND newer<>previous;
 ASSERT (SELECT statement='Always open on the left.' AND status='approved' AND topic_id=topic
   FROM studio.studio_knowledge_insights WHERE id=newer);
 ASSERT (SELECT status='dismissed' FROM studio.studio_knowledge_updates WHERE id=proposal);
 ASSERT EXISTS(SELECT 1 FROM studio.studio_knowledge_evidence WHERE insight_id=newer AND payload->>'questionId'=question::text);
 ASSERT EXISTS(SELECT 1 FROM studio.studio_knowledge_reviews WHERE insight_id=previous AND payload->>'action'='revise');

 SELECT version INTO version_at_open FROM studio.studio_knowledge_insights WHERE id=newer;
 PERFORM studio.studio_record_learn_effects(run,NULL,jsonb_build_object('questions',jsonb_build_array(
   jsonb_build_object('text','Should it remember the last side?','guess','Keep the current side.','why','Code remembers the last side.',
     'takeawayId',newer,'takeawayVersion',version_at_open))));
 SELECT id INTO STRICT question FROM studio.studio_knowledge_learn_questions WHERE location_id=loc AND status='open';
 UPDATE studio.studio_knowledge_insights SET version=version+1 WHERE id=newer;
 ASSERT NOT studio.studio_learn_project_answer(loc,root,'substo',actor,question,'accept',NULL);
 ASSERT (SELECT status='approved' FROM studio.studio_knowledge_insights WHERE id=newer);

 SELECT version INTO version_at_open FROM studio.studio_knowledge_insights WHERE id=newer;
 PERFORM studio.studio_open_knowledge_discrepancy(loc,root,newer,version_at_open,
   '{"text":"Should the left remain the default?","guess":"Always open on the left.","why":"We need to confirm the desired default."}');
 SELECT id INTO STRICT question FROM studio.studio_knowledge_learn_questions
   WHERE location_id=loc AND body->>'takeawayVersion'=version_at_open::text AND body->>'takeawayId'=newer::text;
 ASSERT studio.studio_learn_project_answer(loc,root,'substo',actor,question,'accept',NULL);
 SELECT superseded_by INTO previous FROM studio.studio_knowledge_insights WHERE id=newer AND status='superseded';
 ASSERT previous IS NOT NULL AND previous<>newer;
 ASSERT (SELECT statement='Always open on the left.' AND status='approved' FROM studio.studio_knowledge_insights WHERE id=previous);
END $$;
