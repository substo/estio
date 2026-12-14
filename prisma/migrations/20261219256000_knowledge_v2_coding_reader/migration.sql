-- A personal grant has one fixed reader, realm, Location and subject. Store only its digest.
CREATE TABLE studio.studio_knowledge_coding_grants (
  location_id text NOT NULL,
  subject_id uuid NOT NULL,
  app text NOT NULL CHECK (app IN ('estio','substo')),
  reader text NOT NULL,
  membership_id text NOT NULL,
  id uuid NOT NULL,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  PRIMARY KEY (location_id,subject_id,app,reader),
  FOREIGN KEY (location_id,subject_id) REFERENCES studio.studio_knowledge_topics(location_id,id) ON DELETE CASCADE
);
ALTER TABLE studio.studio_knowledge_coding_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE studio.studio_knowledge_coding_grants FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION studio.studio_manage_knowledge_coding_grant(
  p_location text,p_app text,p_user text,p_subject uuid,p_action text,p_expected uuid,p_hash text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE g studio.studio_knowledge_coding_grants; member_id text; now_at timestamptz;
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
  SELECT id INTO STRICT member_id FROM studio.studio_location_members
    WHERE (location_id,location_app,clerk_user_id)=(p_location,p_app,p_user);
  -- Serialize grant changes, including two first-time issue requests.
  PERFORM 1 FROM studio.studio_knowledge_topics
    WHERE (location_id,id,subject_id)=(p_location,p_subject,p_subject)
      AND (p_action IN ('get','revoke') OR coalesce(payload->>'visibility','') NOT IN ('restricted','private'))
    FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Subject unavailable' USING ERRCODE='P0002'; END IF;
  SELECT * INTO g FROM studio.studio_knowledge_coding_grants
    WHERE (location_id,subject_id,app,reader)=(p_location,p_subject,p_app,p_user) FOR UPDATE;
  now_at:=clock_timestamp();
  IF p_action='get' THEN
    IF g.id IS NULL OR g.membership_id<>member_id THEN RETURN NULL; END IF;
  ELSIF p_action='revoke' THEN
    IF g.id IS NULL OR g.id IS DISTINCT FROM p_expected OR g.membership_id<>member_id THEN
      RAISE EXCEPTION 'Grant changed' USING ERRCODE='40001';
    END IF;
    UPDATE studio.studio_knowledge_coding_grants SET revoked_at=coalesce(revoked_at,now_at)
      WHERE (location_id,subject_id,app,reader)=(p_location,p_subject,p_app,p_user) RETURNING * INTO g;
  ELSIF p_action IN ('issue','rotate') AND p_hash ~ '^[0-9a-f]{64}$' THEN
    IF NOT studio.studio_knowledge_v2_reader_enabled() THEN
      RAISE EXCEPTION 'Knowledge reader unavailable' USING ERRCODE='P0002';
    END IF;
    IF (g.membership_id=member_id AND g.revoked_at IS NULL AND g.expires_at>now_at) IS TRUE THEN
      IF p_action<>'rotate' OR g.id IS DISTINCT FROM p_expected THEN
        RAISE EXCEPTION 'Grant changed' USING ERRCODE='40001';
      END IF;
    ELSIF p_action<>'issue' OR p_expected IS NOT NULL THEN
      RAISE EXCEPTION 'Grant changed' USING ERRCODE='40001';
    END IF;
    INSERT INTO studio.studio_knowledge_coding_grants(location_id,subject_id,app,reader,membership_id,id,token_hash,expires_at)
      VALUES (p_location,p_subject,p_app,p_user,member_id,gen_random_uuid(),p_hash,now_at+interval '24 hours')
    ON CONFLICT (location_id,subject_id,app,reader) DO UPDATE SET
      membership_id=excluded.membership_id,id=excluded.id,token_hash=excluded.token_hash,expires_at=excluded.expires_at,revoked_at=NULL
    RETURNING * INTO g;
  ELSE
    RAISE EXCEPTION 'Invalid grant action' USING ERRCODE='22023';
  END IF;
  RETURN jsonb_build_object('id',g.id,'expiresAt',g.expires_at,'revokedAt',g.revoked_at);
END $$;

-- Give the external reader a Location-only audience within the same historical citation resolver.
-- Keep retention, erasure, original-status and exact-anchor checks in one implementation.
DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_knowledge_resolve_evidence(text,text,text,uuid,bigint,uuid)'::regprocedure);
  patched:=replace(def,'studio_knowledge_resolve_evidence(', 'studio_knowledge_resolve_evidence_for_reader(');
  patched:=replace(patched,'p_evidence uuid)', 'p_evidence uuid, p_location_only boolean)');
  IF position('IF restricted THEN' in patched)=0 THEN RAISE EXCEPTION 'Missing citation audience gate'; END IF;
  patched:=replace(patched,'IF restricted THEN',
    'IF p_location_only AND (restricted OR (x.subject_id IS NOT NULL AND x.subject_id<>st.subject_id)
    OR (src.id IS NOT NULL AND src.subject_id IS NOT NULL AND src.subject_id<>st.subject_id)) THEN
    RETURN ''{"status":"unavailable"}'';
  END IF;
  IF restricted THEN');
  EXECUTE patched;
END $migration$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_resolve_evidence(p_location text,p_app text,p_user text,p_statement uuid,p_revision bigint,p_evidence uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  SELECT studio.studio_knowledge_resolve_evidence_for_reader(p_location,p_app,p_user,p_statement,p_revision,p_evidence,false)
$$;

CREATE FUNCTION studio.studio_knowledge_coding_path(p_location text,p_subject uuid,p_topic uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE path jsonb;
BEGIN
  path:=studio.studio_knowledge_agent_path(p_location,p_subject,p_topic);
  IF path#>>'{0,id}' IS DISTINCT FROM p_subject::text THEN RETURN NULL; END IF;
  -- Lock the path so a visibility or parent change cannot race a response.
  PERFORM 1 FROM studio.studio_knowledge_topics t
    JOIN jsonb_array_elements(path) a ON t.id=(a->>'id')::uuid
    WHERE (t.location_id,t.subject_id)=(p_location,p_subject) ORDER BY t.id FOR SHARE OF t;
  IF EXISTS (SELECT FROM studio.studio_knowledge_topics t
    JOIN jsonb_array_elements(path) a ON t.id=(a->>'id')::uuid
    WHERE (t.location_id,t.subject_id)=(p_location,p_subject)
      AND t.payload->>'visibility' IN ('restricted','private')) THEN RETURN NULL; END IF;
  IF path IS DISTINCT FROM studio.studio_knowledge_agent_path(p_location,p_subject,p_topic) THEN RETURN NULL; END IF;
  RETURN path;
END $$;

CREATE FUNCTION studio.studio_knowledge_coding_citation(
  g studio.studio_knowledge_coding_grants,p_statement uuid,p_revision bigint,p_evidence uuid
) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE st studio.studio_knowledge_statements; saved jsonb;
BEGIN
  SELECT * INTO st FROM studio.studio_knowledge_statements
    WHERE (location_id,subject_id,id)=(g.location_id,g.subject_id,p_statement) FOR SHARE;
  IF NOT FOUND OR studio.studio_knowledge_coding_path(g.location_id,g.subject_id,st.topic_id) IS NULL THEN RETURN NULL; END IF;
  saved:=studio.studio_knowledge_resolve_evidence_for_reader(g.location_id,g.app,g.reader,p_statement,p_revision,p_evidence,true);
  IF saved->>'status' IS DISTINCT FROM 'ok' THEN RETURN NULL; END IF;
  -- Only saved evidence. Exclude source URLs, attachment IDs and arbitrary original metadata.
  RETURN jsonb_build_object('statementId',p_statement,'revision',p_revision,'evidenceId',p_evidence,
    'historical',saved->'historical','quote',saved->'quote','quoteSha256',saved->'quoteSha256',
    'positionStatus',saved->'positionStatus','byteRange',saved->'byteRange',
    'position',(SELECT coalesce(jsonb_object_agg(k,v),'{}') FROM jsonb_each(
      CASE WHEN jsonb_typeof(saved->'position')='object' THEN saved->'position' ELSE '{}' END) p(k,v)
      WHERE (k IN ('line_start','line_end','lineStart','lineEnd','ordinal','page','slide','start_sec','end_sec','startChar','endChar')
          AND jsonb_typeof(v)='number')
        OR (k IN ('commit','blob') AND v#>>'{}' ~ '^[0-9a-f]{40}([0-9a-f]{24})?$')
        OR (k='path' AND jsonb_typeof(v)='string' AND v#>>'{}' !~ '(^/|^~|:|(^|/)\.\.(/|$)|[[:cntrl:]])')),
    'relation',saved->'relation','authority',saved->'authority','capturedAt',saved->'capturedAt',
    'fromSnapshot',saved->'fromSnapshot','source',jsonb_build_object(
      'name',saved#>'{source,name}','kind',saved#>'{source,kind}','removed',saved#>'{source,removed}'));
END $$;

CREATE FUNCTION studio.studio_knowledge_coding_statement(
  g studio.studio_knowledge_coding_grants,p_statement uuid,p_revision bigint,p_decisions boolean
) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE h studio.studio_knowledge_statement_heads; path jsonb; e uuid; refs jsonb:='[]'; kind text;
BEGIN
  -- Freeze the head before reading it and resolve all references before sharing derived text.
  PERFORM 1 FROM studio.studio_knowledge_statements
    WHERE (location_id,subject_id,id,head_revision)=(g.location_id,g.subject_id,p_statement,p_revision) FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO h FROM studio.studio_knowledge_statement_heads
    WHERE (location_id,subject_id,id,version)=(g.location_id,g.subject_id,p_statement,p_revision)
      AND status='approved' AND superseded_by IS NULL
      AND studio.studio_knowledge_code_current(g.location_id,p_statement);
  IF NOT FOUND THEN RETURN NULL; END IF;
  path:=studio.studio_knowledge_coding_path(g.location_id,g.subject_id,h.topic_id);
  IF path IS NULL THEN RETURN NULL; END IF;
  kind:=h.payload->>'kind';
  IF p_decisions AND coalesce(kind,'') NOT IN ('rationale','participant_decision') AND (
    coalesce(kind,'') IN ('proposal','unresolved','unimplemented_plan') OR NOT EXISTS (
      SELECT FROM jsonb_array_elements(path) t WHERE t->>'id'<>g.subject_id::text AND lower(t->>'name')='decisions'
    )
  ) THEN RETURN NULL; END IF;
  FOR e IN SELECT evidence_id FROM studio.studio_knowledge_statement_evidence
    WHERE (location_id,statement_id,revision_no)=(g.location_id,p_statement,p_revision) ORDER BY evidence_id LIMIT 13
  LOOP
    IF jsonb_array_length(refs)=12 OR studio.studio_knowledge_coding_citation(g,p_statement,p_revision,e) IS NULL THEN RETURN NULL; END IF;
    refs:=refs||jsonb_build_array(jsonb_build_object('evidenceId',e,'statementId',p_statement,'revision',p_revision));
  END LOOP;
  IF refs='[]' THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('id',p_statement,'revision',p_revision,'topicId',h.topic_id,'path',path,
    'snippet',left(h.statement,2000),'kind',kind,'authority',h.authority,'evidenceRefs',refs);
END $$;

CREATE FUNCTION studio.studio_read_knowledge_coding_grant(p_app text,p_hash text,p_tool text,p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE g studio.studio_knowledge_coding_grants; root uuid; path jsonb; topics jsonb; items jsonb:='[]';
  candidate record; entry jsonb; found_page jsonb; after_topic uuid; after_statement uuid;
BEGIN
  -- A revoked or replaced digest never reaches the Knowledge readers.
  SELECT * INTO g FROM studio.studio_knowledge_coding_grants
    WHERE token_hash=p_hash AND app=p_app AND revoked_at IS NULL AND expires_at>clock_timestamp();
  IF NOT FOUND THEN RETURN '{"outcome":"denied"}'; END IF;
  BEGIN
    PERFORM studio.studio_lock_knowledge_actor(g.location_id,g.app,g.reader,true);
  EXCEPTION WHEN insufficient_privilege THEN RETURN '{"outcome":"denied"}';
  END;
  IF NOT EXISTS (SELECT FROM studio.studio_location_members
    WHERE (location_id,location_app,clerk_user_id,id)=(g.location_id,g.app,g.reader,g.membership_id))
    OR NOT studio.studio_knowledge_v2_reader_enabled()
    OR studio.studio_knowledge_coding_path(g.location_id,g.subject_id,g.subject_id) IS NULL
    OR g.expires_at<=clock_timestamp()
  THEN RETURN '{"outcome":"denied"}'; END IF;
  -- Match the manager's membership, subject and grant lock order, then recheck the digest.
  SELECT * INTO g FROM studio.studio_knowledge_coding_grants
    WHERE token_hash=p_hash AND app=p_app AND revoked_at IS NULL AND expires_at>clock_timestamp() FOR SHARE;
  IF NOT FOUND THEN RETURN '{"outcome":"denied"}'; END IF;

  IF p_tool='read_citation' THEN
    entry:=studio.studio_knowledge_coding_citation(g,(p_input->>'statementId')::uuid,
      (p_input->>'revision')::bigint,(p_input->>'evidenceId')::uuid);
  ELSIF p_tool IN ('read_overview','read_topic','search_decisions') THEN
    root:=coalesce((p_input->>'topicId')::uuid,g.subject_id);
    path:=studio.studio_knowledge_coding_path(g.location_id,g.subject_id,root);
    IF path IS NULL THEN RETURN '{"outcome":"unavailable"}'; END IF;
    IF p_tool='search_decisions' THEN
      found_page:=studio.studio_knowledge_read(g.location_id,g.subject_id,'search_knowledge',
        jsonb_build_object('query',p_input->>'query','rootId',root,'limit',40),'owner');
      FOR candidate IN SELECT value FROM jsonb_array_elements(found_page->'items') LOOP
        entry:=studio.studio_knowledge_coding_statement(g,(candidate.value->>'id')::uuid,(candidate.value->>'revision')::bigint,true);
        IF entry IS NOT NULL THEN items:=items||jsonb_build_array(entry); END IF;
        EXIT WHEN jsonb_array_length(items)=8;
      END LOOP;
      entry:=jsonb_build_object('items',items);
    ELSE
      after_topic:=(p_input->>'afterTopicId')::uuid;
      after_statement:=(p_input->>'afterStatementId')::uuid;
      SELECT coalesce(jsonb_agg(topic ORDER BY id),'[]') INTO topics FROM (
        SELECT t.id,jsonb_build_object('id',t.id,'name',p.path->-1->>'name') AS topic
        FROM studio.studio_knowledge_topics t
        CROSS JOIN LATERAL (SELECT studio.studio_knowledge_coding_path(g.location_id,g.subject_id,t.id) AS path) p
        WHERE (t.location_id,t.subject_id,t.parent_id)=(g.location_id,g.subject_id,root)
          AND (after_topic IS NULL OR t.id>after_topic) AND p.path IS NOT NULL
        ORDER BY t.id LIMIT 21
      ) page;
      FOR candidate IN
        SELECT s.id,s.head_revision FROM studio.studio_knowledge_statements s
        WHERE (s.location_id,s.subject_id)=(g.location_id,g.subject_id)
          AND (p_tool='read_overview' OR s.topic_id=root)
          AND s.status='approved' AND s.superseded_by IS NULL AND (after_statement IS NULL OR s.id>after_statement)
        ORDER BY s.id
      LOOP
        entry:=studio.studio_knowledge_coding_statement(g,candidate.id,candidate.head_revision,false);
        IF entry IS NOT NULL THEN items:=items||jsonb_build_array(entry); END IF;
        EXIT WHEN jsonb_array_length(items)=9;
      END LOOP;
      entry:=jsonb_build_object('path',path,'topics',topics-20,'items',items-8,
        'nextTopicId',CASE WHEN jsonb_array_length(topics)>20 THEN topics->19->'id' END,
        'nextStatementId',CASE WHEN jsonb_array_length(items)>8 THEN items->7->'id' END);
    END IF;
  END IF;
  IF g.expires_at<=clock_timestamp() THEN RETURN '{"outcome":"denied"}'; END IF;
  IF entry IS NULL THEN RETURN '{"outcome":"unavailable"}'; END IF;
  RETURN jsonb_build_object('outcome','ok','data',entry);
END $$;

REVOKE ALL ON FUNCTION studio.studio_knowledge_resolve_evidence_for_reader(text,text,text,uuid,bigint,uuid,boolean),
  studio.studio_knowledge_coding_path(text,uuid,uuid),
  studio.studio_knowledge_coding_citation(studio.studio_knowledge_coding_grants,uuid,bigint,uuid),
  studio.studio_knowledge_coding_statement(studio.studio_knowledge_coding_grants,uuid,bigint,boolean),
  studio.studio_manage_knowledge_coding_grant(text,text,text,uuid,text,uuid,text),
  studio.studio_read_knowledge_coding_grant(text,text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_manage_knowledge_coding_grant(text,text,text,uuid,text,uuid,text),
  studio.studio_read_knowledge_coding_grant(text,text,text,jsonb) TO service_role;
