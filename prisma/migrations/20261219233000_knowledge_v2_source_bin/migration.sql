-- A checked Library preview includes both the Library cascade and sealed Knowledge references.
CREATE OR REPLACE FUNCTION studio.studio_library_delete_preview(p_location_id text,p_actor_app text,p_clerk_user_id text,p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE cascade jsonb; impact jsonb; r studio.studio_records;
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location_id,p_actor_app,p_clerk_user_id,false);
  SELECT * INTO r FROM studio.studio_records WHERE (location_id,id)=(p_location_id,p_id) AND deleted_at IS NULL;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF r.payload->>'visibility' IN ('restricted','private') THEN
    PERFORM studio.studio_lock_knowledge_actor(p_location_id,p_actor_app,p_clerk_user_id,true);
  END IF;
  cascade:=studio.studio_library_cascade(p_location_id,p_id);
  IF cascade IS NULL THEN RETURN NULL; END IF;
  impact:=studio.studio_knowledge_source_impact(p_location_id,ARRAY(
    SELECT id FROM studio.studio_knowledge_subject_sources WHERE (location_id,library_record_id)=(p_location_id,p_id)),ARRAY[p_id]);
  IF (impact->>'restrictedSources')::int>0 THEN
    PERFORM studio.studio_lock_knowledge_actor(p_location_id,p_actor_app,p_clerk_user_id,true);
  END IF;
  RETURN cascade||jsonb_build_object('impact',impact-'soleStatementIds',
    'impactVersion',encode(sha256(convert_to(jsonb_build_array(cascade,impact)::text,'UTF8')),'hex'));
END $$;

CREATE FUNCTION studio.studio_retire_knowledge_source_statements(p_location text,p_app text,p_user text,p_sources uuid[],p_records uuid[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE ids uuid[]; st studio.studio_knowledge_statement_heads; rev bigint;
BEGIN
  SELECT ARRAY(SELECT jsonb_array_elements_text(studio.studio_knowledge_source_impact(p_location,p_sources,p_records)->'soleStatementIds')::uuid)
    INTO ids;
  FOR st IN SELECT * FROM studio.studio_knowledge_statement_heads WHERE location_id=p_location AND id=ANY(ids) ORDER BY id LOOP
    rev:=studio.studio_knowledge_append_revision(p_location,st.id,st.statement,st.levels,st.level_state,
      'Retired with source','rejected',p_app,p_user);
    PERFORM studio.studio_knowledge_carry_evidence(p_location,st.id,st.version,st.id,rev);
    UPDATE studio.studio_knowledge_statements SET status='rejected',head_revision=rev
      WHERE (location_id,id)=(p_location,st.id);
  END LOOP;
  PERFORM studio.studio_knowledge_mark_affected(p_location,ids);
END $$;

CREATE FUNCTION studio.studio_library_delete_checked(p_location_id text,p_actor_app text,p_clerk_user_id text,p_id uuid,
  p_stamp text,p_keep_scripts uuid[],p_keep_knowledge boolean,p_forever boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE preview jsonb; plan jsonb; bindings uuid[];
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location_id,p_actor_app,p_clerk_user_id,false);
  PERFORM 1 FROM studio.studio_records WHERE (location_id,id)=(p_location_id,p_id) FOR UPDATE;
  PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location_id,0));
  preview:=studio.studio_library_delete_preview(p_location_id,p_actor_app,p_clerk_user_id,p_id);
  IF preview IS NULL THEN RETURN '{"outcome":"unavailable"}'; END IF;
  IF preview->>'impactVersion' IS DISTINCT FROM p_stamp THEN
    RETURN jsonb_build_object('outcome','stale','preview',preview);
  END IF;
  -- Bin and its expiry keep Knowledge. An explicit permanent removal can retire affected active heads.
  IF NOT studio.studio_library_delete(p_location_id,p_actor_app,p_clerk_user_id,p_id,p_keep_scripts,
    studio.studio_knowledge_v2_reader_enabled() OR NOT coalesce(p_forever,false) OR coalesce(p_keep_knowledge,true)) THEN RETURN '{"outcome":"unavailable"}'; END IF;
  IF p_forever THEN
    IF p_keep_knowledge IS FALSE AND studio.studio_knowledge_v2_reader_enabled() THEN
      SELECT ARRAY(SELECT id FROM studio.studio_knowledge_subject_sources WHERE (location_id,library_record_id)=(p_location_id,p_id))
        INTO bindings;
      PERFORM studio.studio_retire_knowledge_source_statements(p_location_id,p_actor_app,p_clerk_user_id,bindings,ARRAY[p_id]);
    END IF;
    plan:=studio.studio_bin_claim_purge(p_location_id,'library',p_id,clock_timestamp());
    IF plan IS NULL THEN RAISE EXCEPTION 'Source cannot be claimed for permanent deletion' USING ERRCODE='KW009'; END IF;
  END IF;
  RETURN jsonb_build_object('outcome','ok','plan',plan);
END $$;

-- Bin rows keep source registration IDs. Existing Library items are separate and only exclusive imports may be removed.
CREATE FUNCTION studio.studio_knowledge_watch_removable_imports(p_location text,p_watch uuid,p_subject uuid)
RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT ARRAY(
    SELECT r.id FROM studio.studio_knowledge_source_imports(p_location,p_watch) r
    WHERE r.deleted_at IS NULL AND NOT EXISTS (SELECT FROM studio.studio_knowledge_subject_sources s
      WHERE s.location_id=p_location AND s.library_record_id=r.id AND s.subject_id IS DISTINCT FROM p_subject)
      AND NOT EXISTS (SELECT FROM studio.studio_knowledge_imports i
        WHERE (i.location_id,i.record_id)=(p_location,r.id) AND i.subject_id IS DISTINCT FROM p_subject)
      AND NOT EXISTS (SELECT FROM studio.studio_record_links l
        WHERE l.location_id=p_location AND (l.source_id=r.id OR l.target_id=r.id))
    ORDER BY r.id)
$$;

CREATE FUNCTION studio.studio_purge_knowledge_watch(
  p_location text,p_id uuid,p_cutoff timestamptz,p_app text DEFAULT NULL,p_user text DEFAULT NULL,p_stamp text DEFAULT NULL,
  p_keep_library boolean DEFAULT true,p_keep_knowledge boolean DEFAULT true
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s studio.studio_knowledge_subject_sources; w studio.studio_knowledge_watches;
  impact jsonb; removing uuid[]:='{}'; record_id uuid; bindings uuid[]; kept_scripts uuid[];
BEGIN
  IF p_user IS NOT NULL THEN PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true); END IF;
  SELECT * INTO s FROM studio.studio_knowledge_subject_sources WHERE (location_id,id)=(p_location,p_id);
  SELECT * INTO w FROM studio.studio_knowledge_watches WHERE (location_id,id)=(p_location,s.watch_id) FOR UPDATE;
  SELECT * INTO s FROM studio.studio_knowledge_subject_sources WHERE (location_id,id)=(p_location,p_id) FOR UPDATE;
  IF s.retired_at IS NOT NULL THEN RETURN '{"outcome":"ok","plans":[]}'; END IF;
  IF s.id IS NULL OR w.id IS NULL OR (p_user IS NULL AND (s.binned_at IS NULL OR s.binned_at>p_cutoff)) THEN
    RETURN '{"outcome":"unavailable"}';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0));
  IF p_user IS NOT NULL THEN
    PERFORM 1 FROM studio.studio_records r WHERE r.location_id=p_location AND r.id IN (
      SELECT id FROM studio.studio_knowledge_source_imports(p_location,w.id)) ORDER BY r.id FOR UPDATE;
    impact:=studio.studio_knowledge_watch_impact(p_location,p_app,p_user,s.subject_id,w.id);
    IF impact IS NULL THEN RETURN '{"outcome":"unavailable"}'; END IF;
    IF impact->>'stamp' IS DISTINCT FROM p_stamp THEN RETURN jsonb_build_object('outcome','stale','impact',impact); END IF;
    IF p_keep_library IS FALSE THEN removing:=studio.studio_knowledge_watch_removable_imports(p_location,w.id,s.subject_id); END IF;
  END IF;
  SELECT ARRAY[s.id]||ARRAY(SELECT id FROM studio.studio_knowledge_subject_sources
    WHERE location_id=p_location AND library_record_id=ANY(removing)) INTO bindings;
  UPDATE studio.studio_knowledge_watches SET enabled=false WHERE (location_id,id)=(p_location,w.id);
  PERFORM studio.studio_cancel_knowledge_source_intake(p_location,s.subject_id,bindings,
    ARRAY(SELECT id FROM studio.studio_knowledge_source_imports(p_location,w.id)));
  IF p_keep_knowledge IS FALSE THEN
    PERFORM studio.studio_retire_knowledge_source_statements(p_location,p_app,p_user,bindings,removing);
  END IF;
  PERFORM studio.studio_retain_knowledge_source_quotes(p_location,ARRAY[s.id],'{}');
  -- Import objects use their own Library claims. A failure leaves each claimed item in the shared Bin.
  IF cardinality(removing)>0 THEN
    FOREACH record_id IN ARRAY removing LOOP
      SELECT ARRAY(SELECT (v->>'id')::uuid FROM jsonb_array_elements(studio.studio_library_cascade(p_location,record_id)->'scripts') v)
        INTO kept_scripts;
      IF NOT studio.studio_library_delete(p_location,p_app,p_user,record_id,kept_scripts,true) THEN
        RAISE EXCEPTION 'Imported source changed' USING ERRCODE='40001';
      END IF;
      IF studio.studio_bin_claim_purge(p_location,'library',record_id,clock_timestamp()) IS NULL THEN
        RAISE EXCEPTION 'Imported source could not be claimed' USING ERRCODE='KW009';
      END IF;
    END LOOP;
  END IF;
  UPDATE studio.studio_knowledge_subject_sources SET enabled=false,retired_at=clock_timestamp(),binned_at=NULL,
    detached_at=NULL,locator='{}',cursor=NULL,resume_enabled=false WHERE (location_id,id)=(p_location,s.id);
  DELETE FROM studio.studio_knowledge_watches WHERE (location_id,id)=(p_location,w.id);
  RETURN jsonb_build_object('outcome','ok','plans',coalesce((
    SELECT jsonb_agg(studio.studio_bin_plan_item(p_location,'library',id)) FROM unnest(removing) t(id)),'[]'));
END $$;

ALTER FUNCTION studio.studio_list_bin(text,text,text) RENAME TO studio_list_bin_before_knowledge;
ALTER FUNCTION studio.studio_restore_bin_item(text,text,text,text,uuid) RENAME TO studio_restore_bin_item_before_knowledge;
ALTER FUNCTION studio.studio_bin_purge_candidates(timestamptz,integer) RENAME TO studio_bin_purge_candidates_before_knowledge;
REVOKE ALL ON FUNCTION studio.studio_list_bin_before_knowledge(text,text,text),studio.studio_restore_bin_item_before_knowledge(text,text,text,text,uuid),
  studio.studio_bin_purge_candidates_before_knowledge(timestamptz,integer) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION studio.studio_list_bin(p_location_id text,p_actor_app text,p_clerk_user_id text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE ordinary jsonb;
BEGIN
  ordinary:=studio.studio_list_bin_before_knowledge(p_location_id,p_actor_app,p_clerk_user_id);
  IF NOT EXISTS (SELECT FROM studio.studio_location_members WHERE
    (location_id,location_app,clerk_user_id)=(p_location_id,p_actor_app,p_clerk_user_id) AND role IN ('owner','admin')) THEN
    RETURN ordinary;
  END IF;
  RETURN ordinary||coalesce((SELECT jsonb_agg(jsonb_build_object('kind','knowledge_source','id',s.id,'name',s.name,
    'deletedAt',s.binned_at,'subjectId',s.subject_id,'watchId',s.watch_id,'purgeStarted',false) ORDER BY s.binned_at DESC)
    FROM studio.studio_knowledge_subject_sources s
    WHERE s.location_id=p_location_id AND s.binned_at IS NOT NULL AND s.watch_id IS NOT NULL),'[]');
END $$;

CREATE FUNCTION studio.studio_restore_bin_item(p_location_id text,p_actor_app text,p_clerk_user_id text,p_kind text,p_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s studio.studio_knowledge_subject_sources; impact jsonb; result jsonb;
BEGIN
  IF p_kind<>'knowledge_source' THEN
    RETURN studio.studio_restore_bin_item_before_knowledge(p_location_id,p_actor_app,p_clerk_user_id,p_kind,p_id);
  END IF;
  PERFORM studio.studio_lock_knowledge_actor(p_location_id,p_actor_app,p_clerk_user_id,true);
  SELECT * INTO s FROM studio.studio_knowledge_subject_sources WHERE (location_id,id)=(p_location_id,p_id);
  IF s.watch_id IS NULL OR s.retired_at IS NOT NULL THEN RETURN false; END IF;
  IF s.binned_at IS NULL THEN RETURN true; END IF;
  impact:=studio.studio_knowledge_watch_impact(p_location_id,p_actor_app,p_clerk_user_id,s.subject_id,s.watch_id);
  result:=studio.studio_change_knowledge_watch_registration(p_location_id,p_actor_app,p_clerk_user_id,
    s.subject_id,s.watch_id,gen_random_uuid(),'restore',impact->>'stamp');
  RETURN result->>'outcome'='ok';
END $$;

CREATE FUNCTION studio.studio_bin_purge_candidates(p_cutoff timestamptz,p_limit integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE ordinary jsonb; extra jsonb;
BEGIN
  ordinary:=studio.studio_bin_purge_candidates_before_knowledge(p_cutoff,p_limit);
  SELECT coalesce(jsonb_agg(jsonb_build_object('kind','knowledge_source','id',s.id,'locationId',s.location_id)),'[]')
    INTO extra FROM (SELECT id,location_id FROM studio.studio_knowledge_subject_sources
      WHERE binned_at<=p_cutoff AND watch_id IS NOT NULL ORDER BY binned_at,id
      LIMIT p_limit-jsonb_array_length(ordinary)) s;
  RETURN ordinary||extra;
END $$;

-- Only the scheduled worker uses the cutoff-only path. Manual purges require the owner/admin and a confirmed preview.
CREATE FUNCTION studio.studio_expire_knowledge_source(p_location text,p_id uuid,p_cutoff timestamptz)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  SELECT studio.studio_purge_knowledge_watch(p_location,p_id,p_cutoff)->>'outcome'='ok'
$$;
CREATE FUNCTION studio.studio_delete_knowledge_source_checked(p_location text,p_app text,p_user text,p_subject uuid,p_watch uuid,
  p_stamp text,p_keep_library boolean,p_keep_knowledge boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE source_id uuid;
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
  SELECT id INTO source_id FROM studio.studio_knowledge_subject_sources
    WHERE (location_id,subject_id,watch_id)=(p_location,p_subject,p_watch);
  RETURN studio.studio_purge_knowledge_watch(p_location,source_id,NULL,p_app,p_user,p_stamp,p_keep_library,p_keep_knowledge);
END $$;

REVOKE ALL ON FUNCTION studio.studio_retire_knowledge_source_statements(text,text,text,uuid[],uuid[]),
  studio.studio_library_delete_checked(text,text,text,uuid,text,uuid[],boolean,boolean),
  studio.studio_knowledge_watch_removable_imports(text,uuid,uuid),studio.studio_purge_knowledge_watch(text,uuid,timestamptz,text,text,text,boolean,boolean),
  studio.studio_list_bin(text,text,text),studio.studio_restore_bin_item(text,text,text,text,uuid),
  studio.studio_bin_purge_candidates(timestamptz,integer),studio.studio_expire_knowledge_source(text,uuid,timestamptz),
  studio.studio_delete_knowledge_source_checked(text,text,text,uuid,uuid,text,boolean,boolean)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_library_delete_checked(text,text,text,uuid,text,uuid[],boolean,boolean),
  studio.studio_list_bin(text,text,text),studio.studio_restore_bin_item(text,text,text,text,uuid),
  studio.studio_bin_purge_candidates(timestamptz,integer),studio.studio_expire_knowledge_source(text,uuid,timestamptz),
  studio.studio_delete_knowledge_source_checked(text,text,text,uuid,uuid,text,boolean,boolean) TO service_role;

-- R2 DELETE is idempotent. Persist acknowledgments to skip confirmed deletions on a resumed Library claim.
CREATE TABLE studio.studio_library_bin_object_receipts (
  location_id text NOT NULL,
  record_id uuid NOT NULL,
  key_digest text NOT NULL CHECK (key_digest ~ '^[0-9a-f]{64}$'),
  PRIMARY KEY (location_id,record_id,key_digest),
  FOREIGN KEY (location_id,record_id) REFERENCES studio.studio_records(location_id,id) ON DELETE CASCADE
);
ALTER TABLE studio.studio_library_bin_object_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE studio.studio_library_bin_object_receipts FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION studio.studio_ack_library_bin_object(p_location text,p_id uuid,p_digest text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM 1 FROM studio.studio_records WHERE (location_id,id)=(p_location,p_id)
    AND kind IN ('reference','channel') AND deleted_at IS NOT NULL AND bin_purge_started FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO studio.studio_library_bin_object_receipts(location_id,record_id,key_digest) VALUES(p_location,p_id,p_digest)
    ON CONFLICT DO NOTHING;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION studio.studio_ack_library_bin_object(text,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_ack_library_bin_object(text,uuid,text) TO service_role;

CREATE OR REPLACE FUNCTION studio.studio_bin_claim_purge(p_location_id text,p_kind text,p_id uuid,p_cutoff timestamptz)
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
    plan:=plan||jsonb_build_object('removedObjectDigests',coalesce((
      SELECT jsonb_agg(key_digest) FROM studio.studio_library_bin_object_receipts
      WHERE (location_id,record_id)=(p_location_id,p_id)),'[]'));
  END IF;
  RETURN plan;
END $$;
