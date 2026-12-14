-- Save applicability and freshness with the revision effect. Reversals copy the earlier effect.
-- A check on a watch cannot write these fields.
ALTER TABLE studio.studio_knowledge_change_effects
 ADD COLUMN effective_from date,
 ADD COLUMN effective_until date,
 ADD COLUMN scope_key text,
 ADD COLUMN refresh_class text CHECK (refresh_class IN ('volatile','standard','stable')),
 ADD COLUMN confirmed_at timestamptz,
 ADD COLUMN refresh_after timestamptz,
 ADD COLUMN confirmation_streak smallint,
 ADD COLUMN previous_valid_from timestamptz,
 ADD COLUMN claim_authority text,
 ADD COLUMN previous_authority text,
 ADD CHECK (effective_until IS NULL OR effective_from IS NULL OR effective_until>effective_from);
CREATE INDEX studio_knowledge_effect_revision_idx ON studio.studio_knowledge_change_effects
 (location_id,statement_id,new_revision DESC);

CREATE FUNCTION studio.studio_knowledge_evidence_date(value jsonb)
RETURNS date LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
BEGIN
 IF jsonb_typeof(value) IS DISTINCT FROM 'string' OR value#>>'{}' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
   RAISE EXCEPTION 'Use a calendar date in YYYY-MM-DD format' USING ERRCODE='KA004';
 END IF;
 RETURN (value#>>'{}')::date;
EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
 RAISE EXCEPTION 'Use a valid calendar date' USING ERRCODE='KA004';
END $$;

-- Recover a date an older accepted receipt already asserted. Earlier writes did not save it
-- on their revision. They also did not record a confirmation schedule, so it remains unknown.
CREATE FUNCTION studio.studio_knowledge_revision_effect(p_location text,p_statement uuid,p_revision bigint)
RETURNS studio.studio_knowledge_change_effects LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE effect studio.studio_knowledge_change_effects; ch studio.studio_knowledge_changes; wanted bigint:=p_revision;
BEGIN
 WHILE wanted IS NOT NULL LOOP
   SELECT e.* INTO effect FROM studio.studio_knowledge_change_effects e
   WHERE (e.location_id,e.statement_id)=(p_location,p_statement) AND e.new_revision<=wanted
   ORDER BY e.new_revision DESC LIMIT 1;
   IF NOT FOUND OR effect.refresh_class IS NOT NULL THEN RETURN effect; END IF;
   SELECT * INTO STRICT ch FROM studio.studio_knowledge_changes WHERE (location_id,id)=(effect.location_id,effect.change_id);
   IF effect.role='undone' THEN
     SELECT previous_revision INTO wanted FROM studio.studio_knowledge_change_effects e
     WHERE (e.location_id,e.change_id,e.statement_id)=(p_location,ch.reverts_change_id,p_statement);
   ELSE
     IF effect.role IN ('created','revised') AND ch.receipt#>'{input,effectiveDate}' IS NOT NULL THEN
       BEGIN
         effect.effective_from:=studio.studio_knowledge_evidence_date(ch.receipt#>'{input,effectiveDate}');
         RETURN effect;
       EXCEPTION WHEN SQLSTATE 'KA004' THEN NULL;
       END;
     END IF;
     wanted:=effect.previous_revision;
   END IF;
 END LOOP;
 RETURN NULL;
END $$;

CREATE FUNCTION studio.studio_check_knowledge_applicability(p_location text,a jsonb)
RETURNS void LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE op text:=a->>'operation'; from_date date; until_date date; scope text; first record; target record;
BEGIN
 IF a ?| ARRAY['claimScope','effectiveDate','effectiveUntil','refreshClass'] AND
   op NOT IN ('add','insert','revise','flag_conflict') THEN
   RAISE EXCEPTION 'Use Add or Revise to state applicability or schedule' USING ERRCODE='KA004';
 END IF;
 IF a ? 'effectiveDate' THEN from_date:=studio.studio_knowledge_evidence_date(a->'effectiveDate'); END IF;
 IF a ? 'effectiveUntil' THEN until_date:=studio.studio_knowledge_evidence_date(a->'effectiveUntil'); END IF;
 IF a ? 'claimScope' THEN
   scope:=a->>'claimScope';
   IF jsonb_typeof(a->'claimScope') IS DISTINCT FROM 'string' OR char_length(btrim(scope)) NOT BETWEEN 1 AND 120
     OR scope ~ '[[:cntrl:]]' THEN RAISE EXCEPTION 'Give one short scope' USING ERRCODE='KA004'; END IF;
   scope:=encode(sha256(convert_to(lower(btrim(scope)),'UTF8')),'hex');
 END IF;
 IF a ? 'refreshClass' AND coalesce(a->>'refreshClass','') NOT IN ('volatile','standard','stable') THEN
   RAISE EXCEPTION 'Choose a supported refresh schedule' USING ERRCODE='KA004';
 END IF;
 IF a ? 'ownerCorrection' AND (op IS DISTINCT FROM 'revise'
   OR a->'ownerCorrection' IS DISTINCT FROM 'true'::jsonb OR a ? 'conflict') THEN
   RAISE EXCEPTION 'An explicit owner correction must be a supported revision' USING ERRCODE='KA004';
 END IF;
 IF op IN ('revise','flag_conflict','merge') THEN
   SELECT m.effective_from,m.effective_until,m.scope_key INTO first
   FROM studio.studio_knowledge_statements s
   CROSS JOIN LATERAL studio.studio_knowledge_revision_effect(s.location_id,s.id,s.head_revision) m
   WHERE s.location_id=p_location AND s.id::text=a#>>'{targetIds,0}';
   IF op='merge' THEN
     FOR target IN SELECT m.effective_from,m.effective_until,m.scope_key
       FROM studio.studio_knowledge_statements s
       CROSS JOIN LATERAL studio.studio_knowledge_revision_effect(s.location_id,s.id,s.head_revision) m
       WHERE s.location_id=p_location AND a->'targetIds' ? s.id::text LOOP
       IF (target.effective_from,target.effective_until,target.scope_key)
         IS DISTINCT FROM (first.effective_from,first.effective_until,first.scope_key) THEN
         RAISE EXCEPTION 'Preserve facts about different scopes or periods separately' USING ERRCODE='KA004';
       END IF;
     END LOOP;
   ELSE
     IF a ? 'claimScope' AND first.scope_key IS NOT NULL AND scope<>first.scope_key
       OR first.effective_until IS NOT NULL AND from_date>=first.effective_until
       OR first.effective_from IS NOT NULL AND until_date<=first.effective_from THEN
       RAISE EXCEPTION 'Add a separate fact for the different scope or period' USING ERRCODE='KA004';
     END IF;
     from_date:=coalesce(from_date,first.effective_from);
     IF NOT a ? 'effectiveDate' THEN until_date:=coalesce(until_date,first.effective_until); END IF;
   END IF;
 END IF;
 IF from_date>=until_date THEN
   RAISE EXCEPTION 'The exclusive end date must follow the start date' USING ERRCODE='KA004';
 END IF;
END $$;

CREATE FUNCTION studio.studio_stamp_knowledge_effect() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE ch studio.studio_knowledge_changes; prior studio.studio_knowledge_change_effects; reverted studio.studio_knowledge_change_effects;
 input jsonb; valid_at timestamptz; applied_at timestamptz; delay interval; next_valid_at timestamptz;
 previous_authority text;
BEGIN
 SELECT * INTO STRICT ch FROM studio.studio_knowledge_changes WHERE (location_id,id)=(NEW.location_id,NEW.change_id);
 SELECT valid_from,authority INTO STRICT valid_at,previous_authority FROM studio.studio_knowledge_statements
 WHERE (location_id,id)=(NEW.location_id,NEW.statement_id);
 NEW.previous_valid_from:=valid_at;
 NEW.previous_authority:=previous_authority;
 NEW.claim_authority:=previous_authority;
 IF NEW.role='undone' THEN
   SELECT * INTO STRICT reverted FROM studio.studio_knowledge_change_effects
   WHERE (location_id,change_id,statement_id)=(NEW.location_id,ch.reverts_change_id,NEW.statement_id);
   prior:=studio.studio_knowledge_revision_effect(NEW.location_id,NEW.statement_id,reverted.previous_revision);
   next_valid_at:=coalesce(prior.effective_from::timestamp AT TIME ZONE 'UTC',reverted.previous_valid_from);
   IF reverted.refresh_class IS NOT NULL THEN NEW.claim_authority:=coalesce(prior.claim_authority,reverted.previous_authority); END IF;
   -- A reversal of a pre-migration change has no recorded previous date.
   IF reverted.refresh_class IS NULL THEN next_valid_at:=valid_at; END IF;
 ELSE
   prior:=studio.studio_knowledge_revision_effect(NEW.location_id,NEW.statement_id,NEW.previous_revision);
   next_valid_at:=valid_at;
 END IF;
 NEW.effective_from:=prior.effective_from;
 NEW.effective_until:=prior.effective_until;
 NEW.scope_key:=prior.scope_key;
 NEW.refresh_class:=coalesce(prior.refresh_class,'standard');
 NEW.confirmed_at:=prior.confirmed_at;
 NEW.refresh_after:=prior.refresh_after;
 NEW.confirmation_streak:=coalesce(prior.confirmation_streak,0);
 input:=ch.receipt->'input';
 IF NEW.role IN ('created','revised') THEN
   NEW.claim_authority:=ch.receipt#>>'{evidence,0,authority}';
   IF input ? 'effectiveDate' THEN
     NEW.effective_from:=studio.studio_knowledge_evidence_date(input->'effectiveDate');
     NEW.effective_until:=NULL;
     next_valid_at:=NEW.effective_from::timestamp AT TIME ZONE 'UTC';
   END IF;
   IF input ? 'effectiveUntil' THEN NEW.effective_until:=studio.studio_knowledge_evidence_date(input->'effectiveUntil'); END IF;
   IF input ? 'claimScope' THEN
     NEW.scope_key:=encode(sha256(convert_to(lower(btrim(input->>'claimScope')),'UTF8')),'hex');
   END IF;
   NEW.refresh_class:=coalesce(input->>'refreshClass',NEW.refresh_class);
   NEW.confirmation_streak:=0;
 END IF;
 IF NEW.role IN ('created','revised','confirmed','merged') THEN
   applied_at:=ch.decided_at;
   delay:=CASE NEW.refresh_class WHEN 'volatile' THEN interval '168 hours'
     WHEN 'stable' THEN interval '4320 hours' ELSE interval '720 hours' END;
   IF NEW.role='confirmed' AND prior.confirmed_at IS NOT NULL AND applied_at>=prior.confirmed_at+delay/2 THEN
     NEW.confirmation_streak:=least(NEW.confirmation_streak+1,2);
   END IF;
   NEW.confirmed_at:=applied_at;
   NEW.refresh_after:=greatest(applied_at,NEW.effective_from::timestamp AT TIME ZONE 'UTC')+delay*(1+NEW.confirmation_streak);
 END IF;
 IF (valid_at,previous_authority) IS DISTINCT FROM (next_valid_at,NEW.claim_authority) THEN
   UPDATE studio.studio_knowledge_statements SET valid_from=next_valid_at,authority=NEW.claim_authority
   WHERE (location_id,id)=(NEW.location_id,NEW.statement_id);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER studio_stamp_knowledge_effect BEFORE INSERT ON studio.studio_knowledge_change_effects
FOR EACH ROW EXECUTE FUNCTION studio.studio_stamp_knowledge_effect();

-- Use dates supported by accepted receipts. Legacy import and approval timestamps do not establish applicability.
CREATE FUNCTION studio.studio_knowledge_effective_revision(s studio.studio_knowledge_statements,p_day date DEFAULT NULL)
RETURNS bigint LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT candidate.revision_no
 FROM (
   SELECT coalesce(p_day,(statement_timestamp() AT TIME ZONE 'UTC')::date) AS day
 ) requested
 CROSS JOIN LATERAL (
   SELECT r.revision_no,m.effective_until
   FROM studio.studio_knowledge_statement_revisions r
   CROSS JOIN LATERAL studio.studio_knowledge_revision_effect(s.location_id,s.id,r.revision_no) m
   WHERE (r.location_id,r.statement_id)=(s.location_id,s.id) AND r.original_status='approved'
     AND s.status='approved' AND s.superseded_by IS NULL
     AND (m.effective_from<=requested.day OR m.effective_from IS NULL AND p_day IS NULL)
     AND NOT EXISTS (SELECT FROM studio.studio_knowledge_change_effects e
       JOIN studio.studio_knowledge_changes c ON (c.location_id,c.id)=(e.location_id,e.change_id)
       WHERE (e.location_id,e.statement_id,e.new_revision)=(s.location_id,s.id,r.revision_no)
         AND c.undone_by_change_id IS NOT NULL)
   ORDER BY r.revision_no DESC LIMIT 1
 ) candidate
 WHERE (candidate.effective_until IS NULL OR candidate.effective_until>requested.day)
   AND NOT studio.studio_knowledge_erasure_fenced(s.location_id,'revision',s.id||'/'||candidate.revision_no)
$$;

CREATE FUNCTION studio.studio_knowledge_fact_freshness(m studio.studio_knowledge_change_effects,p_now timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object('effectiveFrom',m.effective_from,'effectiveUntil',m.effective_until,
   'confirmedAt',m.confirmed_at,'refreshAfter',m.refresh_after,'refreshClass',m.refresh_class,'state',
   CASE WHEN m.effective_from>(p_now AT TIME ZONE 'UTC')::date THEN 'scheduled'
     WHEN m.effective_until<=(p_now AT TIME ZONE 'UTC')::date THEN 'expired'
     WHEN m.confirmed_at IS NULL THEN 'unconfirmed'
     WHEN m.refresh_after<=p_now THEN 'due' ELSE 'fresh' END)
$$;

-- The maintenance worker receives fencing data only. It must still authorize and read the chosen source.
CREATE FUNCTION studio.studio_knowledge_due_facts(p_location text,p_app text,p_user text,p_subject uuid,p_now timestamptz,p_limit integer DEFAULT 40)
RETURNS TABLE(statement_id uuid,revision bigint,topic_id uuid,refresh_after timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
 RETURN QUERY SELECT s.id,s.head_revision,s.topic_id,m.refresh_after
 FROM studio.studio_knowledge_statements s
 CROSS JOIN LATERAL studio.studio_knowledge_revision_effect(s.location_id,s.id,s.head_revision) m
 WHERE (s.location_id,s.subject_id)=(p_location,p_subject) AND s.status='approved' AND s.superseded_by IS NULL
   AND m.refresh_after<=coalesce(p_now,statement_timestamp())
   AND (m.effective_from IS NULL OR m.effective_from<=(coalesce(p_now,statement_timestamp()) AT TIME ZONE 'UTC')::date)
   AND (m.effective_until IS NULL OR m.effective_until>(coalesce(p_now,statement_timestamp()) AT TIME ZONE 'UTC')::date)
   AND NOT studio.studio_knowledge_erasure_fenced(s.location_id,'revision',s.id||'/'||s.head_revision)
   AND studio.studio_knowledge_code_current(s.location_id,s.id)
 ORDER BY m.refresh_after,s.id LIMIT least(greatest(coalesce(p_limit,40),1),100);
END $$;

REVOKE ALL ON FUNCTION studio.studio_knowledge_revision_effect(text,uuid,bigint),
 studio.studio_knowledge_evidence_date(jsonb),studio.studio_check_knowledge_applicability(text,jsonb),
 studio.studio_stamp_knowledge_effect(),studio.studio_knowledge_effective_revision(studio.studio_knowledge_statements,date),
 studio.studio_knowledge_fact_freshness(studio.studio_knowledge_change_effects,timestamptz),
 studio.studio_knowledge_due_facts(text,text,text,uuid,timestamptz,integer)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_knowledge_due_facts(text,text,text,uuid,timestamptz,integer) TO service_role;

CREATE OR REPLACE VIEW studio.studio_knowledge_statement_heads AS
SELECT s.location_id,s.id,s.legacy_insight_id,s.subject_id,s.topic_id,s.status,s.source_id,s.authority,s.lens,
  coalesce(m.effective_from::timestamp AT TIME ZONE 'UTC',s.valid_from) AS valid_from,
  s.payload,s.superseded_by,s.head_revision,r.revision_no AS version,r.full_text AS statement,
  to_tsvector('pg_catalog.english',r.full_text) AS statement_search,r.levels,r.level_state,s.unconfirmed,
  coalesce(r.category,nullif(btrim(s.payload->>'category'),'')) AS category,
  studio.studio_knowledge_fact_freshness(m,statement_timestamp()) AS freshness
FROM studio.studio_knowledge_statements s
JOIN studio.studio_knowledge_statement_revisions r
  ON (r.location_id,r.statement_id,r.revision_no)=(s.location_id,s.id,s.head_revision)
CROSS JOIN LATERAL studio.studio_knowledge_revision_effect(s.location_id,s.id,s.head_revision) m;
GRANT EXECUTE ON FUNCTION studio.studio_knowledge_revision_effect(text,uuid,bigint),
 studio.studio_knowledge_fact_freshness(studio.studio_knowledge_change_effects,timestamptz) TO service_role;

CREATE FUNCTION studio.studio_knowledge_paste_decision_maker(p_location text,p_version uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce((
   SELECT studio.studio_knowledge_is_decision_maker(s.location_id,s.actor_app,s.actor_clerk_user_id)
   FROM studio.studio_knowledge_paste_versions v
   JOIN studio.studio_knowledge_paste_submissions s ON (s.location_id,s.id)=(v.location_id,v.submission_id)
   WHERE (v.location_id,v.id)=(p_location,p_version)
 ),false)
$$;
REVOKE ALL ON FUNCTION studio.studio_knowledge_paste_decision_maker(text,uuid) FROM PUBLIC,anon,authenticated,service_role;

DO $migration$
DECLARE def text; patched text; writer regprocedure;
BEGIN
 def:=pg_get_functiondef('studio.studio_knowledge_agent_proposal(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)'::regprocedure);
 patched:=replace(def,$old$ IF op IN ('create_topic','move') AND topic_version$old$,
   $new$ PERFORM studio.studio_check_knowledge_applicability(j.location_id,p_input);
 IF p_input ? 'ownerCorrection' AND (NOT j.payload ? 'pasteSubmissionId'
   OR NOT studio.studio_knowledge_paste_decision_maker(j.location_id,p_intake.id)) THEN
   RAISE EXCEPTION 'Only the decision-maker can state an owner correction' USING ERRCODE='KA003';
 END IF;
 IF op IN ('create_topic','move') AND topic_version$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing proposal applicability check'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_knowledge_paste_proposal(studio.studio_jobs,studio.studio_knowledge_paste_runs,studio.studio_knowledge_paste_units,uuid,jsonb)'::regprocedure);
 patched:=replace(def,$old$  IF op IN ('add','revise','merge') THEN
    -- The indexes stay in the receipt.$old$,
   $new$  IF op='confirm' AND NOT EXISTS (
    SELECT FROM jsonb_array_elements(proposal->'evidence') incoming(item)
    WHERE NOT EXISTS (SELECT FROM studio.studio_knowledge_quote_anchors old
      WHERE (old.location_id,old.statement_id,old.revision_no)=(j.location_id,
        (a#>>'{targetIds,0}')::uuid,(base->>(a#>>'{targetIds,0}'))::bigint)
        AND old.status='verified' AND old.paste_version_id IS NOT NULL AND old.quote=incoming.item#>>'{citation,quote}')
  ) THEN
    RAISE EXCEPTION 'This wording is already cited. Confirm with new evidence or record Skip.' USING ERRCODE='KA003';
  END IF;
  IF op IN ('add','revise','merge') THEN
    -- The indexes stay in the receipt.$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing paste confirmation evidence check'; END IF;
 EXECUTE patched;

 -- A device cannot turn a member's pasted revision into an automatic correction by omitting the flag.
 FOREACH writer IN ARRAY ARRAY[
   'studio.studio_knowledge_admit_proposal(text,text,text,uuid,uuid)'::regprocedure,
   'studio.studio_knowledge_apply_proposal(text,text,text,uuid,uuid,text,text)'::regprocedure
 ] LOOP
   def:=pg_get_functiondef(writer);
   patched:=replace(def,$old$is_conflict:=coalesce(input->'conflict'='true'::jsonb,false);$old$,
     $new$is_conflict:=coalesce(input->'conflict'='true'::jsonb,false)
    OR op='revise' AND sec.version_id IS NOT NULL AND NOT studio.studio_knowledge_paste_decision_maker(p_location,sec.version_id);$new$);
   IF patched=def THEN RAISE EXCEPTION 'Missing conflict admission check'; END IF;
   EXECUTE patched;
 END LOOP;

 def:=pg_get_functiondef('studio.studio_knowledge_apply_proposal(text,text,text,uuid,uuid,text,text)'::regprocedure);
 patched:=replace(def,$old$  IF p_edit IS NOT NULL THEN
    input:=input||$old$,
   $new$  PERFORM studio.studio_check_knowledge_applicability(p_location,input);
  IF p_edit IS NOT NULL THEN
    input:=input||$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing acceptance applicability check'; END IF;
 EXECUTE patched;
END $migration$;
