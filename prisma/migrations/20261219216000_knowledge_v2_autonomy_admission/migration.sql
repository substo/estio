-- Knowledge v2 slice 1.6: server autonomy and route admission. The reader gate stays off.
-- 1. Learning modes: a subject default (Automatic when unset) and a per-source override. Ask first stages a proposal for
--    in-place review. A conflict always stays pending. A proposal that cites several sources follows the strictest one.
-- 2. Authority: only members the Location marked as decision-makers resolve a conflict. A paste or membership never does.
-- 3. Cross-account execution: a personal subscription runs another member's unattended paste job only after its owner opted in.
-- 4. Links: entity links and takeaway links are carried into the versioned model by the baseline, and a merge keeps them.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Learning modes
CREATE TABLE studio.studio_knowledge_learning_modes (
  location_id text NOT NULL REFERENCES public."Location"(id) ON DELETE CASCADE,
  subject_id uuid NOT NULL,
  source_id uuid,
  mode text NOT NULL CHECK (mode IN ('auto','ask')),
  set_by_app text NOT NULL CHECK (set_by_app IN ('estio','substo')),
  set_by_clerk_user_id text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (location_id, subject_id) REFERENCES studio.studio_knowledge_topics(location_id, id) ON DELETE CASCADE,
  FOREIGN KEY (location_id, source_id) REFERENCES studio.studio_knowledge_subject_sources(location_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX studio_knowledge_learning_modes_subject ON studio.studio_knowledge_learning_modes(location_id, subject_id)
  WHERE source_id IS NULL;
CREATE UNIQUE INDEX studio_knowledge_learning_modes_source ON studio.studio_knowledge_learning_modes(location_id, subject_id, source_id)
  WHERE source_id IS NOT NULL;

-- 2. Decision-makers: the only members who hold owner authority over a contradiction.
CREATE TABLE studio.studio_knowledge_decision_makers (
  location_id text NOT NULL REFERENCES public."Location"(id) ON DELETE CASCADE,
  app text NOT NULL CHECK (app IN ('estio','substo')),
  clerk_user_id text NOT NULL CHECK (btrim(clerk_user_id) <> ''),
  designated_by_app text NOT NULL CHECK (designated_by_app IN ('estio','substo')),
  designated_by_clerk_user_id text NOT NULL,
  designated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  revoked_at timestamptz,
  PRIMARY KEY (location_id, app, clerk_user_id)
);

-- 3. A member's explicit permission for their own subscription to run other members' unattended Location jobs.
CREATE TABLE studio.studio_knowledge_subscription_optins (
  location_id text NOT NULL REFERENCES public."Location"(id) ON DELETE CASCADE,
  app text NOT NULL CHECK (app IN ('estio','substo')),
  clerk_user_id text NOT NULL CHECK (btrim(clerk_user_id) <> ''),
  opted_in_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  revoked_at timestamptz,
  PRIMARY KEY (location_id, app, clerk_user_id)
);

-- 4. Entity links of Statements. A baseline row copies a legacy link. A change row is added by a merge and removed by its undo.
CREATE TABLE studio.studio_knowledge_statement_entities (
  location_id text NOT NULL REFERENCES public."Location"(id),
  statement_id uuid NOT NULL,
  entity_id uuid NOT NULL,
  role text NOT NULL,
  origin text NOT NULL CHECK (origin IN ('baseline','change')),
  added_by_change_id uuid,
  removed_by_change_id uuid,
  PRIMARY KEY (location_id, statement_id, entity_id, role),
  FOREIGN KEY (location_id, statement_id) REFERENCES studio.studio_knowledge_statements(location_id, id),
  FOREIGN KEY (location_id, entity_id) REFERENCES studio.studio_knowledge_entities(location_id, id),
  FOREIGN KEY (location_id, added_by_change_id) REFERENCES studio.studio_knowledge_changes(location_id, id),
  FOREIGN KEY (location_id, removed_by_change_id) REFERENCES studio.studio_knowledge_changes(location_id, id),
  CHECK ((origin = 'baseline') = (added_by_change_id IS NULL))
);
CREATE INDEX studio_knowledge_statement_entities_entity ON studio.studio_knowledge_statement_entities(location_id, entity_id);
CREATE TRIGGER studio_preserve_knowledge_statement_entities BEFORE DELETE ON studio.studio_knowledge_statement_entities
  FOR EACH ROW EXECUTE FUNCTION studio.studio_reject_knowledge_history_mutation();

ALTER TABLE studio.studio_knowledge_changes DROP CONSTRAINT studio_knowledge_changes_kind_check;
ALTER TABLE studio.studio_knowledge_changes ADD CONSTRAINT studio_knowledge_changes_kind_check
  CHECK (kind IN ('add','revise','merge','link','confirm','undo','baseline'));

ALTER TABLE studio.studio_knowledge_learning_modes ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio.studio_knowledge_decision_makers ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio.studio_knowledge_subscription_optins ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio.studio_knowledge_statement_entities ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON studio.studio_knowledge_learning_modes, studio.studio_knowledge_decision_makers,
  studio.studio_knowledge_subscription_optins, studio.studio_knowledge_statement_entities FROM PUBLIC, anon, authenticated, service_role;

-- Readers see both the legacy rows and the versioned rows through one shape.
CREATE VIEW studio.studio_knowledge_entity_links AS
  SELECT location_id, insight_id, entity_id, role FROM studio.studio_knowledge_insight_entities
  UNION
  SELECT location_id, statement_id, entity_id, role FROM studio.studio_knowledge_statement_entities WHERE removed_by_change_id IS NULL;
REVOKE ALL ON studio.studio_knowledge_entity_links FROM PUBLIC, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- Settings commands
CREATE FUNCTION studio.studio_set_knowledge_learning_mode(
  p_location text,p_app text,p_user text,p_subject uuid,p_source uuid,p_mode text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF p_mode IS NOT NULL AND p_mode NOT IN ('auto','ask') THEN RAISE EXCEPTION 'Invalid learning mode' USING ERRCODE='22023'; END IF;
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
  PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0));
  IF NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=p_subject AND subject_id=id) THEN
    RAISE EXCEPTION 'Subject unavailable' USING ERRCODE='P0002';
  END IF;
  IF p_source IS NOT NULL AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_subject_sources
    WHERE location_id=p_location AND id=p_source AND subject_id=p_subject) THEN
    RAISE EXCEPTION 'Source unavailable in this subject' USING ERRCODE='P0002';
  END IF;
  IF p_mode IS NULL THEN
    DELETE FROM studio.studio_knowledge_learning_modes WHERE location_id=p_location AND subject_id=p_subject
      AND source_id IS NOT DISTINCT FROM p_source;
  ELSE
    UPDATE studio.studio_knowledge_learning_modes SET mode=p_mode,set_by_app=p_app,set_by_clerk_user_id=p_user,updated_at=clock_timestamp()
    WHERE location_id=p_location AND subject_id=p_subject AND source_id IS NOT DISTINCT FROM p_source;
    IF NOT FOUND THEN
      INSERT INTO studio.studio_knowledge_learning_modes(location_id,subject_id,source_id,mode,set_by_app,set_by_clerk_user_id)
      VALUES (p_location,p_subject,p_source,p_mode,p_app,p_user);
    END IF;
  END IF;
  RETURN jsonb_build_object('subjectId',p_subject,'sourceId',p_source,'mode',p_mode);
END $$;

-- The saved default and overrides for one subject, for any member to read.
CREATE FUNCTION studio.studio_knowledge_learning_modes_read(p_location text,p_app text,p_user text,p_subject uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,false);
  RETURN jsonb_build_object(
    'subjectMode',coalesce((SELECT mode FROM studio.studio_knowledge_learning_modes
      WHERE location_id=p_location AND subject_id=p_subject AND source_id IS NULL),'auto'),
    'subjectModeSaved',EXISTS (SELECT 1 FROM studio.studio_knowledge_learning_modes
      WHERE location_id=p_location AND subject_id=p_subject AND source_id IS NULL),
    'sources',coalesce((SELECT jsonb_agg(jsonb_build_object('sourceId',source_id,'mode',mode) ORDER BY source_id)
      FROM studio.studio_knowledge_learning_modes WHERE location_id=p_location AND subject_id=p_subject AND source_id IS NOT NULL),'[]'));
END $$;

CREATE FUNCTION studio.studio_set_knowledge_decision_maker(
  p_location text,p_app text,p_user text,p_target_app text,p_target_user text,p_designate boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF p_designate IS NULL OR p_target_app IS NULL OR p_target_app NOT IN ('estio','substo') OR coalesce(btrim(p_target_user),'')='' THEN
    RAISE EXCEPTION 'Invalid decision-maker request' USING ERRCODE='22023';
  END IF;
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
  IF NOT EXISTS (SELECT 1 FROM studio.studio_location_members
    WHERE location_id=p_location AND location_app=p_target_app AND clerk_user_id=p_target_user) THEN
    RAISE EXCEPTION 'Only a Location member can be a decision-maker' USING ERRCODE='22023';
  END IF;
  IF p_designate THEN
    INSERT INTO studio.studio_knowledge_decision_makers(location_id,app,clerk_user_id,designated_by_app,designated_by_clerk_user_id)
    VALUES (p_location,p_target_app,p_target_user,p_app,p_user)
    ON CONFLICT (location_id,app,clerk_user_id) DO UPDATE SET revoked_at=NULL,designated_at=clock_timestamp(),
      designated_by_app=p_app,designated_by_clerk_user_id=p_user;
  ELSE
    UPDATE studio.studio_knowledge_decision_makers SET revoked_at=clock_timestamp()
    WHERE location_id=p_location AND app=p_target_app AND clerk_user_id=p_target_user AND revoked_at IS NULL;
  END IF;
  RETURN jsonb_build_object('app',p_target_app,'userId',p_target_user,'decisionMaker',p_designate);
END $$;

CREATE FUNCTION studio.studio_knowledge_is_decision_maker(p_location text,p_app text,p_user text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS (
    SELECT 1 FROM studio.studio_knowledge_decision_makers d
    JOIN studio.studio_location_members m ON (m.location_id,m.location_app,m.clerk_user_id)=(d.location_id,d.app,d.clerk_user_id)
    WHERE d.location_id=p_location AND d.app=p_app AND d.clerk_user_id=p_user AND d.revoked_at IS NULL)
$$;

-- A member decides only for their own subscription.
CREATE FUNCTION studio.studio_set_knowledge_subscription_optin(p_location text,p_app text,p_user text,p_enabled boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF p_enabled IS NULL THEN RAISE EXCEPTION 'Invalid opt-in request' USING ERRCODE='22023'; END IF;
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,false);
  IF p_enabled THEN
    INSERT INTO studio.studio_knowledge_subscription_optins(location_id,app,clerk_user_id) VALUES (p_location,p_app,p_user)
    ON CONFLICT (location_id,app,clerk_user_id) DO UPDATE SET revoked_at=NULL,opted_in_at=clock_timestamp();
  ELSE
    UPDATE studio.studio_knowledge_subscription_optins SET revoked_at=clock_timestamp()
    WHERE location_id=p_location AND app=p_app AND clerk_user_id=p_user AND revoked_at IS NULL;
  END IF;
  RETURN jsonb_build_object('optedIn',p_enabled);
END $$;

-- Clerk user IDs of members who currently allow their subscription to run other members' unattended jobs.
CREATE FUNCTION studio.studio_knowledge_subscription_optin_owners(p_location text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT coalesce(jsonb_agg(DISTINCT o.clerk_user_id ORDER BY o.clerk_user_id),'[]')
  FROM studio.studio_knowledge_subscription_optins o
  JOIN studio.studio_location_members m ON (m.location_id,m.location_app,m.clerk_user_id)=(o.location_id,o.app,o.clerk_user_id)
  WHERE o.location_id=p_location AND o.revoked_at IS NULL
$$;

-- May this device (a subscription owned by its pairing account) run this job? Its owner's own jobs, or any member's
-- unattended job after the device owner opted in. The device owner must still be a member.
CREATE FUNCTION studio.studio_knowledge_subscription_admits(
  p_location text,p_device_app text,p_device_owner text,p_job_app text,p_job_actor text
) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT p_device_app=p_job_app AND p_device_owner=p_job_actor OR EXISTS (
    SELECT 1 FROM studio.studio_knowledge_subscription_optins o
    JOIN studio.studio_location_members m ON (m.location_id,m.location_app,m.clerk_user_id)=(o.location_id,o.app,o.clerk_user_id)
    WHERE o.location_id=p_location AND o.app=p_device_app AND o.clerk_user_id=p_device_owner AND o.revoked_at IS NULL)
$$;

CREATE FUNCTION studio.studio_knowledge_device_may_run(d studio.studio_devices,p_job_app text,p_job_actor text)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT studio.studio_knowledge_subscription_admits(d.location_id,d.app,d.created_by,p_job_app,p_job_actor)
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Resolve the learning mode of one proposal
-- The sources a saved receipt cites: pasted text cites the subject's pasted-notes source. Other adapters name their
-- subject source in `subjectSourceId`.
CREATE FUNCTION studio.studio_knowledge_receipt_sources(p_location text,p_subject uuid,p_proposal jsonb)
RETURNS uuid[] LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT coalesce(array_agg(DISTINCT s.id),'{}') FROM jsonb_array_elements(coalesce(p_proposal->'evidence','[]')) ev(value)
  JOIN studio.studio_knowledge_subject_sources s ON s.location_id=p_location AND s.subject_id=p_subject
    AND ((ev.value#>>'{citation,submissionId}' IS NOT NULL AND s.kind='pasted_notes') OR s.id::text=ev.value->>'subjectSourceId')
$$;

-- Source override first, then the subject default, then Automatic. The strictest source decides a mixed proposal.
CREATE FUNCTION studio.studio_knowledge_resolve_learning_mode(p_location text,p_subject uuid,p_sources uuid[])
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE subject_mode text; subject_saved boolean; src uuid; m text; has_override boolean; chosen text; origin text; ask_sources jsonb:='[]';
BEGIN
  SELECT mode INTO subject_mode FROM studio.studio_knowledge_learning_modes
  WHERE location_id=p_location AND subject_id=p_subject AND source_id IS NULL;
  subject_saved:=FOUND;
  IF NOT subject_saved THEN subject_mode:='auto'; END IF;
  chosen:='auto'; origin:=CASE WHEN subject_saved THEN 'subject' ELSE 'default' END;
  IF coalesce(cardinality(p_sources),0)=0 THEN
    RETURN jsonb_build_object('mode',subject_mode,'origin',origin,'askSources','[]'::jsonb);
  END IF;
  FOR src IN SELECT DISTINCT x FROM unnest(p_sources) t(x) ORDER BY x LOOP
    SELECT mode INTO m FROM studio.studio_knowledge_learning_modes
    WHERE location_id=p_location AND subject_id=p_subject AND source_id=src;
    has_override:=FOUND;
    IF NOT has_override THEN m:=subject_mode; END IF;
    IF m='ask' THEN
      chosen:='ask'; origin:=CASE WHEN has_override THEN 'source' WHEN subject_saved THEN 'subject' ELSE 'default' END;
      ask_sources:=ask_sources||jsonb_build_array(src);
    END IF;
  END LOOP;
  IF chosen='auto' THEN
    origin:=CASE WHEN EXISTS (SELECT 1 FROM studio.studio_knowledge_learning_modes WHERE location_id=p_location
      AND subject_id=p_subject AND source_id=ANY(p_sources)) THEN 'source' WHEN subject_saved THEN 'subject' ELSE 'default' END;
  END IF;
  RETURN jsonb_build_object('mode',chosen,'origin',origin,'askSources',ask_sources);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Admission: resolve the mode, then apply or stage. Conflicts always stay pending. Ask first stages a pending change for
-- review in place; the owner decision later applies it through the same writer.
CREATE FUNCTION studio.studio_knowledge_admit_proposal(
  p_location text,p_app text,p_user text,p_request uuid,p_receipt uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_key text:=p_receipt::text; ch studio.studio_knowledge_changes%rowtype; sec record; proposal jsonb; input jsonb; op text;
  v_mode jsonb; is_conflict boolean; v_result jsonb; change_id uuid;
BEGIN
  IF p_request IS NULL OR p_receipt IS NULL THEN RAISE EXCEPTION 'Invalid admission request' USING ERRCODE='22023'; END IF;
  IF NOT studio.studio_knowledge_v2_reader_enabled() THEN
    RAISE EXCEPTION 'Knowledge v2 writes are not active' USING ERRCODE='KW002';
  END IF;
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,false);
  PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0));
  SELECT * INTO ch FROM studio.studio_knowledge_changes WHERE location_id=p_location AND idempotency_key=v_key FOR UPDATE;
  IF FOUND THEN RETURN ch.result||jsonb_build_object('replayed',true,'undone',ch.undone_by_change_id IS NOT NULL); END IF;
  IF EXISTS (SELECT 1 FROM studio.studio_knowledge_changes WHERE location_id=p_location AND request_id=p_request) THEN
    RAISE EXCEPTION 'Knowledge request reused' USING ERRCODE='23505';
  END IF;
  SELECT ps.version_id AS version_id,ps.ordinal AS ordinal,p.value AS proposal,sub.subject_id AS subject_id INTO sec
  FROM studio.studio_knowledge_paste_sections ps
  JOIN studio.studio_knowledge_paste_versions pv ON (pv.location_id,pv.id)=(ps.location_id,ps.version_id)
  JOIN studio.studio_knowledge_paste_submissions sub ON (sub.location_id,sub.id)=(pv.location_id,pv.submission_id)
  CROSS JOIN LATERAL jsonb_array_elements(ps.outcomes->'proposals') p(value)
  WHERE ps.location_id=p_location AND ps.outcomes->>'proposalVersion'='1' AND p.value->>'proposalId'=v_key;
  IF NOT FOUND THEN RAISE EXCEPTION 'Update unavailable' USING ERRCODE='P0002'; END IF;
  proposal:=sec.proposal; input:=proposal->'input'; op:=input->>'operation';
  is_conflict:=coalesce(input->'conflict'='true'::jsonb,false);
  v_mode:=studio.studio_knowledge_resolve_learning_mode(p_location,sec.subject_id,
    studio.studio_knowledge_receipt_sources(p_location,sec.subject_id,proposal));

  IF is_conflict OR v_mode->>'mode'='auto' THEN
    -- The writer parks a conflict as pending and applies everything else.
    RETURN studio.studio_knowledge_apply_proposal(p_location,p_app,p_user,p_request,p_receipt,'auto')
      ||jsonb_build_object('learningMode',v_mode->>'mode','learningModeOrigin',v_mode->>'origin');
  END IF;

  change_id:=gen_random_uuid();
  v_result:=jsonb_build_object('outcome','pending','reason','ask_first','changeId',change_id,'receiptId',v_key,'kind',op,
    'replayed',false,'undone',false,'learningMode','ask','learningModeOrigin',v_mode->>'origin','askSources',v_mode->'askSources');
  INSERT INTO studio.studio_knowledge_changes(location_id,id,idempotency_key,request_id,kind,status,subject_id,mode,actor_app,
    actor_clerk_user_id,reason,conflict,receipt,paste_version_id,paste_ordinal,result)
  VALUES (p_location,change_id,v_key,p_request,op,'pending',sec.subject_id,'auto',p_app,p_user,input->>'reason',false,proposal,
    sec.version_id,sec.ordinal,v_result);
  RETURN v_result;
END $$;

-- Admit every receipt of one saved section in order. A stale or failed receipt never blocks an unrelated one.
CREATE FUNCTION studio.studio_knowledge_admit_section(
  p_location text,p_app text,p_user text,p_request uuid,p_version uuid,p_ordinal integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE receipt uuid; outcomes jsonb:='[]';
BEGIN
  FOR receipt IN SELECT (p.value->>'proposalId')::uuid
    FROM studio.studio_knowledge_paste_sections s CROSS JOIN LATERAL jsonb_array_elements(s.outcomes->'proposals') p(value)
    WHERE (s.location_id,s.version_id,s.ordinal)=(p_location,p_version,p_ordinal) AND s.outcomes->>'proposalVersion'='1'
    ORDER BY p.value->>'proposalId'
  LOOP
    BEGIN
      outcomes:=outcomes||jsonb_build_array(studio.studio_knowledge_admit_proposal(
        p_location,p_app,p_user,md5(p_request::text||':'||receipt::text)::uuid,receipt));
    EXCEPTION WHEN OTHERS THEN
      IF SQLSTATE IN ('42501','KW002') THEN RAISE; END IF;
      outcomes:=outcomes||jsonb_build_array(jsonb_build_object('outcome','error','receiptId',receipt,'code',SQLSTATE,'message',SQLERRM));
    END;
  END LOOP;
  RETURN jsonb_build_object('outcomes',outcomes);
END $$;

-- Called when a paste section is saved, as the person who pasted. It never fails the companion's completion: a section that
-- cannot be admitted now keeps its receipts and can be admitted again with studio_knowledge_admit_section.
CREATE FUNCTION studio.studio_knowledge_admit_saved_section(p_location text,p_version uuid,p_ordinal integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor record;
BEGIN
  SELECT sub.actor_app AS app,sub.actor_clerk_user_id AS clerk_user_id INTO actor
  FROM studio.studio_knowledge_paste_versions pv
  JOIN studio.studio_knowledge_paste_submissions sub ON (sub.location_id,sub.id)=(pv.location_id,pv.submission_id)
  WHERE pv.location_id=p_location AND pv.id=p_version;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN studio.studio_knowledge_admit_section(p_location,actor.app,actor.clerk_user_id,
    md5('admit:'||p_version::text||':'||p_ordinal::text)::uuid,p_version,p_ordinal);
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Knowledge admission deferred: % (%)',SQLERRM,SQLSTATE;
  RETURN NULL;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Patch the 1.5a and 1.5b functions
DO $migration$
DECLARE def text; patched text;
BEGIN
  -- A saved section is admitted by the source's learning mode as soon as the companion saves it.
  def:=pg_get_functiondef('studio.studio_knowledge_paste_tool(studio.studio_jobs,text,jsonb)'::regprocedure);
  patched:=replace(def,$old$    END IF;
    RETURN outcome;
  WHEN 'propose_change' THEN$old$,$new$      IF studio.studio_knowledge_v2_reader_enabled() THEN
        PERFORM studio.studio_knowledge_admit_saved_section(r.location_id,r.version_id,r.next_ordinal);
      END IF;
    END IF;
    RETURN outcome;
  WHEN 'propose_change' THEN$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing section completion hook'; END IF;
  EXECUTE patched;

  -- Another member's conflict can be resolved only by a decision-maker.
  def:=pg_get_functiondef('studio.studio_knowledge_apply_proposal(text,text,text,uuid,uuid,text)'::regprocedure);
  patched:=replace(def,$old$  change_id:=coalesce(ch.id,gen_random_uuid());
  IF p_mode='dismiss' THEN$old$,$new$  IF is_conflict AND p_mode IN ('owner','dismiss') AND NOT studio.studio_knowledge_is_decision_maker(p_location,p_app,p_user) THEN
    RAISE EXCEPTION 'Only a decision-maker can resolve a conflict' USING ERRCODE='42501';
  END IF;
  change_id:=coalesce(ch.id,gen_random_uuid());
  IF p_mode='dismiss' THEN$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing conflict authority hook'; END IF;
  def:=patched;
  -- A merge keeps the entities of the Statement it absorbs.
  patched:=replace(def,$old$      PERFORM studio.studio_knowledge_record_effect(p_location,change_id,victim,'merged_away',v.revision_no,'approved',NULL,vrev);$old$,
    $new$      PERFORM studio.studio_knowledge_record_effect(p_location,change_id,victim,'merged_away',v.revision_no,'approved',NULL,vrev);
      INSERT INTO studio.studio_knowledge_statement_entities(location_id,statement_id,entity_id,role,origin,added_by_change_id)
      SELECT p_location,target,l.entity_id,l.role,'change',change_id FROM studio.studio_knowledge_entity_links l
      WHERE l.location_id=p_location AND l.insight_id=victim
      ON CONFLICT (location_id,statement_id,entity_id,role) DO UPDATE SET removed_by_change_id=NULL,
        added_by_change_id=excluded.added_by_change_id,origin='change'
        WHERE studio.studio_knowledge_statement_entities.removed_by_change_id IS NOT NULL;$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing merge entity carry'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_undo_change(text,text,text,uuid,text)'::regprocedure);
  patched:=replace(def,$old$  UPDATE studio.studio_knowledge_changes SET undone_by_change_id=undo_id WHERE location_id=p_location AND id=ch.id;$old$,
    $new$  UPDATE studio.studio_knowledge_statement_entities SET removed_by_change_id=undo_id
  WHERE location_id=p_location AND added_by_change_id=ch.id AND removed_by_change_id IS NULL;
  UPDATE studio.studio_knowledge_changes SET undone_by_change_id=undo_id WHERE location_id=p_location AND id=ch.id;$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing undo entity removal'; END IF;
  EXECUTE patched;

  -- The public update entry point sends an automatic request through admission.
  def:=pg_get_functiondef('studio.studio_apply_knowledge_update(text,text,text,uuid,uuid,text,jsonb)'::regprocedure);
  patched:=replace(def,$old$  RETURN studio.studio_knowledge_apply_proposal(p_location,p_app,p_user,p_request,p_update,p_mode);$old$,
    $new$  IF p_mode='auto' THEN RETURN studio.studio_knowledge_admit_proposal(p_location,p_app,p_user,p_request,p_update); END IF;
  RETURN studio.studio_knowledge_apply_proposal(p_location,p_app,p_user,p_request,p_update,p_mode);$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing admission dispatch'; END IF;
  EXECUTE patched;

  -- A subscription owner's opt-in lets their Mac claim another member's paste job. Without it only their own jobs.
  def:=pg_get_functiondef('studio.studio_prepare_knowledge_paste_claim(studio.studio_devices)'::regprocedure);
  patched:=replace(def,$old$WHERE s.location_id = d.location_id AND s.actor_app = d.app AND s.actor_clerk_user_id = d.created_by
    AND jobs.created_by_clerk_user_id = d.created_by$old$,$new$WHERE s.location_id = d.location_id AND studio.studio_knowledge_device_may_run(d, s.actor_app, s.actor_clerk_user_id)
    AND jobs.created_by_clerk_user_id = s.actor_clerk_user_id$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing paste claim scope'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_agent_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
  patched:=replace(def,$old$s.actor_app=d.app AND s.actor_clerk_user_id=d.created_by$old$,
    $new$studio.studio_knowledge_device_may_run(d,s.actor_app,s.actor_clerk_user_id)$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing paste device scope'; END IF;
  def:=patched;
  patched:=replace(def,$old$created_by_clerk_user_id=d.created_by AND execution_target='device' AND kind='studio.knowledge_agent'$old$,
    $new$(created_by_clerk_user_id=d.created_by OR payload ? 'pasteSubmissionId' AND studio.studio_knowledge_subscription_admits(
           d.location_id,d.app,d.created_by,(SELECT sub.actor_app FROM studio.studio_knowledge_paste_submissions sub
             WHERE sub.location_id=d.location_id AND sub.id=(payload->>'pasteSubmissionId')::uuid),created_by_clerk_user_id))
       AND execution_target='device' AND kind='studio.knowledge_agent'$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing paste job scope'; END IF;
  EXECUTE patched;

  -- Readers see versioned entity links as well as legacy ones.
  FOREACH def IN ARRAY ARRAY[
    'studio.studio_knowledge_statement_search(text,uuid,uuid,boolean,text,date,uuid,integer,integer)',
    'studio.studio_knowledge_agent_search(text,uuid,uuid,boolean,text,date,uuid,integer,integer)',
    'studio.studio_knowledge_read_v2(text,uuid,text,jsonb)',
    'studio.studio_knowledge_synthesis_snapshot(text,uuid)'] LOOP
    patched:=pg_get_functiondef(def::regprocedure);
    IF patched NOT LIKE '%studio.studio_knowledge_insight_entities%' THEN RAISE EXCEPTION 'Missing entity reader in %',def; END IF;
    EXECUTE replace(patched,'studio.studio_knowledge_insight_entities','studio.studio_knowledge_entity_links');
  END LOOP;
END $migration$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Baseline links. Run in the cutover transaction after studio_knowledge_copy_baseline(). It is repeatable and reports counts.
CREATE FUNCTION studio.studio_knowledge_copy_baseline_links() RETURNS jsonb
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE g record; change_id uuid;
BEGIN
  LOCK TABLE studio.studio_knowledge_takeaway_links, studio.studio_knowledge_insight_entities IN SHARE MODE;
  LOCK TABLE studio.studio_knowledge_statement_links, studio.studio_knowledge_statement_entities, studio.studio_knowledge_changes
    IN SHARE ROW EXCLUSIVE MODE;
  IF EXISTS (SELECT 1 FROM studio.studio_knowledge_takeaway_links l
      LEFT JOIN studio.studio_knowledge_statements a ON (a.location_id,a.id)=(l.location_id,l.from_id)
      LEFT JOIN studio.studio_knowledge_statements b ON (b.location_id,b.id)=(l.location_id,l.to_id)
      WHERE a.id IS NULL OR b.id IS NULL)
    OR EXISTS (SELECT 1 FROM studio.studio_knowledge_insight_entities e
      LEFT JOIN studio.studio_knowledge_statements s ON (s.location_id,s.id)=(e.location_id,e.insight_id) WHERE s.id IS NULL) THEN
    RAISE EXCEPTION 'Copy the Statement baseline before its links' USING ERRCODE='55000';
  END IF;
  FOR g IN SELECT l.location_id,a.subject_id FROM studio.studio_knowledge_takeaway_links l
    JOIN studio.studio_knowledge_statements a ON (a.location_id,a.id)=(l.location_id,l.from_id)
    GROUP BY l.location_id,a.subject_id ORDER BY l.location_id,a.subject_id
  LOOP
    IF g.subject_id IS NULL THEN RAISE EXCEPTION 'A takeaway link starts at an unplaced Statement' USING ERRCODE='55000'; END IF;
    INSERT INTO studio.studio_knowledge_changes(location_id,idempotency_key,request_id,kind,status,subject_id,mode,actor_app,
      actor_clerk_user_id,reason,decided_at,result)
    VALUES (g.location_id,'baseline-links:'||g.subject_id,gen_random_uuid(),'baseline','applied',g.subject_id,'auto','estio',
      'system:baseline','Legacy takeaway links',clock_timestamp(),'{"outcome":"applied","kind":"baseline"}')
    ON CONFLICT (location_id,idempotency_key) DO NOTHING;
    SELECT id INTO STRICT change_id FROM studio.studio_knowledge_changes
    WHERE location_id=g.location_id AND idempotency_key='baseline-links:'||g.subject_id;
    INSERT INTO studio.studio_knowledge_statement_links(location_id,from_id,to_id,relation,evidence,added_by_change_id)
    SELECT l.location_id,l.from_id,l.to_id,l.relation,l.evidence_refs,change_id
    FROM studio.studio_knowledge_takeaway_links l
    JOIN studio.studio_knowledge_statements a ON (a.location_id,a.id)=(l.location_id,l.from_id)
    WHERE l.location_id=g.location_id AND a.subject_id=g.subject_id
      AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_statement_links x
        WHERE (x.location_id,x.from_id,x.to_id,x.relation)=(l.location_id,l.from_id,l.to_id,l.relation) AND x.removed_by_change_id IS NULL);
  END LOOP;
  INSERT INTO studio.studio_knowledge_statement_entities(location_id,statement_id,entity_id,role,origin)
  SELECT location_id,insight_id,entity_id,role,'baseline' FROM studio.studio_knowledge_insight_entities
  ON CONFLICT (location_id,statement_id,entity_id,role) DO NOTHING;
  RETURN studio.studio_knowledge_baseline_link_counts();
END $$;

-- Both directions, so an equal total cannot hide a swapped row. Every difference must be zero.
CREATE FUNCTION studio.studio_knowledge_baseline_link_counts() RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT jsonb_build_object(
    'legacyTakeawayLinks',(SELECT count(*) FROM studio.studio_knowledge_takeaway_links),
    'versionedLinks',(SELECT count(*) FROM studio.studio_knowledge_statement_links WHERE removed_by_change_id IS NULL),
    'legacyEntityLinks',(SELECT count(*) FROM studio.studio_knowledge_insight_entities),
    'versionedEntityLinks',(SELECT count(*) FROM studio.studio_knowledge_statement_entities WHERE removed_by_change_id IS NULL AND origin='baseline'),
    'takeawayLinkDifferences',(SELECT count(*) FROM (
      SELECT location_id,from_id,to_id,relation,evidence_refs FROM studio.studio_knowledge_takeaway_links
      EXCEPT SELECT location_id,from_id,to_id,relation,evidence FROM studio.studio_knowledge_statement_links WHERE removed_by_change_id IS NULL) d)
      +(SELECT count(*) FROM (
      SELECT l.location_id,l.from_id,l.to_id,l.relation,l.evidence FROM studio.studio_knowledge_statement_links l
        JOIN studio.studio_knowledge_changes c ON (c.location_id,c.id)=(l.location_id,l.added_by_change_id) AND c.kind='baseline'
        WHERE l.removed_by_change_id IS NULL
      EXCEPT SELECT location_id,from_id,to_id,relation,evidence_refs FROM studio.studio_knowledge_takeaway_links) d),
    'entityLinkDifferences',(SELECT count(*) FROM (
      SELECT location_id,insight_id,entity_id,role FROM studio.studio_knowledge_insight_entities
      EXCEPT SELECT location_id,statement_id,entity_id,role FROM studio.studio_knowledge_statement_entities
        WHERE removed_by_change_id IS NULL AND origin='baseline') d)
      +(SELECT count(*) FROM (
      SELECT location_id,statement_id,entity_id,role FROM studio.studio_knowledge_statement_entities WHERE origin='baseline'
      EXCEPT SELECT location_id,insight_id,entity_id,role FROM studio.studio_knowledge_insight_entities) d))
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Privileges. The versioned writer is reached through admission, never directly by the service role.
REVOKE ALL ON FUNCTION
  studio.studio_set_knowledge_learning_mode(text,text,text,uuid,uuid,text),
  studio.studio_knowledge_learning_modes_read(text,text,text,uuid),
  studio.studio_set_knowledge_decision_maker(text,text,text,text,text,boolean),
  studio.studio_knowledge_is_decision_maker(text,text,text),
  studio.studio_set_knowledge_subscription_optin(text,text,text,boolean),
  studio.studio_knowledge_subscription_optin_owners(text),
  studio.studio_knowledge_subscription_admits(text,text,text,text,text),
  studio.studio_knowledge_device_may_run(studio.studio_devices,text,text),
  studio.studio_knowledge_receipt_sources(text,uuid,jsonb),
  studio.studio_knowledge_resolve_learning_mode(text,uuid,uuid[]),
  studio.studio_knowledge_admit_proposal(text,text,text,uuid,uuid),
  studio.studio_knowledge_admit_section(text,text,text,uuid,uuid,integer),
  studio.studio_knowledge_admit_saved_section(text,uuid,integer),
  studio.studio_knowledge_copy_baseline_links(),
  studio.studio_knowledge_baseline_link_counts()
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION
  studio.studio_knowledge_apply_proposal(text,text,text,uuid,uuid,text),
  studio.studio_knowledge_apply_section(text,text,text,uuid,uuid,integer,text) FROM service_role;
GRANT EXECUTE ON FUNCTION
  studio.studio_set_knowledge_learning_mode(text,text,text,uuid,uuid,text),
  studio.studio_knowledge_learning_modes_read(text,text,text,uuid),
  studio.studio_set_knowledge_decision_maker(text,text,text,text,text,boolean),
  studio.studio_set_knowledge_subscription_optin(text,text,text,boolean),
  studio.studio_knowledge_subscription_optin_owners(text),
  studio.studio_knowledge_admit_proposal(text,text,text,uuid,uuid),
  studio.studio_knowledge_admit_section(text,text,text,uuid,uuid,integer)
  TO service_role;
