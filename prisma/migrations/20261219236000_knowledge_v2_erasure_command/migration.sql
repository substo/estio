-- Erasure follows stored provenance. IDs and revision tuples are kept in the ledger after their bytes are removed.
CREATE FUNCTION studio.studio_knowledge_erasure_graph(p_location text,p_kind text,p_original uuid)
RETURNS TABLE(kind text,address text) LANGUAGE sql STABLE SET search_path='' AS $$
WITH RECURSIVE
bindings AS MATERIALIZED (
  SELECT id,subject_id,original_watch_id,original_library_id FROM studio.studio_knowledge_subject_sources WHERE location_id=p_location
), revisions AS MATERIALIZED (
  SELECT statement_id,revision_no,statement_id||'/'||revision_no AS address
  FROM studio.studio_knowledge_statement_revisions WHERE location_id=p_location
), evidence AS MATERIALIZED (
  SELECT e.*,e.statement_id||'/'||e.revision_no||'/'||e.evidence_id AS address
  FROM studio.studio_knowledge_statement_evidence e WHERE location_id=p_location
), changes AS MATERIALIZED (
  SELECT * FROM studio.studio_knowledge_changes WHERE location_id=p_location
), excerpts AS MATERIALIZED (
  SELECT a.id,x.position,x.meta,a.source_binding_id AS binding
  FROM studio.studio_knowledge_excerpt_addresses a LEFT JOIN studio.studio_knowledge_excerpts x
    ON (a.location_id,a.id)=(x.location_id,x.id)
  WHERE a.location_id=p_location
), object_refs(kind,owner_id,bucket,key) AS (
  SELECT 'upload',u.id,u.bucket_id,u.object_key FROM studio.studio_uploads u WHERE u.location_id=p_location
  UNION ALL SELECT 'upload',u.id,m.bucket_id,m.object_key FROM studio.studio_uploads u JOIN studio.studio_media_objects m
    ON (m.location_id,m.id)=(u.location_id,u.media_object_id) WHERE u.location_id=p_location
  UNION ALL SELECT 'library',f.record_id,m.bucket_id,m.object_key FROM studio.studio_legacy_files f JOIN studio.studio_media_objects m
    ON (m.location_id,m.id)=(f.location_id,f.media_object_id) WHERE f.location_id=p_location
  UNION ALL SELECT 'transcription',f.transcription_id,f.bucket_id,f.object_key FROM studio.studio_video_frames f WHERE f.location_id=p_location
  UNION ALL SELECT 'transcription',f.transcription_id,m.bucket_id,m.object_key
    FROM studio.studio_video_frames f JOIN studio.studio_media_objects m
      ON (m.location_id,m.id)=(f.location_id,f.media_object_id) WHERE f.location_id=p_location
  UNION ALL SELECT origin.kind,m.ref_id,m.bucket_id,m.object_key FROM studio.studio_knowledge_media_links m
    CROSS JOIN (VALUES ('library'),('excerpt')) origin(kind) WHERE m.location_id=p_location
), origins(kind,address) AS (
  SELECT 'paste',id::text FROM studio.studio_knowledge_paste_submissions WHERE location_id=p_location AND id=p_original
  UNION ALL SELECT 'watch',id::text FROM studio.studio_knowledge_watches WHERE location_id=p_location AND id=p_original
  UNION ALL SELECT 'watch',original_watch_id::text FROM bindings WHERE original_watch_id=p_original
  UNION ALL SELECT 'library',id::text FROM studio.studio_records
    WHERE location_id=p_location AND id=p_original AND kind IN ('reference','channel')
  UNION ALL SELECT 'library',record_id::text FROM studio.studio_knowledge_removed_library
    WHERE location_id=p_location AND record_id=p_original
  UNION ALL SELECT 'library',original_library_id::text FROM bindings WHERE original_library_id=p_original
), edges(a_kind,a_id,b_kind,b_id) AS MATERIALIZED (
  SELECT 'paste',v.submission_id::text,'paste_version',v.id::text FROM studio.studio_knowledge_paste_versions v WHERE v.location_id=p_location
  UNION ALL SELECT 'paste_version',r.version_id::text,'job',r.job_id::text
    FROM studio.studio_knowledge_paste_runs r WHERE r.location_id=p_location
  UNION ALL SELECT 'paste_version',c.paste_version_id::text,'change',c.id::text FROM changes c WHERE c.paste_version_id IS NOT NULL
  UNION ALL SELECT 'paste_version',a.paste_version_id::text,'citation',a.statement_id||'/'||a.revision_no||'/'||a.evidence_id
    FROM studio.studio_knowledge_quote_anchors a WHERE a.location_id=p_location AND a.paste_version_id IS NOT NULL
  UNION ALL SELECT 'paste',e.payload->>'submissionId','citation',e.address FROM evidence e WHERE e.payload ? 'submissionId'
  UNION ALL SELECT 'paste_version',e.payload->>'sourceRevisionId','citation',e.address FROM evidence e WHERE e.payload ? 'sourceRevisionId'
  UNION ALL SELECT 'watch',b.original_watch_id::text,'binding',b.id::text FROM bindings b WHERE b.original_watch_id IS NOT NULL
  UNION ALL SELECT 'watch',s.original_watch_id::text,'source_suggestion',s.id::text
    FROM studio.studio_knowledge_source_suggestions s WHERE s.location_id=p_location AND s.original_watch_id IS NOT NULL
  UNION ALL SELECT 'watch',r.payload#>>'{knowledgeWatch,id}','library',r.id::text
    FROM studio.studio_records r WHERE r.location_id=p_location AND r.kind='reference' AND r.payload->'knowledgeWatch' ? 'id'
  UNION ALL SELECT 'watch',r.original_watch_id::text,'library',r.record_id::text
    FROM studio.studio_knowledge_removed_library r WHERE r.location_id=p_location AND r.original_watch_id IS NOT NULL
  UNION ALL SELECT 'library',b.original_library_id::text,'binding',b.id::text FROM bindings b WHERE b.original_library_id IS NOT NULL
  UNION ALL SELECT 'binding',a.source_binding_id::text,'excerpt',a.id::text
    FROM studio.studio_knowledge_excerpt_addresses a WHERE a.location_id=p_location
  UNION ALL SELECT 'library',x.position->>'recordId','excerpt',x.id::text FROM excerpts x WHERE x.position ? 'recordId'
  UNION ALL SELECT 'watch',x.meta#>>'{knowledgeWatch,id}','excerpt',x.id::text FROM excerpts x WHERE x.meta->'knowledgeWatch' ? 'id'
  UNION ALL SELECT 'excerpt',e.excerpt_id::text,'citation',e.address FROM evidence e WHERE e.excerpt_id IS NOT NULL
  UNION ALL SELECT 'library',e.source_id::text,'citation',e.address FROM evidence e WHERE e.source_id IS NOT NULL
  UNION ALL SELECT 'library',c.source_position->>'recordId','citation',c.statement_id||'/'||c.revision_no||'/'||c.evidence_id
    FROM studio.studio_knowledge_citation_snapshots c WHERE c.location_id=p_location AND c.source_position ? 'recordId'
  UNION ALL SELECT 'binding',c.source_binding_id::text,'citation',c.statement_id||'/'||c.revision_no||'/'||c.evidence_id
    FROM studio.studio_knowledge_citation_snapshots c WHERE c.location_id=p_location AND c.source_binding_id IS NOT NULL
  UNION ALL SELECT 'citation',e.address,'revision',e.statement_id||'/'||e.revision_no FROM evidence e
  UNION ALL SELECT 'citation',e.address,'legacy_evidence',e.legacy_evidence_id::text FROM evidence e WHERE e.legacy_evidence_id IS NOT NULL
  UNION ALL SELECT 'excerpt',e.excerpt_id::text,'legacy_evidence',e.id::text
    FROM studio.studio_knowledge_evidence e WHERE e.location_id=p_location
  UNION ALL SELECT 'library',e.source_id::text,'legacy_evidence',e.id::text
    FROM studio.studio_knowledge_evidence e WHERE e.location_id=p_location
  UNION ALL SELECT 'legacy_evidence',e.id::text,'legacy_insight',e.insight_id::text
    FROM studio.studio_knowledge_evidence e WHERE e.location_id=p_location
  UNION ALL SELECT 'library',s.source_id::text,'legacy_insight',s.id::text
    FROM studio.studio_knowledge_insights s WHERE s.location_id=p_location
  UNION ALL SELECT 'library',s.source_id::text,'revision',s.id||'/'||s.head_revision
    FROM studio.studio_knowledge_statements s WHERE s.location_id=p_location
  UNION ALL SELECT 'legacy_insight',s.legacy_insight_id::text,'revision',s.id||'/'||s.head_revision
    FROM studio.studio_knowledge_statements s WHERE s.location_id=p_location AND s.legacy_insight_id IS NOT NULL
  UNION ALL SELECT 'revision',r.address,'statement',r.statement_id::text FROM revisions r
  -- Follow forward copies and associated replay receipts. Do not mark the earlier input as erased.
  UNION ALL SELECT 'revision',f.statement_id||'/'||coalesce(f.previous_revision,f.new_revision),'change',f.change_id::text
    FROM studio.studio_knowledge_change_effects f WHERE f.location_id=p_location
  UNION ALL SELECT 'revision',f.statement_id||'/'||f.new_revision,'change',f.change_id::text
    FROM studio.studio_knowledge_change_effects f WHERE f.location_id=p_location
  UNION ALL SELECT 'change',f.change_id::text,'revision',f.statement_id||'/'||f.new_revision
    FROM studio.studio_knowledge_change_effects f WHERE f.location_id=p_location
  UNION ALL SELECT 'change',c.reverts_change_id::text,'change',c.id::text FROM changes c WHERE c.reverts_change_id IS NOT NULL
  UNION ALL SELECT 'change',c.id::text,'receipt',c.idempotency_key FROM changes c
  UNION ALL SELECT 'change',c.id::text,'change_request',c.request_id::text FROM changes c
  UNION ALL SELECT 'excerpt',v.value->>'excerptId','change',c.id::text FROM changes c
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(c.receipt->'evidence')='array'
      THEN c.receipt->'evidence' ELSE '[]' END) v WHERE v.value ? 'excerptId'
  UNION ALL SELECT 'revision',v.key||'/'||v.value,'change',c.id::text FROM changes c
    CROSS JOIN LATERAL jsonb_each_text(CASE WHEN jsonb_typeof(c.receipt#>'{input,baseVersions}')='object'
      THEN c.receipt#>'{input,baseVersions}' ELSE '{}' END) v
  UNION ALL SELECT 'revision',v.key||'/'||v.value,'comparison',r.job_id::text FROM studio.studio_knowledge_paste_runs r
    CROSS JOIN LATERAL jsonb_each_text(r.compared_heads) v WHERE r.location_id=p_location
  UNION ALL SELECT 'revision',v.key||'/'||v.value,'comparison_section',p.version_id||'/'||p.ordinal
    FROM studio.studio_knowledge_paste_sections p
    CROSS JOIN LATERAL jsonb_each_text(coalesce(p.outcomes->'comparedVersions','{}')) v WHERE p.location_id=p_location
  UNION ALL SELECT 'comparison_section',p.version_id||'/'||p.ordinal,'receipt',proposal->>'proposalId'
    FROM studio.studio_knowledge_paste_sections p CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(p.outcomes->'proposals')='array' THEN p.outcomes->'proposals' ELSE '[]' END) proposal
    WHERE p.location_id=p_location
  UNION ALL SELECT 'comparison_section',p.version_id||'/'||p.ordinal,'comparison',r.job_id::text
    FROM studio.studio_knowledge_paste_sections p JOIN studio.studio_knowledge_paste_runs r USING(location_id,version_id)
    WHERE p.location_id=p_location
  UNION ALL SELECT 'comparison',r.job_id::text,'job',r.job_id::text FROM studio.studio_knowledge_paste_runs r WHERE r.location_id=p_location
  UNION ALL SELECT 'receipt',x.position->>'proposalId','excerpt',x.id::text FROM excerpts x
    WHERE x.meta->>'origin'='review_edit' AND x.position ? 'proposalId'
  UNION ALL SELECT 'change_request',x.position->>'requestId','excerpt',x.id::text FROM excerpts x
    WHERE x.meta->>'origin'='review_edit' AND x.position ? 'requestId'
  UNION ALL SELECT 'change',t.discussion_id::text,'turn',t.request_id::text
    FROM studio.studio_knowledge_answer_turns t WHERE t.location_id=p_location AND t.discussion_id IS NOT NULL
  UNION ALL SELECT 'citation',concat_ws('/',ref->>'statementId',ref->>'revision',ref->>'evidenceId'),'turn',t.request_id::text
    FROM studio.studio_knowledge_answer_turns t CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(t.answer->'claims')='array' THEN t.answer->'claims' ELSE '[]' END) ref WHERE t.location_id=p_location
  UNION ALL SELECT 'turn',d.turn_id::text,'receipt',d.receipt_id::text
    FROM studio.studio_knowledge_owner_decisions d WHERE d.location_id=p_location
  UNION ALL SELECT 'receipt',d.receipt_id::text,'turn',d.turn_id::text
    FROM studio.studio_knowledge_owner_decisions d WHERE d.location_id=p_location
  UNION ALL SELECT 'receipt',c.idempotency_key,'change',c.id::text FROM changes c
  UNION ALL SELECT 'turn',x.position->>'turnId','excerpt',x.id::text FROM excerpts x
    WHERE x.meta->>'origin'='owner_decision' AND x.position ? 'turnId'
  UNION ALL SELECT 'turn',t.request_id::text,'job',t.job_id::text FROM studio.studio_knowledge_answer_turns t WHERE t.location_id=p_location
  UNION ALL SELECT 'receipt',n.receipt_id::text,'job',n.job_id::text
    FROM studio.studio_knowledge_change_notices n WHERE n.location_id=p_location
  UNION ALL SELECT 'library',i.source_id::text,'job',i.job_id::text FROM studio.studio_knowledge_agent_intakes i WHERE i.location_id=p_location
  UNION ALL SELECT 'excerpt',i.source_id::text,'job',i.job_id::text FROM studio.studio_knowledge_agent_intakes i WHERE i.location_id=p_location
  UNION ALL SELECT 'library',u.record_id::text,'upload',u.id::text FROM studio.studio_uploads u WHERE u.location_id=p_location
  UNION ALL SELECT o.kind,o.owner_id::text,'object',encode(sha256(convert_to(jsonb_build_array(o.bucket,o.key)::text,'UTF8')),'hex')
    FROM object_refs o WHERE o.key IS NOT NULL
  UNION ALL SELECT 'library',t.record_id::text,'transcription',t.id::text FROM studio.studio_video_transcriptions t WHERE t.location_id=p_location
  UNION ALL SELECT 'transcription',t.id::text,'job',t.job_id::text FROM studio.studio_video_transcriptions t WHERE t.location_id=p_location AND t.job_id IS NOT NULL
  UNION ALL SELECT 'library',o.source_id::text,'outline',o.id::text FROM studio.studio_knowledge_outlines o WHERE o.location_id=p_location
  UNION ALL SELECT 'library',r.request->>'sourceId','extraction_review',r.id::text FROM studio.studio_idea_reviews r
    WHERE r.location_id=p_location AND r.workflow='knowledge_extract' AND r.request ? 'sourceId'
  UNION ALL SELECT 'outline',r.snapshot->>'inputId','extraction_review',r.id::text FROM studio.studio_idea_reviews r
    WHERE r.location_id=p_location AND r.workflow='knowledge_extract' AND r.snapshot->>'mode'='outline'
  UNION ALL SELECT 'extraction_review',r.id::text,'job',r.job_id::text FROM studio.studio_idea_reviews r WHERE r.location_id=p_location
  UNION ALL SELECT 'extraction_review',f.review_id::text,'legacy_insight',f.insight_id::text
    FROM studio.studio_knowledge_extraction_findings f WHERE f.location_id=p_location AND NOT f.reused
  UNION ALL SELECT 'change',e.added_by_change_id::text,'entity',e.entity_id::text
    FROM studio.studio_knowledge_statement_entities e WHERE e.location_id=p_location
  UNION ALL SELECT 'legacy_insight',e.insight_id::text,'entity',e.entity_id::text
    FROM studio.studio_knowledge_insight_entities e WHERE e.location_id=p_location
  UNION ALL SELECT 'library',r.anchor_id::text,'job',r.job_id::text FROM studio.studio_related_runs r WHERE r.location_id=p_location
  UNION ALL SELECT 'library',r.record_id::text,'job',r.job_id::text FROM studio.studio_library_summary_requests r WHERE r.location_id=p_location
  UNION ALL SELECT 'library',i.record_id::text,'job',w.id::text FROM studio.studio_knowledge_imports i
    CROSS JOIN LATERAL unnest(ARRAY[i.body_job_id,i.slides_job_id]) w(id) WHERE i.location_id=p_location AND w.id IS NOT NULL
  UNION ALL SELECT key.kind,j.payload->>key.field,'job',j.id::text FROM studio.studio_jobs j
    CROSS JOIN (VALUES ('library','recordId'),('library','sourceId'),('excerpt','sourceId'),('watch','watchId'),
      ('outline','outlineId'),('upload','uploadId'),('transcription','transcriptionId'),('paste','pasteSubmissionId'),
      ('paste_version','sourceRevisionId'),('turn','answerId')) key(kind,field)
    WHERE j.location_id=p_location AND j.payload ? key.field
  UNION ALL SELECT 'job',j.id::text,'device',j.device_id::text FROM studio.studio_jobs j
    WHERE j.location_id=p_location AND j.device_id IS NOT NULL
  UNION ALL SELECT 'revision',w.statement_id||'/'||w.revision_no,'device',w.device_id::text
    FROM studio.studio_knowledge_embedding_work w WHERE w.location_id=p_location AND w.device_id IS NOT NULL
  UNION ALL SELECT 'topic',t.subject_id::text,'turn',t.request_id::text FROM studio.studio_knowledge_answer_turns t
    JOIN studio.studio_jobs j ON (j.location_id,j.id)=(t.location_id,t.job_id)
    WHERE t.location_id=p_location AND t.answer IS NULL AND j.status IN ('queued','running')
  UNION ALL SELECT 'statement',s.id::text,'topic',s.topic_id::text FROM studio.studio_knowledge_statements s
    WHERE s.location_id=p_location AND s.topic_id IS NOT NULL
  UNION ALL SELECT 'revision',c.key||'/'||c.value,'topic',o.topic_id::text FROM studio.studio_knowledge_overview_stamps o
    CROSS JOIN LATERAL jsonb_each_text(coalesce(o.children->'statements','{}')) c WHERE o.location_id=p_location
  UNION ALL SELECT 'topic',c.key,'topic',o.topic_id::text FROM studio.studio_knowledge_overview_stamps o
    CROSS JOIN LATERAL jsonb_each_text(coalesce(o.children->'topics','{}')) c WHERE o.location_id=p_location
  UNION ALL SELECT 'topic',t.id::text,'topic',t.parent_id::text FROM studio.studio_knowledge_topics t
    WHERE t.location_id=p_location AND t.parent_id IS NOT NULL
  UNION ALL SELECT 'topic',j.payload->>'topicId','job',j.id::text FROM studio.studio_jobs j
    WHERE j.location_id=p_location AND j.payload ? 'overviewChildren' AND j.payload ? 'topicId'
  UNION ALL SELECT 'topic',b.topic_id::text,'job',b.generated_by_job_id::text FROM studio.studio_knowledge_briefs b
    WHERE b.location_id=p_location AND b.generated_by_job_id IS NOT NULL
  UNION ALL SELECT 'topic',b.topic_id::text,'job',b.feature_card_job_id::text FROM studio.studio_knowledge_briefs b
    WHERE b.location_id=p_location AND b.feature_card_job_id IS NOT NULL
  UNION ALL SELECT 'job',c.job_id::text,'cascade',c.id::text FROM studio.studio_knowledge_cascades c
    WHERE c.location_id=p_location AND c.job_id IS NOT NULL
  UNION ALL SELECT 'statement',c.insight_id::text,'cascade',c.id::text FROM studio.studio_knowledge_cascades c
    WHERE c.location_id=p_location AND c.insight_id IS NOT NULL
  UNION ALL SELECT 'topic',c.target_id::text,'cascade',c.id::text FROM studio.studio_knowledge_cascades c
    WHERE c.location_id=p_location AND c.target_kind='topic'
), affected(kind,address) AS (
  SELECT o.kind,o.address FROM origins o WHERE (o.kind,o.address)=(p_kind,p_original::text)
  UNION
  SELECT e.b_kind,e.b_id FROM affected a JOIN edges e ON (e.a_kind,e.a_id)=(a.kind,a.address) WHERE e.b_id IS NOT NULL
)
SELECT * FROM affected
$$;

-- Only content-free keys from known stores can enter the ledger or cross the restore boundary.
CREATE FUNCTION studio.studio_valid_knowledge_erasure_address(p_kind text,p_address text)
RETURNS boolean LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
  SELECT CASE
    WHEN p_kind IN ('revision','comparison_section') THEN p_address ~ ('^'||u||'/[0-9]{1,19}$')
    WHEN p_kind='citation' THEN p_address ~ ('^'||u||'/[0-9]{1,19}/'||u||'$')
    WHEN p_kind='receipt' THEN p_address ~ ('^(undo:)?'||u||'$')
    WHEN p_kind='object' THEN p_address ~ '^[0-9a-f]{64}$'
    WHEN p_kind IN ('paste','paste_version','watch','library','binding','excerpt','legacy_evidence','legacy_insight',
        'statement','change','change_request','turn','job','upload','transcription','outline','device','topic','cascade','comparison',
        'entity','extraction_review','source_suggestion')
      THEN p_address ~ ('^'||u||'$')
    ELSE false END
  FROM (VALUES ('[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}')) AS pattern(u)
$$;

ALTER TABLE studio.studio_knowledge_erasure_dependencies ADD CHECK (studio.studio_valid_knowledge_erasure_address(kind,address));

CREATE FUNCTION studio.studio_knowledge_erasure_actor(p_location text,p_app text,p_user text)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
  -- Canonical Studio authority maps a Location ADMIN to 'owner'. A designated decision maker cannot erase.
  PERFORM 1 FROM studio.studio_location_members m
    WHERE (m.location_id,m.location_app,m.clerk_user_id,m.role)=(p_location,p_app,p_user,'owner') FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Location owner required' USING ERRCODE='42501'; END IF;
END $$;

CREATE FUNCTION studio.studio_knowledge_erasure_impact(p_location text,p_kind text,p_original uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
WITH g AS MATERIALIZED (
  SELECT * FROM studio.studio_knowledge_erasure_graph(p_location,p_kind,p_original)
), counts AS (
  SELECT kind,count(*) AS total FROM g GROUP BY kind
), scope AS (
  SELECT p.subject_id FROM studio.studio_knowledge_paste_submissions p JOIN g ON (g.kind,g.address)=('paste',p.id::text)
  WHERE p.location_id=p_location
  UNION SELECT w.subject_id FROM studio.studio_knowledge_watches w JOIN g ON (g.kind,g.address)=('watch',w.id::text)
  WHERE w.location_id=p_location
  UNION SELECT b.subject_id FROM studio.studio_knowledge_subject_sources b JOIN g ON (g.kind,g.address)=('binding',b.id::text)
  WHERE b.location_id=p_location
  UNION SELECT t.subject_id FROM studio.studio_knowledge_answer_turns t JOIN g ON (g.kind,g.address)=('turn',t.request_id::text)
  WHERE t.location_id=p_location
  UNION SELECT s.subject_id FROM studio.studio_knowledge_statements s JOIN g ON (g.kind,g.address)=('statement',s.id::text)
  WHERE s.location_id=p_location
), versions(kind,address,version) AS (
  SELECT g.kind,g.address,p.ctid::text FROM studio.studio_knowledge_paste_submissions p JOIN g ON (g.kind,g.address)=('paste',p.id::text)
  WHERE p.location_id=p_location
  UNION ALL SELECT g.kind,g.address||'/'||p.ordinal,p.ctid::text FROM studio.studio_knowledge_paste_sections p
    JOIN g ON (g.kind,g.address)=('paste_version',p.version_id::text) WHERE p.location_id=p_location
  UNION ALL SELECT g.kind,g.address,p.ctid::text FROM studio.studio_knowledge_paste_runs p
    JOIN g ON (g.kind,g.address)=('paste',p.submission_id::text) WHERE p.location_id=p_location
  UNION ALL SELECT g.kind,g.address,r.ctid::text FROM studio.studio_records r JOIN g ON (g.kind,g.address)=('library',r.id::text)
    WHERE r.location_id=p_location
  UNION ALL SELECT g.kind,g.address,u.ctid::text FROM studio.studio_uploads u JOIN g ON (g.kind,g.address)=('upload',u.id::text)
    WHERE u.location_id=p_location
  UNION ALL SELECT g.kind,g.address,w.ctid::text FROM studio.studio_knowledge_watches w JOIN g ON (g.kind,g.address)=('watch',w.id::text)
    WHERE w.location_id=p_location
  UNION ALL SELECT g.kind,g.address,b.ctid::text FROM studio.studio_knowledge_subject_sources b
    JOIN g ON (g.kind,g.address)=('binding',b.id::text) WHERE b.location_id=p_location
  UNION ALL SELECT g.kind,g.address,s.ctid::text FROM studio.studio_knowledge_statements s JOIN g ON (g.kind,g.address)=('statement',s.id::text)
    WHERE s.location_id=p_location
  UNION ALL SELECT g.kind,g.address,c.ctid::text FROM studio.studio_knowledge_changes c JOIN g ON (g.kind,g.address)=('change',c.id::text)
    WHERE c.location_id=p_location
  UNION ALL SELECT g.kind,g.address,t.ctid::text FROM studio.studio_knowledge_answer_turns t JOIN g ON (g.kind,g.address)=('turn',t.request_id::text)
    WHERE t.location_id=p_location
  UNION ALL SELECT g.kind,g.address,j.ctid::text FROM studio.studio_jobs j JOIN g ON (g.kind,g.address)=('job',j.id::text)
    WHERE j.location_id=p_location
  UNION ALL SELECT g.kind,g.address,b.ctid::text FROM studio.studio_knowledge_briefs b JOIN g ON (g.kind,g.address)=('topic',b.topic_id::text)
    WHERE b.location_id=p_location
  UNION ALL SELECT g.kind,g.address||'/'||o.generation,o.ctid::text FROM studio.studio_knowledge_overview_stamps o
    JOIN g ON (g.kind,g.address)=('topic',o.topic_id::text) WHERE o.location_id=p_location
  UNION ALL SELECT 'embedding_work',g.address||'/'||w.generation_id||'/'||w.passage_no,w.ctid::text
    FROM studio.studio_knowledge_embedding_work w
    JOIN g ON (g.kind,g.address)=('revision',w.statement_id||'/'||w.revision_no) WHERE w.location_id=p_location
)
SELECT CASE WHEN NOT EXISTS (SELECT FROM g) THEN NULL ELSE jsonb_build_object(
  'version',1,'kind',p_kind,'originalId',p_original,'counts',(SELECT jsonb_object_agg(kind,total) FROM counts),
  'subjectIds',to_jsonb(ARRAY(SELECT subject_id FROM scope WHERE subject_id IS NOT NULL ORDER BY subject_id)),
  'stamp',encode(sha256(convert_to(jsonb_build_array(1,p_location,p_kind,p_original,
    (SELECT jsonb_agg(jsonb_build_array(kind,address) ORDER BY kind,address) FROM g),
    (SELECT jsonb_agg(jsonb_build_array(kind,address,version) ORDER BY kind,address,version) FROM versions)
  )::text,'UTF8')),'hex')) END
$$;

CREATE FUNCTION studio.studio_preview_knowledge_erasure(p_location text,p_app text,p_user text,p_kind text,p_original uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM studio.studio_knowledge_erasure_actor(p_location,p_app,p_user);
  RETURN studio.studio_knowledge_erasure_impact(p_location,p_kind,p_original);
END $$;

-- Every store which can add a dependency takes a shared transaction lock before its write.
-- Erasure takes the same lock exclusively. A busy Location gets a retryable 55P03.
CREATE FUNCTION studio.studio_lock_knowledge_erasure(p_location text)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtextextended('knowledge-erasure:'||p_location,0)) THEN
    RAISE EXCEPTION 'Knowledge erasure has concurrent writes' USING ERRCODE='55P03';
  END IF;
END $$;

CREATE FUNCTION studio.studio_lock_knowledge_erasure_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE old_location text; new_location text;
BEGIN
  IF TG_TABLE_SCHEMA='public' THEN
    IF TG_OP<>'INSERT' THEN old_location:=OLD."locationId"; END IF;
    IF TG_OP<>'DELETE' THEN new_location:=NEW."locationId"; END IF;
  ELSIF TG_TABLE_NAME='studio_source_details_comments' THEN
    SELECT location_id INTO old_location FROM studio.studio_jobs WHERE id=CASE WHEN TG_OP='DELETE' THEN OLD.job_id ELSE NEW.job_id END;
  ELSE
    IF TG_OP<>'INSERT' THEN old_location:=OLD.location_id; END IF;
    IF TG_OP<>'DELETE' THEN new_location:=NEW.location_id; END IF;
  END IF;
  IF (old_location IS NOT NULL AND NOT pg_try_advisory_xact_lock_shared(hashtextextended('knowledge-erasure:'||old_location,0)))
    OR (new_location IS DISTINCT FROM old_location AND new_location IS NOT NULL
      AND NOT pg_try_advisory_xact_lock_shared(hashtextextended('knowledge-erasure:'||new_location,0))) THEN
    RAISE EXCEPTION 'Knowledge erasure has concurrent writes' USING ERRCODE='55P03';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;

DO $migration$
DECLARE target regclass;
BEGIN
  FOREACH target IN ARRAY ARRAY[
    'studio.studio_jobs','studio.studio_job_events','studio.studio_records','studio.studio_record_links',
    'studio.studio_uploads','studio.studio_legacy_files','studio.studio_media_objects','studio.studio_video_frames','studio.studio_video_transcriptions',
    'studio.studio_knowledge_watches','studio.studio_knowledge_subject_sources','studio.studio_knowledge_excerpt_addresses',
    'studio.studio_knowledge_excerpts','studio.studio_knowledge_insights','studio.studio_knowledge_evidence',
    'studio.studio_knowledge_statements','studio.studio_knowledge_statement_revisions','studio.studio_knowledge_statement_evidence',
    'studio.studio_knowledge_citation_snapshots','studio.studio_knowledge_quote_anchors',
    'studio.studio_knowledge_changes','studio.studio_knowledge_change_effects','studio.studio_knowledge_statement_links',
    'studio.studio_knowledge_paste_submissions','studio.studio_knowledge_paste_versions','studio.studio_knowledge_paste_units',
    'studio.studio_knowledge_paste_runs','studio.studio_knowledge_paste_sections','studio.studio_knowledge_cascades',
    'studio.studio_knowledge_answer_turns','studio.studio_knowledge_owner_decisions','studio.studio_knowledge_agent_intakes',
    'studio.studio_knowledge_change_notices','studio.studio_knowledge_imports','studio.studio_knowledge_overview_stamps',
    'studio.studio_knowledge_briefs','studio.studio_knowledge_topics','studio.studio_knowledge_outlines',
    'studio.studio_knowledge_embedding_work','studio.studio_knowledge_embedding_passages','studio.studio_knowledge_embedding_vectors',
    'studio.studio_knowledge_embedding_deltas','studio.studio_knowledge_media_links','studio.studio_knowledge_removed_library',
    'studio.studio_library_summary_requests','studio.studio_source_details_comments','studio.studio_knowledge_source_suggestions',
    'studio.studio_knowledge_commands','studio.studio_knowledge_updates','studio.studio_knowledge_reviews',
    'studio.studio_knowledge_import_notices','studio.studio_knowledge_outline_commands','studio.studio_knowledge_outline_retries',
    'studio.studio_idea_reviews','studio.studio_knowledge_extraction_findings','studio.studio_knowledge_extraction_applications',
    'studio.studio_knowledge_entities','studio.studio_knowledge_insight_entities','studio.studio_knowledge_statement_entities',
    'public."UserNotification"'
  ]::regclass[] LOOP
    EXECUTE format('CREATE TRIGGER studio_lock_knowledge_erasure_write BEFORE INSERT OR UPDATE OR DELETE ON %s
      FOR EACH ROW EXECUTE FUNCTION studio.studio_lock_knowledge_erasure_write()',target);
  END LOOP;
END $migration$;

CREATE FUNCTION studio.studio_knowledge_erasure_ids(p_location text,p_request uuid,p_kind text)
RETURNS uuid[] LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT ARRAY(SELECT d.address::uuid FROM studio.studio_knowledge_erasure_dependencies d
    WHERE (d.location_id,d.request_id,d.kind)=(p_location,p_request,p_kind) ORDER BY d.address)
$$;

CREATE FUNCTION studio.studio_scrub_knowledge_erasure_jobs(p_location text,p_jobs uuid[])
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  UPDATE studio.studio_jobs SET
    status='cancelled',payload='{}',result=NULL,route=NULL,lease_token=NULL,lease_owner=NULL,lease_expires_at=NULL,
    last_error_code='knowledge_erased',last_error_message=NULL,finished_at=clock_timestamp(),updated_at=clock_timestamp()
  WHERE location_id=p_location AND id=ANY(p_jobs);
  DELETE FROM studio.studio_knowledge_change_notices WHERE location_id=p_location AND job_id=ANY(p_jobs);
  DELETE FROM studio.studio_source_details_comments WHERE job_id=ANY(p_jobs);
  DELETE FROM studio.studio_job_events WHERE location_id=p_location AND job_id=ANY(p_jobs);
  DELETE FROM studio.studio_knowledge_agent_intakes WHERE location_id=p_location AND job_id=ANY(p_jobs);
END $$;

CREATE FUNCTION studio.studio_scrub_knowledge_erasure_originals(p_location text,p_request uuid)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE pastes uuid[]:=studio.studio_knowledge_erasure_ids(p_location,p_request,'paste');
  paste_versions uuid[]:=studio.studio_knowledge_erasure_ids(p_location,p_request,'paste_version');
  watches uuid[]:=studio.studio_knowledge_erasure_ids(p_location,p_request,'watch');
  bindings uuid[]:=studio.studio_knowledge_erasure_ids(p_location,p_request,'binding');
  library uuid[]:=studio.studio_knowledge_erasure_ids(p_location,p_request,'library');
  outlines uuid[]:=studio.studio_knowledge_erasure_ids(p_location,p_request,'outline');
  excerpts uuid[]:=studio.studio_knowledge_erasure_ids(p_location,p_request,'excerpt');
  media_ids uuid[]; record_id uuid; media_id uuid;
BEGIN
  UPDATE studio.studio_knowledge_paste_submissions SET removed_at=clock_timestamp(),binned_at=NULL,
    detached_at=NULL,lifecycle_version=lifecycle_version+1
  WHERE location_id=p_location AND id=ANY(pastes) AND removed_at IS NULL;
  UPDATE studio.studio_knowledge_paste_runs SET read_lease=NULL,staged='{}',redacted_units='{}',
    comparison_lease=NULL,searched=false,compared_heads='{}',next_ordinal=0
  WHERE location_id=p_location AND submission_id=ANY(pastes);
  DELETE FROM studio.studio_knowledge_paste_sections WHERE location_id=p_location AND version_id=ANY(paste_versions);
  DELETE FROM studio.studio_knowledge_paste_units WHERE location_id=p_location AND version_id=ANY(paste_versions);
  UPDATE studio.studio_knowledge_paste_versions SET sha256=decode(repeat('00',32),'hex'),byte_length=1
    WHERE location_id=p_location AND id=ANY(paste_versions);

  UPDATE studio.studio_knowledge_subject_sources SET name='Erased source',enabled=false,
    retired_at=coalesce(retired_at,clock_timestamp()),binned_at=NULL,detached_at=NULL,locator='{}',cursor=NULL,resume_enabled=false
    WHERE location_id=p_location AND id=ANY(bindings);
  UPDATE studio.studio_knowledge_excerpt_addresses SET removed_at=coalesce(removed_at,clock_timestamp()),restricted=true
    WHERE location_id=p_location AND id=ANY(excerpts);
  DELETE FROM studio.studio_knowledge_excerpts WHERE location_id=p_location AND id=ANY(excerpts);
  DELETE FROM studio.studio_knowledge_source_suggestions WHERE location_id=p_location
    AND id=ANY(studio.studio_knowledge_erasure_ids(p_location,p_request,'source_suggestion'));
  DELETE FROM studio.studio_knowledge_watches WHERE location_id=p_location AND id=ANY(watches);

  DELETE FROM studio.studio_knowledge_source_units WHERE location_id=p_location AND source_id=ANY(library);
  DELETE FROM studio.studio_knowledge_source_unit_sidecars WHERE location_id=p_location AND source_id=ANY(library);
  DELETE FROM studio.studio_knowledge_outline_commands WHERE location_id=p_location AND outline_id=ANY(outlines);
  DELETE FROM studio.studio_knowledge_outline_retries WHERE location_id=p_location AND outline_id=ANY(outlines);
  DELETE FROM studio.studio_knowledge_outlines WHERE location_id=p_location AND id=ANY(outlines);
  DELETE FROM studio.studio_idea_reviews WHERE location_id=p_location AND workflow='knowledge_extract'
    AND id=ANY(studio.studio_knowledge_erasure_ids(p_location,p_request,'extraction_review'));
  SELECT ARRAY(SELECT DISTINCT m.media_object_id FROM studio.studio_knowledge_media_links m
    WHERE m.location_id=p_location AND m.ref_id=ANY(library||excerpts) AND m.media_object_id IS NOT NULL) INTO media_ids;
  DELETE FROM studio.studio_knowledge_media_links WHERE location_id=p_location AND ref_id=ANY(library||excerpts);
  -- Reuse the Bin's reference-aware DB purge. Stamp only the selected Library record, keeping active scripts.
  FOREACH record_id IN ARRAY library LOOP
    UPDATE studio.studio_records SET bin_group=NULL WHERE location_id=p_location AND bin_group=record_id AND kind='content';
    UPDATE studio.studio_records SET deleted_at=coalesce(deleted_at,clock_timestamp()),bin_purge_started=true
      WHERE (location_id,id)=(p_location,record_id) AND kind IN ('reference','channel');
    IF FOUND AND NOT studio.studio_bin_purge_finish_before_knowledge('library',p_location,record_id,clock_timestamp()) THEN
      RAISE EXCEPTION 'Library original changed during erasure' USING ERRCODE='40001';
    END IF;
  END LOOP;
  FOREACH media_id IN ARRAY media_ids LOOP
    BEGIN
      DELETE FROM studio.studio_media_objects WHERE (location_id,id)=(p_location,media_id);
    EXCEPTION WHEN foreign_key_violation THEN
      -- A surviving reference owns this object. External inventory confirmation remains pending.
      NULL;
    END;
  END LOOP;
END $$;

CREATE FUNCTION studio.studio_rebuild_knowledge_erasure_head(p_location text,p_app text,p_user text,p_statement uuid)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE s studio.studio_knowledge_statements; ref record; next_rev bigint; new_levels jsonb;
BEGIN
  SELECT * INTO STRICT s FROM studio.studio_knowledge_statements WHERE (location_id,id)=(p_location,p_statement);
  IF s.status<>'approved' OR s.superseded_by IS NOT NULL THEN RETURN; END IF;
  -- Use one exact verified passage as the whole statement. Never reuse generated prose from the affected head.
  SELECT e.evidence_id,a.quote,e.authority,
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
  ORDER BY (a.paste_version_id IS NOT NULL OR x.id IS NOT NULL) DESC,e.evidence_id LIMIT 1;
  IF NOT FOUND THEN
    UPDATE studio.studio_knowledge_statements SET status='rejected',source_id=NULL,lens=NULL,payload='{}',unconfirmed=false
      WHERE (location_id,id)=(p_location,s.id);
    RETURN;
  END IF;
  new_levels:=studio.studio_validate_revision_reading_levels(ref.quote,studio.studio_knowledge_edit_levels(ref.quote),
    ARRAY[ref.evidence_id],true,ARRAY[ref.evidence_id]);
  next_rev:=studio.studio_knowledge_append_revision(p_location,s.id,ref.quote,new_levels,
    'current','Rebuilt from retained evidence','approved',p_app,p_user);
  -- Carry the surviving verified address, including its legacy ID and saved quote position.
  INSERT INTO studio.studio_knowledge_statement_evidence
    (location_id,statement_id,revision_no,evidence_id,legacy_evidence_id,excerpt_id,source_id,payload,snapshot,
      authority,relation,actor_clerk_user_id,actor_app,captured_at)
  SELECT location_id,statement_id,next_rev,evidence_id,legacy_evidence_id,excerpt_id,source_id,payload,snapshot,
    authority,relation,actor_clerk_user_id,actor_app,captured_at
  FROM studio.studio_knowledge_statement_evidence
  WHERE (location_id,statement_id,revision_no,evidence_id)=(p_location,s.id,s.head_revision,ref.evidence_id);
  INSERT INTO studio.studio_knowledge_quote_anchors
    (location_id,statement_id,revision_no,evidence_id,status,unit_kind,unit_id,excerpt_id,unit_hash,start_byte,end_byte,quote,
      native_position_verified,reason,created_at,paste_version_id,paste_ordinal)
  SELECT location_id,statement_id,next_rev,evidence_id,status,unit_kind,unit_id,excerpt_id,unit_hash,start_byte,end_byte,quote,
    native_position_verified,reason,created_at,paste_version_id,paste_ordinal
  FROM studio.studio_knowledge_quote_anchors
  WHERE (location_id,statement_id,revision_no,evidence_id)=(p_location,s.id,s.head_revision,ref.evidence_id);
  UPDATE studio.studio_knowledge_statements SET head_revision=next_rev,authority=ref.authority,source_id=NULL,
    lens=NULL,payload=CASE WHEN ref.restricted THEN '{"visibility":"restricted"}'::jsonb ELSE '{}'::jsonb END,
    unconfirmed=false WHERE (location_id,id)=(p_location,s.id);
END $$;

CREATE FUNCTION studio.studio_scrub_knowledge_erasure_history(p_location text,p_request uuid,p_app text,p_user text)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE changes uuid[]:=studio.studio_knowledge_erasure_ids(p_location,p_request,'change');
  turns uuid[]:=studio.studio_knowledge_erasure_ids(p_location,p_request,'turn');
  topics uuid[]:=studio.studio_knowledge_erasure_ids(p_location,p_request,'topic');
  legacy uuid[]:=studio.studio_knowledge_erasure_ids(p_location,p_request,'legacy_insight');
  statements uuid[]:=studio.studio_knowledge_erasure_ids(p_location,p_request,'statement');
  library uuid[]:=studio.studio_knowledge_erasure_ids(p_location,p_request,'library');
  jobs uuid[]:=studio.studio_knowledge_erasure_ids(p_location,p_request,'job');
  comparisons uuid[]:=studio.studio_knowledge_erasure_ids(p_location,p_request,'comparison');
  citations text[]; revisions text[]; receipts text[]; s record;
BEGIN
  SELECT ARRAY(SELECT address FROM studio.studio_knowledge_erasure_dependencies
    WHERE (location_id,request_id,kind)=(p_location,p_request,'citation')),
    ARRAY(SELECT address FROM studio.studio_knowledge_erasure_dependencies
      WHERE (location_id,request_id,kind)=(p_location,p_request,'revision')),
    ARRAY(SELECT address FROM studio.studio_knowledge_erasure_dependencies
      WHERE (location_id,request_id,kind)=(p_location,p_request,'receipt'))
    INTO citations,revisions,receipts;

  DELETE FROM studio.studio_knowledge_citation_snapshots
    WHERE location_id=p_location AND (statement_id||'/'||revision_no||'/'||evidence_id)=ANY(citations);
  DELETE FROM studio.studio_knowledge_quote_anchors
    WHERE location_id=p_location AND (statement_id||'/'||revision_no||'/'||evidence_id)=ANY(citations);
  DELETE FROM studio.studio_knowledge_statement_evidence
    WHERE location_id=p_location AND (statement_id||'/'||revision_no||'/'||evidence_id)=ANY(citations);

  UPDATE studio.studio_knowledge_statement_revisions SET full_text='Erased',levels=NULL,level_state=NULL,
    reason='Privacy erasure',category=NULL
    WHERE location_id=p_location AND (statement_id||'/'||revision_no)=ANY(revisions);
  UPDATE studio.studio_knowledge_insights SET statement='Erased',payload='{}',lens=NULL,unconfirmed=false,
    status=CASE WHEN status='superseded' THEN status ELSE 'rejected' END
    WHERE location_id=p_location AND id=ANY(legacy);
  UPDATE studio.studio_knowledge_evidence SET payload='{}'
    WHERE location_id=p_location AND id=ANY(studio.studio_knowledge_erasure_ids(p_location,p_request,'legacy_evidence'));
  DELETE FROM studio.studio_knowledge_reading_levels
    WHERE location_id=p_location AND ((target_kind='takeaway' AND target_id=ANY(legacy||statements))
      OR (target_kind='brief' AND target_id=ANY(topics)));
  DELETE FROM studio.studio_knowledge_commands WHERE location_id=p_location
    AND (insight_id=ANY(legacy||statements) OR request->>'receipt'=ANY(receipts));
  DELETE FROM studio.studio_knowledge_reviews WHERE location_id=p_location AND insight_id=ANY(legacy||statements);
  DELETE FROM studio.studio_knowledge_updates WHERE location_id=p_location
    AND (target_insight_id=ANY(legacy||statements) OR produced_by_job_id=ANY(jobs));
  DELETE FROM studio.studio_knowledge_takeaway_links WHERE location_id=p_location AND (from_id=ANY(legacy) OR to_id=ANY(legacy));

  DELETE FROM studio.studio_knowledge_statement_links WHERE location_id=p_location AND added_by_change_id=ANY(changes);
  DELETE FROM studio.studio_knowledge_statement_entities WHERE location_id=p_location AND added_by_change_id=ANY(changes);
  DELETE FROM studio.studio_knowledge_insight_entities WHERE location_id=p_location AND insight_id=ANY(legacy);
  DELETE FROM studio.studio_knowledge_entities e WHERE e.location_id=p_location
    AND e.id=ANY(studio.studio_knowledge_erasure_ids(p_location,p_request,'entity'))
    AND NOT EXISTS (SELECT FROM studio.studio_knowledge_statement_entities x WHERE (x.location_id,x.entity_id)=(e.location_id,e.id))
    AND NOT EXISTS (SELECT FROM studio.studio_knowledge_insight_entities x WHERE (x.location_id,x.entity_id)=(e.location_id,e.id));
  UPDATE studio.studio_knowledge_changes SET receipt=NULL,reason='Privacy erasure',cascade=NULL,conflict=false,
    status='dismissed',result=jsonb_build_object('outcome','erased','changeId',id),decided_at=clock_timestamp()
  WHERE location_id=p_location AND id=ANY(changes);
  UPDATE studio.studio_knowledge_answer_turns SET question='Erased',answer='{"outcome":"erased","claims":[]}'
    WHERE location_id=p_location AND request_id=ANY(turns);
  DELETE FROM studio.studio_knowledge_owner_decisions WHERE location_id=p_location AND turn_id=ANY(turns);
  UPDATE studio.studio_knowledge_paste_runs SET read_lease=NULL,staged='{}',comparison_lease=NULL,searched=false,compared_heads='{}'
    WHERE location_id=p_location AND job_id=ANY(comparisons);
  DELETE FROM studio.studio_knowledge_paste_sections p USING studio.studio_knowledge_erasure_dependencies d
    WHERE (d.location_id,d.request_id,d.kind,d.address)=(p.location_id,p_request,'comparison_section',p.version_id||'/'||p.ordinal)
      AND p.location_id=p_location;

  UPDATE studio.studio_knowledge_briefs SET headline='',summary='',brief='',cited_insight_ids='{}',
    version=version+1,stale=true,stale_since=clock_timestamp(),updated_at=clock_timestamp(),generated_by_job_id=NULL,model=NULL,
    feature_card=NULL,feature_card_proposal=NULL,feature_card_status=NULL,feature_card_commit=NULL,
    feature_card_job_id=NULL,feature_card_model=NULL,feature_card_anchors='[]'
  WHERE location_id=p_location AND topic_id=ANY(topics);
  UPDATE studio.studio_knowledge_overview_stamps SET children='{}'
    WHERE location_id=p_location AND topic_id=ANY(topics);
  UPDATE studio.studio_knowledge_cascades SET before_text=NULL,after_text=NULL,reason='Privacy erasure',status='skipped'
    WHERE location_id=p_location AND id=ANY(studio.studio_knowledge_erasure_ids(p_location,p_request,'cascade'));

  -- Remove vector copies and their leases across every generation. Head updates queue fresh deltas.
  DELETE FROM studio.studio_knowledge_embedding_vectors
    WHERE location_id=p_location AND (statement_id||'/'||revision_no)=ANY(revisions);
  DELETE FROM studio.studio_knowledge_embedding_work
    WHERE location_id=p_location AND (statement_id||'/'||revision_no)=ANY(revisions);
  DELETE FROM studio.studio_knowledge_embedding_passages
    WHERE location_id=p_location AND (statement_id||'/'||revision_no)=ANY(revisions);
  FOR s IN SELECT id,status FROM studio.studio_knowledge_statements
    WHERE location_id=p_location AND (id||'/'||head_revision)=ANY(revisions) ORDER BY id
  LOOP
    PERFORM studio.studio_rebuild_knowledge_erasure_head(p_location,p_app,p_user,s.id);
    -- Rejected and superseded heads still have metadata visible to authorised history readers.
    IF s.status<>'approved' THEN
      UPDATE studio.studio_knowledge_statements SET source_id=NULL,lens=NULL,payload='{}',unconfirmed=false
        WHERE (location_id,id)=(p_location,s.id);
    END IF;
  END LOOP;
  PERFORM studio.studio_mark_knowledge_briefs_stale(p_location,topics);
  DELETE FROM public."UserNotification" n WHERE n."locationId"=p_location
      AND ((n.type='studio_knowledge_change' AND (n.payload->>'runId'=ANY(jobs::text[]) OR n.payload->>'changeId'=ANY(receipts)))
      OR (n.type IN ('studio_library_import') AND n.payload->>'recordId'=ANY(library::text[])));
END $$;

CREATE FUNCTION studio.studio_apply_knowledge_erasure(p_location text,p_request uuid,p_kind text,p_original uuid,p_app text,p_user text)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE jobs uuid[];
BEGIN
  INSERT INTO studio.studio_knowledge_erasure_dependencies(location_id,request_id,kind,address)
    SELECT p_location,p_request,g.kind,g.address FROM studio.studio_knowledge_erasure_graph(p_location,p_kind,p_original) g
    WHERE g.kind<>'receipt' OR studio.studio_valid_knowledge_erasure_address(g.kind,g.address)
    ON CONFLICT DO NOTHING;

  INSERT INTO studio.studio_knowledge_erasure_permits(transaction_id,location_id,relation,address)
  SELECT pg_current_xact_id(),d.location_id,seals.relation::name,d.address
  FROM studio.studio_knowledge_erasure_dependencies d
  JOIN (VALUES ('revision','studio_knowledge_statement_revisions'),('citation','studio_knowledge_statement_evidence'),
    ('citation','studio_knowledge_quote_anchors'),('citation','studio_knowledge_citation_snapshots'),
    ('turn','studio_knowledge_answer_turns'),('turn','studio_knowledge_owner_decisions'),('paste_version','studio_knowledge_paste_versions'),
    ('legacy_insight','studio_knowledge_insights'),('legacy_evidence','studio_knowledge_evidence'),
    ('change','studio_knowledge_statement_links'),('excerpt','studio_knowledge_excerpts')) seals(kind,relation) USING(kind)
  WHERE (d.location_id,d.request_id)=(p_location,p_request)
  UNION ALL
  SELECT pg_current_xact_id(),o.location_id,'studio_knowledge_overview_stamps'::name,o.topic_id||'/'||o.generation
  FROM studio.studio_knowledge_overview_stamps o JOIN studio.studio_knowledge_erasure_dependencies d
    ON (d.location_id,d.kind,d.address)=(o.location_id,'topic',o.topic_id::text)
  WHERE (d.location_id,d.request_id)=(p_location,p_request);

  jobs:=studio.studio_knowledge_erasure_ids(p_location,p_request,'job');
  -- Resolve digest candidates in external inventory. Confirm ownership and surviving references before acting.
  INSERT INTO studio.studio_knowledge_erasure_receipts(location_id,request_id,store,address)
    SELECT p_location,p_request,'object',d.address FROM studio.studio_knowledge_erasure_dependencies d
      WHERE (d.location_id,d.request_id,d.kind)=(p_location,p_request,'object')    UNION
    SELECT p_location,p_request,'object','job/'||j.id FROM studio.studio_jobs j
      WHERE j.location_id=p_location AND j.id=ANY(jobs) AND j.kind IN ('studio.character_sheet','studio.video_transcribe','studio.source_details')
    ON CONFLICT DO NOTHING;
  INSERT INTO studio.studio_knowledge_erasure_receipts(location_id,request_id,store,address)
    SELECT p_location,p_request,'device',d.address FROM studio.studio_knowledge_erasure_dependencies d
      WHERE (d.location_id,d.request_id,d.kind)=(p_location,p_request,'device')
    UNION ALL SELECT p_location,p_request,v.store,'inventory' FROM (VALUES
      ('object'),('device'),('browser'),('restore'),('database_retention')) v(store)
    ON CONFLICT DO NOTHING;

  PERFORM studio.studio_scrub_knowledge_erasure_jobs(p_location,jobs);
  PERFORM studio.studio_scrub_knowledge_erasure_history(p_location,p_request,p_app,p_user);
  PERFORM studio.studio_scrub_knowledge_erasure_originals(p_location,p_request);

  DELETE FROM studio.studio_knowledge_erasure_permits
    WHERE (transaction_id,location_id)=(pg_current_xact_id(),p_location);
  UPDATE studio.studio_knowledge_erasure_requests SET database_applied_at=clock_timestamp()
    WHERE (location_id,id)=(p_location,p_request);
END $$;

CREATE FUNCTION studio.studio_knowledge_erasure_summary(p_location text,p_request uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT jsonb_build_object('outcome','accepted','requestId',r.id,'kind',r.kind,'originalId',r.original_id,
    'databaseAppliedAt',r.database_applied_at,
    'pending',coalesce((SELECT jsonb_object_agg(store,total) FROM (
      SELECT store,count(*) AS total FROM studio.studio_knowledge_erasure_receipts
      WHERE (location_id,request_id)=(p_location,p_request) AND confirmed_at IS NULL GROUP BY store
    ) pending),'{}'))
  FROM studio.studio_knowledge_erasure_requests r WHERE (r.location_id,r.id)=(p_location,p_request)
$$;

CREATE FUNCTION studio.studio_request_knowledge_erasure(
  p_location text,p_app text,p_user text,p_request uuid,p_kind text,p_original uuid,p_version integer,p_stamp text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE prior studio.studio_knowledge_erasure_requests; impact jsonb;
BEGIN
  IF p_request IS NULL OR p_original IS NULL OR coalesce(p_kind,'') NOT IN ('paste','watch','library') THEN
    RAISE EXCEPTION 'Invalid erasure request' USING ERRCODE='22023';
  END IF;
  PERFORM studio.studio_knowledge_erasure_actor(p_location,p_app,p_user);
  IF current_setting('transaction_isolation') NOT IN ('read committed','read uncommitted') THEN
    RAISE EXCEPTION 'Erasure requires a current read-committed snapshot' USING ERRCODE='25001';
  END IF;
  PERFORM studio.studio_lock_knowledge_erasure(p_location);
  SELECT * INTO prior FROM studio.studio_knowledge_erasure_requests WHERE (location_id,id)=(p_location,p_request);
  IF FOUND AND (prior.kind,prior.original_id)<>(p_kind,p_original) THEN
    RAISE EXCEPTION 'Erasure request ID already used' USING ERRCODE='23505';
  END IF;
  IF NOT FOUND THEN
    SELECT * INTO prior FROM studio.studio_knowledge_erasure_requests
      WHERE (location_id,kind,original_id)=(p_location,p_kind,p_original);
  END IF;
  IF prior.id IS NOT NULL THEN
    RETURN studio.studio_knowledge_erasure_summary(p_location,prior.id)||'{"replayed":true}'::jsonb;
  END IF;
  impact:=studio.studio_knowledge_erasure_impact(p_location,p_kind,p_original);
  IF impact IS NULL THEN RETURN '{"outcome":"unavailable"}'; END IF;
  IF (impact->>'version')::integer IS DISTINCT FROM p_version OR impact->>'stamp' IS DISTINCT FROM p_stamp THEN
    RETURN jsonb_build_object('outcome','stale','impact',impact);
  END IF;
  INSERT INTO studio.studio_knowledge_erasure_requests(location_id,id,kind,original_id,actor_app,actor_id)
    VALUES(p_location,p_request,p_kind,p_original,p_app,p_user);
  PERFORM studio.studio_apply_knowledge_erasure(p_location,p_request,p_kind,p_original,p_app,p_user);
  RETURN studio.studio_knowledge_erasure_summary(p_location,p_request)||'{"replayed":false}'::jsonb;
END $$;

CREATE FUNCTION studio.studio_read_knowledge_erasure(p_location text,p_app text,p_user text,p_request uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM studio.studio_knowledge_erasure_actor(p_location,p_app,p_user);
  RETURN studio.studio_knowledge_erasure_summary(p_location,p_request);
END $$;

-- The restore role loads an authenticated external ledger before enabling application access.
-- Apply the original's provenance again against the restored rows. Never import an external 'confirmed' state.
CREATE FUNCTION studio.studio_replay_knowledge_erasure(
  p_location text,p_request uuid,p_kind text,p_original uuid,p_app text,p_actor text,p_created_at timestamptz,
  p_dependencies jsonb DEFAULT '[]'
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF current_setting('transaction_isolation') NOT IN ('read committed','read uncommitted') THEN
    RAISE EXCEPTION 'Erasure restore requires read committed' USING ERRCODE='25001';
  END IF;
  PERFORM studio.studio_lock_knowledge_erasure(p_location);
  IF EXISTS (SELECT FROM studio.studio_knowledge_erasure_requests r
    WHERE (r.location_id,r.id)=(p_location,p_request)) THEN
    IF EXISTS (SELECT FROM studio.studio_knowledge_erasure_requests r WHERE (r.location_id,r.id)=(p_location,p_request)
      AND (r.kind,r.original_id)<>(p_kind,p_original)) THEN
      RAISE EXCEPTION 'Restored erasure request conflicts with ledger' USING ERRCODE='23505';
    END IF;
    RETURN studio.studio_knowledge_erasure_summary(p_location,p_request);
  END IF;
  INSERT INTO studio.studio_knowledge_erasure_requests(location_id,id,kind,original_id,actor_app,actor_id,created_at)
    VALUES(p_location,p_request,p_kind,p_original,p_app,p_actor,p_created_at) ON CONFLICT (location_id,id) DO NOTHING;
  -- Imported addresses retain their identities when the restored snapshot predates a provenance backfill.
  -- Fence the original even in a snapshot taken before it was created.
  INSERT INTO studio.studio_knowledge_erasure_dependencies(location_id,request_id,kind,address)
    SELECT p_location,p_request,dependency.kind,dependency.address
    FROM jsonb_to_recordset(p_dependencies) AS dependency(kind text,address text)
    UNION SELECT p_location,p_request,p_kind,p_original::text
    ON CONFLICT DO NOTHING;
  PERFORM studio.studio_apply_knowledge_erasure(p_location,p_request,p_kind,p_original,p_app,p_actor);
  RETURN studio.studio_knowledge_erasure_summary(p_location,p_request);
END $$;

-- Keep receipt writes restricted until a worker can authenticate a store-specific acknowledgement.
CREATE FUNCTION studio.studio_confirm_knowledge_erasure_store(p_location text,p_request uuid,p_store text,p_address text)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  WITH acknowledged AS (
    UPDATE studio.studio_knowledge_erasure_receipts
    SET confirmed_at=coalesce(confirmed_at,clock_timestamp())
    WHERE (location_id,request_id,store,address)=(p_location,p_request,p_store,p_address)
    RETURNING true
  )
  SELECT EXISTS (SELECT FROM acknowledged)
$$;

CREATE FUNCTION studio.studio_list_knowledge_erasure_work(p_location text,p_request uuid)
RETURNS TABLE(store text,address text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT r.store,r.address FROM studio.studio_knowledge_erasure_receipts r
    WHERE (r.location_id,r.request_id)=(p_location,p_request) AND r.confirmed_at IS NULL
    ORDER BY r.store,r.address
$$;

CREATE FUNCTION studio.studio_export_knowledge_erasure_ledger(p_location text)
RETURNS TABLE("requestId" uuid,kind text,"originalId" uuid,app text,actor text,"createdAt" timestamptz,dependencies jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT r.id,r.kind,r.original_id,r.actor_app,r.actor_id,r.created_at,coalesce((
    SELECT jsonb_agg(jsonb_build_object('kind',d.kind,'address',d.address) ORDER BY d.kind,d.address)
    FROM studio.studio_knowledge_erasure_dependencies d WHERE (d.location_id,d.request_id)=(r.location_id,r.id)
  ),'[]')
    FROM studio.studio_knowledge_erasure_requests r WHERE r.location_id=p_location
    ORDER BY r.created_at,r.id
$$;

CREATE FUNCTION studio.studio_knowledge_erasure_fenced(p_location text,p_kind text,p_address text)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS (SELECT FROM studio.studio_knowledge_erasure_dependencies
    WHERE (location_id,kind,address)=(p_location,p_kind,p_address))
$$;

CREATE FUNCTION studio.studio_deny_erased_knowledge_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF studio.studio_knowledge_erasure_fenced(NEW.location_id,TG_ARGV[0],
      studio.studio_knowledge_erasure_address(to_jsonb(NEW),TG_ARGV[1:]))
  THEN RAISE EXCEPTION 'Knowledge source erased' USING ERRCODE='KW010'; END IF;
  RETURN NEW;
END $$;

-- The root ID and any original provenance on a replacement registration are fenced.
CREATE TRIGGER studio_deny_erased_record BEFORE INSERT ON studio.studio_records
  FOR EACH ROW EXECUTE FUNCTION studio.studio_deny_erased_knowledge_write('library','id');
CREATE TRIGGER studio_deny_erased_watch BEFORE INSERT ON studio.studio_knowledge_watches
  FOR EACH ROW EXECUTE FUNCTION studio.studio_deny_erased_knowledge_write('watch','id');
CREATE TRIGGER studio_deny_erased_paste BEFORE INSERT ON studio.studio_knowledge_paste_submissions
  FOR EACH ROW EXECUTE FUNCTION studio.studio_deny_erased_knowledge_write('paste','id');
CREATE TRIGGER studio_deny_erased_excerpt BEFORE INSERT ON studio.studio_knowledge_excerpts
  FOR EACH ROW EXECUTE FUNCTION studio.studio_deny_erased_knowledge_write('excerpt','id');
CREATE TRIGGER studio_deny_erased_excerpt_source BEFORE INSERT ON studio.studio_knowledge_excerpts
  FOR EACH ROW EXECUTE FUNCTION studio.studio_deny_erased_knowledge_write('binding','source_id');
CREATE TRIGGER studio_deny_erased_binding BEFORE INSERT ON studio.studio_knowledge_subject_sources
  FOR EACH ROW EXECUTE FUNCTION studio.studio_deny_erased_knowledge_write('binding','id');
CREATE TRIGGER studio_deny_erased_library_binding BEFORE INSERT OR UPDATE OF library_record_id ON studio.studio_knowledge_subject_sources
  FOR EACH ROW WHEN (NEW.library_record_id IS NOT NULL) EXECUTE FUNCTION studio.studio_deny_erased_knowledge_write('library','library_record_id');
CREATE TRIGGER studio_deny_erased_watch_binding BEFORE INSERT OR UPDATE OF watch_id ON studio.studio_knowledge_subject_sources
  FOR EACH ROW WHEN (NEW.watch_id IS NOT NULL) EXECUTE FUNCTION studio.studio_deny_erased_knowledge_write('watch','watch_id');
CREATE TRIGGER studio_deny_erased_revision BEFORE INSERT ON studio.studio_knowledge_statement_revisions
  FOR EACH ROW EXECUTE FUNCTION studio.studio_deny_erased_knowledge_write('revision','statement_id','revision_no');
CREATE TRIGGER studio_deny_erased_evidence_excerpt BEFORE INSERT ON studio.studio_knowledge_statement_evidence
  FOR EACH ROW WHEN (NEW.excerpt_id IS NOT NULL) EXECUTE FUNCTION studio.studio_deny_erased_knowledge_write('excerpt','excerpt_id');
CREATE TRIGGER studio_deny_erased_evidence_library BEFORE INSERT ON studio.studio_knowledge_statement_evidence
  FOR EACH ROW WHEN (NEW.source_id IS NOT NULL) EXECUTE FUNCTION studio.studio_deny_erased_knowledge_write('library','source_id');
CREATE TRIGGER studio_deny_erased_paste_anchor BEFORE INSERT ON studio.studio_knowledge_quote_anchors
  FOR EACH ROW WHEN (NEW.paste_version_id IS NOT NULL) EXECUTE FUNCTION studio.studio_deny_erased_knowledge_write('paste_version','paste_version_id');
CREATE TRIGGER studio_deny_erased_paste_unit BEFORE INSERT ON studio.studio_knowledge_paste_units
  FOR EACH ROW EXECUTE FUNCTION studio.studio_deny_erased_knowledge_write('paste_version','version_id');

CREATE FUNCTION studio.studio_deny_erased_knowledge_job() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF TG_OP='UPDATE' AND studio.studio_knowledge_erasure_fenced(OLD.location_id,'job',OLD.id::text) THEN
    IF NEW.status='cancelled' AND NEW.payload='{}' AND NEW.result IS NULL AND NEW.route IS NULL
      AND NEW.lease_token IS NULL AND NEW.last_error_message IS NULL AND NEW.last_error_code='knowledge_erased' THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'Knowledge job erased' USING ERRCODE='KW010';
  END IF;
  IF EXISTS (SELECT FROM (VALUES ('library','recordId'),('library','sourceId'),('excerpt','sourceId'),
    ('watch','watchId'),('upload','uploadId'),('transcription','transcriptionId'),('paste','pasteSubmissionId'),
    ('paste_version','sourceRevisionId')) field(kind,key)
    WHERE studio.studio_knowledge_erasure_fenced(NEW.location_id,field.kind,NEW.payload->>field.key)) THEN
    RAISE EXCEPTION 'Knowledge source erased' USING ERRCODE='KW010';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER studio_deny_erased_knowledge_job BEFORE INSERT OR UPDATE ON studio.studio_jobs
  FOR EACH ROW EXECUTE FUNCTION studio.studio_deny_erased_knowledge_job();

CREATE FUNCTION studio.studio_deny_erased_watch_import() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF studio.studio_knowledge_erasure_fenced(NEW.location_id,'watch',NEW.payload#>>'{knowledgeWatch,id}') THEN
    RAISE EXCEPTION 'Knowledge watch erased' USING ERRCODE='KW010';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER studio_deny_erased_watch_import BEFORE INSERT OR UPDATE OF payload ON studio.studio_records
  FOR EACH ROW WHEN (NEW.kind='reference' AND NEW.payload ? 'knowledgeWatch')
  EXECUTE FUNCTION studio.studio_deny_erased_watch_import();

DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_knowledge_legacy_writer_barrier()'::regprocedure);
  patched:=replace(def,'  IF studio.studio_knowledge_v2_reader_enabled() THEN',$new$  IF TG_OP='UPDATE' AND studio.studio_knowledge_erasure_permitted(OLD.location_id,TG_TABLE_NAME::name,to_jsonb(OLD)->>'id') THEN
    RETURN NEW;
  END IF;
  IF studio.studio_knowledge_v2_reader_enabled() THEN$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing legacy writer barrier'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_excerpt_guard()'::regprocedure);
  patched:=replace(def,'BEGIN',$new$BEGIN
  IF TG_OP='DELETE' AND studio.studio_knowledge_erasure_permitted(OLD.location_id,TG_TABLE_NAME::name,OLD.id::text) THEN
    RETURN OLD;
  END IF;$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing excerpt guard'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_resolve_evidence(text,text,text,uuid,bigint,uuid)'::regprocedure);
  patched:=replace(def,'  IF NOT FOUND THEN RETURN ''{"status":"unavailable"}''; END IF;',$new$  IF NOT FOUND THEN
    IF studio.studio_knowledge_erasure_fenced(p_location,'citation',p_statement||'/'||p_revision||'/'||p_evidence) THEN
      RETURN '{"status":"erased"}';
    END IF;
    RETURN '{"status":"unavailable"}';
  END IF;$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing saved evidence erasure path'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_present_knowledge_answer(studio.studio_knowledge_answer_turns,text)'::regprocedure);
  patched:=replace(def,'  IF t.answer IS NOT NULL THEN',$new$  IF outcome='erased' THEN
    RETURN jsonb_build_object('id',t.request_id,'status','done','scope',t.scope,
      'question','Erased','outcome','unknown','claims','[]'::jsonb,'erased',true);
  END IF;
  IF t.answer IS NOT NULL THEN$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing answer erasure notice'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_undo_change(text,text,text,uuid,text)'::regprocedure);
  patched:=replace(def,'  IF ch.kind=''undo'' OR ch.status<>''applied'' THEN',$new$  IF studio.studio_knowledge_erasure_fenced(p_location,'change',ch.id::text) THEN
    RETURN jsonb_build_object('outcome','erased','changeId',ch.id);
  END IF;
  IF ch.kind='undo' OR ch.status<>'applied' THEN$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing Undo erasure fence'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_apply_proposal(text,text,text,uuid,uuid,text,text)'::regprocedure);
  patched:=replace(def,'  v_found:=FOUND;',$new$  v_found:=FOUND;
  IF studio.studio_knowledge_erasure_fenced(p_location,'receipt',v_key) THEN
    RETURN jsonb_build_object('outcome','erased','receiptId',v_key,'replayed',v_found);
  END IF;$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing review replay fence'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_queue_knowledge_intake(text,text,text,uuid,uuid,uuid,bytea)'::regprocedure);
  patched:=replace(def,'  SELECT s.actor_app, s.actor_clerk_user_id',$new$  IF studio.studio_knowledge_erasure_fenced(p_location,'paste',p_submission::text) THEN
    IF EXISTS (SELECT FROM studio.studio_knowledge_paste_submissions s WHERE
      (s.location_id,s.id,s.actor_app,s.actor_clerk_user_id,s.subject_id,s.topic_id)
      =(p_location,p_submission,p_app,p_actor,p_subject,topic)) THEN RETURN p_submission; END IF;
    RAISE EXCEPTION 'Paste submission unavailable' USING ERRCODE='KW010';
  END IF;
  SELECT s.actor_app, s.actor_clerk_user_id$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing paste retry fence'; END IF;
  EXECUTE patched;
END $migration$;

CREATE OR REPLACE TRIGGER studio_preserve_knowledge_statement_links BEFORE DELETE ON studio.studio_knowledge_statement_links
  FOR EACH ROW EXECUTE FUNCTION studio.studio_knowledge_erasure_seal('added_by_change_id');

-- These trigger functions run as callers outside the erasure command. Allow the permit check only through
-- the security-definer trigger body, including ordinary legacy writes and the existing retention path.
ALTER FUNCTION studio.studio_knowledge_legacy_writer_barrier() SECURITY DEFINER;
ALTER FUNCTION studio.studio_knowledge_excerpt_guard() SECURITY DEFINER;

REVOKE ALL ON FUNCTION studio.studio_knowledge_erasure_graph(text,text,uuid),studio.studio_valid_knowledge_erasure_address(text,text),
  studio.studio_knowledge_erasure_actor(text,text,text),
  studio.studio_knowledge_erasure_impact(text,text,uuid),studio.studio_lock_knowledge_erasure(text),studio.studio_lock_knowledge_erasure_write(),
  studio.studio_knowledge_erasure_ids(text,uuid,text),studio.studio_scrub_knowledge_erasure_jobs(text,uuid[]),
  studio.studio_scrub_knowledge_erasure_originals(text,uuid),studio.studio_rebuild_knowledge_erasure_head(text,text,text,uuid),
  studio.studio_scrub_knowledge_erasure_history(text,uuid,text,text),studio.studio_apply_knowledge_erasure(text,uuid,text,uuid,text,text),
  studio.studio_knowledge_erasure_summary(text,uuid),studio.studio_preview_knowledge_erasure(text,text,text,text,uuid),
  studio.studio_request_knowledge_erasure(text,text,text,uuid,text,uuid,integer,text),
  studio.studio_read_knowledge_erasure(text,text,text,uuid),
  studio.studio_replay_knowledge_erasure(text,uuid,text,uuid,text,text,timestamptz,jsonb),
  studio.studio_confirm_knowledge_erasure_store(text,uuid,text,text),
  studio.studio_list_knowledge_erasure_work(text,uuid),studio.studio_export_knowledge_erasure_ledger(text),
  studio.studio_knowledge_erasure_fenced(text,text,text),studio.studio_deny_erased_knowledge_write(),
  studio.studio_deny_erased_knowledge_job(),studio.studio_deny_erased_watch_import()
FROM PUBLIC,anon,authenticated,service_role;

GRANT EXECUTE ON FUNCTION studio.studio_preview_knowledge_erasure(text,text,text,text,uuid),
  studio.studio_request_knowledge_erasure(text,text,text,uuid,text,uuid,integer,text),
  studio.studio_read_knowledge_erasure(text,text,text,uuid) TO service_role;
