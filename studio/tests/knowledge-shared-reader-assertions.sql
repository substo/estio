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
