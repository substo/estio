-- Slice 1.6. Server autonomy: the learning mode gates apply, conflicts stay pending, a mixed proposal follows its strictest
-- source, only decision-makers resolve a conflict, another member's subscription needs its owner's opt-in, and the baseline
-- carries entity and takeaway links. Everything runs in one rolled-back transaction.
BEGIN;

\ir knowledge-atomic-apply-fixture.sql

CREATE TEMP TABLE kb_auto_state(k text PRIMARY KEY, v jsonb NOT NULL);
CREATE FUNCTION pg_temp.put(k text, v jsonb) RETURNS void LANGUAGE sql AS $$
  INSERT INTO kb_auto_state VALUES (k,v) ON CONFLICT (k) DO UPDATE SET v=excluded.v $$;
CREATE FUNCTION pg_temp.get(k text) RETURNS jsonb LANGUAGE sql AS $$ SELECT v FROM kb_auto_state WHERE kb_auto_state.k=get.k $$;
CREATE FUNCTION pg_temp.uid(k text) RETURNS uuid LANGUAGE sql AS $$ SELECT (pg_temp.get(k)#>>'{}')::uuid $$;
CREATE FUNCTION pg_temp.fact(i integer) RETURNS text LANGUAGE sql AS $$
  SELECT current_setting('studio.test_knowledge_eval')::jsonb#>>ARRAY['base','facts',i::text,'statement'] $$;
CREATE FUNCTION pg_temp.head(loc text, id uuid) RETURNS bigint LANGUAGE sql AS $$
  SELECT s.head_revision FROM studio.studio_knowledge_statements s WHERE s.location_id=loc AND s.id=head.id $$;
CREATE FUNCTION pg_temp.change_status(loc text, rid uuid) RETURNS text LANGUAGE sql AS $$
  SELECT status FROM studio.studio_knowledge_changes WHERE location_id=loc AND idempotency_key=rid::text $$;

SELECT set_config('studio.test_knowledge_eval', :'knowledge_v2_proposals', true) IS NOT NULL AS fixture_loaded;

-- Setup under the legacy writer: six approved Statements with evidence, entity and takeaway links, a teammate with a Mac.
DO $$
DECLARE
  loc text := 'kb-autonomy'; actor text := 'kb-auto-owner'; mate text := 'kb-auto-mate'; token text := repeat('e5',32); mate_token text := repeat('f6',32);
  setup jsonb; subject uuid; topic uuid; src uuid; ex uuid; staged jsonb; entity uuid := gen_random_uuid(); mate_device uuid;
  s1 uuid := gen_random_uuid(); s2 uuid := gen_random_uuid(); s3 uuid := gen_random_uuid();
  s4 uuid := gen_random_uuid(); s5 uuid := gen_random_uuid(); s6 uuid := gen_random_uuid();
  q16 text := 'Local models must fit a 16 GB Apple-silicon Mac, with one model loaded at a time.';
  q12 text := 'Local models must fit a 12 GB Apple-silicon Mac, with one model loaded at a time.';
  qc5 text := 'The word Location names a customer: a business together with its team.';
  qc6 text := 'Contacts, conversations, a pipeline and tasks make up the CRM.';
  qmerge text := 'Estio and Substo share the same Next.js codebase.';
  n integer;
BEGIN
  setup := public.test_knowledge_agent_fixture(loc,actor,'codex',token,'KBAPQTXR');
  subject := (setup->>'subject')::uuid; topic := (setup->>'alerts')::uuid;
  SELECT source_id INTO STRICT src FROM studio.studio_knowledge_insights WHERE location_id=loc AND id=(setup->>'takeaway')::uuid;
  UPDATE studio.studio_devices SET report=report||'{"knowledgeAgentPasteVersion":2}' WHERE id=(setup->>'device')::uuid;
  INSERT INTO studio.studio_knowledge_insights(location_id,id,source_id,topic_id,status,statement,payload,authority)
  VALUES (loc,s1,src,topic,'approved',pg_temp.fact(0),'{}','internal'),(loc,s2,src,topic,'approved',pg_temp.fact(1),'{}','internal'),
    (loc,s3,src,topic,'approved',pg_temp.fact(7),'{}','internal'),(loc,s4,src,topic,'approved',pg_temp.fact(8),'{}','internal'),
    (loc,s5,src,topic,'approved',pg_temp.fact(2),'{}','internal'),(loc,s6,src,topic,'approved',pg_temp.fact(4),'{}','internal');
  FOREACH ex IN ARRAY ARRAY[s1,s2,s4] LOOP
    n := (SELECT count(*) FROM studio.studio_knowledge_evidence WHERE location_id=loc);
    INSERT INTO studio.studio_knowledge_evidence(location_id,id,insight_id,source_id,excerpt_id,payload)
    VALUES (loc,gen_random_uuid(),ex,studio.studio_knowledge_ensure_source(loc,subject,'pasted_notes','Pasted notes'),
      studio.studio_knowledge_save_excerpt(loc,subject,studio.studio_knowledge_ensure_source(loc,subject,'pasted_notes','Pasted notes'),
        'Baseline quote '||n,'{}','{}'),jsonb_build_object('quote','Baseline quote '||n));
  END LOOP;
  -- Legacy links: an entity on the Statement a later merge absorbs, and a takeaway link between two others.
  INSERT INTO studio.studio_knowledge_entities(location_id,id,kind,name) VALUES (loc,entity,'product','Orchard Guide');
  INSERT INTO studio.studio_knowledge_insight_entities(location_id,insight_id,entity_id,role) VALUES (loc,s2,entity,'about'),(loc,s5,entity,'about');
  INSERT INTO studio.studio_knowledge_takeaway_links(location_id,from_id,to_id,relation,evidence_refs)
  VALUES (loc,s3,s6,'related_to','[{"quote":"Both appear in the same guide."}]');

  -- One teammate who is a member, with a paired Mac of their own.
  INSERT INTO studio.studio_location_members(location_id,location_app,clerk_user_id,role) VALUES (loc,'substo',mate,'admin');
  mate_device := public.test_knowledge_agent_pair(loc,mate,'KBMTXQRT',mate_token);
  INSERT INTO studio.studio_location_members(location_id,location_app,clerk_user_id,role) VALUES (loc,'substo','kb-auto-plain','member');
  UPDATE studio.studio_devices SET seen_at=statement_timestamp(),report=(SELECT report FROM studio.studio_devices WHERE id=(setup->>'device')::uuid)
  WHERE id=mate_device;

  -- Pastes staged before cutover. The saved receipts are what admission reads.
  staged := pg_temp.stage(loc,actor,token,subject,topic,q16||' '||q12,jsonb_build_object('reads',jsonb_build_array(s4),'changes',jsonb_build_array(
    jsonb_build_object('key','auto-rev','op','revise','quote',q16,'text',q16,'targets',jsonb_build_array(s4),'base',jsonb_build_object(s4,1)))));
  PERFORM pg_temp.put('pAuto',staged);
  staged := pg_temp.stage(loc,actor,token,subject,topic,qc5,jsonb_build_object('reads',jsonb_build_array(s5),'changes',jsonb_build_array(
    jsonb_build_object('key','ask-conf','op','confirm','quote',qc5,'targets',jsonb_build_array(s5),'base',jsonb_build_object(s5,1)))));
  PERFORM pg_temp.put('pAsk',staged);
  staged := pg_temp.stage(loc,actor,token,subject,topic,qc6,jsonb_build_object('reads',jsonb_build_array(s6),'changes',jsonb_build_array(
    jsonb_build_object('key','conflict-rev','op','revise','quote',qc6,'text',qc6,'targets',jsonb_build_array(s6),'base',jsonb_build_object(s6,1),'conflict','true'::jsonb))));
  PERFORM pg_temp.put('pConflict',staged);
  staged := pg_temp.stage(loc,actor,token,subject,topic,qmerge,jsonb_build_object('reads',jsonb_build_array(s1,s2),'changes',jsonb_build_array(
    jsonb_build_object('key','merge-12','op','merge','quote',qmerge,'text',qmerge,'targets',jsonb_build_array(s1,s2),'base',jsonb_build_object(s1,1,s2,1)))));
  PERFORM pg_temp.put('pMerge',staged);
  staged := pg_temp.stage(loc,actor,token,subject,topic,qc6||' '||q12,jsonb_build_object('reads',jsonb_build_array(s3),'changes',jsonb_build_array(
    jsonb_build_object('key','mixed-conf','op','confirm','quote',qc6,'targets',jsonb_build_array(s3),'base',jsonb_build_object(s3,1)))));
  PERFORM pg_temp.put('pMixed',staged);

  PERFORM studio.studio_knowledge_copy_baseline();
  PERFORM pg_temp.put('loc',to_jsonb(loc)); PERFORM pg_temp.put('actor',to_jsonb(actor)); PERFORM pg_temp.put('mate',to_jsonb(mate)); PERFORM pg_temp.put('plain',to_jsonb('kb-auto-plain'::text));
  PERFORM pg_temp.put('token',to_jsonb(token)); PERFORM pg_temp.put('mateToken',to_jsonb(mate_token));
  PERFORM pg_temp.put('subject',to_jsonb(subject)); PERFORM pg_temp.put('topic',to_jsonb(topic)); PERFORM pg_temp.put('entity',to_jsonb(entity));
  PERFORM pg_temp.put('s1',to_jsonb(s1)); PERFORM pg_temp.put('s2',to_jsonb(s2)); PERFORM pg_temp.put('s3',to_jsonb(s3));
  PERFORM pg_temp.put('s4',to_jsonb(s4)); PERFORM pg_temp.put('s5',to_jsonb(s5)); PERFORM pg_temp.put('s6',to_jsonb(s6));
  PERFORM pg_temp.put('pastedSource',to_jsonb(studio.studio_knowledge_ensure_source(loc,subject,'pasted_notes','Pasted notes')));
  INSERT INTO studio.studio_knowledge_briefs(location_id,topic_id,headline,summary,brief,stale,stale_since)
  VALUES (loc,topic,'Brief','Summary','Body',false,NULL) ON CONFLICT (location_id,topic_id) DO UPDATE SET stale=false,stale_since=NULL;
END $$;

-- The baseline carries entity links and takeaway links into the versioned model. Nothing is lost and nothing is invented.
DO $$
DECLARE loc text := pg_temp.get('loc')#>>'{}'; counts jsonb; again jsonb; before_rows bigint;
BEGIN
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_statement_entities)=0 AND (SELECT count(*) FROM studio.studio_knowledge_statement_links)=0;
  counts := studio.studio_knowledge_copy_baseline_links();
  ASSERT (counts->>'takeawayLinkDifferences')::int=0 AND (counts->>'entityLinkDifferences')::int=0, counts::text;
  ASSERT (counts->>'legacyTakeawayLinks')::int=(counts->>'versionedLinks')::int AND (counts->>'legacyEntityLinks')::int=(counts->>'versionedEntityLinks')::int, counts::text;
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_statement_links WHERE location_id=loc)=1;
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_statement_entities WHERE location_id=loc AND origin='baseline')=2;
  ASSERT (SELECT kind='baseline' AND actor_clerk_user_id='system:baseline' FROM studio.studio_knowledge_changes c
    JOIN studio.studio_knowledge_statement_links l ON (l.location_id,l.added_by_change_id)=(c.location_id,c.id) WHERE c.location_id=loc);
  ASSERT (SELECT evidence FROM studio.studio_knowledge_statement_links WHERE location_id=loc)='[{"quote":"Both appear in the same guide."}]'::jsonb;
  -- Repeating the copy changes nothing.
  before_rows := (SELECT count(*) FROM studio.studio_knowledge_changes);
  again := studio.studio_knowledge_copy_baseline_links();
  ASSERT again=counts AND (SELECT count(*) FROM studio.studio_knowledge_changes)=before_rows;
  -- A legacy row that is not copied yet is reported as a difference, and the next copy closes it.
  INSERT INTO studio.studio_knowledge_entities(location_id,id,kind,name) VALUES (loc,gen_random_uuid(),'person','Extra');
  INSERT INTO studio.studio_knowledge_insight_entities(location_id,insight_id,entity_id,role)
  SELECT loc,pg_temp.uid('s3'),id,'about' FROM studio.studio_knowledge_entities WHERE location_id=loc AND name='Extra';
  ASSERT (studio.studio_knowledge_baseline_link_counts()->>'entityLinkDifferences')::int=1;
  counts := studio.studio_knowledge_copy_baseline_links();
  ASSERT (counts->>'entityLinkDifferences')::int=0 AND (SELECT count(*) FROM studio.studio_knowledge_statement_entities WHERE location_id=loc)=3, counts::text;
END $$;

-- Cutover inside this transaction: the database-owned gate turns the reader and the versioned writer on together.
CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$ SELECT true $$;

-- The service role reaches the versioned writer only through admission.
DO $$
BEGIN
  ASSERT NOT has_function_privilege('service_role','studio.studio_knowledge_apply_proposal(text,text,text,uuid,uuid,text)','EXECUTE');
  ASSERT NOT has_function_privilege('service_role','studio.studio_knowledge_apply_section(text,text,text,uuid,uuid,integer,text)','EXECUTE');
  ASSERT has_function_privilege('service_role','studio.studio_knowledge_admit_proposal(text,text,text,uuid,uuid)','EXECUTE');
  ASSERT has_function_privilege('service_role','studio.studio_knowledge_admit_section(text,text,text,uuid,uuid,integer)','EXECUTE');
  ASSERT NOT has_function_privilege('service_role','studio.studio_knowledge_copy_baseline_links()','EXECUTE');
  ASSERT NOT has_function_privilege('service_role','studio.studio_knowledge_admit_saved_section(text,uuid,integer)','EXECUTE');
  ASSERT NOT has_table_privilege('service_role','studio.studio_knowledge_learning_modes','SELECT');
  ASSERT NOT has_table_privilege('service_role','studio.studio_knowledge_decision_makers','SELECT');
  ASSERT NOT has_table_privilege('service_role','studio.studio_knowledge_subscription_optins','SELECT');
END $$;

-- A missing setting means Automatic. A subject default and a source override change it.
DO $$
DECLARE
  loc text := pg_temp.get('loc')#>>'{}'; actor text := pg_temp.get('actor')#>>'{}'; mate text := pg_temp.get('plain')#>>'{}';
  subject uuid := pg_temp.uid('subject'); s4 uuid := pg_temp.uid('s4'); pasted uuid := pg_temp.uid('pastedSource');
  other uuid; mode jsonb; r jsonb; receipt uuid := pg_temp.receipt(loc,pg_temp.get('pAuto'),'auto-rev');
BEGIN
  mode := studio.studio_knowledge_resolve_learning_mode(loc,subject,ARRAY[pasted]);
  ASSERT mode->>'mode'='auto' AND mode->>'origin'='default', mode::text;
  ASSERT studio.studio_knowledge_resolve_learning_mode(loc,subject,'{}')->>'mode'='auto';
  ASSERT studio.studio_knowledge_receipt_sources(loc,subject,(SELECT p.value FROM studio.studio_knowledge_paste_sections s
    CROSS JOIN LATERAL jsonb_array_elements(s.outcomes->'proposals') p(value) WHERE s.location_id=loc AND p.value->>'proposalId'=receipt::text))=ARRAY[pasted], 'receipt sources';
  ASSERT (studio.studio_knowledge_learning_modes_read(loc,'substo',actor,subject)->>'subjectModeSaved')='false', 'modes read';

  -- The default applies the non-conflicting change.
  r := studio.studio_knowledge_admit_proposal(loc,'substo',actor,gen_random_uuid(),receipt);
  ASSERT r->>'outcome'='applied' AND r->>'learningMode'='auto' AND r->>'learningModeOrigin'='default', r::text;
  ASSERT pg_temp.head(loc,s4)=2 AND pg_temp.change_status(loc,receipt)='applied', coalesce(pg_temp.head(loc,s4)::text,'null')||'/'||coalesce(pg_temp.change_status(loc,receipt),'null')||' '||r::text;
  -- A repeat returns the saved result and adds nothing.
  r := studio.studio_knowledge_admit_proposal(loc,'substo',actor,gen_random_uuid(),receipt);
  ASSERT r->>'replayed'='true' AND pg_temp.head(loc,s4)=2;

  -- Setting modes needs an owner or admin. Anyone else is refused.
  BEGIN
    PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',mate,subject,NULL,'ask');
    RAISE EXCEPTION 'A member without admin rights changed the learning mode';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,NULL,'sometimes');
    RAISE EXCEPTION 'An unknown mode was accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  BEGIN
    PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,gen_random_uuid(),'ask');
    RAISE EXCEPTION 'An unknown source was accepted';
  EXCEPTION WHEN SQLSTATE 'P0002' THEN NULL; END;
  BEGIN
    PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,pg_temp.uid('topic'),NULL,'ask');
    RAISE EXCEPTION 'A topic that is not a subject was accepted';
  EXCEPTION WHEN SQLSTATE 'P0002' THEN NULL; END;

  -- Subject default Ask first, source override Automatic, and the other way round.
  PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,NULL,'ask');
  ASSERT studio.studio_knowledge_resolve_learning_mode(loc,subject,ARRAY[pasted])->>'mode'='ask';
  PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,pasted,'auto');
  mode := studio.studio_knowledge_resolve_learning_mode(loc,subject,ARRAY[pasted]);
  ASSERT mode->>'mode'='auto' AND mode->>'origin'='source', mode::text;
  PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,pasted,NULL);
  ASSERT studio.studio_knowledge_resolve_learning_mode(loc,subject,ARRAY[pasted])->>'mode'='ask';
  -- A second source decides a mixed proposal: the strictest source wins.
  other := studio.studio_knowledge_ensure_source(loc,subject,'local_project','Second source');
  PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,NULL,'auto');
  PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,other,'ask');
  mode := studio.studio_knowledge_resolve_learning_mode(loc,subject,ARRAY[pasted,other]);
  ASSERT mode->>'mode'='ask' AND mode->>'origin'='source' AND mode->'askSources'=jsonb_build_array(other), mode::text;
  ASSERT studio.studio_knowledge_resolve_learning_mode(loc,subject,ARRAY[pasted])->>'mode'='auto';
  PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,other,'auto');
  PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,pasted,'ask');
  ASSERT studio.studio_knowledge_resolve_learning_mode(loc,subject,ARRAY[pasted,other])->>'mode'='ask';
  -- An override that is looser than the subject default does not loosen another source that follows the default.
  PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,pasted,NULL);
  PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,NULL,'ask');
  ASSERT studio.studio_knowledge_resolve_learning_mode(loc,subject,ARRAY[pasted,other])->>'mode'='ask';
  ASSERT studio.studio_knowledge_resolve_learning_mode(loc,subject,ARRAY[other])->>'mode'='auto';
  ASSERT (studio.studio_knowledge_learning_modes_read(loc,'substo',mate,subject)->>'subjectMode')='ask';
  PERFORM pg_temp.put('otherSource',to_jsonb(other));
END $$;

-- Ask first stages the proposal for review in place. Nothing changes until the owner decides.
DO $$
DECLARE
  loc text := pg_temp.get('loc')#>>'{}'; actor text := pg_temp.get('actor')#>>'{}'; mate text := pg_temp.get('plain')#>>'{}';
  s5 uuid := pg_temp.uid('s5'); rcpt uuid := pg_temp.receipt(loc,pg_temp.get('pAsk'),'ask-conf'); r jsonb; first_change uuid; revisions bigint;
BEGIN
  ASSERT (studio.studio_knowledge_learning_modes_read(loc,'substo',actor,pg_temp.uid('subject'))->>'subjectMode')='ask';
  revisions := (SELECT count(*) FROM studio.studio_knowledge_statement_revisions WHERE location_id=loc);
  r := studio.studio_knowledge_admit_proposal(loc,'substo',actor,gen_random_uuid(),rcpt);
  ASSERT r->>'outcome'='pending' AND r->>'reason'='ask_first' AND r->>'learningMode'='ask' AND r->>'learningModeOrigin'='subject', r::text;
  first_change := (r->>'changeId')::uuid;
  ASSERT pg_temp.head(loc,s5)=1 AND pg_temp.change_status(loc,rcpt)='pending';
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_statement_revisions WHERE location_id=loc)=revisions;
  ASSERT (SELECT NOT conflict AND decided_at IS NULL AND receipt IS NOT NULL FROM studio.studio_knowledge_changes WHERE id=first_change);
  r := studio.studio_knowledge_admit_proposal(loc,'substo',actor,gen_random_uuid(),rcpt);
  ASSERT r->>'changeId'=first_change::text AND r->>'replayed'='true' AND r->>'outcome'='pending', r::text;
  -- The saved rcpt is the same one the review shows: stale heads are rechecked when the owner decides.
  BEGIN
    PERFORM studio.studio_apply_knowledge_update(loc,'substo',mate,gen_random_uuid(),rcpt,'owner','{}');
    RAISE EXCEPTION 'A member without owner rights approved a proposal';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  r := studio.studio_apply_knowledge_update(loc,'substo',actor,gen_random_uuid(),rcpt,'owner','{}');
  ASSERT r->>'outcome'='applied' AND r->>'changeId'=first_change::text, r::text;
  ASSERT pg_temp.head(loc,s5)=2 AND pg_temp.change_status(loc,rcpt)='applied';
  ASSERT (SELECT mode='owner' FROM studio.studio_knowledge_changes WHERE id=first_change);
  r := studio.studio_undo_knowledge_update(loc,'substo',actor,gen_random_uuid(),rcpt);
  ASSERT r->>'outcome'='undone' AND pg_temp.head(loc,s5)=3, r::text;
END $$;

-- The public update entry point sends an automatic request through admission. Ask first stages it; it is not applied.
DO $$
DECLARE
  loc text := pg_temp.get('loc')#>>'{}'; actor text := pg_temp.get('actor')#>>'{}'; rcpt uuid := pg_temp.receipt(loc,pg_temp.get('pMerge'),'merge-12'); r jsonb;
  newrev bigint; original text; restored_rev bigint;
BEGIN
  r := studio.studio_apply_knowledge_update(loc,'substo',actor,gen_random_uuid(),rcpt,'auto','{}');
  ASSERT r->>'outcome'='pending' AND r->>'reason'='ask_first', r::text;
  ASSERT pg_temp.head(loc,pg_temp.uid('s1'))=1 AND pg_temp.head(loc,pg_temp.uid('s2'))=1;
  -- Slice 1.7. The subject page lists this waiting proposal with the same reads as lib/studio/knowledge-v2-review.ts:
  -- the change row, the current heads compared with the expected versions, and the exact quote saved with the receipt.
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_changes c
    WHERE c.location_id=loc AND c.subject_id=pg_temp.uid('subject') AND c.kind IN ('add','revise','merge','link','confirm')
      AND c.status IN ('pending','applied') AND c.status='pending' AND c.idempotency_key=rcpt::text AND c.result->>'reason'='ask_first'
      AND NOT c.conflict AND c.receipt#>>'{input,targetIds,0}'=pg_temp.uid('s1')::text AND c.receipt#>>'{input,text}' IS NOT NULL)=1;
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_changes c JOIN studio.studio_knowledge_statement_heads h
      ON h.location_id=c.location_id AND h.id::text IN (SELECT jsonb_array_elements_text(c.receipt#>'{input,targetIds}'))
        AND h.status='approved' AND h.version::int=(c.receipt#>>ARRAY['input','baseVersions',h.id::text])::int
    WHERE c.location_id=loc AND c.idempotency_key=rcpt::text)=2;
  ASSERT (SELECT receipt#>>'{evidence,0,citation,quote}' IS NOT NULL AND receipt#>>'{evidence,0,citation,ordinal}' IS NOT NULL
    FROM studio.studio_knowledge_changes WHERE location_id=loc AND idempotency_key=rcpt::text);
  -- Approving a merge keeps the entity of the Statement it absorbs.
  ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_entity_links WHERE location_id=loc AND insight_id=pg_temp.uid('s1'));
  r := studio.studio_apply_knowledge_update(loc,'substo',actor,gen_random_uuid(),rcpt,'owner','{}');
  ASSERT r->>'outcome'='applied' AND r->>'kind'='merge', r::text;
  ASSERT (SELECT status='superseded' AND superseded_by=pg_temp.uid('s1') FROM studio.studio_knowledge_statements WHERE location_id=loc AND id=pg_temp.uid('s2'));
  -- Slice 1.7. The applied change reads back as before and after text plus its verified quotes.
  newrev := (r->'statements'->>pg_temp.uid('s1')::text)::bigint;
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_change_effects e
    JOIN studio.studio_knowledge_statements st ON (st.location_id,st.id)=(e.location_id,e.statement_id)
    JOIN studio.studio_knowledge_statement_revisions nr ON (nr.location_id,nr.statement_id,nr.revision_no)=(e.location_id,e.statement_id,e.new_revision)
    LEFT JOIN studio.studio_knowledge_statement_revisions pr ON (pr.location_id,pr.statement_id,pr.revision_no)=(e.location_id,e.statement_id,e.previous_revision)
    WHERE e.location_id=loc AND e.change_id=(r->>'changeId')::uuid AND st.head_revision=e.new_revision
      AND ((e.role='merged' AND pr.full_text IS NOT NULL AND nr.full_text<>pr.full_text) OR (e.role='merged_away' AND pr.full_text IS NOT NULL)))=2;
  original := (SELECT full_text FROM studio.studio_knowledge_statement_revisions WHERE location_id=loc AND statement_id=pg_temp.uid('s1') AND revision_no=1);
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_statement_evidence ev
    LEFT JOIN studio.studio_knowledge_quote_anchors qa ON (qa.location_id,qa.statement_id,qa.revision_no,qa.evidence_id)=(ev.location_id,ev.statement_id,ev.revision_no,ev.evidence_id)
    WHERE (ev.location_id,ev.statement_id,ev.revision_no)=(loc,pg_temp.uid('s1'),newrev)
      AND qa.status='verified' AND qa.unit_kind='paste_unit' AND qa.quote IS NOT NULL AND qa.paste_ordinal IS NOT NULL AND ev.snapshot->>'title'='Pasted text')>=1;
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_entity_links WHERE location_id=loc AND insight_id=pg_temp.uid('s1')
    AND entity_id=pg_temp.uid('entity') AND role='about')=1;
  ASSERT (SELECT origin='change' AND added_by_change_id=(r->>'changeId')::uuid FROM studio.studio_knowledge_statement_entities
    WHERE location_id=loc AND statement_id=pg_temp.uid('s1'));
  -- The absorbed Statement keeps its own link as history.
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_entity_links WHERE location_id=loc AND insight_id=pg_temp.uid('s2'))=1;
  r := studio.studio_undo_knowledge_update(loc,'substo',actor,gen_random_uuid(),rcpt);
  ASSERT r->>'outcome'='undone', r::text;
  -- Slice 1.7. After the undo the page reads the restored text and its quotes through the undo change's effect.
  restored_rev := (SELECT e.new_revision FROM studio.studio_knowledge_changes ch
    JOIN studio.studio_knowledge_change_effects e ON (e.location_id,e.change_id)=(ch.location_id,ch.undone_by_change_id)
    WHERE ch.location_id=loc AND ch.idempotency_key=rcpt::text AND e.statement_id=pg_temp.uid('s1'));
  ASSERT restored_rev IS NOT NULL AND restored_rev>newrev;
  ASSERT (SELECT r2.full_text=original FROM studio.studio_knowledge_statement_revisions r2
    WHERE (r2.location_id,r2.statement_id,r2.revision_no)=(loc,pg_temp.uid('s1'),restored_rev));
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_statement_evidence WHERE (location_id,statement_id,revision_no)=(loc,pg_temp.uid('s1'),restored_rev))>=1;
  ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_changes WHERE location_id=loc AND idempotency_key=rcpt::text AND undone_by_change_id IS NULL);
  ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_entity_links WHERE location_id=loc AND insight_id=pg_temp.uid('s1'));
  ASSERT (SELECT removed_by_change_id IS NOT NULL FROM studio.studio_knowledge_statement_entities WHERE location_id=loc AND statement_id=pg_temp.uid('s1'));
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_entity_links WHERE location_id=loc AND insight_id=pg_temp.uid('s2'))=1;
  -- The readers use the combined link set.
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_entity_links WHERE location_id=loc AND insight_id=pg_temp.uid('s5'))=1;
END $$;

-- A conflict stays pending in either mode. Only a decision-maker resolves it; membership and role alone never grant that.
DO $$
DECLARE
  loc text := pg_temp.get('loc')#>>'{}'; actor text := pg_temp.get('actor')#>>'{}'; mate text := pg_temp.get('mate')#>>'{}'; plain text := pg_temp.get('plain')#>>'{}';
  subject uuid := pg_temp.uid('subject'); s6 uuid := pg_temp.uid('s6'); rcpt uuid := pg_temp.receipt(loc,pg_temp.get('pConflict'),'conflict-rev'); r jsonb;
BEGIN
  PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,NULL,'auto');
  r := studio.studio_knowledge_admit_proposal(loc,'substo',actor,gen_random_uuid(),rcpt);
  ASSERT r->>'outcome'='pending' AND r->>'reason'='conflict' AND r->>'learningMode'='auto', r::text;
  ASSERT pg_temp.head(loc,s6)=1 AND pg_temp.change_status(loc,rcpt)='pending' AND (SELECT conflict FROM studio.studio_knowledge_changes WHERE idempotency_key=rcpt::text);
  PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,NULL,'ask');
  ASSERT studio.studio_knowledge_admit_proposal(loc,'substo',actor,gen_random_uuid(),rcpt)->>'reason'='conflict';

  -- The Location owner is not a decision-maker until a member designates them.
  ASSERT NOT studio.studio_knowledge_is_decision_maker(loc,'substo',actor) AND NOT studio.studio_knowledge_is_decision_maker(loc,'substo',mate);
  BEGIN
    PERFORM studio.studio_apply_knowledge_update(loc,'substo',actor,gen_random_uuid(),rcpt,'owner','{}');
    RAISE EXCEPTION 'An owner who is not a decision-maker resolved a conflict';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM studio.studio_dismiss_knowledge_update(loc,'substo',actor,gen_random_uuid(),rcpt);
    RAISE EXCEPTION 'An owner who is not a decision-maker dismissed a conflict';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  ASSERT pg_temp.head(loc,s6)=1 AND pg_temp.change_status(loc,rcpt)='pending';
  -- Designation needs an owner or admin, and a Location member.
  BEGIN
    PERFORM studio.studio_set_knowledge_decision_maker(loc,'substo',plain,'substo',plain,true);
    RAISE EXCEPTION 'A member designated themselves';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM studio.studio_set_knowledge_decision_maker(loc,'substo',actor,'substo','kb-auto-ghost',true);
    RAISE EXCEPTION 'A non-member was designated';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  PERFORM studio.studio_set_knowledge_decision_maker(loc,'substo',actor,'substo',plain,true);
  ASSERT studio.studio_knowledge_is_decision_maker(loc,'substo',plain) AND NOT studio.studio_knowledge_is_decision_maker(loc,'estio',plain);
  -- A decision-maker who is not an owner or admin still cannot apply: the existing owner check stays in force.
  BEGIN
    PERFORM studio.studio_apply_knowledge_update(loc,'substo',plain,gen_random_uuid(),rcpt,'owner','{}');
    RAISE EXCEPTION 'A plain member resolved a conflict';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM studio.studio_set_knowledge_decision_maker(loc,'substo',actor,'substo',plain,false);
  ASSERT NOT studio.studio_knowledge_is_decision_maker(loc,'substo',plain);
  PERFORM studio.studio_set_knowledge_decision_maker(loc,'substo',actor,'substo',actor,true);
  ASSERT studio.studio_knowledge_is_decision_maker(loc,'substo',actor);
  r := studio.studio_apply_knowledge_update(loc,'substo',actor,gen_random_uuid(),rcpt,'owner','{}');
  ASSERT r->>'outcome'='applied' AND pg_temp.head(loc,s6)=2, r::text;
  -- Designation ends with membership.
  PERFORM studio.studio_set_knowledge_decision_maker(loc,'substo',actor,'substo',mate,true);
  DELETE FROM studio.studio_location_members WHERE location_id=loc AND clerk_user_id=mate;
  ASSERT NOT studio.studio_knowledge_is_decision_maker(loc,'substo',mate);
  INSERT INTO studio.studio_location_members(location_id,location_app,clerk_user_id,role) VALUES (loc,'substo',mate,'admin');
END $$;

-- A saved section is admitted the moment the companion saves it. The source override decides, and the subject default is the fallback.
DO $$
DECLARE
  loc text := pg_temp.get('loc')#>>'{}'; actor text := pg_temp.get('actor')#>>'{}'; token text := pg_temp.get('token')#>>'{}';
  subject uuid := pg_temp.uid('subject'); topic uuid := pg_temp.uid('topic'); s4 uuid := pg_temp.uid('s4'); pasted uuid := pg_temp.uid('pastedSource');
  q16 text := 'Local models must fit a 16 GB Apple-silicon Mac, with one model loaded at a time.'; staged jsonb; rid uuid;
BEGIN
  -- Automatic: the section applies by itself.
  PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,NULL,'auto');
  staged := pg_temp.stage(loc,actor,token,subject,topic,q16,jsonb_build_object('reads',jsonb_build_array(s4),'changes',jsonb_build_array(
    jsonb_build_object('key','hook-auto','op','confirm','quote',q16,'targets',jsonb_build_array(s4),'base',jsonb_build_object(s4,2)))));
  rid := pg_temp.receipt(loc,staged,'hook-auto');
  ASSERT pg_temp.change_status(loc,rid)='applied' AND pg_temp.head(loc,s4)=3, coalesce(pg_temp.change_status(loc,rid),'no change');
  -- Ask first: the same kind of section stays pending, and the head does not move.
  PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,NULL,'ask');
  staged := pg_temp.stage(loc,actor,token,subject,topic,q16,jsonb_build_object('reads',jsonb_build_array(s4),'changes',jsonb_build_array(
    jsonb_build_object('key','hook-ask','op','confirm','quote',q16,'targets',jsonb_build_array(s4),'base',jsonb_build_object(s4,3)))));
  rid := pg_temp.receipt(loc,staged,'hook-ask');
  ASSERT pg_temp.change_status(loc,rid)='pending' AND pg_temp.head(loc,s4)=3;
  ASSERT (SELECT result->>'reason' FROM studio.studio_knowledge_changes WHERE location_id=loc AND idempotency_key=rid::text)='ask_first';
  PERFORM pg_temp.put('hookAsk',to_jsonb(rid));
  -- A source override of Automatic beats a subject default of Ask first.
  PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,pasted,'auto');
  staged := pg_temp.stage(loc,actor,token,subject,topic,q16,jsonb_build_object('reads',jsonb_build_array(s4),'changes',jsonb_build_array(
    jsonb_build_object('key','hook-source','op','confirm','quote',q16,'targets',jsonb_build_array(s4),'base',jsonb_build_object(s4,3)))));
  rid := pg_temp.receipt(loc,staged,'hook-source');
  ASSERT pg_temp.change_status(loc,rid)='applied' AND pg_temp.head(loc,s4)=4;
  -- The earlier Ask first receipt is now stale against the new head, so approving it applies nothing.
  ASSERT studio.studio_apply_knowledge_update(loc,'substo',actor,gen_random_uuid(),pg_temp.uid('hookAsk'),'owner','{}')->>'outcome'='stale';
  ASSERT pg_temp.head(loc,s4)=4 AND pg_temp.change_status(loc,pg_temp.uid('hookAsk'))='pending';
  ASSERT studio.studio_dismiss_knowledge_update(loc,'substo',actor,gen_random_uuid(),pg_temp.uid('hookAsk'))->>'outcome'='dismissed';
END $$;

-- A proposal that cites more than one source follows the strictest of them.
DO $$
DECLARE
  loc text := pg_temp.get('loc')#>>'{}'; actor text := pg_temp.get('actor')#>>'{}'; subject uuid := pg_temp.uid('subject');
  pasted uuid := pg_temp.uid('pastedSource'); other uuid := pg_temp.uid('otherSource'); rid uuid := pg_temp.receipt(loc,pg_temp.get('pMixed'),'mixed-conf'); r jsonb;
BEGIN
  PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,NULL,'auto');
  PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,pasted,'auto');
  PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,other,'ask');
  -- The saved receipt also cites the second source.
  UPDATE studio.studio_knowledge_paste_sections s SET outcomes=jsonb_set(outcomes,'{proposals}',(
    SELECT jsonb_agg(CASE WHEN p->>'proposalId'=rid::text THEN jsonb_set(p,'{evidence,0,subjectSourceId}',to_jsonb(other::text)) ELSE p END)
    FROM jsonb_array_elements(outcomes->'proposals') p))
  WHERE s.location_id=loc AND s.outcomes->>'proposalVersion'='1' AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(s.outcomes->'proposals') p WHERE p->>'proposalId'=rid::text);
  r := studio.studio_knowledge_admit_proposal(loc,'substo',actor,gen_random_uuid(),rid);
  ASSERT r->>'outcome'='pending' AND r->>'reason'='ask_first' AND r->'askSources'=jsonb_build_array(other) AND r->>'learningModeOrigin'='source', r::text;
  ASSERT pg_temp.head(loc,pg_temp.uid('s3'))=1;
END $$;

-- An ineligible or offline companion makes the job wait. It is not failed and it never reaches a paid route.
DO $$
DECLARE
  loc text := pg_temp.get('loc')#>>'{}'; actor text := pg_temp.get('actor')#>>'{}'; token text := pg_temp.get('token')#>>'{}';
  subject uuid := pg_temp.uid('subject'); topic uuid := pg_temp.uid('topic'); submission uuid := gen_random_uuid();
  job uuid; device uuid; saved jsonb; claim jsonb; passage text := 'Frost alerts wait for a connection that is ready.';
BEGIN
  SELECT d.id,d.report INTO STRICT device,saved FROM studio.studio_devices d WHERE d.location_id=loc AND d.created_by=actor AND d.revoked_at IS NULL;
  PERFORM studio.studio_queue_knowledge_intake(loc,'substo',actor,subject,topic,submission,convert_to(passage,'UTF8'),passage);
  SELECT r.job_id INTO STRICT job FROM studio.studio_knowledge_paste_runs r WHERE r.location_id=loc AND r.submission_id=submission;
  -- An older companion that cannot do this work does not claim it.
  UPDATE studio.studio_devices SET report=saved||'{"knowledgeAgentPasteVersion":1}' WHERE id=device;
  claim := studio.studio_priority_device_command(token,'substo','claim','{"workerId":"kb-wait","limit":1,"leaseSeconds":90,"knowledgeAgentReady":true}')->0;
  ASSERT claim IS NULL, claim::text;
  -- A signed-out or out-of-allowance subscription is not eligible either.
  UPDATE studio.studio_devices SET report=saved||'{"capacity":{"codex":false,"claude":false}}' WHERE id=device;
  claim := studio.studio_priority_device_command(token,'substo','claim','{"workerId":"kb-wait","limit":1,"leaseSeconds":90,"knowledgeAgentReady":true}')->0;
  ASSERT claim IS NULL OR claim->>'id' IS DISTINCT FROM job::text, coalesce(claim::text,'');
  ASSERT (SELECT status='queued' AND attempts=0 AND last_error_code IS NULL AND finished_at IS NULL FROM studio.studio_jobs WHERE id=job),
    (SELECT status||' '||attempts||' '||coalesce(last_error_code,'') FROM studio.studio_jobs WHERE id=job);
  ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_jobs WHERE id=job AND (execution_target='api' OR route::text ILIKE '%openai_key%' OR route::text ILIKE '%gemini_key%'));
  -- When the Mac is eligible again the same job runs.
  UPDATE studio.studio_devices SET report=saved WHERE id=device;
  claim := studio.studio_priority_device_command(token,'substo','claim','{"workerId":"kb-wait","limit":1,"leaseSeconds":90,"knowledgeAgentReady":true}')->0;
  ASSERT claim->>'id'=job::text, coalesce(claim::text,'no claim');
  PERFORM pg_temp.put('waitJob',to_jsonb(job));
END $$;

-- Another member's subscription runs an unattended job only after its owner opted in.
DO $$
DECLARE
  loc text := pg_temp.get('loc')#>>'{}'; actor text := pg_temp.get('actor')#>>'{}'; mate text := pg_temp.get('mate')#>>'{}'; token text := pg_temp.get('token')#>>'{}';
  mate_token text := pg_temp.get('mateToken')#>>'{}'; subject uuid := pg_temp.uid('subject'); topic uuid := pg_temp.uid('topic');
  submission uuid := gen_random_uuid(); second uuid := gen_random_uuid(); job uuid; second_job uuid; version uuid; claim jsonb; body jsonb; result jsonb;
  passage text := 'Frost alerts can run on a teammate''s Mac.'; claim_args jsonb := '{"workerId":"kb-mate","limit":1,"leaseSeconds":90,"knowledgeAgentReady":true}';
BEGIN
  -- Finish the earlier waiting job so only this paste is queued.
  UPDATE studio.studio_jobs SET status='succeeded',finished_at=clock_timestamp(),lease_owner=NULL,lease_token=NULL,lease_expires_at=NULL
  WHERE id=pg_temp.uid('waitJob');
  PERFORM studio.studio_queue_knowledge_intake(loc,'substo',actor,subject,topic,submission,convert_to(passage,'UTF8'),passage);
  SELECT r.job_id,r.version_id INTO STRICT job,version FROM studio.studio_knowledge_paste_runs r WHERE r.location_id=loc AND r.submission_id=submission;
  ASSERT studio.studio_knowledge_subscription_optin_owners(loc)='[]'::jsonb;
  ASSERT NOT studio.studio_knowledge_subscription_admits(loc,'substo',mate,'substo',actor);
  ASSERT studio.studio_knowledge_subscription_admits(loc,'substo',actor,'substo',actor);
  -- Without opt-in the teammate's Mac does not take the job, and the job waits for its owner's Mac.
  claim := studio.studio_priority_device_command(mate_token,'substo','claim',claim_args)->0;
  ASSERT claim IS NULL, coalesce(claim::text,'');
  ASSERT (SELECT status='queued' AND attempts=0 FROM studio.studio_jobs WHERE id=job);
  -- Only the member can opt in for their own subscription, and only a member can.
  BEGIN
    PERFORM studio.studio_set_knowledge_subscription_optin(loc,'substo','kb-auto-stranger',true);
    RAISE EXCEPTION 'A stranger opted in';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM studio.studio_set_knowledge_subscription_optin(loc,'substo',mate,true);
  ASSERT studio.studio_knowledge_subscription_optin_owners(loc)=to_jsonb(ARRAY[mate]);
  ASSERT studio.studio_knowledge_subscription_admits(loc,'substo',mate,'substo',actor);
  -- The opt-in is for the opted-in member's own subscription. It does not open the owner's Mac to the teammate's jobs.
  ASSERT NOT studio.studio_knowledge_subscription_admits(loc,'substo',actor,'substo',mate);
  claim := studio.studio_priority_device_command(mate_token,'substo','claim',claim_args)->0;
  ASSERT claim->>'id'=job::text, coalesce(claim::text,'no claim');
  body := jsonb_build_object('workerId','kb-mate','jobId',job,'leaseToken',claim->'lease_token','capability',claim#>'{payload,capability}');
  result := studio.studio_priority_device_command(mate_token,'substo','knowledge_agent_tool',body||jsonb_build_object(
    'tool','read_source_chunk','input',jsonb_build_object('sourceRevisionId',version)));
  ASSERT result->>'partId' IS NOT NULL, result::text;
  -- The job still belongs to the member who pasted it.
  ASSERT (SELECT created_by_clerk_user_id=actor FROM studio.studio_jobs WHERE id=job);
  -- Revoking ends it for new jobs.
  PERFORM studio.studio_set_knowledge_subscription_optin(loc,'substo',mate,false);
  ASSERT studio.studio_knowledge_subscription_optin_owners(loc)='[]'::jsonb;
  PERFORM studio.studio_queue_knowledge_intake(loc,'substo',actor,subject,topic,second,convert_to(passage||' Again.','UTF8'),passage||' Again.');
  SELECT r.job_id INTO STRICT second_job FROM studio.studio_knowledge_paste_runs r WHERE r.location_id=loc AND r.submission_id=second;
  UPDATE studio.studio_jobs SET status='succeeded',finished_at=clock_timestamp(),lease_owner=NULL,lease_token=NULL,lease_expires_at=NULL WHERE id=job;
  claim := studio.studio_priority_device_command(mate_token,'substo','claim',claim_args)->0;
  ASSERT claim IS NULL, coalesce(claim::text,'');
  -- An opt-in by a member who has left the Location does not count.
  PERFORM studio.studio_set_knowledge_subscription_optin(loc,'substo',mate,true);
  DELETE FROM studio.studio_location_members WHERE location_id=loc AND clerk_user_id=mate;
  ASSERT studio.studio_knowledge_subscription_optin_owners(loc)='[]'::jsonb AND NOT studio.studio_knowledge_subscription_admits(loc,'substo',mate,'substo',actor);
  INSERT INTO studio.studio_location_members(location_id,location_app,clerk_user_id,role) VALUES (loc,'substo',mate,'admin');
END $$;

ROLLBACK;
