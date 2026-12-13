-- Slice 2.4a. The agent's category label is validated, reuses the subject's spelling (ignoring case), and travels
-- with Add, Revise, Merge and Undo. Legacy payload categories keep working. Rolled back at the end.
BEGIN;

\ir knowledge-atomic-apply-fixture.sql

CREATE TEMP TABLE kb_cat_state(k text PRIMARY KEY, v jsonb NOT NULL);
CREATE FUNCTION pg_temp.put(k text, v jsonb) RETURNS void LANGUAGE sql AS $$
  INSERT INTO kb_cat_state VALUES (k,v) ON CONFLICT (k) DO UPDATE SET v=excluded.v $$;
CREATE FUNCTION pg_temp.uid(k text) RETURNS uuid LANGUAGE sql AS $$ SELECT (v#>>'{}')::uuid FROM kb_cat_state WHERE kb_cat_state.k=uid.k $$;
CREATE FUNCTION pg_temp.txt(k text) RETURNS text LANGUAGE sql AS $$ SELECT v#>>'{}' FROM kb_cat_state WHERE kb_cat_state.k=txt.k $$;

-- This suite runs on the final schema. The legacy fixtures need the closed gate until the cutover below.
CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$ SELECT false $$;

DO $$
DECLARE
  loc text := 'kb-categories'; actor text := 'kb-cat-owner'; token text := repeat('f2',32);
  setup jsonb; subject uuid; t1 uuid; stm uuid; n integer; spec text;
  seeds text[] := ARRAY['L1:Legacy topic','L2:','M1:'];
BEGIN
  setup := public.test_knowledge_agent_fixture(loc,actor,'codex',token,'KBCATTXQ');
  subject := (setup->>'subject')::uuid;
  UPDATE studio.studio_devices SET report=report||'{"knowledgeAgentPasteVersion":2}' WHERE id=(setup->>'device')::uuid;
  PERFORM pg_temp.put('loc',to_jsonb(loc)); PERFORM pg_temp.put('actor',to_jsonb(actor)); PERFORM pg_temp.put('token',to_jsonb(token));
  PERFORM pg_temp.put('S',to_jsonb(subject));
  t1 := (studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,subject,'Categorised')->>'topicId')::uuid;
  PERFORM pg_temp.put('T1',to_jsonb(t1));
  -- Baseline statements: L1 holds a legacy payload category, L2 and M1 hold none.
  FOREACH spec IN ARRAY seeds LOOP
    stm := gen_random_uuid();
    INSERT INTO studio.studio_knowledge_statements(location_id,id,subject_id,topic_id,status,authority,valid_from,payload,head_revision)
    VALUES (loc,stm,subject,t1,'approved','internal',clock_timestamp(),
      CASE WHEN split_part(spec,':',2)<>'' THEN jsonb_build_object('kind','claim','category',split_part(spec,':',2)) ELSE '{"kind":"claim"}' END,1);
    INSERT INTO studio.studio_knowledge_statement_revisions
      (location_id,statement_id,revision_no,full_text,level_state,reason,original_status,actor_clerk_user_id,actor_app,created_at)
    VALUES (loc,stm,1,'Baseline statement '||split_part(spec,':',1)||'.','missing','fixture','approved',actor,'substo',clock_timestamp());
    PERFORM pg_temp.put(split_part(spec,':',1),to_jsonb(stm));
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$ SELECT true $$;

CREATE FUNCTION pg_temp.cat(stm uuid) RETURNS text LANGUAGE sql AS $$
  SELECT category FROM studio.studio_knowledge_statement_heads WHERE location_id=pg_temp.txt('loc') AND id=stm $$;
CREATE FUNCTION pg_temp.rev_cat(stm uuid, rev bigint) RETURNS text LANGUAGE sql AS $$
  SELECT category FROM studio.studio_knowledge_statement_revisions WHERE location_id=pg_temp.txt('loc') AND statement_id=stm AND revision_no=rev $$;

-- Stage one change with an optional category (a JSON value), then apply it as the owner.
CREATE FUNCTION pg_temp.go(op text, targets text[], passage text, new_text text DEFAULT NULL, category jsonb DEFAULT NULL,
  with_category boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE loc text := pg_temp.txt('loc'); ids jsonb := '[]'; base jsonb := '{}'; t text; staged jsonb; item jsonb;
BEGIN
  FOREACH t IN ARRAY targets LOOP
    ids := ids||to_jsonb(pg_temp.uid(t)::text);
    base := base||jsonb_build_object(pg_temp.uid(t)::text,(SELECT head_revision FROM studio.studio_knowledge_statements
      WHERE location_id=loc AND id=pg_temp.uid(t)));
  END LOOP;
  item := jsonb_strip_nulls(jsonb_build_object('key','k1','op',op,'quote',passage,'text',new_text,
    'targets',CASE WHEN op='add' THEN NULL ELSE ids END,'base',base));
  IF with_category THEN item := item||jsonb_build_object('category',category); END IF;
  staged := pg_temp.stage(loc,pg_temp.txt('actor'),pg_temp.txt('token'),pg_temp.uid('S'),pg_temp.uid('T1'),passage,
    jsonb_build_object('reads',ids,'changes',jsonb_build_array(item)));
  RETURN studio.studio_knowledge_apply_proposal(loc,'substo',pg_temp.txt('actor'),gen_random_uuid(),
    pg_temp.receipt(loc,staged,'k1'),'owner');
END $$;

-- Add: the validated label is stored on revision 1. A second spelling in another case reuses the first.
DO $$
DECLARE r jsonb; s uuid;
BEGIN
  r := pg_temp.go('add','{}','Harbour hard hats are required on the quay.','Harbour hard hats are required on the quay.','"Safety rules"',true);
  ASSERT r->>'outcome'='applied', r::text;
  s := (r->>'statementId')::uuid; PERFORM pg_temp.put('N1',to_jsonb(s));
  ASSERT pg_temp.cat(s)='Safety rules' AND pg_temp.rev_cat(s,1)='Safety rules';
  ASSERT (SELECT payload->>'category' IS NULL FROM studio.studio_knowledge_statements WHERE location_id=pg_temp.txt('loc') AND id=s);

  r := pg_temp.go('add','{}','Harbour life jackets are kept in the red locker.','Harbour life jackets are kept in the red locker.','"safety RULES"',true);
  ASSERT pg_temp.cat((r->>'statementId')::uuid)='Safety rules', 'case-insensitive reuse: '||pg_temp.cat((r->>'statementId')::uuid);
  -- Reuse also finds a legacy payload spelling.
  r := pg_temp.go('add','{}','Harbour legacy notices are archived monthly.','Harbour legacy notices are archived monthly.','"legacy TOPIC"',true);
  ASSERT pg_temp.cat((r->>'statementId')::uuid)='Legacy topic';
  -- A brand-new label keeps the agent's spelling and whitespace is normalised.
  r := pg_temp.go('add','{}','Harbour tickets are sold at the kiosk.','Harbour tickets are sold at the kiosk.','"  Ticket   sales "',true);
  ASSERT pg_temp.cat((r->>'statementId')::uuid)='Ticket sales', pg_temp.cat((r->>'statementId')::uuid);
  -- Empty classification: omitted, null and blank all leave no label.
  r := pg_temp.go('add','{}','Harbour gates open at seven.','Harbour gates open at seven.');
  ASSERT pg_temp.cat((r->>'statementId')::uuid) IS NULL;
  r := pg_temp.go('add','{}','Harbour gates close at nine.','Harbour gates close at nine.','null',true);
  ASSERT pg_temp.cat((r->>'statementId')::uuid) IS NULL;
  r := pg_temp.go('add','{}','Harbour bells ring at noon.','Harbour bells ring at noon.','"   "',true);
  ASSERT pg_temp.cat((r->>'statementId')::uuid) IS NULL;
  -- Native and legacy heads read together in one subject.
  ASSERT pg_temp.cat(pg_temp.uid('L1'))='Legacy topic' AND pg_temp.cat(pg_temp.uid('L2')) IS NULL;
END $$;

-- A malformed label, or a label on a Confirm, is refused when the agent proposes it.
DO $$
BEGIN
  BEGIN
    PERFORM pg_temp.go('add','{}','Harbour kites may not fly over the quay.','Harbour kites may not fly over the quay.',to_jsonb(repeat('x',49)),true);
    RAISE EXCEPTION 'An overlong category was accepted';
  EXCEPTION WHEN SQLSTATE 'KA004' THEN NULL; END;
  BEGIN
    PERFORM pg_temp.go('confirm',ARRAY['N1'],'Harbour hard hats are required on the quay, again.',NULL,'"Safety rules"',true);
    RAISE EXCEPTION 'A Confirm accepted a category';
  EXCEPTION WHEN SQLSTATE 'KA004' THEN NULL; END;
  ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_statement_heads WHERE location_id=pg_temp.txt('loc') AND statement LIKE '%kites%');
END $$;

-- Revise carries or replaces the label. Undo restores the label of the revision it restores.
DO $$
DECLARE r jsonb; u jsonb; l1 uuid := pg_temp.uid('L1');
BEGIN
  r := pg_temp.go('revise',ARRAY['L1'],'Harbour legacy notices are archived weekly.','Harbour legacy notices are archived weekly.');
  ASSERT r->>'outcome'='applied', r::text;
  ASSERT pg_temp.rev_cat(l1,2)='Legacy topic' AND pg_temp.cat(l1)='Legacy topic', 'a revise keeps the legacy label';
  ASSERT (SELECT payload->>'category' FROM studio.studio_knowledge_statements WHERE location_id=pg_temp.txt('loc') AND id=l1)='Legacy topic';

  r := pg_temp.go('revise',ARRAY['L1'],'Harbour legacy notices are archived daily.','Harbour legacy notices are archived daily.','"Records"',true);
  ASSERT r->>'outcome'='applied', r::text;
  ASSERT pg_temp.cat(l1)='Records' AND pg_temp.rev_cat(l1,3)='Records';
  u := studio.studio_undo_knowledge_update(pg_temp.txt('loc'),'substo',pg_temp.txt('actor'),gen_random_uuid(),(r->>'receiptId')::uuid);
  ASSERT u->>'outcome'='undone', u::text;
  ASSERT pg_temp.rev_cat(l1,4)='Legacy topic' AND pg_temp.cat(l1)='Legacy topic', 'undo restores the earlier label';
  ASSERT pg_temp.rev_cat(l1,3)='Records', 'history keeps the label of each revision';

  -- Replaying the same receipt adds no revision and changes no label.
  ASSERT studio.studio_knowledge_apply_proposal(pg_temp.txt('loc'),'substo',pg_temp.txt('actor'),gen_random_uuid(),(r->>'receiptId')::uuid,'owner')->>'replayed'='true';
  ASSERT (SELECT head_revision FROM studio.studio_knowledge_statements WHERE location_id=pg_temp.txt('loc') AND id=l1)=4;

  -- Confirm keeps the label.
  r := pg_temp.go('confirm',ARRAY['N1'],'Harbour hard hats are required on the quay, confirmed.');
  ASSERT r->>'outcome'='applied' AND pg_temp.cat(pg_temp.uid('N1'))='Safety rules' AND pg_temp.rev_cat(pg_temp.uid('N1'),2)='Safety rules', r::text;
END $$;

-- Merge: the survivor takes the supplied label, or keeps its own. Victims keep theirs. Undo restores both.
DO $$
DECLARE r jsonb; u jsonb; n1 uuid := pg_temp.uid('N1'); l2 uuid := pg_temp.uid('L2'); m1 uuid := pg_temp.uid('M1');
BEGIN
  r := pg_temp.go('merge',ARRAY['N1','L2'],'Harbour safety and gates are one policy.','Harbour safety and gates are one policy.');
  ASSERT r->>'outcome'='applied', r::text;
  ASSERT pg_temp.cat(n1)='Safety rules', 'the survivor keeps its label';
  ASSERT pg_temp.rev_cat(l2,2) IS NULL, 'the victim keeps no label';
  u := studio.studio_undo_knowledge_update(pg_temp.txt('loc'),'substo',pg_temp.txt('actor'),gen_random_uuid(),(r->>'receiptId')::uuid);
  ASSERT u->>'outcome'='undone', u::text;
  ASSERT pg_temp.cat(n1)='Safety rules' AND pg_temp.cat(l2) IS NULL;

  r := pg_temp.go('merge',ARRAY['N1','M1'],'Harbour safety and moorings are one policy.','Harbour safety and moorings are one policy.','"policies"',true);
  ASSERT r->>'outcome'='applied', r::text;
  ASSERT pg_temp.cat(n1)='policies', pg_temp.cat(n1);
  ASSERT (SELECT status='superseded' FROM studio.studio_knowledge_statements WHERE location_id=pg_temp.txt('loc') AND id=m1);
  u := studio.studio_undo_knowledge_update(pg_temp.txt('loc'),'substo',pg_temp.txt('actor'),gen_random_uuid(),(r->>'receiptId')::uuid);
  ASSERT pg_temp.cat(n1)='Safety rules', pg_temp.cat(n1);
END $$;

-- The reader gives the agent the subject's labels and a Statement's own label.
DO $$
DECLARE outline jsonb; section jsonb; labels text[];
BEGIN
  outline := studio.studio_knowledge_read_v2(pg_temp.txt('loc'),pg_temp.uid('S'),'list_outline','{}');
  SELECT array_agg(c->>'label' ORDER BY c->>'label') INTO labels FROM jsonb_array_elements(outline->'categories') c;
  ASSERT labels=ARRAY['Legacy topic','Safety rules','Ticket sales'], labels::text;
  ASSERT (SELECT (c->>'count')::int FROM jsonb_array_elements(outline->'categories') c WHERE c->>'label'='Safety rules')=2, outline::text;
  section := studio.studio_knowledge_read_v2(pg_temp.txt('loc'),pg_temp.uid('S'),'read_section',
    jsonb_build_object('id',pg_temp.uid('N1')));
  ASSERT section#>>'{qualifiers,category}'='Safety rules', section::text;
END $$;

-- Validation and the standing limit of seven labels per subject.
DO $$
DECLARE s uuid := pg_temp.uid('S'); loc text := pg_temp.txt('loc'); i integer; stm uuid; used integer;
BEGIN
  ASSERT studio.studio_knowledge_category_valid(NULL) AND studio.studio_knowledge_category_valid('null') AND studio.studio_knowledge_category_valid('""')
    AND studio.studio_knowledge_category_valid('"Fine label"') AND studio.studio_knowledge_category_valid(to_jsonb(repeat('x',48)));
  ASSERT NOT studio.studio_knowledge_category_valid(to_jsonb(repeat('x',49))) AND NOT studio.studio_knowledge_category_valid('7')
    AND NOT studio.studio_knowledge_category_valid(to_jsonb('bad'||chr(7)||'label')) AND NOT studio.studio_knowledge_category_valid('["x"]');
  ASSERT studio.studio_knowledge_resolve_category(loc,s,to_jsonb(repeat('x',49)),NULL) IS NULL;
  ASSERT studio.studio_knowledge_resolve_category(loc,s,to_jsonb('bad'||chr(7)),pg_temp.uid('L1'))='Legacy topic', 'no usable label keeps the current one';
  -- Fill the subject to seven distinct labels, then a new label is refused but an existing one still resolves.
  SELECT count(DISTINCT lower(category)) INTO used FROM studio.studio_knowledge_statement_heads
  WHERE location_id=loc AND subject_id=s AND status='approved' AND superseded_by IS NULL AND category IS NOT NULL;
  FOR i IN 1..(7-used) LOOP
    stm := gen_random_uuid();
    INSERT INTO studio.studio_knowledge_statements(location_id,id,subject_id,topic_id,status,authority,valid_from,payload,head_revision)
    VALUES (loc,stm,s,pg_temp.uid('T1'),'approved','internal',clock_timestamp(),'{}',1);
    INSERT INTO studio.studio_knowledge_statement_revisions
      (location_id,statement_id,revision_no,full_text,level_state,category,reason,original_status,actor_clerk_user_id,actor_app,created_at)
    VALUES (loc,stm,1,'Filler '||i||'.','missing','Filler group '||i,'fixture','approved','x','substo',clock_timestamp());
  END LOOP;
  ASSERT studio.studio_knowledge_resolve_category(loc,s,'"One more group"',NULL) IS NULL, 'the eighth label is refused';
  ASSERT studio.studio_knowledge_resolve_category(loc,s,'"filler GROUP 1"',NULL)='Filler group 1', 'an existing label still resolves at the limit';
  ASSERT studio.studio_knowledge_resolve_category(loc,s,'"safety rules"',NULL)='Safety rules';
  -- Other Locations and subjects never share labels.
  ASSERT studio.studio_knowledge_resolve_category('another-location',s,'"Safety rules"',NULL)='Safety rules'
    AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_statement_heads WHERE location_id='another-location');
END $$;

ROLLBACK;
