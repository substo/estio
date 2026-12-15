ALTER TABLE studio.studio_knowledge_subject_bin ADD COLUMN purge_started boolean NOT NULL DEFAULT false;

-- Reservation survives a committed archive and the gap between object deletion and acknowledgement.
-- A completed delete retains only the address digest, so an old retry cannot delete a new upload.
CREATE TABLE studio.studio_knowledge_subject_bin_objects (
  digest text PRIMARY KEY,
  location_id text NOT NULL,
  subject_id uuid NOT NULL,
  bucket text NOT NULL,
  object_key text,
  delete_bytes boolean NOT NULL,
  acknowledged boolean NOT NULL DEFAULT false
);
CREATE INDEX studio_subject_bin_objects_subject
  ON studio.studio_knowledge_subject_bin_objects(location_id,subject_id) WHERE object_key IS NOT NULL;
ALTER TABLE studio.studio_knowledge_subject_bin_objects ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON studio.studio_knowledge_subject_bin_objects FROM PUBLIC,anon,authenticated,service_role;

CREATE INDEX studio_knowledge_excerpt_addresses_binding
  ON studio.studio_knowledge_excerpt_addresses(location_id,source_binding_id);
CREATE INDEX studio_knowledge_evidence_frame
  ON studio.studio_knowledge_statement_evidence(location_id,evidence_id);
CREATE INDEX studio_knowledge_subject_outline
  ON studio.studio_knowledge_outlines(location_id,(request->>'subjectId')) WHERE request ? 'subjectId';

CREATE INDEX studio_subject_legacy_file_media ON studio.studio_legacy_files(media_object_id) WHERE media_object_id IS NOT NULL;
CREATE INDEX studio_subject_legacy_transfer_media ON studio.studio_legacy_media_transfers(media_object_id) WHERE media_object_id IS NOT NULL;
CREATE INDEX studio_subject_video_frame_media ON studio.studio_video_frames(media_object_id) WHERE media_object_id IS NOT NULL;

-- Check physical addresses across Locations, including reservations and files in other bins.
CREATE FUNCTION studio.studio_subject_frame_shared(p_link studio.studio_knowledge_media_links)
RETURNS boolean LANGUAGE sql VOLATILE SET search_path='' AS $$
  SELECT EXISTS (SELECT FROM studio.studio_media_objects m
    WHERE (m.bucket_id,m.object_key)=(p_link.bucket_id,p_link.object_key)
      AND (m.location_id,m.id) IS DISTINCT FROM (p_link.location_id,p_link.media_object_id))
  OR EXISTS (SELECT FROM studio.studio_uploads u
    WHERE (u.bucket_id,u.object_key)=(p_link.bucket_id,p_link.object_key) OR u.media_object_id=p_link.media_object_id)
  OR EXISTS (SELECT FROM studio.studio_legacy_files f WHERE f.media_object_id=p_link.media_object_id)
  OR EXISTS (SELECT FROM studio.studio_legacy_media_transfers t
    WHERE (t.bucket_id,t.object_key)=(p_link.bucket_id,p_link.object_key) OR t.media_object_id=p_link.media_object_id)
  OR EXISTS (SELECT FROM studio.studio_video_frames f WHERE
    (f.object_key=p_link.object_key AND (f.bucket_id IS NULL OR f.bucket_id=p_link.bucket_id))
      OR f.media_object_id=p_link.media_object_id)
$$;

CREATE FUNCTION studio.studio_subject_frame_valid(p_link studio.studio_knowledge_media_links)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT p_link.status='verified' AND p_link.location_id ~ '^[A-Za-z0-9_-]+$'
    -- A copied legacy key keeps its original prefix. Require the recorded workspace mapping.
    AND (p_link.legacy_key_prefix IS NULL OR EXISTS (SELECT FROM public."Location" loc
      WHERE loc.id=p_link.location_id AND loc."studioWorkspaceId"=p_link.legacy_key_prefix::text))
    AND p_link.object_key=coalesce(p_link.legacy_key_prefix::text,p_link.location_id)||'/legacy-knowledge/evidence/'||p_link.ref_id||'/'||p_link.sha256
    AND EXISTS (SELECT FROM studio.studio_media_objects m
      WHERE (m.location_id,m.id,m.bucket_id,m.object_key)=(p_link.location_id,p_link.media_object_id,p_link.bucket_id,p_link.object_key)
        AND m.legacy_key_prefix IS NOT DISTINCT FROM p_link.legacy_key_prefix AND (m.sha256 IS NULL OR m.sha256=p_link.sha256)
        AND (m.byte_size IS NULL OR m.byte_size=p_link.byte_size))
$$;

-- Creation drafts use a typed f: prefix for saved finding references.
CREATE OR REPLACE FUNCTION studio.studio_knowledge_subject_mentions(p_data jsonb,p_addresses jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT EXISTS (
    SELECT FROM jsonb_path_query(p_data,'strict $.** ? (@.type() == "string")') AS value
    WHERE p_addresses ? (value #>> '{}')
      OR (left(value #>> '{}',2)='f:' AND p_addresses ? substr(value #>> '{}',3))
  )
$$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_subject_bin_relations()
RETURNS TABLE (restore_order integer, relation regclass, scope_column name, impact_key text, parent_relation text, parent_key text)
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  VALUES
    (0,'studio.studio_media_objects'::regclass,'id'::name,'files',NULL,NULL),
    (100,'studio.studio_knowledge_topics'::regclass,'subject_id'::name,'topics',NULL,NULL),
    (200,'studio.studio_knowledge_watches'::regclass,'subject_id'::name,'watches',NULL,NULL),
    (300,'studio.studio_knowledge_subject_sources'::regclass,'subject_id'::name,'sources',NULL,NULL),
    (400,'studio.studio_knowledge_learning_modes'::regclass,'subject_id'::name,'settings',NULL,NULL),
    (500,'studio.studio_knowledge_triage_preferences'::regclass,'subject_id'::name,'settings',NULL,NULL),
    (600,'studio.studio_knowledge_coding_grants'::regclass,'subject_id'::name,'grants',NULL,NULL),
    (700,'studio.studio_knowledge_topic_names'::regclass,'topic_id'::name,'settings','studio.studio_knowledge_topics','id'),
    (800,'studio.studio_jobs'::regclass,'id'::name,'jobs',NULL,NULL),
    (900,'studio.studio_job_events'::regclass,'job_id'::name,'workHistory','studio.studio_jobs','id'),
    (1000,'studio.studio_knowledge_stop_notices'::regclass,'job_id'::name,'workHistory','studio.studio_jobs','id'),
    (1100,'studio.studio_knowledge_briefs'::regclass,'topic_id'::name,'summaries','studio.studio_knowledge_topics','id'),
    (1200,'studio.studio_knowledge_synthesis_offers'::regclass,'topic_id'::name,'workHistory','studio.studio_knowledge_topics','id'),
    (1300,'studio.studio_knowledge_excerpts'::regclass,'subject_id'::name,'excerpts',NULL,NULL),
    (1400,'studio.studio_knowledge_excerpt_addresses'::regclass,'id'::name,'excerpts',NULL,NULL),
    (1500,'studio.studio_knowledge_paste_submissions'::regclass,'subject_id'::name,'pastes',NULL,NULL),
    (1600,'studio.studio_knowledge_paste_versions'::regclass,'submission_id'::name,'originals','studio.studio_knowledge_paste_submissions','id'),
    (1700,'studio.studio_knowledge_paste_units'::regclass,'version_id'::name,'originalSections','studio.studio_knowledge_paste_versions','id'),
    (1800,'studio.studio_knowledge_paste_runs'::regclass,'version_id'::name,'workHistory','studio.studio_knowledge_paste_versions','id'),
    (1900,'studio.studio_knowledge_paste_sections'::regclass,'version_id'::name,'workHistory','studio.studio_knowledge_paste_versions','id'),
    (5200,'studio.studio_knowledge_media_links'::regclass,'ref_id'::name,'attachments',NULL,NULL),
    (5300,'studio.studio_knowledge_reading_levels'::regclass,'target_id'::name,'historyRows',NULL,NULL),
    (1950,'studio.studio_knowledge_insights'::regclass,'topic_id'::name,'legacyFindings','studio.studio_knowledge_topics','id'),
    (1951,'studio.studio_knowledge_evidence'::regclass,'insight_id'::name,'legacyCitations','studio.studio_knowledge_insights','id'),
    (1952,'studio.studio_knowledge_insight_entities'::regclass,'insight_id'::name,'historyRows','studio.studio_knowledge_insights','id'),
    (1953,'studio.studio_knowledge_takeaway_links'::regclass,'from_id'::name,'historyRows','studio.studio_knowledge_insights','id'),
    (1954,'studio.studio_knowledge_reviews'::regclass,'insight_id'::name,'historyRows','studio.studio_knowledge_insights','id'),
    (1955,'studio.studio_knowledge_extraction_findings'::regclass,'insight_id'::name,'historyRows','studio.studio_knowledge_insights','id'),
    (750,'studio.studio_knowledge_outlines'::regclass,'id'::name,'legacyOutlines',NULL,NULL),
    (950,'studio.studio_idea_reviews'::regclass,'id'::name,'historyRows',NULL,NULL),
    (956,'studio.studio_knowledge_extraction_applications'::regclass,'review_id'::name,'historyRows','studio.studio_idea_reviews','id'),
    (1957,'studio.studio_knowledge_outline_annotations'::regclass,'outline_id'::name,'historyRows','studio.studio_knowledge_outlines','id'),
    (1958,'studio.studio_knowledge_outline_commands'::regclass,'outline_id'::name,'historyRows','studio.studio_knowledge_outlines','id'),
    (1959,'studio.studio_knowledge_outline_retries'::regclass,'outline_id'::name,'historyRows','studio.studio_knowledge_outlines','id'),
    (2000,'studio.studio_knowledge_statements'::regclass,'subject_id'::name,'statements',NULL,NULL),
    (2100,'studio.studio_knowledge_statement_revisions'::regclass,'statement_id'::name,'revisions','studio.studio_knowledge_statements','id'),
    (2200,'studio.studio_knowledge_statement_evidence'::regclass,'statement_id'::name,'citations','studio.studio_knowledge_statements','id'),
    (2300,'studio.studio_knowledge_quote_anchors'::regclass,'statement_id'::name,'citationHistory','studio.studio_knowledge_statements','id'),
    (2400,'studio.studio_knowledge_citation_snapshots'::regclass,'statement_id'::name,'citationHistory','studio.studio_knowledge_statements','id'),
    (2500,'studio.studio_knowledge_lexical_heads'::regclass,'statement_id'::name,'indexRows','studio.studio_knowledge_statements','id'),
    (2600,'studio.studio_knowledge_embedding_passages'::regclass,'statement_id'::name,'indexRows','studio.studio_knowledge_statements','id'),
    (2700,'studio.studio_knowledge_embedding_vectors'::regclass,'statement_id'::name,'indexRows','studio.studio_knowledge_statements','id'),
    (2800,'studio.studio_knowledge_embedding_work'::regclass,'statement_id'::name,'indexRows','studio.studio_knowledge_statements','id'),
    (2900,'studio.studio_knowledge_embedding_deltas'::regclass,'statement_id'::name,'indexRows','studio.studio_knowledge_statements','id'),
    (3000,'studio.studio_knowledge_changes'::regclass,'subject_id'::name,'changes',NULL,NULL),
    (3100,'studio.studio_knowledge_change_effects'::regclass,'change_id'::name,'changeHistory','studio.studio_knowledge_changes','id'),
    (3200,'studio.studio_knowledge_statement_entities'::regclass,'statement_id'::name,'changeHistory','studio.studio_knowledge_statements','id'),
    (3300,'studio.studio_knowledge_statement_links'::regclass,'from_id'::name,'changeHistory','studio.studio_knowledge_statements','id'),
    (3400,'studio.studio_knowledge_updates'::regclass,'subject_id'::name,'changes',NULL,NULL),
    (3500,'studio.studio_knowledge_overview_stamps'::regclass,'topic_id'::name,'changeHistory','studio.studio_knowledge_topics','id'),
    (3600,'studio.studio_knowledge_structure_history'::regclass,'subject_id'::name,'changeHistory',NULL,NULL),
    (3700,'studio.studio_knowledge_answer_turns'::regclass,'subject_id'::name,'chats',NULL,NULL),
    (3800,'studio.studio_knowledge_owner_decisions'::regclass,'turn_id'::name,'chatDecisions','studio.studio_knowledge_answer_turns','request_id'),
    (3900,'studio.studio_knowledge_agent_intakes'::regclass,'job_id'::name,'workHistory','studio.studio_jobs','id'),
    (4000,'studio.studio_knowledge_change_notices'::regclass,'subject_id'::name,'notices',NULL,NULL),
    (4100,'studio.studio_knowledge_maintenance_runs'::regclass,'subject_id'::name,'workHistory',NULL,NULL),
    (4200,'studio.studio_knowledge_maintenance_checks'::regclass,'statement_id'::name,'workHistory','studio.studio_knowledge_statements','id'),
    (4300,'studio.studio_knowledge_setup_proposals'::regclass,'subject_id'::name,'settings',NULL,NULL),
    (4400,'studio.studio_knowledge_source_suggestions'::regclass,'subject_id'::name,'discovery',NULL,NULL),
    (4500,'studio.studio_knowledge_editorial_observations'::regclass,'subject_id'::name,'settings',NULL,NULL),
    (4600,'studio.studio_knowledge_editorial_rules'::regclass,'subject_id'::name,'settings',NULL,NULL),
    (4700,'studio.studio_knowledge_editorial_forgotten'::regclass,'subject_id'::name,'settings',NULL,NULL),
    (4800,'studio.studio_knowledge_channel_items'::regclass,'watch_id'::name,'workHistory','studio.studio_knowledge_watches','id'),
    (4900,'studio.studio_knowledge_code_commits'::regclass,'watch_id'::name,'workHistory','studio.studio_knowledge_watches','id'),
    (5000,'studio.studio_conversation_exchange_heads'::regclass,'subject_id'::name,'workHistory',NULL,NULL),
    (5100,'studio.studio_knowledge_commands'::regclass,'request_id'::name,'receipts',NULL,NULL)
$$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_subject_bin_archive(p_location text,p_subject uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE item record; ids uuid[]; owned_ids uuid[]; rows jsonb; archive jsonb:='{}'; configuration_ids jsonb; owned_addresses jsonb; outline_ids text[]; review_ids uuid[];
BEGIN
  SELECT array_agg(id) INTO ids FROM studio.studio_knowledge_topics WHERE (location_id,subject_id)=(p_location,p_subject);
  SELECT to_jsonb(ids||ARRAY(SELECT id FROM studio.studio_knowledge_watches WHERE (location_id,subject_id)=(p_location,p_subject)))
    INTO configuration_ids;
  SELECT configuration_ids||coalesce(jsonb_agg(id),'[]') INTO owned_addresses FROM (
    SELECT id FROM studio.studio_knowledge_paste_submissions WHERE (location_id,subject_id)=(p_location,p_subject)
    UNION SELECT id FROM studio.studio_knowledge_subject_sources WHERE (location_id,subject_id)=(p_location,p_subject)
    UNION SELECT id FROM studio.studio_knowledge_excerpts WHERE (location_id,subject_id)=(p_location,p_subject)
    UNION SELECT id FROM studio.studio_knowledge_statements WHERE (location_id,subject_id)=(p_location,p_subject)
  ) owned;
  SELECT ARRAY(SELECT o.id::text FROM studio.studio_knowledge_outlines o
    WHERE o.location_id=p_location AND o.request ? 'subjectId' AND o.request->>'subjectId'=p_subject::text)
    INTO outline_ids;
  SELECT ARRAY(SELECT r.id FROM studio.studio_idea_reviews r
    WHERE r.location_id=p_location AND r.workflow='knowledge_extract' AND r.snapshot->>'mode'='outline'
      AND r.snapshot->>'inputId'=ANY(outline_ids)) INTO review_ids;
  FOR item IN SELECT * FROM studio.studio_knowledge_subject_bin_relations() item_order ORDER BY CASE WHEN item_order.relation='studio.studio_media_objects'::regclass THEN 9999 ELSE restore_order END LOOP
    IF item.parent_relation IS NOT NULL THEN
      SELECT array_agg((row_value->>item.parent_key)::uuid) INTO owned_ids
        FROM jsonb_array_elements(archive->item.parent_relation) row_value;
    ELSIF item.relation='studio.studio_knowledge_excerpt_addresses'::regclass THEN
      SELECT array_agg(a.id) INTO owned_ids FROM studio.studio_knowledge_excerpt_addresses a
      WHERE a.location_id=p_location AND (a.source_binding_id IN (
        SELECT (s->>'id')::uuid FROM jsonb_array_elements(archive->'studio.studio_knowledge_subject_sources') s)
        OR a.id IN (SELECT (x->>'id')::uuid FROM jsonb_array_elements(archive->'studio.studio_knowledge_excerpts') x));
    ELSIF item.relation='studio.studio_knowledge_media_links'::regclass THEN
      SELECT array_agg(DISTINCT id) INTO owned_ids FROM (
        SELECT (row_value->>'id')::uuid AS id FROM jsonb_array_elements(archive->'studio.studio_knowledge_evidence') row_value
        UNION ALL
        SELECT (row_value->>'evidence_id')::uuid FROM jsonb_array_elements(archive->'studio.studio_knowledge_statement_evidence') row_value
      ) ids;
    ELSIF item.relation='studio.studio_media_objects'::regclass THEN
      SELECT array_agg(l.media_object_id) INTO owned_ids
      FROM jsonb_populate_recordset(NULL::studio.studio_knowledge_media_links,archive->'studio.studio_knowledge_media_links') l
      WHERE studio.studio_subject_frame_valid(l) AND NOT studio.studio_subject_frame_shared(l);
    ELSIF item.relation='studio.studio_knowledge_outlines'::regclass THEN
      owned_ids:=outline_ids::uuid[];
    ELSIF item.relation='studio.studio_idea_reviews'::regclass THEN
      owned_ids:=review_ids;
    ELSIF item.relation='studio.studio_knowledge_reading_levels'::regclass THEN
      SELECT array_agg(DISTINCT id) INTO owned_ids FROM (
        SELECT unnest(ids) AS id
        UNION ALL SELECT (row_value->>'id')::uuid FROM jsonb_array_elements(archive->'studio.studio_knowledge_insights') row_value
      ) reading_ids;
    ELSIF item.relation='studio.studio_jobs'::regclass THEN
      SELECT array_agg(j.id) INTO owned_ids FROM studio.studio_jobs j
      WHERE j.location_id=p_location AND left(j.kind,17)='studio.knowledge_' AND j.status IN ('queued','succeeded','failed','cancelled')
        AND (j.payload->>'subjectId'=p_subject::text OR j.payload->>'subjectId' IS NULL AND
          (owned_addresses ?| ARRAY[j.payload->>'watchId',j.payload->>'pasteSubmissionId',j.payload->>'sourceId',j.payload->>'topicId']
          OR j.payload->>'outlineId'=ANY(outline_ids)
          OR EXISTS (SELECT FROM studio.studio_idea_reviews r
            WHERE r.location_id=p_location AND r.id=ANY(review_ids)
              AND (r.job_id=j.id OR r.id::text=j.payload->>'reviewId'))))
        AND NOT EXISTS (SELECT FROM studio.studio_ai_attempts a WHERE a.job_id=j.id);
    ELSIF item.relation='studio.studio_knowledge_commands'::regclass THEN
      SELECT array_agg(request_id) INTO owned_ids FROM studio.studio_knowledge_commands
      WHERE location_id=p_location AND (insight_id IN (
        SELECT (i->>'id')::uuid FROM jsonb_array_elements(archive->'studio.studio_knowledge_insights') i)
        OR (insight_id IS NULL AND request->>'action' IN ('create_subject','create_topic','rename_subject','set_our_business','suggestion.weekly',
          'watch.create','watch.update','watch.enable','watch.disable','knowledge.ask','knowledge.answer')
        AND studio.studio_knowledge_subject_mentions(jsonb_build_array(request,result),configuration_ids)));
    ELSE owned_ids:=ARRAY[p_subject];
    END IF;
    EXECUTE format('SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)),''[]'')
      FROM %s r WHERE r.location_id=$1 AND r.%I=ANY($2)%s',item.relation,item.scope_column,
      CASE item.relation
        WHEN 'studio.studio_knowledge_answer_turns'::regclass THEN ' AND r.scope<>''all'''
        WHEN 'studio.studio_knowledge_media_links'::regclass THEN ' AND r.ref_kind=''evidence'''
        WHEN 'studio.studio_knowledge_reading_levels'::regclass THEN
          ' AND ((r.target_kind=''topic'' AND EXISTS (SELECT FROM studio.studio_knowledge_topics t
            WHERE (t.location_id,t.id)=(r.location_id,r.target_id) AND t.subject_id=$3))
            OR (r.target_kind=''takeaway'' AND EXISTS (SELECT FROM studio.studio_knowledge_insights i
            WHERE (i.location_id,i.id)=(r.location_id,r.target_id) AND i.topic_id=ANY($4))))'
        ELSE '' END)
      INTO rows USING p_location,owned_ids,p_subject,ids;
    archive:=archive||jsonb_build_object(item.relation::text,rows);
  END LOOP;
  RETURN archive;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_subject_bin_ids(p_archive jsonb)
RETURNS uuid[] LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT ARRAY(SELECT DISTINCT coalesce(row_value->>'id',row_value->>'request_id',row_value->>'evidence_id')::uuid
    FROM jsonb_each(p_archive) AS relation
    CROSS JOIN LATERAL jsonb_array_elements(relation.value) AS row_value
    WHERE relation.key IN ('studio.studio_knowledge_topics','studio.studio_knowledge_watches',
      'studio.studio_knowledge_subject_sources','studio.studio_knowledge_commands','studio.studio_jobs',
      'studio.studio_knowledge_statements','studio.studio_knowledge_changes','studio.studio_knowledge_answer_turns',
      'studio.studio_knowledge_paste_submissions','studio.studio_knowledge_paste_versions','studio.studio_knowledge_excerpts',
      'studio.studio_knowledge_insights','studio.studio_knowledge_evidence','studio.studio_knowledge_outlines',
      'studio.studio_knowledge_excerpt_addresses','studio.studio_knowledge_statement_evidence','studio.studio_idea_reviews','studio.studio_media_objects')
    ORDER BY 1)
$$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_subject_bin_counts(p_archive jsonb)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT coalesce(jsonb_object_agg(impact_key,total),'{}') FROM (
    SELECT impact_key,sum(coalesce(jsonb_array_length(p_archive->relation::text),0))-CASE WHEN impact_key='topics' THEN 1 ELSE 0 END AS total
    FROM studio.studio_knowledge_subject_bin_relations() GROUP BY impact_key
  ) grouped
$$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_subject_bin_blockers(p_location text,p_subject uuid,p_archive jsonb)
RETURNS text[] LANGUAGE plpgsql SET search_path='' AS $$
DECLARE target record; blocked boolean; blockers text[]:='{}'; category text;
  addresses jsonb:=to_jsonb(studio.studio_knowledge_subject_bin_ids(p_archive));
BEGIN
  IF EXISTS (
    SELECT FROM studio.studio_knowledge_website_pages p
    JOIN studio.studio_knowledge_website_versions v ON v.page_id=p.page_id AND v.active
    WHERE (p.location_id,p.subject_id)=(p_location,p_subject)
  ) THEN blockers:=array_append(blockers,'publication'); END IF;
  IF EXISTS (
    SELECT FROM studio.studio_knowledge_coding_grants
    WHERE (location_id,subject_id)=(p_location,p_subject) AND revoked_at IS NULL AND expires_at>statement_timestamp()
  ) THEN blockers:=array_append(blockers,'grant'); END IF;
  IF EXISTS (
    SELECT FROM studio.studio_knowledge_watches w
    WHERE (w.location_id,w.subject_id)=(p_location,p_subject) AND w.target#>>'{_watch,token}' IS NOT NULL
      AND (w.target#>>'{_watch,leaseUntil}')::timestamptz>statement_timestamp()
  ) THEN blockers:=array_append(blockers,'collection'); END IF;

  IF EXISTS (SELECT FROM jsonb_populate_recordset(NULL::studio.studio_knowledge_media_links,
      p_archive->'studio.studio_knowledge_media_links') l WHERE NOT studio.studio_subject_frame_valid(l)) THEN
    blockers:=array_append(blockers,'files');
  END IF;
  IF EXISTS (SELECT FROM studio.studio_knowledge_extraction_findings f
    JOIN jsonb_populate_recordset(NULL::studio.studio_idea_reviews,p_archive->'studio.studio_idea_reviews') r
      ON (f.location_id,f.review_id)=(r.location_id,r.id)
    WHERE f.location_id=p_location AND NOT addresses ? (f.insight_id::text)) THEN
    blockers:=array_append(blockers,'external');
  END IF;
  IF EXISTS (SELECT FROM jsonb_array_elements(p_archive->'studio.studio_knowledge_takeaway_links') link
    WHERE NOT addresses ? (link->>'to_id')) THEN blockers:=array_append(blockers,'dependencies'); END IF;
  IF EXISTS (SELECT FROM jsonb_array_elements(p_archive->'studio.studio_knowledge_statement_links') link
    WHERE NOT addresses ? (link->>'to_id')) THEN blockers:=array_append(blockers,'dependencies'); END IF;
  IF EXISTS (SELECT FROM studio.studio_knowledge_subject_bin b WHERE b.location_id=p_location AND b.subject_id<>p_subject
    AND studio.studio_knowledge_subject_mentions(b.archive,addresses)) THEN
    blockers:=array_append(blockers,'dependencies');
  END IF;
  FOR target IN
    SELECT cls.oid::regclass AS relation, cls.relname, EXISTS (
      SELECT FROM pg_attribute a WHERE a.attrelid=cls.oid AND a.attname='location_id' AND a.attnum>0 AND NOT a.attisdropped
    ) AS has_location,
    (SELECT string_agg(format('EXISTS (SELECT FROM jsonb_populate_recordset(NULL::%s,$2->%L) owner_row WHERE %s)',
      f.confrelid::regclass,f.confrelid::regclass,
      (SELECT string_agg(format('r.%I=owner_row.%I',child.attname,parent.attname),' AND ')
       FROM unnest(f.conkey,f.confkey) AS k(child_att,parent_att)
       JOIN pg_attribute child ON child.attrelid=f.conrelid AND child.attnum=k.child_att
       JOIN pg_attribute parent ON parent.attrelid=f.confrelid AND parent.attnum=k.parent_att)),' OR ')
     FROM pg_constraint f WHERE f.contype='f' AND f.conrelid=cls.oid
       AND f.confrelid IN (SELECT relation FROM studio.studio_knowledge_subject_bin_relations())) AS foreign_match
    FROM pg_class cls JOIN pg_namespace n ON n.oid=cls.relnamespace
    WHERE cls.relkind IN ('r','p') AND NOT cls.relispartition AND (
      (n.nspname='studio' AND (cls.relname LIKE 'studio_knowledge_%' OR cls.relname IN
        ('studio_jobs','studio_records','studio_agent_turns','studio_idea_reviews','studio_uploads','studio_media_objects','studio_legacy_files','studio_schedules')))
      OR cls.oid IN (SELECT f.conrelid FROM pg_constraint f WHERE f.contype='f'
        AND f.confrelid IN (SELECT relation FROM studio.studio_knowledge_subject_bin_relations()))
    )
      AND cls.relname NOT IN ('studio_knowledge_subject_bin','studio_knowledge_subject_bin_objects','studio_knowledge_subject_bin_addresses','studio_knowledge_subject_transfer',
        'studio_knowledge_website_pages','studio_knowledge_website_versions','studio_knowledge_website_previews','studio_knowledge_run_usage')
  LOOP
    -- Avoid reporting the proposed owned rows themselves as dependencies. This
    -- still checks another subject's watch, binding or setting that points in.
    -- Structured references are local. A single-column FK can point here
    -- from a row in another Location, so test FKs independently.
    EXECUTE format('SELECT %s%s',
      CASE WHEN target.has_location THEN format(
        'EXISTS (SELECT FROM %1$s r WHERE r.location_id=$1
          AND studio.studio_knowledge_subject_mentions(to_jsonb(r),$3)
          AND NOT coalesce(($2->%2$L) @> jsonb_build_array(to_jsonb(r)),false))',
        target.relation,target.relation) ELSE 'false' END,
      CASE WHEN target.foreign_match IS NULL THEN '' ELSE format(
        ' OR EXISTS (SELECT FROM %1$s r WHERE (%2$s)
          AND NOT coalesce(($2->%3$L) @> jsonb_build_array(to_jsonb(r)),false))',
        target.relation,target.foreign_match,target.relation) END)
      INTO blocked USING p_location,p_archive,addresses;
    IF NOT blocked THEN CONTINUE; END IF;
    category:=CASE
      WHEN target.relname IN ('studio_knowledge_statements','studio_knowledge_insights','studio_knowledge_structure_history',
        'studio_knowledge_embedding_passages','studio_knowledge_lexical_heads') THEN 'history'
      WHEN target.relname IN ('studio_knowledge_answer_turns','studio_knowledge_chats','studio_knowledge_paste_submissions',
        'studio_knowledge_excerpts','studio_knowledge_changes','studio_knowledge_updates') THEN 'material'
      WHEN target.relname='studio_jobs' THEN 'jobs'
      WHEN target.relname IN ('studio_records','studio_agent_turns','studio_idea_reviews','studio_uploads','studio_media_objects',
        'studio_legacy_files','studio_schedules') THEN 'external'
      ELSE 'dependencies'
    END;
    IF NOT category=ANY(blockers) THEN blockers:=array_append(blockers,category); END IF;
  END LOOP;
  RETURN ARRAY(SELECT DISTINCT value FROM unnest(blockers) value ORDER BY value);
END $$;

-- Keep shared metadata attached while the subject's frame link is outside the live tables.
ALTER TABLE studio.studio_knowledge_subject_bin_objects
  ADD COLUMN shared_media_id uuid,
  ADD FOREIGN KEY (shared_media_id,location_id) REFERENCES studio.studio_media_objects(id,location_id);
CREATE INDEX studio_subject_bin_objects_shared_media
  ON studio.studio_knowledge_subject_bin_objects(shared_media_id,location_id) WHERE shared_media_id IS NOT NULL;
CREATE INDEX studio_subject_bin_objects_key
  ON studio.studio_knowledge_subject_bin_objects(object_key,bucket) WHERE object_key IS NOT NULL;

CREATE FUNCTION studio.studio_subject_bin_object_reserved(p_bucket text,p_key text)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT EXISTS (SELECT FROM studio.studio_knowledge_subject_bin_objects
    WHERE digest=studio.studio_erasure_object_digest(p_bucket,p_key))
  OR (p_bucket IS NULL AND EXISTS (SELECT FROM studio.studio_knowledge_subject_bin_objects WHERE object_key=p_key))
$$;

-- Reuse the physical-reference lock across all registered media writers.
DO $migration$
DECLARE definition text; revised text;
BEGIN
  definition:=pg_get_functiondef('studio.studio_lock_erasure_object_reference()'::regprocedure);
  revised:=replace(definition,'  IF studio.studio_knowledge_erasure_fenced(NEW.location_id,','  IF studio.studio_subject_bin_object_reserved(NEW.bucket_id,NEW.object_key)
    OR studio.studio_knowledge_erasure_fenced(NEW.location_id,');
  IF revised=definition THEN RAISE EXCEPTION 'Missing media reference fence'; END IF;
  EXECUTE revised;

  definition:=pg_get_functiondef('studio.studio_bin_plan_item(text,text,uuid)'::regprocedure);
  revised:=replace(definition,'from exclusive;','from exclusive where not studio.studio_subject_bin_object_reserved(b,k);');
  IF revised=definition THEN RAISE EXCEPTION 'Missing Studio Bin media plan'; END IF;
  EXECUTE revised;
END $migration$;

-- Independently saved Library originals can expire while a subject is in the Bin.
-- Keep the sealed quote and restriction. Recreate only the retired binding and excerpt address.
CREATE FUNCTION studio.studio_subject_bin_restore_archive(p_location text,p_archive jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE missing jsonb; removed_at timestamptz:=clock_timestamp(); archived jsonb:=p_archive; rows jsonb;
BEGIN
  WITH bindings AS (
    SELECT b.id,b.visibility,coalesce(b.library_record_id,b.original_library_id) AS original
    FROM jsonb_populate_recordset(NULL::studio.studio_knowledge_subject_sources,
      p_archive->'studio.studio_knowledge_subject_sources') b
    UNION
    SELECT b.id,b.visibility,coalesce(b.library_record_id,b.original_library_id)
    FROM studio.studio_knowledge_subject_sources b
    WHERE b.location_id=p_location AND b.id IN (
      SELECT (x->>'source_id')::uuid FROM jsonb_array_elements(p_archive->'studio.studio_knowledge_excerpts') x)
  )
  SELECT coalesce(jsonb_object_agg(b.id, b.visibility='restricted' OR coalesce(l.restricted,false)
    OR coalesce(r.payload->>'visibility' IN ('restricted','private'),false)),'{}') INTO missing
  FROM bindings b
  LEFT JOIN studio.studio_records r ON (r.location_id,r.id)=(p_location,b.original)
  LEFT JOIN studio.studio_knowledge_removed_library l ON (l.location_id,l.record_id)=(p_location,b.original)
  WHERE b.original IS NOT NULL AND (r.id IS NULL OR r.bin_purge_started OR l.record_id IS NOT NULL);
  IF missing='{}' THEN RETURN archived; END IF;

  SELECT coalesce(jsonb_agg(CASE WHEN missing ? (s->>'id')
    THEN s||jsonb_build_object('original_library_id',coalesce(s->>'original_library_id',s->>'library_record_id'),
      'library_record_id',NULL,'enabled',false,'resume_enabled',false,'cursor',NULL,
      'retired_at',coalesce((s->>'retired_at')::timestamptz,removed_at),'visibility',CASE WHEN (missing->>(s->>'id'))::boolean THEN 'restricted' ELSE s->>'visibility' END)
    ELSE s END ORDER BY s),'[]') INTO rows
  FROM jsonb_array_elements(p_archive->'studio.studio_knowledge_subject_sources') s;
  archived:=jsonb_set(archived,ARRAY['studio.studio_knowledge_subject_sources'],rows);

  SELECT coalesce(jsonb_agg(a||CASE WHEN missing ? (a->>'source_binding_id')
    THEN jsonb_build_object('removed_at',coalesce((a->>'removed_at')::timestamptz,removed_at),
      'restricted',(a->>'restricted')::boolean OR (missing->>(a->>'source_binding_id'))::boolean)
    ELSE '{}'::jsonb END ORDER BY a),'[]') INTO rows
  FROM jsonb_array_elements(p_archive->'studio.studio_knowledge_excerpt_addresses') a;
  archived:=jsonb_set(archived,ARRAY['studio.studio_knowledge_excerpt_addresses'],rows);

  SELECT coalesce(jsonb_agg(x ORDER BY x),'[]') INTO rows
  FROM jsonb_array_elements(p_archive->'studio.studio_knowledge_excerpts') x
  WHERE NOT missing ? (x->>'source_id');
  RETURN jsonb_set(archived,ARRAY['studio.studio_knowledge_excerpts'],rows);
END $$;

-- Generated columns are empty in BEFORE INSERT. The writer barrier checks the
-- exact persisted fields it receives, while AFTER triggers use the full row.
CREATE OR REPLACE FUNCTION studio.studio_permit_knowledge_subject_transfer(p_archive jsonb,p_operation text)
RETURNS void LANGUAGE sql SET search_path='' AS $$
  INSERT INTO studio.studio_knowledge_subject_transfer(transaction_id,relation,operation,row_digest)
  SELECT pg_current_xact_id(),split_part(section.key,'.',2)::name,p_operation,
    sha256(convert_to(permit.row_value::text,'UTF8'))
  FROM jsonb_each(p_archive) section CROSS JOIN LATERAL jsonb_array_elements(section.value) archived(row_value)
  CROSS JOIN LATERAL (
    SELECT archived.row_value
    UNION
    SELECT archived.row_value-'statement_search'
    WHERE section.key='studio.studio_knowledge_insights' AND p_operation='INSERT'
  ) permit
$$;

DO $migration$
DECLARE target regprocedure; definition text; revised text;
BEGIN
  FOREACH target IN ARRAY ARRAY[
    'studio.studio_knowledge_evidence_excerpt()','studio.studio_validate_outline_knowledge_intake()',
    'studio.studio_stamp_code_evidence()','studio.studio_label_outline_citation()',
    'studio.studio_track_reading_level_source()'
  ]::regprocedure[] LOOP
    definition:=pg_get_functiondef(target);
    revised:=regexp_replace(definition,'\mBEGIN\M',$body$BEGIN
  IF TG_OP='INSERT' AND studio.studio_knowledge_subject_transfer_allowed(TG_TABLE_NAME::name,'INSERT',to_jsonb(NEW)) THEN
    RETURN NEW;
  END IF;$body$,'i');
    IF revised=definition THEN RAISE EXCEPTION 'Missing checked restore guard: %',target; END IF;
    EXECUTE revised;
    EXECUTE format('ALTER FUNCTION %s SECURITY DEFINER',target);
  END LOOP;

  definition:=pg_get_functiondef('studio.studio_knowledge_legacy_writer_barrier()'::regprocedure);
  revised:=replace(definition,'BEGIN',$body$BEGIN
  IF TG_OP='INSERT' AND studio.studio_knowledge_subject_transfer_allowed(TG_TABLE_NAME::name,'INSERT',
    CASE WHEN TG_TABLE_NAME='studio_knowledge_insights' THEN to_jsonb(NEW)-'statement_search' ELSE to_jsonb(NEW) END) THEN
    RETURN NEW;
  END IF;$body$);
  IF revised=definition THEN RAISE EXCEPTION 'Missing checked legacy writer barrier'; END IF;
  EXECUTE revised;

  definition:=pg_get_functiondef('studio.studio_knowledge_insight_stale()'::regprocedure);
  revised:=replace(definition,'BEGIN',$body$BEGIN
  IF TG_OP='INSERT' AND studio.studio_knowledge_subject_transfer_allowed(TG_TABLE_NAME::name,'INSERT',to_jsonb(NEW)) THEN
    RETURN NULL;
  END IF;$body$);
  IF revised=definition THEN RAISE EXCEPTION 'Missing checked legacy summary guard'; END IF;
  EXECUTE revised;

  definition:=pg_get_functiondef('studio.studio_keep_knowledge_source_identity()'::regprocedure);
  revised:=replace(definition,'  IF TG_TABLE_NAME=''studio_knowledge_subject_sources'' THEN',
    '  IF TG_TABLE_NAME=''studio_knowledge_subject_sources'' AND TG_OP=''INSERT''
    AND studio.studio_knowledge_subject_transfer_allowed(TG_TABLE_NAME::name,''INSERT'',to_jsonb(NEW)) THEN
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME=''studio_knowledge_subject_sources'' THEN');
  IF revised=definition THEN RAISE EXCEPTION 'Missing checked source identity guard'; END IF;
  EXECUTE revised;
  ALTER FUNCTION studio.studio_keep_knowledge_source_identity() SECURITY DEFINER;
END $migration$;


CREATE OR REPLACE FUNCTION studio.studio_knowledge_subject_bin_preview(
  p_location text,p_app text,p_user text,p_subject uuid,p_action text
) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE root studio.studio_knowledge_topics; saved studio.studio_knowledge_subject_bin;
  archive jsonb; counts jsonb; blockers text[]:='{}'; state jsonb; title text;
  preserved_library integer; cancelled_previews integer:=0; unverified_files integer:=0;
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('bin','forever','bin_forever') THEN
    RAISE EXCEPTION 'Invalid subject action' USING ERRCODE='22023';
  END IF;
  IF p_action='bin_forever' THEN
    SELECT * INTO saved FROM studio.studio_knowledge_subject_bin WHERE (location_id,subject_id)=(p_location,p_subject);
    IF NOT FOUND THEN RETURN NULL; END IF;
    title:=saved.name;
    archive:=saved.archive;
    state:=jsonb_build_array(saved.deleted_at,saved.purge_started);
  ELSE
    SELECT * INTO root FROM studio.studio_knowledge_topics
      WHERE (location_id,id,subject_id)=(p_location,p_subject,p_subject);
    IF NOT FOUND THEN RETURN NULL; END IF;
    title:=root.payload->>'name';
    archive:=studio.studio_knowledge_subject_bin_archive(p_location,p_subject);
    blockers:=studio.studio_knowledge_subject_bin_blockers(p_location,p_subject,archive);
    IF 'files'=ANY(blockers) THEN
      SELECT count(*) INTO unverified_files FROM jsonb_populate_recordset(NULL::studio.studio_knowledge_media_links,
        archive->'studio.studio_knowledge_media_links') l WHERE NOT studio.studio_subject_frame_valid(l);
    END IF;
    SELECT jsonb_build_array(xmin::text,ctid::text) INTO state FROM studio.studio_knowledge_topics
      WHERE (location_id,id,subject_id)=(p_location,p_subject,p_subject);
    SELECT count(*) INTO cancelled_previews FROM studio.studio_knowledge_website_previews
      WHERE (location_id,subject_id)=(p_location,p_subject);
  END IF;
  SELECT count(*) INTO preserved_library FROM studio.studio_records r WHERE r.location_id=p_location AND r.id IN (
    SELECT (origin->>'library_record_id')::uuid
    FROM jsonb_array_elements(archive->'studio.studio_knowledge_subject_sources') origin
  );
  counts:=studio.studio_knowledge_subject_bin_counts(archive)
    - ARRAY['originals','originalSections','chatDecisions','workHistory','historyRows'];
  counts:=counts||jsonb_build_object('sharedFiles',(counts->>'attachments')::integer-(counts->>'files')::integer-unverified_files);
  counts:=counts||jsonb_build_object(
    'chats',(SELECT count(*) FROM jsonb_array_elements(archive->'studio.studio_knowledge_answer_turns') row_value
      WHERE (row_value->>'app',row_value->>'actor')=(p_app,p_user)),
    'pastes',(SELECT count(*) FROM jsonb_array_elements(archive->'studio.studio_knowledge_paste_submissions') row_value
      WHERE (row_value->>'actor_app',row_value->>'actor_clerk_user_id')=(p_app,p_user)));
  RETURN jsonb_build_object('name',title,'counts',counts,
    'blockers',blockers,'preservedLibrary',preserved_library,'cancelledPreviews',cancelled_previews,
    'stamp',encode(sha256(convert_to(jsonb_build_array(p_location,p_app,p_user,p_subject,p_action,state,
      archive,blockers,preserved_library,cancelled_previews)::text,'UTF8')),'hex'));
END $$;

CREATE OR REPLACE FUNCTION studio.studio_preview_knowledge_subject_bin(
  p_location text,p_app text,p_user text,p_subject uuid,p_action text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
  PERFORM studio.studio_lock_knowledge_website(p_location);
  RETURN studio.studio_knowledge_subject_bin_preview(p_location,p_app,p_user,p_subject,p_action);
END $$;

CREATE FUNCTION studio.studio_subject_bin_finish(p_location text,p_subject uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM FROM studio.studio_knowledge_subject_bin
    WHERE (location_id,subject_id)=(p_location,p_subject) AND purge_started FOR UPDATE;
  IF NOT FOUND OR EXISTS (SELECT FROM studio.studio_knowledge_subject_bin_objects
    WHERE (location_id,subject_id)=(p_location,p_subject) AND object_key IS NOT NULL AND delete_bytes AND NOT acknowledged)
  THEN RETURN false; END IF;
  DELETE FROM studio.studio_knowledge_subject_bin_objects
    WHERE (location_id,subject_id)=(p_location,p_subject) AND object_key IS NOT NULL AND NOT delete_bytes;
  UPDATE studio.studio_knowledge_subject_bin_objects SET object_key=NULL
    WHERE (location_id,subject_id)=(p_location,p_subject) AND object_key IS NOT NULL;
  DELETE FROM studio.studio_knowledge_subject_bin WHERE (location_id,subject_id)=(p_location,p_subject);
  RETURN true;
END $$;

CREATE FUNCTION studio.studio_subject_bin_claim(p_location text,p_subject uuid,p_bucket text)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE object_row studio.studio_knowledge_subject_bin_objects; objects jsonb;
BEGIN
  PERFORM FROM studio.studio_knowledge_subject_bin WHERE (location_id,subject_id)=(p_location,p_subject) FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  FOR object_row IN SELECT * FROM studio.studio_knowledge_subject_bin_objects
    WHERE (location_id,subject_id)=(p_location,p_subject) AND object_key IS NOT NULL AND delete_bytes ORDER BY object_key LOOP
    IF p_bucket IS DISTINCT FROM object_row.bucket THEN
      RAISE EXCEPTION 'Storage bucket does not match the subject attachment' USING ERRCODE='BN004';
    END IF;
    IF NOT pg_try_advisory_xact_lock(hashtextextended('studio-erasure-object:'||object_row.object_key,0)) THEN
      RAISE EXCEPTION 'Subject attachment has concurrent writes' USING ERRCODE='55P03';
    END IF;
    IF studio.studio_erasure_object_is_referenced(object_row.bucket,object_row.object_key) THEN
      RAISE EXCEPTION 'A registered reference still uses this subject attachment' USING ERRCODE='BN005';
    END IF;
  END LOOP;
  UPDATE studio.studio_knowledge_subject_bin SET purge_started=true WHERE (location_id,subject_id)=(p_location,p_subject);
  SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('bucket',bucket,'key',object_key,
    'legacyPrefix',CASE WHEN split_part(object_key,'/',1)<>p_location THEN split_part(object_key,'/',1) END))
    ORDER BY object_key),'[]') INTO objects
  FROM studio.studio_knowledge_subject_bin_objects WHERE (location_id,subject_id)=(p_location,p_subject)
    AND object_key IS NOT NULL AND delete_bytes AND NOT acknowledged;
  RETURN jsonb_build_object('kind','knowledge_subject','locationId',p_location,'id',p_subject,'jobs','[]'::jsonb,'objects',objects);
END $$;

-- Use the primary key to visit only archived rows. Exact row digests still guard sealed transfers.
CREATE FUNCTION studio.studio_subject_bin_pk_match(p_relation regclass)
RETURNS text LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT coalesce(string_agg(format('r.%1$I=archived.%1$I',a.attname),' AND ' ORDER BY k.ordinality), 'to_jsonb(r)=to_jsonb(archived)')
  FROM pg_index i CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum,ordinality)
  JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
  WHERE i.indrelid=p_relation AND i.indisprimary
$$;

DROP FUNCTION studio.studio_change_knowledge_subject_bin(text,text,text,uuid,text,text);

CREATE FUNCTION studio.studio_change_knowledge_subject_bin(
  p_location text,p_app text,p_user text,p_subject uuid,p_action text,p_stamp text,p_bucket text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE preview jsonb; archive jsonb; item record; removed integer; retained_jobs integer; frame record; plan jsonb;
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
  PERFORM studio.studio_lock_knowledge_website(p_location);
  IF p_action='bin_forever' THEN
    PERFORM FROM studio.studio_knowledge_subject_bin WHERE (location_id,subject_id)=(p_location,p_subject) FOR UPDATE;
  ELSE
    archive:=studio.studio_knowledge_subject_bin_archive(p_location,p_subject);
    FOR frame IN SELECT l.object_key FROM jsonb_populate_recordset(NULL::studio.studio_knowledge_media_links,
      archive->'studio.studio_knowledge_media_links') l ORDER BY l.object_key LOOP
      IF NOT pg_try_advisory_xact_lock(hashtextextended('studio-erasure-object:'||frame.object_key,0)) THEN
        RAISE EXCEPTION 'Subject attachment has concurrent writes' USING ERRCODE='55P03';
      END IF;
    END LOOP;
    -- The object locks now fence writers in other Locations as well.
    archive:=studio.studio_knowledge_subject_bin_archive(p_location,p_subject);
    -- Hold every inbound FK target while checking the impact. This also covers
    -- tables that are outside the Knowledge writer lock.
    FOR item IN SELECT * FROM studio.studio_knowledge_subject_bin_relations() ORDER BY restore_order LOOP
      IF jsonb_array_length(archive->item.relation::text)=0 THEN CONTINUE; END IF;
      EXECUTE format('SELECT 1 FROM %1$s r JOIN jsonb_populate_recordset(NULL::%1$s,$1) archived ON %2$s
        WHERE r.location_id=$2 FOR UPDATE OF r NOWAIT',item.relation,studio.studio_subject_bin_pk_match(item.relation))
        USING archive->item.relation::text,p_location;
    END LOOP;
  END IF;
  preview:=studio.studio_knowledge_subject_bin_preview(p_location,p_app,p_user,p_subject,p_action);
  IF preview IS NULL THEN RETURN '{"outcome":"unavailable"}'; END IF;
  IF preview->>'stamp' IS DISTINCT FROM p_stamp THEN RETURN jsonb_build_object('outcome','stale','preview',preview); END IF;
  IF jsonb_array_length(preview->'blockers')>0 THEN RETURN jsonb_build_object('outcome','blocked','preview',preview); END IF;
  IF p_action='bin_forever' THEN
    plan:=studio.studio_subject_bin_claim(p_location,p_subject,p_bucket);
    IF studio.studio_subject_bin_finish(p_location,p_subject) THEN RETURN '{"outcome":"ok"}'; END IF;
    RETURN jsonb_build_object('outcome','purge','plan',plan);
  END IF;

  INSERT INTO studio.studio_knowledge_subject_bin(location_id,subject_id,name,archive)
    VALUES (p_location,p_subject,preview->>'name',archive);
  INSERT INTO studio.studio_knowledge_subject_bin_objects(digest,location_id,subject_id,bucket,object_key,delete_bytes,shared_media_id)
    SELECT studio.studio_erasure_object_digest(l.bucket_id,l.object_key),p_location,p_subject,l.bucket_id,l.object_key,
      owned.id IS NOT NULL,CASE WHEN owned.id IS NULL THEN l.media_object_id END
    FROM jsonb_populate_recordset(NULL::studio.studio_knowledge_media_links,archive->'studio.studio_knowledge_media_links') l
    LEFT JOIN jsonb_populate_recordset(NULL::studio.studio_media_objects,archive->'studio.studio_media_objects') owned
      ON (owned.location_id,owned.id)=(l.location_id,l.media_object_id);
  DELETE FROM studio.studio_knowledge_website_previews WHERE (location_id,subject_id)=(p_location,p_subject);
  PERFORM studio.studio_permit_knowledge_subject_transfer(archive,'DELETE');
  FOR item IN SELECT * FROM studio.studio_knowledge_subject_bin_relations() ORDER BY restore_order DESC LOOP
    IF jsonb_array_length(archive->item.relation::text)=0 THEN CONTINUE; END IF;
    retained_jobs:=0;
    IF item.relation='studio.studio_jobs'::regclass THEN
      -- Keep the job keys and accounting rows. Remove their operational data
      -- and suppress the retained job rows in the Studio job list.
      UPDATE studio.studio_jobs j SET knowledge_subject_binned=true, idempotency_key=NULL,
        payload='{}',result=NULL,last_error_code=NULL,last_error_message=NULL,route=NULL,
        status=CASE WHEN j.status='queued' THEN 'cancelled' ELSE j.status END,
        finished_at=coalesce(j.finished_at,clock_timestamp())
      WHERE j.location_id=p_location AND (archive->item.relation::text) @> jsonb_build_array(to_jsonb(j))
        AND EXISTS (SELECT FROM studio.studio_knowledge_run_usage u WHERE (u.location_id,u.job_id)=(j.location_id,j.id));
      GET DIAGNOSTICS retained_jobs=ROW_COUNT;
    END IF;
    EXECUTE format('DELETE FROM %1$s r USING jsonb_populate_recordset(NULL::%1$s,$1) archived
      WHERE r.location_id=$2 AND %2$s%3$s',item.relation,studio.studio_subject_bin_pk_match(item.relation),
      CASE WHEN item.relation='studio.studio_jobs'::regclass THEN ' AND NOT r.knowledge_subject_binned' ELSE '' END)
      USING archive->item.relation::text,p_location;
    GET DIAGNOSTICS removed=ROW_COUNT;
    IF removed+retained_jobs<>jsonb_array_length(archive->item.relation::text) THEN
      RAISE EXCEPTION 'Subject contents changed' USING ERRCODE='40001';
    END IF;
  END LOOP;
  INSERT INTO studio.studio_knowledge_subject_bin_addresses(location_id,address,subject_id)
    SELECT p_location,address,p_subject FROM unnest(studio.studio_knowledge_subject_bin_ids(archive)) address;
  DELETE FROM studio.studio_knowledge_subject_transfer WHERE transaction_id=pg_current_xact_id();
  IF p_action='forever' THEN
    plan:=studio.studio_subject_bin_claim(p_location,p_subject,p_bucket);
    IF NOT studio.studio_subject_bin_finish(p_location,p_subject) THEN
      RETURN jsonb_build_object('outcome','purge','plan',plan);
    END IF;
  END IF;
  RETURN '{"outcome":"ok"}';
END $$;

CREATE OR REPLACE FUNCTION studio.studio_restore_knowledge_subject_bin(p_location text,p_app text,p_user text,p_subject uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE saved studio.studio_knowledge_subject_bin; item record; rows jsonb; columns text;
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
  PERFORM studio.studio_lock_knowledge_website(p_location);
  SELECT * INTO saved FROM studio.studio_knowledge_subject_bin
    WHERE (location_id,subject_id)=(p_location,p_subject) FOR UPDATE;
  IF NOT FOUND OR saved.purge_started OR saved.deleted_at<=clock_timestamp()-interval '720 hours' THEN RETURN false; END IF;

  IF EXISTS (SELECT FROM studio.studio_knowledge_erasure_requests e
    WHERE e.location_id=p_location AND studio.studio_knowledge_subject_mentions(saved.archive,jsonb_build_array(e.original_id))) THEN
    RAISE EXCEPTION 'Privacy erasure blocks restore' USING ERRCODE='KW010';
  END IF;

  -- Release only this archive's reservations, while holding the existing object write locks.
  IF EXISTS (SELECT FROM studio.studio_knowledge_subject_bin_objects o
    WHERE (o.location_id,o.subject_id)=(p_location,p_subject) AND o.object_key IS NOT NULL
      AND NOT pg_try_advisory_xact_lock(hashtextextended('studio-erasure-object:'||o.object_key,0))) THEN
    RAISE EXCEPTION 'Subject attachment has concurrent writes' USING ERRCODE='55P03';
  END IF;
  DELETE FROM studio.studio_knowledge_subject_bin_objects
    WHERE (location_id,subject_id)=(p_location,p_subject) AND object_key IS NOT NULL;
  saved.archive:=studio.studio_subject_bin_restore_archive(p_location,saved.archive);
  PERFORM studio.studio_permit_knowledge_subject_transfer(saved.archive,'INSERT');
  DELETE FROM studio.studio_knowledge_subject_bin_addresses WHERE (location_id,subject_id)=(p_location,p_subject);
  FOR item IN SELECT * FROM studio.studio_knowledge_subject_bin_relations() ORDER BY restore_order LOOP
    rows:=saved.archive->item.relation::text;
    IF item.impact_key='sources' THEN
      -- Watch insertion creates a fresh mirror. Replace it with the original
      -- address and metadata from the archive before anything can observe it.
      DELETE FROM studio.studio_knowledge_subject_sources
        WHERE (location_id,subject_id)=(p_location,p_subject) AND watch_id IS NOT NULL;
    END IF;
    IF rows IS NULL OR jsonb_array_length(rows)=0 OR item.relation IN ('studio.studio_knowledge_lexical_heads'::regclass,
      'studio.studio_knowledge_embedding_deltas'::regclass) THEN CONTINUE; END IF;
    IF item.relation='studio.studio_jobs'::regclass THEN
      UPDATE studio.studio_jobs j SET knowledge_subject_binned=false,
        idempotency_key=original.idempotency_key,payload=original.payload,result=original.result,
        last_error_code=original.last_error_code,last_error_message=original.last_error_message,route=original.route
      FROM jsonb_populate_recordset(NULL::studio.studio_jobs,rows) original
      WHERE (j.location_id,j.id)=(p_location,original.id) AND j.knowledge_subject_binned;
      SELECT coalesce(jsonb_agg(CASE WHEN row_value->>'status'='queued' THEN
        row_value||jsonb_build_object('status','cancelled','finished_at',clock_timestamp()) ELSE row_value END),'[]')
        INTO rows FROM jsonb_array_elements(rows) row_value
      WHERE NOT EXISTS (SELECT FROM studio.studio_jobs j WHERE (j.location_id,j.id)=(p_location,(row_value->>'id')::uuid));
    ELSIF item.impact_key='topics' THEN
      SELECT jsonb_agg(row_value||jsonb_build_object('discovery_enabled',false) ORDER BY (row_value->>'depth')::int)
        INTO rows FROM jsonb_array_elements(rows) row_value;
    ELSIF item.impact_key='watches' THEN
      SELECT jsonb_agg(row_value||jsonb_build_object('enabled',false,'target',
        CASE WHEN row_value->'target' ? '_watch' THEN jsonb_set(row_value->'target','{_watch}',
          (row_value#>'{target,_watch}')-ARRAY['token','leaseUntil','deviceJobs','discoveryJob','quickTest'])
        ELSE row_value->'target' END))
        INTO rows FROM jsonb_array_elements(rows) row_value;
    ELSIF item.relation='studio.studio_knowledge_embedding_work'::regclass THEN
      SELECT jsonb_agg(CASE WHEN row_value->>'state'='leased' THEN
        row_value||jsonb_build_object('state','queued','lease_token',NULL,'lease_expires_at',NULL,'device_id',NULL)
        ELSE row_value END) INTO rows FROM jsonb_array_elements(rows) row_value;
    ELSIF item.impact_key='sources' THEN
      SELECT jsonb_agg(CASE WHEN row_value->>'watch_id' IS NOT NULL THEN
        row_value||jsonb_build_object('enabled',false,'resume_enabled',false) ELSE row_value END)
        INTO rows FROM jsonb_array_elements(rows) row_value;
    END IF;
    SELECT string_agg(quote_ident(attname),',' ORDER BY attnum) INTO columns
      FROM pg_attribute WHERE attrelid=item.relation AND attnum>0 AND NOT attisdropped AND attgenerated='';
    EXECUTE format('INSERT INTO %s (%s) OVERRIDING SYSTEM VALUE SELECT %s FROM jsonb_populate_recordset(NULL::%s,$1)',
      item.relation,columns,columns,item.relation) USING rows;
  END LOOP;
  DELETE FROM studio.studio_knowledge_subject_transfer WHERE transaction_id=pg_current_xact_id();
  DELETE FROM studio.studio_knowledge_subject_bin WHERE (location_id,subject_id)=(p_location,p_subject);
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_list_knowledge_subject_bin(p_location text,p_app text,p_user text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,false);
  IF NOT EXISTS (SELECT FROM studio.studio_location_members WHERE
    (location_id,location_app,clerk_user_id)=(p_location,p_app,p_user) AND role IN ('owner','admin')) THEN RETURN '[]'; END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('kind','knowledge_subject','id',subject_id,'name',name,
      'deletedAt',deleted_at,'purgeStarted',purge_started) ORDER BY deleted_at DESC)
    FROM studio.studio_knowledge_subject_bin WHERE location_id=p_location
  ),'[]');
END $$;

CREATE OR REPLACE FUNCTION studio.studio_expire_knowledge_subject_bin(p_cutoff timestamptz,p_limit integer)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE candidate record; expired integer:=0;
BEGIN
  FOR candidate IN SELECT b.location_id,b.subject_id FROM studio.studio_knowledge_subject_bin b
    WHERE b.deleted_at<=least(p_cutoff,clock_timestamp()-interval '720 hours')
      AND NOT EXISTS (SELECT FROM studio.studio_knowledge_subject_bin_objects o
        WHERE (o.location_id,o.subject_id)=(b.location_id,b.subject_id) AND o.object_key IS NOT NULL AND o.delete_bytes)
    ORDER BY b.deleted_at,b.location_id,b.subject_id LIMIT greatest(0,least(p_limit,50)) FOR UPDATE OF b SKIP LOCKED LOOP
    PERFORM studio.studio_subject_bin_claim(candidate.location_id,candidate.subject_id,NULL);
    IF studio.studio_subject_bin_finish(candidate.location_id,candidate.subject_id) THEN expired:=expired+1; END IF;
  END LOOP;
  RETURN expired;
END $$;

CREATE FUNCTION studio.studio_subject_bin_purge_candidates(p_cutoff timestamptz,p_limit integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('kind','knowledge_subject','locationId',location_id,'id',subject_id)),'[]')
  FROM (SELECT b.location_id,b.subject_id FROM studio.studio_knowledge_subject_bin b
    WHERE (b.purge_started OR b.deleted_at<=least(p_cutoff,statement_timestamp()-interval '720 hours'))
      AND EXISTS (SELECT FROM studio.studio_knowledge_subject_bin_objects o
        WHERE (o.location_id,o.subject_id)=(b.location_id,b.subject_id) AND o.object_key IS NOT NULL AND o.delete_bytes)
    ORDER BY b.deleted_at,b.location_id,b.subject_id LIMIT greatest(0,least(p_limit,50))) candidate
$$;

CREATE FUNCTION studio.studio_claim_expired_subject_bin(p_location text,p_subject uuid,p_cutoff timestamptz,p_bucket text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM FROM studio.studio_knowledge_subject_bin
  WHERE (location_id,subject_id)=(p_location,p_subject)
    AND (purge_started OR deleted_at<=least(p_cutoff,clock_timestamp()-interval '720 hours')) FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN studio.studio_subject_bin_claim(p_location,p_subject,p_bucket);
END $$;

CREATE FUNCTION studio.studio_ack_subject_bin_object(p_location text,p_subject uuid,p_bucket text,p_key text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM FROM studio.studio_knowledge_subject_bin
    WHERE (location_id,subject_id)=(p_location,p_subject) AND purge_started FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE studio.studio_knowledge_subject_bin_objects SET acknowledged=true
  WHERE (location_id,subject_id,bucket,object_key)=(p_location,p_subject,p_bucket,p_key)
    AND digest=studio.studio_erasure_object_digest(p_bucket,p_key) AND delete_bytes;
  RETURN FOUND;
END $$;

-- Privacy erasure has a separate durability and backup contract. Block a partial
-- erasure while that contract cannot account for this archive.
DO $migration$
DECLARE definition text; revised text;
BEGIN
  definition:=pg_get_functiondef('studio.studio_apply_knowledge_erasure(text,uuid,text,uuid,text,text)'::regprocedure);
  revised:=regexp_replace(definition,'\mBEGIN\M',$body$BEGIN
  IF EXISTS (SELECT FROM studio.studio_knowledge_subject_bin b
    WHERE b.location_id=p_location AND studio.studio_knowledge_subject_mentions(b.archive,jsonb_build_array(p_original))) THEN
    RAISE EXCEPTION 'A subject in the Bin still holds this original' USING ERRCODE='KW010';
  END IF;$body$,'i');
  IF revised=definition THEN RAISE EXCEPTION 'Missing privacy operation guard'; END IF;
  EXECUTE revised;
END $migration$;

REVOKE ALL ON FUNCTION studio.studio_subject_frame_shared(studio.studio_knowledge_media_links),
  studio.studio_subject_frame_valid(studio.studio_knowledge_media_links),
  studio.studio_subject_bin_object_reserved(text,text),studio.studio_subject_bin_restore_archive(text,jsonb),
  studio.studio_subject_bin_pk_match(regclass),studio.studio_subject_bin_claim(text,uuid,text),
  studio.studio_change_knowledge_subject_bin(text,text,text,uuid,text,text,text),
  studio.studio_subject_bin_purge_candidates(timestamptz,integer),
  studio.studio_claim_expired_subject_bin(text,uuid,timestamptz,text),
  studio.studio_ack_subject_bin_object(text,uuid,text,text),studio.studio_subject_bin_finish(text,uuid)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_change_knowledge_subject_bin(text,text,text,uuid,text,text,text),
  studio.studio_subject_bin_purge_candidates(timestamptz,integer),
  studio.studio_claim_expired_subject_bin(text,uuid,timestamptz,text),
  studio.studio_ack_subject_bin_object(text,uuid,text,text),studio.studio_subject_bin_finish(text,uuid)
  TO service_role;

CREATE FUNCTION studio.studio_guard_subject_bin_frame_reference()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE evidence_address uuid;
BEGIN
  IF TG_TABLE_NAME='studio_knowledge_media_links' THEN
    IF NEW.ref_kind<>'evidence' THEN RETURN NEW; END IF;
    evidence_address:=NEW.ref_id;
  ELSIF TG_TABLE_NAME='studio_knowledge_statement_evidence' THEN
    evidence_address:=NEW.evidence_id;
  ELSE
    evidence_address:=NEW.id;
  END IF;
  IF EXISTS (SELECT FROM studio.studio_knowledge_subject_bin_addresses a
    WHERE (a.location_id,a.address)=(NEW.location_id,evidence_address)) THEN
    RAISE EXCEPTION 'Knowledge evidence address unavailable' USING ERRCODE='P0002';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER studio_zz_guard_subject_bin_frame BEFORE INSERT OR UPDATE OF ref_kind,ref_id ON studio.studio_knowledge_media_links
  FOR EACH ROW EXECUTE FUNCTION studio.studio_guard_subject_bin_frame_reference();
CREATE TRIGGER studio_zz_guard_subject_bin_frame BEFORE INSERT OR UPDATE OF evidence_id ON studio.studio_knowledge_statement_evidence
  FOR EACH ROW EXECUTE FUNCTION studio.studio_guard_subject_bin_frame_reference();
CREATE TRIGGER studio_zz_guard_subject_bin_frame BEFORE INSERT OR UPDATE OF id ON studio.studio_knowledge_evidence
  FOR EACH ROW EXECUTE FUNCTION studio.studio_guard_subject_bin_frame_reference();
REVOKE ALL ON FUNCTION studio.studio_guard_subject_bin_frame_reference() FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION studio.studio_guard_knowledge_subject_bin_address()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NOT EXISTS (SELECT FROM studio.studio_knowledge_subject_bin_addresses WHERE location_id=NEW.location_id) THEN
    RETURN NEW;
  END IF;
  IF EXISTS (
    SELECT FROM jsonb_path_query(to_jsonb(NEW),'strict $.** ? (@.type() == "string")') AS value
    JOIN studio.studio_knowledge_subject_bin_addresses a
      ON (a.location_id,a.address)=(NEW.location_id,CASE
        WHEN (value#>>'{}') ~ '^(f:)?[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
        THEN right(value#>>'{}',36)::uuid END)
  ) THEN RAISE EXCEPTION 'Knowledge subject address unavailable' USING ERRCODE='P0002'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER studio_zz_guard_knowledge_subject_bin BEFORE INSERT OR UPDATE OF request ON studio.studio_knowledge_outlines
  FOR EACH ROW EXECUTE FUNCTION studio.studio_guard_knowledge_subject_bin_address();

CREATE TRIGGER studio_lock_knowledge_erasure_write BEFORE INSERT OR UPDATE OR DELETE ON studio.studio_agent_turns
  FOR EACH ROW EXECUTE FUNCTION studio.studio_lock_knowledge_erasure_write();
CREATE TRIGGER studio_zz_guard_knowledge_subject_bin BEFORE INSERT OR UPDATE OF evidence_choice,result ON studio.studio_agent_turns
  FOR EACH ROW EXECUTE FUNCTION studio.studio_guard_knowledge_subject_bin_address();
