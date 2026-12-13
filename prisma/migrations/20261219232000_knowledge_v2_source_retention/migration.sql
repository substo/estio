-- Sealed evidence and anchors reference the durable address. The larger, immutable unit can be removed independently.
CREATE TABLE studio.studio_knowledge_excerpt_addresses (
  location_id text NOT NULL REFERENCES public."Location"(id),
  id uuid NOT NULL,
  source_binding_id uuid NOT NULL,
  restricted boolean NOT NULL,
  removed_at timestamptz,
  PRIMARY KEY (location_id,id)
);
ALTER TABLE studio.studio_knowledge_excerpt_addresses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE studio.studio_knowledge_excerpt_addresses FROM PUBLIC,anon,authenticated,service_role;

INSERT INTO studio.studio_knowledge_excerpt_addresses(location_id,id,source_binding_id,restricted)
SELECT x.location_id,x.id,x.source_id,
  coalesce(x.meta->>'visibility' IN ('restricted','private'),false) OR s.visibility='restricted'
  OR coalesce(r.payload->>'visibility' IN ('restricted','private'),false)
FROM studio.studio_knowledge_excerpts x
JOIN studio.studio_knowledge_subject_sources s ON (s.location_id,s.id)=(x.location_id,x.source_id)
LEFT JOIN studio.studio_records r ON (r.location_id,r.id)=(s.location_id,s.library_record_id);

CREATE FUNCTION studio.studio_record_knowledge_excerpt_address() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  INSERT INTO studio.studio_knowledge_excerpt_addresses(location_id,id,source_binding_id,restricted)
  SELECT NEW.location_id,NEW.id,NEW.source_id,
    coalesce(NEW.meta->>'visibility' IN ('restricted','private'),false) OR s.visibility='restricted'
    OR coalesce(r.payload->>'visibility' IN ('restricted','private'),false)
  FROM studio.studio_knowledge_subject_sources s
  LEFT JOIN studio.studio_records r ON (r.location_id,r.id)=(s.location_id,s.library_record_id)
  WHERE (s.location_id,s.id)=(NEW.location_id,NEW.source_id);
  RETURN NEW;
END $$;
CREATE TRIGGER studio_record_knowledge_excerpt_address AFTER INSERT ON studio.studio_knowledge_excerpts
FOR EACH ROW EXECUTE FUNCTION studio.studio_record_knowledge_excerpt_address();

DO $migration$
DECLARE f record; moved integer:=0;
BEGIN
  FOR f IN SELECT conname,conrelid::regclass AS target FROM pg_constraint WHERE contype='f'
    AND confrelid='studio.studio_knowledge_excerpts'::regclass AND conrelid IN (
      'studio.studio_knowledge_statement_evidence'::regclass,'studio.studio_knowledge_quote_anchors'::regclass,
      'studio.studio_knowledge_evidence'::regclass)
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I, ADD CONSTRAINT %I FOREIGN KEY (location_id,excerpt_id) REFERENCES studio.studio_knowledge_excerpt_addresses(location_id,id)',
      f.target,f.conname,f.conname);
    moved:=moved+1;
  END LOOP;
  IF moved<>3 THEN RAISE EXCEPTION 'Unexpected Knowledge excerpt reference count'; END IF;
END $migration$;

CREATE OR REPLACE FUNCTION studio.studio_bind_knowledge_citation_source() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  SELECT a.source_binding_id INTO NEW.source_binding_id
  FROM studio.studio_knowledge_statement_evidence e JOIN studio.studio_knowledge_excerpt_addresses a
    ON (a.location_id,a.id)=(e.location_id,e.excerpt_id)
  WHERE (e.location_id,e.statement_id,e.revision_no,e.evidence_id)=(NEW.location_id,NEW.statement_id,NEW.revision_no,NEW.evidence_id);
  RETURN NEW;
END $$;

-- Preserve the record-level restriction even after its original and its registration disappear.
CREATE TABLE studio.studio_knowledge_removed_library (
  location_id text NOT NULL REFERENCES public."Location"(id),
  record_id uuid NOT NULL,
  restricted boolean NOT NULL,
  PRIMARY KEY (location_id,record_id)
);
ALTER TABLE studio.studio_knowledge_removed_library ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE studio.studio_knowledge_removed_library FROM PUBLIC,anon,authenticated,service_role;

DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_knowledge_resolve_evidence(text,text,text,uuid,bigint,uuid)'::regprocedure);
  patched:=replace(def,$old$  restricted:=src.visibility='restricted'$old$,
    $new$  restricted:=EXISTS (SELECT FROM studio.studio_knowledge_excerpt_addresses a
      WHERE (a.location_id,a.id)=(p_location,e.excerpt_id) AND a.restricted AND (a.removed_at IS NOT NULL OR src.id IS NULL))
    OR EXISTS (SELECT FROM studio.studio_knowledge_removed_library l
      WHERE (l.location_id,l.record_id)=(p_location,e.source_id) AND l.restricted)
    OR src.visibility='restricted'$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing saved citation visibility gate'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_resolve_evidence_before_visibility(text,text,text,uuid,bigint,uuid)'::regprocedure);
  patched:=replace(def,$old$  IF src.kind='library_item' THEN$old$,
    $new$  IF NOT unit_present AND EXISTS (SELECT FROM studio.studio_knowledge_excerpt_addresses d
      WHERE (d.location_id,d.id)=(p_location,e.excerpt_id) AND d.removed_at IS NOT NULL) THEN
    removed:=true;
  ELSIF EXISTS (SELECT FROM studio.studio_knowledge_removed_library l WHERE (l.location_id,l.record_id)=(p_location,e.source_id)) THEN
    removed:=true;
  ELSIF src.kind='library_item' THEN$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing saved citation original check'; END IF;
  EXECUTE patched;
END $migration$;

-- The caller owns the source/record lock and has fenced its writers. Snapshot verification never consults a live URL.
CREATE FUNCTION studio.studio_retain_knowledge_source_quotes(p_location text,p_sources uuid[],p_records uuid[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE ids uuid[]; e record;
BEGIN
  PERFORM 1 FROM studio.studio_knowledge_excerpts x
    WHERE x.location_id=p_location AND x.source_id=ANY(p_sources) ORDER BY x.id FOR UPDATE;
  SELECT ARRAY(SELECT id FROM studio.studio_knowledge_excerpts x
    WHERE x.location_id=p_location AND x.source_id=ANY(p_sources)) INTO ids;
  FOR e IN SELECT v.location_id,v.statement_id,v.revision_no,v.evidence_id,
    CASE WHEN a.status='verified' THEN a.quote ELSE v.payload->>'quote' END AS quote
    FROM studio.studio_knowledge_statement_evidence v
    LEFT JOIN studio.studio_knowledge_quote_anchors a ON (a.location_id,a.statement_id,a.revision_no,a.evidence_id)=
      (v.location_id,v.statement_id,v.revision_no,v.evidence_id)
    WHERE v.location_id=p_location AND (v.excerpt_id=ANY(ids) OR v.source_id=ANY(p_records))
  LOOP
    IF nullif(e.quote,'') IS NULL THEN CONTINUE; END IF;
    PERFORM studio.studio_knowledge_snapshot_citation(e.location_id,e.statement_id,e.revision_no,e.evidence_id);
    IF NOT EXISTS (SELECT FROM studio.studio_knowledge_citation_snapshots s
      WHERE (s.location_id,s.statement_id,s.revision_no,s.evidence_id)=(e.location_id,e.statement_id,e.revision_no,e.evidence_id)
        AND s.quote=e.quote AND s.quote_sha256=encode(sha256(convert_to(e.quote,'UTF8')),'hex'))
    THEN RAISE EXCEPTION 'Saved quote failed retention verification' USING ERRCODE='KW009'; END IF;
  END LOOP;

  INSERT INTO studio.studio_knowledge_removed_library(location_id,record_id,restricted)
    SELECT location_id,id,coalesce(payload->>'visibility' IN ('restricted','private'),false)
    FROM studio.studio_records WHERE location_id=p_location AND id=ANY(p_records)
  ON CONFLICT (location_id,record_id) DO UPDATE SET restricted=
    studio.studio_knowledge_removed_library.restricted OR excluded.restricted;

  UPDATE studio.studio_knowledge_excerpt_addresses a
  SET removed_at=clock_timestamp(),restricted=a.restricted OR s.visibility='restricted'
    OR coalesce(r.payload->>'visibility' IN ('restricted','private'),false)
    OR coalesce(x.meta->>'visibility' IN ('restricted','private'),false)
  FROM studio.studio_knowledge_excerpts x
  JOIN studio.studio_knowledge_subject_sources s ON (s.location_id,s.id)=(x.location_id,x.source_id)
  LEFT JOIN studio.studio_records r ON (r.location_id,r.id)=(s.location_id,s.library_record_id)
  WHERE (a.location_id,a.id)=(x.location_id,x.id) AND x.location_id=p_location AND x.id=ANY(ids);

  PERFORM set_config('studio.knowledge_prune','on',true);
  DELETE FROM studio.studio_knowledge_excerpts WHERE location_id=p_location AND id=ANY(ids);
  PERFORM set_config('studio.knowledge_prune','off',true);
END $$;

-- Existing claim paths, including nightly expiry, verify evidence before returning any object keys.
ALTER FUNCTION studio.studio_bin_claim_purge(text,text,uuid,timestamptz) RENAME TO studio_bin_claim_purge_before_knowledge;
REVOKE ALL ON FUNCTION studio.studio_bin_claim_purge_before_knowledge(text,text,uuid,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION studio.studio_bin_claim_purge(p_location_id text,p_kind text,p_id uuid,p_cutoff timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE plan jsonb; bindings uuid[];
BEGIN
  plan:=studio.studio_bin_claim_purge_before_knowledge(p_location_id,p_kind,p_id,p_cutoff);
  IF plan IS NOT NULL AND p_kind='library' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location_id,0));
    SELECT ARRAY(SELECT id FROM studio.studio_knowledge_subject_sources
      WHERE (location_id,library_record_id)=(p_location_id,p_id)) INTO bindings;
    PERFORM studio.studio_cancel_knowledge_source_intake(p_location_id,NULL,bindings,ARRAY[p_id]);
    PERFORM studio.studio_retain_knowledge_source_quotes(p_location_id,bindings,ARRAY[p_id]);
  END IF;
  RETURN plan;
END $$;

-- Direct legacy finalization must use the same verified retention path.
ALTER FUNCTION studio.studio_bin_purge_finish(text,text,uuid,timestamptz) RENAME TO studio_bin_purge_finish_before_knowledge;
REVOKE ALL ON FUNCTION studio.studio_bin_purge_finish_before_knowledge(text,text,uuid,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION studio.studio_bin_purge_finish(p_kind text,p_location_id text,p_id uuid,p_cutoff timestamptz)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF p_kind='library' AND NOT EXISTS (SELECT FROM studio.studio_knowledge_removed_library
    WHERE (location_id,record_id)=(p_location_id,p_id)) THEN RETURN false; END IF;
  RETURN studio.studio_bin_purge_finish_before_knowledge(p_kind,p_location_id,p_id,p_cutoff);
END $$;

REVOKE ALL ON FUNCTION studio.studio_record_knowledge_excerpt_address(),studio.studio_retain_knowledge_source_quotes(text,uuid[],uuid[]),
  studio.studio_bin_claim_purge(text,text,uuid,timestamptz),studio.studio_bin_purge_finish(text,text,uuid,timestamptz)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_bin_claim_purge(text,text,uuid,timestamptz) TO service_role;

DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_knowledge_carry_evidence(text,uuid,bigint,uuid,bigint)'::regprocedure);
  patched:=replace(def,$old$END $function$$old$,
    $new$  INSERT INTO studio.studio_knowledge_citation_snapshots(location_id,statement_id,revision_no,evidence_id,origin,
    quote,quote_sha256,position_status,unit_hash,start_byte,end_byte,source_name,source_kind,source_url,source_position,
    captured_at,relation,authority,created_at,source_binding_id)
  SELECT s.location_id,p_to_statement,p_to_revision,s.evidence_id,s.origin,s.quote,s.quote_sha256,s.position_status,
    s.unit_hash,s.start_byte,s.end_byte,s.source_name,s.source_kind,s.source_url,s.source_position,s.captured_at,
    s.relation,s.authority,s.created_at,s.source_binding_id
  FROM studio.studio_knowledge_citation_snapshots s
  JOIN studio.studio_knowledge_statement_evidence e USING(location_id,statement_id,revision_no,evidence_id)
  JOIN studio.studio_knowledge_excerpt_addresses a ON (a.location_id,a.id)=(e.location_id,e.excerpt_id)
  WHERE (s.location_id,s.statement_id,s.revision_no)=(p_location,p_from_statement,p_from_revision)
    AND a.removed_at IS NOT NULL
  ON CONFLICT DO NOTHING;
END $function$$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing Knowledge evidence carry function'; END IF;
  EXECUTE patched;
END $migration$;

-- Confirm and Undo may copy a verified anchor after its original was removed. Accept only the same sealed tuple.
DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_check_knowledge_quote_anchor()'::regprocedure);
  patched:=replace(def,$old$ELSE problem:=studio.studio_knowledge_check_quote_anchor$old$,$new$
    ELSIF EXISTS (
      SELECT FROM studio.studio_knowledge_excerpt_addresses d
      JOIN studio.studio_knowledge_quote_anchors a ON (a.location_id,a.excerpt_id)=(d.location_id,d.id)
      JOIN studio.studio_knowledge_citation_snapshots s
        ON (s.location_id,s.statement_id,s.revision_no,s.evidence_id)=(a.location_id,a.statement_id,a.revision_no,a.evidence_id)
      WHERE (d.location_id,d.id)=(NEW.location_id,NEW.excerpt_id) AND d.removed_at IS NOT NULL
        AND (a.evidence_id,a.status,a.unit_kind,a.unit_hash,a.start_byte,a.end_byte,a.quote,a.native_position_verified)
          =(NEW.evidence_id,'verified','excerpt',NEW.unit_hash,NEW.start_byte,NEW.end_byte,NEW.quote,NEW.native_position_verified)
    ) THEN problem:=NULL;
    ELSE problem:=studio.studio_knowledge_check_quote_anchor$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing excerpt anchor validation'; END IF;
  EXECUTE patched;
END $migration$;
