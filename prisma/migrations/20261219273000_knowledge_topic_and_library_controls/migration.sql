-- An empty topic can leave the live tree. Its creation receipt is operational
-- replay data. Any other dependency, including hidden descendants or history, blocks removal.
CREATE FUNCTION studio.studio_knowledge_empty_topic_impact(p_location text,p_subject uuid,p_topic uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE topic studio.studio_knowledge_topics; archive jsonb; blocked boolean;
BEGIN
  SELECT * INTO topic FROM studio.studio_knowledge_topics
    WHERE (location_id,subject_id,id)=(p_location,p_subject,p_topic) AND parent_id IS NOT NULL AND merged_into IS NULL;
  IF NOT FOUND THEN RETURN NULL; END IF;
  archive:=jsonb_build_object('studio.studio_knowledge_topics',jsonb_build_array(to_jsonb(topic)),
    'studio.studio_knowledge_commands',coalesce((
      SELECT jsonb_agg(to_jsonb(c) ORDER BY c.request_id) FROM studio.studio_knowledge_commands c
      WHERE c.location_id=p_location AND c.request->>'action'='create_topic' AND c.insight_id IS NULL
        AND c.result->>'topicId'=p_topic::text
    ),'[]'));
  blocked:=topic.name_pinned OR topic.position_pinned OR
    cardinality(studio.studio_knowledge_subject_bin_blockers(p_location,p_topic,archive))>0;
  RETURN jsonb_build_object('name',topic.payload->>'name','parentId',topic.parent_id,'blocked',blocked,
    'stamp',encode(sha256(convert_to(jsonb_build_array(archive,blocked)::text,'UTF8')),'hex'));
END $$;

CREATE FUNCTION studio.studio_preview_knowledge_empty_topic(p_location text,p_app text,p_user text,p_subject uuid,p_topic uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
  PERFORM studio.studio_lock_knowledge_website(p_location);
  RETURN studio.studio_knowledge_empty_topic_impact(p_location,p_subject,p_topic);
END $$;

CREATE FUNCTION studio.studio_remove_knowledge_empty_topic(
  p_location text,p_app text,p_user text,p_subject uuid,p_topic uuid,p_stamp text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE impact jsonb;
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
  PERFORM studio.studio_lock_knowledge_website(p_location);
  PERFORM FROM studio.studio_knowledge_topics
    WHERE (location_id,subject_id,id)=(p_location,p_subject,p_topic) FOR UPDATE NOWAIT;
  impact:=studio.studio_knowledge_empty_topic_impact(p_location,p_subject,p_topic);
  IF impact IS NULL THEN RETURN '{"outcome":"unavailable"}'; END IF;
  IF impact->>'stamp' IS DISTINCT FROM p_stamp THEN RETURN jsonb_build_object('outcome','stale','impact',impact); END IF;
  IF (impact->>'blocked')::boolean THEN RETURN jsonb_build_object('outcome','blocked','impact',impact); END IF;
  WITH receipts AS (
    DELETE FROM studio.studio_knowledge_commands
      WHERE location_id=p_location AND request->>'action'='create_topic' AND insight_id IS NULL
        AND result->>'topicId'=p_topic::text RETURNING request_id
  )
  INSERT INTO studio.studio_knowledge_subject_bin_addresses(location_id,address,subject_id)
    SELECT p_location,address,p_topic FROM (SELECT p_topic AS address UNION SELECT request_id FROM receipts) ids;
  DELETE FROM studio.studio_knowledge_topics WHERE (location_id,subject_id,id)=(p_location,p_subject,p_topic);
  RETURN jsonb_build_object('outcome','ok','impact',impact);
END $$;

-- Keep the source address and any sealed evidence. Unlink removes the active
-- registration and stops only this subject's intake for this Library item.
CREATE FUNCTION studio.studio_knowledge_library_link_jobs(p_location text,p_subject uuid,p_source uuid,p_record uuid)
RETURNS SETOF studio.studio_jobs LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT j.* FROM studio.studio_knowledge_agent_intakes i
  JOIN studio.studio_jobs j ON (j.location_id,j.id)=(i.location_id,i.job_id)
  WHERE i.location_id=p_location AND j.status IN ('queued','running') AND j.payload->>'subjectId'=p_subject::text
    AND (i.source_item->>'bindingId'=p_source::text OR i.source_item IS NULL AND (
      i.source_id=p_record AND j.payload->>'watchId' IS NULL OR EXISTS (SELECT FROM studio.studio_knowledge_excerpts x
        WHERE (x.location_id,x.id,x.source_id)=(p_location,i.source_id,p_source))))
$$;

CREATE FUNCTION studio.studio_knowledge_library_link_impact(p_location text,p_subject uuid,p_source uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE binding studio.studio_knowledge_subject_sources; original studio.studio_records; jobs jsonb; citations bigint;
BEGIN
  SELECT * INTO binding FROM studio.studio_knowledge_subject_sources
    WHERE (location_id,subject_id,id)=(p_location,p_subject,p_source) AND kind='library_item'
      AND watch_id IS NULL AND library_record_id IS NOT NULL AND binned_at IS NULL AND retired_at IS NULL;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO original FROM studio.studio_records WHERE (location_id,id)=(p_location,binding.library_record_id);
  SELECT coalesce(jsonb_agg(jsonb_build_array(j.id,j.status,j.lease_token,j.updated_at) ORDER BY j.id),'[]') INTO jobs
  FROM studio.studio_knowledge_library_link_jobs(p_location,p_subject,p_source,binding.library_record_id) j;
  SELECT count(*) INTO citations
    FROM studio.studio_knowledge_statement_evidence e
    JOIN studio.studio_knowledge_statements s ON (s.location_id,s.id)=(e.location_id,e.statement_id)
    LEFT JOIN studio.studio_knowledge_citation_snapshots c
      ON (c.location_id,c.statement_id,c.revision_no,c.evidence_id)=(e.location_id,e.statement_id,e.revision_no,e.evidence_id)
    WHERE (s.location_id,s.subject_id)=(p_location,p_subject)
      AND (c.source_binding_id=p_source OR e.source_id=binding.library_record_id OR EXISTS (
        SELECT FROM studio.studio_knowledge_excerpt_addresses x WHERE (x.location_id,x.id,x.source_binding_id)=(p_location,e.excerpt_id,p_source)));
  RETURN jsonb_build_object('name',binding.name,'linked',binding.detached_at IS NULL,
    'canRelink',original.id IS NOT NULL AND original.deleted_at IS NULL AND NOT original.archived,
    'citations',citations,'jobs',jsonb_array_length(jobs),
    'stamp',encode(sha256(convert_to(jsonb_build_array(to_jsonb(binding),original.version,original.deleted_at,original.archived,jobs,citations)::text,'UTF8')),'hex'));
END $$;

CREATE FUNCTION studio.studio_preview_knowledge_library_link(p_location text,p_app text,p_user text,p_subject uuid,p_source uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
  PERFORM studio.studio_lock_knowledge_website(p_location);
  RETURN studio.studio_knowledge_library_link_impact(p_location,p_subject,p_source);
END $$;

CREATE FUNCTION studio.studio_change_knowledge_library_link(
  p_location text,p_app text,p_user text,p_subject uuid,p_source uuid,p_stamp text,p_link boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE impact jsonb; library_id uuid;
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
  PERFORM studio.studio_lock_knowledge_website(p_location);
  SELECT library_record_id INTO library_id FROM studio.studio_knowledge_subject_sources
    WHERE (location_id,subject_id,id)=(p_location,p_subject,p_source) FOR UPDATE NOWAIT;
  impact:=studio.studio_knowledge_library_link_impact(p_location,p_subject,p_source);
  IF impact IS NULL THEN RETURN '{"outcome":"unavailable"}'; END IF;
  IF impact->>'stamp' IS DISTINCT FROM p_stamp THEN RETURN jsonb_build_object('outcome','stale','impact',impact); END IF;
  IF p_link IS NULL OR (impact->>'linked')::boolean=p_link
    OR (p_link AND NOT (impact->>'canRelink')::boolean) THEN RETURN '{"outcome":"unavailable"}'; END IF;

  UPDATE studio.studio_knowledge_subject_sources
    SET detached_at=CASE WHEN p_link THEN NULL ELSE clock_timestamp() END,enabled=p_link,resume_enabled=false
    WHERE (location_id,subject_id,id)=(p_location,p_subject,p_source);
  IF NOT p_link THEN
    UPDATE studio.studio_jobs j
      SET status='cancelled',lease_token=NULL,lease_owner=NULL,lease_expires_at=NULL,
        finished_at=clock_timestamp(),updated_at=clock_timestamp(),last_error_code='knowledge_source_inactive'
    FROM studio.studio_knowledge_library_link_jobs(p_location,p_subject,p_source,library_id) active_job
    WHERE (j.location_id,j.id)=(active_job.location_id,active_job.id);
  END IF;
  RETURN '{"outcome":"ok"}';
END $$;

REVOKE ALL ON FUNCTION studio.studio_knowledge_empty_topic_impact(text,uuid,uuid),
  studio.studio_preview_knowledge_empty_topic(text,text,text,uuid,uuid),
  studio.studio_remove_knowledge_empty_topic(text,text,text,uuid,uuid,text),
  studio.studio_knowledge_library_link_impact(text,uuid,uuid),
  studio.studio_knowledge_library_link_jobs(text,uuid,uuid,uuid),
  studio.studio_preview_knowledge_library_link(text,text,text,uuid,uuid),
  studio.studio_change_knowledge_library_link(text,text,text,uuid,uuid,text,boolean)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_preview_knowledge_empty_topic(text,text,text,uuid,uuid),
  studio.studio_remove_knowledge_empty_topic(text,text,text,uuid,uuid,text),
  studio.studio_preview_knowledge_library_link(text,text,text,uuid,uuid),
  studio.studio_change_knowledge_library_link(text,text,text,uuid,uuid,text,boolean)
  TO service_role;
-- Media and retained-evidence links can address the citation itself. Include
-- that address in the dependency check without claiming its source record.
CREATE OR REPLACE FUNCTION studio.studio_knowledge_subject_bin_ids(p_archive jsonb)
RETURNS uuid[] LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT ARRAY(SELECT DISTINCT coalesce(row_value->>'id',row_value->>'request_id',row_value->>'evidence_id')::uuid
    FROM jsonb_each(p_archive) AS relation
    CROSS JOIN LATERAL jsonb_array_elements(relation.value) AS row_value
    WHERE relation.key IN ('studio.studio_knowledge_topics','studio.studio_knowledge_watches',
      'studio.studio_knowledge_subject_sources','studio.studio_knowledge_commands','studio.studio_jobs',
      'studio.studio_knowledge_statements','studio.studio_knowledge_changes','studio.studio_knowledge_answer_turns',
      'studio.studio_knowledge_paste_submissions','studio.studio_knowledge_paste_versions','studio.studio_knowledge_excerpts',
      'studio.studio_knowledge_statement_evidence')
    ORDER BY 1)
$$;

