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
CREATE FUNCTION studio.studio_subject_bin_command_ids(
  p_location text,p_subject uuid,p_topics text[],p_archive jsonb
) RETURNS uuid[] LANGUAGE sql STABLE SET search_path='' AS $$
  WITH ownership AS MATERIALIZED (
    SELECT
      (SELECT jsonb_agg(r->>'id') FROM jsonb_array_elements(p_archive->'studio.studio_knowledge_insights') r) AS insights,
      (SELECT jsonb_agg(jsonb_build_array(r->>'request_id',r->>'job_id',r->>'scope')::text)
        FROM jsonb_array_elements(p_archive->'studio.studio_knowledge_answer_turns') r WHERE r->>'job_id' IS NOT NULL) AS answers,
      (SELECT jsonb_agg(jsonb_build_array(r->>'idempotency_key',r->>'id')::text)
        FROM jsonb_array_elements(p_archive->'studio.studio_knowledge_changes') r WHERE r->>'idempotency_key' IS NOT NULL) AS changes,
      (SELECT jsonb_agg(r->>'id') FROM jsonb_array_elements(p_archive->'studio.studio_knowledge_setup_proposals') r) AS proposals,
      (SELECT jsonb_agg(r->>'id') FROM jsonb_array_elements(p_archive->'studio.studio_knowledge_paste_submissions') r) AS pastes,
      (SELECT jsonb_agg(r->>'id') FROM jsonb_array_elements(p_archive->'studio.studio_knowledge_watches') r) AS watches,
      (SELECT jsonb_agg(r->>'id') FROM jsonb_array_elements(p_archive->'studio.studio_knowledge_updates') r) AS updates,
      (SELECT jsonb_agg(r->>'id') FROM jsonb_array_elements(p_archive->'studio.studio_jobs') r) AS jobs
  ), candidates AS MATERIALIZED (
    SELECT c.request_id,c.request,c.result
    FROM studio.studio_knowledge_commands c CROSS JOIN ownership
    CROSS JOIN LATERAL (SELECT c.request->>'action' AS action) command
    WHERE c.location_id=p_location
      AND (c.result->>'jobId' IS NULL OR ownership.jobs ? (c.result->>'jobId'))
      AND CASE
        WHEN c.insight_id IS NOT NULL THEN ownership.insights ? c.insight_id::text
        WHEN action='knowledge.answer' THEN c.request->>'subject'=p_subject::text AND c.request->>'scope' IN ('subject','topic')
          AND ownership.answers ? jsonb_build_array(c.request_id,c.result->>'jobId',c.request->>'scope')::text
        WHEN action IN ('review.edit','review.skip') THEN ownership.changes ? jsonb_build_array(c.request->>'receipt',c.result->>'changeId')::text
        WHEN action='setup.decide' THEN c.request->>'subject'=p_subject::text AND c.request->>'proposal'=c.result->>'proposalId' AND ownership.proposals ? (c.request->>'proposal')
        WHEN action IN ('paste.detach','paste.reattach','paste.bin','paste.forever') THEN c.request->>'subject'=p_subject::text
          AND ownership.pastes ? (c.request->>'paste')
        WHEN action IN ('watch.registration.off','watch.registration.on','watch.registration.detach','watch.registration.reattach',
            'watch.registration.bin','watch.registration.restore') THEN c.request->>'subject'=p_subject::text
          AND ownership.watches ? (c.request->>'watch')
        WHEN action IN ('watch.create','watch.update','watch.approval','watch.enable','watch.disable','watch.delete','watch.run','watch.quick_test')
          THEN c.request#>>'{input,subjectId}'=p_subject::text
        WHEN action='triage_preferences' THEN c.request#>>'{input,subject}'=p_subject::text
        WHEN action='create_subject' THEN c.result->>'topicId'=p_subject::text
        WHEN action IN ('rename_subject','set_our_business') THEN c.request#>>'{input,id}'=p_subject::text
        WHEN action IN ('create_topic','rename_topic','move_topic','merge_topics') THEN c.result->>'topicId'=ANY(p_topics)
        WHEN action IN ('refreshBrief','editBrief') THEN c.request->>'topicId'=ANY(p_topics)
        WHEN action='topic_structure' THEN c.request->>'subject'=p_subject::text AND c.result->>'topicId'=ANY(p_topics)
        WHEN action IN ('feature_card.keep','feature_card.skip') THEN c.request->>'area'=ANY(p_topics)
        WHEN action='regenerateReadingLevels' THEN c.request->>'topic'=ANY(p_topics)
        WHEN action IN ('queueReadingLevels','editText','editLevels','accept','skip','policy') THEN
          (c.request->>'kind'='topic' AND c.request->>'target'=ANY(p_topics))
          OR (c.request->>'kind'='takeaway' AND ownership.insights ? (c.request->>'target'))
        WHEN action IN ('update.discuss','startRetireCascade') OR (action IS NULL AND c.request ? 'updateId') THEN ownership.updates ? coalesce(c.request->>'updateId',c.request->>'update')
        WHEN action='authorize_paste_budget' THEN c.request->>'jobId' IS NOT NULL
          AND ownership.jobs ? (c.request->>'jobId')
        WHEN action IN ('knowledge.ask','knowledge.setup','knowledge.learn_project','knowledge.register_project',
            'knowledge.learn_project_topic','discovery.run','discovery.setup','suggestion.weekly',
            'suggestion.dismiss','suggestion.reference','suggestion.auto','suggestion.ask',
            'maintenance.start','maintenance.schedule','maintenance.summaries','maintenance.facts',
            'maintenance.approve','maintenance.dismiss','consolidateCategories')
          THEN c.request->>'subject'=p_subject::text
        ELSE false
      END
  )
  SELECT array_agg(c.request_id) FROM candidates c
  WHERE NOT studio.studio_subject_bin_has_other_scope(p_location,p_subject,jsonb_build_array(c.request,c.result))
$$;

REVOKE ALL ON FUNCTION studio.studio_subject_bin_reference_text(jsonb),studio.studio_subject_bin_reference_ids(jsonb),
  studio.studio_subject_bin_has_other_scope(text,uuid,jsonb),
  studio.studio_subject_bin_synthesis(text,uuid,uuid[]),
  studio.studio_subject_bin_command_ids(text,uuid,text[],jsonb)
FROM PUBLIC,anon,authenticated,service_role;

-- This is the only archive section affected by writes in another Location.
CREATE FUNCTION studio.studio_subject_bin_media(p_location text,p_links jsonb,p_lock boolean)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE owned_ids uuid[]; rows jsonb;
BEGIN
  SELECT array_agg(l.media_object_id) INTO owned_ids
  FROM jsonb_populate_recordset(NULL::studio.studio_knowledge_media_links,p_links) l
  WHERE studio.studio_subject_frame_valid(l) AND NOT studio.studio_subject_frame_shared(l);
  IF p_lock THEN
    PERFORM FROM studio.studio_media_objects m WHERE m.location_id=p_location AND m.id=ANY(owned_ids)
      FOR UPDATE NOWAIT;
  END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(m) ORDER BY to_jsonb(m)),'[]') INTO rows
  FROM studio.studio_media_objects m WHERE m.location_id=p_location AND m.id=ANY(owned_ids);
  RETURN rows;
END $$;

REVOKE ALL ON FUNCTION studio.studio_subject_bin_media(text,jsonb,boolean)
FROM PUBLIC,anon,authenticated,service_role;

-- The exchange checkpoint also participates in the Location write fence.
CREATE TRIGGER studio_lock_knowledge_erasure_write
  BEFORE INSERT OR UPDATE OR DELETE ON studio.studio_conversation_exchange_heads
  FOR EACH ROW EXECUTE FUNCTION studio.studio_lock_knowledge_erasure_write();

CREATE FUNCTION studio.studio_subject_bin_collect(p_location text,p_subject uuid,p_include_media boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' AS $$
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
      archive:=archive||jsonb_build_object(item.relation::text,
        CASE WHEN p_include_media THEN studio.studio_subject_bin_media(p_location,archive->'studio.studio_knowledge_media_links',false)
          ELSE '[]'::jsonb END);
      CONTINUE;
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
      owned_ids:=studio.studio_subject_bin_command_ids(p_location,p_subject,ids::text[],archive);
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


CREATE OR REPLACE FUNCTION studio.studio_knowledge_subject_bin_archive(p_location text,p_subject uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT studio.studio_subject_bin_collect(p_location,p_subject,true)
$$;

REVOKE ALL ON FUNCTION studio.studio_subject_bin_collect(text,uuid,boolean)
FROM PUBLIC,anon,authenticated,service_role;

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


-- Project each archived relation once. A primary-key map identifies rows
-- moving together. Inbound FKs can reference other unique keys and any Location.
CREATE FUNCTION studio.studio_subject_bin_keys(p_archive jsonb)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
  WITH active AS MATERIALIZED (
    SELECT key,key::regclass AS relation,value AS rows
    FROM jsonb_each(p_archive) WHERE jsonb_array_length(value)>0
  ), columns AS (
    SELECT f.confrelid AS relation,unnest(f.confkey) AS attnum FROM pg_constraint f
    JOIN active a ON a.relation=f.confrelid WHERE f.contype='f'
  ), primary_keys AS (
    SELECT i.indrelid,array_agg(a.attname ORDER BY k.ordinality) AS names
    FROM active owned JOIN pg_index i ON i.indrelid=owned.relation AND i.indisprimary
    CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum,ordinality)
    JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
    WHERE k.ordinality<=i.indnkeyatts GROUP BY i.indrelid
  ), foreign_keys AS (
    SELECT c.relation,array_agg(DISTINCT a.attname) AS names
    FROM columns c JOIN pg_attribute a ON a.attrelid=c.relation AND a.attnum=c.attnum
    GROUP BY c.relation
  )
  SELECT coalesce(jsonb_object_agg(a.key,jsonb_build_object('members',k.members,'values',k.values)),'{}')
  FROM active a LEFT JOIN primary_keys pk ON pk.indrelid=a.relation
  LEFT JOIN foreign_keys fk ON fk.relation=a.relation
  CROSS JOIN LATERAL (
    SELECT jsonb_object_agg(
      (SELECT jsonb_agg(r->name ORDER BY position) FROM unnest(pk.names) WITH ORDINALITY AS key(name,position))::text,true
    ) FILTER (WHERE pk.names IS NOT NULL) AS members,
    jsonb_agg((SELECT jsonb_object_agg(name,r->name) FROM unnest(fk.names) name))
      FILTER (WHERE fk.names IS NOT NULL) AS values
    FROM jsonb_array_elements(a.rows) r
  ) k
$$;

REVOKE ALL ON FUNCTION studio.studio_subject_bin_keys(jsonb)
FROM PUBLIC,anon,authenticated,service_role;

-- Match each inbound FK against its archived keys. Include foreign Locations
-- and future tables discovered through the catalog, even without location_id.
CREATE OR REPLACE FUNCTION studio.studio_knowledge_subject_bin_blockers(p_location text,p_subject uuid,p_archive jsonb)
RETURNS text[] LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE target record; blocked boolean; blockers text[]:='{}'; category text;
  addresses jsonb; suffixes jsonb; address_ids uuid[]; keys jsonb;
BEGIN
  address_ids:=studio.studio_knowledge_subject_bin_ids(p_archive);
  SELECT coalesce(jsonb_object_agg(id,true),'{}'),coalesce(jsonb_object_agg(right(id::text,12),true),'{}')
  INTO addresses,suffixes FROM unnest(address_ids) id;
  keys:=studio.studio_subject_bin_keys(p_archive);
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
    WITH inbound AS MATERIALIZED (
      SELECT f.* FROM pg_constraint f WHERE f.contype='f' AND f.conparentid=0
        AND f.confrelid IN (SELECT relation FROM studio.studio_knowledge_subject_bin_relations())
    ), relations AS MATERIALIZED (
      SELECT cls.oid,cls.oid::regclass AS relation,cls.relname
      FROM pg_class cls JOIN pg_namespace n ON n.oid=cls.relnamespace
      WHERE cls.relkind IN ('r','p') AND (
        (NOT cls.relispartition AND n.nspname='studio' AND (cls.relname LIKE 'studio_knowledge_%' OR cls.relname IN
          ('studio_jobs','studio_records','studio_agent_turns','studio_idea_reviews','studio_uploads','studio_media_objects','studio_legacy_files','studio_schedules')))
        OR cls.oid IN (SELECT conrelid FROM inbound)
      )
        AND (n.nspname<>'studio' OR cls.relname NOT IN (
          'studio_knowledge_subject_bin','studio_knowledge_subject_bin_objects','studio_knowledge_subject_bin_addresses','studio_knowledge_subject_transfer',
          'studio_knowledge_website_pages','studio_knowledge_website_versions','studio_knowledge_website_previews','studio_knowledge_run_usage'
        ))
    )
    SELECT rel.relation,rel.relname,columns.location_match,
      columns.reference_match,columns.key_match,
    (SELECT string_agg(format(
      'EXISTS (SELECT FROM jsonb_to_recordset($2->%1$L->''values'') AS owner_row(%2$s)
        JOIN %3$s r ON %4$s WHERE %5$s)',
      f.confrelid::regclass,definition.fields,rel.relation,definition.match,owned.exclusion),' OR ')
     FROM inbound f CROSS JOIN LATERAL (
       SELECT string_agg(format('%I %s',parent.attname,format_type(parent.atttypid,parent.atttypmod)),', ') AS fields,
         string_agg(format('owner_row.%I OPERATOR(%I.%s) r.%I',parent.attname,ns.nspname,op.oprname,child.attname),' AND ') AS match
       FROM unnest(f.conkey,f.confkey,f.conpfeqop) AS k(child_att,parent_att,equality)
       JOIN pg_attribute child ON child.attrelid=f.conrelid AND child.attnum=k.child_att
       JOIN pg_attribute parent ON parent.attrelid=f.confrelid AND parent.attnum=k.parent_att
       JOIN pg_operator op ON op.oid=k.equality JOIN pg_namespace ns ON ns.oid=op.oprnamespace
     ) definition
     WHERE f.conrelid=rel.oid AND keys->f.confrelid::regclass::text->'values' <> 'null'::jsonb) AS foreign_match,
    owned.exclusion
    FROM relations rel
    CROSS JOIN LATERAL (
      SELECT max(CASE WHEN a.atttypid IN ('text'::regtype,'varchar'::regtype) THEN 'r.location_id=$1'
        ELSE 'r.location_id::text COLLATE "C"=$1' END) FILTER (WHERE a.attname='location_id') AS location_match,
        string_agg(CASE
          WHEN a.atttypid='uuid'::regtype THEN format('r.%I=ANY($4)',a.attname)
          WHEN a.atttypid IN ('text'::regtype,'varchar'::regtype) THEN format(
            'CASE
              WHEN octet_length(r.%1$I)=36 AND $3 ? r.%1$I THEN true
              WHEN octet_length(r.%1$I)=38 AND left(r.%1$I,2) COLLATE "C"=''f:'' AND $3 ? substr(r.%1$I,3) THEN true
              WHEN strpos(r.%1$I COLLATE "C",''[t:'')>0 THEN studio.studio_knowledge_subject_mentions(to_jsonb(r.%1$I),$3)
              ELSE false END',a.attname)
          -- The last 12 hex digits follow a literal hyphen in every JSON
          -- serialization of a supported address. Verify each candidate in JSON.
          WHEN a.atttypid='jsonb'::regtype THEN format(
            'CASE WHEN EXISTS (SELECT FROM string_to_table(r.%1$I::text,''-'') part WHERE $6 ? left(part,12))
              THEN studio.studio_knowledge_subject_mentions(r.%1$I,$3) ELSE false END',a.attname)
          -- These built-in scalar types never serialize to an address token.
          WHEN a.atttypid IN ('bool'::regtype,'int2'::regtype,'int4'::regtype,'int8'::regtype,'float4'::regtype,
            'float8'::regtype,'numeric'::regtype,'date'::regtype,'timestamp'::regtype,'timestamptz'::regtype) THEN NULL
          ELSE format('CASE WHEN EXISTS (SELECT FROM string_to_table(to_jsonb(r.%1$I)::text,''-'') part WHERE $6 ? left(part,12))
            THEN studio.studio_knowledge_subject_mentions(to_jsonb(r.%1$I),$3) ELSE false END',a.attname)
        END,' OR ' ORDER BY a.attnum) AS reference_match,
        bool_or(CASE WHEN strpos(a.attname::text,'-')>0
          THEN studio.studio_knowledge_subject_mentions(to_jsonb(a.attname),addresses) ELSE false END) AS key_match
      FROM pg_attribute a WHERE a.attrelid=rel.oid AND a.attnum>0 AND NOT a.attisdropped
    ) columns
    CROSS JOIN LATERAL (SELECT CASE
      WHEN keys->rel.relation::text->'members' <> 'null'::jsonb THEN (
        SELECT format('NOT ($2->%L->''members'') ? jsonb_build_array(%s)::text',rel.relation,
          string_agg(format('r.%I',a.attname),',' ORDER BY k.ordinality))
        FROM pg_index i CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum,ordinality)
        JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
        WHERE i.indrelid=rel.oid AND i.indisprimary AND k.ordinality<=i.indnkeyatts
      )
      WHEN keys ? rel.relation::text THEN format('NOT ($5->%L) @> jsonb_build_array(to_jsonb(r))',rel.relation)
      ELSE 'true' END AS exclusion) owned
  LOOP
    -- Structured references are local. Probe foreign keys independently so
    -- an unscoped or cross-Location row can also block the transfer.
    IF target.location_match IS NULL AND target.foreign_match IS NULL THEN CONTINUE; END IF;
    EXECUTE format('SELECT %s%s',
      CASE WHEN target.location_match IS NOT NULL THEN format(
        'EXISTS (SELECT FROM %s r WHERE %s AND (%s) AND %s)',target.relation,target.location_match,
        CASE WHEN target.key_match THEN 'true' ELSE coalesce(target.reference_match,'false') END,target.exclusion)
        ELSE 'false' END,
      CASE WHEN target.foreign_match IS NULL THEN '' ELSE ' OR '||target.foreign_match END)
      INTO blocked USING p_location,keys,addresses,address_ids,p_archive,suffixes;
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
) RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' AS $$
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
DECLARE preview jsonb; archive jsonb; locked_archive jsonb; media jsonb; item record;
  removed integer; retained_jobs integer; frame record; plan jsonb; recheck_archive boolean:=false;
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
  PERFORM studio.studio_lock_knowledge_website(p_location);
  IF p_action='bin_forever' THEN
    PERFORM FROM studio.studio_knowledge_subject_bin WHERE (location_id,subject_id)=(p_location,p_subject) FOR UPDATE;
  ELSIF p_action IN ('bin','forever') AND EXISTS (
    SELECT FROM studio.studio_knowledge_topics WHERE (location_id,id,subject_id)=(p_location,p_subject,p_subject)
  ) THEN
    archive:=studio.studio_subject_bin_collect(p_location,p_subject,false);
    FOR frame IN SELECT DISTINCT l.object_key FROM jsonb_populate_recordset(NULL::studio.studio_knowledge_media_links,
      archive->'studio.studio_knowledge_media_links') l ORDER BY l.object_key LOOP
      IF NOT pg_try_advisory_xact_lock(hashtextextended('studio-erasure-object:'||frame.object_key,0)) THEN
        RAISE EXCEPTION 'Subject attachment has concurrent writes' USING ERRCODE='55P03';
      END IF;
    END LOOP;
    -- The Location fence protects the selected rows. Hold inbound FK targets
    -- against cross-Location writes, and check mutable media under object locks.
    media:=studio.studio_subject_bin_media(p_location,archive->'studio.studio_knowledge_media_links',true);
    archive:=jsonb_set(archive,ARRAY['studio.studio_media_objects'],media);
    FOR item IN
      SELECT r.*,NOT EXISTS (SELECT FROM pg_trigger t WHERE t.tgrelid=r.relation
        AND t.tgname='studio_lock_knowledge_erasure_write' AND t.tgenabled IN ('O','A')) AS missing_write_fence
      FROM studio.studio_knowledge_subject_bin_relations() r
      WHERE r.relation<>'studio.studio_media_objects'::regclass
      ORDER BY r.restore_order
    LOOP
      recheck_archive:=recheck_archive OR item.missing_write_fence;
      IF jsonb_array_length(archive->item.relation::text)=0 OR (NOT item.missing_write_fence AND NOT EXISTS (
        SELECT FROM pg_constraint f WHERE f.contype='f' AND f.confrelid=item.relation
      )) THEN CONTINUE; END IF;
      EXECUTE format('SELECT 1 FROM %1$s r JOIN jsonb_populate_recordset(NULL::%1$s,$1) archived ON %2$s
        WHERE r.location_id=$2 FOR UPDATE OF r NOWAIT',item.relation,studio.studio_subject_bin_pk_match(item.relation))
        USING archive->item.relation::text,p_location;
    END LOOP;
    -- These ledgers can change job ownership without a write to the job itself.
    -- Production synthesis reservations hold the job row lock.
    IF EXISTS (
      SELECT FROM jsonb_array_elements(archive->'studio.studio_jobs') row_value
      WHERE EXISTS (SELECT FROM studio.studio_ai_attempts a WHERE a.job_id=(row_value->>'id')::uuid)
        OR EXISTS (SELECT FROM studio.studio_ai_usage u
          WHERE u.dispatch_key=(row_value->>'id')::uuid AND u.operation='crm.knowledge_synthesis')
    ) THEN
      RAISE EXCEPTION 'Subject work history changed' USING ERRCODE='40001';
    END IF;
    -- Keep the full validation if a later archive relation lacks the fence.
    IF recheck_archive THEN
      locked_archive:=studio.studio_knowledge_subject_bin_archive(p_location,p_subject);
      IF locked_archive IS DISTINCT FROM archive THEN
        RAISE EXCEPTION 'Subject contents changed' USING ERRCODE='40001';
      END IF;
    END IF;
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

-- Late job results and other guarded writers use the same reference grammar
-- as preview. Skip content extraction in Locations without reserved addresses.
CREATE OR REPLACE FUNCTION studio.studio_guard_knowledge_subject_bin_address()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NOT EXISTS (SELECT FROM studio.studio_knowledge_subject_bin_addresses WHERE location_id=NEW.location_id) THEN
    RETURN NEW;
  END IF;
  IF EXISTS (
    SELECT FROM studio.studio_subject_bin_reference_ids(to_jsonb(NEW)) ref(id)
    JOIN studio.studio_knowledge_subject_bin_addresses a ON (a.location_id,a.address)=(NEW.location_id,ref.id)
  ) THEN RAISE EXCEPTION 'Knowledge subject address unavailable' USING ERRCODE='P0002'; END IF;
  RETURN NEW;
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
