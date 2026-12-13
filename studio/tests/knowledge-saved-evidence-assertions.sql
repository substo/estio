-- Saved evidence (2.7a): snapshots, the scoped resolver, upstream change, a removed original and denied access.
BEGIN;
DO $$
DECLARE
 loc text:='evid-loc'; foreign_loc text:='evid-foreign'; owner_id text:='evid-owner'; stranger text:='evid-stranger';
 subject uuid; topic uuid; foreign_subject uuid; source uuid; foreign_source uuid;
 body text:='Prix: café ☕ chaud.'||E'\r\n'||'Le café ☕ froid.'; quote text:='café ☕';
 excerpt uuid; changed uuid; foreign_excerpt uuid; unit_hash text; start2 integer; end2 integer;
 full1 text:='🌱 Seeds grow. Leaves follow.'; full2 text:='🌱 Seeds grow quickly. Leaves follow.'; good jsonb; lv1 jsonb; lv2 jsonb;
 native_id uuid; ev1 uuid:=gen_random_uuid(); ev2 uuid:=gen_random_uuid();
 rec record; legacy_seen integer:=0; legacy_ok integer:=0; r jsonb; n bigint; legacy_total bigint; native_total bigint; before_count bigint;
BEGIN
 PERFORM studio.studio_create_substo_location(loc,'Evidence',owner_id);
 PERFORM studio.studio_create_substo_location(foreign_loc,'Foreign evidence','evid-other');
 subject:=(studio.studio_create_knowledge_subject(loc,'substo',owner_id,gen_random_uuid(),'Evidence','product',ARRAY['feature'])->>'topicId')::uuid;
 topic:=(studio.studio_create_knowledge_topic(loc,'substo',owner_id,gen_random_uuid(),subject,subject,'Quotes')->>'topicId')::uuid;
 foreign_subject:=(studio.studio_create_knowledge_subject(foreign_loc,'substo','evid-other',gen_random_uuid(),'Foreign','product',ARRAY['feature'])->>'topicId')::uuid;
 source:=studio.studio_knowledge_ensure_source(loc,subject,'pasted_notes','Café notes');
 foreign_source:=studio.studio_knowledge_ensure_source(foreign_loc,foreign_subject,'pasted_notes','Foreign notes');
 excerpt:=studio.studio_knowledge_save_excerpt(loc,subject,source,body,'{"path":"notes.md","line_start":2}','{}');
 foreign_excerpt:=studio.studio_knowledge_save_excerpt(foreign_loc,foreign_subject,foreign_source,body,'{}','{}');
 unit_hash:=encode(sha256(convert_to(body,'UTF8')),'hex');
 SELECT start_byte,end_byte INTO STRICT start2,end2 FROM studio.studio_knowledge_quote_occurrences(body,quote) WHERE occurrence=2;

 -- Native revisions 1 and 2, each with its own evidence. Revision 1 cites the SECOND occurrence of a multibyte quote.
 good:='{"headline":"Seed growth","bullets":[
   {"text":"**Seed growth:** Seeds grow.","citations":[0]},
   {"text":"**Leaf growth:** Leaves follow.","citations":[0]},
   {"text":"**Growth order:** Leaves follow seeds.","citations":[0]}
 ],"sentenceSpans":[{"start":0,"end":13,"citations":[0]},{"start":14,"end":28,"citations":[0]}]}';
 SET CONSTRAINTS ALL DEFERRED;
 INSERT INTO studio.studio_knowledge_statements(location_id,subject_id,topic_id,status,authority,head_revision)
 VALUES(loc,subject,topic,'approved','internal',1) RETURNING id INTO native_id;
 lv1:=studio.studio_validate_revision_reading_levels(full1,good,ARRAY[ev1],true,ARRAY[ev1]);
 INSERT INTO studio.studio_knowledge_statement_revisions(location_id,statement_id,revision_no,full_text,levels,reason,original_status)
 VALUES(loc,native_id,1,full1,lv1,'initial text','approved');
 INSERT INTO studio.studio_knowledge_statement_evidence(location_id,statement_id,revision_no,evidence_id,excerpt_id,source_id,payload,authority,relation)
 VALUES(loc,native_id,1,ev1,excerpt,excerpt,jsonb_build_object('quote',quote),'internal','supports');
 PERFORM studio.studio_knowledge_record_quote_anchor(loc,native_id,1,ev1,excerpt,unit_hash,start2,end2,quote);
 SET CONSTRAINTS ALL IMMEDIATE;

 ASSERT (SELECT count(*) FROM studio.studio_knowledge_citation_snapshots WHERE location_id=loc AND evidence_id=ev1)=1,'write-through snapshot';
 r:=studio.studio_knowledge_resolve_evidence(loc,'substo',owner_id,native_id,1,ev1);
 ASSERT r->>'status'='ok' AND r->>'quote'=quote AND r->>'positionStatus'='verified_text' AND r->>'relation'='supports'
   AND (r#>>'{byteRange,start}')::int=start2 AND (r#>>'{byteRange,end}')::int=end2 AND r->>'fingerprint'=unit_hash
   AND r#>>'{source,name}'='Café notes' AND r#>>'{source,kind}'='pasted_notes' AND (r->>'historical')::boolean=false
   AND r#>>'{position,path}'='notes.md' AND (r->>'fromSnapshot')::boolean=false,r::text;
 ASSERT (SELECT start_byte=start2 AND end_byte=end2 AND position_status='verified_text' AND origin='native'
   FROM studio.studio_knowledge_citation_snapshots WHERE evidence_id=ev1);

 -- Every citation already in the database (baseline and native paste): each saved quote resolves with the status its anchor holds.
 FOR rec IN SELECT e.*,m.clerk_user_id AS actor,m.location_app AS app FROM studio.studio_knowledge_statement_evidence e
   JOIN LATERAL (SELECT * FROM studio.studio_location_members m WHERE m.location_id=e.location_id ORDER BY m.clerk_user_id LIMIT 1) m ON true
   WHERE e.location_id<>loc
 LOOP
   r:=studio.studio_knowledge_resolve_evidence(rec.location_id,rec.app,rec.actor,rec.statement_id,rec.revision_no,rec.evidence_id);
   legacy_seen:=legacy_seen+1;
   IF r->>'status'='ok' THEN
     legacy_ok:=legacy_ok+1;
     ASSERT r->>'quote' IS NOT NULL AND r->>'positionStatus' IN ('verified_native','verified_text','unverified','quote_only'),r::text;
     IF EXISTS (SELECT 1 FROM studio.studio_knowledge_quote_anchors a WHERE a.status='unverified'
       AND (a.location_id,a.statement_id,a.revision_no,a.evidence_id)=(rec.location_id,rec.statement_id,rec.revision_no,rec.evidence_id)) THEN
       ASSERT r->>'positionStatus'='unverified' AND r->'byteRange'='null'::jsonb AND r->>'positionReason' IS NOT NULL,r::text;
     END IF;
   ELSE
     ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_statement_evidence x WHERE (x.location_id,x.statement_id,x.revision_no,x.evidence_id)=
       (rec.location_id,rec.statement_id,rec.revision_no,rec.evidence_id) AND jsonb_typeof(x.payload->'quote')='string' AND x.payload->>'quote'<>'')
       OR EXISTS (SELECT 1 FROM studio.studio_knowledge_quote_anchors a WHERE a.status='unverified' AND false),'a quoted citation did not resolve: '||r::text;
   END IF;
 END LOOP;
 ASSERT legacy_seen>0 AND legacy_ok>0,'fixtures have citations: '||legacy_seen;
 ASSERT EXISTS (SELECT 1 FROM studio.studio_knowledge_quote_anchors WHERE unit_kind='paste_unit'),'fixtures include a native paste citation';

 -- A later revision: revision 1 stays openable and is marked historical.
 SET CONSTRAINTS ALL DEFERRED;
 lv2:=studio.studio_validate_revision_reading_levels(full2,jsonb_set(good,'{sentenceSpans}','[{"start":0,"end":21,"citations":[0]},{"start":22,"end":36,"citations":[0]}]'),ARRAY[ev2],true,ARRAY[ev2]);
 INSERT INTO studio.studio_knowledge_statement_revisions(location_id,statement_id,revision_no,full_text,levels,reason,original_status)
 VALUES(loc,native_id,2,full2,lv2,'revised','approved');
 INSERT INTO studio.studio_knowledge_statement_evidence(location_id,statement_id,revision_no,evidence_id,excerpt_id,source_id,payload,authority,relation)
 VALUES(loc,native_id,2,ev2,excerpt,excerpt,'{"quote":"Prix"}','internal','supports');
 UPDATE studio.studio_knowledge_statements SET head_revision=2 WHERE location_id=loc AND id=native_id;
 SET CONSTRAINTS ALL IMMEDIATE;
 r:=studio.studio_knowledge_resolve_evidence(loc,'substo',owner_id,native_id,1,ev1);
 ASSERT (r->>'historical')::boolean AND r->>'quote'=quote AND r->>'statementText'=full1 AND (r->>'headRevision')::int=2,r::text;
 r:=studio.studio_knowledge_resolve_evidence(loc,'substo',owner_id,native_id,2,ev2);
 ASSERT NOT (r->>'historical')::boolean AND r->>'quote'='Prix' AND r->>'positionStatus'='quote_only' AND r->'byteRange'='null'::jsonb,r::text;

 -- The source changes upstream: a new edition is a new unit. The saved citation still opens its original quote.
 changed:=studio.studio_knowledge_save_excerpt(loc,subject,source,replace(body,'froid','tiède'),'{}','{}');
 ASSERT changed<>excerpt;
 ASSERT studio.studio_knowledge_resolve_evidence(loc,'substo',owner_id,native_id,1,ev1)->>'quote'=quote;

 -- Guessed, mixed and cross-Location tuples return the same content-free answer.
 ASSERT studio.studio_knowledge_resolve_evidence(loc,'substo',owner_id,native_id,2,ev1)->>'status'='unavailable','wrong revision';
 ASSERT studio.studio_knowledge_resolve_evidence(loc,'substo',owner_id,gen_random_uuid(),1,ev1)->>'status'='unavailable','wrong statement';
 ASSERT studio.studio_knowledge_resolve_evidence(loc,'substo',owner_id,native_id,1,gen_random_uuid())->>'status'='unavailable','invented id';
 PERFORM studio.studio_lock_location_member(foreign_loc,'substo','evid-other');
 r:=studio.studio_knowledge_resolve_evidence(foreign_loc,'substo','evid-other',native_id,1,ev1);
 ASSERT r->>'status'='unavailable' AND NOT r::text LIKE '%Café%','foreign Location sees nothing: '||r::text;
 BEGIN PERFORM studio.studio_knowledge_resolve_evidence(loc,'substo',stranger,native_id,1,ev1);
   RAISE EXCEPTION 'non-member resolved'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM studio.studio_knowledge_resolve_evidence(loc,'substo','evid-other',native_id,1,ev1);
   RAISE EXCEPTION 'member of another Location resolved'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;

 -- The original is gone (a test-only bypass of the foreign keys). The quote, source and position still open from the anchor and snapshot.
 SET LOCAL session_replication_role=replica;
 DELETE FROM studio.studio_knowledge_excerpts WHERE location_id=loc AND id=excerpt;
 SET LOCAL session_replication_role=origin;
 r:=studio.studio_knowledge_resolve_evidence(loc,'substo',owner_id,native_id,1,ev1);
 ASSERT r->>'quote'=quote AND (r->>'fromSnapshot')::boolean AND r#>>'{source,name}'='Café notes'
   AND NOT (r#>>'{source,originalSaved}')::boolean AND r->>'positionStatus'='verified_text' AND (r#>>'{byteRange,start}')::int=start2
   AND r->>'fingerprint'=unit_hash AND r#>>'{position,path}'='notes.md',r::text;

 -- Backfill: counted by origin, repeatable, and every snapshot quote equals its verified anchor quote.
 SELECT count(*) INTO before_count FROM studio.studio_knowledge_citation_snapshots;
 SELECT citations INTO legacy_total FROM studio.studio_knowledge_backfill_citation_snapshots() WHERE origin='legacy';
 SELECT citations INTO native_total FROM studio.studio_knowledge_backfill_citation_snapshots() WHERE origin='native';
 ASSERT (SELECT count(*) FROM studio.studio_knowledge_citation_snapshots)=before_count,'backfill repeats without change';
 ASSERT legacy_total=(SELECT count(*) FROM studio.studio_knowledge_statement_evidence WHERE legacy_evidence_id IS NOT NULL);
 ASSERT native_total=(SELECT count(*) FROM studio.studio_knowledge_statement_evidence WHERE legacy_evidence_id IS NULL);
 ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_citation_snapshots s JOIN studio.studio_knowledge_quote_anchors a
   USING (location_id,statement_id,revision_no,evidence_id) WHERE a.status='verified' AND a.quote IS DISTINCT FROM s.quote),'quote parity';

 -- Snapshots are permanent history and unreachable from service roles.
 BEGIN UPDATE studio.studio_knowledge_citation_snapshots SET quote='x'; RAISE EXCEPTION 'snapshot updated';
   EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
 BEGIN DELETE FROM studio.studio_knowledge_citation_snapshots; RAISE EXCEPTION 'snapshot deleted';
   EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
 ASSERT NOT has_table_privilege('service_role','studio.studio_knowledge_citation_snapshots','SELECT');
 ASSERT NOT has_function_privilege('service_role','studio.studio_knowledge_backfill_citation_snapshots()','EXECUTE');
 ASSERT has_function_privilege('service_role','studio.studio_knowledge_resolve_evidence(text,text,text,uuid,bigint,uuid)','EXECUTE');
END $$;
ROLLBACK;
