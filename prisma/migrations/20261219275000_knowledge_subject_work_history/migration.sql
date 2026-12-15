-- These addresses establish a second subject's ownership even when the row
-- under inspection also names the subject being removed. Include map keys
-- (overview stamps) and typed citation tokens as well as plain UUID values.
CREATE FUNCTION studio.studio_subject_bin_reference_ids(p_data jsonb)
RETURNS SETOF uuid LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT DISTINCT coalesce(m[1],m[2])::uuid FROM regexp_matches(p_data::text,
    '"(?:f:)?([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})"|\[t:([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\]', 'g') m
$$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_subject_mentions(p_data jsonb,p_addresses jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT EXISTS (
    SELECT FROM jsonb_path_query(p_data,'strict $.** ? (@.type() == "string")') AS value
    WHERE p_addresses ? (value #>> '{}')
      OR (left(value #>> '{}',2)='f:' AND p_addresses ? substr(value #>> '{}',3))
  ) OR EXISTS (SELECT FROM studio.studio_subject_bin_reference_ids(p_data) ref WHERE p_addresses ? ref::text)
$$;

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
  SELECT CASE
    WHEN c.insight_id IS NOT NULL THEN owned.insights ? c.insight_id::text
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
      AND owned.watches ? (c.request->>'watch')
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
      OR (c.request->>'kind'='takeaway' AND owned.insights ? (c.request->>'target'))
    WHEN action IN ('update.discuss','startRetireCascade') OR (action IS NULL AND c.request ? 'updateId') THEN EXISTS (
      SELECT FROM jsonb_array_elements(p_archive->'studio.studio_knowledge_updates') u
      WHERE u->>'id'=coalesce(c.request->>'updateId',c.request->>'update'))
    WHEN action='authorize_paste_budget' THEN owned.jobs ? (c.request->>'jobId')
    WHEN action IN ('knowledge.ask','knowledge.setup','knowledge.learn_project','knowledge.register_project',
        'knowledge.learn_project_topic','discovery.run','discovery.setup','suggestion.weekly',
        'suggestion.dismiss','suggestion.reference','suggestion.auto','suggestion.ask',
        'maintenance.start','maintenance.schedule','maintenance.summaries','maintenance.facts',
        'maintenance.approve','maintenance.dismiss','consolidateCategories')
      THEN c.request->>'subject'=p_subject::text
    ELSE false
  END
  AND (c.result->>'jobId' IS NULL OR owned.jobs ? (c.result->>'jobId'))
  AND NOT studio.studio_subject_bin_has_other_scope(c.location_id,p_subject,jsonb_build_array(c.request,c.result))
  FROM (SELECT c.request->>'action' AS action) command
  CROSS JOIN LATERAL (SELECT
    ARRAY(SELECT j->>'id' FROM jsonb_array_elements(p_archive->'studio.studio_jobs') j) AS job_ids,
    ARRAY(SELECT w->>'id' FROM jsonb_array_elements(p_archive->'studio.studio_knowledge_watches') w) AS watch_ids,
    ARRAY(SELECT i->>'id' FROM jsonb_array_elements(p_archive->'studio.studio_knowledge_insights') i) AS insight_ids) ids
  CROSS JOIN LATERAL (SELECT to_jsonb(ids.job_ids) AS jobs,to_jsonb(ids.watch_ids) AS watches,to_jsonb(ids.insight_ids) AS insights) owned
$$;

REVOKE ALL ON FUNCTION studio.studio_subject_bin_reference_ids(jsonb),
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
