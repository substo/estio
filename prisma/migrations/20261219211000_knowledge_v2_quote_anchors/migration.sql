-- Exact quote anchors. An anchor binds one saved citation to an immutable source unit, that unit's content
-- hash (its version) and an explicit half-open UTF-8 byte range. The server checks that the quote is exactly
-- the bytes at that range. Reading-level span offsets count code points in the revision text; anchors count
-- bytes because they address stored source bytes. Citation indexes and span offsets are unchanged.
-- Anchors live beside the sealed citation rows, so history stays immutable. Legacy readers and writers are untouched.
CREATE TABLE studio.studio_knowledge_quote_anchors (
  location_id text NOT NULL REFERENCES public."Location"(id),
  statement_id uuid NOT NULL,
  revision_no bigint NOT NULL,
  evidence_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('verified', 'unverified')),
  -- 'excerpt' addresses a saved excerpt; 'extraction_unit' keeps a position the baseline already proved.
  unit_kind text CHECK (unit_kind IN ('excerpt', 'extraction_unit')),
  unit_id text,
  excerpt_id uuid,
  unit_hash text CHECK (unit_hash ~ '^[a-f0-9]{64}$'),
  start_byte integer CHECK (start_byte >= 0),
  end_byte integer,
  quote text,
  -- True only when the native position (time, region, line) was proved. A text match alone does not prove it.
  native_position_verified boolean NOT NULL DEFAULT false,
  reason text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (location_id, statement_id, revision_no, evidence_id),
  FOREIGN KEY (location_id, statement_id, revision_no, evidence_id)
    REFERENCES studio.studio_knowledge_statement_evidence(location_id, statement_id, revision_no, evidence_id),
  FOREIGN KEY (location_id, excerpt_id) REFERENCES studio.studio_knowledge_excerpts(location_id, id),
  CHECK (status = 'verified' AND unit_kind IS NOT NULL AND unit_id IS NOT NULL AND unit_hash IS NOT NULL
      AND start_byte IS NOT NULL AND end_byte > start_byte AND quote IS NOT NULL AND quote <> '' AND reason IS NULL
      AND (unit_kind <> 'excerpt' OR excerpt_id IS NOT NULL AND unit_id = excerpt_id::text)
    OR status = 'unverified' AND reason IS NOT NULL AND unit_kind IS NULL AND unit_id IS NULL AND excerpt_id IS NULL
      AND unit_hash IS NULL AND start_byte IS NULL AND end_byte IS NULL AND quote IS NULL AND NOT native_position_verified)
);
CREATE INDEX studio_knowledge_quote_anchors_excerpt_idx ON studio.studio_knowledge_quote_anchors(location_id, excerpt_id);
ALTER TABLE studio.studio_knowledge_quote_anchors ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON studio.studio_knowledge_quote_anchors FROM PUBLIC, anon, authenticated, service_role;

-- Every exact occurrence, in order, as half-open byte ranges. Overlapping matches count, so ambiguity is never hidden.
CREATE FUNCTION studio.studio_knowledge_quote_occurrences(p_content text, p_quote text)
RETURNS TABLE(occurrence integer, start_byte integer, end_byte integer)
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE body bytea:=convert_to(coalesce(p_content,''),'UTF8'); wanted bytea:=convert_to(coalesce(p_quote,''),'UTF8');
  skipped integer:=0; hit integer; found integer:=0;
BEGIN
  IF octet_length(wanted)=0 THEN RETURN; END IF;
  LOOP
    hit:=position(wanted IN substring(body FROM skipped+1));
    EXIT WHEN hit=0;
    found:=found+1;
    occurrence:=found; start_byte:=skipped+hit-1; end_byte:=start_byte+octet_length(wanted);
    RETURN NEXT;
    skipped:=start_byte+1;
  END LOOP;
END $$;

-- NULL when the quote is exactly the bytes at the range of this Location's saved unit at this version.
CREATE FUNCTION studio.studio_knowledge_check_quote_anchor(
  p_location text,p_excerpt uuid,p_unit_hash text,p_start integer,p_end integer,p_quote text
) RETURNS text LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE body bytea;
BEGIN
  SELECT convert_to(x.content,'UTF8') INTO body FROM studio.studio_knowledge_excerpts x
  WHERE x.location_id=p_location AND x.id=p_excerpt;
  IF NOT FOUND THEN RETURN 'source unit unavailable in this Location'; END IF;
  IF p_unit_hash IS DISTINCT FROM encode(sha256(body),'hex') THEN RETURN 'source version differs'; END IF;
  IF p_quote IS NULL OR p_quote='' OR p_start IS NULL OR p_end IS NULL OR p_start<0 OR p_end<=p_start
    OR p_end>octet_length(body) THEN RETURN 'range lies outside the source unit'; END IF;
  IF substring(body FROM p_start+1 FOR p_end-p_start) IS DISTINCT FROM convert_to(p_quote,'UTF8') THEN
    RETURN 'quote differs from the text at the range';
  END IF;
  RETURN NULL;
END $$;

CREATE FUNCTION studio.studio_check_knowledge_quote_anchor() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE ev studio.studio_knowledge_statement_evidence%rowtype; problem text;
BEGIN
  SELECT * INTO ev FROM studio.studio_knowledge_statement_evidence e
  WHERE (e.location_id,e.statement_id,e.revision_no,e.evidence_id)=(NEW.location_id,NEW.statement_id,NEW.revision_no,NEW.evidence_id);
  IF NOT FOUND THEN RAISE EXCEPTION 'Quote anchor needs saved evidence in this Location' USING ERRCODE='23503'; END IF;
  IF NEW.status='unverified' THEN RETURN NEW; END IF;
  IF ev.payload ? 'quote' AND ev.payload->>'quote' IS DISTINCT FROM NEW.quote THEN
    problem:='quote differs from the saved citation';
  ELSIF NEW.unit_kind='excerpt' THEN
    IF ev.excerpt_id IS DISTINCT FROM NEW.excerpt_id THEN problem:='unit is not the cited source';
    ELSE problem:=studio.studio_knowledge_check_quote_anchor(NEW.location_id,NEW.excerpt_id,NEW.unit_hash,NEW.start_byte,NEW.end_byte,NEW.quote);
    END IF;
  ELSIF ev.snapshot->>'positionStatus' IS DISTINCT FROM 'verified'
    OR (ev.snapshot#>>'{anchor,unitId}',ev.snapshot#>>'{anchor,unitHash}',ev.snapshot#>>'{anchor,startByte}',ev.snapshot#>>'{anchor,endByte}')
      IS DISTINCT FROM (NEW.unit_id,NEW.unit_hash,NEW.start_byte::text,NEW.end_byte::text) THEN
    problem:='extraction position was not proved at capture';
  END IF;
  IF problem IS NOT NULL THEN RAISE EXCEPTION 'Quote anchor rejected: %',problem USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER studio_check_knowledge_quote_anchor BEFORE INSERT ON studio.studio_knowledge_quote_anchors
  FOR EACH ROW EXECUTE FUNCTION studio.studio_check_knowledge_quote_anchor();
CREATE TRIGGER studio_seal_knowledge_quote_anchors BEFORE UPDATE OR DELETE ON studio.studio_knowledge_quote_anchors
  FOR EACH ROW EXECUTE FUNCTION studio.studio_reject_knowledge_history_mutation();
CREATE TRIGGER studio_preserve_knowledge_quote_anchors BEFORE TRUNCATE ON studio.studio_knowledge_quote_anchors
  FOR EACH STATEMENT EXECUTE FUNCTION studio.studio_reject_knowledge_history_mutation();

-- Persist a verified anchor for saved evidence. The table trigger repeats every check, so direct inserts cannot skip them.
CREATE FUNCTION studio.studio_knowledge_record_quote_anchor(
  p_location text,p_statement uuid,p_revision bigint,p_evidence uuid,p_excerpt uuid,p_unit_hash text,
  p_start integer,p_end integer,p_quote text
) RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  INSERT INTO studio.studio_knowledge_quote_anchors(location_id,statement_id,revision_no,evidence_id,status,unit_kind,unit_id,
    excerpt_id,unit_hash,start_byte,end_byte,quote)
  VALUES (p_location,p_statement,p_revision,p_evidence,'verified','excerpt',p_excerpt::text,p_excerpt,p_unit_hash,p_start,p_end,p_quote);
END $$;

-- The saved quote, reopened from its immutable unit. Later source editions are new units and cannot change it.
CREATE FUNCTION studio.studio_knowledge_reopen_quote_anchor(p_location text,p_statement uuid,p_revision bigint,p_evidence uuid)
RETURNS text LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT CASE a.unit_kind
    WHEN 'excerpt' THEN convert_from(substring(convert_to(x.content,'UTF8') FROM a.start_byte+1 FOR a.end_byte-a.start_byte),'UTF8')
    ELSE a.quote END
  FROM studio.studio_knowledge_quote_anchors a
  LEFT JOIN studio.studio_knowledge_excerpts x ON (x.location_id,x.id)=(a.location_id,a.excerpt_id)
  WHERE a.status='verified' AND (a.location_id,a.statement_id,a.revision_no,a.evidence_id)=(p_location,p_statement,p_revision,p_evidence)
$$;

-- Repeatable backfill. Match each copied citation's quote exactly in its saved excerpt, never in a live source.
-- One occurrence is verified. None or several stay unverified with a reason. No normalising or fuzzy matching.
-- Citations that already have a row are skipped, so repeating the call changes nothing.
CREATE FUNCTION studio.studio_knowledge_anchor_legacy_quotes() RETURNS TABLE(outcome text, citations bigint)
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE e record; body text; quote text; hits integer; why text;
BEGIN
  LOCK TABLE studio.studio_knowledge_quote_anchors IN SHARE ROW EXCLUSIVE MODE;
  FOR e IN SELECT s.* FROM studio.studio_knowledge_statement_evidence s
    WHERE s.legacy_evidence_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_quote_anchors a
      WHERE (a.location_id,a.statement_id,a.revision_no,a.evidence_id)=(s.location_id,s.statement_id,s.revision_no,s.evidence_id))
    ORDER BY s.location_id,s.statement_id,s.revision_no,s.evidence_id
  LOOP
    quote:=CASE WHEN jsonb_typeof(e.payload->'quote')='string' THEN e.payload->>'quote' END;
    why:=NULL;
    IF e.snapshot->>'positionStatus'='verified' AND e.snapshot#>>'{anchor,unitId}' IS NOT NULL AND quote IS NOT NULL THEN
      INSERT INTO studio.studio_knowledge_quote_anchors(location_id,statement_id,revision_no,evidence_id,status,unit_kind,unit_id,
        unit_hash,start_byte,end_byte,quote,native_position_verified)
      VALUES (e.location_id,e.statement_id,e.revision_no,e.evidence_id,'verified','extraction_unit',e.snapshot#>>'{anchor,unitId}',
        e.snapshot#>>'{anchor,unitHash}',(e.snapshot#>>'{anchor,startByte}')::integer,(e.snapshot#>>'{anchor,endByte}')::integer,quote,true);
      CONTINUE;
    END IF;
    IF quote IS NULL OR quote='' THEN why:='no saved quote';
    ELSE
      SELECT x.content INTO body FROM studio.studio_knowledge_excerpts x WHERE (x.location_id,x.id)=(e.location_id,e.excerpt_id);
      IF NOT FOUND THEN why:='no saved source text';
      ELSE
        SELECT count(*) INTO hits FROM studio.studio_knowledge_quote_occurrences(body,quote) o;
        IF hits=0 THEN why:='quote not found in saved source text';
        ELSIF hits>1 THEN why:='quote occurs more than once in saved source text';
        END IF;
      END IF;
    END IF;
    IF why IS NOT NULL THEN
      INSERT INTO studio.studio_knowledge_quote_anchors(location_id,statement_id,revision_no,evidence_id,status,reason)
      VALUES (e.location_id,e.statement_id,e.revision_no,e.evidence_id,'unverified',why);
    ELSE
      INSERT INTO studio.studio_knowledge_quote_anchors(location_id,statement_id,revision_no,evidence_id,status,unit_kind,unit_id,
        excerpt_id,unit_hash,start_byte,end_byte,quote)
      SELECT e.location_id,e.statement_id,e.revision_no,e.evidence_id,'verified','excerpt',e.excerpt_id::text,e.excerpt_id,
        encode(sha256(convert_to(body,'UTF8')),'hex'),o.start_byte,o.end_byte,quote
      FROM studio.studio_knowledge_quote_occurrences(body,quote) o;
    END IF;
  END LOOP;
  RETURN QUERY SELECT CASE WHEN a.status='verified' THEN a.unit_kind||' verified' ELSE a.reason END, count(*)
    FROM studio.studio_knowledge_quote_anchors a GROUP BY 1 ORDER BY 1;
END $$;

REVOKE ALL ON FUNCTION studio.studio_knowledge_quote_occurrences(text,text),
  studio.studio_knowledge_check_quote_anchor(text,uuid,text,integer,integer,text),
  studio.studio_check_knowledge_quote_anchor(),
  studio.studio_knowledge_record_quote_anchor(text,uuid,bigint,uuid,uuid,text,integer,integer,text),
  studio.studio_knowledge_reopen_quote_anchor(text,uuid,bigint,uuid),
  studio.studio_knowledge_anchor_legacy_quotes() FROM PUBLIC, anon, authenticated, service_role;

-- The cutover copy also re-anchors, so a fresh copy never leaves quotes unchecked.
CREATE OR REPLACE FUNCTION studio.studio_knowledge_copy_baseline() RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  -- Pause and drain app writers before calling. These locks also fence direct SQL writers and concurrent copies.
  LOCK TABLE studio.studio_knowledge_topics, studio.studio_knowledge_insights,
    studio.studio_knowledge_reading_levels, studio.studio_knowledge_evidence,
    studio.studio_knowledge_excerpts, studio.studio_knowledge_subject_sources, studio.studio_records,
    studio.studio_knowledge_outlines, studio.studio_idea_reviews IN SHARE MODE;
  LOCK TABLE studio.studio_knowledge_statements, studio.studio_knowledge_statement_revisions,
    studio.studio_knowledge_statement_evidence IN SHARE ROW EXCLUSIVE MODE;

  INSERT INTO studio.studio_knowledge_statements
    (location_id,id,legacy_insight_id,subject_id,topic_id,status,source_id,authority,lens,valid_from,payload,superseded_by,head_revision)
  SELECT b.* FROM studio.studio_knowledge_baseline_statements b
  WHERE NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_statements s WHERE (s.location_id,s.id)=(b.location_id,b.id));

  INSERT INTO studio.studio_knowledge_statement_revisions
    (location_id,statement_id,revision_no,full_text,levels,level_state,reason,original_status,actor_clerk_user_id,actor_app,created_at)
  SELECT b.* FROM studio.studio_knowledge_baseline_revisions b
  WHERE NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_statement_revisions r
    WHERE (r.location_id,r.statement_id,r.revision_no)=(b.location_id,b.statement_id,b.revision_no));

  -- The history trigger allows links only in the transaction that creates the revision.
  INSERT INTO studio.studio_knowledge_statement_evidence
    (location_id,statement_id,revision_no,evidence_id,legacy_evidence_id,excerpt_id,source_id,payload,snapshot,
      authority,relation,actor_clerk_user_id,actor_app,captured_at)
  SELECT b.* FROM studio.studio_knowledge_baseline_evidence b
  WHERE NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_statement_evidence e
    WHERE (e.location_id,e.statement_id,e.revision_no,e.evidence_id)=(b.location_id,b.statement_id,b.revision_no,b.evidence_id));

  IF EXISTS (SELECT 1 FROM studio.studio_knowledge_baseline_differences() WHERE differences<>0) THEN
    RAISE EXCEPTION 'Knowledge baseline differs from legacy storage' USING ERRCODE='55000';
  END IF;
  -- Re-anchor the copied citations by exact match in their saved source text. Repeating it adds nothing.
  PERFORM studio.studio_knowledge_anchor_legacy_quotes();
END $$;

REVOKE ALL ON FUNCTION studio.studio_knowledge_copy_baseline() FROM PUBLIC, anon, authenticated, service_role;
