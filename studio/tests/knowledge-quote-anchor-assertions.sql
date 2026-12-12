-- Exact quote anchors: native persistence, rejection cases, immutability and the legacy re-anchor backfill.
BEGIN;
DO $$
DECLARE
 loc text:='anchor-loc'; foreign_loc text:='anchor-foreign'; owner_id text:='anchor-owner';
 subject uuid; topic uuid; foreign_subject uuid; source uuid; foreign_source uuid;
 body text:='Prix: café ☕ chaud.'||E'\r\n'||'Le café ☕ froid.'; quote text:='café ☕';
 excerpt uuid; changed uuid; foreign_excerpt uuid; unit_hash text; start2 integer; end2 integer; start1 integer;
 full1 text:='🌱 Seeds grow. Leaves follow.'; good jsonb; revised jsonb; native_id uuid; native_evidence uuid:=gen_random_uuid();
 once uuid:=gen_random_uuid(); twice uuid:=gen_random_uuid(); absent uuid:=gen_random_uuid(); no_excerpt uuid:=gen_random_uuid();
 no_quote uuid:=gen_random_uuid(); ins uuid:=gen_random_uuid(); n bigint; rows record; again jsonb; first_run jsonb;
BEGIN
 -- Occurrences count bytes, not code points; CRLF and multibyte text are exact.
 SELECT start_byte,end_byte INTO STRICT start1,end2 FROM studio.studio_knowledge_quote_occurrences(body,quote) WHERE occurrence=1;
 SELECT start_byte,end_byte INTO STRICT start2,end2 FROM studio.studio_knowledge_quote_occurrences(body,quote) WHERE occurrence=2;
 ASSERT start1=6 AND start2=27 AND end2-start2=octet_length(convert_to(quote,'UTF8')) AND end2-start2=9,(start1||' '||start2||' '||end2);
 ASSERT (SELECT count(*) FROM studio.studio_knowledge_quote_occurrences('aaa','aa'))=2,'overlapping matches are counted';
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_quote_occurrences(body,''));

 PERFORM studio.studio_create_substo_location(loc,'Anchors',owner_id);
 PERFORM studio.studio_create_substo_location(foreign_loc,'Foreign anchors','anchor-other');
 subject:=(studio.studio_create_knowledge_subject(loc,'substo',owner_id,gen_random_uuid(),'Anchors','product',ARRAY['feature'])->>'topicId')::uuid;
 topic:=(studio.studio_create_knowledge_topic(loc,'substo',owner_id,gen_random_uuid(),subject,subject,'Quotes')->>'topicId')::uuid;
 foreign_subject:=(studio.studio_create_knowledge_subject(foreign_loc,'substo','anchor-other',gen_random_uuid(),'Foreign','product',ARRAY['feature'])->>'topicId')::uuid;
 source:=studio.studio_knowledge_ensure_source(loc,subject,'pasted_notes','Anchor notes');
 foreign_source:=studio.studio_knowledge_ensure_source(foreign_loc,foreign_subject,'pasted_notes','Foreign notes');
 excerpt:=studio.studio_knowledge_save_excerpt(loc,subject,source,body,'{}','{}');
 foreign_excerpt:=studio.studio_knowledge_save_excerpt(foreign_loc,foreign_subject,foreign_source,body,'{}','{}');
 unit_hash:=encode(sha256(convert_to(body,'UTF8')),'hex');

 -- Legacy citations: copy them, then re-anchor by exact match in each saved excerpt.
 INSERT INTO studio.studio_knowledge_insights(location_id,id,source_id,topic_id,status,statement,payload,version,valid_from)
 VALUES(loc,ins,excerpt,topic,'approved','Café is served hot and cold.','{}',1,clock_timestamp());
 INSERT INTO studio.studio_knowledge_evidence(location_id,id,insight_id,source_id,excerpt_id,payload) VALUES
  (loc,once,ins,excerpt,excerpt,'{"quote":"froid"}'),
  (loc,twice,ins,excerpt,excerpt,jsonb_build_object('quote',quote)),
  (loc,absent,ins,excerpt,excerpt,'{"quote":"glacé"}'),
  (loc,no_excerpt,ins,excerpt,NULL,'{"quote":"froid"}'),
  (loc,no_quote,ins,excerpt,excerpt,'{}');
 SET CONSTRAINTS ALL DEFERRED;
 PERFORM studio.studio_knowledge_copy_baseline();
 SET CONSTRAINTS ALL IMMEDIATE;
 ASSERT (SELECT unit_kind='excerpt' AND status='verified' AND NOT native_position_verified
   AND studio.studio_knowledge_reopen_quote_anchor(location_id,statement_id,revision_no,evidence_id)='froid'
   FROM studio.studio_knowledge_quote_anchors WHERE location_id=loc AND evidence_id=once);
 ASSERT (SELECT reason FROM studio.studio_knowledge_quote_anchors WHERE location_id=loc AND evidence_id=twice)='quote occurs more than once in saved source text';
 ASSERT (SELECT reason FROM studio.studio_knowledge_quote_anchors WHERE location_id=loc AND evidence_id=absent)='quote not found in saved source text';
 -- The citation writer resolves a missing excerpt from the cited source, so this one anchors like the first.
 ASSERT (SELECT status='verified' FROM studio.studio_knowledge_quote_anchors WHERE location_id=loc AND evidence_id=no_excerpt);
 ASSERT (SELECT reason FROM studio.studio_knowledge_quote_anchors WHERE location_id=loc AND evidence_id=no_quote)='no saved quote';
 ASSERT (SELECT count(*) FROM studio.studio_knowledge_quote_anchors a JOIN studio.studio_knowledge_statement_evidence e USING (location_id,statement_id,revision_no,evidence_id)
   WHERE e.legacy_evidence_id IS NOT NULL)=(SELECT count(*) FROM studio.studio_knowledge_statement_evidence WHERE legacy_evidence_id IS NOT NULL),
   'every copied citation has one anchor row';
 -- A repeat adds nothing. The copy needs a database with no native Statements, so this runs first.
 SELECT count(*) INTO n FROM studio.studio_knowledge_quote_anchors;
 PERFORM studio.studio_knowledge_copy_baseline();
 PERFORM studio.studio_knowledge_anchor_legacy_quotes();
 ASSERT (SELECT count(*) FROM studio.studio_knowledge_quote_anchors)=n,'the backfill repeats without change';
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_baseline_differences() WHERE differences<>0);

 -- Native revision with its own evidence (the 1.2 shape), citing the saved excerpt.
 good:='{"headline":"Seed growth","bullets":[
   {"text":"**Seed growth:** Seeds grow.","citations":[0]},
   {"text":"**Leaf growth:** Leaves follow.","citations":[0]},
   {"text":"**Growth order:** Leaves follow seeds.","citations":[0]}
 ],"sentenceSpans":[{"start":0,"end":13,"citations":[0]},{"start":14,"end":28,"citations":[0]}]}';
 SET CONSTRAINTS ALL DEFERRED;
 INSERT INTO studio.studio_knowledge_statements(location_id,subject_id,topic_id,status,authority,head_revision)
 VALUES(loc,subject,topic,'approved','internal',1) RETURNING id INTO native_id;
 revised:=studio.studio_validate_revision_reading_levels(full1,good,ARRAY[native_evidence],true,ARRAY[native_evidence]);
 INSERT INTO studio.studio_knowledge_statement_revisions(location_id,statement_id,revision_no,full_text,levels,reason,original_status)
 VALUES(loc,native_id,1,full1,revised,'initial text','approved');
 INSERT INTO studio.studio_knowledge_statement_evidence(location_id,statement_id,revision_no,evidence_id,excerpt_id,source_id,payload,authority)
 VALUES(loc,native_id,1,native_evidence,excerpt,excerpt,jsonb_build_object('quote',quote),'internal');
 SET CONSTRAINTS ALL IMMEDIATE;

 -- Rejections: shifted range, invented quote, wrong unit, wrong version, outside range, foreign Location.
 BEGIN PERFORM studio.studio_knowledge_record_quote_anchor(loc,native_id,1,native_evidence,excerpt,unit_hash,start2+1,end2+1,quote);
   RAISE EXCEPTION 'shifted range accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN PERFORM studio.studio_knowledge_record_quote_anchor(loc,native_id,1,native_evidence,excerpt,unit_hash,start2,end2-1,quote);
   RAISE EXCEPTION 'short range accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN PERFORM studio.studio_knowledge_record_quote_anchor(loc,native_id,1,native_evidence,excerpt,unit_hash,start2,end2,'café ☕ invented');
   RAISE EXCEPTION 'invented quote accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN PERFORM studio.studio_knowledge_record_quote_anchor(loc,native_id,1,native_evidence,gen_random_uuid(),unit_hash,start2,end2,quote);
   RAISE EXCEPTION 'wrong unit accepted'; EXCEPTION WHEN foreign_key_violation OR check_violation THEN NULL; END;
 BEGIN PERFORM studio.studio_knowledge_record_quote_anchor(loc,native_id,1,native_evidence,excerpt,repeat('0',64),start2,end2,quote);
   RAISE EXCEPTION 'wrong version accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN PERFORM studio.studio_knowledge_record_quote_anchor(loc,native_id,1,native_evidence,excerpt,unit_hash,start2,octet_length(convert_to(body,'UTF8'))+5,quote);
   RAISE EXCEPTION 'range past the end accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN PERFORM studio.studio_knowledge_record_quote_anchor(loc,native_id,1,native_evidence,foreign_excerpt,unit_hash,start2,end2,quote);
   RAISE EXCEPTION 'foreign Location unit accepted'; EXCEPTION WHEN foreign_key_violation OR check_violation THEN NULL; END;
 BEGIN PERFORM studio.studio_knowledge_record_quote_anchor(foreign_loc,native_id,1,native_evidence,foreign_excerpt,unit_hash,start2,end2,quote);
   RAISE EXCEPTION 'foreign Location evidence accepted'; EXCEPTION WHEN foreign_key_violation OR check_violation THEN NULL; END;
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_quote_anchors WHERE evidence_id=native_evidence);

 -- Accept the multibyte quote at its SECOND occurrence.
 PERFORM studio.studio_knowledge_record_quote_anchor(loc,native_id,1,native_evidence,excerpt,unit_hash,start2,end2,quote);
 ASSERT studio.studio_knowledge_reopen_quote_anchor(loc,native_id,1,native_evidence)=quote;
 ASSERT (SELECT start_byte=start2 AND end_byte=end2 AND NOT native_position_verified AND status='verified'
   FROM studio.studio_knowledge_quote_anchors WHERE location_id=loc AND evidence_id=native_evidence);
 ASSERT studio.studio_knowledge_reopen_quote_anchor(foreign_loc,native_id,1,native_evidence) IS NULL;
 -- An anchor is permanent history.
 BEGIN UPDATE studio.studio_knowledge_quote_anchors SET end_byte=end_byte+1; RAISE EXCEPTION 'anchor updated';
   EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
 BEGIN DELETE FROM studio.studio_knowledge_quote_anchors; RAISE EXCEPTION 'anchor deleted';
   EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
 -- The saved source changes upstream: the new edition is a new unit, and the saved quote still reopens.
 changed:=studio.studio_knowledge_save_excerpt(loc,subject,source,replace(body,'froid','tiède'),'{}','{}');
 ASSERT changed<>excerpt;
 ASSERT studio.studio_knowledge_check_quote_anchor(loc,changed,unit_hash,start2,end2,quote)='source version differs';
 ASSERT studio.studio_knowledge_reopen_quote_anchor(loc,native_id,1,native_evidence)=quote;
 ASSERT studio.studio_knowledge_check_quote_anchor(loc,excerpt,unit_hash,start2,end2,quote) IS NULL;

 ASSERT NOT has_function_privilege('service_role','studio.studio_knowledge_anchor_legacy_quotes()','EXECUTE');
 ASSERT NOT has_function_privilege('service_role','studio.studio_knowledge_record_quote_anchor(text,uuid,bigint,uuid,uuid,text,integer,integer,text)','EXECUTE');
 ASSERT NOT has_table_privilege('service_role','studio.studio_knowledge_quote_anchors','SELECT');
END $$;
ROLLBACK;
