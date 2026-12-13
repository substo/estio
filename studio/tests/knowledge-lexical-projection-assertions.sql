BEGIN;
-- Seed through the old writer before switching this fixture to the shared v2 reader.
CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$ SELECT false $$;

CREATE TEMP TABLE lexical_fixture AS
SELECT 'kb-lexical'::text AS location_id, 'kb-lexical-owner'::text AS actor, repeat('b3',32) AS token,
  public.test_knowledge_agent_fixture('kb-lexical','kb-lexical-owner','codex',repeat('b3',32),'KBRXTXT2') AS setup,
  public.test_knowledge_agent_fixture('kb-lexical-foreign','kb-lexical-other','codex',repeat('c3',32),'KBRXZXT2') AS foreign_setup;

DO $$
DECLARE f record; subject uuid; topic uuid; source uuid; primary_id uuid; hidden_subject uuid; foreign_source uuid;
BEGIN
  SELECT * INTO STRICT f FROM lexical_fixture;
  subject := (f.setup->>'subject')::uuid;
  topic := (f.setup->>'alerts')::uuid;
  SELECT source_id INTO STRICT source FROM studio.studio_knowledge_insights
    WHERE location_id=f.location_id AND id=(f.setup->>'takeaway')::uuid;
  SELECT source_id INTO STRICT foreign_source FROM studio.studio_knowledge_insights
    WHERE location_id='kb-lexical-foreign' AND id=(f.foreign_setup->>'takeaway')::uuid;
  hidden_subject := (studio.studio_create_knowledge_subject(f.location_id,'substo',f.actor,gen_random_uuid(),
    'Other scope','product',ARRAY['feature'])->>'topicId')::uuid;
  INSERT INTO studio.studio_knowledge_insights(location_id,id,source_id,topic_id,status,statement,payload,authority)
  VALUES (f.location_id,gen_random_uuid(),source,topic,'approved','The archive uses quarterly cedar snapshots.','{}','internal')
  RETURNING id INTO primary_id;
  INSERT INTO studio.studio_knowledge_reading_levels(location_id,target_kind,target_id,levels,state)
  VALUES (f.location_id,'takeaway',primary_id,
    '{"headline":"CAD-741 backup","bullets":["**Method:** Mirrored vault copies","**Interval:** Quarterly copies","**Medium:** Cedar snapshots"]}','current')
  ON CONFLICT (location_id,target_kind,target_id) DO UPDATE SET levels=excluded.levels,state=excluded.state;
  INSERT INTO studio.studio_knowledge_insights(location_id,id,source_id,topic_id,status,statement,payload,authority)
  VALUES (f.location_id,gen_random_uuid(),source,hidden_subject,'approved','CAD-741 mirrored vault copies.','{}','internal'),
    ('kb-lexical-foreign',gen_random_uuid(),foreign_source,(f.foreign_setup->>'alerts')::uuid,'approved','CAD-741 mirrored vault copies.','{}','internal'),
    (f.location_id,gen_random_uuid(),source,topic,'superseded','CAD-741 mirrored vault copies.','{}','internal'),
    (f.location_id,gen_random_uuid(),source,topic,'pending','CAD-741 mirrored vault copies.','{}','internal');
  PERFORM public.test_copy_statement_baseline(f.location_id);
  PERFORM public.test_copy_statement_baseline('kb-lexical-foreign');
  UPDATE lexical_fixture SET setup=setup||jsonb_build_object('target',primary_id);
END $$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$ SELECT true $$;

CREATE TEMP TABLE lexical_before AS
SELECT studio.studio_knowledge_read(f.location_id,(f.setup->>'subject')::uuid,'search_knowledge',
  '{"query":"iCalendar","limit":8}','owner') AS response FROM lexical_fixture f;

\ir ../../prisma/migrations/20261219220000_knowledge_v2_lexical_projection/migration.sql

DO $$
DECLARE f record; subject uuid; target uuid; query text; response jsonb;
BEGIN
  SELECT * INTO STRICT f FROM lexical_fixture;
  subject := (f.setup->>'subject')::uuid;
  target := (f.setup->>'target')::uuid;
  ASSERT NOT EXISTS ((SELECT location_id,statement_id,subject_id,topic_id,revision_no,full_text,document
    FROM studio.studio_knowledge_lexical_input EXCEPT SELECT * FROM studio.studio_knowledge_lexical_heads)
    UNION ALL (SELECT * FROM studio.studio_knowledge_lexical_heads EXCEPT SELECT * FROM studio.studio_knowledge_lexical_input)),
    'All existing eligible heads were backfilled';
  ASSERT (SELECT b.response FROM lexical_before b) =
    studio.studio_knowledge_read(f.location_id,subject,'search_knowledge','{"query":"iCalendar","limit":8}','owner'),
    'Existing search response and evidence references match';
  FOREACH query IN ARRAY ARRAY['CAD-741','"mirrored vault"','"quarterly cedar"'] LOOP
    response := studio.studio_knowledge_read(f.location_id,subject,'search_knowledge',jsonb_build_object('query',query,'limit',1),'owner');
    ASSERT response#>>'{items,0,id}'=target::text AND response->>'coverage'='complete', response::text;
  END LOOP;
  ASSERT studio.studio_knowledge_read(f.location_id,subject,'search_knowledge','{"query":"\"vault mirrored\""}','owner')->'items'='[]';
  ASSERT studio.studio_knowledge_read(f.location_id,subject,'search_knowledge','{"query":"CAD-741"}','public')->'items'='[]';
  BEGIN
    PERFORM studio.studio_knowledge_read('kb-lexical-foreign',subject,'search_knowledge','{"query":"CAD-741"}','owner');
    RAISE EXCEPTION 'Subject is visible outside its Location';
  EXCEPTION WHEN SQLSTATE 'KA001' THEN NULL; END;
  ASSERT NOT has_table_privilege('service_role','studio.studio_knowledge_lexical_heads','SELECT');
  ASSERT NOT has_table_privilege('authenticated','studio.studio_knowledge_lexical_heads','SELECT');

  UPDATE studio.studio_knowledge_statements SET status='superseded' WHERE location_id=f.location_id AND id=target;
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_lexical_heads WHERE location_id=f.location_id AND statement_id=target);
  ASSERT studio.studio_knowledge_read(f.location_id,subject,'search_knowledge','{"query":"CAD-741"}','owner')->'items'='[]';
  UPDATE studio.studio_knowledge_statements SET status='approved' WHERE location_id=f.location_id AND id=target;
  ASSERT EXISTS (SELECT FROM studio.studio_knowledge_lexical_heads WHERE location_id=f.location_id AND statement_id=target);
END $$;
SET CONSTRAINTS ALL IMMEDIATE;
COMMIT;

-- Size the indexed leg with a selective term. Leave only the small fixture for later tests.
BEGIN;
CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$ SELECT false $$;

INSERT INTO studio.studio_knowledge_insights(location_id,id,source_id,topic_id,status,statement,payload,authority)
SELECT f.location_id,gen_random_uuid(),i.source_id,i.topic_id,'approved','Ordinary orchard equipment reference '||n,'{}','internal'
FROM lexical_fixture f JOIN studio.studio_knowledge_insights i ON i.id=(f.setup->>'target')::uuid AND i.location_id=f.location_id
CROSS JOIN generate_series(1,10000) AS n;
SELECT public.test_copy_statement_baseline('kb-lexical');
SELECT gin_clean_pending_list('studio.studio_knowledge_lexical_document_idx');
ANALYZE studio.studio_knowledge_lexical_heads;

DO $$
DECLARE plan jsonb; subject uuid;
BEGIN
  SELECT (setup->>'subject')::uuid INTO STRICT subject FROM lexical_fixture;
  EXECUTE $plan$EXPLAIN (ANALYZE,FORMAT JSON) SELECT statement_id FROM studio.studio_knowledge_lexical_heads
    WHERE location_id='kb-lexical' AND subject_id=$1
      AND document @@ websearch_to_tsquery('english','"mirrored vault"')$plan$
    INTO plan USING subject;
  ASSERT plan::text LIKE '%studio_knowledge_lexical_document_idx%', plan::text;
  RAISE NOTICE '10,000 representative rows. Indexed leg execution time: % ms.', plan#>>'{0,Execution Time}';
END $$;
ROLLBACK;
