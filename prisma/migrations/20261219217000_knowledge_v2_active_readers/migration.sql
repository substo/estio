-- Preserve the saved classification which predates the Statement baseline.
ALTER TABLE studio.studio_knowledge_statements ADD COLUMN unconfirmed boolean NOT NULL DEFAULT false;
UPDATE studio.studio_knowledge_statements s SET unconfirmed=true
FROM studio.studio_knowledge_insights i
WHERE (i.location_id,i.id)=(s.location_id,s.legacy_insight_id) AND i.unconfirmed;
CREATE OR REPLACE VIEW studio.studio_knowledge_statement_heads AS
SELECT s.location_id,s.id,s.legacy_insight_id,s.subject_id,s.topic_id,s.status,s.source_id,s.authority,s.lens,
  s.valid_from,s.payload,s.superseded_by,s.head_revision,r.revision_no AS version,r.full_text AS statement,
  to_tsvector('pg_catalog.english',r.full_text) AS statement_search,r.levels,r.level_state,s.unconfirmed
FROM studio.studio_knowledge_statements s
JOIN studio.studio_knowledge_statement_revisions r
  ON (r.location_id,r.statement_id,r.revision_no)=(s.location_id,s.id,s.head_revision);

-- These readers run behind the application trust boundary. Browser roles never get raw access.
GRANT SELECT ON studio.studio_knowledge_statement_heads,studio.studio_knowledge_statement_evidence,
  studio.studio_knowledge_entity_links TO service_role;

-- Cutover copied the entity links. Read the versioned links from here on.
CREATE OR REPLACE VIEW studio.studio_knowledge_entity_links AS
SELECT location_id,statement_id AS insight_id,entity_id,role
FROM studio.studio_knowledge_statement_entities WHERE removed_by_change_id IS NULL;

-- Code freshness follows the evidence on the current revision, including after Undo.
CREATE OR REPLACE VIEW studio.studio_knowledge_code_freshness AS
SELECT e.location_id,e.statement_id AS insight_id,e.evidence_id,f.watch_id,
  e.payload#>>'{code,key}' AS feature_key,
  CASE WHEN f.feature_key IS NULL OR f.removed THEN 'removed'
       WHEN NOT (f.feature->'files' @> (e.payload#>'{code,anchors}')) THEN 'stale'
       ELSE 'verified' END AS state,
  CASE WHEN f.feature->'files' @> (e.payload#>'{code,anchors}') AND NOT f.removed
    THEN f.commit_sha ELSE e.payload#>>'{code,commit}' END AS commit_sha,
  CASE WHEN f.feature->'files' @> (e.payload#>'{code,anchors}') AND NOT f.removed
    THEN f.committed_at ELSE (e.payload#>>'{code,committedAt}')::timestamptz END AS committed_at
FROM studio.studio_knowledge_statement_evidence e
JOIN studio.studio_knowledge_statements s ON (s.location_id,s.id,s.head_revision)=(e.location_id,e.statement_id,e.revision_no)
LEFT JOIN studio.studio_knowledge_code_features f ON f.location_id=e.location_id
  AND f.watch_id::text=e.payload#>>'{code,watchId}' AND f.feature_key=e.payload#>>'{code,key}'
WHERE e.payload ? 'code';

-- The shared brief and topic-level jobs read the active Statement heads. The cron sees newly
-- occupied topics and stale ancestors, including a brief whose last Statement was undone.
DO $migration$
DECLARE signature text; def text; patched text;
BEGIN
  FOREACH signature IN ARRAY ARRAY[
    'studio.studio_knowledge_synthesis_candidates(text)',
    'studio.studio_knowledge_synthesis_snapshot(text,uuid)',
    'studio.studio_search_knowledge(text,text,uuid,text)',
    'studio.studio_knowledge_candidates(text,text,text,uuid,text,text,integer)',
    'studio.studio_edit_brief_before_reading_levels(text,text,text,uuid,uuid,jsonb)',
    'studio.studio_reading_level_context(text,uuid)',
    'studio.studio_reading_levels_auto(text,uuid,uuid)',
    'studio.studio_regenerate_reading_levels(text,text,text,uuid,uuid)',
    'studio.studio_due_reading_levels()',
    'studio.studio_pending_subject_reading_levels(text,uuid)',
    'studio.studio_advance_knowledge_cascade(text,uuid,jsonb,boolean)',
    'studio.studio_read_knowledge_answer(text,text,text,uuid)',
    'studio.studio_knowledge_extraction_state(text,text,text,uuid)',
    'studio.studio_get_outline_before_triage(text,text,text,uuid)',
    'studio.studio_build_selected_snapshot_before_agent(text,jsonb,text,text)',
    'studio.studio_build_selected_snapshot_before_agent_length(text,jsonb,text,text)',
    'studio.studio_agent_evidence_options(text,uuid,uuid,uuid[])',
    'studio.studio_save_creation(text,text,text,uuid,bigint,text,jsonb,boolean,uuid,uuid,bigint,uuid)',
    'studio.studio_prepare_knowledge_curator(uuid,text,uuid)',
    'studio.studio_record_knowledge_code_batch(text,uuid,uuid,uuid,uuid)',
    'studio.studio_build_knowledge_snapshot(text,uuid,bigint,text,text,integer,integer,text)',
    'studio.studio_import_default_subject(text)',
    'studio.studio_request_conversation_learning(text,text,text,uuid,uuid,uuid,text)',
    'studio.studio_knowledge_agent_proposal(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)',
    'studio.studio_knowledge_agent_tool_before_setup(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)'
  ] LOOP
    def:=pg_get_functiondef(signature::regprocedure);
    patched:=replace(def,'studio.studio_knowledge_insights','studio.studio_knowledge_statement_heads');
    IF patched=def THEN RAISE EXCEPTION 'Missing takeaway reader in %',signature; END IF;
    IF signature LIKE 'studio.studio_regenerate_reading_levels(%' THEN
      patched:=replace(patched,$old$WHERE i.location_id=p_location AND i.status='approved'$old$,
        $new$WHERE NOT studio.studio_knowledge_v2_reader_enabled() AND i.location_id=p_location AND i.status='approved'$new$);
    ELSIF signature LIKE 'studio.studio_due_reading_levels(%' THEN
      patched:=replace(patched,$old$ WHERE l.state='derive'$old$,
        $new$ WHERE (l.target_kind='topic' OR NOT studio.studio_knowledge_v2_reader_enabled()) AND l.state='derive'$new$);
    ELSIF signature LIKE 'studio.studio_pending_subject_reading_levels(%' THEN
      patched:=replace(patched,$old$OR (l.target_kind='takeaway' AND EXISTS$old$,
        $new$OR (NOT studio.studio_knowledge_v2_reader_enabled() AND l.target_kind='takeaway' AND EXISTS$new$);
    ELSIF signature LIKE 'studio.studio_knowledge_candidates(%' THEN
      patched:=replace(patched,$old$ SET "pg_trgm.similarity_threshold" TO '0.25'$old$,'');
      patched:=replace(patched,'i.statement OPERATOR(public.%) p_text','public.similarity(i.statement,p_text)>=0.25');
    ELSIF signature LIKE 'studio.studio_search_knowledge(%' THEN
      patched:=replace(patched,'studio.studio_knowledge_insight_entities','studio.studio_knowledge_entity_links');
      patched:=replace(patched,'studio.studio_knowledge_evidence x','studio.studio_knowledge_statement_evidence x');
      patched:=replace(patched,'x.insight_id=m.id','x.statement_id=m.id AND x.revision_no=m.version');
      patched:=replace(patched,'SELECT x.id AS evidence_id,s.id AS source_id,','SELECT x.evidence_id AS evidence_id,s.id AS source_id,');
      patched:=replace(patched,'x.id AND f.state=', 'x.evidence_id AND f.state=');
      patched:=replace(patched,'END,x.id LIMIT 1','END,x.evidence_id LIMIT 1');
      patched:=replace(patched,$old$left(s.title,140) AS title$old$,$new$left(coalesce(s.title,x.snapshot->>'title','Saved source'),140) AS title$new$);
      patched:=replace(patched,'studio.studio_knowledge_statement_evidence x JOIN LATERAL studio.studio_knowledge_source_record',
        'studio.studio_knowledge_statement_evidence x LEFT JOIN LATERAL studio.studio_knowledge_source_record');
      patched:=replace(patched,$old$AND x.payload->>'source_version'=s.version::text$old$,
        $new$AND ((s.id IS NOT NULL AND s.deleted_at IS NULL AND x.payload->>'source_version'=s.version::text)
         OR (x.source_id IS NULL AND x.snapshot->>'origin'='paste'))$new$);
      -- A stale overview can still contain an undone Statement. Search falls back to the current heads.
      patched:=replace(patched,'AND (b.headline<>', 'AND NOT b.stale AND (b.headline<>');
    ELSIF signature LIKE 'studio.studio_knowledge_synthesis_snapshot(%' OR signature LIKE 'studio.studio_save_creation(%'
       OR signature LIKE 'studio.studio_build_selected_snapshot_before_agent(%'
       OR signature LIKE 'studio.studio_agent_evidence_options(%'
       OR signature LIKE 'studio.studio_knowledge_agent_proposal(%'
       OR signature LIKE 'studio.studio_reading_levels_auto(%' THEN
      patched:=replace(patched,'studio.studio_knowledge_evidence e','studio.studio_knowledge_statement_evidence e');
      patched:=replace(patched,'e.insight_id=i.id','e.statement_id=i.id AND e.revision_no=i.version');
      patched:=replace(patched,'i.id=e.insight_id','i.id=e.statement_id AND i.version=e.revision_no');
      IF signature LIKE 'studio.studio_knowledge_synthesis_snapshot(%' THEN
        patched:=replace(patched,'f.evidence_id=e.id','f.evidence_id=e.evidence_id');
      ELSE
        patched:=regexp_replace(patched,'\me\.id\M','e.evidence_id','g');
      END IF;
    ELSIF signature LIKE 'studio.studio_prepare_knowledge_curator(%' THEN
      patched:=replace(patched,'studio.studio_knowledge_evidence e','studio.studio_knowledge_statement_evidence e');
      patched:=replace(patched,'e.insight_id=c.id',$new$(e.statement_id,e.revision_no)=(c.id,c.version)$new$);
    END IF;
    IF signature LIKE 'studio.studio_knowledge_agent_tool_before_setup(%' THEN
      patched:=replace(patched,'  RETURN studio.studio_knowledge_agent_tool_before_duplicate_guard',
        $new$  IF studio.studio_knowledge_v2_reader_enabled() AND p_tool IN ('list_outline','search_knowledge','read_section','read_source_chunk') THEN
    RETURN studio.studio_knowledge_read(j.location_id,subject,p_tool,a,'owner');
  END IF;
  RETURN studio.studio_knowledge_agent_tool_before_duplicate_guard$new$);
    END IF;
    EXECUTE patched;
  END LOOP;
END $migration$;

-- The full production schema also includes Library Bin. Its preview reads current evidence.
DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_library_cascade(text,uuid)'::regprocedure);
  patched:=replace(def,'studio.studio_knowledge_insights','studio.studio_knowledge_statement_heads');
  patched:=replace(patched,'studio.studio_knowledge_evidence','studio.studio_knowledge_statement_evidence');
  patched:=replace(patched,'e2.insight_id = i.id','e2.statement_id = i.id and e2.revision_no = i.version');
  patched:=replace(patched,'e2.excerpt_id not in (select id from ex)','(e2.excerpt_id is null or e2.excerpt_id not in (select id from ex))');
  patched:=replace(patched,'select e.insight_id from','select e.statement_id from');
  patched:=replace(patched,'and e.excerpt_id in (select id from ex)','and e.revision_no = i.version and e.excerpt_id in (select id from ex)');
  IF patched=def THEN RAISE EXCEPTION 'Missing Library preview reader'; END IF;
  EXECUTE patched;
END $migration$;

-- Public sites serve their published page records. Studio has no published Statement snapshot.
DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_our_business_context(text)'::regprocedure);
  IF position($old$'list_outline','{"depth":2}','public'$old$ in def)>0 THEN
    EXECUTE replace(def,$old$'list_outline','{"depth":2}','public'$old$,$new$'list_outline','{"depth":2}','owner'$new$);
  END IF;

  def:=pg_get_functiondef('studio.studio_knowledge_read_v2(text,uuid,text,jsonb)'::regprocedure);
  patched:=replace(def,'kb.topic_id=tree.id',
    'kb.topic_id=tree.id AND (NOT kb.stale OR studio.studio_knowledge_brief_pinned(kb))');
  patched:=replace(patched,'topic_id=t.id;', 'topic_id=t.id AND (NOT stale OR model='':owner-pinned'');');
  IF patched=def THEN RAISE EXCEPTION 'Missing stale overview reader'; END IF;
  EXECUTE patched;

END $migration$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_read(p_location text,p_subject uuid,p_tool text,p_input jsonb,p_audience text DEFAULT 'owner')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j studio.studio_jobs; intake studio.studio_knowledge_agent_intakes;
BEGIN
  IF p_tool IS NULL OR p_tool NOT IN ('list_outline','search_knowledge','read_section','read_source_chunk') THEN
    RAISE EXCEPTION 'Unknown reader tool' USING ERRCODE='KA004';
  END IF;
  IF p_audience IS NULL OR p_audience NOT IN ('owner','public') THEN
    RAISE EXCEPTION 'Unknown audience' USING ERRCODE='KA004';
  END IF;
  IF p_audience='public' THEN
    IF p_tool='list_outline' THEN RETURN '{"items":[],"approvedCount":0,"topicCount":0,"hasMore":false}'::jsonb; END IF;
    IF p_tool='search_knowledge' THEN RETURN '{"items":[],"eligibleCount":0,"hasMore":false,"mode":"fts_trigram"}'::jsonb; END IF;
    RAISE EXCEPTION 'Published Knowledge unavailable' USING ERRCODE='KA001';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=p_subject AND subject_id=id) THEN
    RAISE EXCEPTION 'Subject unavailable' USING ERRCODE='KA001';
  END IF;
  IF studio.studio_knowledge_v2_reader_enabled() THEN
    RETURN studio.studio_knowledge_read_v2(p_location,p_subject,p_tool,coalesce(p_input,'{}'));
  END IF;
  j.location_id:=p_location;
  j.payload:=jsonb_build_object('subjectId',p_subject);
  intake.capability:=md5('knowledge-reader:'||p_location||':'||p_subject)::uuid;
  RETURN studio.studio_knowledge_agent_tool_before_duplicate_guard(j,intake,p_tool,coalesce(p_input,'{}'));
END $$;

CREATE FUNCTION studio.studio_knowledge_overview_children(p_location text,p_topic uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT jsonb_build_object(
    'statements',coalesce((SELECT jsonb_object_agg(id::text,head_revision) FROM studio.studio_knowledge_statements
      WHERE location_id=p_location AND topic_id=p_topic AND status='approved' AND superseded_by IS NULL),'{}'),
    'topics',coalesce((SELECT jsonb_object_agg(t.id::text,coalesce((SELECT max(generation)
      FROM studio.studio_knowledge_overview_stamps o WHERE (o.location_id,o.topic_id)=(t.location_id,t.id)),0))
      FROM studio.studio_knowledge_topics t WHERE t.location_id=p_location AND t.parent_id=p_topic),'{}'))
$$;
REVOKE ALL ON FUNCTION studio.studio_knowledge_overview_children(text,uuid) FROM PUBLIC,anon,authenticated,service_role;

DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_knowledge_record_overview_stamp(text,uuid,jsonb)'::regprocedure);
  patched:=regexp_replace(def,'  v_current:=jsonb_build_object\([\s\S]+?;','  v_current:=studio.studio_knowledge_overview_children(p_location,p_topic);');
  IF patched=def THEN RAISE EXCEPTION 'Missing overview stamp input'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_enqueue_knowledge_synthesis_job(text,uuid,text,text,jsonb,boolean)'::regprocedure);
  patched:=replace(def,$old$'promptVersion','studio.knowledge-synthesize.v1','snapshot',snap)$old$,
    $new$'promptVersion','studio.knowledge-synthesize.v1','snapshot',snap,
       'overviewChildren',studio.studio_knowledge_overview_children(p_location,p_topic))$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing overview queue snapshot'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_save_knowledge_synthesis(studio.studio_jobs,jsonb,text)'::regprocedure);
  patched:=replace(def,$old$ UPDATE studio.studio_knowledge_briefs SET headline=$old$,
    $new$ IF NOT (j.payload ? 'overviewChildren') THEN
   UPDATE studio.studio_knowledge_briefs SET stale=true,stale_since=coalesce(stale_since,clock_timestamp()),updated_at=clock_timestamp()
   WHERE location_id=j.location_id AND topic_id=topic;
   RETURN false;
 END IF;
 IF coalesce(studio.studio_knowledge_record_overview_stamp(j.location_id,topic,
   j.payload->'overviewChildren')->>'outcome','stale')='stale' THEN RETURN false; END IF;
 UPDATE studio.studio_knowledge_briefs SET headline=$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing overview save fence'; END IF;
  EXECUTE patched;
END $migration$;

-- Record one notice per paste run, at its first terminal completion. The first pending receipt
-- takes priority in the link, then the first automatic change. Confirm alone needs no notice.
CREATE TABLE studio.studio_knowledge_change_notices (
  location_id text NOT NULL,
  job_id uuid NOT NULL,
  subject_id uuid NOT NULL,
  receipt_id uuid NOT NULL,
  app text NOT NULL CHECK (app IN ('estio','substo')),
  actor text NOT NULL,
  added integer NOT NULL,
  updated integer NOT NULL,
  linked integer NOT NULL,
  pending integer NOT NULL,
  deliver_after timestamptz NOT NULL DEFAULT clock_timestamp(),
  delivered_at timestamptz,
  outcome text,
  PRIMARY KEY (location_id,job_id),
  FOREIGN KEY (location_id,job_id) REFERENCES studio.studio_knowledge_paste_runs(location_id,job_id)
);
ALTER TABLE studio.studio_knowledge_change_notices ENABLE ROW LEVEL SECURITY;
CREATE INDEX studio_knowledge_change_notices_due ON studio.studio_knowledge_change_notices(deliver_after)
  WHERE delivered_at IS NULL;
GRANT SELECT,UPDATE ON studio.studio_knowledge_change_notices TO service_role;

CREATE FUNCTION studio.studio_queue_knowledge_change_notice() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  INSERT INTO studio.studio_knowledge_change_notices(location_id,job_id,subject_id,receipt_id,app,actor,added,updated,linked,pending)
  SELECT r.location_id,r.job_id,s.subject_id,changes.receipt,s.actor_app,s.actor_clerk_user_id,
    changes.added,changes.updated,changes.linked,changes.pending
  FROM studio.studio_knowledge_paste_runs r
  JOIN studio.studio_knowledge_paste_submissions s ON (s.location_id,s.id)=(r.location_id,r.submission_id)
  CROSS JOIN LATERAL (
    SELECT (array_agg(c.idempotency_key::uuid ORDER BY (c.status='pending') DESC,p.ordinal,c.id))[1] AS receipt,
      count(*) FILTER (WHERE c.status='applied' AND c.kind='add') AS added,
      count(*) FILTER (WHERE c.status='applied' AND c.kind IN ('revise','merge')) AS updated,
      count(*) FILTER (WHERE c.status='applied' AND c.kind='link') AS linked,
      count(*) FILTER (WHERE c.status='pending') AS pending
    FROM studio.studio_knowledge_paste_sections p
    CROSS JOIN LATERAL jsonb_array_elements(p.outcomes->'proposals') proposal
    JOIN studio.studio_knowledge_changes c ON c.location_id=r.location_id AND c.subject_id=s.subject_id
      AND c.idempotency_key=proposal->>'proposalId'
    WHERE (p.location_id,p.version_id)=(r.location_id,r.version_id)
      AND c.kind IN ('add','revise','merge','link')
      AND (c.status='pending' OR (c.status='applied' AND c.mode='auto'))
  ) changes
  WHERE (r.location_id,r.job_id)=(NEW.location_id,NEW.id) AND changes.receipt IS NOT NULL
  ON CONFLICT (location_id,job_id) DO NOTHING;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION studio.studio_queue_knowledge_change_notice() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER studio_knowledge_change_notice AFTER UPDATE OF status ON studio.studio_jobs
  FOR EACH ROW WHEN (NEW.kind='studio.knowledge_agent' AND NEW.status IN ('succeeded','failed','dead','cancelled')
    AND OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION studio.studio_queue_knowledge_change_notice();
