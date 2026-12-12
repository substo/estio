\if :{?knowledge_v2_baseline}
BEGIN;

CREATE TEMP TABLE reader_parity (
  scenario text NOT NULL,
  location_id text NOT NULL,
  subject_id uuid NOT NULL,
  tool text NOT NULL,
  input jsonb NOT NULL,
  audience text NOT NULL,
  expected_state text,
  expected jsonb
);
GRANT SELECT, UPDATE ON reader_parity TO service_role;

DO $$
DECLARE
 loc text:='reader-parity'; foreign_loc text:='reader-parity-other'; actor text:='reader-parity-owner';
 subject uuid; topic uuid; sibling uuid; foreign_subject uuid;
 library uuid:=gen_random_uuid(); archived_library uuid:=gen_random_uuid(); excerpt uuid; archive_excerpt uuid;
 foreign_library uuid:=gen_random_uuid(); leaf uuid; first_page jsonb;
 current_id uuid:=gen_random_uuid(); previous_id uuid:=gen_random_uuid(); pending_id uuid:=gen_random_uuid();
 rejected_id uuid:=gen_random_uuid(); unplaced_id uuid:=gen_random_uuid();
 quote_id uuid:=gen_random_uuid(); pending_quote_id uuid:=gen_random_uuid(); archive_quote_id uuid:=gen_random_uuid();
 extraction_unit jsonb:='[{"id":"u","unitIndex":0,"text":"é x é","startChar":40,"evidenceType":"speech","startSeconds":5,"endSeconds":7}]';
 extraction_citation jsonb:='{"unit_id":"u","unit_index":0,"quote":"é","unit_char_start":4,"unit_char_end":5,"char_start":44,"char_end":45,"evidence_type":"speech","start_sec":5,"end_sec":7}';
 quote jsonb:='{"quote":"Frost alert example.","start_sec":12,"end_sec":20,"source_version":1}';
 levels jsonb:='{"headline":"Frost alerts","bullets":["**Past threshold** The alert ran at four degrees.","**Current threshold** The alert runs at two degrees.","**Saved footage** The recording contains an example."]}';
BEGIN
 ASSERT NOT studio.studio_knowledge_v2_reader_enabled();
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_statements);
 PERFORM studio.studio_create_substo_location(loc,'Reader parity',actor);
 PERFORM studio.studio_create_substo_location(foreign_loc,'Other parity',actor);
 subject:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Orchard parity','product',ARRAY['feature'])->>'topicId')::uuid;
 sibling:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Other orchard','product',ARRAY['feature'])->>'topicId')::uuid;
 topic:=(studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,subject,'Frost alert threshold')->>'topicId')::uuid;
 foreign_subject:=(studio.studio_create_knowledge_subject(foreign_loc,'substo',actor,gen_random_uuid(),'Foreign orchard','product',ARRAY['feature'])->>'topicId')::uuid;
 leaf:=(studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,topic,'Secondary alerts')->>'topicId')::uuid;
 INSERT INTO studio.studio_knowledge_briefs(location_id,topic_id,headline,summary,brief)
 VALUES (loc,topic,'Orchard alerts','Summary','Topic overview remains a brief.');
 INSERT INTO studio.studio_records(location_id,id,kind,title,payload)
 VALUES (loc,library,'reference','Saved orchard video','{}'),
   (loc,archived_library,'reference','Archived orchard video','{"archived":true}'),
   (foreign_loc,foreign_library,'reference','Foreign saved source','{}');
 excerpt:=studio.studio_knowledge_library_excerpt(loc,subject,library,quote);
 archive_excerpt:=studio.studio_knowledge_library_excerpt(loc,subject,archived_library,'{"quote":"Archived footage."}');
 INSERT INTO studio.studio_knowledge_insights
   (location_id,id,topic_id,source_id,status,statement,payload,version,valid_from)
 VALUES
   (loc,current_id,topic,library,'approved','Frost alerts now run at two degrees.','{}',8,'2026-02-01 UTC'),
   (loc,previous_id,topic,library,'superseded','Frost alerts ran at four degrees.','{}',7,'2026-01-01 UTC'),
   (loc,pending_id,topic,library,'pending','A pending frost alert threshold.','{}',2,NULL),
   (loc,rejected_id,topic,library,'rejected','A rejected frost alert threshold.','{}',1,NULL),
   (loc,unplaced_id,NULL,library,'pending','An unplaced frost alert threshold.','{}',1,NULL),
   (loc,gen_random_uuid(),leaf,library,'approved','Frost alerts can be paused.','{}',1,'2026-03-01 UTC'),
   (foreign_loc,previous_id,foreign_subject,foreign_library,'approved','Foreign notes.','{}',1,'2026-02-01 UTC');
 UPDATE studio.studio_knowledge_insights SET superseded_by=current_id WHERE location_id=loc AND id=previous_id;
 INSERT INTO studio.studio_knowledge_reading_levels(location_id,target_kind,target_id,levels,state)
 VALUES (loc,'takeaway',previous_id,levels,'current'),(loc,'topic',topic,levels,'current');
 INSERT INTO studio.studio_knowledge_evidence(location_id,id,insight_id,source_id,excerpt_id,payload)
 VALUES (loc,quote_id,previous_id,library,excerpt,quote), (loc,pending_quote_id,pending_id,library,excerpt,quote),
   (loc,archive_quote_id,current_id,archived_library,archive_excerpt,'{"quote":"Archived footage."}'),
   (loc,gen_random_uuid(),unplaced_id,library,NULL,'{}'),
   (foreign_loc,quote_id,previous_id,foreign_library,NULL,'{"quote":"Foreign quote."}');

 ASSERT studio.studio_knowledge_baseline_anchor(extraction_citation,extraction_unit) @> '{"startByte":5,"endByte":7}';
 ASSERT studio.studio_knowledge_baseline_anchor(extraction_citation||'{"unit_char_start":3}',extraction_unit) IS NULL;
 ASSERT studio.studio_knowledge_baseline_anchor(extraction_citation||'{"end_sec":9}',extraction_unit) IS NULL;

 PERFORM studio.studio_knowledge_copy_baseline();
 PERFORM studio.studio_knowledge_copy_baseline();
 SET CONSTRAINTS ALL IMMEDIATE;
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_baseline_differences() WHERE differences<>0);
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_statements WHERE location_id=loc AND id=topic);
 ASSERT (SELECT evidence_id=legacy_evidence_id AND source_id=library AND excerpt_id=excerpt AND excerpt_id<>source_id
   AND snapshot->>'positionStatus'='unverified' AND snapshot#>>'{position,startSec}'='12'
   AND snapshot->'sourceVersion'='1'::jsonb AND snapshot->'quote'=quote->'quote'
   FROM studio.studio_knowledge_statement_evidence WHERE location_id=loc AND evidence_id=quote_id);
 BEGIN
   UPDATE studio.studio_knowledge_statements SET lens='conflicting' WHERE location_id=loc AND id=current_id;
   PERFORM studio.studio_knowledge_copy_baseline();
   RAISE EXCEPTION 'Conflicting copy accepted';
 EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;

 first_page:=studio.studio_knowledge_read(loc,subject,'search_knowledge','{"query":"frost","limit":1}');
 ASSERT first_page->>'nextCursor' IS NOT NULL;

 INSERT INTO reader_parity(scenario,location_id,subject_id,tool,input,audience,expected_state)
 SELECT c.scenario,c.loc,c.subject,c.tool,c.input,a.audience,c.state
 FROM (VALUES
   ('outline',loc,subject,'list_outline','{}'::jsonb,NULL),
   ('current search',loc,subject,'search_knowledge','{"query":"frost","limit":1}',NULL),
   ('search continuation',loc,subject,'search_knowledge',jsonb_build_object('query','frost','limit',1,'cursor',first_page->'nextCursor'),NULL),
   ('historical search',loc,subject,'search_knowledge','{"query":"frost","asOf":"2026-01-15"}',NULL),
   ('topic brief',loc,subject,'read_section',jsonb_build_object('id',topic),NULL),
   ('topic bullets',loc,subject,'read_section',jsonb_build_object('id',topic,'level','bullets'),NULL),
   ('current',loc,subject,'read_section',jsonb_build_object('id',current_id),NULL),
   ('current wrong revision',loc,subject,'read_section',jsonb_build_object('id',current_id,'revision',7),'KA002'),
   ('superseded headline',loc,subject,'read_section',jsonb_build_object('id',previous_id,'revision',7,'level','headline'),NULL),
   ('superseded full text',loc,subject,'read_section',jsonb_build_object('id',previous_id,'revision',7),NULL),
   ('superseded without revision',loc,subject,'read_section',jsonb_build_object('id',previous_id),'KA001'),
   ('pending',loc,subject,'read_section',jsonb_build_object('id',pending_id),'KA001'),
   ('rejected',loc,subject,'read_section',jsonb_build_object('id',rejected_id),'KA001'),
   ('unplaced',loc,subject,'read_section',jsonb_build_object('id',unplaced_id),'KA001'),
   ('saved Library citation',loc,subject,'read_source_chunk',jsonb_build_object('sourceRevisionId',quote_id),NULL),
   ('pending citation',loc,subject,'read_source_chunk',jsonb_build_object('sourceRevisionId',pending_quote_id),'KA001'),
   ('archived citation',loc,subject,'read_source_chunk',jsonb_build_object('sourceRevisionId',archive_quote_id),'KA001'),
   ('other subject citation',loc,sibling,'read_source_chunk',jsonb_build_object('sourceRevisionId',quote_id),'KA001'),
   ('same citation key in other Location',foreign_loc,foreign_subject,'read_source_chunk',jsonb_build_object('sourceRevisionId',quote_id),NULL),
   ('other Location citation',foreign_loc,foreign_subject,'read_source_chunk',jsonb_build_object('sourceRevisionId',archive_quote_id),'KA001'),
   ('other Location section',foreign_loc,foreign_subject,'read_section',jsonb_build_object('id',current_id),'KA001'),
   ('other Location subject',foreign_loc,subject,'list_outline','{}','KA001'),
   ('other subject section',loc,sibling,'read_section',jsonb_build_object('id',current_id),'KA001'),
   ('write tool',loc,subject,'propose_change','{}','KA004')
 ) c(scenario,loc,subject,tool,input,state)
 CROSS JOIN (VALUES ('owner'),('public')) a(audience);
 UPDATE reader_parity SET expected_state='KA001' WHERE audience='public' AND tool='read_source_chunk';

 BEGIN
   -- A revision-only excerpt must survive retention. Unused excerpts still expire.
   excerpt:=studio.studio_knowledge_save_excerpt(loc,subject,
     studio.studio_knowledge_ensure_source(loc,subject,'pasted_notes','Reader notes'),'Revision-only evidence');
   INSERT INTO studio.studio_knowledge_statement_evidence(location_id,statement_id,revision_no,source_id,excerpt_id,authority)
   VALUES (loc,current_id,8,excerpt,excerpt,'internal');
   PERFORM studio.studio_knowledge_save_excerpt(loc,subject,
     studio.studio_knowledge_ensure_source(loc,subject,'pasted_notes','Reader notes'),'Unused evidence');
   ASSERT studio.studio_knowledge_prune_excerpts(loc,'0 seconds')=1;
   ASSERT EXISTS (SELECT 1 FROM studio.studio_knowledge_excerpts WHERE location_id=loc AND id=excerpt);
   RAISE SQLSTATE 'KVT01';
 EXCEPTION WHEN SQLSTATE 'KVT01' THEN NULL;
 END;
END $$;

DO $$
BEGIN
 ASSERT NOT has_function_privilege('authenticated','studio.studio_knowledge_read(text,uuid,text,jsonb,text)','EXECUTE');
 ASSERT NOT has_function_privilege('anon','studio.studio_knowledge_read(text,uuid,text,jsonb,text)','EXECUTE');
 ASSERT NOT has_function_privilege('service_role','studio.studio_knowledge_read_v2(text,uuid,text,jsonb)','EXECUTE');
 ASSERT NOT has_function_privilege('service_role','studio.studio_knowledge_copy_baseline()','EXECUTE');
END $$;

CREATE FUNCTION pg_temp.capture_reader_parity() RETURNS void LANGUAGE plpgsql AS $$
DECLARE c record; actual jsonb; actual_state text;
BEGIN
 FOR c IN SELECT * FROM reader_parity LOOP
   actual:=NULL;
   actual_state:=NULL;
   BEGIN
     actual:=studio.studio_knowledge_read(c.location_id,c.subject_id,c.tool,c.input,c.audience);
   EXCEPTION WHEN SQLSTATE 'KA001' OR SQLSTATE 'KA002' OR SQLSTATE 'KA004' THEN actual_state:=SQLSTATE;
   END;
   ASSERT actual_state IS NOT DISTINCT FROM c.expected_state, c.scenario || ' returned a different SQLSTATE';
   IF c.audience='public' AND actual IS NOT NULL THEN
     ASSERT NOT actual ? 'evidenceRefs' AND NOT EXISTS (
       SELECT 1 FROM jsonb_array_elements(coalesce(actual->'items','[]')) i WHERE i ? 'evidenceRefs'
     ), c.scenario || ' leaked evidence references';
   END IF;
   UPDATE reader_parity SET expected=actual WHERE scenario=c.scenario AND audience=c.audience;
 END LOOP;
END $$;

SET LOCAL ROLE service_role;
SELECT pg_temp.capture_reader_parity();
DO $$
BEGIN
 ASSERT (SELECT expected->>'text'='Topic overview remains a brief.' FROM reader_parity WHERE scenario='topic brief' AND audience='owner');
 ASSERT (SELECT expected->>'text'='Frost alerts ran at four degrees.' FROM reader_parity WHERE scenario='superseded full text' AND audience='owner');
 ASSERT (SELECT expected->>'text'='Frost alert example.' AND expected#>>'{metadata,title}'='Saved orchard video'
   FROM reader_parity WHERE scenario='saved Library citation' AND audience='owner');
 ASSERT (SELECT expected->>'text'='Foreign quote.' FROM reader_parity
   WHERE scenario='same citation key in other Location' AND audience='owner');
 ASSERT (SELECT expected#>'{items,0,evidenceRefs}' IS NOT NULL FROM reader_parity WHERE scenario='current search' AND audience='owner');
END $$;
RESET ROLE;

CREATE TEMP TABLE legacy_reader_parity AS SELECT * FROM reader_parity;
CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$ SELECT true $$;
SET LOCAL ROLE service_role;
SELECT pg_temp.capture_reader_parity();
RESET ROLE;

DO $$
BEGIN
 ASSERT NOT EXISTS (TABLE reader_parity EXCEPT TABLE legacy_reader_parity);
 ASSERT NOT EXISTS (TABLE legacy_reader_parity EXCEPT TABLE reader_parity);
 -- The v2 citation keeps its saved title when the Library item's display title changes.
 UPDATE studio.studio_records SET title='A revised Library title' WHERE title='Saved orchard video';
 ASSERT (SELECT studio.studio_knowledge_read(location_id,subject_id,tool,input,audience)#>>'{metadata,title}'='Saved orchard video'
   FROM reader_parity WHERE scenario='saved Library citation' AND audience='owner');
END $$;

ROLLBACK;
DO $$
BEGIN
 ASSERT NOT studio.studio_knowledge_v2_reader_enabled();
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_statements);
END $$;

\else
DO $$
DECLARE loc text:='shared-reader'; owner_id text:='reader-owner'; subject uuid; topic uuid; t1 uuid; res jsonb; ctx jsonb;
BEGIN
 PERFORM studio.studio_create_substo_location(loc,'Reader',owner_id);
 subject:=(studio.studio_create_knowledge_subject(loc,'substo',owner_id,gen_random_uuid(),'Orchard','product',ARRAY['feature'])->>'topicId')::uuid;
 topic:=(studio.studio_create_knowledge_topic(loc,'substo',owner_id,gen_random_uuid(),subject,subject,'Frost alerts')->>'topicId')::uuid;
 t1:=studio.studio_record_learn_takeaway(loc,topic,'substo',owner_id,'Frost alerts are sent at 2 degrees by default.','{}','feature');
 res:=studio.studio_knowledge_read(loc,subject,'list_outline','{}');
 ASSERT (res->>'topicCount')::int>=2 AND (res->>'approvedCount')::int=1,res::text;
 res:=studio.studio_knowledge_read(loc,subject,'search_knowledge','{"query":"frost alerts"}');
 ASSERT res#>>'{items,0,id}'=t1::text,res::text;
 res:=studio.studio_knowledge_read(loc,subject,'search_knowledge','{"query":"What notifications warn about frost on the farm?"}');
 ASSERT res#>>'{items,0,id}'=t1::text,res::text;
 res:=studio.studio_knowledge_read(loc,subject,'search_knowledge','{"query":"zebra unrelated words"}');
 ASSERT jsonb_array_length(res->'items')=0,res::text;
 res:=studio.studio_knowledge_read(loc,subject,'read_section',jsonb_build_object('id',t1),'public');
 ASSERT res->>'text' LIKE 'Frost alerts%' AND NOT res ? 'evidenceRefs' AND res->>'revision' IS NOT NULL,res::text;
 res:=studio.studio_knowledge_read(loc,subject,'read_section',jsonb_build_object('id',t1),'owner');
 ASSERT res ? 'evidenceRefs',res::text;
 BEGIN PERFORM studio.studio_knowledge_read(loc,subject,'read_source_chunk',jsonb_build_object('sourceRevisionId',gen_random_uuid()),'public');
   RAISE EXCEPTION 'Public audience read source text'; EXCEPTION WHEN SQLSTATE 'KA001' THEN NULL; END;
 BEGIN PERFORM studio.studio_knowledge_read(loc,gen_random_uuid(),'list_outline','{}');
   RAISE EXCEPTION 'Foreign subject was readable'; EXCEPTION WHEN SQLSTATE 'KA001' THEN NULL; END;
 BEGIN PERFORM studio.studio_knowledge_read(loc,subject,'propose_change','{}');
   RAISE EXCEPTION 'A write tool was reachable'; EXCEPTION WHEN SQLSTATE 'KA004' THEN NULL; END;
 ASSERT studio.studio_our_business_context(loc) IS NULL;
END $$;
\endif
