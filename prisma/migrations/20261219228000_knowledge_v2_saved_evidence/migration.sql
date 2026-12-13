-- Saved evidence (2.7a). One minimal citation snapshot per saved citation, and one scoped resolver keyed by
-- Statement, revision number and evidence id inside the authorised Location. The snapshot keeps the exact quote,
-- the source descriptors and the verified position, so a citation reopens after its larger original is gone.
-- Immutable. No file text beyond the cited quote is copied.
CREATE TABLE studio.studio_knowledge_citation_snapshots (
  location_id text NOT NULL REFERENCES public."Location"(id),
  statement_id uuid NOT NULL,
  revision_no bigint NOT NULL,
  evidence_id uuid NOT NULL,
  -- 'legacy' citations were copied from the baseline; 'native' ones were written by v2 admission.
  origin text NOT NULL CHECK (origin IN ('legacy', 'native')),
  quote text NOT NULL CHECK (quote <> ''),
  quote_sha256 text NOT NULL CHECK (quote_sha256 ~ '^[a-f0-9]{64}$'),
  -- What was proved when the snapshot was taken. The resolver also reads the anchor row, which can be added later.
  position_status text NOT NULL CHECK (position_status IN ('verified_native', 'verified_text', 'quote_only')),
  unit_hash text CHECK (unit_hash ~ '^[a-f0-9]{64}$'),
  start_byte integer CHECK (start_byte >= 0),
  end_byte integer,
  source_name text,
  source_kind text,
  source_url text,
  source_position jsonb CHECK (source_position IS NULL OR jsonb_typeof(source_position) = 'object'),
  captured_at timestamptz,
  relation text NOT NULL,
  authority text, -- Legacy citations sometimes have no recorded authority.
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (location_id, statement_id, revision_no, evidence_id),
  FOREIGN KEY (location_id, statement_id, revision_no, evidence_id)
    REFERENCES studio.studio_knowledge_statement_evidence(location_id, statement_id, revision_no, evidence_id),
  CHECK (position_status = 'quote_only' OR (unit_hash IS NOT NULL AND start_byte IS NOT NULL AND end_byte > start_byte))
);
ALTER TABLE studio.studio_knowledge_citation_snapshots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE studio.studio_knowledge_citation_snapshots FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER studio_seal_knowledge_citation_snapshots BEFORE UPDATE OR DELETE ON studio.studio_knowledge_citation_snapshots
  FOR EACH ROW EXECUTE FUNCTION studio.studio_reject_knowledge_history_mutation();
CREATE TRIGGER studio_preserve_knowledge_citation_snapshots BEFORE TRUNCATE ON studio.studio_knowledge_citation_snapshots
  FOR EACH STATEMENT EXECUTE FUNCTION studio.studio_reject_knowledge_history_mutation();

-- Take one snapshot. A citation without a saved quote has nothing to keep and gets no row. Repeating is harmless.
CREATE FUNCTION studio.studio_knowledge_snapshot_citation(p_location text, p_statement uuid, p_revision bigint, p_evidence uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE added integer;
BEGIN
  INSERT INTO studio.studio_knowledge_citation_snapshots(location_id,statement_id,revision_no,evidence_id,origin,quote,quote_sha256,
    position_status,unit_hash,start_byte,end_byte,source_name,source_kind,source_url,source_position,captured_at,relation,authority)
  SELECT e.location_id,e.statement_id,e.revision_no,e.evidence_id,
    CASE WHEN e.legacy_evidence_id IS NOT NULL THEN 'legacy' ELSE 'native' END,
    q.quote,encode(sha256(convert_to(q.quote,'UTF8')),'hex'),
    CASE WHEN a.status='verified' AND a.native_position_verified THEN 'verified_native'
         WHEN a.status='verified' THEN 'verified_text' ELSE 'quote_only' END,
    CASE WHEN a.status='verified' THEN a.unit_hash END,CASE WHEN a.status='verified' THEN a.start_byte END,
    CASE WHEN a.status='verified' THEN a.end_byte END,
    coalesce(s.name,e.snapshot->>'title'),coalesce(s.kind,CASE WHEN a.unit_kind='paste_unit' THEN 'pasted_notes' END),
    coalesce(x.meta->>'_sourceUrl',x.meta->>'url'),
    CASE WHEN x.id IS NOT NULL THEN x.position WHEN a.paste_ordinal IS NOT NULL THEN jsonb_build_object('ordinal',a.paste_ordinal) END,
    coalesce(e.captured_at,x.created_at),e.relation,e.authority
  FROM studio.studio_knowledge_statement_evidence e
  LEFT JOIN studio.studio_knowledge_quote_anchors a ON (a.location_id,a.statement_id,a.revision_no,a.evidence_id)=(e.location_id,e.statement_id,e.revision_no,e.evidence_id)
  LEFT JOIN studio.studio_knowledge_excerpts x ON (x.location_id,x.id)=(e.location_id,e.excerpt_id)
  LEFT JOIN studio.studio_knowledge_subject_sources s ON (s.location_id,s.id)=(x.location_id,x.source_id)
  CROSS JOIN LATERAL (SELECT CASE WHEN a.status='verified' THEN a.quote
    WHEN jsonb_typeof(e.payload->'quote')='string' THEN e.payload->>'quote' END AS quote) q
  WHERE (e.location_id,e.statement_id,e.revision_no,e.evidence_id)=(p_location,p_statement,p_revision,p_evidence)
    AND q.quote IS NOT NULL AND q.quote<>''
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS added=ROW_COUNT;
  RETURN added>0;
END $$;

-- Write-through. The trigger is deferred, so a native anchor written later in the same transaction is included.
CREATE FUNCTION studio.studio_snapshot_knowledge_citation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM studio.studio_knowledge_snapshot_citation(NEW.location_id,NEW.statement_id,NEW.revision_no,NEW.evidence_id);
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER studio_snapshot_knowledge_citation AFTER INSERT ON studio.studio_knowledge_statement_evidence
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION studio.studio_snapshot_knowledge_citation();

-- Repeatable backfill. Legacy and native citations are counted apart, so each can be checked against its own source.
CREATE FUNCTION studio.studio_knowledge_backfill_citation_snapshots() RETURNS TABLE(origin text, citations bigint, snapshots bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE e record;
BEGIN
  LOCK TABLE studio.studio_knowledge_citation_snapshots IN SHARE ROW EXCLUSIVE MODE;
  FOR e IN SELECT s.location_id,s.statement_id,s.revision_no,s.evidence_id FROM studio.studio_knowledge_statement_evidence s
    WHERE NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_citation_snapshots c
      WHERE (c.location_id,c.statement_id,c.revision_no,c.evidence_id)=(s.location_id,s.statement_id,s.revision_no,s.evidence_id))
    ORDER BY s.location_id,s.statement_id,s.revision_no,s.evidence_id
  LOOP
    PERFORM studio.studio_knowledge_snapshot_citation(e.location_id,e.statement_id,e.revision_no,e.evidence_id);
  END LOOP;
  RETURN QUERY SELECT o.origin,
    (SELECT count(*) FROM studio.studio_knowledge_statement_evidence s
      WHERE (s.legacy_evidence_id IS NOT NULL)=(o.origin='legacy')),
    (SELECT count(*) FROM studio.studio_knowledge_citation_snapshots c WHERE c.origin=o.origin)
  FROM (VALUES ('legacy'),('native')) o(origin);
END $$;

-- The saved citation, scoped to the caller's Location. A tuple outside that Location, or one that does not match, returns
-- the same content-free answer as a missing one. The quote reopens from the verified anchor when the unit still exists,
-- and from the snapshot otherwise. Nothing is read from a live source.
CREATE FUNCTION studio.studio_knowledge_resolve_evidence(p_location text,p_app text,p_user text,p_statement uuid,p_revision bigint,p_evidence uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE e studio.studio_knowledge_statement_evidence%rowtype; st studio.studio_knowledge_statements%rowtype;
  rev studio.studio_knowledge_statement_revisions%rowtype; a studio.studio_knowledge_quote_anchors%rowtype;
  snap studio.studio_knowledge_citation_snapshots%rowtype; x studio.studio_knowledge_excerpts%rowtype;
  src studio.studio_knowledge_subject_sources%rowtype; reopened text; quote text; status text; unit_present boolean; removed boolean:=false;
  record_id uuid;
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,false);
  SELECT * INTO e FROM studio.studio_knowledge_statement_evidence
    WHERE (location_id,statement_id,revision_no,evidence_id)=(p_location,p_statement,p_revision,p_evidence);
  IF NOT FOUND THEN RETURN jsonb_build_object('status','unavailable'); END IF;
  SELECT * INTO st FROM studio.studio_knowledge_statements WHERE (location_id,id)=(p_location,p_statement);
  SELECT * INTO rev FROM studio.studio_knowledge_statement_revisions WHERE (location_id,statement_id,revision_no)=(p_location,p_statement,p_revision);
  SELECT * INTO a FROM studio.studio_knowledge_quote_anchors
    WHERE (location_id,statement_id,revision_no,evidence_id)=(p_location,p_statement,p_revision,p_evidence);
  SELECT * INTO snap FROM studio.studio_knowledge_citation_snapshots
    WHERE (location_id,statement_id,revision_no,evidence_id)=(p_location,p_statement,p_revision,p_evidence);
  SELECT * INTO x FROM studio.studio_knowledge_excerpts WHERE (location_id,id)=(p_location,e.excerpt_id);
  unit_present:=x.id IS NOT NULL;
  IF unit_present THEN SELECT * INTO src FROM studio.studio_knowledge_subject_sources WHERE (location_id,id)=(p_location,x.source_id); END IF;
  IF a.status='verified' AND a.unit_kind='excerpt' AND unit_present
    AND studio.studio_knowledge_check_quote_anchor(p_location,a.excerpt_id,a.unit_hash,a.start_byte,a.end_byte,a.quote) IS NULL THEN
    reopened:=studio.studio_knowledge_reopen_quote_anchor(p_location,p_statement,p_revision,p_evidence);
  END IF;
  quote:=coalesce(reopened,CASE WHEN a.status='verified' THEN a.quote END,snap.quote,
    CASE WHEN jsonb_typeof(e.payload->'quote')='string' THEN e.payload->>'quote' END);
  IF quote IS NULL OR quote='' THEN RETURN jsonb_build_object('status','unavailable'); END IF;
  status:=CASE WHEN a.status='verified' AND a.native_position_verified THEN 'verified_native'
    WHEN a.status='verified' THEN 'verified_text'
    WHEN a.status='unverified' THEN 'unverified'
    WHEN snap.position_status IS NOT NULL THEN snap.position_status ELSE 'quote_only' END;
  IF src.kind='library_item' THEN
    removed:=NOT EXISTS (SELECT 1 FROM studio.studio_records r WHERE (r.location_id,r.id)=(p_location,src.library_record_id) AND r.deleted_at IS NULL);
    IF NOT removed THEN record_id:=src.library_record_id; END IF;
  END IF;
  RETURN jsonb_build_object('status','ok','statementId',p_statement,'revision',p_revision,'evidenceId',p_evidence,
    'subjectId',st.subject_id,'topicId',st.topic_id,'headRevision',st.head_revision,
    'historical',p_revision<>st.head_revision OR st.superseded_by IS NOT NULL OR st.status<>'approved',
    'statementText',rev.full_text,'quote',quote,'quoteSha256',encode(sha256(convert_to(quote,'UTF8')),'hex'),
    'relation',e.relation,'authority',e.authority,
    'source',jsonb_build_object('name',coalesce(src.name,snap.source_name,e.snapshot->>'title'),'kind',coalesce(src.kind,snap.source_kind),
      'url',coalesce(x.meta->>'_sourceUrl',x.meta->>'url',snap.source_url),'removed',removed,'recordId',record_id,
      'originalSaved',unit_present OR coalesce(a.unit_kind='paste_unit',false)),
    'capturedAt',coalesce(e.captured_at,x.created_at,snap.captured_at),
    'fingerprint',coalesce(a.unit_hash,x.content_hash,snap.unit_hash),
    'positionStatus',status,'positionReason',CASE WHEN a.status='unverified' THEN a.reason END,
    'byteRange',CASE WHEN status IN ('verified_native','verified_text') THEN jsonb_build_object('start',coalesce(a.start_byte,snap.start_byte),'end',coalesce(a.end_byte,snap.end_byte)) END,
    'position',coalesce(x.position,snap.source_position,CASE WHEN a.paste_ordinal IS NOT NULL THEN jsonb_build_object('ordinal',a.paste_ordinal) END,'{}'::jsonb),
    'fromSnapshot',reopened IS NULL AND NOT (unit_present OR coalesce(a.unit_kind='paste_unit',false)));
END $$;

REVOKE ALL ON FUNCTION studio.studio_knowledge_snapshot_citation(text,uuid,bigint,uuid),studio.studio_snapshot_knowledge_citation(),
  studio.studio_knowledge_backfill_citation_snapshots(),studio.studio_knowledge_resolve_evidence(text,text,text,uuid,bigint,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_knowledge_resolve_evidence(text,text,text,uuid,bigint,uuid) TO service_role;

SELECT * FROM studio.studio_knowledge_backfill_citation_snapshots();
