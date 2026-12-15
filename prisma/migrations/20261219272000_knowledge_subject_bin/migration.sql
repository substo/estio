-- Keep recoverable subjects outside the live relations. This also covers readers that
-- open an object by ID, and jobs that query the topic tree without going through the UI.
CREATE TABLE studio.studio_knowledge_subject_bin (
  location_id text NOT NULL REFERENCES public."Location"(id) ON DELETE CASCADE,
  subject_id uuid NOT NULL,
  name text NOT NULL,
  deleted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  archive jsonb NOT NULL,
  PRIMARY KEY (location_id,subject_id)
);
CREATE INDEX studio_knowledge_subject_bin_expiry
  ON studio.studio_knowledge_subject_bin(deleted_at,location_id,subject_id);

-- Keep only addresses after purge so late requests cannot recreate a deleted subject.
CREATE TABLE studio.studio_knowledge_subject_bin_addresses (
  location_id text NOT NULL REFERENCES public."Location"(id) ON DELETE CASCADE,
  address uuid NOT NULL,
  subject_id uuid NOT NULL,
  PRIMARY KEY (location_id,address)
);
CREATE INDEX studio_knowledge_subject_bin_addresses_subject
  ON studio.studio_knowledge_subject_bin_addresses(location_id,subject_id);
ALTER TABLE studio.studio_knowledge_subject_bin ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio.studio_knowledge_subject_bin_addresses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON studio.studio_knowledge_subject_bin,studio.studio_knowledge_subject_bin_addresses
  FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE studio.studio_jobs ADD COLUMN knowledge_subject_binned boolean NOT NULL DEFAULT false;

-- Order is the restore order. A table must have reviewed ownership and restore
-- behavior before it is added here. Other dependencies block the command.
CREATE FUNCTION studio.studio_knowledge_subject_bin_relations()
RETURNS TABLE (restore_order integer, relation regclass, scope_column name, impact_key text, parent_relation text, parent_key text)
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  VALUES
    (1,'studio.studio_knowledge_topics'::regclass,'subject_id'::name,'topics',NULL,NULL),
    (2,'studio.studio_knowledge_watches'::regclass,'subject_id'::name,'watches',NULL,NULL),
    (3,'studio.studio_knowledge_subject_sources'::regclass,'subject_id'::name,'sources',NULL,NULL),
    (4,'studio.studio_knowledge_learning_modes'::regclass,'subject_id'::name,'settings',NULL,NULL),
    (5,'studio.studio_knowledge_triage_preferences'::regclass,'subject_id'::name,'settings',NULL,NULL),
    (6,'studio.studio_knowledge_coding_grants'::regclass,'subject_id'::name,'grants',NULL,NULL),
    (7,'studio.studio_knowledge_topic_names'::regclass,'topic_id'::name,'settings','studio.studio_knowledge_topics','id'),
    (8,'studio.studio_jobs'::regclass,'id'::name,'jobs',NULL,NULL),
    (9,'studio.studio_job_events'::regclass,'job_id'::name,'workHistory','studio.studio_jobs','id'),
    (10,'studio.studio_knowledge_stop_notices'::regclass,'job_id'::name,'workHistory','studio.studio_jobs','id'),
    (11,'studio.studio_knowledge_briefs'::regclass,'topic_id'::name,'summaries','studio.studio_knowledge_topics','id'),
    (12,'studio.studio_knowledge_synthesis_offers'::regclass,'topic_id'::name,'workHistory','studio.studio_knowledge_topics','id'),
    (13,'studio.studio_knowledge_excerpts'::regclass,'subject_id'::name,'excerpts',NULL,NULL),
    (14,'studio.studio_knowledge_excerpt_addresses'::regclass,'id'::name,'excerpts','studio.studio_knowledge_excerpts','id'),
    (15,'studio.studio_knowledge_paste_submissions'::regclass,'subject_id'::name,'pastes',NULL,NULL),
    (16,'studio.studio_knowledge_paste_versions'::regclass,'submission_id'::name,'originals','studio.studio_knowledge_paste_submissions','id'),
    (17,'studio.studio_knowledge_paste_units'::regclass,'version_id'::name,'originalSections','studio.studio_knowledge_paste_versions','id'),
    (18,'studio.studio_knowledge_paste_runs'::regclass,'version_id'::name,'workHistory','studio.studio_knowledge_paste_versions','id'),
    (19,'studio.studio_knowledge_paste_sections'::regclass,'version_id'::name,'workHistory','studio.studio_knowledge_paste_versions','id'),
    (20,'studio.studio_knowledge_statements'::regclass,'subject_id'::name,'statements',NULL,NULL),
    (21,'studio.studio_knowledge_statement_revisions'::regclass,'statement_id'::name,'revisions','studio.studio_knowledge_statements','id'),
    (22,'studio.studio_knowledge_statement_evidence'::regclass,'statement_id'::name,'citations','studio.studio_knowledge_statements','id'),
    (23,'studio.studio_knowledge_quote_anchors'::regclass,'statement_id'::name,'citationHistory','studio.studio_knowledge_statements','id'),
    (24,'studio.studio_knowledge_citation_snapshots'::regclass,'statement_id'::name,'citationHistory','studio.studio_knowledge_statements','id'),
    (25,'studio.studio_knowledge_lexical_heads'::regclass,'statement_id'::name,'indexRows','studio.studio_knowledge_statements','id'),
    (26,'studio.studio_knowledge_embedding_passages'::regclass,'statement_id'::name,'indexRows','studio.studio_knowledge_statements','id'),
    (27,'studio.studio_knowledge_embedding_vectors'::regclass,'statement_id'::name,'indexRows','studio.studio_knowledge_statements','id'),
    (28,'studio.studio_knowledge_embedding_work'::regclass,'statement_id'::name,'indexRows','studio.studio_knowledge_statements','id'),
    (29,'studio.studio_knowledge_embedding_deltas'::regclass,'statement_id'::name,'indexRows','studio.studio_knowledge_statements','id'),
    (30,'studio.studio_knowledge_changes'::regclass,'subject_id'::name,'changes',NULL,NULL),
    (31,'studio.studio_knowledge_change_effects'::regclass,'change_id'::name,'changeHistory','studio.studio_knowledge_changes','id'),
    (32,'studio.studio_knowledge_statement_entities'::regclass,'statement_id'::name,'changeHistory','studio.studio_knowledge_statements','id'),
    (33,'studio.studio_knowledge_statement_links'::regclass,'from_id'::name,'changeHistory','studio.studio_knowledge_statements','id'),
    (34,'studio.studio_knowledge_updates'::regclass,'subject_id'::name,'changes',NULL,NULL),
    (35,'studio.studio_knowledge_overview_stamps'::regclass,'topic_id'::name,'changeHistory','studio.studio_knowledge_topics','id'),
    (36,'studio.studio_knowledge_structure_history'::regclass,'subject_id'::name,'changeHistory',NULL,NULL),
    (37,'studio.studio_knowledge_answer_turns'::regclass,'subject_id'::name,'chats',NULL,NULL),
    (38,'studio.studio_knowledge_owner_decisions'::regclass,'turn_id'::name,'chatDecisions','studio.studio_knowledge_answer_turns','request_id'),
    (39,'studio.studio_knowledge_agent_intakes'::regclass,'job_id'::name,'workHistory','studio.studio_jobs','id'),
    (40,'studio.studio_knowledge_change_notices'::regclass,'subject_id'::name,'notices',NULL,NULL),
    (41,'studio.studio_knowledge_maintenance_runs'::regclass,'subject_id'::name,'workHistory',NULL,NULL),
    (42,'studio.studio_knowledge_maintenance_checks'::regclass,'statement_id'::name,'workHistory','studio.studio_knowledge_statements','id'),
    (43,'studio.studio_knowledge_setup_proposals'::regclass,'subject_id'::name,'settings',NULL,NULL),
    (44,'studio.studio_knowledge_source_suggestions'::regclass,'subject_id'::name,'discovery',NULL,NULL),
    (45,'studio.studio_knowledge_editorial_observations'::regclass,'subject_id'::name,'settings',NULL,NULL),
    (46,'studio.studio_knowledge_editorial_rules'::regclass,'subject_id'::name,'settings',NULL,NULL),
    (47,'studio.studio_knowledge_editorial_forgotten'::regclass,'subject_id'::name,'settings',NULL,NULL),
    (48,'studio.studio_knowledge_channel_items'::regclass,'watch_id'::name,'workHistory','studio.studio_knowledge_watches','id'),
    (49,'studio.studio_knowledge_code_commits'::regclass,'watch_id'::name,'workHistory','studio.studio_knowledge_watches','id'),
    (50,'studio.studio_conversation_exchange_heads'::regclass,'subject_id'::name,'workHistory',NULL,NULL),
    (51,'studio.studio_knowledge_commands'::regclass,'request_id'::name,'receipts',NULL,NULL)
$$;

-- Find exact UUID addresses inside structured data. It does not interpret prose
-- or paths as references.
CREATE FUNCTION studio.studio_knowledge_subject_mentions(p_data jsonb,p_addresses jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT EXISTS (
    SELECT FROM jsonb_path_query(p_data,'strict $.** ? (@.type() == "string")') AS value
    WHERE p_addresses ? (value #>> '{}')
  )
$$;

CREATE FUNCTION studio.studio_knowledge_subject_bin_counts(p_archive jsonb)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT coalesce(jsonb_object_agg(impact_key,total),'{}') FROM (
    SELECT impact_key,sum(jsonb_array_length(p_archive->relation::text))-CASE WHEN impact_key='topics' THEN 1 ELSE 0 END AS total
    FROM studio.studio_knowledge_subject_bin_relations() GROUP BY impact_key
  ) grouped
$$;

CREATE FUNCTION studio.studio_knowledge_subject_bin_archive(p_location text,p_subject uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE item record; ids uuid[]; owned_ids uuid[]; rows jsonb; archive jsonb:='{}'; configuration_ids jsonb; owned_addresses jsonb;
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
  FOR item IN SELECT * FROM studio.studio_knowledge_subject_bin_relations() ORDER BY restore_order LOOP
    IF item.parent_relation IS NOT NULL THEN
      SELECT array_agg((row_value->>item.parent_key)::uuid) INTO owned_ids
        FROM jsonb_array_elements(archive->item.parent_relation) row_value;
    ELSIF item.relation='studio.studio_jobs'::regclass THEN
      SELECT array_agg(j.id) INTO owned_ids FROM studio.studio_jobs j
      WHERE j.location_id=p_location AND left(j.kind,17)='studio.knowledge_' AND j.status IN ('queued','succeeded','failed','cancelled')
        AND (j.payload->>'subjectId'=p_subject::text OR j.payload->>'subjectId' IS NULL AND
          owned_addresses ?| ARRAY[j.payload->>'watchId',j.payload->>'pasteSubmissionId',j.payload->>'sourceId',j.payload->>'topicId'])
        AND NOT EXISTS (SELECT FROM studio.studio_ai_attempts a WHERE a.job_id=j.id);
    ELSIF item.relation='studio.studio_knowledge_commands'::regclass THEN
      SELECT array_agg(request_id) INTO owned_ids FROM studio.studio_knowledge_commands
      WHERE location_id=p_location AND insight_id IS NULL
        AND request->>'action' IN ('create_subject','create_topic','rename_subject','set_our_business','suggestion.weekly',
          'watch.create','watch.update','watch.enable','watch.disable','knowledge.ask','knowledge.answer')
        AND studio.studio_knowledge_subject_mentions(jsonb_build_array(request,result),configuration_ids);
    ELSE owned_ids:=ARRAY[p_subject];
    END IF;
    EXECUTE format('SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)),''[]'')
      FROM %s r WHERE r.location_id=$1 AND r.%I=ANY($2)%s',item.relation,item.scope_column,
      CASE WHEN item.relation='studio.studio_knowledge_answer_turns'::regclass THEN ' AND r.scope<>''all''' ELSE '' END)
      INTO rows USING p_location,owned_ids;
    archive:=archive||jsonb_build_object(item.relation::text,rows);
  END LOOP;
  RETURN archive;
END $$;

CREATE FUNCTION studio.studio_knowledge_subject_bin_ids(p_archive jsonb)
RETURNS uuid[] LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT ARRAY(SELECT DISTINCT coalesce(row_value->>'id',row_value->>'request_id')::uuid
    FROM jsonb_each(p_archive) AS relation
    CROSS JOIN LATERAL jsonb_array_elements(relation.value) AS row_value
    WHERE relation.key IN ('studio.studio_knowledge_topics','studio.studio_knowledge_watches',
      'studio.studio_knowledge_subject_sources','studio.studio_knowledge_commands','studio.studio_jobs',
      'studio.studio_knowledge_statements','studio.studio_knowledge_changes','studio.studio_knowledge_answer_turns',
      'studio.studio_knowledge_paste_submissions','studio.studio_knowledge_paste_versions','studio.studio_knowledge_excerpts')
    ORDER BY 1)
$$;

-- Check every incoming FK, including cascading and SET NULL references. Also
-- check the scoped Knowledge tables and structured references in other stores.
-- Unreviewed dependents are a blocker even if Postgres could cascade them.
CREATE FUNCTION studio.studio_knowledge_subject_bin_blockers(p_location text,p_subject uuid,p_archive jsonb)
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
        ('studio_jobs','studio_records','studio_idea_reviews','studio_uploads','studio_media_objects','studio_legacy_files','studio_schedules')))
      OR cls.oid IN (SELECT f.conrelid FROM pg_constraint f WHERE f.contype='f'
        AND f.confrelid IN (SELECT relation FROM studio.studio_knowledge_subject_bin_relations()))
    )
      AND cls.relname NOT IN ('studio_knowledge_subject_bin','studio_knowledge_subject_bin_addresses','studio_knowledge_subject_transfer',
        'studio_knowledge_website_pages','studio_knowledge_website_versions','studio_knowledge_website_previews','studio_knowledge_run_usage')
  LOOP
    -- Avoid reporting the proposed owned rows themselves as dependencies. This
    -- still checks another subject's watch, binding or setting that points in.
    EXECUTE format('SELECT EXISTS (SELECT FROM %s r WHERE %s (%s%s)
      AND NOT coalesce(($2->%L) @> jsonb_build_array(to_jsonb(r)),false))',
      target.relation,CASE WHEN target.has_location THEN 'r.location_id=$1 AND' ELSE '' END,
      CASE WHEN target.has_location THEN 'studio.studio_knowledge_subject_mentions(to_jsonb(r),$3)' ELSE 'false' END,
      CASE WHEN target.foreign_match IS NULL THEN '' ELSE ' OR '||target.foreign_match END,target.relation)
      INTO blocked USING p_location,p_archive,addresses;
    IF NOT blocked THEN CONTINUE; END IF;
    category:=CASE
      WHEN target.relname IN ('studio_knowledge_statements','studio_knowledge_insights','studio_knowledge_structure_history',
        'studio_knowledge_embedding_passages','studio_knowledge_lexical_heads') THEN 'history'
      WHEN target.relname IN ('studio_knowledge_answer_turns','studio_knowledge_chats','studio_knowledge_paste_submissions',
        'studio_knowledge_excerpts','studio_knowledge_changes','studio_knowledge_updates') THEN 'material'
      WHEN target.relname='studio_jobs' THEN 'jobs'
      WHEN target.relname IN ('studio_records','studio_idea_reviews','studio_uploads','studio_media_objects',
        'studio_legacy_files','studio_schedules') THEN 'external'
      ELSE 'dependencies'
    END;
    IF NOT category=ANY(blockers) THEN blockers:=array_append(blockers,category); END IF;
  END LOOP;
  RETURN ARRAY(SELECT DISTINCT value FROM unnest(blockers) value ORDER BY value);
END $$;

-- A sealed record can leave its live relation only if the checked subject
-- archive contains its exact row. Restore permits also bind the exact data.
CREATE TABLE studio.studio_knowledge_subject_transfer (
  transaction_id xid8 NOT NULL,
  relation name NOT NULL,
  operation text NOT NULL CHECK (operation IN ('INSERT','DELETE')),
  row_digest bytea NOT NULL,
  PRIMARY KEY (transaction_id,relation,operation,row_digest)
);
ALTER TABLE studio.studio_knowledge_subject_transfer ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON studio.studio_knowledge_subject_transfer FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION studio.studio_knowledge_subject_transfer_allowed(p_relation name,p_op text,p_row jsonb)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT EXISTS (SELECT FROM studio.studio_knowledge_subject_transfer
    WHERE (transaction_id,relation,operation,row_digest)=
      (pg_current_xact_id_if_assigned(),p_relation,p_op,sha256(convert_to(p_row::text,'UTF8'))))
$$;

CREATE FUNCTION studio.studio_permit_knowledge_subject_transfer(p_archive jsonb,p_operation text)
RETURNS void LANGUAGE sql SET search_path='' AS $$
  INSERT INTO studio.studio_knowledge_subject_transfer(transaction_id,relation,operation,row_digest)
  SELECT pg_current_xact_id(),split_part(section.key,'.',2)::name,p_operation,
    sha256(convert_to(row_value::text,'UTF8'))
  FROM jsonb_each(p_archive) section CROSS JOIN LATERAL jsonb_array_elements(section.value) row_value
$$;

-- Keep the existing immutable and privacy-erasure rules for all other writes.
-- The INSERT guards permit replay of exact archived bytes through the usual
-- constraints without restamping historical rows with this transaction.
DO $migration$
DECLARE target record; definition text; revised text;
BEGIN
  FOR target IN SELECT * FROM (VALUES
    ('studio_knowledge_erasure_seal','delete'),
    ('studio_reject_knowledge_history_mutation','delete'),
    ('studio_guard_knowledge_paste_lifecycle','delete'),
    ('studio_knowledge_excerpt_guard','delete'),
    ('studio_stamp_knowledge_revision','insert'),
    ('studio_check_knowledge_revision_evidence','insert'),
    ('studio_check_knowledge_quote_anchor','insert'),
    ('studio_check_knowledge_paste_quote_anchor','insert'),
    ('studio_bind_knowledge_citation_source','insert'),
    ('studio_stamp_knowledge_effect','insert'),
    ('studio_record_knowledge_excerpt_address','insert')
  ) AS guards(fn,direction)
  LOOP
    definition:=pg_get_functiondef(format('studio.%I()',target.fn)::regprocedure);
    IF target.direction='delete' THEN
      revised:=regexp_replace(definition,'\mBEGIN\M',$body$BEGIN
  IF TG_LEVEL='ROW' AND TG_OP='DELETE'
     AND studio.studio_knowledge_subject_transfer_allowed(TG_TABLE_NAME::name,'DELETE',to_jsonb(OLD)) THEN
    RETURN OLD;
  END IF;$body$);
    ELSE
      revised:=regexp_replace(definition,'\mBEGIN\M',$body$BEGIN
  IF studio.studio_knowledge_subject_transfer_allowed(TG_TABLE_NAME::name,'INSERT',to_jsonb(NEW)) THEN
    RETURN NEW;
  END IF;$body$);
    END IF;
    IF revised=definition THEN RAISE EXCEPTION 'Missing Knowledge transfer guard: %',target.fn; END IF;
    EXECUTE revised;
    EXECUTE format('ALTER FUNCTION studio.%I() SECURITY DEFINER',target.fn);
  END LOOP;
END $migration$;

-- Existing writes already take the Knowledge write lock in most stores. Cover
-- the additional scoped tables used by the inventory and fence new address
-- references while a subject is in the Bin or after its archive expires.
CREATE FUNCTION studio.studio_guard_knowledge_subject_bin_address()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF EXISTS (
    SELECT FROM jsonb_path_query(to_jsonb(NEW),'strict $.** ? (@.type() == "string")') AS value
    JOIN studio.studio_knowledge_subject_bin_addresses a
      ON (a.location_id,a.address)=(NEW.location_id,CASE
        WHEN (value#>>'{}') ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN (value#>>'{}')::uuid END)
  ) THEN RAISE EXCEPTION 'Knowledge subject address unavailable' USING ERRCODE='P0002'; END IF;
  RETURN NEW;
END $$;

DO $migration$
DECLARE target regclass;
BEGIN
  FOR target IN SELECT cls.oid::regclass FROM pg_class cls JOIN pg_namespace n ON n.oid=cls.relnamespace
    JOIN pg_attribute a ON a.attrelid=cls.oid AND a.attname='location_id' AND a.attnum>0 AND NOT a.attisdropped
    WHERE n.nspname='studio' AND cls.relkind='r' AND (
      cls.relname LIKE 'studio_knowledge_%' OR cls.relname IN
      ('studio_jobs','studio_records','studio_idea_reviews','studio_uploads','studio_media_objects','studio_legacy_files','studio_schedules'))
    AND cls.relname NOT IN ('studio_knowledge_subject_bin','studio_knowledge_subject_bin_addresses','studio_knowledge_subject_transfer',
      'studio_knowledge_website_pages','studio_knowledge_website_versions') LOOP
    IF NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid=target AND tgname='studio_lock_knowledge_erasure_write') THEN
      EXECUTE format('CREATE TRIGGER studio_lock_knowledge_erasure_write BEFORE INSERT OR UPDATE OR DELETE ON %s
        FOR EACH ROW EXECUTE FUNCTION studio.studio_lock_knowledge_erasure_write()',target);
    END IF;
    -- FK-backed dependents use the active parent. Check non-FK entry points
    -- with indexed address probes after the shared write lock.
    IF target::text IN ('studio.studio_jobs','studio.studio_records','studio.studio_idea_reviews',
      'studio.studio_knowledge_topics','studio.studio_knowledge_commands','studio.studio_knowledge_paste_submissions',
      'studio.studio_knowledge_answer_turns','studio.studio_knowledge_website_previews') THEN
      EXECUTE format('CREATE TRIGGER studio_zz_guard_knowledge_subject_bin BEFORE INSERT OR UPDATE ON %s
        FOR EACH ROW EXECUTE FUNCTION studio.studio_guard_knowledge_subject_bin_address()',target);
    END IF;
  END LOOP;
END $migration$;

CREATE FUNCTION studio.studio_knowledge_subject_bin_preview(
  p_location text,p_app text,p_user text,p_subject uuid,p_action text
) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE root studio.studio_knowledge_topics; saved studio.studio_knowledge_subject_bin;
  archive jsonb; counts jsonb; blockers text[]:='{}'; state jsonb; title text; preserved_library integer; cancelled_previews integer:=0;
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('bin','forever','bin_forever') THEN
    RAISE EXCEPTION 'Invalid subject action' USING ERRCODE='22023';
  END IF;
  IF p_action='bin_forever' THEN
    SELECT * INTO saved FROM studio.studio_knowledge_subject_bin WHERE (location_id,subject_id)=(p_location,p_subject);
    IF NOT FOUND THEN RETURN NULL; END IF;
    title:=saved.name;
    archive:=saved.archive;
    state:=to_jsonb(saved.deleted_at);
  ELSE
    SELECT * INTO root FROM studio.studio_knowledge_topics
      WHERE (location_id,id,subject_id)=(p_location,p_subject,p_subject);
    IF NOT FOUND THEN RETURN NULL; END IF;
    title:=root.payload->>'name';
    archive:=studio.studio_knowledge_subject_bin_archive(p_location,p_subject);
    blockers:=studio.studio_knowledge_subject_bin_blockers(p_location,p_subject,archive);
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
    - ARRAY['originals','originalSections','chatDecisions','workHistory'];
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

CREATE FUNCTION studio.studio_preview_knowledge_subject_bin(
  p_location text,p_app text,p_user text,p_subject uuid,p_action text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
  PERFORM studio.studio_lock_knowledge_website(p_location);
  RETURN studio.studio_knowledge_subject_bin_preview(p_location,p_app,p_user,p_subject,p_action);
END $$;

CREATE FUNCTION studio.studio_change_knowledge_subject_bin(
  p_location text,p_app text,p_user text,p_subject uuid,p_action text,p_stamp text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE preview jsonb; archive jsonb; item record; removed integer; retained_jobs integer;
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
  PERFORM studio.studio_lock_knowledge_website(p_location);
  IF p_action='bin_forever' THEN
    PERFORM FROM studio.studio_knowledge_subject_bin WHERE (location_id,subject_id)=(p_location,p_subject) FOR UPDATE;
  ELSE
    archive:=studio.studio_knowledge_subject_bin_archive(p_location,p_subject);
    -- Hold every inbound FK target while checking the impact. This also covers
    -- tables that are outside the Knowledge writer lock.
    FOR item IN SELECT * FROM studio.studio_knowledge_subject_bin_relations() ORDER BY restore_order LOOP
      IF jsonb_array_length(archive->item.relation::text)=0 THEN CONTINUE; END IF;
      EXECUTE format('SELECT 1 FROM %s r WHERE r.location_id=$1 AND $2 @> jsonb_build_array(to_jsonb(r)) FOR UPDATE NOWAIT',
        item.relation) USING p_location,archive->item.relation::text;
    END LOOP;
  END IF;
  preview:=studio.studio_knowledge_subject_bin_preview(p_location,p_app,p_user,p_subject,p_action);
  IF preview IS NULL THEN RETURN '{"outcome":"unavailable"}'; END IF;
  IF preview->>'stamp' IS DISTINCT FROM p_stamp THEN RETURN jsonb_build_object('outcome','stale','preview',preview); END IF;
  IF jsonb_array_length(preview->'blockers')>0 THEN RETURN jsonb_build_object('outcome','blocked','preview',preview); END IF;
  IF p_action='bin_forever' THEN
    DELETE FROM studio.studio_knowledge_subject_bin WHERE (location_id,subject_id)=(p_location,p_subject);
    RETURN '{"outcome":"ok"}';
  END IF;

  -- Keep the exact archive while the checked rows move out of live tables.
  IF p_action='bin' THEN
    INSERT INTO studio.studio_knowledge_subject_bin(location_id,subject_id,name,archive)
      VALUES (p_location,p_subject,preview->>'name',archive);
  END IF;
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
    EXECUTE format('DELETE FROM %s r WHERE r.location_id=$1 AND $2 @> jsonb_build_array(to_jsonb(r))',item.relation)
      USING p_location,archive->item.relation::text;
    GET DIAGNOSTICS removed=ROW_COUNT;
    IF removed+retained_jobs<>jsonb_array_length(archive->item.relation::text) THEN
      RAISE EXCEPTION 'Subject contents changed' USING ERRCODE='40001';
    END IF;
  END LOOP;
  INSERT INTO studio.studio_knowledge_subject_bin_addresses(location_id,address,subject_id)
    SELECT p_location,address,p_subject FROM unnest(studio.studio_knowledge_subject_bin_ids(archive)) address;
  DELETE FROM studio.studio_knowledge_subject_transfer WHERE transaction_id=pg_current_xact_id();
  RETURN '{"outcome":"ok"}';
END $$;

CREATE FUNCTION studio.studio_restore_knowledge_subject_bin(p_location text,p_app text,p_user text,p_subject uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE saved studio.studio_knowledge_subject_bin; item record; rows jsonb; columns text;
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
  PERFORM studio.studio_lock_knowledge_website(p_location);
  SELECT * INTO saved FROM studio.studio_knowledge_subject_bin
    WHERE (location_id,subject_id)=(p_location,p_subject) FOR UPDATE;
  IF NOT FOUND OR saved.deleted_at<=clock_timestamp()-interval '720 hours' THEN RETURN false; END IF;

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
    IF jsonb_array_length(rows)=0 OR item.relation IN ('studio.studio_knowledge_lexical_heads'::regclass,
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

CREATE FUNCTION studio.studio_list_knowledge_subject_bin(p_location text,p_app text,p_user text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,false);
  IF NOT EXISTS (SELECT FROM studio.studio_location_members WHERE
    (location_id,location_app,clerk_user_id)=(p_location,p_app,p_user) AND role IN ('owner','admin')) THEN RETURN '[]'; END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('kind','knowledge_subject','id',subject_id,'name',name,
      'deletedAt',deleted_at,'purgeStarted',false) ORDER BY deleted_at DESC)
    FROM studio.studio_knowledge_subject_bin WHERE location_id=p_location
  ),'[]');
END $$;

CREATE FUNCTION studio.studio_expire_knowledge_subject_bin(p_cutoff timestamptz,p_limit integer)
RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  WITH candidates AS (
    SELECT location_id,subject_id FROM studio.studio_knowledge_subject_bin
    WHERE deleted_at<=least(p_cutoff,clock_timestamp()-interval '720 hours')
    ORDER BY deleted_at,location_id,subject_id LIMIT greatest(0,least(p_limit,50)) FOR UPDATE SKIP LOCKED
  ), gone AS (
    DELETE FROM studio.studio_knowledge_subject_bin b USING candidates c
    WHERE (b.location_id,b.subject_id)=(c.location_id,c.subject_id) RETURNING 1
  ) SELECT count(*)::integer FROM gone
$$;

REVOKE ALL ON FUNCTION studio.studio_knowledge_subject_bin_relations(),
  studio.studio_knowledge_subject_mentions(jsonb,jsonb),studio.studio_knowledge_subject_bin_counts(jsonb),
  studio.studio_knowledge_subject_bin_archive(text,uuid),studio.studio_knowledge_subject_bin_ids(jsonb),
  studio.studio_knowledge_subject_bin_blockers(text,uuid,jsonb),studio.studio_guard_knowledge_subject_bin_address(),
  studio.studio_permit_knowledge_subject_transfer(jsonb,text),
  studio.studio_knowledge_subject_transfer_allowed(name,text,jsonb),
  studio.studio_knowledge_subject_bin_preview(text,text,text,uuid,text),
  studio.studio_preview_knowledge_subject_bin(text,text,text,uuid,text),
  studio.studio_change_knowledge_subject_bin(text,text,text,uuid,text,text),
  studio.studio_restore_knowledge_subject_bin(text,text,text,uuid),
  studio.studio_list_knowledge_subject_bin(text,text,text),studio.studio_expire_knowledge_subject_bin(timestamptz,integer)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_preview_knowledge_subject_bin(text,text,text,uuid,text),
  studio.studio_change_knowledge_subject_bin(text,text,text,uuid,text,text),
  studio.studio_restore_knowledge_subject_bin(text,text,text,uuid),
  studio.studio_list_knowledge_subject_bin(text,text,text),studio.studio_expire_knowledge_subject_bin(timestamptz,integer)
  TO service_role;
