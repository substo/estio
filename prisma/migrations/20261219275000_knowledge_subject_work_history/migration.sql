-- Walk structured values and map keys. Only split text containing the typed
-- citation prefix, then inspect the fixed-width address and its closing bracket.
CREATE FUNCTION studio.studio_subject_bin_reference_text(p_data jsonb)
RETURNS SETOF text LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
BEGIN
  RETURN QUERY
  WITH strings AS MATERIALIZED (
    SELECT value #>> '{}' AS token
    FROM jsonb_path_query(p_data,'strict $.** ? (@.type() == "string")') AS value
    UNION ALL
    SELECT value #>> '{}'
    FROM jsonb_path_query(p_data,'strict $.** ? (@.type() == "object").keyvalue().key') AS value
  )
  SELECT CASE WHEN octet_length(token)=38 THEN substr(token,3) ELSE token END
  FROM strings WHERE octet_length(token)=36 OR (octet_length(token)=38 AND left(token,2)='f:')
  UNION ALL
  SELECT left(part,36)
  FROM strings
  CROSS JOIN LATERAL string_to_table(CASE WHEN strpos(token,'[t:')>0 THEN token END,'[t:')
    WITH ORDINALITY AS citation(part,position)
  WHERE position>1 AND substr(part,37,1)=']';
END $$;

CREATE FUNCTION studio.studio_subject_bin_reference_ids(p_data jsonb)
RETURNS SETOF uuid LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT DISTINCT token::uuid FROM studio.studio_subject_bin_reference_text(p_data) token
  WHERE token ~ '^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
$$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_subject_mentions(p_data jsonb,p_addresses jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE STRICT SET search_path='' AS $$
BEGIN
  RETURN EXISTS (SELECT FROM studio.studio_subject_bin_reference_text(p_data) token WHERE p_addresses ? token);
END $$;

CREATE FUNCTION studio.studio_subject_bin_has_other_scope(p_location text,p_subject uuid,p_data jsonb)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
  WITH refs AS MATERIALIZED (SELECT studio.studio_subject_bin_reference_ids(p_data) AS id)
  SELECT EXISTS (
    SELECT FROM refs JOIN studio.studio_knowledge_topics t USING (id)
      WHERE t.location_id=p_location AND t.subject_id IS DISTINCT FROM p_subject
    UNION ALL SELECT FROM refs JOIN studio.studio_knowledge_statements s USING (id)
      WHERE s.location_id=p_location AND s.subject_id IS DISTINCT FROM p_subject
    UNION ALL SELECT FROM refs JOIN studio.studio_knowledge_insights i USING (id)
      WHERE i.location_id=p_location AND i.subject_id IS DISTINCT FROM p_subject
    UNION ALL SELECT FROM refs JOIN studio.studio_knowledge_watches w USING (id)
      WHERE w.location_id=p_location AND w.subject_id IS DISTINCT FROM p_subject
    UNION ALL SELECT FROM refs JOIN studio.studio_knowledge_subject_sources s USING (id)
      WHERE s.location_id=p_location AND s.subject_id IS DISTINCT FROM p_subject
    UNION ALL SELECT FROM refs JOIN studio.studio_knowledge_excerpts e USING (id)
      WHERE e.location_id=p_location AND e.subject_id IS DISTINCT FROM p_subject
    UNION ALL SELECT FROM refs JOIN studio.studio_knowledge_paste_submissions p USING (id)
      WHERE p.location_id=p_location AND p.subject_id IS DISTINCT FROM p_subject
    UNION ALL SELECT FROM refs JOIN studio.studio_knowledge_changes c USING (id)
      WHERE c.location_id=p_location AND c.subject_id IS DISTINCT FROM p_subject
    UNION ALL SELECT FROM refs JOIN studio.studio_knowledge_subject_bin_addresses a ON a.address=refs.id
      WHERE a.location_id=p_location AND a.subject_id<>p_subject
  )
$$;

-- Device admission reuses the brand_profile slot. Require the exact synthesis
-- contract on both sides of that ledger pair. Hosted jobs have no review.
CREATE FUNCTION studio.studio_subject_bin_synthesis(
  p_location text,p_subject uuid,p_topics uuid[]
) RETURNS TABLE (job_id uuid,review_id uuid) LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT j.id,r.id
  FROM studio.studio_jobs j
  LEFT JOIN studio.studio_idea_reviews r
    ON (r.location_id,r.job_id,r.id::text)=(j.location_id,j.id,j.payload->>'reviewId')
  WHERE j.location_id=p_location
    AND j.payload->>'promptVersion' IN ('studio.knowledge-synthesize.v1','studio.knowledge-synthesize.v2')
    AND j.payload->>'topicId'=ANY(p_topics::text[])
    AND j.payload#>>'{snapshot,topic,id}'=j.payload->>'topicId'
    AND j.payload#>>'{snapshot,mode}'='knowledge_synthesis'
    AND coalesce(j.payload->>'subjectId',p_subject::text)=p_subject::text
    AND (
      (j.kind='studio.knowledge_synthesize' AND j.payload->>'reviewId' IS NULL)
      OR (j.kind='studio.text_run' AND j.payload->>'workflow'='brand_profile'
        AND r.workflow='brand_profile' AND r.request_id=j.id AND r.request='{}'
        AND r.prompt_version=j.payload->>'promptVersion' AND r.snapshot=j.payload->'snapshot'
        AND r.execution_provider='subscription'
        AND NOT studio.studio_subject_bin_has_other_scope(p_location,p_subject,r.result))
    )
    AND NOT studio.studio_subject_bin_has_other_scope(p_location,p_subject,jsonb_build_array(j.payload,j.result))
$$;

-- Select receipts by the address their writer validated. Generated job IDs
-- must belong to this same archive. An all-subject answer or a receipt with
-- a dependency in another subject must remain outside it.
CREATE FUNCTION studio.studio_subject_bin_command_owned(
  c studio.studio_knowledge_commands,p_subject uuid,p_topics uuid[],p_archive jsonb
) RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT CASE WHEN CASE
    WHEN c.insight_id IS NOT NULL THEN (p_archive->'studio.studio_knowledge_insights') @> jsonb_build_array(jsonb_build_object('id',c.insight_id))
    WHEN action='knowledge.answer' THEN c.request->>'subject'=p_subject::text AND c.request->>'scope' IN ('subject','topic')
      AND EXISTS (SELECT FROM jsonb_populate_recordset(NULL::studio.studio_knowledge_answer_turns,
        p_archive->'studio.studio_knowledge_answer_turns') t
        WHERE t.request_id=c.request_id AND t.job_id::text=c.result->>'jobId' AND t.scope=c.request->>'scope')
    WHEN action IN ('review.edit','review.skip') THEN EXISTS (
      SELECT FROM jsonb_populate_recordset(NULL::studio.studio_knowledge_changes,p_archive->'studio.studio_knowledge_changes') ch
      WHERE ch.idempotency_key=c.request->>'receipt' AND ch.id::text=c.result->>'changeId')
    WHEN action='setup.decide' THEN c.request->>'subject'=p_subject::text AND EXISTS (
      SELECT FROM jsonb_array_elements(p_archive->'studio.studio_knowledge_setup_proposals') p
      WHERE p->>'id'=c.request->>'proposal' AND p->>'id'=c.result->>'proposalId')
    WHEN action IN ('paste.detach','paste.reattach','paste.bin','paste.forever') THEN c.request->>'subject'=p_subject::text
      AND EXISTS (SELECT FROM jsonb_array_elements(p_archive->'studio.studio_knowledge_paste_submissions') p WHERE p->>'id'=c.request->>'paste')
    WHEN action IN ('watch.registration.off','watch.registration.on','watch.registration.detach','watch.registration.reattach',
        'watch.registration.bin','watch.registration.restore') THEN c.request->>'subject'=p_subject::text
      AND (p_archive->'studio.studio_knowledge_watches') @> jsonb_build_array(jsonb_build_object('id',c.request->>'watch'))
    WHEN action IN ('watch.create','watch.update','watch.approval','watch.enable','watch.disable','watch.delete','watch.run','watch.quick_test')
      THEN c.request#>>'{input,subjectId}'=p_subject::text
    WHEN action='triage_preferences' THEN c.request#>>'{input,subject}'=p_subject::text
    WHEN action='create_subject' THEN c.result->>'topicId'=p_subject::text
    WHEN action IN ('rename_subject','set_our_business') THEN c.request#>>'{input,id}'=p_subject::text
    WHEN action IN ('create_topic','rename_topic','move_topic','merge_topics') THEN c.result->>'topicId'=ANY(p_topics::text[])
    WHEN action IN ('refreshBrief','editBrief') THEN c.request->>'topicId'=ANY(p_topics::text[])
    WHEN action='topic_structure' THEN c.request->>'subject'=p_subject::text AND c.result->>'topicId'=ANY(p_topics::text[])
    WHEN action IN ('feature_card.keep','feature_card.skip') THEN c.request->>'area'=ANY(p_topics::text[])
    WHEN action='regenerateReadingLevels' THEN c.request->>'topic'=ANY(p_topics::text[])
    WHEN action IN ('queueReadingLevels','editText','editLevels','accept','skip','policy') THEN
      (c.request->>'kind'='topic' AND c.request->>'target'=ANY(p_topics::text[]))
      OR (c.request->>'kind'='takeaway' AND (p_archive->'studio.studio_knowledge_insights') @> jsonb_build_array(jsonb_build_object('id',c.request->>'target')))
    WHEN action IN ('update.discuss','startRetireCascade') OR (action IS NULL AND c.request ? 'updateId') THEN EXISTS (
      SELECT FROM jsonb_array_elements(p_archive->'studio.studio_knowledge_updates') u
      WHERE u->>'id'=coalesce(c.request->>'updateId',c.request->>'update'))
    WHEN action='authorize_paste_budget' THEN c.request->>'jobId' IS NOT NULL
      AND (p_archive->'studio.studio_jobs') @> jsonb_build_array(jsonb_build_object('id',c.request->>'jobId'))
    WHEN action IN ('knowledge.ask','knowledge.setup','knowledge.learn_project','knowledge.register_project',
        'knowledge.learn_project_topic','discovery.run','discovery.setup','suggestion.weekly',
        'suggestion.dismiss','suggestion.reference','suggestion.auto','suggestion.ask',
        'maintenance.start','maintenance.schedule','maintenance.summaries','maintenance.facts',
        'maintenance.approve','maintenance.dismiss','consolidateCategories')
      THEN c.request->>'subject'=p_subject::text
    ELSE false
  END THEN
    (c.result->>'jobId' IS NULL OR (p_archive->'studio.studio_jobs') @> jsonb_build_array(jsonb_build_object('id',c.result->>'jobId')))
    AND NOT studio.studio_subject_bin_has_other_scope(c.location_id,p_subject,jsonb_build_array(c.request,c.result))
  ELSE false END
  FROM (SELECT c.request->>'action' AS action) command
$$;

REVOKE ALL ON FUNCTION studio.studio_subject_bin_reference_text(jsonb),studio.studio_subject_bin_reference_ids(jsonb),
  studio.studio_subject_bin_has_other_scope(text,uuid,jsonb),
  studio.studio_subject_bin_synthesis(text,uuid,uuid[]),
  studio.studio_subject_bin_command_owned(studio.studio_knowledge_commands,uuid,uuid[],jsonb)
FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_subject_bin_archive(p_location text,p_subject uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE item record; ids uuid[]; owned_ids uuid[]; rows jsonb; archive jsonb:='{}'; owned_addresses jsonb; outline_ids text[]; review_ids uuid[]; synthesis_jobs uuid[]; synthesis_reviews uuid[];
BEGIN
  SELECT array_agg(id) INTO ids FROM studio.studio_knowledge_topics WHERE (location_id,subject_id)=(p_location,p_subject);
  SELECT array_agg(job_id),array_agg(review_id) FILTER (WHERE review_id IS NOT NULL)
    INTO synthesis_jobs,synthesis_reviews FROM studio.studio_subject_bin_synthesis(p_location,p_subject,ids);
  SELECT to_jsonb(ids)||coalesce(jsonb_agg(id),'[]') INTO owned_addresses FROM (
    SELECT id FROM studio.studio_knowledge_watches WHERE (location_id,subject_id)=(p_location,p_subject)
    UNION SELECT id FROM studio.studio_knowledge_paste_submissions WHERE (location_id,subject_id)=(p_location,p_subject)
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
      SELECT array_agg(r.id) INTO owned_ids FROM studio.studio_idea_reviews r
      WHERE r.location_id=p_location AND (r.id=ANY(review_ids) OR (r.id=ANY(synthesis_reviews)
        AND EXISTS (SELECT FROM jsonb_array_elements(archive->'studio.studio_jobs') j
          WHERE j->>'id'=r.job_id::text)));
    ELSIF item.relation='studio.studio_knowledge_reading_levels'::regclass THEN
      SELECT array_agg(DISTINCT id) INTO owned_ids FROM (
        SELECT unnest(ids) AS id
        UNION ALL SELECT (row_value->>'id')::uuid FROM jsonb_array_elements(archive->'studio.studio_knowledge_insights') row_value
      ) reading_ids;
    ELSIF item.relation='studio.studio_jobs'::regclass THEN
      SELECT array_agg(j.id) INTO owned_ids FROM studio.studio_jobs j
      WHERE j.location_id=p_location AND j.status IN ('queued','succeeded','failed','cancelled')
        AND (j.id=ANY(synthesis_jobs) OR (left(j.kind,17)='studio.knowledge_' AND j.kind<>'studio.knowledge_synthesize'
          AND (j.payload->>'subjectId'=p_subject::text OR j.payload->>'subjectId' IS NULL AND
            (owned_addresses ?| ARRAY[j.payload->>'watchId',j.payload->>'pasteSubmissionId',j.payload->>'sourceId',j.payload->>'topicId']
            OR j.payload->>'outlineId'=ANY(outline_ids)
            OR EXISTS (SELECT FROM studio.studio_idea_reviews r
              WHERE r.location_id=p_location AND r.id=ANY(review_ids)
                AND (r.job_id=j.id OR r.id::text=j.payload->>'reviewId'))))
          AND NOT studio.studio_subject_bin_has_other_scope(p_location,p_subject,j.payload)))
        AND NOT EXISTS (SELECT FROM studio.studio_knowledge_answer_turns t WHERE t.job_id=j.id AND t.scope='all')
        AND NOT EXISTS (SELECT FROM studio.studio_ai_attempts a WHERE a.job_id=j.id)
        AND NOT EXISTS (SELECT FROM studio.studio_ai_usage u WHERE u.dispatch_key=j.id AND u.operation='crm.knowledge_synthesis');
    ELSIF item.relation='studio.studio_knowledge_commands'::regclass THEN
      SELECT array_agg(c.request_id) INTO owned_ids FROM studio.studio_knowledge_commands c
      WHERE c.location_id=p_location AND studio.studio_subject_bin_command_owned(c,p_subject,ids,archive);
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


-- Restore the original observation rows, including an intentional absence.
-- Replaying an archived edit or Undo must not derive new editorial history.
DO $migration$
DECLARE definition text; revised text;
BEGIN
  definition:=pg_get_functiondef('studio.studio_knowledge_capture_editorial_observation()'::regprocedure);
  revised:=replace(definition,'BEGIN',$body$BEGIN
  IF TG_OP='INSERT' AND studio.studio_knowledge_subject_transfer_allowed(TG_TABLE_NAME::name,'INSERT',to_jsonb(NEW)) THEN
    RETURN NEW;
  END IF;$body$);
  IF revised=definition THEN RAISE EXCEPTION 'Missing editorial observation restore guard'; END IF;
  EXECUTE revised;
  ALTER FUNCTION studio.studio_knowledge_capture_editorial_observation() SECURITY DEFINER;
END $migration$;


-- Match each inbound FK against its archived keys. Include foreign Locations
-- and future tables discovered through the catalog, even without location_id.
CREATE OR REPLACE FUNCTION studio.studio_knowledge_subject_bin_blockers(p_location text,p_subject uuid,p_archive jsonb)
RETURNS text[] LANGUAGE plpgsql SET search_path='' AS $$
DECLARE target record; blocked boolean; blockers text[]:='{}'; category text;
  addresses jsonb;
BEGIN
  SELECT coalesce(jsonb_object_agg(id,true),'{}') INTO addresses
  FROM unnest(studio.studio_knowledge_subject_bin_ids(p_archive)) id;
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
    (SELECT string_agg(format(
      'EXISTS (SELECT FROM jsonb_populate_recordset(NULL::%1$s,$2->%1$L) owner_row JOIN %2$s r ON %3$s WHERE %4$s)',
      f.confrelid::regclass,cls.oid::regclass,
      (SELECT string_agg(format('r.%I=owner_row.%I',child.attname,parent.attname),' AND ')
       FROM unnest(f.conkey,f.confkey) AS k(child_att,parent_att)
       JOIN pg_attribute child ON child.attrelid=f.conrelid AND child.attnum=k.child_att
       JOIN pg_attribute parent ON parent.attrelid=f.confrelid AND parent.attnum=k.parent_att),
      owned.exclusion),' OR ')
     FROM pg_constraint f WHERE f.contype='f' AND f.conrelid=cls.oid
       AND f.confrelid IN (SELECT relation FROM studio.studio_knowledge_subject_bin_relations())
       AND jsonb_array_length(p_archive->f.confrelid::regclass::text)>0) AS foreign_match,
    owned.exclusion
    FROM pg_class cls JOIN pg_namespace n ON n.oid=cls.relnamespace
    CROSS JOIN LATERAL (SELECT CASE WHEN jsonb_array_length(p_archive->cls.oid::regclass::text)>0 THEN
      format('NOT ($2->%L) @> jsonb_build_array(to_jsonb(r))',cls.oid::regclass)
      ELSE 'true' END AS exclusion) owned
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
    IF NOT target.has_location AND target.foreign_match IS NULL THEN CONTINUE; END IF;
    EXECUTE format('SELECT %s%s',
      CASE WHEN target.has_location THEN format(
        'EXISTS (SELECT FROM %s r WHERE r.location_id=$1
          AND studio.studio_knowledge_subject_mentions(to_jsonb(r),$3) AND %s)',
        target.relation,target.exclusion) ELSE 'false' END,
      CASE WHEN target.foreign_match IS NULL THEN '' ELSE ' OR '||target.foreign_match END)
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

CREATE FUNCTION studio.studio_knowledge_subject_bin_impact(
  p_location text,p_app text,p_user text,p_subject uuid,p_action text,p_archive jsonb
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
    archive:=coalesce(p_archive,studio.studio_knowledge_subject_bin_archive(p_location,p_subject));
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

CREATE OR REPLACE FUNCTION studio.studio_knowledge_subject_bin_preview(
  p_location text,p_app text,p_user text,p_subject uuid,p_action text
) RETURNS jsonb LANGUAGE sql SET search_path='' AS $$
  SELECT studio.studio_knowledge_subject_bin_impact(p_location,p_app,p_user,p_subject,p_action,NULL);
$$;

REVOKE ALL ON FUNCTION studio.studio_knowledge_subject_bin_impact(text,text,text,uuid,text,jsonb)
FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION studio.studio_change_knowledge_subject_bin(
  p_location text,p_app text,p_user text,p_subject uuid,p_action text,p_stamp text,p_bucket text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE preview jsonb; archive jsonb; locked_archive jsonb; item record; removed integer; retained_jobs integer; frame record; plan jsonb;
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
  PERFORM studio.studio_lock_knowledge_website(p_location);
  IF p_action='bin_forever' THEN
    PERFORM FROM studio.studio_knowledge_subject_bin WHERE (location_id,subject_id)=(p_location,p_subject) FOR UPDATE;
  ELSIF p_action IN ('bin','forever') AND EXISTS (
    SELECT FROM studio.studio_knowledge_topics WHERE (location_id,id,subject_id)=(p_location,p_subject,p_subject)
  ) THEN
    archive:=studio.studio_knowledge_subject_bin_archive(p_location,p_subject);
    FOR frame IN SELECT DISTINCT l.object_key FROM jsonb_populate_recordset(NULL::studio.studio_knowledge_media_links,
      archive->'studio.studio_knowledge_media_links') l ORDER BY l.object_key LOOP
      IF NOT pg_try_advisory_xact_lock(hashtextextended('studio-erasure-object:'||frame.object_key,0)) THEN
        RAISE EXCEPTION 'Subject attachment has concurrent writes' USING ERRCODE='55P03';
      END IF;
    END LOOP;
    -- Another Location can add a physical reference until the object lock is held.
    -- Recheck media sharing under those locks. Hold inbound FK targets and any
    -- archived rows whose table does not take the Location writer lock.
    FOR item IN
      SELECT r.* FROM studio.studio_knowledge_subject_bin_relations() r
      WHERE EXISTS (SELECT FROM pg_constraint f WHERE f.contype='f' AND f.confrelid=r.relation)
        OR NOT EXISTS (SELECT FROM pg_trigger t WHERE t.tgrelid=r.relation
          AND t.tgname='studio_lock_knowledge_erasure_write' AND t.tgenabled IN ('O','A'))
      ORDER BY r.restore_order
    LOOP
      IF item.relation='studio.studio_media_objects'::regclass THEN
        PERFORM FROM jsonb_populate_recordset(NULL::studio.studio_knowledge_media_links,
          archive->'studio.studio_knowledge_media_links') l
        JOIN studio.studio_media_objects m ON (m.location_id,m.id)=(l.location_id,l.media_object_id)
        WHERE studio.studio_subject_frame_valid(l) AND NOT studio.studio_subject_frame_shared(l)
        FOR UPDATE OF m NOWAIT;
        CONTINUE;
      END IF;
      IF jsonb_array_length(archive->item.relation::text)=0 THEN CONTINUE; END IF;
      EXECUTE format('SELECT 1 FROM %1$s r JOIN jsonb_populate_recordset(NULL::%1$s,$1) archived ON %2$s
        WHERE r.location_id=$2 FOR UPDATE OF r NOWAIT',item.relation,studio.studio_subject_bin_pk_match(item.relation))
        USING archive->item.relation::text,p_location;
    END LOOP;
    locked_archive:=studio.studio_knowledge_subject_bin_archive(p_location,p_subject);
    IF (locked_archive-'studio.studio_media_objects') IS DISTINCT FROM (archive-'studio.studio_media_objects') THEN
      RAISE EXCEPTION 'Subject contents changed' USING ERRCODE='40001';
    END IF;
    archive:=locked_archive;
  END IF;
  preview:=studio.studio_knowledge_subject_bin_impact(p_location,p_app,p_user,p_subject,p_action,archive);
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
      FROM jsonb_populate_recordset(NULL::studio.studio_jobs,archive->item.relation::text) original
      WHERE (j.location_id,j.id)=(p_location,original.id)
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

DO $migration$
DECLARE definition text; revised text;
BEGIN
  definition:=pg_get_functiondef('studio.studio_restore_knowledge_subject_bin(text,text,text,uuid)'::regprocedure);
  revised:=replace(definition,
    $old$IF EXISTS (SELECT FROM studio.studio_knowledge_erasure_requests e
    WHERE e.location_id=p_location AND studio.studio_knowledge_subject_mentions(saved.archive,jsonb_build_array(e.original_id))) THEN$old$,
    $new$IF studio.studio_knowledge_subject_mentions(saved.archive,(
    SELECT jsonb_object_agg(e.original_id,true) FROM studio.studio_knowledge_erasure_requests e WHERE e.location_id=p_location
  )) THEN$new$);
  IF revised=definition THEN RAISE EXCEPTION 'Missing restore erasure check'; END IF;
  EXECUTE revised;
END $migration$;
