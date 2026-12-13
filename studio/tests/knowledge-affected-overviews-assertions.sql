-- Slice 2.3a. Every mutation marks the exact set of affected overviews dirty in its own transaction:
-- the home of each affected Statement (both Link ends, every Merge victim) and the ancestors up to the subject.
-- Nothing in an unrelated branch changes. Everything runs in one rolled-back transaction.
BEGIN;

\ir knowledge-atomic-apply-fixture.sql

CREATE TEMP TABLE kb_aff_state(k text PRIMARY KEY, v jsonb NOT NULL);
CREATE FUNCTION pg_temp.put(k text, v jsonb) RETURNS void LANGUAGE sql AS $$
  INSERT INTO kb_aff_state VALUES (k,v) ON CONFLICT (k) DO UPDATE SET v=excluded.v $$;
CREATE FUNCTION pg_temp.uid(k text) RETURNS uuid LANGUAGE sql AS $$ SELECT (v#>>'{}')::uuid FROM kb_aff_state WHERE kb_aff_state.k=uid.k $$;
CREATE FUNCTION pg_temp.txt(k text) RETURNS text LANGUAGE sql AS $$ SELECT v#>>'{}' FROM kb_aff_state WHERE kb_aff_state.k=txt.k $$;

-- This suite runs on the final schema. The legacy fixtures need the closed gate until the baseline copy.
CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$ SELECT false $$;

-- Branches under the subject (S): A{A1,A2}, B{B1} and the unrelated C{C1}. One approved Statement in each leaf (A1 has two).
DO $$
DECLARE
  loc text := 'kb-affected'; actor text := 'kb-aff-owner'; token text := repeat('f1',32);
  setup jsonb; subject uuid; k text; topic uuid; stm uuid; i integer;
  names text[] := ARRAY['tA','tA1','tA2','tB','tB1','tC','tC1'];
  parents text[] := ARRAY['S','tA','tA','S','tB','S','tC'];
  homes text[] := ARRAY['a1x:tA1','a1y:tA1','a2:tA2','b1:tB1','c1:tC1'];
  home text;
BEGIN
  setup := public.test_knowledge_agent_fixture(loc,actor,'codex',token,'KBAFRTXQ');
  subject := (setup->>'subject')::uuid;
  UPDATE studio.studio_devices SET report=report||'{"knowledgeAgentPasteVersion":2}' WHERE id=(setup->>'device')::uuid;
  PERFORM pg_temp.put('loc',to_jsonb(loc)); PERFORM pg_temp.put('actor',to_jsonb(actor)); PERFORM pg_temp.put('token',to_jsonb(token));
  PERFORM pg_temp.put('S',to_jsonb(subject));
  FOR i IN 1..array_length(names,1) LOOP
    topic := (studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,pg_temp.uid(parents[i]),names[i])->>'topicId')::uuid;
    PERFORM pg_temp.put(names[i],to_jsonb(topic));
  END LOOP;
  FOREACH home IN ARRAY homes LOOP
    stm := gen_random_uuid();
    INSERT INTO studio.studio_knowledge_statements(location_id,id,subject_id,topic_id,status,authority,valid_from,payload,head_revision)
    VALUES (loc,stm,subject,pg_temp.uid(split_part(home,':',2)),'approved','internal',clock_timestamp(),'{"kind":"claim"}',1);
    INSERT INTO studio.studio_knowledge_statement_revisions
      (location_id,statement_id,revision_no,full_text,level_state,reason,original_status,actor_clerk_user_id,actor_app,created_at)
    VALUES (loc,stm,1,'Fixture statement '||split_part(home,':',1)||'.','missing','fixture','approved',actor,'substo',clock_timestamp());
    PERFORM pg_temp.put(split_part(home,':',1),to_jsonb(stm));
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$ SELECT true $$;

-- Every tree topic and the subject get a clean brief. The brief table records dirtiness.
CREATE FUNCTION pg_temp.clean() RETURNS void LANGUAGE sql AS $$
  INSERT INTO studio.studio_knowledge_briefs(location_id,topic_id,headline,summary,brief,stale,stale_since)
  SELECT pg_temp.txt('loc'),t.id,'H','S','B',false,NULL FROM studio.studio_knowledge_topics t
  WHERE t.location_id=pg_temp.txt('loc') AND (t.id=pg_temp.uid('S') OR t.id IN
    (SELECT pg_temp.uid(n) FROM unnest(ARRAY['tA','tA1','tA2','tB','tB1','tC','tC1']) n))
  ON CONFLICT (location_id,topic_id) DO UPDATE SET stale=false,stale_since=NULL;
$$;
CREATE FUNCTION pg_temp.name_of(topic uuid) RETURNS text LANGUAGE sql AS $$
  SELECT CASE WHEN topic=pg_temp.uid('S') THEN 'S' ELSE payload->>'name' END FROM studio.studio_knowledge_topics
  WHERE location_id=pg_temp.txt('loc') AND id=topic $$;
CREATE FUNCTION pg_temp.dirty() RETURNS text[] LANGUAGE sql AS $$
  SELECT coalesce(array_agg(pg_temp.name_of(topic_id) ORDER BY pg_temp.name_of(topic_id)),'{}') FROM studio.studio_knowledge_briefs
  WHERE location_id=pg_temp.txt('loc') AND stale AND pg_temp.name_of(topic_id) IS NOT NULL
    AND pg_temp.name_of(topic_id) IN ('S','tA','tA1','tA2','tB','tB1','tC','tC1') $$;
CREATE FUNCTION pg_temp.candidates() RETURNS text[] LANGUAGE sql AS $$
  SELECT coalesce(array_agg(pg_temp.name_of(topic_id) ORDER BY pg_temp.name_of(topic_id)),'{}')
  FROM studio.studio_knowledge_synthesis_candidates(pg_temp.txt('loc')) WHERE ready
    AND pg_temp.name_of(topic_id) IN ('S','tA','tA1','tA2','tB','tB1','tC','tC1') $$;
CREATE FUNCTION pg_temp.cascade_names(r jsonb) RETURNS text[] LANGUAGE sql AS $$
  SELECT array_agg(pg_temp.name_of(x::uuid) ORDER BY pg_temp.name_of(x::uuid)) FROM jsonb_array_elements_text(r->'cascade'->'topics') x $$;

-- Stage one change, then apply it as the owner. Every affected head is read first.
CREATE FUNCTION pg_temp.go(op text, targets text[], dest text, passage text, new_text text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  loc text := pg_temp.txt('loc'); ids jsonb := '[]'; base jsonb := '{}'; t text; staged jsonb;
BEGIN
  FOREACH t IN ARRAY targets LOOP
    ids := ids||to_jsonb(pg_temp.uid(t)::text);
    base := base||jsonb_build_object(pg_temp.uid(t)::text,(SELECT head_revision FROM studio.studio_knowledge_statements
      WHERE location_id=loc AND id=pg_temp.uid(t)));
  END LOOP;
  PERFORM pg_temp.clean();
  staged := pg_temp.stage(loc,pg_temp.txt('actor'),pg_temp.txt('token'),pg_temp.uid('S'),pg_temp.uid(dest),passage,
    jsonb_build_object('reads',ids,'changes',jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('key','k1','op',op,'quote',passage,
      'text',new_text,'targets',CASE WHEN op='add' THEN NULL ELSE ids END,'base',base)))));
  RETURN studio.studio_knowledge_apply_proposal(loc,'substo',pg_temp.txt('actor'),gen_random_uuid(),
    pg_temp.receipt(loc,staged,'k1'),'owner');
END $$;

DO $$
DECLARE r jsonb; u jsonb; fresh text;
BEGIN
  -- Add: the new Statement's home and its ancestors only.
  r := pg_temp.go('add','{}','tA1','Harbour tide tables are posted weekly.','Harbour tide tables are posted weekly.');
  ASSERT r->>'outcome'='applied', r::text;
  ASSERT pg_temp.dirty()=ARRAY['S','tA','tA1'], pg_temp.dirty()::text;
  ASSERT pg_temp.cascade_names(r)=ARRAY['S','tA','tA1'], r::text;
  ASSERT pg_temp.candidates()=ARRAY['tA1'], pg_temp.candidates()::text;  -- the parents wait for their dirty child

  -- Revise a Statement in the sibling leaf.
  r := pg_temp.go('revise',ARRAY['a2'],'tA2','Harbour lamps are lit at dusk.','Harbour lamps are lit at dusk.');
  ASSERT r->>'outcome'='applied', r::text;
  ASSERT pg_temp.dirty()=ARRAY['S','tA','tA2'], pg_temp.dirty()::text;
  ASSERT pg_temp.cascade_names(r)=ARRAY['S','tA','tA2'];

  -- Confirm with changed support (a new citation on the same text).
  r := pg_temp.go('confirm',ARRAY['b1'],'tB1','Fixture statement b1 is confirmed by the log.');
  ASSERT r->>'outcome'='applied', r::text;
  ASSERT pg_temp.dirty()=ARRAY['S','tB','tB1'], pg_temp.dirty()::text;

  -- Merge: the survivor's home and the victim's home (another branch) plus every ancestor. Branch C stays clean.
  r := pg_temp.go('merge',ARRAY['a1x','b1'],'tA1','Harbour notices are merged.','Harbour notices are merged.');
  ASSERT r->>'outcome'='applied', r::text;
  ASSERT pg_temp.dirty()=ARRAY['S','tA','tA1','tB','tB1'], pg_temp.dirty()::text;
  ASSERT pg_temp.cascade_names(r)=ARRAY['S','tA','tA1','tB','tB1'];
  ASSERT NOT (pg_temp.dirty() && ARRAY['tC','tC1','tA2']);
  -- Undo of the merge dirties the same set.
  PERFORM pg_temp.clean();
  u := studio.studio_undo_knowledge_update(pg_temp.txt('loc'),'substo',pg_temp.txt('actor'),gen_random_uuid(),(r->>'receiptId')::uuid);
  ASSERT u->>'outcome'='undone', u::text;
  ASSERT pg_temp.dirty()=ARRAY['S','tA','tA1','tB','tB1'], pg_temp.dirty()::text;
  ASSERT pg_temp.cascade_names(u)=ARRAY['S','tA','tA1','tB','tB1'], u::text;

  -- Link: the statements are unchanged, but both ends' homes and ancestors are marked. Branch B stays clean.
  r := pg_temp.go('link',ARRAY['a2','c1'],'tA2','Fixture statement a2 relates to c1.');
  ASSERT r->>'outcome'='applied', r::text;
  ASSERT pg_temp.dirty()=ARRAY['S','tA','tA2','tC','tC1'], pg_temp.dirty()::text;
  ASSERT pg_temp.cascade_names(r)=ARRAY['S','tA','tA2','tC','tC1'];
  PERFORM pg_temp.clean();
  u := studio.studio_undo_knowledge_update(pg_temp.txt('loc'),'substo',pg_temp.txt('actor'),gen_random_uuid(),(r->>'receiptId')::uuid);
  ASSERT u->>'outcome'='undone', u::text;
  ASSERT pg_temp.dirty()=ARRAY['S','tA','tA2','tC','tC1'], pg_temp.dirty()::text;
  ASSERT pg_temp.cascade_names(u)=ARRAY['S','tA','tA2','tC','tC1'], u::text;

  -- Pinned text: the pinned overview is flagged (stale) and never queued. Overviews above it are still dirty.
  UPDATE studio.studio_knowledge_briefs SET model=':owner-pinned',headline='Pinned' WHERE location_id=pg_temp.txt('loc') AND topic_id=pg_temp.uid('tA');
  r := pg_temp.go('revise',ARRAY['a2'],'tA2','Harbour lamps are lit at dawn.','Harbour lamps are lit at dawn.');
  ASSERT r->>'outcome'='applied', r::text;
  ASSERT pg_temp.dirty()=ARRAY['S','tA','tA2'], pg_temp.dirty()::text;
  ASSERT (SELECT model=':owner-pinned' AND headline='Pinned' AND stale FROM studio.studio_knowledge_briefs
    WHERE location_id=pg_temp.txt('loc') AND topic_id=pg_temp.uid('tA'));
  ASSERT pg_temp.candidates()=ARRAY['S','tA2'], pg_temp.candidates()::text;
  UPDATE studio.studio_knowledge_briefs SET model=NULL,headline='H' WHERE location_id=pg_temp.txt('loc') AND topic_id=pg_temp.uid('tA');

  -- Removal of the last child: the empty leaf is dirty and its snapshot has no takeaways, so it regenerates to empty.
  r := pg_temp.go('merge',ARRAY['a1y','c1'],'tA1','Harbour notices are one.','Harbour notices are one.');
  ASSERT r->>'outcome'='applied', r::text;
  ASSERT pg_temp.dirty()=ARRAY['S','tA','tA1','tC','tC1'], pg_temp.dirty()::text;
  ASSERT 'tC1'=ANY(pg_temp.candidates()) AND NOT 'tA'=ANY(pg_temp.candidates());
  ASSERT studio.studio_knowledge_synthesis_snapshot(pg_temp.txt('loc'),pg_temp.uid('tC1'))->'takeaways'='[]'::jsonb;

END $$;

-- An unknown receipt marks nothing.
DO $$
BEGIN
  PERFORM pg_temp.clean();
  BEGIN
    PERFORM studio.studio_knowledge_apply_proposal(pg_temp.txt('loc'),'substo',pg_temp.txt('actor'),gen_random_uuid(),gen_random_uuid(),'owner');
    RAISE EXCEPTION 'An unknown receipt was applied';
  EXCEPTION WHEN SQLSTATE 'P0002' THEN NULL;
  END;
  ASSERT pg_temp.dirty()='{}', pg_temp.dirty()::text;
END $$;

-- The affected set is computed from current homes, not from the caller's topic alone.
DO $$
DECLARE s uuid[] := ARRAY[pg_temp.uid('a2'),pg_temp.uid('b1')];
BEGIN
  ASSERT (SELECT array_agg(pg_temp.name_of(x) ORDER BY pg_temp.name_of(x)) FROM unnest(studio.studio_knowledge_affected_topics(pg_temp.txt('loc'),s)) x)
    =ARRAY['S','tA','tA2','tB','tB1'];
  ASSERT studio.studio_knowledge_affected_topics(pg_temp.txt('loc'),'{}','{}')='{}';
  ASSERT (SELECT array_agg(pg_temp.name_of(x) ORDER BY pg_temp.name_of(x)) FROM unnest(
    studio.studio_knowledge_affected_topics(pg_temp.txt('loc'),'{}',ARRAY[pg_temp.uid('tC1')])) x)=ARRAY['S','tC','tC1'];
END $$;

ROLLBACK;
