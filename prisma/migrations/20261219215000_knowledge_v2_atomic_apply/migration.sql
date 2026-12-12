-- Knowledge v2 slice 1.5b: atomic apply and restoration. The reader gate stays off. A database-owned gate
-- (studio_knowledge_v2_reader_enabled) turns the versioned writer on together with the v2 reader at cutover.

-- One change set per idempotency key. A pending row holds an unresolved conflict for review.
CREATE TABLE studio.studio_knowledge_changes (
  location_id text NOT NULL REFERENCES public."Location"(id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  idempotency_key text NOT NULL CHECK (btrim(idempotency_key) <> ''),
  request_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('add','revise','merge','link','confirm','undo')),
  status text NOT NULL CHECK (status IN ('pending','applied','dismissed')),
  subject_id uuid NOT NULL,
  mode text NOT NULL CHECK (mode IN ('auto','owner','dismiss')),
  actor_app text NOT NULL CHECK (actor_app IN ('estio','substo')),
  actor_clerk_user_id text NOT NULL,
  reason text,
  conflict boolean NOT NULL DEFAULT false,
  receipt jsonb CHECK (receipt IS NULL OR jsonb_typeof(receipt) = 'object'),
  paste_version_id uuid,
  paste_ordinal integer,
  reverts_change_id uuid,
  undone_by_change_id uuid,
  cascade jsonb,
  result jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  decided_at timestamptz,
  PRIMARY KEY (location_id, id),
  UNIQUE (location_id, idempotency_key),
  UNIQUE (location_id, request_id),
  FOREIGN KEY (location_id, subject_id) REFERENCES studio.studio_knowledge_topics(location_id, id),
  FOREIGN KEY (location_id, reverts_change_id) REFERENCES studio.studio_knowledge_changes(location_id, id),
  FOREIGN KEY (location_id, undone_by_change_id) REFERENCES studio.studio_knowledge_changes(location_id, id)
    DEFERRABLE INITIALLY DEFERRED,
  CHECK ((kind = 'undo') = (reverts_change_id IS NOT NULL))
);
CREATE UNIQUE INDEX studio_knowledge_changes_one_undo ON studio.studio_knowledge_changes(location_id, reverts_change_id)
  WHERE reverts_change_id IS NOT NULL;

-- The effect names the exact revision each change created, so undo can prove nothing moved since.
CREATE TABLE studio.studio_knowledge_change_effects (
  location_id text NOT NULL,
  change_id uuid NOT NULL,
  statement_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('created','revised','confirmed','merged','merged_away','undone')),
  previous_revision bigint,
  previous_status text,
  previous_superseded_by uuid,
  new_revision bigint NOT NULL,
  PRIMARY KEY (location_id, change_id, statement_id),
  FOREIGN KEY (location_id, change_id) REFERENCES studio.studio_knowledge_changes(location_id, id),
  FOREIGN KEY (location_id, statement_id, new_revision)
    REFERENCES studio.studio_knowledge_statement_revisions(location_id, statement_id, revision_no),
  FOREIGN KEY (location_id, statement_id, previous_revision)
    REFERENCES studio.studio_knowledge_statement_revisions(location_id, statement_id, revision_no)
);

-- A Link records no revision. Undo marks the link removed and keeps the row as history.
CREATE TABLE studio.studio_knowledge_statement_links (
  location_id text NOT NULL REFERENCES public."Location"(id),
  from_id uuid NOT NULL,
  to_id uuid NOT NULL,
  relation text NOT NULL CHECK (relation IN ('related_to','implements','contrasts_with')),
  evidence jsonb NOT NULL CHECK (jsonb_typeof(evidence) = 'array'),
  added_by_change_id uuid NOT NULL,
  removed_by_change_id uuid,
  PRIMARY KEY (location_id, from_id, to_id, relation, added_by_change_id),
  FOREIGN KEY (location_id, from_id) REFERENCES studio.studio_knowledge_statements(location_id, id),
  FOREIGN KEY (location_id, to_id) REFERENCES studio.studio_knowledge_statements(location_id, id),
  FOREIGN KEY (location_id, added_by_change_id) REFERENCES studio.studio_knowledge_changes(location_id, id),
  FOREIGN KEY (location_id, removed_by_change_id) REFERENCES studio.studio_knowledge_changes(location_id, id),
  CHECK (from_id <> to_id)
);
CREATE UNIQUE INDEX studio_knowledge_statement_links_active
  ON studio.studio_knowledge_statement_links(location_id, from_id, to_id, relation) WHERE removed_by_change_id IS NULL;
CREATE INDEX studio_knowledge_statement_links_incoming ON studio.studio_knowledge_statement_links(location_id, to_id);

-- An overview records the child revisions it used. A late cascade built on older children is rejected.
CREATE TABLE studio.studio_knowledge_overview_stamps (
  location_id text NOT NULL REFERENCES public."Location"(id),
  topic_id uuid NOT NULL,
  generation bigint NOT NULL CHECK (generation > 0),
  children jsonb NOT NULL CHECK (jsonb_typeof(children) = 'object'),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (location_id, topic_id, generation),
  FOREIGN KEY (location_id, topic_id) REFERENCES studio.studio_knowledge_topics(location_id, id)
);

CREATE TRIGGER studio_seal_knowledge_change_effects BEFORE UPDATE OR DELETE ON studio.studio_knowledge_change_effects
  FOR EACH ROW EXECUTE FUNCTION studio.studio_reject_knowledge_history_mutation();
CREATE TRIGGER studio_preserve_knowledge_change_effects BEFORE TRUNCATE ON studio.studio_knowledge_change_effects
  FOR EACH STATEMENT EXECUTE FUNCTION studio.studio_reject_knowledge_history_mutation();
CREATE TRIGGER studio_preserve_knowledge_changes BEFORE DELETE ON studio.studio_knowledge_changes
  FOR EACH ROW EXECUTE FUNCTION studio.studio_reject_knowledge_history_mutation();
CREATE TRIGGER studio_preserve_knowledge_changes_truncate BEFORE TRUNCATE ON studio.studio_knowledge_changes
  FOR EACH STATEMENT EXECUTE FUNCTION studio.studio_reject_knowledge_history_mutation();
CREATE TRIGGER studio_preserve_knowledge_statement_links BEFORE DELETE ON studio.studio_knowledge_statement_links
  FOR EACH ROW EXECUTE FUNCTION studio.studio_reject_knowledge_history_mutation();
CREATE TRIGGER studio_preserve_knowledge_overview_stamps BEFORE UPDATE OR DELETE ON studio.studio_knowledge_overview_stamps
  FOR EACH ROW EXECUTE FUNCTION studio.studio_reject_knowledge_history_mutation();

ALTER TABLE studio.studio_knowledge_changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio.studio_knowledge_change_effects ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio.studio_knowledge_statement_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio.studio_knowledge_overview_stamps ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON studio.studio_knowledge_changes, studio.studio_knowledge_change_effects,
  studio.studio_knowledge_statement_links, studio.studio_knowledge_overview_stamps
  FROM PUBLIC, anon, authenticated, service_role;

-- A new revision may repeat the content of an earlier revision of the same Statement (Confirm, Merge
-- victim and Undo). That content was admitted when it first appeared. The exemption needs the new revision
-- to carry the earlier revision's whole evidence set, so a bare repeat still gets full validation.
CREATE OR REPLACE FUNCTION studio.studio_check_revision_reading_levels() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE allowed uuid[];
BEGIN
  IF NEW.reason='legacy snapshot' AND EXISTS (
    SELECT 1 FROM studio.studio_knowledge_baseline_revisions b
    WHERE (b.location_id,b.statement_id,b.revision_no)=(NEW.location_id,NEW.statement_id,NEW.revision_no)
      AND (b.full_text,b.levels,b.level_state) IS NOT DISTINCT FROM (NEW.full_text,NEW.levels,NEW.level_state)
  ) THEN RETURN NEW; END IF;
  IF EXISTS (
    SELECT 1 FROM studio.studio_knowledge_statement_revisions p
    WHERE (p.location_id,p.statement_id)=(NEW.location_id,NEW.statement_id) AND p.revision_no<NEW.revision_no
      AND (p.full_text,p.levels,p.level_state) IS NOT DISTINCT FROM (NEW.full_text,NEW.levels,NEW.level_state)
      AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_statement_evidence pe
        WHERE (pe.location_id,pe.statement_id,pe.revision_no)=(p.location_id,p.statement_id,p.revision_no)
          AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_statement_evidence ne
            WHERE (ne.location_id,ne.statement_id,ne.revision_no,ne.evidence_id)=(NEW.location_id,NEW.statement_id,NEW.revision_no,pe.evidence_id)))
  ) THEN RETURN NEW; END IF;
  SELECT ARRAY(SELECT e.evidence_id FROM studio.studio_knowledge_statement_evidence e
    WHERE (e.location_id,e.statement_id,e.revision_no)=(NEW.location_id,NEW.statement_id,NEW.revision_no)) INTO allowed;
  IF studio.studio_validate_revision_reading_levels(NEW.full_text,NEW.levels,allowed,true) IS DISTINCT FROM NEW.levels
    OR NEW.levels IS NULL THEN
    RAISE EXCEPTION 'Invalid StatementRevision reading levels' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;

-- Append one immutable revision to a locked Statement and return its number.
CREATE FUNCTION studio.studio_knowledge_append_revision(
  p_location text,p_statement uuid,p_text text,p_levels jsonb,p_level_state text,p_reason text,p_status text,
  p_app text,p_user text
) RETURNS bigint LANGUAGE plpgsql SET search_path='' AS $$
DECLARE next_revision bigint;
BEGIN
  SELECT head_revision+1 INTO STRICT next_revision FROM studio.studio_knowledge_statements
  WHERE location_id=p_location AND id=p_statement;
  INSERT INTO studio.studio_knowledge_statement_revisions
    (location_id,statement_id,revision_no,full_text,levels,level_state,reason,original_status,actor_clerk_user_id,actor_app,created_at)
  VALUES (p_location,p_statement,next_revision,p_text,p_levels,p_level_state,p_reason,p_status,p_user,p_app,clock_timestamp());
  RETURN next_revision;
END $$;

-- Carry an earlier revision's evidence set, with its quote anchors, onto a new revision of the same Statement.
CREATE FUNCTION studio.studio_knowledge_carry_evidence(
  p_location text,p_from_statement uuid,p_from_revision bigint,p_to_statement uuid,p_to_revision bigint
) RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  INSERT INTO studio.studio_knowledge_statement_evidence
    (location_id,statement_id,revision_no,evidence_id,legacy_evidence_id,excerpt_id,source_id,payload,snapshot,
      authority,relation,actor_clerk_user_id,actor_app,captured_at)
  SELECT location_id,p_to_statement,p_to_revision,evidence_id,legacy_evidence_id,excerpt_id,source_id,payload,snapshot,
    authority,relation,actor_clerk_user_id,actor_app,captured_at
  FROM studio.studio_knowledge_statement_evidence
  WHERE (location_id,statement_id,revision_no)=(p_location,p_from_statement,p_from_revision)
  ON CONFLICT DO NOTHING;
  INSERT INTO studio.studio_knowledge_quote_anchors
    (location_id,statement_id,revision_no,evidence_id,status,unit_kind,unit_id,excerpt_id,unit_hash,start_byte,end_byte,quote,
      native_position_verified,reason,created_at,paste_version_id,paste_ordinal)
  SELECT location_id,p_to_statement,p_to_revision,evidence_id,status,unit_kind,unit_id,excerpt_id,unit_hash,start_byte,end_byte,quote,
    native_position_verified,reason,created_at,paste_version_id,paste_ordinal
  FROM studio.studio_knowledge_quote_anchors
  WHERE (location_id,statement_id,revision_no)=(p_location,p_from_statement,p_from_revision)
  ON CONFLICT DO NOTHING;
END $$;

-- Save the receipt's citations on the new revision, then anchor each saved quote to its immutable paste unit.
CREATE FUNCTION studio.studio_knowledge_save_receipt_evidence(
  p_location text,p_statement uuid,p_revision bigint,p_proposal jsonb,p_ids uuid[],p_app text,p_user text,
  p_version uuid,p_ordinal integer,p_receipt uuid
) RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE item jsonb; index integer:=0;
BEGIN
  FOR item IN SELECT value FROM jsonb_array_elements(p_proposal->'evidence') LOOP
    INSERT INTO studio.studio_knowledge_statement_evidence
      (location_id,statement_id,revision_no,evidence_id,payload,snapshot,authority,relation,actor_clerk_user_id,actor_app,captured_at)
    VALUES (p_location,p_statement,p_revision,p_ids[index+1],item->'citation',
      jsonb_build_object('origin','paste','title','Pasted text','submissionId',item#>'{citation,submissionId}',
        'sourceRevisionId',item#>'{citation,sourceRevisionId}','ordinal',item#>'{citation,ordinal}','positionStatus','verified'),
      item->>'authority','supports',p_user,p_app,clock_timestamp());
    PERFORM studio.studio_knowledge_record_paste_proposal_anchor(
      p_location,p_version,p_ordinal,p_receipt,index,p_statement,p_revision,p_ids[index+1]);
    index:=index+1;
  END LOOP;
END $$;

CREATE FUNCTION studio.studio_knowledge_record_effect(
  p_location text,p_change uuid,p_statement uuid,p_role text,p_previous_revision bigint,p_previous_status text,
  p_previous_successor uuid,p_new_revision bigint
) RETURNS void LANGUAGE sql SET search_path='' AS $$
  INSERT INTO studio.studio_knowledge_change_effects
    (location_id,change_id,statement_id,role,previous_revision,previous_status,previous_superseded_by,new_revision)
  VALUES (p_location,p_change,p_statement,p_role,p_previous_revision,p_previous_status,p_previous_successor,p_new_revision)
$$;

-- Apply one stored paste receipt. The receipt ID is the idempotency key. Every expected head is rechecked
-- under the Location's Knowledge lock, including both endpoints of a Merge or Link. A stale head returns a
-- result and writes nothing, so unrelated receipts in the same run still apply.
CREATE FUNCTION studio.studio_knowledge_apply_proposal(
  p_location text,p_app text,p_user text,p_request uuid,p_receipt uuid,p_mode text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_key text:=p_receipt::text;
  ch studio.studio_knowledge_changes%rowtype;
  v_found boolean;
  sec record; proposal jsonb; input jsonb; op text; subject uuid; dest uuid; base jsonb;
  ids uuid[]; target uuid; expected bigint; s studio.studio_knowledge_statements%rowtype;
  stale jsonb:='[]'; change_id uuid; new_id uuid; ev_ids uuid[]; v_levels jsonb; full_text text; rev bigint;
  head studio.studio_knowledge_statement_revisions%rowtype; victim uuid; vrev bigint;
  v studio.studio_knowledge_statement_revisions%rowtype;
  touched jsonb:='{}'; v_cascade jsonb; v_result jsonb; is_conflict boolean;
BEGIN
  IF p_mode IS NULL OR p_mode NOT IN ('auto','owner','dismiss') OR p_request IS NULL OR p_receipt IS NULL THEN
    RAISE EXCEPTION 'Invalid application mode' USING ERRCODE='22023';
  END IF;
  IF NOT studio.studio_knowledge_v2_reader_enabled() THEN
    RAISE EXCEPTION 'Knowledge v2 writes are not active' USING ERRCODE='KW002';
  END IF;
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,p_mode<>'auto');
  -- The same lock order as topic commands. It makes two writers on one head take turns.
  PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0));
  SELECT * INTO ch FROM studio.studio_knowledge_changes WHERE location_id=p_location AND idempotency_key=v_key FOR UPDATE;
  v_found:=FOUND;
  IF v_found AND ch.status IN ('applied','dismissed') THEN
    RETURN ch.result||jsonb_build_object('replayed',true,'undone',ch.undone_by_change_id IS NOT NULL);
  END IF;
  IF v_found AND p_mode='auto' THEN RETURN ch.result||'{"replayed":true}'; END IF;
  IF EXISTS (SELECT 1 FROM studio.studio_knowledge_changes WHERE location_id=p_location AND request_id=p_request
    AND idempotency_key<>v_key) THEN
    RAISE EXCEPTION 'Knowledge request reused' USING ERRCODE='23505';
  END IF;

  SELECT ps.version_id AS version_id,ps.ordinal AS ordinal,p.value AS proposal,sub.subject_id AS subject_id INTO sec
  FROM studio.studio_knowledge_paste_sections ps
  JOIN studio.studio_knowledge_paste_versions pv ON (pv.location_id,pv.id)=(ps.location_id,ps.version_id)
  JOIN studio.studio_knowledge_paste_submissions sub ON (sub.location_id,sub.id)=(pv.location_id,pv.submission_id)
  CROSS JOIN LATERAL jsonb_array_elements(ps.outcomes->'proposals') p(value)
  WHERE ps.location_id=p_location AND ps.outcomes->>'proposalVersion'='1' AND p.value->>'proposalId'=v_key;
  IF NOT FOUND THEN RAISE EXCEPTION 'Update unavailable' USING ERRCODE='P0002'; END IF;
  proposal:=sec.proposal; input:=proposal->'input'; subject:=sec.subject_id;
  op:=input->>'operation'; dest:=(input->>'targetTopicId')::uuid; base:=coalesce(input->'baseVersions','{}');
  is_conflict:=coalesce(input->'conflict'='true'::jsonb,false);
  IF op IS NULL OR op NOT IN ('add','revise','merge','link','confirm') THEN
    RAISE EXCEPTION 'Unsupported stored proposal' USING ERRCODE='22023';
  END IF;

  change_id:=coalesce(ch.id,gen_random_uuid());
  IF p_mode='dismiss' THEN
    v_result:=jsonb_build_object('outcome','dismissed','changeId',change_id,'receiptId',v_key,'kind',op,'replayed',false,'undone',false);
    IF v_found THEN
      UPDATE studio.studio_knowledge_changes SET status='dismissed',mode=p_mode,actor_app=p_app,actor_clerk_user_id=p_user,
        decided_at=clock_timestamp(),result=v_result WHERE location_id=p_location AND id=change_id;
    ELSE
      INSERT INTO studio.studio_knowledge_changes(location_id,id,idempotency_key,request_id,kind,status,subject_id,mode,actor_app,
        actor_clerk_user_id,reason,conflict,receipt,paste_version_id,paste_ordinal,decided_at,result)
      VALUES (p_location,change_id,v_key,p_request,op,'dismissed',subject,p_mode,p_app,p_user,input->>'reason',is_conflict,proposal,
        sec.version_id,sec.ordinal,clock_timestamp(),v_result);
    END IF;
    RETURN v_result;
  END IF;
  -- An equally credible contradiction waits for a decision. Other receipts in the run still apply.
  IF p_mode='auto' AND is_conflict THEN
    v_result:=jsonb_build_object('outcome','pending','reason','conflict','changeId',change_id,'receiptId',v_key,'kind',op,
      'replayed',false,'undone',false);
    INSERT INTO studio.studio_knowledge_changes(location_id,id,idempotency_key,request_id,kind,status,subject_id,mode,actor_app,
      actor_clerk_user_id,reason,conflict,receipt,paste_version_id,paste_ordinal,result)
    VALUES (p_location,change_id,v_key,p_request,op,'pending',subject,p_mode,p_app,p_user,input->>'reason',true,proposal,
      sec.version_id,sec.ordinal,v_result);
    RETURN v_result;
  END IF;

  ids:=ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(coalesce(input->'targetIds','[]')));
  IF cardinality(ids)<>(SELECT count(DISTINCT x) FROM unnest(ids) AS t(x))
    OR (CASE op WHEN 'add' THEN cardinality(ids)<>0 WHEN 'merge' THEN cardinality(ids)<2
        WHEN 'link' THEN cardinality(ids)<>2 ELSE cardinality(ids)<>1 END) THEN
    RAISE EXCEPTION 'Missing or invalid affected statements' USING ERRCODE='22023';
  END IF;
  -- Lock every affected Statement in a fixed order, then compare each expected head.
  PERFORM 1 FROM studio.studio_knowledge_statements WHERE location_id=p_location AND id=ANY(ids) ORDER BY id FOR UPDATE;
  FOREACH target IN ARRAY ids LOOP
    expected:=CASE WHEN jsonb_typeof(base->target::text)='number' THEN (base->>target::text)::bigint END;
    IF expected IS NULL THEN RAISE EXCEPTION 'An expected revision is required for every affected statement' USING ERRCODE='22023'; END IF;
    SELECT * INTO s FROM studio.studio_knowledge_statements WHERE location_id=p_location AND id=target;
    IF NOT FOUND OR s.subject_id IS DISTINCT FROM subject OR s.status<>'approved' OR s.superseded_by IS NOT NULL
      OR s.head_revision<>expected OR NOT studio.studio_knowledge_code_current(p_location,target)
      OR (target=ids[1] AND s.topic_id IS DISTINCT FROM dest) THEN
      stale:=stale||jsonb_build_array(jsonb_build_object('id',target,'expectedRevision',expected,
        'currentRevision',s.head_revision,'status',s.status));
    END IF;
  END LOOP;
  IF studio.studio_knowledge_agent_path(p_location,subject,dest) IS NULL THEN
    stale:=stale||jsonb_build_array(jsonb_build_object('id',dest,'reason','topic'));
  END IF;
  IF jsonb_array_length(stale)>0 THEN
    RETURN jsonb_build_object('outcome','stale','receiptId',v_key,'kind',op,'stale',stale,'replayed',false);
  END IF;

  IF v_found THEN
    UPDATE studio.studio_knowledge_changes SET status='applied',mode=p_mode,actor_app=p_app,actor_clerk_user_id=p_user,
      decided_at=clock_timestamp() WHERE location_id=p_location AND id=change_id;
  ELSE
    INSERT INTO studio.studio_knowledge_changes(location_id,id,idempotency_key,request_id,kind,status,subject_id,mode,actor_app,
      actor_clerk_user_id,reason,conflict,receipt,paste_version_id,paste_ordinal,decided_at)
    VALUES (p_location,change_id,v_key,p_request,op,'applied',subject,p_mode,p_app,p_user,input->>'reason',is_conflict,proposal,
      sec.version_id,sec.ordinal,clock_timestamp());
  END IF;

  ev_ids:=ARRAY(SELECT gen_random_uuid() FROM jsonb_array_elements(proposal->'evidence'));
  IF op IN ('add','revise','merge') THEN
    full_text:=input->>'text';
    v_levels:=studio.studio_validate_revision_reading_levels(full_text,input->'levels',ev_ids,true,ev_ids);
    IF v_levels IS NULL THEN RAISE EXCEPTION 'Invalid cited reading levels' USING ERRCODE='22023'; END IF;
  END IF;

  IF op='add' THEN
    new_id:=gen_random_uuid();
    INSERT INTO studio.studio_knowledge_statements(location_id,id,subject_id,topic_id,status,authority,valid_from,payload,head_revision)
    VALUES (p_location,new_id,subject,dest,'approved',proposal#>>'{evidence,0,authority}',clock_timestamp(),
      jsonb_build_object('kind','claim','origin','paste','changeId',change_id),1);
    INSERT INTO studio.studio_knowledge_statement_revisions
      (location_id,statement_id,revision_no,full_text,levels,level_state,reason,original_status,actor_clerk_user_id,actor_app,created_at)
    VALUES (p_location,new_id,1,full_text,v_levels,'current',input->>'reason','approved',p_user,p_app,clock_timestamp());
    PERFORM studio.studio_knowledge_save_receipt_evidence(p_location,new_id,1,proposal,ev_ids,p_app,p_user,sec.version_id,sec.ordinal,p_receipt);
    PERFORM studio.studio_knowledge_record_effect(p_location,change_id,new_id,'created',NULL,NULL,NULL,1);
    touched:=jsonb_build_object(new_id::text,1);
  ELSIF op='revise' THEN
    target:=ids[1];
    rev:=studio.studio_knowledge_append_revision(p_location,target,full_text,v_levels,'current',input->>'reason','approved',p_app,p_user);
    PERFORM studio.studio_knowledge_save_receipt_evidence(p_location,target,rev,proposal,ev_ids,p_app,p_user,sec.version_id,sec.ordinal,p_receipt);
    UPDATE studio.studio_knowledge_statements SET head_revision=rev WHERE location_id=p_location AND id=target;
    PERFORM studio.studio_knowledge_record_effect(p_location,change_id,target,'revised',rev-1,'approved',NULL,rev);
    touched:=jsonb_build_object(target::text,rev);
  ELSIF op='confirm' THEN
    -- Same text and levels, and the earlier evidence set plus the new citations.
    target:=ids[1];
    SELECT r.* INTO head FROM studio.studio_knowledge_statement_revisions r JOIN studio.studio_knowledge_statements st
      ON (st.location_id,st.id,st.head_revision)=(r.location_id,r.statement_id,r.revision_no)
    WHERE st.location_id=p_location AND st.id=target;
    rev:=studio.studio_knowledge_append_revision(p_location,target,head.full_text,head.levels,head.level_state,
      input->>'reason','approved',p_app,p_user);
    PERFORM studio.studio_knowledge_carry_evidence(p_location,target,head.revision_no,target,rev);
    PERFORM studio.studio_knowledge_save_receipt_evidence(p_location,target,rev,proposal,ev_ids,p_app,p_user,sec.version_id,sec.ordinal,p_receipt);
    UPDATE studio.studio_knowledge_statements SET head_revision=rev WHERE location_id=p_location AND id=target;
    PERFORM studio.studio_knowledge_record_effect(p_location,change_id,target,'confirmed',head.revision_no,'approved',NULL,rev);
    touched:=jsonb_build_object(target::text,rev);
  ELSIF op='merge' THEN
    target:=ids[1];
    SELECT r.* INTO head FROM studio.studio_knowledge_statement_revisions r JOIN studio.studio_knowledge_statements st
      ON (st.location_id,st.id,st.head_revision)=(r.location_id,r.statement_id,r.revision_no)
    WHERE st.location_id=p_location AND st.id=target;
    rev:=studio.studio_knowledge_append_revision(p_location,target,full_text,v_levels,'current',input->>'reason','approved',p_app,p_user);
    PERFORM studio.studio_knowledge_carry_evidence(p_location,target,head.revision_no,target,rev);
    FOREACH victim IN ARRAY ids[2:] LOOP
      SELECT r.* INTO v FROM studio.studio_knowledge_statement_revisions r JOIN studio.studio_knowledge_statements st
        ON (st.location_id,st.id,st.head_revision)=(r.location_id,r.statement_id,r.revision_no)
      WHERE st.location_id=p_location AND st.id=victim;
      PERFORM studio.studio_knowledge_carry_evidence(p_location,victim,v.revision_no,target,rev);
    END LOOP;
    PERFORM studio.studio_knowledge_save_receipt_evidence(p_location,target,rev,proposal,ev_ids,p_app,p_user,sec.version_id,sec.ordinal,p_receipt);
    UPDATE studio.studio_knowledge_statements SET head_revision=rev WHERE location_id=p_location AND id=target;
    PERFORM studio.studio_knowledge_record_effect(p_location,change_id,target,'merged',head.revision_no,'approved',NULL,rev);
    touched:=jsonb_build_object(target::text,rev);
    FOREACH victim IN ARRAY ids[2:] LOOP
      SELECT r.* INTO v FROM studio.studio_knowledge_statement_revisions r JOIN studio.studio_knowledge_statements st
        ON (st.location_id,st.id,st.head_revision)=(r.location_id,r.statement_id,r.revision_no)
      WHERE st.location_id=p_location AND st.id=victim;
      vrev:=studio.studio_knowledge_append_revision(p_location,victim,v.full_text,v.levels,v.level_state,
        input->>'reason','superseded',p_app,p_user);
      PERFORM studio.studio_knowledge_carry_evidence(p_location,victim,v.revision_no,victim,vrev);
      UPDATE studio.studio_knowledge_statements SET status='superseded',superseded_by=target,head_revision=vrev
      WHERE location_id=p_location AND id=victim;
      PERFORM studio.studio_knowledge_record_effect(p_location,change_id,victim,'merged_away',v.revision_no,'approved',NULL,vrev);
      touched:=touched||jsonb_build_object(victim::text,vrev);
    END LOOP;
  ELSE
    -- A Link keeps both endpoints unchanged. Both heads were compared above.
    INSERT INTO studio.studio_knowledge_statement_links(location_id,from_id,to_id,relation,evidence,added_by_change_id)
    VALUES (p_location,ids[1],ids[2],input->>'relation',proposal->'evidence',change_id) ON CONFLICT DO NOTHING;
  END IF;

  IF touched<>'{}' THEN
    -- Mark the affected overviews stale and record the child revisions the next cascade must still match.
    PERFORM studio.studio_mark_knowledge_briefs_stale(p_location,ARRAY[dest]);
  END IF;
  v_cascade:=jsonb_build_object('topics',coalesce((SELECT jsonb_agg(a.id ORDER BY a.id) FROM (
    WITH RECURSIVE up AS (
      SELECT id,parent_id FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=dest
      UNION SELECT t.id,t.parent_id FROM studio.studio_knowledge_topics t JOIN up ON up.parent_id=t.id WHERE t.location_id=p_location
    ) SELECT id FROM up) a),'[]'),'children',touched);
  v_result:=jsonb_build_object('outcome','applied','changeId',change_id,'receiptId',v_key,'kind',op,
    'statementId',coalesce(new_id,ids[1]),'statements',touched,'cascade',v_cascade,'replayed',false,'undone',false);
  UPDATE studio.studio_knowledge_changes SET result=v_result,cascade=v_cascade WHERE location_id=p_location AND id=change_id;
  RETURN v_result;
END $$;

-- Apply every receipt of one saved section in order. A stale or failed receipt never blocks an unrelated one.
CREATE FUNCTION studio.studio_knowledge_apply_section(
  p_location text,p_app text,p_user text,p_request uuid,p_version uuid,p_ordinal integer,p_mode text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE receipt uuid; outcomes jsonb:='[]';
BEGIN
  FOR receipt IN SELECT (p.value->>'proposalId')::uuid
    FROM studio.studio_knowledge_paste_sections s CROSS JOIN LATERAL jsonb_array_elements(s.outcomes->'proposals') p(value)
    WHERE (s.location_id,s.version_id,s.ordinal)=(p_location,p_version,p_ordinal) AND s.outcomes->>'proposalVersion'='1'
    ORDER BY p.value->>'proposalId'
  LOOP
    BEGIN
      outcomes:=outcomes||jsonb_build_array(studio.studio_knowledge_apply_proposal(
        p_location,p_app,p_user,md5(p_request::text||':'||receipt::text)::uuid,receipt,p_mode));
    EXCEPTION WHEN OTHERS THEN
      IF SQLSTATE IN ('42501','KW002') THEN RAISE; END IF;
      outcomes:=outcomes||jsonb_build_array(jsonb_build_object('outcome','error','receiptId',receipt,'code',SQLSTATE,'message',SQLERRM));
    END;
  END LOOP;
  RETURN jsonb_build_object('outcomes',outcomes);
END $$;

-- Undo is a new recorded change. It appends revisions that restore each earlier head and its evidence set.
-- Nothing is deleted. It applies only while every affected head is still the revision the change created.
CREATE FUNCTION studio.studio_knowledge_undo_change(
  p_location text,p_app text,p_user text,p_request uuid,p_key text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  ch studio.studio_knowledge_changes%rowtype; prior studio.studio_knowledge_changes%rowtype;
  e studio.studio_knowledge_change_effects%rowtype; s studio.studio_knowledge_statements%rowtype;
  r studio.studio_knowledge_statement_revisions%rowtype; undo_id uuid:=gen_random_uuid();
  stale jsonb:='[]'; rev bigint; touched jsonb:='{}'; v_result jsonb; topics uuid[];
BEGIN
  IF p_request IS NULL OR p_key IS NULL THEN RAISE EXCEPTION 'Invalid undo request' USING ERRCODE='22023'; END IF;
  IF NOT studio.studio_knowledge_v2_reader_enabled() THEN
    RAISE EXCEPTION 'Knowledge v2 writes are not active' USING ERRCODE='KW002';
  END IF;
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
  PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0));
  SELECT * INTO ch FROM studio.studio_knowledge_changes WHERE location_id=p_location AND idempotency_key=p_key FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Update unavailable' USING ERRCODE='P0002'; END IF;
  SELECT * INTO prior FROM studio.studio_knowledge_changes WHERE location_id=p_location AND request_id=p_request;
  IF FOUND THEN
    IF prior.reverts_change_id IS DISTINCT FROM ch.id THEN RAISE EXCEPTION 'Knowledge request reused' USING ERRCODE='23505'; END IF;
    RETURN prior.result||'{"replayed":true}';
  END IF;
  IF ch.kind='undo' OR ch.status<>'applied' THEN
    RAISE EXCEPTION 'Only an applied change can be undone' USING ERRCODE='40001';
  END IF;
  IF ch.undone_by_change_id IS NOT NULL THEN
    RETURN jsonb_build_object('outcome','already_undone','changeId',ch.id,'undoChangeId',ch.undone_by_change_id,'replayed',true);
  END IF;
  PERFORM 1 FROM studio.studio_knowledge_statements st WHERE st.location_id=p_location AND st.id IN (
    SELECT statement_id FROM studio.studio_knowledge_change_effects WHERE location_id=p_location AND change_id=ch.id)
  ORDER BY st.id FOR UPDATE;
  FOR e IN SELECT * FROM studio.studio_knowledge_change_effects WHERE location_id=p_location AND change_id=ch.id ORDER BY statement_id LOOP
    SELECT * INTO s FROM studio.studio_knowledge_statements WHERE location_id=p_location AND id=e.statement_id;
    IF s.head_revision<>e.new_revision THEN
      stale:=stale||jsonb_build_array(jsonb_build_object('id',e.statement_id,'expectedRevision',e.new_revision,'currentRevision',s.head_revision));
    END IF;
  END LOOP;
  IF jsonb_array_length(stale)>0 THEN
    RETURN jsonb_build_object('outcome','stale','changeId',ch.id,'stale',stale,'replayed',false);
  END IF;

  INSERT INTO studio.studio_knowledge_changes(location_id,id,idempotency_key,request_id,kind,status,subject_id,mode,actor_app,
    actor_clerk_user_id,reason,reverts_change_id,decided_at)
  VALUES (p_location,undo_id,'undo:'||ch.id,p_request,'undo','applied',ch.subject_id,'owner',p_app,p_user,
    'Undo of change '||ch.id,ch.id,clock_timestamp());
  FOR e IN SELECT * FROM studio.studio_knowledge_change_effects WHERE location_id=p_location AND change_id=ch.id ORDER BY statement_id LOOP
    SELECT * INTO s FROM studio.studio_knowledge_statements WHERE location_id=p_location AND id=e.statement_id;
    -- A created Statement returns to its first text but leaves the approved set. Others return to the earlier head.
    SELECT * INTO r FROM studio.studio_knowledge_statement_revisions
    WHERE (location_id,statement_id,revision_no)=(p_location,e.statement_id,coalesce(e.previous_revision,e.new_revision));
    rev:=studio.studio_knowledge_append_revision(p_location,e.statement_id,r.full_text,r.levels,r.level_state,
      'Undo of change '||ch.id,CASE WHEN e.previous_revision IS NULL THEN 'superseded' ELSE coalesce(e.previous_status,'approved') END,
      p_app,p_user);
    PERFORM studio.studio_knowledge_carry_evidence(p_location,e.statement_id,r.revision_no,e.statement_id,rev);
    UPDATE studio.studio_knowledge_statements SET
      status=CASE WHEN e.previous_revision IS NULL THEN 'superseded' ELSE coalesce(e.previous_status,'approved') END,
      superseded_by=CASE WHEN e.previous_revision IS NULL THEN NULL ELSE e.previous_superseded_by END,head_revision=rev
    WHERE location_id=p_location AND id=e.statement_id;
    PERFORM studio.studio_knowledge_record_effect(p_location,undo_id,e.statement_id,'undone',e.new_revision,s.status,s.superseded_by,rev);
    touched:=touched||jsonb_build_object(e.statement_id::text,rev);
  END LOOP;
  UPDATE studio.studio_knowledge_statement_links SET removed_by_change_id=undo_id
  WHERE location_id=p_location AND added_by_change_id=ch.id AND removed_by_change_id IS NULL;
  UPDATE studio.studio_knowledge_changes SET undone_by_change_id=undo_id WHERE location_id=p_location AND id=ch.id;
  IF touched<>'{}' THEN
    PERFORM studio.studio_mark_knowledge_briefs_stale(p_location,ARRAY(
      SELECT DISTINCT topic_id FROM studio.studio_knowledge_statements WHERE location_id=p_location AND id::text IN (SELECT jsonb_object_keys(touched))));
  END IF;
  v_result:=jsonb_build_object('outcome','undone','changeId',undo_id,'revertsChangeId',ch.id,'receiptId',p_key,'statements',touched,
    'cascade',jsonb_build_object('children',touched),'replayed',false);
  UPDATE studio.studio_knowledge_changes SET result=v_result,cascade=v_result->'cascade' WHERE location_id=p_location AND id=undo_id;
  RETURN v_result;
END $$;

-- A cascade (overview regeneration) names the child revisions it used. It is accepted only while those are
-- still the current heads, and a later stamp never moves back to older children.
CREATE FUNCTION studio.studio_knowledge_record_overview_stamp(p_location text,p_topic uuid,p_children jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_current jsonb; last_stamp studio.studio_knowledge_overview_stamps%rowtype;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0));
  IF NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=p_topic) THEN
    RAISE EXCEPTION 'Topic unavailable' USING ERRCODE='P0002';
  END IF;
  v_current:=jsonb_build_object(
    'statements',coalesce((SELECT jsonb_object_agg(id::text,head_revision) FROM studio.studio_knowledge_statements
      WHERE location_id=p_location AND topic_id=p_topic AND status='approved' AND superseded_by IS NULL),'{}'),
    'topics',coalesce((SELECT jsonb_object_agg(t.id::text,coalesce((SELECT max(generation) FROM studio.studio_knowledge_overview_stamps o
      WHERE o.location_id=t.location_id AND o.topic_id=t.id),0)) FROM studio.studio_knowledge_topics t
      WHERE t.location_id=p_location AND t.parent_id=p_topic),'{}'));
  IF p_children IS DISTINCT FROM v_current THEN
    RETURN jsonb_build_object('outcome','stale','current',v_current);
  END IF;
  SELECT * INTO last_stamp FROM studio.studio_knowledge_overview_stamps WHERE location_id=p_location AND topic_id=p_topic
  ORDER BY generation DESC LIMIT 1;
  IF FOUND AND last_stamp.children=v_current THEN
    RETURN jsonb_build_object('outcome','unchanged','generation',last_stamp.generation);
  END IF;
  INSERT INTO studio.studio_knowledge_overview_stamps(location_id,topic_id,generation,children)
  VALUES (p_location,p_topic,coalesce(last_stamp.generation,0)+1,v_current);
  RETURN jsonb_build_object('outcome','accepted','generation',coalesce(last_stamp.generation,0)+1);
END $$;

-- Linked sections now include versioned links.
DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_knowledge_read_v2(text,uuid,text,jsonb)'::regprocedure);
  patched:=replace(def,$old$SELECT other.id FROM studio.studio_knowledge_insight_entities l$old$,
    $new$SELECT other.id FROM studio.studio_knowledge_statement_links sl
         JOIN studio.studio_knowledge_statement_heads other ON other.location_id=sl.location_id
           AND other.id=CASE WHEN sl.from_id=i.id THEN sl.to_id ELSE sl.from_id END
         WHERE sl.location_id=p_location AND (sl.from_id=i.id OR sl.to_id=i.id) AND sl.removed_by_change_id IS NULL
           AND other.subject_id = p_subject AND other.status='approved' AND other.superseded_by IS NULL
           AND studio.studio_knowledge_code_current(p_location,other.id)
         UNION
         SELECT other.id FROM studio.studio_knowledge_insight_entities l$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing linked-section branch'; END IF;
  EXECUTE patched;

  -- Moves and merges of topics place versioned Statements with their topics.
  def:=pg_get_functiondef('studio.studio_knowledge_tree_command(text,text,text,uuid,text,jsonb)'::regprocedure);
  patched:=replace(def,$old$UPDATE studio.studio_knowledge_insights SET subject_id=v_id,version=version+1 WHERE location_id=p_location AND topic_id=v_id;$old$,
    $new$UPDATE studio.studio_knowledge_statements SET subject_id=v_id WHERE location_id=p_location AND topic_id=v_id;
   IF NOT studio.studio_knowledge_v2_reader_enabled() THEN
    UPDATE studio.studio_knowledge_insights SET subject_id=v_id,version=version+1 WHERE location_id=p_location AND topic_id=v_id;
   END IF;$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing subject placement update'; END IF;
  def:=patched;
  patched:=replace(def,$old$UPDATE studio.studio_knowledge_insights SET topic_id=v_dest.id,version=version+1 WHERE location_id=p_location AND topic_id=v_id;$old$,
    $new$UPDATE studio.studio_knowledge_statements SET topic_id=v_dest.id WHERE location_id=p_location AND topic_id=v_id;
    IF NOT studio.studio_knowledge_v2_reader_enabled() THEN
     UPDATE studio.studio_knowledge_insights SET topic_id=v_dest.id,version=version+1 WHERE location_id=p_location AND topic_id=v_id;
    END IF;$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing merge placement update'; END IF;
  EXECUTE patched;
END $migration$;

-- Proposal staging compares expected heads against the active store. Before cutover that is the legacy
-- takeaway table. After cutover it is the Statement heads, so a fresh comparison sees every versioned change.
CREATE FUNCTION studio.studio_knowledge_head_source(p_location text)
RETURNS TABLE(location_id text,id uuid,version bigint,statement text,topic_id uuid,subject_id uuid,status text,superseded_by uuid)
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT h.location_id,h.id,h.version,h.statement,h.topic_id,h.subject_id,h.status,h.superseded_by
  FROM studio.studio_knowledge_statement_heads h WHERE studio.studio_knowledge_v2_reader_enabled() AND h.location_id=p_location
  UNION ALL
  SELECT i.location_id,i.id,i.version,i.statement,i.topic_id,i.subject_id,i.status,i.superseded_by
  FROM studio.studio_knowledge_insights i WHERE NOT studio.studio_knowledge_v2_reader_enabled() AND i.location_id=p_location
$$;
REVOKE ALL ON FUNCTION studio.studio_knowledge_head_source(text) FROM PUBLIC, anon, authenticated, service_role;

DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_knowledge_agent_proposal(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)'::regprocedure);
  patched:=replace(def,$old$FROM studio.studio_knowledge_insights i WHERE i.location_id=j.location_id AND i.subject_id=subject$old$,
    $new$FROM studio.studio_knowledge_head_source(j.location_id) i WHERE i.location_id=j.location_id AND i.subject_id=subject$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing proposal target head lookup'; END IF;
  EXECUTE patched;
  def:=pg_get_functiondef('studio.studio_knowledge_paste_proposal(studio.studio_jobs,studio.studio_knowledge_paste_runs,studio.studio_knowledge_paste_units,uuid,jsonb)'::regprocedure);
  patched:=replace(def,$old$FROM studio.studio_knowledge_insights i WHERE i.location_id=j.location_id AND i.subject_id=subject$old$,
    $new$FROM studio.studio_knowledge_head_source(j.location_id) i WHERE i.location_id=j.location_id AND i.subject_id=subject$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing compared head check'; END IF;
  EXECUTE patched;
END $migration$;

-- Writer barrier. After cutover the legacy takeaway tables are closed to every writer that has not moved to
-- the versioned commands. Reads and deletes are unaffected. Each blocked entry point fails with KW001.
CREATE FUNCTION studio.studio_knowledge_legacy_writer_barrier() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF studio.studio_knowledge_v2_reader_enabled() THEN
    RAISE EXCEPTION 'Knowledge changes use the versioned Statement commands' USING ERRCODE='KW001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER studio_a_knowledge_writer_barrier BEFORE INSERT OR UPDATE ON studio.studio_knowledge_insights
  FOR EACH ROW EXECUTE FUNCTION studio.studio_knowledge_legacy_writer_barrier();
CREATE TRIGGER studio_a_knowledge_writer_barrier BEFORE INSERT OR UPDATE ON studio.studio_knowledge_evidence
  FOR EACH ROW EXECUTE FUNCTION studio.studio_knowledge_legacy_writer_barrier();
CREATE TRIGGER studio_a_knowledge_writer_barrier BEFORE INSERT OR UPDATE ON studio.studio_knowledge_takeaway_links
  FOR EACH ROW EXECUTE FUNCTION studio.studio_knowledge_legacy_writer_barrier();
CREATE TRIGGER studio_a_knowledge_writer_barrier BEFORE INSERT OR UPDATE ON studio.studio_knowledge_insight_entities
  FOR EACH ROW EXECUTE FUNCTION studio.studio_knowledge_legacy_writer_barrier();
CREATE TRIGGER studio_a_knowledge_writer_barrier BEFORE INSERT OR UPDATE ON studio.studio_knowledge_reading_levels
  FOR EACH ROW WHEN (NEW.target_kind='takeaway') EXECUTE FUNCTION studio.studio_knowledge_legacy_writer_barrier();

-- Route the existing commands. Before cutover they run unchanged. Afterwards a stored paste receipt uses the
-- versioned writer. A legacy update row is blocked, except a pure topic creation that touches no Statement.
ALTER FUNCTION studio.studio_apply_knowledge_update(text,text,text,uuid,uuid,text,jsonb)
  RENAME TO studio_apply_knowledge_update_before_v2;
REVOKE ALL ON FUNCTION studio.studio_apply_knowledge_update_before_v2(text,text,text,uuid,uuid,text,jsonb) FROM PUBLIC, anon, authenticated, service_role;
CREATE FUNCTION studio.studio_apply_knowledge_update(
  p_location text,p_app text,p_user text,p_request uuid,p_update uuid,p_mode text,p_edits jsonb DEFAULT '{}'
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE op text; known boolean;
BEGIN
  IF NOT studio.studio_knowledge_v2_reader_enabled() THEN
    RETURN studio.studio_apply_knowledge_update_before_v2(p_location,p_app,p_user,p_request,p_update,p_mode,p_edits);
  END IF;
  SELECT true,pilot_change#>>'{input,operation}' INTO known,op FROM studio.studio_knowledge_updates
  WHERE location_id=p_location AND id=p_update;
  IF known THEN
    IF op='create_topic' THEN
      RETURN studio.studio_apply_knowledge_update_before_v2(p_location,p_app,p_user,p_request,p_update,p_mode,p_edits);
    END IF;
    RAISE EXCEPTION 'Legacy update proposals are closed. Compare the Statement again.' USING ERRCODE='KW001';
  END IF;
  IF jsonb_typeof(p_edits) IS DISTINCT FROM 'object' OR p_edits<>'{}' THEN
    RAISE EXCEPTION 'Stored paste proposals cannot be edited before applying' USING ERRCODE='22023';
  END IF;
  RETURN studio.studio_knowledge_apply_proposal(p_location,p_app,p_user,p_request,p_update,p_mode);
END $$;

CREATE OR REPLACE FUNCTION studio.studio_undo_knowledge_update(p_location text,p_app text,p_user text,p_request uuid,p_update uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NOT studio.studio_knowledge_v2_reader_enabled() THEN
    RETURN studio.studio_knowledge_update_command(p_location,p_app,p_user,p_request,p_update,'undo','{}');
  END IF;
  IF EXISTS (SELECT 1 FROM studio.studio_knowledge_changes WHERE location_id=p_location AND idempotency_key=p_update::text) THEN
    RETURN studio.studio_knowledge_undo_change(p_location,p_app,p_user,p_request,p_update::text);
  END IF;
  RAISE EXCEPTION 'Legacy update proposals are closed. Compare the Statement again.' USING ERRCODE='KW001';
END $$;

CREATE OR REPLACE FUNCTION studio.studio_dismiss_knowledge_update(p_location text,p_app text,p_user text,p_request uuid,p_update uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF studio.studio_knowledge_v2_reader_enabled() AND NOT EXISTS (
    SELECT 1 FROM studio.studio_knowledge_updates WHERE location_id=p_location AND id=p_update) THEN
    RETURN studio.studio_knowledge_apply_proposal(p_location,p_app,p_user,p_request,p_update,'dismiss');
  END IF;
  RETURN studio.studio_knowledge_update_command(p_location,p_app,p_user,p_request,p_update,'dismiss','{}');
END $$;

REVOKE ALL ON FUNCTION
  studio.studio_knowledge_append_revision(text,uuid,text,jsonb,text,text,text,text,text),
  studio.studio_knowledge_carry_evidence(text,uuid,bigint,uuid,bigint),
  studio.studio_knowledge_save_receipt_evidence(text,uuid,bigint,jsonb,uuid[],text,text,uuid,integer,uuid),
  studio.studio_knowledge_record_effect(text,uuid,uuid,text,bigint,text,uuid,bigint),
  studio.studio_knowledge_legacy_writer_barrier(),
  studio.studio_knowledge_apply_proposal(text,text,text,uuid,uuid,text),
  studio.studio_knowledge_apply_section(text,text,text,uuid,uuid,integer,text),
  studio.studio_knowledge_undo_change(text,text,text,uuid,text),
  studio.studio_knowledge_record_overview_stamp(text,uuid,jsonb),
  studio.studio_apply_knowledge_update(text,text,text,uuid,uuid,text,jsonb),
  studio.studio_undo_knowledge_update(text,text,text,uuid,uuid),
  studio.studio_dismiss_knowledge_update(text,text,text,uuid,uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION
  studio.studio_knowledge_apply_proposal(text,text,text,uuid,uuid,text),
  studio.studio_knowledge_apply_section(text,text,text,uuid,uuid,integer,text),
  studio.studio_knowledge_undo_change(text,text,text,uuid,text),
  studio.studio_knowledge_record_overview_stamp(text,uuid,jsonb),
  studio.studio_apply_knowledge_update(text,text,text,uuid,uuid,text,jsonb),
  studio.studio_undo_knowledge_update(text,text,text,uuid,uuid),
  studio.studio_dismiss_knowledge_update(text,text,text,uuid,uuid)
  TO service_role;
