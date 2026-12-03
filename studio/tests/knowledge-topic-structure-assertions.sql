DO $$
DECLARE loc text:='knowledge-structure'; actor text:='knowledge-owner'; root uuid; topic uuid; insight uuid; update_id uuid;
 request uuid:=gen_random_uuid(); result jsonb; source uuid;
 takeaways jsonb:='[{"statement":"Show the current state once and offer the inverse.","category":" Interface   rules ",
   "citations":[{"title":"Owner direction","quote":"A control shows its state once and offers the inverse."},
                {"title":"UI design principles","quote":"Serve the primary task first","pathLine":"documentation/ui-design-principles.md:5"}]}]';
 snapshot jsonb:='{"mode":"knowledge_curate","findings":[{"id":"finding","candidates":[]}]}';
 decision jsonb:='{"finding_id":"finding","action":"add","candidate_id":null,"topic_path":[],"lens":"feature",
   "entities":[],"category":"Workspace conventions","reasoning":"Saved evidence supports the takeaway."}';
BEGIN
 PERFORM studio.studio_create_substo_location(loc,'Knowledge structure',actor);
 root:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Structure','product',ARRAY['feature'])->>'topicId')::uuid;
 ASSERT NOT has_function_privilege('authenticated','studio.studio_record_owner_knowledge(text,text,text,uuid,uuid,text,jsonb)','execute');
 BEGIN
   PERFORM studio.studio_record_owner_knowledge(loc,'substo','unrelated',request,root,'Design & brand',takeaways);
   RAISE EXCEPTION 'Non-member recorded approved takeaways';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
   PERFORM studio.studio_record_owner_knowledge(loc,'substo',actor,request,gen_random_uuid(),'Design & brand',takeaways);
   RAISE EXCEPTION 'Unrelated subject accepted';
 EXCEPTION WHEN no_data_found THEN NULL; END;
 BEGIN
   PERFORM studio.studio_record_owner_knowledge(loc,'substo',actor,request,root,'Invalid topic',takeaways||'[{"statement":"Missing citations"}]');
   RAISE EXCEPTION 'Invalid citation accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 ASSERT NOT EXISTS(SELECT 1 FROM studio.studio_knowledge_topics WHERE location_id=loc AND payload->>'name'='Invalid topic');

 result:=studio.studio_record_owner_knowledge(loc,'substo',actor,request,root,'Design & brand',takeaways);
 topic:=(result->>'topicId')::uuid;
 insight:=(result#>>'{takeawayIds,0}')::uuid;
 ASSERT studio.studio_record_owner_knowledge(loc,'substo',actor,request,root,'Design & brand',takeaways)=result;
 BEGIN
   PERFORM studio.studio_record_owner_knowledge(loc,'substo',actor,request,root,'Different name',takeaways);
   RAISE EXCEPTION 'Changed retry accepted';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 ASSERT (SELECT payload->>'kind' FROM studio.studio_knowledge_topics WHERE location_id=loc AND id=topic)='aspect';
 ASSERT (SELECT count(*) FROM studio.studio_knowledge_insights WHERE location_id=loc AND topic_id=topic)=1;
 ASSERT (SELECT status='approved' AND lens IS NULL AND payload @> '{"origin":"owner_authored","category":"Interface rules"}'
   FROM studio.studio_knowledge_insights WHERE location_id=loc AND id=insight);
 ASSERT (SELECT count(*) FROM studio.studio_knowledge_evidence WHERE location_id=loc AND insight_id=insight)=2;
 ASSERT EXISTS(SELECT 1 FROM studio.studio_knowledge_reviews WHERE location_id=loc AND insight_id=insight AND payload->>'action'='create');

 PERFORM studio.studio_validate_text_run_result('knowledge_extract',jsonb_build_object('decisions',jsonb_build_array(decision)),snapshot);
 PERFORM studio.studio_validate_text_run_result('knowledge_extract',jsonb_build_object('decisions',jsonb_build_array(decision-'category')),snapshot);
 BEGIN
   PERFORM studio.studio_validate_text_run_result('knowledge_extract',jsonb_build_object('decisions',
     jsonb_build_array(decision||jsonb_build_object('category',repeat('a',49)))),snapshot);
   RAISE EXCEPTION 'Oversized category accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

 SELECT source_id INTO STRICT source FROM studio.studio_knowledge_insights WHERE location_id=loc AND id=insight;
 INSERT INTO studio.studio_knowledge_updates(location_id,subject_id,topic_id,action,proposed_statement,proposed_lens,
   proposed_category,evidence_refs,reasoning,authority,idempotency_key)
 VALUES(loc,root,topic,'add','Keep the reading viewport quiet.','feature','Workspace conventions',
   jsonb_build_array(jsonb_build_object('sourceId',source,'authority','internal','citation',jsonb_build_object('quote','No idle telemetry.'))),
   'Owner policy','internal','structure-test') RETURNING id INTO update_id;
 result:=studio.studio_apply_knowledge_update(loc,'substo',actor,gen_random_uuid(),update_id,'owner','{}');
 ASSERT (SELECT payload->>'category' FROM studio.studio_knowledge_insights
   WHERE location_id=loc AND id=(result->>'newInsightId')::uuid)='Workspace conventions';
END $$;
