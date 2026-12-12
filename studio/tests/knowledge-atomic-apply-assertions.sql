-- Slice 1.5b. Apply stored paste receipts atomically, keep one change per key, restore on undo.
-- Everything runs in one rolled-back transaction. The versioned writer gate is switched on inside it.
BEGIN;

\ir knowledge-atomic-apply-fixture.sql

CREATE FUNCTION pg_temp.text_of(loc text, statement uuid, revision bigint) RETURNS text LANGUAGE sql AS $$
  SELECT full_text FROM studio.studio_knowledge_statement_revisions
  WHERE (location_id,statement_id,revision_no)=(loc,statement,revision)
$$;
CREATE FUNCTION pg_temp.evidence_of(loc text, statement uuid, revision bigint) RETURNS uuid[] LANGUAGE sql AS $$
  SELECT coalesce(array_agg(evidence_id ORDER BY evidence_id),'{}') FROM studio.studio_knowledge_statement_evidence
  WHERE (location_id,statement_id,revision_no)=(loc,statement,revision)
$$;

CREATE TEMP TABLE kb_apply_state(k text PRIMARY KEY, v jsonb NOT NULL);
CREATE FUNCTION pg_temp.put(k text, v jsonb) RETURNS void LANGUAGE sql AS $$
  INSERT INTO kb_apply_state VALUES (k,v) ON CONFLICT (k) DO UPDATE SET v=excluded.v $$;
CREATE FUNCTION pg_temp.get(k text) RETURNS jsonb LANGUAGE sql AS $$ SELECT v FROM kb_apply_state WHERE kb_apply_state.k=get.k $$;
CREATE FUNCTION pg_temp.uid(k text) RETURNS uuid LANGUAGE sql AS $$ SELECT (pg_temp.get(k)#>>'{}')::uuid $$;
CREATE FUNCTION pg_temp.fact(i integer) RETURNS text LANGUAGE sql AS $$
  SELECT current_setting('studio.test_knowledge_eval')::jsonb#>>ARRAY['base','facts',i::text,'statement'] $$;

SELECT set_config('studio.test_knowledge_eval', :'knowledge_v2_proposals', true) IS NOT NULL AS fixture_loaded;

-- Setup: six approved legacy statements, the baseline copy, and two pastes staged under the legacy writer.
DO $$
DECLARE
  loc text := 'kb-atomic-apply'; actor text := 'kb-apply-owner'; token text := repeat('b7',32);
  setup jsonb; subject uuid; topic uuid; src uuid; ex uuid; staged jsonb;
  s1 uuid := gen_random_uuid(); s2 uuid := gen_random_uuid(); s3 uuid := gen_random_uuid();
  s4 uuid := gen_random_uuid(); s5 uuid := gen_random_uuid(); s6 uuid := gen_random_uuid();
  q16 text := 'Local models must fit a 16 GB Apple-silicon Mac, with one model loaded at a time.';
  q12 text := 'Local models must fit a 12 GB Apple-silicon Mac, with one model loaded at a time.';
  qc5 text := 'The word Location names a customer: a business together with its team.';
  qc6 text := 'Contacts, conversations, a pipeline and tasks make up the CRM.';
  qmerge text := 'Estio and Substo share the same Next.js codebase.';
  qlink text := 'CRM and Studio are available in both editions.';
  n integer;
BEGIN
  setup := public.test_knowledge_agent_fixture(loc,actor,'codex',token,'KBAPKTXQ');
  subject := (setup->>'subject')::uuid; topic := (setup->>'alerts')::uuid;
  SELECT source_id INTO STRICT src FROM studio.studio_knowledge_insights WHERE location_id=loc AND id=(setup->>'takeaway')::uuid;
  UPDATE studio.studio_devices SET report=report||'{"knowledgeAgentPasteVersion":2}' WHERE id=(setup->>'device')::uuid;
  INSERT INTO studio.studio_knowledge_insights(location_id,id,source_id,topic_id,status,statement,payload,authority)
  VALUES (loc,s1,src,topic,'approved',pg_temp.fact(0),'{}','internal'),(loc,s2,src,topic,'approved',pg_temp.fact(1),'{}','internal'),
    (loc,s3,src,topic,'approved',pg_temp.fact(7),'{}','internal'),(loc,s4,src,topic,'approved',pg_temp.fact(8),'{}','internal'),
    (loc,s5,src,topic,'approved',pg_temp.fact(2),'{}','internal'),(loc,s6,src,topic,'approved',pg_temp.fact(4),'{}','internal');
  FOREACH ex IN ARRAY ARRAY[s1,s2,s4] LOOP
    n := (SELECT count(*) FROM studio.studio_knowledge_evidence WHERE location_id=loc);
    INSERT INTO studio.studio_knowledge_evidence(location_id,id,insight_id,source_id,payload)
    VALUES (loc,gen_random_uuid(),ex,studio.studio_knowledge_save_excerpt(loc,subject,
      studio.studio_knowledge_ensure_source(loc,subject,'pasted_notes','Baseline notes '||n),'Baseline quote '||n,'{}','{}'),
      jsonb_build_object('quote','Baseline quote '||n));
  END LOOP;
  PERFORM studio.studio_knowledge_copy_baseline();
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_statements WHERE location_id=loc)=
    (SELECT count(*) FROM studio.studio_knowledge_insights WHERE location_id=loc);
  -- Before cutover the versioned writer is closed and the legacy writer is not.
  ASSERT NOT studio.studio_knowledge_v2_reader_enabled();

  staged := pg_temp.stage(loc,actor,token,subject,topic,q16||' '||q12||' '||qc5||' '||qc6,jsonb_build_object(
    'reads',jsonb_build_array(s4,s5,s6),'changes',jsonb_build_array(
      jsonb_build_object('key','rev16','op','revise','quote',q16,'text',q16,'targets',jsonb_build_array(s4),'base',jsonb_build_object(s4,1)),
      jsonb_build_object('key','rev12','op','revise','quote',q12,'text',q12,'targets',jsonb_build_array(s4),'base',jsonb_build_object(s4,1)),
      jsonb_build_object('key','conf5','op','confirm','quote',qc5,'targets',jsonb_build_array(s5),'base',jsonb_build_object(s5,1)),
      jsonb_build_object('key','conf6','op','confirm','quote',qc6,'targets',jsonb_build_array(s6),'base',jsonb_build_object(s6,1)))));
  PERFORM pg_temp.put('p1',staged);
  staged := pg_temp.stage(loc,actor,token,subject,topic,qmerge||' '||qlink,jsonb_build_object(
    'reads',jsonb_build_array(s1,s2,s3,s6),'changes',jsonb_build_array(
      jsonb_build_object('key','merge12','op','merge','quote',qmerge,'text',qmerge,'targets',jsonb_build_array(s1,s2),
        'base',jsonb_build_object(s1,1,s2,1)),
      jsonb_build_object('key','link36','op','link','quote',qlink,'targets',jsonb_build_array(s3,s6),'base',jsonb_build_object(s3,1,s6,1)))));
  PERFORM pg_temp.put('p3',staged);
  BEGIN
    PERFORM studio.studio_knowledge_apply_proposal(loc,'substo',actor,gen_random_uuid(),pg_temp.receipt(loc,pg_temp.get('p1'),'rev16'),'owner');
    RAISE EXCEPTION 'The versioned writer ran before cutover';
  EXCEPTION WHEN SQLSTATE 'KW002' THEN NULL; END;
  PERFORM pg_temp.put('loc',to_jsonb(loc)); PERFORM pg_temp.put('actor',to_jsonb(actor)); PERFORM pg_temp.put('token',to_jsonb(token));
  PERFORM pg_temp.put('subject',to_jsonb(subject)); PERFORM pg_temp.put('topic',to_jsonb(topic));
  PERFORM pg_temp.put('s1',to_jsonb(s1)); PERFORM pg_temp.put('s2',to_jsonb(s2)); PERFORM pg_temp.put('s3',to_jsonb(s3));
  PERFORM pg_temp.put('s4',to_jsonb(s4)); PERFORM pg_temp.put('s5',to_jsonb(s5)); PERFORM pg_temp.put('s6',to_jsonb(s6));
  INSERT INTO studio.studio_knowledge_briefs(location_id,topic_id,headline,summary,brief,stale,stale_since)
  VALUES (loc,topic,'Brief','Summary','Body',false,NULL) ON CONFLICT (location_id,topic_id) DO UPDATE SET stale=false,stale_since=NULL;
END $$;

-- Cutover inside this transaction: the database-owned gate turns the reader and writer on together.
CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$ SELECT true $$;

-- The legacy writers are closed by the barrier. Reads and the versioned commands are not.
DO $$
DECLARE loc text := pg_temp.get('loc')#>>'{}'; actor text := pg_temp.get('actor')#>>'{}'; topic uuid := pg_temp.uid('topic'); src uuid;
BEGIN
  SELECT source_id INTO STRICT src FROM studio.studio_knowledge_insights WHERE location_id=loc LIMIT 1;
  BEGIN
    INSERT INTO studio.studio_knowledge_insights(location_id,id,source_id,topic_id,status,statement,payload)
    VALUES (loc,gen_random_uuid(),src,topic,'approved','Late legacy write','{}');
    RAISE EXCEPTION 'Legacy insert accepted after cutover';
  EXCEPTION WHEN SQLSTATE 'KW001' THEN NULL; END;
  BEGIN
    UPDATE studio.studio_knowledge_insights SET statement='Late legacy edit' WHERE location_id=loc AND id=pg_temp.uid('s4');
    RAISE EXCEPTION 'Legacy update accepted after cutover';
  EXCEPTION WHEN SQLSTATE 'KW001' THEN NULL; END;
  BEGIN
    PERFORM studio.studio_mutate_knowledge_insight(loc,'substo',actor,pg_temp.uid('s4'),gen_random_uuid(),1,'edit','Another edit',
      '{"mode":"keep"}','test');
    RAISE EXCEPTION 'Legacy manual edit accepted after cutover';
  EXCEPTION WHEN SQLSTATE 'KW001' THEN NULL; END;
  BEGIN
    INSERT INTO studio.studio_knowledge_reading_levels(location_id,target_kind,target_id,levels,state)
    VALUES (loc,'takeaway',pg_temp.uid('s4'),NULL,'derive');
    RAISE EXCEPTION 'Legacy takeaway levels accepted after cutover';
  EXCEPTION WHEN SQLSTATE 'KW001' THEN NULL; END;
  BEGIN
    PERFORM studio.studio_apply_knowledge_update(loc,'substo',actor,gen_random_uuid(),gen_random_uuid(),'owner','{}');
    RAISE EXCEPTION 'Unknown update accepted';
  EXCEPTION WHEN SQLSTATE 'P0002' THEN NULL; END;
  -- Topic and overview writes still work.
  PERFORM studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),pg_temp.uid('subject'),pg_temp.uid('subject'),'Open for new topics');
END $$;

-- Race two revisions against one head (inside one session): exactly one wins, the other gets a stale result.
DO $$
DECLARE
  loc text := pg_temp.get('loc')#>>'{}'; actor text := pg_temp.get('actor')#>>'{}'; subject uuid := pg_temp.uid('subject');
  s4 uuid := pg_temp.uid('s4'); s5 uuid := pg_temp.uid('s5'); s6 uuid := pg_temp.uid('s6'); topic uuid := pg_temp.uid('topic');
  p1 jsonb := pg_temp.get('p1'); r jsonb; outcomes jsonb; again jsonb; winner jsonb; loser jsonb; req uuid := gen_random_uuid();
  before_changes integer; before_revisions integer; baseline_text text; evidence uuid; won text;
BEGIN
  baseline_text := pg_temp.text_of(loc,s4,1);
  r := studio.studio_knowledge_apply_section(loc,'substo',actor,req,(p1->>'version')::uuid,0,'auto');
  outcomes := r->'outcomes';
  ASSERT jsonb_array_length(outcomes)=4, outcomes::text;
  ASSERT (SELECT count(*) FROM jsonb_array_elements(outcomes) o WHERE o->>'outcome'='applied')=3, outcomes::text;
  SELECT o INTO STRICT winner FROM jsonb_array_elements(outcomes) o WHERE o->>'kind'='revise' AND o->>'outcome'='applied';
  SELECT o INTO STRICT loser FROM jsonb_array_elements(outcomes) o WHERE o->>'kind'='revise' AND o->>'outcome'='stale';
  ASSERT loser#>>'{stale,0,id}'=s4::text AND (loser#>>'{stale,0,expectedRevision}')::int=1
    AND (loser#>>'{stale,0,currentRevision}')::int=2, loser::text;
  ASSERT (SELECT head_revision FROM studio.studio_knowledge_statements WHERE location_id=loc AND id=s4)=2;
  ASSERT pg_temp.text_of(loc,s4,2) IN ('Local models must fit a 16 GB Apple-silicon Mac, with one model loaded at a time.',
    'Local models must fit a 12 GB Apple-silicon Mac, with one model loaded at a time.');
  ASSERT pg_temp.text_of(loc,s4,1)=baseline_text;
  ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_changes WHERE location_id=loc AND idempotency_key=loser->>'receiptId');
  -- A revise keeps the earlier text, history and evidence set; the new revision cites the paste.
  ASSERT cardinality(pg_temp.evidence_of(loc,s4,1))=1 AND cardinality(pg_temp.evidence_of(loc,s4,2))=1;
  ASSERT pg_temp.evidence_of(loc,s4,1)<>pg_temp.evidence_of(loc,s4,2);
  evidence := (pg_temp.evidence_of(loc,s4,2))[1];
  ASSERT studio.studio_knowledge_reopen_quote_anchor(loc,s4,2,evidence)=pg_temp.text_of(loc,s4,2);
  -- Confirm keeps the text and the older evidence, and adds the paste citation.
  ASSERT pg_temp.text_of(loc,s5,2)=pg_temp.text_of(loc,s5,1) AND (SELECT head_revision FROM studio.studio_knowledge_statements WHERE location_id=loc AND id=s5)=2;
  ASSERT cardinality(pg_temp.evidence_of(loc,s5,2))=cardinality(pg_temp.evidence_of(loc,s5,1))+1;
  ASSERT (SELECT levels IS NOT DISTINCT FROM (SELECT levels FROM studio.studio_knowledge_statement_revisions WHERE (location_id,statement_id,revision_no)=(loc,s5,1))
    FROM studio.studio_knowledge_statement_revisions WHERE (location_id,statement_id,revision_no)=(loc,s5,2));
  -- The cascade marks the overview stale and names the child revisions it must still match.
  ASSERT (SELECT stale FROM studio.studio_knowledge_briefs WHERE location_id=loc AND topic_id=topic);
  ASSERT (SELECT cascade->'children' ? s4::text FROM studio.studio_knowledge_changes WHERE location_id=loc AND idempotency_key=winner->>'receiptId');

  -- Replaying the whole request, or one receipt under a new request, adds no change and no revision.
  before_changes := (SELECT count(*) FROM studio.studio_knowledge_changes WHERE location_id=loc);
  before_revisions := (SELECT count(*) FROM studio.studio_knowledge_statement_revisions WHERE location_id=loc);
  again := studio.studio_knowledge_apply_section(loc,'substo',actor,req,(p1->>'version')::uuid,0,'auto');
  ASSERT again=outcomes OR (SELECT jsonb_agg(o-'replayed' ORDER BY o->>'receiptId') FROM jsonb_array_elements(again->'outcomes') o)
    =(SELECT jsonb_agg(o-'replayed' ORDER BY o->>'receiptId') FROM jsonb_array_elements(outcomes) o), again::text;
  r := studio.studio_knowledge_apply_proposal(loc,'substo',actor,gen_random_uuid(),(winner->>'receiptId')::uuid,'auto');
  ASSERT r->>'replayed'='true' AND r->>'changeId'=winner->>'changeId';
  r := studio.studio_apply_knowledge_update(loc,'substo',actor,gen_random_uuid(),(winner->>'receiptId')::uuid,'owner','{}');
  ASSERT r->>'replayed'='true' AND r->>'changeId'=winner->>'changeId';
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_changes WHERE location_id=loc)=before_changes;
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_statement_revisions WHERE location_id=loc)=before_revisions;
  BEGIN
    PERFORM studio.studio_knowledge_apply_proposal(loc,'substo',actor,
      (SELECT request_id FROM studio.studio_knowledge_changes WHERE location_id=loc AND idempotency_key=winner->>'receiptId'),
      (loser->>'receiptId')::uuid,'auto');
    RAISE EXCEPTION 'A request ID was reused for two receipts';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  BEGIN
    PERFORM studio.studio_apply_knowledge_update(loc,'substo',actor,gen_random_uuid(),(winner->>'receiptId')::uuid,'owner','{"statement":"edited"}');
    RAISE EXCEPTION 'Stored receipt edit accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;

  -- A stale receipt can be dismissed. A dismissed receipt stays dismissed on a retry.
  r := studio.studio_dismiss_knowledge_update(loc,'substo',actor,gen_random_uuid(),(loser->>'receiptId')::uuid);
  ASSERT r->>'outcome'='dismissed';
  r := studio.studio_knowledge_apply_proposal(loc,'substo',actor,gen_random_uuid(),(loser->>'receiptId')::uuid,'auto');
  ASSERT r->>'outcome'='dismissed' AND r->>'replayed'='true';

  -- Permission: a non-member cannot apply, dismiss or undo.
  BEGIN
    PERFORM studio.studio_knowledge_apply_proposal(loc,'substo','stranger-user',gen_random_uuid(),(winner->>'receiptId')::uuid,'auto');
    RAISE EXCEPTION 'A stranger applied a change';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM studio.studio_knowledge_undo_change(loc,'substo','stranger-user',gen_random_uuid(),winner->>'receiptId');
    RAISE EXCEPTION 'A stranger undid a change';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM pg_temp.put('winner',winner);
  PERFORM pg_temp.put('loser',loser);
END $$;

SET CONSTRAINTS ALL IMMEDIATE;
SET CONSTRAINTS ALL DEFERRED;

-- Undo restores the earlier head and evidence set, keeps every revision and is itself a recorded change.
DO $$
DECLARE
  loc text := pg_temp.get('loc')#>>'{}'; actor text := pg_temp.get('actor')#>>'{}';
  s4 uuid := pg_temp.uid('s4'); winner jsonb := pg_temp.get('winner'); r jsonb; req uuid := gen_random_uuid();
  before_changes integer; before_revisions integer; undo_change uuid;
BEGIN
  r := studio.studio_undo_knowledge_update(loc,'substo',actor,req,(winner->>'receiptId')::uuid);
  ASSERT r->>'outcome'='undone' AND r->>'revertsChangeId'=winner->>'changeId', r::text;
  undo_change := (r->>'changeId')::uuid;
  ASSERT (SELECT head_revision FROM studio.studio_knowledge_statements WHERE location_id=loc AND id=s4)=3;
  ASSERT pg_temp.text_of(loc,s4,3)=pg_temp.text_of(loc,s4,1) AND pg_temp.evidence_of(loc,s4,3)=pg_temp.evidence_of(loc,s4,1);
  ASSERT pg_temp.text_of(loc,s4,2) IS NOT NULL AND cardinality(pg_temp.evidence_of(loc,s4,2))=1;
  ASSERT (SELECT array_agg(revision_no ORDER BY revision_no) FROM studio.studio_knowledge_statement_revisions
    WHERE location_id=loc AND statement_id=s4)=ARRAY[1,2,3]::bigint[];
  ASSERT (SELECT undone_by_change_id=undo_change FROM studio.studio_knowledge_changes WHERE location_id=loc AND id=(winner->>'changeId')::uuid);
  ASSERT (SELECT kind='undo' AND reverts_change_id=(winner->>'changeId')::uuid FROM studio.studio_knowledge_changes WHERE location_id=loc AND id=undo_change);
  -- The legacy quote anchors of the restored evidence still reopen.
  ASSERT studio.studio_knowledge_reopen_quote_anchor(loc,s4,3,(pg_temp.evidence_of(loc,s4,3))[1]) IS NOT NULL;
  before_changes := (SELECT count(*) FROM studio.studio_knowledge_changes WHERE location_id=loc);
  before_revisions := (SELECT count(*) FROM studio.studio_knowledge_statement_revisions WHERE location_id=loc);
  ASSERT studio.studio_undo_knowledge_update(loc,'substo',actor,req,(winner->>'receiptId')::uuid)->>'replayed'='true';
  ASSERT studio.studio_undo_knowledge_update(loc,'substo',actor,gen_random_uuid(),(winner->>'receiptId')::uuid)->>'outcome'='already_undone';
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_changes WHERE location_id=loc)=before_changes;
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_statement_revisions WHERE location_id=loc)=before_revisions;
  -- Replaying the original receipt cannot reapply it.
  r := studio.studio_knowledge_apply_proposal(loc,'substo',actor,gen_random_uuid(),(winner->>'receiptId')::uuid,'owner');
  ASSERT r->>'replayed'='true' AND (r->>'undone')::boolean;
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_statement_revisions WHERE location_id=loc)=before_revisions;
  BEGIN
    UPDATE studio.studio_knowledge_statement_revisions SET full_text='x' WHERE location_id=loc AND statement_id=s4 AND revision_no=2;
    RAISE EXCEPTION 'A revision was edited';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  BEGIN
    DELETE FROM studio.studio_knowledge_changes WHERE location_id=loc;
    RAISE EXCEPTION 'A change was deleted';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
END $$;

SET CONSTRAINTS ALL IMMEDIATE;
SET CONSTRAINTS ALL DEFERRED;

-- Correction, revise, undo, reapply: a fresh comparison after the undo applies on the restored head.
DO $$
DECLARE
  loc text := pg_temp.get('loc')#>>'{}'; actor text := pg_temp.get('actor')#>>'{}'; token text := pg_temp.get('token')#>>'{}';
  subject uuid := pg_temp.uid('subject'); topic uuid := pg_temp.uid('topic'); s4 uuid := pg_temp.uid('s4');
  q16 text := 'Local models must fit a 16 GB Apple-silicon Mac, with one model loaded at a time.'; staged jsonb; r jsonb; stamp jsonb; current_children jsonb;
BEGIN
  staged := pg_temp.stage(loc,actor,token,subject,topic,q16,jsonb_build_object('reads',jsonb_build_array(s4),'changes',jsonb_build_array(
    jsonb_build_object('key','rev16-again','op','revise','quote',q16,'text',q16,'targets',jsonb_build_array(s4),'base',jsonb_build_object(s4,3)))));
  -- The stale receipt staged before the undo could not use head 1: staging now compares Statement heads.
  stamp := studio.studio_knowledge_record_overview_stamp(loc,topic,'{}');
  ASSERT stamp->>'outcome'='stale';
  current_children := stamp->'current';
  ASSERT current_children#>>ARRAY['statements',s4::text]='3', current_children::text;
  ASSERT studio.studio_knowledge_record_overview_stamp(loc,topic,current_children)->>'outcome'='accepted';
  ASSERT studio.studio_knowledge_record_overview_stamp(loc,topic,current_children)->>'outcome'='unchanged';
  r := studio.studio_knowledge_apply_proposal(loc,'substo',actor,gen_random_uuid(),pg_temp.receipt(loc,staged,'rev16-again'),'auto');
  ASSERT r->>'outcome'='applied' AND (SELECT head_revision FROM studio.studio_knowledge_statements WHERE location_id=loc AND id=s4)=4;
  ASSERT pg_temp.text_of(loc,s4,4)=q16;
  -- A late cascade built on the older children is refused. A cascade on the new children is accepted once.
  ASSERT studio.studio_knowledge_record_overview_stamp(loc,topic,current_children)->>'outcome'='stale';
  stamp := studio.studio_knowledge_record_overview_stamp(loc,topic,'{}');
  ASSERT studio.studio_knowledge_record_overview_stamp(loc,topic,stamp->'current')->>'outcome'='accepted';
  ASSERT (SELECT max(generation) FROM studio.studio_knowledge_overview_stamps WHERE location_id=loc AND topic_id=topic)=2;
  BEGIN
    UPDATE studio.studio_knowledge_overview_stamps SET children='{}' WHERE location_id=loc;
    RAISE EXCEPTION 'A stamp was edited';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  PERFORM pg_temp.put('reapplied',r);
END $$;

SET CONSTRAINTS ALL IMMEDIATE;
SET CONSTRAINTS ALL DEFERRED;

-- Merge both endpoints, retry the merge, undo it and inspect both histories. A Link checks both endpoints.
DO $$
DECLARE
  loc text := pg_temp.get('loc')#>>'{}'; actor text := pg_temp.get('actor')#>>'{}';
  s1 uuid := pg_temp.uid('s1'); s2 uuid := pg_temp.uid('s2'); s3 uuid := pg_temp.uid('s3'); s6 uuid := pg_temp.uid('s6');
  p3 jsonb := pg_temp.get('p3'); r jsonb; out jsonb; merge_r jsonb; link_r jsonb; req uuid := gen_random_uuid();
  qmerge text := 'Estio and Substo share the same Next.js codebase.'; ev1 uuid[]; ev2 uuid[]; changes_before integer; revisions_before integer;
BEGIN
  ev1 := pg_temp.evidence_of(loc,s1,1); ev2 := pg_temp.evidence_of(loc,s2,1);
  ASSERT cardinality(ev1)=1 AND cardinality(ev2)=1;
  r := studio.studio_knowledge_apply_section(loc,'substo',actor,req,(p3->>'version')::uuid,0,'auto');
  out := r->'outcomes';
  SELECT o INTO STRICT merge_r FROM jsonb_array_elements(out) o WHERE o->>'kind'='merge';
  SELECT o INTO STRICT link_r FROM jsonb_array_elements(out) o WHERE o->>'kind'='link';
  ASSERT merge_r->>'outcome'='applied', merge_r::text;
  -- The link's other endpoint moved after its receipt was staged, so only that endpoint is reported.
  ASSERT link_r->>'outcome'='stale' AND jsonb_array_length(link_r->'stale')=1 AND link_r#>>'{stale,0,id}'=s6::text, link_r::text;
  ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_statement_links WHERE location_id=loc);
  ASSERT (SELECT head_revision FROM studio.studio_knowledge_statements WHERE location_id=loc AND id=s3)=1;
  ASSERT pg_temp.text_of(loc,s1,2)=qmerge;
  ASSERT pg_temp.evidence_of(loc,s1,2) @> ev1 AND pg_temp.evidence_of(loc,s1,2) @> ev2 AND cardinality(pg_temp.evidence_of(loc,s1,2))=3;
  ASSERT (SELECT status='superseded' AND superseded_by=s1 AND head_revision=2 FROM studio.studio_knowledge_statements WHERE location_id=loc AND id=s2);
  ASSERT pg_temp.text_of(loc,s2,2)=pg_temp.text_of(loc,s2,1) AND pg_temp.evidence_of(loc,s2,2)=ev2;

  changes_before := (SELECT count(*) FROM studio.studio_knowledge_changes WHERE location_id=loc);
  revisions_before := (SELECT count(*) FROM studio.studio_knowledge_statement_revisions WHERE location_id=loc);
  r := studio.studio_knowledge_apply_proposal(loc,'substo',actor,gen_random_uuid(),(merge_r->>'receiptId')::uuid,'auto');
  ASSERT r->>'replayed'='true' AND r->>'changeId'=merge_r->>'changeId';
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_changes WHERE location_id=loc)=changes_before;
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_statement_revisions WHERE location_id=loc)=revisions_before;

  r := studio.studio_undo_knowledge_update(loc,'substo',actor,gen_random_uuid(),(merge_r->>'receiptId')::uuid);
  ASSERT r->>'outcome'='undone', r::text;
  ASSERT (SELECT array_agg(revision_no ORDER BY revision_no) FROM studio.studio_knowledge_statement_revisions WHERE location_id=loc AND statement_id=s1)=ARRAY[1,2,3]::bigint[];
  ASSERT (SELECT array_agg(revision_no ORDER BY revision_no) FROM studio.studio_knowledge_statement_revisions WHERE location_id=loc AND statement_id=s2)=ARRAY[1,2,3]::bigint[];
  ASSERT (SELECT array_agg(original_status ORDER BY revision_no) FROM studio.studio_knowledge_statement_revisions WHERE location_id=loc AND statement_id=s2)=ARRAY['approved','superseded','approved'];
  ASSERT pg_temp.text_of(loc,s1,3)=pg_temp.text_of(loc,s1,1) AND pg_temp.evidence_of(loc,s1,3)=ev1 AND pg_temp.evidence_of(loc,s1,2)<>ev1;
  ASSERT pg_temp.text_of(loc,s2,3)=pg_temp.text_of(loc,s2,1) AND pg_temp.evidence_of(loc,s2,3)=ev2;
  ASSERT (SELECT status='approved' AND superseded_by IS NULL AND head_revision=3 FROM studio.studio_knowledge_statements WHERE location_id=loc AND id=s2);
  -- The saved evidence at the merge revision keeps its quote anchors after the undo.
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_quote_anchors WHERE location_id=loc AND statement_id=s1 AND revision_no=3)=
    (SELECT count(*) FROM studio.studio_knowledge_quote_anchors WHERE location_id=loc AND statement_id=s1 AND revision_no=1);
  -- The original receipt cannot reapply after its undo.
  r := studio.studio_knowledge_apply_proposal(loc,'substo',actor,gen_random_uuid(),(merge_r->>'receiptId')::uuid,'owner');
  ASSERT (r->>'undone')::boolean;
END $$;

SET CONSTRAINTS ALL IMMEDIATE;
SET CONSTRAINTS ALL DEFERRED;

-- Conflict: an equally credible contradiction waits for review while unrelated changes in the run still apply.
DO $$
DECLARE
  loc text := pg_temp.get('loc')#>>'{}'; actor text := pg_temp.get('actor')#>>'{}'; token text := pg_temp.get('token')#>>'{}';
  subject uuid := pg_temp.uid('subject'); topic uuid := pg_temp.uid('topic'); s3 uuid := pg_temp.uid('s3'); s6 uuid := pg_temp.uid('s6');
  fx jsonb := current_setting('studio.test_knowledge_eval')::jsonb;
  conflict_quote text := fx#>>'{cases,4,expect,facts,0,quote}'; new_quote text := fx#>>'{cases,4,expect,facts,1,quote}';
  qlink text := 'CRM and Studio are available in both editions.'; staged jsonb; r jsonb; out jsonb; conflict_r jsonb; add_r jsonb; link_r jsonb;
  original text; pending_receipt uuid; added uuid; ev uuid;
BEGIN
  ASSERT fx#>>'{cases,4,id}'='conflict' AND conflict_quote LIKE 'A forum comment says%' AND new_quote LIKE 'Studio keeps%';
  original := pg_temp.text_of(loc,s3,1);
  staged := pg_temp.stage(loc,actor,token,subject,topic,conflict_quote||' '||new_quote||' '||qlink,jsonb_build_object(
    'reads',jsonb_build_array(s3,s6),'changes',jsonb_build_array(
      jsonb_build_object('key','add13','op','add','quote',new_quote,'text',new_quote,'base','{}'::jsonb),
      jsonb_build_object('key','conflict8','op','revise','conflict',true,'quote',conflict_quote,'text',conflict_quote,
        'targets',jsonb_build_array(s3),'base',jsonb_build_object(s3,1)),
      jsonb_build_object('key','link36b','op','link','quote',qlink,'targets',jsonb_build_array(s3,s6),
        'base',jsonb_build_object(s3,1,s6,(SELECT head_revision FROM studio.studio_knowledge_statements WHERE location_id=loc AND id=s6))))));
  r := studio.studio_knowledge_apply_section(loc,'substo',actor,gen_random_uuid(),(staged->>'version')::uuid,0,'auto');
  out := r->'outcomes';
  SELECT o INTO STRICT add_r FROM jsonb_array_elements(out) o WHERE o->>'kind'='add';
  SELECT o INTO STRICT conflict_r FROM jsonb_array_elements(out) o WHERE o->>'kind'='revise';
  SELECT o INTO STRICT link_r FROM jsonb_array_elements(out) o WHERE o->>'kind'='link';
  ASSERT add_r->>'outcome'='applied' AND link_r->>'outcome'='applied' AND conflict_r->>'outcome'='pending', out::text;
  ASSERT pg_temp.text_of(loc,s3,1)=original AND (SELECT head_revision=1 AND status='approved' FROM studio.studio_knowledge_statements WHERE location_id=loc AND id=s3);
  ASSERT (SELECT status='pending' AND conflict FROM studio.studio_knowledge_changes WHERE location_id=loc AND idempotency_key=conflict_r->>'receiptId');
  pending_receipt := (conflict_r->>'receiptId')::uuid;
  ASSERT studio.studio_knowledge_apply_proposal(loc,'substo',actor,gen_random_uuid(),pending_receipt,'auto')->>'outcome'='pending';
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_changes WHERE location_id=loc AND idempotency_key=pending_receipt::text)=1;

  -- The new Statement is readable, cited and anchored. Both link endpoints appear in the reader.
  added := (add_r->>'statementId')::uuid;
  ASSERT studio.studio_knowledge_read(loc,subject,'read_section',jsonb_build_object('id',added))->>'text'=new_quote;
  ev := (pg_temp.evidence_of(loc,added,1))[1];
  ASSERT studio.studio_knowledge_reopen_quote_anchor(loc,added,1,ev)=new_quote;
  ASSERT studio.studio_knowledge_read(loc,subject,'read_section',jsonb_build_object('id',s3))->'linkedSectionIds' ? s6::text;
  ASSERT studio.studio_knowledge_read(loc,subject,'read_section',jsonb_build_object('id',s6))->'linkedSectionIds' ? s3::text;

  -- The owner resolves the conflict. The same change set row records the decision.
  r := studio.studio_apply_knowledge_update(loc,'substo',actor,gen_random_uuid(),pending_receipt,'owner','{}');
  ASSERT r->>'outcome'='applied' AND r->>'changeId'=conflict_r->>'changeId';
  ASSERT pg_temp.text_of(loc,s3,2)=conflict_quote AND pg_temp.text_of(loc,s3,1)=original;
  ASSERT (SELECT status='applied' FROM studio.studio_knowledge_changes WHERE location_id=loc AND idempotency_key=pending_receipt::text);

  -- Undo the Link, then the added Statement. History is kept in both cases.
  r := studio.studio_undo_knowledge_update(loc,'substo',actor,gen_random_uuid(),(link_r->>'receiptId')::uuid);
  ASSERT r->>'outcome'='undone';
  ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_statement_links WHERE location_id=loc AND removed_by_change_id IS NULL);
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_statement_links WHERE location_id=loc)=1;
  ASSERT NOT (studio.studio_knowledge_read(loc,subject,'read_section',jsonb_build_object('id',s3))->'linkedSectionIds' ? s6::text);
  r := studio.studio_undo_knowledge_update(loc,'substo',actor,gen_random_uuid(),(add_r->>'receiptId')::uuid);
  ASSERT r->>'outcome'='undone';
  ASSERT (SELECT status='superseded' AND superseded_by IS NULL AND head_revision=2 FROM studio.studio_knowledge_statements WHERE location_id=loc AND id=added);
  ASSERT pg_temp.text_of(loc,added,2)=new_quote;
  -- A change on a moved head cannot be undone: the first conflict revision is now the head of s3 and s3 moves again.
  r := studio.studio_undo_knowledge_update(loc,'substo',actor,gen_random_uuid(),pending_receipt);
  ASSERT r->>'outcome'='undone' AND (SELECT head_revision FROM studio.studio_knowledge_statements WHERE location_id=loc AND id=s3)=3;
  ASSERT pg_temp.text_of(loc,s3,3)=original;
  PERFORM pg_temp.put('added',to_jsonb(added));
END $$;

SET CONSTRAINTS ALL IMMEDIATE;
SET CONSTRAINTS ALL DEFERRED;

-- Topic merge places native Statements with their topic. Native Statements stay out of the baseline copy.
DO $$
DECLARE
  loc text := pg_temp.get('loc')#>>'{}'; actor text := pg_temp.get('actor')#>>'{}'; subject uuid := pg_temp.uid('subject');
  a uuid; b uuid; added uuid := pg_temp.uid('added');
BEGIN
  a := (studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,subject,'Merge source')->>'topicId')::uuid;
  b := (studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,subject,'Merge destination')->>'topicId')::uuid;
  UPDATE studio.studio_knowledge_statements SET topic_id=a WHERE location_id=loc AND id=added;
  PERFORM studio.studio_merge_knowledge_topics(loc,'substo',actor,gen_random_uuid(),a,b);
  ASSERT (SELECT topic_id=b FROM studio.studio_knowledge_statements WHERE location_id=loc AND id=added);
  BEGIN
    PERFORM studio.studio_knowledge_copy_baseline();
    RAISE EXCEPTION 'The baseline copy ran over native Statements';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;
END $$;
ROLLBACK;
