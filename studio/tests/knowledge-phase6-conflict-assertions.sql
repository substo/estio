BEGIN;
\ir knowledge-phase6-paste-fixture.sql
CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$ SELECT true $$;
DO $$
DECLARE loc text := 'phase6-facts'; actor text:='phase6-facts-owner'; token text:=repeat('93',32); mac uuid; subject uuid; a uuid; fact uuid; step jsonb; passage text; review_receipt uuid; request uuid:=gen_random_uuid(); evidence uuid[];
 member text:='phase6-facts-member'; member_token text:=repeat('94',32); member_mac uuid; spec jsonb; quality jsonb; first_paste uuid; preview jsonb; empty_subject uuid;
BEGIN
 PERFORM studio.studio_create_substo_location(loc,'Orchard fixture',actor);
 subject:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Orchard','product',ARRAY['feature'])->>'topicId')::uuid;
 INSERT INTO studio.studio_knowledge_agent_locations VALUES(loc);
 mac:=public.test_knowledge_agent_pair(loc,actor,'KBFRESHX',token);
 UPDATE studio.studio_devices SET seen_at=statement_timestamp(),report=report||
    '{"knowledgeAgentVersion":1,"knowledgeProjectAccessVersion":1,"knowledgeProjectTopicVersion":1,"knowledgeProjectOverviewVersion":1,"knowledgeProjectContinuationVersion":1,"knowledgeAgentPasteVersion":2,"deviceAiRouteVersion":1,"knowledgeAgentBudgetVersion":1,
      "knowledgeAgentProviders":["codex"],"handlers":["studio.text_run","studio.knowledge_agent"]}'
 WHERE id=mac;
 a:=(studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,subject,'Permits')->>'topicId')::uuid;
 PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,NULL,'auto');
 passage:='An orchard permit costs six credits.';
 step:=pg_temp.stage(loc,actor,token,subject,a,passage,jsonb_build_object('reads','[]'::jsonb,'changes',jsonb_build_array(
 jsonb_build_object('key','orchard-base','op','add','quote',passage,'text',passage,'base','{}'::jsonb))));
 SELECT id INTO STRICT fact FROM studio.studio_knowledge_statements WHERE location_id=loc AND topic_id=a AND status='approved';
 passage:='The price of an orchard permit is six credits.';
 step:=pg_temp.stage(loc,actor,token,subject,a,passage,jsonb_build_object('reads',jsonb_build_array(fact),'changes',jsonb_build_array(
 jsonb_build_object('key','orchard-confirm','op','confirm','quote',passage,'targets',jsonb_build_array(fact),'base',jsonb_build_object(fact,1)))));
 ASSERT (SELECT head_revision=2 FROM studio.studio_knowledge_statements WHERE location_id=loc AND id=fact);
 ASSERT (SELECT count(*)=2 FROM studio.studio_knowledge_statement_evidence WHERE location_id=loc AND statement_id=fact AND revision_no=2);
 RAISE NOTICE 'Two original sources. Confirm produced revision 2 and two citations.';
 passage:='Our second guide says an orchard permit costs ten credits.';
 step:=pg_temp.stage(loc,actor,token,subject,a,passage,jsonb_build_object('reads',jsonb_build_array(fact),'changes',jsonb_build_array(
 jsonb_build_object('key','orchard-dispute','op','revise','conflict',true,'text',passage,'quote',passage,'targets',jsonb_build_array(fact),'base',jsonb_build_object(fact,2)))));
 ASSERT (SELECT count(*)=1 FROM studio.studio_knowledge_changes WHERE location_id=loc AND status='pending' AND conflict);
 ASSERT (SELECT head_revision=2 FROM studio.studio_knowledge_statements WHERE location_id=loc AND id=fact);
 review_receipt:=pg_temp.receipt(loc,step,'orchard-dispute');
 ASSERT studio.studio_apply_knowledge_update(loc,'substo',actor,request,review_receipt,'owner','{}')->>'outcome'='applied';
 ASSERT studio.studio_apply_knowledge_update(loc,'substo',actor,request,review_receipt,'owner','{}')->>'replayed'='true';
 ASSERT (SELECT head_revision=3 FROM studio.studio_knowledge_statements WHERE location_id=loc AND id=fact);
 evidence:=ARRAY(SELECT evidence_id FROM studio.studio_knowledge_statement_evidence
   WHERE (location_id,statement_id,revision_no)=(loc,fact,2) ORDER BY evidence_id);
 ASSERT studio.studio_undo_knowledge_update(loc,'substo',actor,gen_random_uuid(),review_receipt)->>'outcome'='undone';
 ASSERT (SELECT head_revision=4 FROM studio.studio_knowledge_statements WHERE location_id=loc AND id=fact);
 ASSERT evidence=ARRAY(SELECT evidence_id FROM studio.studio_knowledge_statement_evidence
   WHERE (location_id,statement_id,revision_no)=(loc,fact,4) ORDER BY evidence_id);
 ASSERT (SELECT full_text=passage FROM studio.studio_knowledge_statement_revisions
   WHERE (location_id,statement_id,revision_no)=(loc,fact,3));
 BEGIN
   PERFORM pg_temp.stage(loc,actor,token,subject,a,passage,jsonb_build_object('reads','[]'::jsonb,'changes',jsonb_build_array(
     jsonb_build_object('key','orchard-forged','op','add','quote',passage,'text',passage,'base','{}'::jsonb,
       'extra','{"projectClaim":"current_behavior"}'::jsonb))));
   RAISE EXCEPTION 'Paste accepted a forged project claim';
 EXCEPTION WHEN SQLSTATE 'KA003' THEN NULL;
 END;
 BEGIN
   PERFORM pg_temp.stage(loc,actor,token,subject,a,passage,jsonb_build_object('reads','[]'::jsonb,'changes',jsonb_build_array(
     jsonb_build_object('key','orchard-bad-conflict','op','add','conflict',true,'quote',passage,'text',passage,'base','{}'::jsonb))));
   RAISE EXCEPTION 'Add accepted a conflict flag';
 EXCEPTION WHEN SQLSTATE 'KA004' THEN NULL;
 END;
 INSERT INTO studio.studio_location_members(location_id,location_app,clerk_user_id,role) VALUES(loc,'substo',member,'admin');
 member_mac:=public.test_knowledge_agent_pair(loc,member,'KBFRESHY',member_token);
 UPDATE studio.studio_location_members SET role='member'
 WHERE (location_id,location_app,clerk_user_id)=(loc,'substo',member);
 ASSERT NOT studio.studio_knowledge_is_decision_maker(loc,'substo',member);
 UPDATE studio.studio_devices SET seen_at=statement_timestamp(),report=(SELECT report FROM studio.studio_devices WHERE id=mac)
 WHERE id=member_mac;
 spec:=jsonb_build_object('key','orchard-member','op','revise','text',passage,'quote',passage,
   'targets',jsonb_build_array(fact),'base',jsonb_build_object(fact,4));
 BEGIN
   PERFORM pg_temp.stage(loc,member,member_token,subject,a,passage,jsonb_build_object('reads',jsonb_build_array(fact),
     'changes',jsonb_build_array(spec||'{"extra":{"ownerCorrection":true}}'::jsonb)));
   RAISE EXCEPTION 'A member forged owner authority';
 EXCEPTION WHEN SQLSTATE 'KA003' THEN NULL;
 END;
 step:=pg_temp.stage(loc,member,member_token,subject,a,passage,jsonb_build_object('reads',jsonb_build_array(fact),
   'changes',jsonb_build_array(spec)));
 review_receipt:=pg_temp.receipt(loc,step,'orchard-member');
 ASSERT (SELECT conflict AND status='pending' FROM studio.studio_knowledge_changes WHERE (location_id,idempotency_key)=(loc,review_receipt::text));
 BEGIN
   PERFORM studio.studio_apply_knowledge_update(loc,'substo',member,gen_random_uuid(),review_receipt,'owner','{}');
   RAISE EXCEPTION 'A member without decision-maker authority resolved the dispute';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 ASSERT studio.studio_dismiss_knowledge_update(loc,'substo',actor,gen_random_uuid(),review_receipt)->>'outcome'='dismissed';
 ASSERT (SELECT head_revision=4 FROM studio.studio_knowledge_statements WHERE location_id=loc AND id=fact);

 passage:='An independent grower says the Standard permit costs eight credits.';
 step:=pg_temp.stage(loc,actor,token,subject,a,passage,jsonb_build_object('reads',jsonb_build_array(fact),'changes',jsonb_build_array(
   jsonb_build_object('key','orchard-stale','op','revise','conflict',true,'text',passage,'quote',passage,
     'targets',jsonb_build_array(fact),'base',jsonb_build_object(fact,4)))));
 review_receipt:=pg_temp.receipt(loc,step,'orchard-stale');
 passage:='The orchard authority confirms the rate of six credits.';
 PERFORM pg_temp.stage(loc,actor,token,subject,a,passage,jsonb_build_object('reads',jsonb_build_array(fact),'changes',jsonb_build_array(
   jsonb_build_object('key','orchard-reconfirm','op','confirm','quote',passage,'targets',jsonb_build_array(fact),'base',jsonb_build_object(fact,4)))));
 ASSERT studio.studio_apply_knowledge_update(loc,'substo',actor,gen_random_uuid(),review_receipt,'owner','{}')->>'outcome'='stale';
 ASSERT (SELECT head_revision=5 FROM studio.studio_knowledge_statements WHERE location_id=loc AND id=fact);
 -- Quality controls from the independently replayed conflict and usage fixture.
 quality:=studio.studio_knowledge_subject_quality(loc,'substo',actor,subject);
 ASSERT quality @> '{
   "jobs":{"total":6,"attempted":6,"succeeded":6,"retried":0},
   "usage":{"leases":6,"measured":6,"input":2406,"cached":30,"output":600,"tokens":3006},
   "coverage":{"units":6,"checked":6,"unknownSourceRuns":0},
   "review":{"automatic":3,"autoAdd":1,"autoConfirm":2,"pending":1,"conflicts":1,"humanKept":1,
     "humanEdited":0,"humanSkipped":1,"humanUndone":1,"autoUndone":0,"changes":7},
   "effects":{"effects":5,"statements":1},"citations":{"total":9,"verified":9,"unverified":0},
   "videos":{"total":0,"seconds":null,"matchedSeconds":null,"matchedTokens":null},
   "spending":{"micros":null},"editorialUnits":1
 }',quality::text;
 ASSERT (quality->>'through')::timestamptz-(quality->>'from')::timestamptz=interval '720 hours';
 BEGIN
   PERFORM studio.studio_knowledge_subject_quality(loc,'substo',member,subject);
   RAISE EXCEPTION 'Member read an admin report';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
   PERFORM studio.studio_knowledge_subject_quality(loc,'estio',actor,subject);
   RAISE EXCEPTION 'Cross-app report access succeeded';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
   PERFORM studio.studio_knowledge_subject_quality('different-location','substo',actor,subject);
   RAISE EXCEPTION 'Cross-Location report access succeeded';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 empty_subject:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Other permits','product',ARRAY['feature'])->>'topicId')::uuid;
 quality:=studio.studio_knowledge_subject_quality(loc,'substo',actor,empty_subject);
 ASSERT quality @> '{"jobs":{"total":0},"coverage":{"units":0},"effects":{"effects":0},"usage":{"input":null,"tokens":null},"editorialUnits":0}',quality::text;
 ASSERT studio.studio_knowledge_subject_quality(loc,'substo',actor,gen_random_uuid()) IS NULL;
 -- Promoting a second member does not transfer the owner's observations.
 UPDATE studio.studio_location_members SET role='admin'
   WHERE (location_id,location_app,clerk_user_id)=(loc,'substo',member);
 quality:=studio.studio_knowledge_subject_quality(loc,'substo',member,subject);
 ASSERT quality @> '{"jobs":{"total":6},"editorialUnits":0}',quality::text;
 ASSERT NOT has_function_privilege('authenticated','studio.studio_knowledge_subject_quality(text,text,text,uuid)','EXECUTE');

 -- A retained Statement can carry old paste evidence. Binning the original
 -- removes it from the shared cohort, including citations copied by Confirm.
 SELECT r.submission_id INTO STRICT first_paste FROM studio.studio_knowledge_changes c
 JOIN studio.studio_knowledge_paste_runs r ON (r.location_id,r.version_id)=(c.location_id,c.paste_version_id)
 WHERE c.location_id=loc AND c.kind='add';
 preview:=studio.studio_knowledge_paste_preview(loc,'substo',actor,subject,first_paste);
 ASSERT studio.studio_change_knowledge_paste(loc,'substo',actor,subject,first_paste,'bin',preview->>'stamp',gen_random_uuid(),true)
   ->>'outcome'='ok',preview::text;
 quality:=studio.studio_knowledge_subject_quality(loc,'substo',actor,subject);
 ASSERT quality @> '{"jobs":{"total":5},"review":{"automatic":0},"citations":{"total":0,"verified":0}}',quality::text;
 UPDATE studio.studio_knowledge_topics SET payload=payload||'{"visibility":"private"}' WHERE (location_id,id)=(loc,subject);
 ASSERT studio.studio_knowledge_subject_quality(loc,'substo',actor,subject) IS NULL;
 RAISE NOTICE 'Disputes reached Review. Keep, replay, Undo, stale checks and decision-maker authority passed.';
END $$;
ROLLBACK;
