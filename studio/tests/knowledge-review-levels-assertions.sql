BEGIN;
DO $$
DECLARE
 loc text:='review-levels'; foreign_loc text:='foreign-review-levels'; owner_id text:='review-owner';
 subject uuid; topic uuid; source uuid; excerpt uuid; foreign_topic uuid; foreign_takeaway uuid;
 t1 uuid; t2 uuid; u1 uuid; u2 uuid; first_evidence uuid; second_evidence uuid; foreign_evidence uuid;
 native_id uuid; native_evidence uuid:=gen_random_uuid(); later_evidence uuid:=gen_random_uuid();
 full1 text:='🌱 Seeds grow. Leaves follow.'; full2 text:='Leaves follow seed growth.';
 refs jsonb; good jsonb; saved jsonb; revised jsonb; wrong jsonb; res jsonb; chain uuid;
BEGIN
 ASSERT studio.studio_valid_reading_levels('{"headline":"h","bullets":["Plain one.","Plain two.","Plain three."]}');
 ASSERT NOT studio.studio_valid_reading_levels('{"headline":"h","bullets":["a\n- 1\n- 2\n- 3\n- 4","b","c"]}');
 ASSERT NOT studio.studio_valid_reading_levels('{"headline":"h\nx","bullets":["a","b","c"]}');
 ASSERT NOT studio.studio_valid_reading_levels('{"headline":"h","bullets":["a\r\n- 1","b","c"]}');
 ASSERT studio.studio_valid_revision_bullet('**Seed growth** — Seeds grow.');
 ASSERT studio.studio_valid_revision_bullet('**Seed growth:** Seeds grow.');
 ASSERT studio.studio_valid_revision_bullet('**Récolte locale:** Les graines poussent.');
 ASSERT NOT studio.studio_valid_revision_bullet('**Seeds:** Seeds grow.');
 ASSERT NOT studio.studio_valid_revision_bullet('**One Two Three Four Five:** Seeds grow.');
 ASSERT NOT studio.studio_valid_revision_bullet('**Seed growth:** Seeds grow. Leaves follow.');
 ASSERT NOT studio.studio_valid_revision_bullet(E'**Seed growth:** Seeds grow.\n- Leaves follow.');
 ASSERT NOT studio.studio_valid_revision_bullet('**Seed growth:** Seeds **grow**.');

 PERFORM studio.studio_create_substo_location(loc,'Review',owner_id);
 PERFORM studio.studio_create_substo_location(foreign_loc,'Other review','other-owner');
 subject:=(studio.studio_create_knowledge_subject(loc,'substo',owner_id,gen_random_uuid(),'Reviews','product',ARRAY['feature'])->>'topicId')::uuid;
 topic:=(studio.studio_create_knowledge_topic(loc,'substo',owner_id,gen_random_uuid(),subject,subject,'Keep')->>'topicId')::uuid;
 foreign_topic:=(studio.studio_create_knowledge_subject(foreign_loc,'substo','other-owner',gen_random_uuid(),'Foreign','product',ARRAY['feature'])->>'topicId')::uuid;
 source:=studio.studio_knowledge_ensure_source(foreign_loc,foreign_topic,'pasted_notes','Foreign notes');
 excerpt:=studio.studio_knowledge_save_excerpt(foreign_loc,foreign_topic,source,'Another claim.','{}','{}');
 INSERT INTO studio.studio_knowledge_insights(location_id,id,source_id,topic_id,status,statement,payload)
 VALUES(foreign_loc,gen_random_uuid(),excerpt,foreign_topic,'approved','Another claim.','{}') RETURNING id INTO foreign_takeaway;
 INSERT INTO studio.studio_knowledge_evidence(location_id,id,insight_id,source_id,payload)
 VALUES(foreign_loc,gen_random_uuid(),foreign_takeaway,excerpt,'{"quote":"Another claim."}') RETURNING id INTO foreign_evidence;

 source:=studio.studio_knowledge_ensure_source(loc,subject,'pasted_notes','Review notes');
 excerpt:=studio.studio_knowledge_save_excerpt(loc,subject,source,'Seeds grow and leaves follow.','{}','{}');
 refs:=jsonb_build_array(jsonb_build_object('sourceId',excerpt,'citation',jsonb_build_object('quote','Seeds grow and leaves follow.'),'authority','internal'));
 good:='{"headline":"Seed growth","bullets":[
   {"text":"**Seed growth:** Seeds grow.","citations":[0]},
   {"text":"**Leaf growth:** Leaves follow.","citations":[0]},
   {"text":"**Growth order:** Leaves follow seeds.","citations":[0]}
 ],"sentenceSpans":[{"start":0,"end":13,"citations":[0]},{"start":14,"end":28,"citations":[0]}]}';
 INSERT INTO studio.studio_knowledge_updates(location_id,subject_id,topic_id,action,proposed_statement,proposed_kind,proposed_lens,
   evidence_refs,status,reasoning,authority,idempotency_key,pilot_change)
 VALUES(loc,subject,topic,'add',full1,'claim','feature',refs,'proposed','why','internal','k1',
   jsonb_build_object('input',jsonb_build_object('operation','insert','text',full1,'levels',good))) RETURNING id INTO u1;
 t1:=(studio.studio_apply_knowledge_update(loc,'substo',owner_id,gen_random_uuid(),u1,'owner')->>'newInsightId')::uuid;
 SELECT id INTO STRICT first_evidence FROM studio.studio_knowledge_evidence WHERE location_id=loc AND insight_id=t1;
 res:=studio.studio_apply_prepared_update_levels(loc,'substo',owner_id,u1,t1);
 ASSERT res->>'outcome'='prepared',res::text;
 chain:=(res->>'chainId')::uuid;
 SELECT levels INTO STRICT saved FROM studio.studio_knowledge_reading_levels
 WHERE location_id=loc AND target_id=t1 AND state='current' AND job_id IS NULL;
 ASSERT saved#>'{bullets,0,citations}'=jsonb_build_array(first_evidence);
 ASSERT saved#>'{sentenceSpans,1}'=jsonb_build_object('start',14,'end',28,'citations',jsonb_build_array(first_evidence));
 ASSERT (SELECT status='applied' AND decision='update' FROM studio.studio_knowledge_cascades WHERE chain_id=chain AND step=2);
 ASSERT (SELECT status<>'applied' FROM studio.studio_knowledge_cascades WHERE chain_id=chain AND step=3);
 ASSERT studio.studio_apply_prepared_update_levels(loc,'substo',owner_id,u1,t1)=res;

 -- Keep an edited proposal through the normal update RPC. Its prepared text and spans no longer match.
 INSERT INTO studio.studio_knowledge_updates(location_id,subject_id,topic_id,action,target_insight_id,target_version,
   proposed_statement,proposed_lens,evidence_refs,status,reasoning,authority,idempotency_key,pilot_change)
 VALUES(loc,subject,topic,'revise',t1,1,full1,'feature',refs,'proposed','why','internal','k2',
   jsonb_build_object('input',jsonb_build_object('operation','revise','text',full1,'levels',good))) RETURNING id INTO u2;
 t2:=(studio.studio_apply_knowledge_update(loc,'substo',owner_id,gen_random_uuid(),u2,'owner',
   jsonb_build_object('statement',full2))->>'newInsightId')::uuid;
 SELECT id INTO STRICT second_evidence FROM studio.studio_knowledge_evidence WHERE location_id=loc AND insight_id=t2;
 res:=studio.studio_apply_prepared_update_levels(loc,'substo',owner_id,u2,t2);
 ASSERT res->>'why'='edited',res::text;
 ASSERT NOT EXISTS(SELECT 1 FROM studio.studio_knowledge_reading_levels
   WHERE location_id=loc AND target_id=t2 AND levels IS NOT NULL);
 ASSERT (SELECT statement=full1 AND status='superseded' FROM studio.studio_knowledge_insights WHERE location_id=loc AND id=t1);
 ASSERT (SELECT levels=saved FROM studio.studio_knowledge_reading_levels WHERE location_id=loc AND target_id=t1);

 -- Exercise the server validator via prepared apply, including foreign IDs in bullets and in spans.
 revised:=jsonb_set(good,'{sentenceSpans}',jsonb_build_array(jsonb_build_object('start',0,'end',char_length(full2),'citations',jsonb_build_array(second_evidence))));
 revised:=jsonb_set(revised,'{bullets,0,citations}',jsonb_build_array(second_evidence));
 revised:=jsonb_set(revised,'{bullets,1,citations}',jsonb_build_array(second_evidence));
 revised:=jsonb_set(revised,'{bullets,2,citations}',jsonb_build_array(second_evidence));
 UPDATE studio.studio_knowledge_updates SET pilot_change=jsonb_build_object('input',jsonb_build_object('text',full2))
 WHERE location_id=loc AND id=u2;
 ASSERT studio.studio_apply_prepared_update_levels(loc,'substo',owner_id,u2,t2)->>'why'='not_written';
 FOR wrong IN SELECT value FROM jsonb_array_elements(jsonb_build_array(
   jsonb_set(revised,'{bullets,0,text}',to_jsonb('**Seeds:** Seeds grow.'::text)),
   jsonb_set(revised,'{bullets,0,citations}',jsonb_build_array(first_evidence)),
   jsonb_set(revised,'{sentenceSpans,0,citations}',jsonb_build_array(foreign_evidence)),
   jsonb_set(revised,'{sentenceSpans,0,end}',to_jsonb(5))
 )) LOOP
   UPDATE studio.studio_knowledge_updates SET pilot_change=jsonb_set(pilot_change,'{input,levels}',wrong) WHERE location_id=loc AND id=u2;
   res:=studio.studio_apply_prepared_update_levels(loc,'substo',owner_id,u2,t2);
   ASSERT res->>'why'='invalid',res::text;
 END LOOP;
 ASSERT NOT EXISTS(SELECT 1 FROM studio.studio_knowledge_reading_levels
   WHERE location_id=loc AND target_id=t2 AND levels IS NOT NULL);

 -- Native revisions require their own evidence even when a UUID exists in an older revision of the same Statement.
 INSERT INTO studio.studio_knowledge_statements(location_id,subject_id,topic_id,status,authority,head_revision)
 VALUES(loc,subject,topic,'approved','internal',1) RETURNING id INTO native_id;
 revised:=studio.studio_validate_revision_reading_levels(full1,good,ARRAY[native_evidence],true,ARRAY[native_evidence]);
 INSERT INTO studio.studio_knowledge_statement_revisions(location_id,statement_id,revision_no,full_text,levels,reason,original_status)
 VALUES(loc,native_id,1,full1,revised,'initial text','approved');
 INSERT INTO studio.studio_knowledge_statement_evidence(location_id,statement_id,revision_no,evidence_id,authority,snapshot)
 VALUES(loc,native_id,1,native_evidence,'internal','{"positionStatus":"unverified"}');
 SET CONSTRAINTS ALL IMMEDIATE;
 SET CONSTRAINTS ALL DEFERRED;
 BEGIN
   INSERT INTO studio.studio_knowledge_statement_revisions(location_id,statement_id,revision_no,full_text,levels,reason,original_status)
   VALUES(loc,native_id,2,full1,revised,'attempt to reuse old citations','approved');
   SET CONSTRAINTS ALL IMMEDIATE;
   RAISE EXCEPTION 'Native revision accepted citations from another revision';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 wrong:=studio.studio_validate_revision_reading_levels(full2,jsonb_set(good,'{sentenceSpans}',
   jsonb_build_array(jsonb_build_object('start',0,'end',char_length(full2),'citations','[0]'::jsonb))),
   ARRAY[later_evidence],true,ARRAY[later_evidence]);
 INSERT INTO studio.studio_knowledge_statement_revisions(location_id,statement_id,revision_no,full_text,levels,reason,original_status)
 VALUES(loc,native_id,2,full2,wrong,'edited text','approved');
 INSERT INTO studio.studio_knowledge_statement_evidence(location_id,statement_id,revision_no,evidence_id,authority)
 VALUES(loc,native_id,2,later_evidence,'internal');
 UPDATE studio.studio_knowledge_statements SET head_revision=2 WHERE location_id=loc AND id=native_id;
 SET CONSTRAINTS ALL IMMEDIATE;
 ASSERT (SELECT full_text=full1 AND levels=revised FROM studio.studio_knowledge_statement_revisions
   WHERE location_id=loc AND statement_id=native_id AND revision_no=1);
 ASSERT (SELECT snapshot->>'positionStatus'='unverified' FROM studio.studio_knowledge_statement_evidence
   WHERE location_id=loc AND statement_id=native_id AND revision_no=1 AND evidence_id=native_evidence);
 ASSERT NOT studio.studio_knowledge_v2_reader_enabled();
END $$;
ROLLBACK;
