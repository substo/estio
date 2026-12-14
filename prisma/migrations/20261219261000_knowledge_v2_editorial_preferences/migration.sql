-- Editorial memory belongs to the current membership and subject. Triage has its own policy.
CREATE TABLE studio.studio_knowledge_editorial_observations (
  location_id text NOT NULL,
  subject_id uuid NOT NULL,
  member_id text NOT NULL,
  change_id uuid NOT NULL,
  signal text NOT NULL CHECK (signal IN ('edit','skip','undo')),
  pattern text,
  PRIMARY KEY (location_id,change_id),
  FOREIGN KEY (location_id,change_id) REFERENCES studio.studio_knowledge_changes(location_id,id) ON DELETE CASCADE
);
CREATE INDEX studio_knowledge_editorial_observation_scope
  ON studio.studio_knowledge_editorial_observations(location_id,subject_id,member_id);

CREATE TABLE studio.studio_knowledge_editorial_rules (
  location_id text NOT NULL,
  subject_id uuid NOT NULL,
  member_id text NOT NULL,
  id uuid NOT NULL,
  instruction text NOT NULL CHECK (char_length(instruction) BETWEEN 1 AND 180),
  pattern text,
  evidence uuid[] NOT NULL DEFAULT '{}',
  version integer NOT NULL DEFAULT 1,
  PRIMARY KEY (location_id,subject_id,member_id,id),
  UNIQUE (location_id,subject_id,member_id,pattern),
  FOREIGN KEY (location_id,subject_id) REFERENCES studio.studio_knowledge_topics(location_id,id) ON DELETE CASCADE,
  CHECK ((pattern IS NULL AND cardinality(evidence)=0) OR (pattern IS NOT NULL AND cardinality(evidence)=2))
);
CREATE INDEX studio_knowledge_editorial_rule_evidence ON studio.studio_knowledge_editorial_rules USING gin(evidence);

CREATE TABLE studio.studio_knowledge_editorial_forgotten (
  location_id text NOT NULL,
  subject_id uuid NOT NULL,
  member_id text NOT NULL,
  pattern text NOT NULL,
  before_at timestamptz NOT NULL,
  PRIMARY KEY (location_id,subject_id,member_id,pattern),
  FOREIGN KEY (location_id,subject_id) REFERENCES studio.studio_knowledge_topics(location_id,id) ON DELETE CASCADE
);

-- Recognize a strict deletion-only edit at word level. This uses order and equality,
-- independent of vocabulary, and never saves the words or a digest of them.
CREATE FUNCTION studio.studio_knowledge_editorial_shortens(p_before text,p_after text)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE STRICT SET search_path='' AS $$
DECLARE before_words text[]:=regexp_split_to_array(lower(btrim(p_before)),'[[:space:]]+');
  after_words text[]:=regexp_split_to_array(lower(btrim(p_after)),'[[:space:]]+');
  word text; pos int:=1;
BEGIN
  before_words:=array_remove(before_words,'');
  after_words:=array_remove(after_words,'');
  IF cardinality(after_words)<1 OR cardinality(after_words)>=cardinality(before_words) THEN RETURN false; END IF;
  FOREACH word IN ARRAY coalesce(before_words,'{}') LOOP
    IF word=after_words[pos] THEN pos:=pos+1; END IF;
  END LOOP;
  RETURN pos=cardinality(after_words)+1;
END $$;

-- Use the saved source identity at read time. A paste counts once per exact content,
-- even when imported again or when it yielded several proposals. Only the actor's
-- own ordinary paste or shared web intake can contribute. Keep device-bound and
-- other private material out of editorial memory.
CREATE FUNCTION studio.studio_knowledge_editorial_unit(c studio.studio_knowledge_changes,p_app text,p_user text)
RETURNS text LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT CASE WHEN c.paste_version_id IS NOT NULL THEN (
    SELECT 'paste:'||encode(v.sha256,'hex') FROM studio.studio_knowledge_paste_versions v
    JOIN studio.studio_knowledge_paste_submissions s ON (s.location_id,s.id)=(v.location_id,v.submission_id)
    JOIN studio.studio_knowledge_paste_runs r ON (r.location_id,r.version_id)=(v.location_id,v.id)
    WHERE (v.location_id,v.id)=(c.location_id,c.paste_version_id)
      AND (s.subject_id,s.actor_app,s.actor_clerk_user_id)=(c.subject_id,p_app,p_user)
      AND NOT r.local_only AND studio.studio_knowledge_paste_version_active(v.location_id,v.id)
  ) ELSE (
    SELECT 'web:'||(i.source_item->>'key')||':'||i.source_fingerprint
    FROM studio.studio_jobs j
    JOIN studio.studio_knowledge_agent_intakes i ON (i.location_id,i.job_id)=(j.location_id,j.id)
    JOIN studio.studio_knowledge_subject_sources s
      ON (s.location_id,s.subject_id,s.id::text)=(j.location_id,c.subject_id,i.source_item->>'bindingId')
    JOIN studio.studio_knowledge_watches w ON (w.location_id,w.id)=(s.location_id,s.watch_id)
    JOIN studio.studio_records r ON (r.location_id,r.id)=(i.location_id,i.source_id)
    WHERE (j.location_id,j.id)=(c.location_id,(c.receipt->>'sourceIntakeJobId')::uuid)
      AND (i.source_item->>'app',j.created_by_clerk_user_id)=(p_app,p_user)
      AND w.source_type='web_page' AND s.visibility='location'
      AND s.enabled AND s.binned_at IS NULL AND s.detached_at IS NULL AND s.retired_at IS NULL
      AND coalesce(r.payload->>'visibility','') NOT IN ('private','restricted')
      AND NOT j.payload ? 'projectAccess' AND j.payload->>'localOnly' IS DISTINCT FROM 'true'
  ) END
$$;

CREATE FUNCTION studio.studio_knowledge_capture_editorial_observation()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
DECLARE origin studio.studio_knowledge_changes; member text; signal text; pattern text;
BEGIN
  IF NEW.result->>'outcome'='erased' AND TG_OP='UPDATE' AND OLD.result->>'outcome' IS DISTINCT FROM 'erased' THEN
    DELETE FROM studio.studio_knowledge_editorial_rules
      WHERE location_id=NEW.location_id AND evidence && array_remove(ARRAY[NEW.id,NEW.undone_by_change_id],NULL);
    DELETE FROM studio.studio_knowledge_editorial_observations
      WHERE location_id=NEW.location_id AND change_id IN (NEW.id,NEW.undone_by_change_id);
    RETURN NEW;
  END IF;
  IF TG_OP='UPDATE' AND OLD.result IS NOT DISTINCT FROM NEW.result THEN RETURN NEW; END IF;
  IF NEW.kind='undo' AND NEW.result->>'outcome'='undone' THEN
    SELECT * INTO origin FROM studio.studio_knowledge_changes WHERE (location_id,id)=(NEW.location_id,NEW.reverts_change_id);
    signal:='undo';
  ELSIF NEW.mode='owner' AND NEW.result->>'outcome'='applied' AND NEW.receipt ? 'edit' THEN
    origin:=NEW;
    signal:='edit';
    IF studio.studio_knowledge_editorial_shortens(NEW.receipt#>>'{input,text}',NEW.receipt#>>'{edit,text}') THEN
      pattern:='concise';
    END IF;
  ELSIF NEW.mode='dismiss' AND NEW.result->>'outcome'='dismissed' AND NOT NEW.result ? 'reason' THEN
    origin:=NEW;
    signal:='skip';
  ELSE
    RETURN NEW;
  END IF;
  IF studio.studio_knowledge_editorial_unit(origin,NEW.actor_app,NEW.actor_clerk_user_id) IS NULL THEN RETURN NEW; END IF;
  IF signal IN ('skip','undo') THEN pattern:='check_'||origin.kind; END IF;
  SELECT id INTO member FROM studio.studio_location_members
    WHERE (location_id,location_app,clerk_user_id)=(NEW.location_id,NEW.actor_app,NEW.actor_clerk_user_id)
      AND role IN ('owner','admin');
  IF member IS NOT NULL THEN
    INSERT INTO studio.studio_knowledge_editorial_observations VALUES (NEW.location_id,NEW.subject_id,member,NEW.id,signal,pattern)
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER studio_knowledge_editorial_observation AFTER INSERT OR UPDATE OF result ON studio.studio_knowledge_changes
  FOR EACH ROW EXECUTE FUNCTION studio.studio_knowledge_capture_editorial_observation();

CREATE FUNCTION studio.studio_knowledge_editorial_observations_for(p_location text,p_app text,p_user text,p_subject uuid,p_member text)
RETURNS TABLE(change_id uuid,receipt text,signal text,pattern text,at timestamptz,active boolean,unit text)
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT c.id,original.idempotency_key,o.signal,o.pattern,c.decided_at,c.undone_by_change_id IS NULL,
    studio.studio_knowledge_editorial_unit(original,p_app,p_user)
  FROM studio.studio_knowledge_editorial_observations o
  JOIN studio.studio_knowledge_changes c ON (c.location_id,c.id)=(o.location_id,o.change_id)
  JOIN studio.studio_knowledge_changes original ON (original.location_id,original.id)=(c.location_id,coalesce(c.reverts_change_id,c.id))
  WHERE (o.location_id,o.subject_id,o.member_id)=(p_location,p_subject,p_member)
    AND (c.actor_app,c.actor_clerk_user_id)=(p_app,p_user)
    AND original.receipt IS NOT NULL AND c.result->>'outcome'<>'erased'
    AND NOT studio.studio_knowledge_erasure_fenced(p_location,'change',c.id::text)
    AND NOT studio.studio_knowledge_erasure_fenced(p_location,'change',original.id::text)
$$;

CREATE FUNCTION studio.studio_knowledge_editorial_suggestions(p_location text,p_app text,p_user text,p_subject uuid,p_member text)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
  WITH unique_decisions AS (
    SELECT DISTINCT ON (o.pattern,o.unit) o.* FROM
      studio.studio_knowledge_editorial_observations_for(p_location,p_app,p_user,p_subject,p_member) o
    WHERE o.pattern IS NOT NULL AND o.unit IS NOT NULL
    ORDER BY o.pattern,o.unit,o.at,o.change_id
  ), candidates AS (
    SELECT o.pattern,count(*) AS supports,
      (array_agg(o.change_id ORDER BY o.at DESC,o.change_id))[1:2] AS evidence,
      (array_agg(o.receipt ORDER BY o.at DESC,o.change_id))[1:2] AS receipts
    FROM unique_decisions o
    LEFT JOIN studio.studio_knowledge_editorial_forgotten f
      ON (f.location_id,f.subject_id,f.member_id,f.pattern)=(p_location,p_subject,p_member,o.pattern)
    WHERE o.active AND o.at>coalesce(f.before_at,'-infinity')
      AND NOT EXISTS (SELECT FROM studio.studio_knowledge_editorial_rules r
        WHERE (r.location_id,r.subject_id,r.member_id,r.pattern)=(p_location,p_subject,p_member,o.pattern))
    GROUP BY o.pattern HAVING count(*)>=2
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('pattern',pattern,'count',supports,'evidence',evidence,'receipts',receipts,
    'instruction',CASE pattern
      WHEN 'concise' THEN 'Keep takeaways concise. Remove words that add no fact, scope or qualification.'
      WHEN 'check_add' THEN 'Before adding a takeaway, check whether it contributes a distinct fact. Use the existing takeaway if the evidence supports the same claim.'
      WHEN 'check_revise' THEN 'Before revising a takeaway, identify exactly what changed. Preserve the supported parts and keep distinct scopes separate.'
      WHEN 'check_merge' THEN 'Before merging takeaways, check that they express the same claim. Keep independent facts and distinct scopes separate.'
      WHEN 'check_link' THEN 'Link takeaways only when the evidence explains a specific, useful relationship between them.'
      WHEN 'check_confirm' THEN 'Before proposing a confirmation, check that the source independently supports the same claim, including its scope and qualifications.'
    END) ORDER BY supports DESC,pattern),'[]')
  FROM candidates
$$;

-- An erased seed invalidates the whole learned rule, even if its wording was edited.
CREATE FUNCTION studio.studio_knowledge_editorial_available(
  r studio.studio_knowledge_editorial_rules,p_app text,p_user text
) RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT r.pattern IS NULL OR cardinality(r.evidence)=(
   SELECT count(*) FROM studio.studio_knowledge_editorial_observations_for(r.location_id,p_app,p_user,r.subject_id,r.member_id) o
   WHERE o.change_id=ANY(r.evidence) AND o.unit IS NOT NULL AND o.active)
$$;

CREATE FUNCTION studio.studio_knowledge_editorial_prompt(j studio.studio_jobs,d studio.studio_devices)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT CASE WHEN count(*)>0 THEN jsonb_build_object('editorialPreferences',jsonb_agg(r.instruction ORDER BY r.id)) ELSE '{}' END
 FROM studio.studio_knowledge_editorial_rules r
 JOIN studio.studio_location_members m ON (m.location_id,m.id)=(r.location_id,r.member_id)
 WHERE (r.location_id,r.subject_id)=(j.location_id,(j.payload->>'subjectId')::uuid)
   AND (d.location_id,d.app,d.created_by)=(m.location_id,m.location_app,m.clerk_user_id)
   AND d.created_by=j.created_by_clerk_user_id AND m.role IN ('owner','admin')
   AND (NOT j.payload ? 'pasteSubmissionId' OR EXISTS (
     SELECT FROM studio.studio_knowledge_paste_submissions p
     WHERE (p.location_id,p.id,p.actor_app,p.actor_clerk_user_id)=(j.location_id,
       (j.payload->>'pasteSubmissionId')::uuid,d.app,d.created_by)))
   AND NOT j.payload ?| ARRAY['answerVersion','setupOutlineVersion','discussUpdateId']
   AND j.payload->>'setup' IS DISTINCT FROM 'true'
   AND (j.payload->>'answerOnly' IS DISTINCT FROM 'true' OR j.payload ? 'projectAccess')
   AND studio.studio_knowledge_editorial_available(r,d.app,d.created_by)
$$;

-- The approved lease receives the current rules. Never persist them in the job or
-- pass the requester's settings to a teammate's device. Claim paths stay unchanged.
DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_knowledge_agent_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
  patched:=replace(def,$old$'payload',j.payload||jsonb_build_object('capability',j.lease_token)$old$,
    $new$'payload',j.payload||studio.studio_knowledge_editorial_prompt(j,d)||jsonb_build_object('capability',j.lease_token)$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing editorial paste claim hook'; END IF;
  def:=patched;
  patched:=replace(def,$old$'payload',j.payload||jsonb_build_object('capability',intake.capability$old$,
    $new$'payload',j.payload||studio.studio_knowledge_editorial_prompt(j,d)||jsonb_build_object('capability',intake.capability$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing editorial intake claim hook'; END IF;
  EXECUTE patched;
END $migration$;

-- Settings and proposal reads recheck the same membership. The tree lock serializes
-- settings changes with Review and erasure. Version and evidence checks fence stale forms.
CREATE FUNCTION studio.studio_knowledge_editorial_memory(
  p_location text,p_app text,p_user text,p_subject uuid,p_action text DEFAULT 'read',p_input jsonb DEFAULT '{}'
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE member text; rule studio.studio_knowledge_editorial_rules; rule_id uuid; rule_version int;
  pattern_key text; support uuid[]:='{}'; proposal jsonb; text_value text;
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
  SELECT id INTO STRICT member FROM studio.studio_location_members
    WHERE (location_id,location_app,clerk_user_id)=(p_location,p_app,p_user);
  IF NOT EXISTS (SELECT FROM studio.studio_knowledge_topics WHERE (location_id,id,subject_id)=(p_location,p_subject,p_subject)) THEN
    RAISE EXCEPTION 'Subject unavailable' USING ERRCODE='P0002';
  END IF;
  IF p_action='read' THEN
    RETURN jsonb_build_object('suggestions',studio.studio_knowledge_editorial_suggestions(p_location,p_app,p_user,p_subject,member),
      'rules',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'version',r.version,'instruction',r.instruction,
        'pattern',r.pattern,'active',studio.studio_knowledge_editorial_available(r,p_app,p_user),
        'receipts',ARRAY(SELECT o.receipt FROM studio.studio_knowledge_editorial_observations_for(p_location,p_app,p_user,p_subject,member) o
          WHERE o.change_id=ANY(r.evidence) AND o.unit IS NOT NULL)) ORDER BY r.id),'[]')
        FROM studio.studio_knowledge_editorial_rules r WHERE (r.location_id,r.subject_id,r.member_id)=(p_location,p_subject,member)
          AND NOT EXISTS (SELECT FROM studio.studio_knowledge_changes c
            WHERE c.location_id=r.location_id AND c.id=ANY(r.evidence) AND (
              studio.studio_knowledge_erasure_fenced(p_location,'change',c.id::text)
              OR studio.studio_knowledge_erasure_fenced(p_location,'change',c.reverts_change_id::text)))),
      'observations',(SELECT coalesce(jsonb_agg(to_jsonb(o)-'unit' ORDER BY o.at DESC,o.change_id),'[]') FROM (
        SELECT * FROM studio.studio_knowledge_editorial_observations_for(p_location,p_app,p_user,p_subject,member)
        WHERE unit IS NOT NULL ORDER BY at DESC,change_id LIMIT 20
      ) o));
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0));
  IF p_action IS NULL OR p_action NOT IN ('add','confirm','edit','forget','dismiss') OR jsonb_typeof(p_input) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Invalid editorial action' USING ERRCODE='22023';
  END IF;
  rule_id:=(p_input->>'id')::uuid;
  rule_version:=(p_input->>'version')::int;
  text_value:=btrim(p_input->>'instruction');
  IF p_action IN ('add','confirm','edit') AND (
    coalesce(char_length(text_value),0) NOT BETWEEN 1 AND 180 OR text_value ~ '[[:cntrl:]]'
  ) THEN RAISE EXCEPTION 'Invalid editorial instruction' USING ERRCODE='22023'; END IF;

  IF p_action IN ('confirm','dismiss') THEN
    SELECT value INTO proposal FROM jsonb_array_elements(studio.studio_knowledge_editorial_suggestions(
      p_location,p_app,p_user,p_subject,member)) WHERE value->>'pattern'=p_input->>'pattern';
    IF proposal IS NULL OR proposal->'evidence' IS DISTINCT FROM p_input->'evidence' THEN
      RAISE EXCEPTION 'Review evidence changed' USING ERRCODE='40001';
    END IF;
    pattern_key:=proposal->>'pattern';
    support:=ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(proposal->'evidence'));
  ELSIF p_action IN ('edit','forget') THEN
    SELECT * INTO rule FROM studio.studio_knowledge_editorial_rules
      WHERE (location_id,subject_id,member_id,id)=(p_location,p_subject,member,rule_id);
    IF NOT FOUND OR rule.version IS DISTINCT FROM rule_version THEN
      RAISE EXCEPTION 'Preference changed' USING ERRCODE='40001';
    END IF;
    pattern_key:=rule.pattern;
  END IF;

  IF p_action IN ('add','confirm') THEN
    IF p_action='add' AND rule_id IS NOT NULL AND EXISTS (
      SELECT FROM studio.studio_knowledge_editorial_rules r
      WHERE (r.location_id,r.subject_id,r.member_id,r.id,r.instruction,r.version)=(p_location,p_subject,member,rule_id,text_value,1)
        AND r.pattern IS NULL
    ) THEN RETURN studio.studio_knowledge_editorial_memory(p_location,p_app,p_user,p_subject); END IF;
    IF (SELECT count(*) FROM studio.studio_knowledge_editorial_rules
      WHERE (location_id,subject_id,member_id)=(p_location,p_subject,member))>=4 THEN
      RAISE EXCEPTION 'A subject can have four editorial preferences' USING ERRCODE='KN001';
    END IF;
    INSERT INTO studio.studio_knowledge_editorial_rules(location_id,subject_id,member_id,id,instruction,pattern,evidence)
      VALUES (p_location,p_subject,member,coalesce(rule_id,gen_random_uuid()),text_value,pattern_key,support);
  ELSIF p_action='edit' THEN
    UPDATE studio.studio_knowledge_editorial_rules SET instruction=text_value,version=version+1
      WHERE (location_id,subject_id,member_id,id)=(p_location,p_subject,member,rule_id);
  ELSIF p_action='forget' THEN
    DELETE FROM studio.studio_knowledge_editorial_rules WHERE (location_id,subject_id,member_id,id)=(p_location,p_subject,member,rule_id);
  END IF;
  IF p_action IN ('forget','dismiss') AND pattern_key IS NOT NULL THEN
    INSERT INTO studio.studio_knowledge_editorial_forgotten VALUES (p_location,p_subject,member,pattern_key,clock_timestamp())
    ON CONFLICT (location_id,subject_id,member_id,pattern) DO UPDATE SET before_at=excluded.before_at;
  END IF;
  RETURN studio.studio_knowledge_editorial_memory(p_location,p_app,p_user,p_subject);
END $$;

ALTER TABLE studio.studio_knowledge_editorial_observations ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio.studio_knowledge_editorial_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio.studio_knowledge_editorial_forgotten ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON studio.studio_knowledge_editorial_observations,studio.studio_knowledge_editorial_rules,
  studio.studio_knowledge_editorial_forgotten FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION studio.studio_knowledge_editorial_shortens(text,text),
  studio.studio_knowledge_editorial_unit(studio.studio_knowledge_changes,text,text),
  studio.studio_knowledge_capture_editorial_observation(),studio.studio_knowledge_editorial_observations_for(text,text,text,uuid,text),
  studio.studio_knowledge_editorial_suggestions(text,text,text,uuid,text),
  studio.studio_knowledge_editorial_available(studio.studio_knowledge_editorial_rules,text,text),
  studio.studio_knowledge_editorial_prompt(studio.studio_jobs,studio.studio_devices),
  studio.studio_knowledge_editorial_memory(text,text,text,uuid,text,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_knowledge_editorial_memory(text,text,text,uuid,text,jsonb) TO service_role;
