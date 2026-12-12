-- Persist the comparison proof with the section receipt. Keep the approved reader and writer on their current paths.
ALTER TABLE studio.studio_knowledge_paste_runs
  ADD COLUMN comparison_lease uuid,
  ADD COLUMN searched boolean NOT NULL DEFAULT false,
  ADD COLUMN compared_heads jsonb NOT NULL DEFAULT '{}';

CREATE FUNCTION studio.studio_knowledge_paste_proposal(
  j studio.studio_jobs, r studio.studio_knowledge_paste_runs, u studio.studio_knowledge_paste_units,
  part_id uuid, a jsonb
) RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  op text := a->>'operation';
  base jsonb := a->'baseVersions';
  candidate record;
  intake studio.studio_knowledge_agent_intakes;
  proposal jsonb;
  evidence_ids uuid[];
  subject uuid := (j.payload->>'subjectId')::uuid;
BEGIN
  IF op IS NULL OR op NOT IN ('add','revise','merge','link','confirm')
    OR jsonb_typeof(base) IS DISTINCT FROM 'object'
    OR coalesce(char_length(btrim(a->>'requestKey')),0) NOT BETWEEN 1 AND 100
    OR coalesce(char_length(btrim(a->>'reason')),0) NOT BETWEEN 1 AND 600 THEN
    RAISE EXCEPTION 'Invalid paste proposal' USING ERRCODE = 'KA004';
  END IF;
  IF NOT r.searched OR r.comparison_lease IS DISTINCT FROM j.lease_token THEN
    RAISE EXCEPTION 'Search Knowledge before comparing the paste' USING ERRCODE = 'KA002';
  END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(base)) > 32 THEN
    RAISE EXCEPTION 'Too many compared revisions' USING ERRCODE = 'KA004';
  END IF;
  -- The scoped proposal validator also checks target count, current status, destination and expected target versions.
  IF op IN ('confirm','link') AND (a ? 'text' OR a ? 'levels') THEN
    RAISE EXCEPTION 'This operation keeps the current text' USING ERRCODE = 'KA004';
  END IF;
  IF a ? 'conflict' AND (op <> 'revise' OR a->'conflict' IS DISTINCT FROM 'true'::jsonb) THEN
    RAISE EXCEPTION 'Only a revision can carry a conflict' USING ERRCODE = 'KA004';
  END IF;
  IF jsonb_typeof(a->'evidenceRefs') IS DISTINCT FROM 'array'
    OR jsonb_array_length(a->'evidenceRefs') NOT BETWEEN 1 AND 8
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(a->'evidenceRefs') ref
      WHERE ref->>'chunkId' IS DISTINCT FROM part_id::text OR jsonb_typeof(ref->'quote') IS DISTINCT FROM 'string'
        OR char_length(ref->>'quote') NOT BETWEEN 1 AND 1200 OR ref - 'chunkId' - 'quote' <> '{}') THEN
    RAISE EXCEPTION 'Cite a quote from the current paste section' USING ERRCODE = 'KA003';
  END IF;
  intake.id := r.version_id;
  intake.read_parts := ARRAY[part_id];
  proposal := studio.studio_knowledge_agent_proposal(j, intake, NULL,
    a || jsonb_build_object('operation', CASE op WHEN 'add' THEN 'insert' WHEN 'confirm' THEN 'corroborate' ELSE op END));
  FOR candidate IN SELECT key AS id, value AS revision FROM jsonb_each(base) LOOP
    IF r.compared_heads->candidate.id IS DISTINCT FROM candidate.revision OR NOT EXISTS (
      SELECT 1 FROM studio.studio_knowledge_insights i WHERE i.location_id=j.location_id AND i.subject_id=subject
      AND i.id::text=candidate.id AND to_jsonb(i.version)=candidate.revision AND i.status='approved'
      AND i.superseded_by IS NULL AND studio.studio_knowledge_code_current(j.location_id,i.id)
    ) THEN
      RAISE EXCEPTION 'Read the full current statement before proposing a change' USING ERRCODE = 'KA002';
    END IF;
  END LOOP;
  IF op IN ('add','revise','merge') THEN
    -- The indexes stay in the receipt. This check uses temporary IDs to validate the complete set.
    IF coalesce(char_length(a->>'text'),0) NOT BETWEEN 1 AND 4000 THEN
      RAISE EXCEPTION 'Invalid proposed statement text' USING ERRCODE = 'KA004';
    END IF;
    SELECT array_agg(gen_random_uuid()) INTO evidence_ids FROM jsonb_array_elements(proposal->'evidence');
    IF studio.studio_validate_revision_reading_levels(a->>'text',a->'levels',evidence_ids,true,evidence_ids) IS NULL THEN
      RAISE EXCEPTION 'Invalid cited reading levels' USING ERRCODE = 'KA004';
    END IF;
  END IF;
  RETURN proposal || jsonb_build_object(
    'input', a, 'proposalId', md5(part_id || ':' || (a->>'requestKey'))::uuid,
    'unitHash', encode(sha256(u.body),'hex'));
END $$;

-- Existing leases can finish with the contract they claimed. New leases claim only on a capable companion.
ALTER FUNCTION studio.studio_knowledge_paste_tool(studio.studio_jobs,text,jsonb) RENAME TO studio_knowledge_paste_tool_v1;
CREATE FUNCTION studio.studio_knowledge_paste_tool(j studio.studio_jobs, p_tool text, a jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  r studio.studio_knowledge_paste_runs;
  u studio.studio_knowledge_paste_units;
  outcome jsonb;
  proposal jsonb;
  part_id uuid;
BEGIN
  IF j.payload->>'pasteProposalVersion' IS DISTINCT FROM '1' THEN
    RETURN studio.studio_knowledge_paste_tool_v1(j,p_tool,a);
  END IF;
  SELECT * INTO STRICT r FROM studio.studio_knowledge_paste_runs
  WHERE location_id = j.location_id AND job_id = j.id FOR UPDATE;
  CASE p_tool
  WHEN 'search_knowledge', 'read_section' THEN
    outcome := studio.studio_knowledge_paste_tool_v1(j,p_tool,a);
    IF r.read_lease IS DISTINCT FROM j.lease_token THEN RETURN outcome; END IF;
    IF p_tool = 'search_knowledge' AND coalesce(btrim(a->>'query'),'') <> ''
      AND coalesce(a->>'rootId',j.payload->>'subjectId')=j.payload->>'subjectId'
      AND coalesce((a->>'includeDescendants')::boolean,true) AND NOT (a ?| ARRAY['asOf','relatedTo']) THEN
      UPDATE studio.studio_knowledge_paste_runs SET searched=true, comparison_lease=j.lease_token,
        compared_heads=CASE WHEN comparison_lease=j.lease_token THEN compared_heads ELSE '{}' END
      WHERE location_id=r.location_id AND submission_id=r.submission_id;
    ELSIF p_tool = 'read_section' AND r.comparison_lease=j.lease_token AND r.searched
      AND outcome->>'level'='full' AND outcome ? 'topicId' THEN
      UPDATE studio.studio_knowledge_paste_runs SET compared_heads=compared_heads||jsonb_build_object(outcome->>'id',outcome->'revision')
      WHERE location_id=r.location_id AND submission_id=r.submission_id;
    END IF;
    RETURN outcome;
  WHEN 'propose_paste_change', 'link' THEN
    IF r.read_lease IS DISTINCT FROM j.lease_token THEN
      RAISE EXCEPTION 'Read the current section first' USING ERRCODE = 'KA003';
    END IF;
    IF p_tool = 'link' THEN
      a := a || '{"operation":"link"}';
    ELSIF a->>'operation' = 'link' THEN
      RAISE EXCEPTION 'Use the link tool' USING ERRCODE = 'KA004';
    END IF;
    proposal := r.staged->(a->>'requestKey');
    IF proposal IS NOT NULL THEN
      IF proposal->'input' IS DISTINCT FROM a THEN RAISE EXCEPTION 'Request key already used' USING ERRCODE = 'KA004'; END IF;
    ELSE
      IF (SELECT count(*) FROM jsonb_object_keys(r.staged)) >= 20 THEN
        RAISE EXCEPTION 'Section proposal limit reached' USING ERRCODE = 'KA006';
      END IF;
      SELECT * INTO STRICT u FROM studio.studio_knowledge_paste_units
      WHERE location_id=r.location_id AND version_id=r.version_id AND ordinal=r.next_ordinal;
      part_id := studio.studio_knowledge_paste_part_id(r.version_id,u.ordinal);
      proposal := studio.studio_knowledge_paste_proposal(j,r,u,part_id,a);
      UPDATE studio.studio_knowledge_paste_runs SET staged=staged||jsonb_build_object(a->>'requestKey',proposal)
      WHERE location_id=r.location_id AND submission_id=r.submission_id;
    END IF;
    RETURN jsonb_build_object('proposalId',proposal->'proposalId','affectedSections',
      jsonb_build_array(a->'targetTopicId')||coalesce(a->'targetIds','[]'));
  WHEN 'complete_intake' THEN
    outcome := studio.studio_knowledge_paste_tool_v1(j,p_tool,a);
    -- Reuse the coverage receipt for Skip. No statement or evidence is created for a skipped section.
    IF r.read_lease=j.lease_token THEN
      UPDATE studio.studio_knowledge_paste_sections SET outcomes=outcomes||jsonb_build_object(
        'proposalVersion',1,'comparedVersions',CASE WHEN r.comparison_lease=j.lease_token THEN r.compared_heads ELSE '{}' END)
      WHERE location_id=r.location_id AND version_id=r.version_id AND ordinal=r.next_ordinal;
      UPDATE studio.studio_knowledge_paste_runs SET comparison_lease=NULL,searched=false,compared_heads='{}'
      WHERE location_id=r.location_id AND submission_id=r.submission_id;
    END IF;
    RETURN outcome;
  WHEN 'propose_change' THEN
    RAISE EXCEPTION 'Use the stored paste proposal tool' USING ERRCODE = 'KA004';
  ELSE
    RETURN studio.studio_knowledge_paste_tool_v1(j,p_tool,a);
  END CASE;
END $$;

DO $migration$
DECLARE def text; patched text;
BEGIN
  def := pg_get_functiondef('studio.studio_prepare_knowledge_paste_claim(studio.studio_devices)'::regprocedure);
  patched := replace(def, $old$'knowledgeAgentPasteVersion' IS DISTINCT FROM '1'$old$, $new$'knowledgeAgentPasteVersion' IS DISTINCT FROM '2'$new$);
  IF patched = def THEN RAISE EXCEPTION 'Missing paste capability check'; END IF;
  def := patched;
  patched := replace(def, $old$execution_target = 'device', device_id = d.id, route = plan,$old$,
    $new$execution_target = 'device', device_id = d.id, route = plan, payload = payload||'{"pasteProposalVersion":1}',$new$);
  IF patched = def THEN RAISE EXCEPTION 'Missing paste claim stamp'; END IF;
  EXECUTE patched;

  def := pg_get_functiondef('studio.studio_knowledge_agent_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
  patched := replace(def, $old$d.report->>'knowledgeAgentPasteVersion'='1'$old$,
    $new$d.report->>'knowledgeAgentPasteVersion'='2' AND payload->>'pasteProposalVersion'='1'$new$);
  IF patched = def THEN RAISE EXCEPTION 'Missing paste claim capability'; END IF;
  EXECUTE patched;
END $migration$;

REVOKE ALL ON FUNCTION
  studio.studio_knowledge_paste_proposal(studio.studio_jobs,studio.studio_knowledge_paste_runs,studio.studio_knowledge_paste_units,uuid,jsonb),
  studio.studio_knowledge_paste_tool(studio.studio_jobs,text,jsonb)
  FROM PUBLIC, anon, authenticated, service_role;

-- An accepted revision can point directly at the immutable paste unit. The staged receipt keeps
-- everything needed for this call. The apply transaction inserts the revision and evidence first.
ALTER TABLE studio.studio_knowledge_quote_anchors
  DROP CONSTRAINT studio_knowledge_quote_anchors_unit_kind_check,
  ADD CONSTRAINT studio_knowledge_quote_anchors_unit_kind_check CHECK (unit_kind IN ('excerpt','extraction_unit','paste_unit')),
  ADD COLUMN paste_version_id uuid,
  ADD COLUMN paste_ordinal integer,
  ADD FOREIGN KEY (location_id,paste_version_id,paste_ordinal)
    REFERENCES studio.studio_knowledge_paste_units(location_id,version_id,ordinal),
  ADD CHECK (CASE WHEN unit_kind='paste_unit' THEN paste_version_id IS NOT NULL AND paste_ordinal IS NOT NULL AND excerpt_id IS NULL
    ELSE paste_version_id IS NULL AND paste_ordinal IS NULL END);

CREATE FUNCTION studio.studio_check_knowledge_paste_quote_anchor() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  unit studio.studio_knowledge_paste_units;
  ev studio.studio_knowledge_statement_evidence;
BEGIN
  SELECT * INTO STRICT ev FROM studio.studio_knowledge_statement_evidence
  WHERE (location_id,statement_id,revision_no,evidence_id)=(NEW.location_id,NEW.statement_id,NEW.revision_no,NEW.evidence_id);
  SELECT u.* INTO unit FROM studio.studio_knowledge_paste_units u
  JOIN studio.studio_knowledge_paste_versions v ON (v.location_id,v.id)=(u.location_id,u.version_id)
  JOIN studio.studio_knowledge_paste_submissions p ON (p.location_id,p.id)=(v.location_id,v.submission_id)
  JOIN studio.studio_knowledge_statements s ON s.location_id=p.location_id AND s.subject_id=p.subject_id
  WHERE (u.location_id,u.version_id,u.ordinal)=(NEW.location_id,NEW.paste_version_id,NEW.paste_ordinal)
    AND s.id=NEW.statement_id AND p.id::text=ev.payload->>'submissionId';
  IF NOT FOUND OR NEW.unit_id IS DISTINCT FROM studio.studio_knowledge_paste_part_id(unit.version_id,unit.ordinal)::text
    OR NEW.unit_hash IS DISTINCT FROM encode(sha256(unit.body),'hex')
    OR (ev.payload->>'sourceRevisionId',ev.payload->>'ordinal',ev.payload->>'partId',ev.payload->>'startByte',ev.payload->>'endByte',ev.payload->>'quote')
      IS DISTINCT FROM (NEW.paste_version_id::text,NEW.paste_ordinal::text,NEW.unit_id,NEW.start_byte::text,NEW.end_byte::text,NEW.quote)
    OR NEW.start_byte < 0 OR NEW.end_byte <= NEW.start_byte OR NEW.end_byte > octet_length(unit.body)
    OR substring(unit.body FROM NEW.start_byte+1 FOR NEW.end_byte-NEW.start_byte) IS DISTINCT FROM convert_to(NEW.quote,'UTF8') THEN
    RAISE EXCEPTION 'Paste quote anchor differs from the saved evidence or source unit' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;

DO $migration$
DECLARE def text; patched text;
BEGIN
  def := pg_get_functiondef('studio.studio_check_knowledge_quote_anchor()'::regprocedure);
  patched := replace(def, $old$ELSIF ev.snapshot->>'positionStatus'$old$,
    $new$ELSIF NEW.unit_kind='paste_unit' THEN RETURN NEW;
  ELSIF ev.snapshot->>'positionStatus'$new$);
  IF patched = def THEN RAISE EXCEPTION 'Missing quote anchor validation branch'; END IF;
  EXECUTE patched;
END $migration$;

CREATE TRIGGER studio_check_knowledge_paste_quote_anchor BEFORE INSERT ON studio.studio_knowledge_quote_anchors
  FOR EACH ROW WHEN (NEW.unit_kind='paste_unit') EXECUTE FUNCTION studio.studio_check_knowledge_paste_quote_anchor();

CREATE FUNCTION studio.studio_knowledge_record_quote_anchor(
  p_location text,p_statement uuid,p_revision bigint,p_evidence uuid,p_unit_hash text
) RETURNS void LANGUAGE sql SET search_path = '' AS $$
  INSERT INTO studio.studio_knowledge_quote_anchors(location_id,statement_id,revision_no,evidence_id,status,
    unit_kind,unit_id,unit_hash,start_byte,end_byte,quote,paste_version_id,paste_ordinal)
  SELECT location_id,statement_id,revision_no,evidence_id,'verified','paste_unit',payload->>'partId',p_unit_hash,
    (payload->>'startByte')::integer,(payload->>'endByte')::integer,payload->>'quote',
    (payload->>'sourceRevisionId')::uuid,(payload->>'ordinal')::integer
  FROM studio.studio_knowledge_statement_evidence
  WHERE (location_id,statement_id,revision_no,evidence_id)=(p_location,p_statement,p_revision,p_evidence)
$$;

-- Consume selected receipts by their saved IDs. A paste proposal's evidence row uses citation as its payload.
CREATE FUNCTION studio.studio_knowledge_record_paste_proposal_anchor(
  p_location text,p_version uuid,p_ordinal integer,p_receipt uuid,p_citation_index integer,
  p_statement uuid,p_revision bigint,p_evidence uuid
) RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  proposal jsonb;
  citation jsonb;
BEGIN
  SELECT p.value INTO STRICT proposal
  FROM studio.studio_knowledge_paste_sections s, jsonb_array_elements(s.outcomes->'proposals') p
  WHERE (s.location_id,s.version_id,s.ordinal)=(p_location,p_version,p_ordinal)
    AND p.value->>'proposalId'=p_receipt::text AND s.outcomes->>'proposalVersion'='1';
  citation := proposal->'evidence'->p_citation_index->'citation';
  IF p_citation_index < 0 OR citation IS NULL OR NOT EXISTS (
    SELECT 1 FROM studio.studio_knowledge_statement_evidence
    WHERE (location_id,statement_id,revision_no,evidence_id)=(p_location,p_statement,p_revision,p_evidence)
      AND payload=citation
  ) THEN
    RAISE EXCEPTION 'Save the receipt citation on the revision before recording its anchor' USING ERRCODE='23514';
  END IF;
  PERFORM studio.studio_knowledge_record_quote_anchor(p_location,p_statement,p_revision,p_evidence,proposal->>'unitHash');
END $$;

REVOKE ALL ON FUNCTION studio.studio_check_knowledge_paste_quote_anchor(),
  studio.studio_knowledge_record_quote_anchor(text,uuid,bigint,uuid,text),
  studio.studio_knowledge_record_paste_proposal_anchor(text,uuid,integer,uuid,integer,uuid,bigint,uuid)
  FROM PUBLIC, anon, authenticated, service_role;
