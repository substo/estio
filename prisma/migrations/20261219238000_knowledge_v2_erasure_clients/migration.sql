CREATE FUNCTION studio.studio_can_erase_knowledge(p_location text,p_app text,p_user text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM studio.studio_knowledge_erasure_actor(p_location,p_app,p_user);
  RETURN true;
EXCEPTION WHEN insufficient_privilege THEN
  RETURN false;
END $$;

CREATE FUNCTION studio.studio_knowledge_erasure_preview_details(
  p_location text,p_app text,p_user text,p_kind text,p_original uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE impact jsonb;
BEGIN
  impact:=studio.studio_preview_knowledge_erasure(p_location,p_app,p_user,p_kind,p_original);
  IF impact IS NULL THEN RETURN NULL; END IF;
  RETURN impact||jsonb_build_object('subjects',(
    SELECT coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',t.payload->>'name') ORDER BY s.id),'[]')
    FROM jsonb_array_elements_text(impact->'subjectIds') s(id)
    LEFT JOIN studio.studio_knowledge_topics t ON (t.location_id,t.id)=(p_location,s.id::uuid)
  ));
END $$;

-- IDs alone identify retained originals. The current impact preview supplies the subject names and counts.
CREATE FUNCTION studio.studio_list_knowledge_erasure_controls(
  p_location text,p_app text,p_user text,p_kind text,p_after uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM studio.studio_knowledge_erasure_actor(p_location,p_app,p_user);
  IF p_kind IS NULL THEN
    RETURN coalesce((
      SELECT jsonb_agg(studio.studio_knowledge_erasure_summary(p_location,r.id) ORDER BY r.id)
      FROM (SELECT id FROM studio.studio_knowledge_erasure_requests
        WHERE location_id=p_location AND actor_app=p_app AND database_applied_at IS NOT NULL
          AND (p_after IS NULL OR id>p_after) ORDER BY id LIMIT 51) r
    ),'[]');
  END IF;
  RETURN coalesce((
    WITH retained(id) AS (
      SELECT p.id FROM studio.studio_knowledge_paste_submissions p
        WHERE p_kind='paste' AND p.location_id=p_location AND p.removed_at IS NOT NULL
      UNION SELECT b.original_watch_id FROM studio.studio_knowledge_subject_sources b
        WHERE p_kind='watch' AND b.location_id=p_location AND b.original_watch_id IS NOT NULL
          AND NOT EXISTS (SELECT FROM studio.studio_knowledge_watches w
            WHERE (w.location_id,w.id)=(p_location,b.original_watch_id))
      UNION SELECT b.original_library_id FROM studio.studio_knowledge_subject_sources b
        WHERE p_kind='library' AND b.location_id=p_location AND b.original_library_id IS NOT NULL
          AND NOT EXISTS (SELECT FROM studio.studio_records r WHERE (r.location_id,r.id)=(p_location,b.original_library_id))
      UNION SELECT m.record_id FROM studio.studio_knowledge_removed_library m
        WHERE p_kind='library' AND m.location_id=p_location
          AND NOT EXISTS (SELECT FROM studio.studio_records r WHERE (r.location_id,r.id)=(p_location,m.record_id))
      UNION SELECT m.original_watch_id FROM studio.studio_knowledge_removed_library m
        WHERE p_kind='watch' AND m.location_id=p_location AND m.original_watch_id IS NOT NULL
          AND NOT EXISTS (SELECT FROM studio.studio_knowledge_watches w
            WHERE (w.location_id,w.id)=(p_location,m.original_watch_id))
    ), page AS (
      SELECT r.id FROM retained r WHERE (p_after IS NULL OR r.id>p_after)
        AND NOT studio.studio_knowledge_erasure_fenced(p_location,p_kind,r.id::text)
        ORDER BY r.id LIMIT 51
    ) SELECT jsonb_agg(id ORDER BY id) FROM page
  ),'[]');
END $$;

CREATE INDEX studio_erasure_location_client_epoch ON studio.studio_knowledge_erasure_requests
  (location_id,actor_app,ledger_position DESC NULLS LAST,created_at DESC,id DESC) WHERE database_applied_at IS NOT NULL;

-- Membership permits a change token only. Request IDs, origins and counts remain owner-only.
CREATE FUNCTION studio.studio_knowledge_erasure_browser_epoch(p_location text,p_app text,p_user text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,false);
  RETURN coalesce((SELECT encode(sha256(convert_to(id::text,'UTF8')),'hex')
    FROM studio.studio_knowledge_erasure_requests
    WHERE location_id=p_location AND actor_app=p_app AND database_applied_at IS NOT NULL
    ORDER BY ledger_position DESC NULLS LAST,created_at DESC,id DESC LIMIT 1),'0');
END $$;

REVOKE ALL ON FUNCTION studio.studio_can_erase_knowledge(text,text,text),
  studio.studio_knowledge_erasure_preview_details(text,text,text,text,uuid),
  studio.studio_list_knowledge_erasure_controls(text,text,text,text,uuid),
  studio.studio_knowledge_erasure_browser_epoch(text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION studio.studio_can_erase_knowledge(text,text,text),
  studio.studio_knowledge_erasure_preview_details(text,text,text,text,uuid),
  studio.studio_list_knowledge_erasure_controls(text,text,text,text,uuid),
  studio.studio_knowledge_erasure_browser_epoch(text,text,text) TO service_role;

-- Local cache receipts describe one store, record and paired device. Keep device inventory
-- pending independently because older clients or other local stores can still hold copies.
CREATE TABLE studio.studio_knowledge_erasure_device_cache (
  location_id text NOT NULL,
  request_id uuid NOT NULL,
  device_id uuid NOT NULL,
  record_id uuid NOT NULL,
  challenge uuid NOT NULL DEFAULT gen_random_uuid(),
  offered_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  next_offer_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  confirmed_at timestamptz,
  PRIMARY KEY (location_id,request_id,device_id,record_id),
  FOREIGN KEY (location_id,request_id) REFERENCES studio.studio_knowledge_erasure_requests(location_id,id)
);
CREATE INDEX studio_erasure_device_cache_confirmed
  ON studio.studio_knowledge_erasure_device_cache(location_id,request_id) WHERE confirmed_at IS NOT NULL;
ALTER TABLE studio.studio_knowledge_erasure_device_cache ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE studio.studio_knowledge_erasure_device_cache FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION studio.studio_knowledge_erasure_cache_heartbeat(
  p_token_hash text,p_app text,p_estio_authorized_by text,p_ack jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d studio.studio_devices; jobs jsonb;
BEGIN
  SELECT * INTO d FROM studio.studio_devices WHERE token_hash=p_token_hash AND app=p_app AND revoked_at IS NULL FOR SHARE;
  IF NOT FOUND OR (p_app='estio' AND p_estio_authorized_by IS DISTINCT FROM d.created_by) THEN
    RAISE EXCEPTION 'Device access denied' USING ERRCODE='42501';
  END IF;
  IF jsonb_typeof(p_ack) IS DISTINCT FROM 'array' OR jsonb_array_length(p_ack)>8 THEN
    RAISE EXCEPTION 'Invalid cache receipts' USING ERRCODE='22023';
  END IF;
  UPDATE studio.studio_knowledge_erasure_device_cache c
    SET confirmed_at=clock_timestamp()
  FROM jsonb_to_recordset(p_ack) a("requestId" uuid,"recordId" uuid,challenge uuid,store text)
  WHERE (c.location_id,c.device_id,c.request_id,c.record_id,c.challenge)
      =(d.location_id,d.id,a."requestId",a."recordId",a.challenge)
    AND a.store='video_cache' AND c.confirmed_at IS NULL;

  -- Device scope derives only from the token. No path, URL, source title or payload travels here.
  -- All previously paired devices may hold a scoped copy even if a job was reassigned.
  WITH candidates AS (
    SELECT r.id AS request_id,e.address::uuid AS record_id
    FROM studio.studio_knowledge_erasure_requests r
    JOIN studio.studio_knowledge_erasure_dependencies e ON (e.location_id,e.request_id)=(r.location_id,r.id)
    LEFT JOIN studio.studio_knowledge_erasure_device_cache c ON
      (c.location_id,c.request_id,c.device_id,c.record_id)=(r.location_id,r.id,d.id,CASE WHEN e.kind='library' THEN e.address::uuid END)
    WHERE r.location_id=d.location_id AND r.actor_app=d.app AND r.database_applied_at IS NOT NULL
      AND d.created_at<=r.database_applied_at AND e.kind='library'
      AND (c.next_offer_at IS NULL OR (c.confirmed_at IS NULL AND c.next_offer_at<=clock_timestamp()))
    ORDER BY coalesce(c.next_offer_at,r.database_applied_at),r.id,e.address LIMIT 8
  ), offered AS (
    INSERT INTO studio.studio_knowledge_erasure_device_cache(location_id,request_id,device_id,record_id,next_offer_at)
    SELECT d.location_id,c.request_id,d.id,c.record_id,clock_timestamp()+interval '2 minutes' FROM candidates c
    ON CONFLICT (location_id,request_id,device_id,record_id) DO UPDATE SET next_offer_at=excluded.next_offer_at
      WHERE studio_knowledge_erasure_device_cache.confirmed_at IS NULL
        AND studio_knowledge_erasure_device_cache.next_offer_at<=clock_timestamp()
    RETURNING request_id,record_id,challenge
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('requestId',request_id,'recordId',record_id,
    'challenge',challenge,'store','video_cache')),'[]') INTO jobs FROM offered;
  RETURN jsonb_build_object('locationId',d.location_id,'deviceId',d.id,'work',jobs);
END $$;

REVOKE ALL ON FUNCTION studio.studio_knowledge_erasure_cache_heartbeat(text,text,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION studio.studio_knowledge_erasure_cache_heartbeat(text,text,text,jsonb) TO service_role;

-- Report positive, store-specific confirmations without closing the wider inventory receipt.
DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_knowledge_erasure_summary(text,uuid)'::regprocedure);
  patched:=replace(def,$old$'databaseAppliedAt',r.database_applied_at,$old$,
    $new$'databaseAppliedAt',r.database_applied_at,
    'verifiedDeviceCaches',(SELECT count(*) FROM studio.studio_knowledge_erasure_device_cache c
      WHERE (c.location_id,c.request_id)=(p_location,p_request) AND c.confirmed_at IS NOT NULL),$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing erasure status timestamp'; END IF;
  EXECUTE patched;

  -- A removed Library import can be the last surviving provenance for a watch.
  def:=pg_get_functiondef('studio.studio_knowledge_erasure_graph(text,text,uuid)'::regprocedure);
  patched:=replace(def,$old$  UNION ALL SELECT 'watch',original_watch_id::text FROM bindings WHERE original_watch_id=p_original$old$,
    $new$  UNION ALL SELECT 'watch',original_watch_id::text FROM bindings WHERE original_watch_id=p_original
  UNION ALL SELECT 'watch',original_watch_id::text FROM studio.studio_knowledge_removed_library
    WHERE location_id=p_location AND original_watch_id=p_original$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing retained watch provenance'; END IF;
  EXECUTE patched;

  -- Deleted evidence has no remaining visibility metadata. Its address can be
  -- acknowledged to readers with access to restricted citations in this Location.
  def:=pg_get_functiondef('studio.studio_knowledge_resolve_evidence(text,text,text,uuid,bigint,uuid)'::regprocedure);
  patched:=replace(def,$old$      RETURN '{"status":"erased"}';$old$,$new$      IF EXISTS (
        SELECT FROM studio.studio_location_members m
        WHERE (m.location_id,m.location_app,m.clerk_user_id)=(p_location,p_app,p_user)
          AND m.role IN ('owner','admin')
      ) THEN RETURN '{"status":"erased"}'; END IF;$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing erased citation notice'; END IF;
  EXECUTE patched;

END $migration$;

CREATE FUNCTION studio.studio_knowledge_retained_citation_origins(
  p_location text,p_app text,p_user text,p_statement uuid,p_revision bigint,p_evidence uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE citation jsonb;
BEGIN
  PERFORM studio.studio_knowledge_erasure_actor(p_location,p_app,p_user);
  citation:=studio.studio_knowledge_resolve_evidence(p_location,p_app,p_user,p_statement,p_revision,p_evidence);
  IF citation->>'status' IS DISTINCT FROM 'ok' THEN RETURN '[]'; END IF;
  RETURN coalesce((
    WITH origin AS (
      SELECT b.original_watch_id AS watch_id,coalesce(b.original_library_id,e.source_id) AS library_id,
        pv.submission_id AS paste_id
      FROM studio.studio_knowledge_statement_evidence e
      LEFT JOIN studio.studio_knowledge_quote_anchors a
        ON (a.location_id,a.statement_id,a.revision_no,a.evidence_id)=(e.location_id,e.statement_id,e.revision_no,e.evidence_id)
      LEFT JOIN studio.studio_knowledge_paste_versions pv ON (pv.location_id,pv.id)=(a.location_id,a.paste_version_id)
      LEFT JOIN studio.studio_knowledge_citation_snapshots s
        ON (s.location_id,s.statement_id,s.revision_no,s.evidence_id)=(e.location_id,e.statement_id,e.revision_no,e.evidence_id)
      LEFT JOIN studio.studio_knowledge_excerpt_addresses x ON (x.location_id,x.id)=(e.location_id,e.excerpt_id)
      LEFT JOIN studio.studio_knowledge_subject_sources b ON (b.location_id,b.id)=(e.location_id,coalesce(x.source_binding_id,s.source_binding_id))
      WHERE (e.location_id,e.statement_id,e.revision_no,e.evidence_id)=(p_location,p_statement,p_revision,p_evidence)
    ), retained(kind,id) AS (
      SELECT 'paste',p.id FROM origin o JOIN studio.studio_knowledge_paste_submissions p
        ON (p.location_id,p.id)=(p_location,o.paste_id) WHERE p.removed_at IS NOT NULL
      UNION ALL SELECT 'watch',coalesce(o.watch_id,m.original_watch_id)
      FROM origin o LEFT JOIN studio.studio_knowledge_removed_library m ON (m.location_id,m.record_id)=(p_location,o.library_id)
      WHERE coalesce(o.watch_id,m.original_watch_id) IS NOT NULL AND NOT EXISTS (
        SELECT FROM studio.studio_knowledge_watches w WHERE (w.location_id,w.id)=(p_location,coalesce(o.watch_id,m.original_watch_id)))
      UNION ALL SELECT 'library',o.library_id FROM origin o
      WHERE o.library_id IS NOT NULL AND NOT EXISTS (
        SELECT FROM studio.studio_records r WHERE (r.location_id,r.id)=(p_location,o.library_id))
        AND (EXISTS (SELECT FROM studio.studio_knowledge_removed_library m
          WHERE (m.location_id,m.record_id)=(p_location,o.library_id))
          OR EXISTS (SELECT FROM studio.studio_knowledge_subject_sources b
          WHERE (b.location_id,b.original_library_id)=(p_location,o.library_id)))
    )
    SELECT jsonb_agg(jsonb_build_object('kind',kind,'originalId',id) ORDER BY kind) FROM retained
      WHERE NOT studio.studio_knowledge_erasure_fenced(p_location,kind,id::text)
  ),'[]');
END $$;

REVOKE ALL ON FUNCTION studio.studio_knowledge_retained_citation_origins(text,text,text,uuid,bigint,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION studio.studio_knowledge_retained_citation_origins(text,text,text,uuid,bigint,uuid) TO service_role;

-- Use one eligibility rule for the preview and the rebuild after removal.
CREATE FUNCTION studio.studio_knowledge_erasure_surviving_support(
  p_location text,p_statement uuid,p_revision bigint,p_restricted boolean,p_erased text[]
) RETURNS TABLE(evidence_id uuid,quote text,authority text,restricted boolean)
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT e.evidence_id,a.quote,e.authority,
    coalesce(p_restricted,false)
      OR coalesce(e.payload->>'visibility' IN ('restricted','private'),false)
      OR coalesce(e.snapshot->>'visibility' IN ('restricted','private'),false)
      OR coalesce(x.meta->>'visibility' IN ('restricted','private'),false)
      OR coalesce(b.visibility='restricted',false) AS restricted
  FROM studio.studio_knowledge_statement_evidence e
  JOIN studio.studio_knowledge_quote_anchors a USING (location_id,statement_id,revision_no,evidence_id)
  JOIN studio.studio_knowledge_citation_snapshots c USING (location_id,statement_id,revision_no,evidence_id)
  LEFT JOIN studio.studio_knowledge_excerpts x ON (x.location_id,x.id)=(e.location_id,e.excerpt_id)
  LEFT JOIN studio.studio_knowledge_subject_sources b ON (b.location_id,b.id)=(e.location_id,x.source_id)
  WHERE (e.location_id,e.statement_id,e.revision_no)=(p_location,p_statement,p_revision)
    AND NOT (e.statement_id||'/'||e.revision_no||'/'||e.evidence_id)=ANY(p_erased)
    AND (a.paste_version_id IS NOT NULL OR x.id IS NOT NULL)
    AND e.relation IN ('supports','support') AND a.status='verified'
    AND coalesce(x.meta->>'origin',e.snapshot->>'origin','') NOT IN ('owner_decision','review_edit')
    AND c.quote=a.quote AND c.quote_sha256=encode(sha256(convert_to(a.quote,'UTF8')),'hex')
    AND studio.studio_validate_revision_reading_levels(a.quote,studio.studio_knowledge_edit_levels(a.quote),
      ARRAY[e.evidence_id],true,ARRAY[e.evidence_id]) IS NOT NULL
  ORDER BY (a.paste_version_id IS NOT NULL OR x.id IS NOT NULL) DESC,e.evidence_id LIMIT 1;
$$;
REVOKE ALL ON FUNCTION studio.studio_knowledge_erasure_surviving_support(text,uuid,bigint,boolean,text[])
  FROM PUBLIC,anon,authenticated,service_role;

DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_rebuild_knowledge_erasure_head(text,text,text,uuid)'::regprocedure);
  patched:=replace(def,$old$  SELECT e.evidence_id,a.quote,e.authority,
    coalesce(s.payload->>'visibility' IN ('restricted','private'),false)
      OR coalesce(e.payload->>'visibility' IN ('restricted','private'),false)
      OR coalesce(e.snapshot->>'visibility' IN ('restricted','private'),false)
      OR coalesce(x.meta->>'visibility' IN ('restricted','private'),false)
      OR coalesce(b.visibility='restricted',false) AS restricted INTO ref
  FROM studio.studio_knowledge_statement_evidence e
  JOIN studio.studio_knowledge_quote_anchors a USING (location_id,statement_id,revision_no,evidence_id)
  JOIN studio.studio_knowledge_citation_snapshots c USING (location_id,statement_id,revision_no,evidence_id)
  LEFT JOIN studio.studio_knowledge_excerpts x ON (x.location_id,x.id)=(e.location_id,e.excerpt_id)
  LEFT JOIN studio.studio_knowledge_subject_sources b ON (b.location_id,b.id)=(e.location_id,x.source_id)
  WHERE (e.location_id,e.statement_id,e.revision_no)=(p_location,s.id,s.head_revision)
    AND (a.paste_version_id IS NOT NULL OR x.id IS NOT NULL)
    AND e.relation IN ('supports','support') AND a.status='verified'
    AND coalesce(x.meta->>'origin',e.snapshot->>'origin','') NOT IN ('owner_decision','review_edit')
    AND c.quote=a.quote AND c.quote_sha256=encode(sha256(convert_to(a.quote,'UTF8')),'hex')
    AND studio.studio_validate_revision_reading_levels(a.quote,studio.studio_knowledge_edit_levels(a.quote),
      ARRAY[e.evidence_id],true,ARRAY[e.evidence_id]) IS NOT NULL
  ORDER BY (a.paste_version_id IS NOT NULL OR x.id IS NOT NULL) DESC,e.evidence_id LIMIT 1;$old$,$new$  SELECT * INTO ref FROM studio.studio_knowledge_erasure_surviving_support(
    p_location,s.id,s.head_revision,s.payload->>'visibility' IN ('restricted','private'),'{}'::text[]);$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing erasure support selection'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_erasure_impact(text,text,uuid)'::regprocedure);
  patched:=replace(def,$old$), counts AS (
  SELECT kind,count(*) AS total FROM g GROUP BY kind
), scope AS ($old$,$new$), affected_heads AS (
  SELECT s.id,s.head_revision,ref.evidence_id AS surviving_evidence
  FROM studio.studio_knowledge_statements s
  JOIN g ON (g.kind,g.address)=('revision',s.id||'/'||s.head_revision)
  LEFT JOIN LATERAL studio.studio_knowledge_erasure_surviving_support(
    p_location,s.id,s.head_revision,false,ARRAY(SELECT address FROM g WHERE kind='citation')) ref ON true
  WHERE s.location_id=p_location AND s.status='approved' AND s.superseded_by IS NULL
), counts AS (
  SELECT kind,count(*) AS total FROM g GROUP BY kind
  UNION ALL SELECT 'current_statements',count(*) FROM affected_heads
  UNION ALL SELECT 'lost_support',count(*) FROM affected_heads WHERE surviving_evidence IS NULL
), scope AS ($new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing erasure impact counts'; END IF;
  def:=patched;
  patched:=replace(def,$old$    (SELECT jsonb_agg(jsonb_build_array(kind,address,version) ORDER BY kind,address,version) FROM versions)$old$,
    $new$    (SELECT jsonb_agg(jsonb_build_array(kind,address,version) ORDER BY kind,address,version) FROM versions),
    (SELECT jsonb_agg(jsonb_build_array(id,head_revision,surviving_evidence) ORDER BY id) FROM affected_heads)$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing erasure preview stamp'; END IF;
  EXECUTE patched;
END $migration$;
