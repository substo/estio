-- Knowledge evidence storage correction.
-- Evidence (pasted notes, coding-thread excerpts, project documents) used to be saved as Library records. It now lives in
-- Knowledge-owned tables: per-subject sources and immutable, content-deduplicated excerpts. Citations point at excerpts.
-- The Library keeps only items the owner imports. Imported Library items are cited by reference excerpts.

-- Studio functions lock the Location row before they touch Knowledge tables. Take those row locks first, so a busy server
-- cannot deadlock this migration against a transaction that holds one and waits for a table lock below.
SELECT 1 FROM public."Location" l
WHERE l.id IN (SELECT location_id FROM studio.studio_knowledge_topics UNION SELECT location_id FROM studio.studio_records)
ORDER BY l.id FOR NO KEY UPDATE;

-- 1. Sources: per subject, typed and named.
CREATE TABLE studio.studio_knowledge_subject_sources (
  location_id text NOT NULL REFERENCES public."Location"(id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  subject_id uuid,
  kind text NOT NULL CHECK (kind IN ('local_project','coding_threads','github','youtube_channel','website','rss','pasted_notes','library_item','library_collection')),
  name text NOT NULL CHECK (btrim(name) <> '' AND char_length(name) <= 300),
  locator jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(locator) = 'object'),
  cursor jsonb CHECK (cursor IS NULL OR jsonb_typeof(cursor) = 'object'),
  enabled boolean NOT NULL DEFAULT true,
  watch_id uuid,
  library_record_id uuid,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (location_id, id),
  FOREIGN KEY (location_id, subject_id) REFERENCES studio.studio_knowledge_topics(location_id, id),
  FOREIGN KEY (location_id, watch_id) REFERENCES studio.studio_knowledge_watches(location_id, id) ON DELETE SET NULL (watch_id),
  FOREIGN KEY (location_id, library_record_id) REFERENCES studio.studio_records(location_id, id) ON DELETE SET NULL (library_record_id)
);
-- subject_id is null only for imported Library findings that are not yet placed in a subject, and for evidence from a Location
-- that no longer has the subject the old record named.
CREATE UNIQUE INDEX studio_knowledge_subject_sources_watch_key ON studio.studio_knowledge_subject_sources(location_id, watch_id) WHERE watch_id IS NOT NULL;
CREATE UNIQUE INDEX studio_knowledge_subject_sources_library_key ON studio.studio_knowledge_subject_sources(location_id, coalesce(subject_id, '00000000-0000-0000-0000-000000000000'::uuid), library_record_id) WHERE library_record_id IS NOT NULL;
CREATE UNIQUE INDEX studio_knowledge_subject_sources_name_key ON studio.studio_knowledge_subject_sources(location_id, coalesce(subject_id, '00000000-0000-0000-0000-000000000000'::uuid), kind, name) WHERE watch_id IS NULL AND library_record_id IS NULL;
CREATE INDEX studio_knowledge_subject_sources_subject_idx ON studio.studio_knowledge_subject_sources(location_id, subject_id);

-- 2. Excerpts: Knowledge's own immutable evidence. position says where in the source it came from, for example
-- {thread,messageFrom,messageTo}, {path,commit,lineFrom,lineTo}, {pastedAt} or {recordId,startSec,endSec}.
-- meta keeps the collector's descriptors (importEvidence, knowledgeWatch, _title, _sourceUrl) so readers see the same shape as before.
CREATE TABLE studio.studio_knowledge_excerpts (
  location_id text NOT NULL REFERENCES public."Location"(id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  subject_id uuid,
  source_id uuid NOT NULL,
  content text NOT NULL CHECK (content <> '' AND octet_length(content) <= 1000000),
  content_hash text NOT NULL CHECK (content_hash ~ '^[a-f0-9]{64}$'),
  position jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(position) = 'object'),
  meta jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(meta) = 'object'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (location_id, id),
  FOREIGN KEY (location_id, source_id) REFERENCES studio.studio_knowledge_subject_sources(location_id, id),
  FOREIGN KEY (location_id, subject_id) REFERENCES studio.studio_knowledge_topics(location_id, id),
  UNIQUE (location_id, subject_id, content_hash)
);
-- The table constraint does not deduplicate rows without a subject.
CREATE UNIQUE INDEX studio_knowledge_excerpts_unsubjected_key ON studio.studio_knowledge_excerpts(location_id, content_hash) WHERE subject_id IS NULL;
CREATE INDEX studio_knowledge_excerpts_source_idx ON studio.studio_knowledge_excerpts(location_id, source_id);
CREATE INDEX studio_knowledge_excerpts_age_idx ON studio.studio_knowledge_excerpts(location_id, created_at);
ALTER TABLE studio.studio_knowledge_subject_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio.studio_knowledge_excerpts ENABLE ROW LEVEL SECURITY;

-- 3. Citations point at excerpts. source_id stays as the id of the thing cited: an excerpt id for Knowledge evidence, or the
-- Library record id for an imported Library item (then excerpt_id is that item's reference excerpt).
ALTER TABLE studio.studio_knowledge_evidence ADD COLUMN excerpt_id uuid;
ALTER TABLE studio.studio_knowledge_evidence DROP CONSTRAINT IF EXISTS studio_knowledge_evidence_location_id_source_id_fkey;
ALTER TABLE studio.studio_knowledge_insights DROP CONSTRAINT IF EXISTS studio_knowledge_insights_location_id_source_id_fkey;
ALTER TABLE studio.studio_knowledge_agent_intakes DROP CONSTRAINT IF EXISTS studio_knowledge_agent_intakes_location_id_source_id_fkey;

-- 4. Helpers.
CREATE FUNCTION studio.studio_knowledge_content_hash(p_content text, p_key text DEFAULT '') RETURNS text
LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
  SELECT encode(sha256(convert_to(p_content || CASE WHEN coalesce(p_key, '') <> '' THEN E'\x1f' || p_key ELSE '' END, 'UTF8')), 'hex')
$$;

CREATE FUNCTION studio.studio_knowledge_excerpt_meta(p_payload jsonb, p_title text, p_url text) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
  SELECT (p_payload - 'description' - 'linkedIds' - 'aiSummary' - 'summaryBasis' - 'summaryModel' - 'summaryProvider' - 'summaryStatus')
    || jsonb_strip_nulls(jsonb_build_object('_title', p_title, '_sourceUrl', p_url))
$$;

CREATE FUNCTION studio.studio_knowledge_watch_position(p_payload jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object(
    'key', p_payload #>> '{knowledgeWatch,key}',
    'thread', p_payload #>> '{importEvidence,conversation}',
    'agent', p_payload #>> '{importEvidence,agent}',
    'messageFrom', p_payload #>> '{importEvidence,conversationTurns,0,timestamp}',
    'messageTo', (p_payload #> '{importEvidence,conversationTurns}') -> -1 ->> 'timestamp',
    'commit', p_payload #>> '{importEvidence,code,commit}',
    'featureKey', p_payload #>> '{importEvidence,code,key}',
    'anchors', p_payload #> '{importEvidence,code,anchors}'))
$$;

CREATE FUNCTION studio.studio_knowledge_watch_source_kind(p_type text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
  SELECT CASE p_type
    WHEN 'youtube_channel' THEN 'youtube_channel' WHEN 'youtube_comments' THEN 'youtube_channel'
    WHEN 'web_page' THEN 'website' WHEN 'web_section' THEN 'website' WHEN 'rss' THEN 'rss'
    WHEN 'agent_conversations' THEN 'coding_threads' ELSE 'local_project' END
$$;

CREATE FUNCTION studio.studio_knowledge_watch_source_name(p_type text, p_target jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
  SELECT left(coalesce(
    nullif(btrim(regexp_replace(coalesce(p_target ->> 'repoPath', ''), '^.*/([^/]+)/*$', '\1')), ''),
    nullif(substring(coalesce(p_target ->> 'url', '') FROM '^[A-Za-z][A-Za-z0-9+.-]*://([^/?#]+)'), ''),
    nullif(btrim(p_target ->> 'channelTitle'), ''), nullif(btrim(p_target ->> 'title'), ''), nullif(btrim(p_target ->> 'channelId'), ''),
    initcap(replace(coalesce(p_type, 'source'), '_', ' '))), 300)
$$;

CREATE FUNCTION studio.studio_knowledge_learn_source_name(p_location text, p_subject uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT coalesce((SELECT nullif(btrim(regexp_replace(coalesce(p.target ->> 'repoPath', ''), '^.*/([^/]+)/*$', '\1')), '')
    FROM studio.studio_knowledge_learn_projects p WHERE p.location_id = p_location AND p.subject_id = p_subject LIMIT 1), 'Local project')
$$;

-- Gets or creates one source. A watch has exactly one source; a Library item has one source per subject; other sources are
-- unique by subject, kind and name.
CREATE FUNCTION studio.studio_knowledge_ensure_source(p_location text, p_subject uuid, p_kind text, p_name text,
  p_locator jsonb DEFAULT '{}', p_watch uuid DEFAULT NULL, p_library uuid DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v_id uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-source:' || p_location || ':' || coalesce(p_subject::text, '') || ':' || p_kind || ':'
    || coalesce(p_watch::text, p_library::text, p_name), 0));
  IF p_watch IS NOT NULL THEN
    SELECT id INTO v_id FROM studio.studio_knowledge_subject_sources WHERE location_id = p_location AND watch_id = p_watch;
  ELSIF p_library IS NOT NULL THEN
    SELECT id INTO v_id FROM studio.studio_knowledge_subject_sources WHERE location_id = p_location
      AND subject_id IS NOT DISTINCT FROM p_subject AND library_record_id = p_library;
  ELSE
    SELECT id INTO v_id FROM studio.studio_knowledge_subject_sources WHERE location_id = p_location
      AND subject_id IS NOT DISTINCT FROM p_subject AND kind = p_kind AND name = p_name AND watch_id IS NULL AND library_record_id IS NULL;
  END IF;
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  INSERT INTO studio.studio_knowledge_subject_sources(location_id, subject_id, kind, name, locator, watch_id, library_record_id)
  VALUES (p_location, p_subject, p_kind, left(p_name, 300), coalesce(p_locator, '{}'), p_watch, p_library) RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- Saves one excerpt. The same content in the same subject is stored once; p_key separates evidence that must not merge
-- (for example the same sentence cited from a different watch or place).
CREATE FUNCTION studio.studio_knowledge_save_excerpt(p_location text, p_subject uuid, p_source uuid, p_content text,
  p_position jsonb DEFAULT '{}', p_meta jsonb DEFAULT '{}', p_id uuid DEFAULT NULL, p_key text DEFAULT '') RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v_hash text; v_id uuid;
BEGIN
  IF p_content IS NULL OR p_content = '' THEN RAISE EXCEPTION 'Evidence needs text' USING ERRCODE = '22023'; END IF;
  v_hash := studio.studio_knowledge_content_hash(p_content, p_key);
  PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-excerpt:' || p_location || ':' || coalesce(p_subject::text, '') || ':' || v_hash, 0));
  SELECT id INTO v_id FROM studio.studio_knowledge_excerpts WHERE location_id = p_location
    AND subject_id IS NOT DISTINCT FROM p_subject AND content_hash = v_hash;
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  INSERT INTO studio.studio_knowledge_excerpts(location_id, id, subject_id, source_id, content, content_hash, position, meta)
  VALUES (p_location, coalesce(p_id, gen_random_uuid()), p_subject, p_source, p_content, v_hash, coalesce(p_position, '{}'), coalesce(p_meta, '{}'))
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- The reference excerpt for a citation of an imported Library item. It holds the cited quote and the place, never the item.
CREATE FUNCTION studio.studio_knowledge_library_excerpt(p_location text, p_subject uuid, p_record uuid, p_citation jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v_title text; v_url text; v_source uuid; v_quote text; v_key text;
BEGIN
  SELECT r.title, r.source_url INTO v_title, v_url FROM studio.studio_records r WHERE r.location_id = p_location AND r.id = p_record;
  IF NOT FOUND THEN RETURN NULL; END IF;
  v_quote := coalesce(nullif(btrim(p_citation ->> 'quote'), ''), '(no quote)');
  v_key := 'library:' || p_record::text || ':' || coalesce(p_citation ->> 'start_sec', '') || ':' || coalesce(p_citation ->> 'end_sec', '');
  v_source := studio.studio_knowledge_ensure_source(p_location, p_subject, 'library_item', coalesce(v_title, 'Library item'),
    jsonb_strip_nulls(jsonb_build_object('recordId', p_record, 'url', v_url)), NULL, p_record);
  RETURN studio.studio_knowledge_save_excerpt(p_location, p_subject, v_source, v_quote,
    jsonb_strip_nulls(jsonb_build_object('recordId', p_record, 'startSec', p_citation -> 'start_sec', 'endSec', p_citation -> 'end_sec')),
    jsonb_strip_nulls(jsonb_build_object('_title', v_title, '_sourceUrl', v_url)), NULL, v_key);
END $$;

-- Presents a source for the readers that load one by id. It is a Library record, or else an excerpt shaped like the record
-- the evidence used to be (description is the excerpt text), so intake, snapshot and reader code keeps one loader.
CREATE FUNCTION studio.studio_knowledge_source_record(p_location text, p_id uuid) RETURNS SETOF studio.studio_records
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE r studio.studio_records%rowtype; x studio.studio_knowledge_excerpts%rowtype;
BEGIN
  RETURN QUERY SELECT * FROM studio.studio_records WHERE location_id = p_location AND id = p_id;
  IF FOUND THEN RETURN; END IF;
  SELECT * INTO x FROM studio.studio_knowledge_excerpts WHERE location_id = p_location AND id = p_id;
  IF NOT FOUND THEN RETURN; END IF;
  r.location_id := x.location_id; r.id := x.id; r.kind := 'reference';
  r.title := coalesce(nullif(x.meta ->> '_title', ''), 'Evidence');
  r.payload := x.meta || jsonb_build_object('description', x.content);
  r.source_url := x.meta ->> '_sourceUrl';
  r.approved := false; r.archived := false; r.version := 1;
  r.created_at := x.created_at; r.updated_at := x.created_at; r.script_template_selected := false;
  RETURN NEXT r;
END $$;

-- Immutable: no update, and no delete except through the prune function (or a cascade from the Location).
CREATE FUNCTION studio.studio_knowledge_excerpt_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path TO '' AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN RAISE EXCEPTION 'Knowledge evidence is immutable' USING ERRCODE = '55000'; END IF;
  IF current_setting('studio.knowledge_prune', true) = 'on' OR pg_trigger_depth() > 1 THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'Knowledge evidence is only removed by the retention prune' USING ERRCODE = '55000';
END $$;
CREATE TRIGGER studio_knowledge_excerpt_guard BEFORE UPDATE OR DELETE ON studio.studio_knowledge_excerpts
  FOR EACH ROW EXECUTE FUNCTION studio.studio_knowledge_excerpt_guard();

-- Removes excerpts that no citation, takeaway, open proposal or active run uses once they are older than the retention.
CREATE FUNCTION studio.studio_knowledge_prune_excerpts(p_location text, p_retention interval DEFAULT '30 days') RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE removed integer;
BEGIN
  PERFORM set_config('studio.knowledge_prune', 'on', true);
  WITH doomed AS (
    SELECT x.id FROM studio.studio_knowledge_excerpts x
    WHERE x.location_id = p_location AND x.created_at < clock_timestamp() - p_retention
      AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_evidence e WHERE e.location_id = x.location_id AND e.excerpt_id = x.id)
      AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_insights i WHERE i.location_id = x.location_id AND i.source_id = x.id)
      AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_updates u WHERE u.location_id = x.location_id
        AND u.status IN ('proposed', 'staged') AND u.evidence_refs::text LIKE '%' || x.id::text || '%')
      AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_agent_intakes it JOIN studio.studio_jobs j ON j.id = it.job_id
        WHERE it.location_id = x.location_id AND it.source_id = x.id AND j.status IN ('queued', 'running'))
  ), gone AS (
    DELETE FROM studio.studio_knowledge_excerpts x USING doomed d WHERE x.location_id = p_location AND x.id = d.id RETURNING 1
  ) SELECT count(*) INTO removed FROM gone;
  PERFORM set_config('studio.knowledge_prune', 'off', true);
  RETURN removed;
END $$;

-- Every watch has one source. Creating a watch creates it; changing a watch keeps it in step.
CREATE FUNCTION studio.studio_knowledge_watch_source_sync() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v_locator jsonb; v_cursor jsonb;
BEGIN
  IF NEW.subject_id IS NULL THEN RETURN NULL; END IF;
  SELECT coalesce(jsonb_object_agg(k, v), '{}') INTO v_locator FROM jsonb_each(NEW.target) AS t(k, v) WHERE left(k, 1) <> '_';
  v_cursor := jsonb_strip_nulls(jsonb_build_object('fingerprint', NEW.last_fingerprint, 'checkedAt', NEW.last_checked_at));
  IF TG_OP = 'INSERT' THEN
    INSERT INTO studio.studio_knowledge_subject_sources(location_id, subject_id, kind, name, locator, cursor, enabled, watch_id)
    VALUES (NEW.location_id, NEW.subject_id, studio.studio_knowledge_watch_source_kind(NEW.source_type),
      studio.studio_knowledge_watch_source_name(NEW.source_type, NEW.target), v_locator, v_cursor, NEW.enabled, NEW.id)
    ON CONFLICT DO NOTHING;
  ELSE
    UPDATE studio.studio_knowledge_subject_sources SET enabled = NEW.enabled, locator = v_locator, cursor = v_cursor,
      name = studio.studio_knowledge_watch_source_name(NEW.source_type, NEW.target)
    WHERE location_id = NEW.location_id AND watch_id = NEW.id
      AND (enabled, locator, cursor, name) IS DISTINCT FROM (NEW.enabled, v_locator, v_cursor, studio.studio_knowledge_watch_source_name(NEW.source_type, NEW.target));
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER studio_knowledge_watch_source_sync AFTER INSERT OR UPDATE ON studio.studio_knowledge_watches
  FOR EACH ROW EXECUTE FUNCTION studio.studio_knowledge_watch_source_sync();

-- A citation always has an excerpt. Writers may still pass the id of what they cite in source_id: an excerpt id is used as it
-- is, and an imported Library item gets its reference excerpt.
CREATE FUNCTION studio.studio_knowledge_evidence_excerpt() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v_subject uuid;
BEGIN
  IF NEW.excerpt_id IS NOT NULL THEN
    NEW.source_id := coalesce(NEW.source_id, NEW.excerpt_id);
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM studio.studio_knowledge_excerpts x WHERE x.location_id = NEW.location_id AND x.id = NEW.source_id) THEN
    NEW.excerpt_id := NEW.source_id;
    RETURN NEW;
  END IF;
  SELECT coalesce(i.subject_id, t.subject_id) INTO v_subject FROM studio.studio_knowledge_insights i
    LEFT JOIN studio.studio_knowledge_topics t ON t.location_id = i.location_id AND t.id = i.topic_id
    WHERE i.location_id = NEW.location_id AND i.id = NEW.insight_id;
  NEW.excerpt_id := studio.studio_knowledge_library_excerpt(NEW.location_id, v_subject, NEW.source_id, NEW.payload);
  IF NEW.excerpt_id IS NULL THEN
    RAISE EXCEPTION 'The cited source is unavailable' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END $$;

-- Evidence excerpts have no coverage mirror; only Library records keep one.
CREATE FUNCTION studio.studio_knowledge_source_mirror_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM studio.studio_records r WHERE r.location_id = NEW.location_id AND r.id = NEW.id)
    AND EXISTS (SELECT 1 FROM studio.studio_knowledge_excerpts x WHERE x.location_id = NEW.location_id AND x.id = NEW.id) THEN
    RETURN NULL;
  END IF;
  RETURN NEW;
END $$;

-- Deleting a Library record removes the runs that were reading it, as the foreign key used to.
CREATE FUNCTION studio.studio_knowledge_record_intake_cleanup() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  DELETE FROM studio.studio_knowledge_agent_intakes WHERE location_id = OLD.location_id AND source_id = OLD.id
    AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_excerpts x WHERE x.location_id = OLD.location_id AND x.id = OLD.id);
  RETURN OLD;
END $$;

REVOKE ALL ON FUNCTION
  studio.studio_knowledge_content_hash(text, text), studio.studio_knowledge_excerpt_meta(jsonb, text, text),
  studio.studio_knowledge_watch_position(jsonb), studio.studio_knowledge_watch_source_kind(text),
  studio.studio_knowledge_watch_source_name(text, jsonb), studio.studio_knowledge_learn_source_name(text, uuid),
  studio.studio_knowledge_ensure_source(text, uuid, text, text, jsonb, uuid, uuid),
  studio.studio_knowledge_save_excerpt(text, uuid, uuid, text, jsonb, jsonb, uuid, text),
  studio.studio_knowledge_library_excerpt(text, uuid, uuid, jsonb), studio.studio_knowledge_source_record(text, uuid),
  studio.studio_knowledge_excerpt_guard(), studio.studio_knowledge_prune_excerpts(text, interval),
  studio.studio_knowledge_watch_source_sync(), studio.studio_knowledge_evidence_excerpt(),
  studio.studio_knowledge_source_mirror_guard(), studio.studio_knowledge_record_intake_cleanup() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.studio_knowledge_prune_excerpts(text, interval) TO service_role;
CREATE OR REPLACE FUNCTION studio.studio_queue_knowledge_intake(p_location text, p_app text, p_actor text, p_source uuid, p_subject uuid, p_watch uuid, p_authority text, p_transcription uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE r studio.studio_records%rowtype; j studio.studio_jobs%rowtype; evidence_key text;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_actor,false);
 PERFORM studio.studio_check_knowledge_intake(p_location,p_subject,p_watch,p_authority);
 IF p_watch IS NOT NULL AND EXISTS (
   SELECT 1 FROM studio.studio_knowledge_watches WHERE location_id=p_location AND id=p_watch AND target ? '_watch'
     AND (target#>>'{_watch,actor}' IS DISTINCT FROM p_actor OR target#>>'{_watch,app}' IS DISTINCT FROM p_app)
 ) THEN RAISE EXCEPTION 'Watch authorizer changed' USING ERRCODE='42501'; END IF;
 SELECT * INTO r FROM studio.studio_knowledge_source_record(p_location,p_source) WHERE kind='reference' AND NOT archived;
 IF NOT FOUND OR (p_transcription IS NOT NULL AND NOT EXISTS (
   SELECT 1 FROM studio.studio_video_transcriptions WHERE location_id=p_location AND id=p_transcription AND record_id=p_source AND transcript_applied
 )) THEN RAISE EXCEPTION 'Saved source evidence unavailable' USING ERRCODE='P0002'; END IF;
 evidence_key:=encode(sha256(convert_to(jsonb_build_array(r.source_url,studio.studio_knowledge_intake_evidence(r.payload))::text,'UTF8')),'hex');
 j:=studio.studio_enqueue_job(p_location,'studio.import_knowledge',jsonb_strip_nulls(jsonb_build_object(
    'app',p_app,'recordId',p_source,'sourceUrl',r.source_url,'subjectId',p_subject,'watchId',p_watch,
    'authority',p_authority,'evidenceKey',evidence_key)),
    'knowledge-intake:'||encode(sha256(convert_to(jsonb_build_array(p_source,p_subject,p_watch,p_authority,evidence_key)::text,'UTF8')),'hex'),
    p_actor,20);
 RETURN j.id;
END $function$;

CREATE OR REPLACE FUNCTION studio.studio_queue_import_knowledge(p_location text, p_app text, p_actor text, p_source uuid, p_transcription uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE r studio.studio_records%rowtype; j studio.studio_jobs%rowtype;
  job_key text:='import-knowledge:'||p_source::text;
BEGIN
  PERFORM studio.studio_lock_location_member(p_location,p_app,p_actor);
  PERFORM pg_advisory_xact_lock(hashtextextended(job_key,0));
  SELECT * INTO r FROM studio.studio_knowledge_source_record(p_location,p_source) WHERE kind='reference' AND NOT archived;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT id INTO j.id FROM studio.studio_jobs WHERE location_id=p_location AND idempotency_key=job_key;
  IF FOUND THEN RETURN j.id; END IF;
  IF p_transcription IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM studio.studio_video_transcriptions v WHERE v.id=p_transcription AND v.location_id=p_location AND v.record_id=p_source
  ) THEN RAISE EXCEPTION 'Unknown source transcription' USING ERRCODE='22023'; END IF;
  j:=studio.studio_enqueue_job(p_location,'studio.import_knowledge',
    jsonb_strip_nulls(jsonb_build_object('app',p_app,'recordId',p_source,'sourceUrl',r.source_url,'transcriptionId',p_transcription)),
    job_key,p_actor,20);
  RETURN j.id;
END;
$function$;

CREATE OR REPLACE FUNCTION studio.studio_queue_knowledge_thread_agent(p_location text, p_watch uuid, p_token uuid, p_worker_lease uuid, p_collection uuid, p_source uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE w studio.studio_knowledge_watches%rowtype; collection studio.studio_jobs%rowtype;
 r studio.studio_records%rowtype; j studio.studio_jobs%rowtype; d studio.studio_devices%rowtype;
 source_kind text; focus uuid; rev uuid; digest text; plan jsonb;
BEGIN
 w:=studio.studio_lock_knowledge_watch(p_location,p_watch,p_token,p_worker_lease);
 IF w.id IS NULL OR p_worker_lease IS NULL OR w.source_type<>'agent_conversations' OR NOT EXISTS (
   SELECT 1 FROM studio.studio_knowledge_agent_locations WHERE location_id=p_location
 ) THEN RAISE EXCEPTION 'Conversation agent is unavailable for this source' USING ERRCODE='42501'; END IF;
 SELECT * INTO collection FROM studio.studio_jobs WHERE location_id=p_location AND id=p_collection
   AND kind='studio.knowledge_repository' AND status='succeeded' AND execution_target='device'
   AND created_by_clerk_user_id=w.target#>>'{_watch,actor}'
   AND payload @> jsonb_build_object('watchId',p_watch,'token',p_token,'conversationAgent',true);
 IF NOT FOUND THEN RAISE EXCEPTION 'Conversation collection unavailable' USING ERRCODE='KA005'; END IF;
 SELECT * INTO r FROM studio.studio_knowledge_source_record(p_location,p_source) WHERE kind='reference' AND NOT archived AND payload#>>'{knowledgeWatch,id}'=p_watch::text
   AND payload#>>'{importEvidence,sourceType}'='agent_conversations';
 IF NOT FOUND THEN RAISE EXCEPTION 'Conversation evidence unavailable' USING ERRCODE='KA005'; END IF;
 digest:=encode(sha256(convert_to(r.payload->>'description','UTF8')),'hex');
 IF digest IS NULL OR digest IS DISTINCT FROM r.payload#>>'{knowledgeWatch,fingerprint}'
   OR NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_agent_parts(r.id,r.payload->>'description'))
   OR octet_length(r.payload->>'description')>245000 THEN
   RAISE EXCEPTION 'Conversation evidence changed or exceeded its bounds' USING ERRCODE='KA005';
 END IF;
 SELECT a.* INTO j FROM studio.studio_knowledge_agent_intakes i JOIN studio.studio_jobs a ON a.id=i.job_id
 WHERE i.location_id=p_location AND i.source_id=r.id AND i.source_version=r.version AND i.body_hash=digest
   AND (a.status IN ('queued','running','succeeded') OR a.payload->>'collectionId'=p_collection::text)
 ORDER BY a.created_at DESC LIMIT 1;
 IF FOUND THEN RETURN jsonb_build_object('id',j.id,'status',j.status); END IF;
 SELECT * INTO d FROM studio.studio_devices WHERE id=collection.device_id AND location_id=p_location
   AND app=w.target#>>'{_watch,app}' AND created_by=collection.created_by_clerk_user_id
   AND report->>'knowledgeAgentConversationVersion'='1' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Update and restart the paired Mac companion' USING ERRCODE='KW004'; END IF;
 plan:=studio.studio_knowledge_agent_route(d);
 IF coalesce(jsonb_array_length(plan->'candidates'),0)=0 THEN RETURN NULL; END IF;
 source_kind:=coalesce(w.target#>>'{_learning,kind}','watch');
 focus:=coalesce((w.target#>>'{_learning,topicId}')::uuid,w.subject_id);
 IF studio.studio_knowledge_agent_path(p_location,w.subject_id,focus) IS NULL THEN
   RAISE EXCEPTION 'Knowledge scope changed' USING ERRCODE='KA001';
 END IF;
 rev:=md5(jsonb_build_array(p_location,r.id,r.version,digest,p_collection)::text)::uuid;
 j:=studio.studio_enqueue_job(p_location,'studio.knowledge_agent',jsonb_build_object(
   'subjectId',w.subject_id,'topicId',focus,'sourceRevisionId',rev,'sourceKind',source_kind,
   'watchId',w.id,'collectionId',p_collection,'promptVersion','studio.knowledge-agent.v1'),
   'knowledge-agent:'||rev,d.created_by,1);
 UPDATE studio.studio_jobs SET execution_target='device',device_id=d.id,route=plan WHERE id=j.id;
 INSERT INTO studio.studio_knowledge_agent_intakes(location_id,id,source_id,source_version,body_hash,job_id)
 VALUES(p_location,rev,r.id,r.version,digest,j.id);
 RETURN jsonb_build_object('id',j.id,'status',j.status);
END $function$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_agent_tool_before_duplicate_guard(j studio.studio_jobs, p_intake studio.studio_knowledge_agent_intakes, p_tool text, a jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE subject uuid:=(j.payload->>'subjectId')::uuid; root uuid; section uuid; offset_n integer:=0;
 page_size integer:=10; next_offset integer; cap uuid:=p_intake.capability; result jsonb; path jsonb;
 i studio.studio_knowledge_insights%rowtype; t studio.studio_knowledge_topics%rowtype;
 r studio.studio_records%rowtype; b studio.studio_knowledge_briefs%rowtype;
 levels studio.studio_knowledge_reading_levels%rowtype; part record; section_text text; level_name text; rev bigint;
 parts uuid[]; received uuid[]; staged_ids uuid[]; wanted uuid[]; skip_reason jsonb; receipt uuid; proposal jsonb;
BEGIN
 
 IF p_tool='link' THEN
   IF NOT j.payload ? 'sourceKind' OR a ? 'operation' THEN RAISE EXCEPTION 'Link unavailable' USING ERRCODE='KA004'; END IF;
   p_tool:='propose_change';
   a:=a||'{"operation":"link"}'::jsonb;
 ELSIF p_tool='propose_change' AND a->>'operation'='link' THEN
   RAISE EXCEPTION 'Use the link tool' USING ERRCODE='KA004';
 END IF;
 root:=coalesce((a->>'rootId')::uuid,subject);
 
 IF a ? 'cursor' THEN
   IF a->>'cursor' !~ '^[0-9]{1,6}_[a-f0-9]{64}$' THEN RAISE EXCEPTION 'Invalid cursor' USING ERRCODE='KA004'; END IF;
   offset_n:=split_part(a->>'cursor','_',1)::integer;
   IF studio.studio_knowledge_agent_cursor(cap,p_tool,a,offset_n)<>a->>'cursor' THEN
     RAISE EXCEPTION 'Cursor does not belong to this request' USING ERRCODE='KA004';
   END IF;
 END IF;
 SELECT * INTO r FROM studio.studio_knowledge_source_record(j.location_id,p_intake.source_id)
   WHERE kind='reference' AND NOT archived;
 IF p_intake.source_id IS NOT NULL AND (NOT FOUND OR r.version<>p_intake.source_version OR
    encode(sha256(convert_to(r.payload->>'description','UTF8')),'hex') IS DISTINCT FROM p_intake.body_hash) THEN
   RAISE EXCEPTION 'Pinned source revision is unavailable' USING ERRCODE='KA005';
 END IF;
 IF p_tool IN ('list_outline','search_knowledge') THEN
   path:=studio.studio_knowledge_agent_path(j.location_id,subject,root);
   IF path IS NULL THEN RAISE EXCEPTION 'Topic unavailable in this subject' USING ERRCODE='KA001'; END IF;
 END IF;
 CASE p_tool
 WHEN 'list_outline' THEN
   WITH RECURSIVE tree AS (
     SELECT kt.id,kt.parent_id,kt.payload,studio.studio_knowledge_agent_topic_version(kt) AS version,0 AS depth FROM studio.studio_knowledge_topics kt
     WHERE kt.location_id=j.location_id AND kt.subject_id=subject AND kt.id=root
     UNION ALL SELECT child.id,child.parent_id,child.payload,studio.studio_knowledge_agent_topic_version(child),tree.depth+1
     FROM studio.studio_knowledge_topics child JOIN tree ON child.parent_id=tree.id
     WHERE child.location_id=j.location_id AND child.subject_id=subject
   ), counts AS (
     SELECT ki.topic_id,count(*) AS total FROM studio.studio_knowledge_insights ki JOIN tree ON tree.id=ki.topic_id
     WHERE ki.location_id=j.location_id AND ki.status='approved' AND ki.superseded_by IS NULL
       AND studio.studio_knowledge_code_current(j.location_id,ki.id) GROUP BY ki.topic_id
   ), page AS (
     SELECT tree.id,tree.parent_id,tree.payload->>'name' AS name,tree.version,tree.depth,
       studio.studio_knowledge_agent_path(j.location_id,subject,tree.id) AS path,
       nullif(kb.headline,'') AS headline,coalesce(c.total,0) AS "directCount"
     FROM tree LEFT JOIN counts c ON c.topic_id=tree.id
     LEFT JOIN studio.studio_knowledge_briefs kb ON kb.location_id=j.location_id AND kb.topic_id=tree.id
     WHERE tree.depth<=coalesce((a->>'depth')::integer,8)
     ORDER BY tree.depth,tree.id OFFSET offset_n LIMIT page_size+1
   )
   SELECT jsonb_build_object('rootId',root,'path',path,'approvedCount',coalesce((SELECT sum(total) FROM counts),0),
     'topicCount',(SELECT count(*) FROM tree),'hasMore',(SELECT count(*)>page_size FROM page),
     'items',coalesce((SELECT jsonb_agg(to_jsonb(p)) FROM (SELECT * FROM page LIMIT page_size) p),'[]')) INTO result;
 WHEN 'search_knowledge' THEN
   section:=(a->>'relatedTo')::uuid;
   IF section IS NOT NULL AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_insights
      WHERE location_id=j.location_id AND subject_id=subject AND id=section AND status='approved') THEN
     RAISE EXCEPTION 'Related section unavailable' USING ERRCODE='KA001';
   END IF;
   page_size:=coalesce((a->>'limit')::int,8);
   result:=studio.studio_knowledge_agent_search(j.location_id,subject,root,
     coalesce((a->>'includeDescendants')::boolean,true),a->>'query',(a->>'asOf')::date,section,offset_n,page_size);
 WHEN 'read_section' THEN
   section:=(a->>'id')::uuid;
   level_name:=coalesce(a->>'level','full');
   IF offset_n<>0 THEN RAISE EXCEPTION 'There is no next section page' USING ERRCODE='KA004'; END IF;
   SELECT * INTO i FROM studio.studio_knowledge_insights WHERE location_id=j.location_id AND subject_id=subject AND id=section
     AND ((status='approved' AND superseded_by IS NULL AND studio.studio_knowledge_code_current(j.location_id,id))
       OR (status='superseded' AND a ? 'revision' AND version=(a->>'revision')::bigint));
   IF FOUND THEN
     rev:=i.version;
     path:=studio.studio_knowledge_agent_path(j.location_id,subject,i.topic_id);
     SELECT * INTO levels FROM studio.studio_knowledge_reading_levels
     WHERE location_id=j.location_id AND target_kind='takeaway' AND target_id=i.id;
     section_text:=CASE level_name WHEN 'headline' THEN levels.levels->>'headline' WHEN 'bullets' THEN (levels.levels->'bullets')::text ELSE i.statement END;
     result:=jsonb_build_object('topicId',i.topic_id,'qualifiers',jsonb_build_object('authority',i.authority,
       'lens',i.lens,'validFrom',i.valid_from,'kind',i.payload->>'kind'),
       'evidenceRefs',studio.studio_knowledge_agent_evidence_ids(j.location_id,i.id),
       'linkedSectionIds',coalesce((SELECT jsonb_agg(linked.id) FROM (
         
         SELECT other.id FROM studio.studio_knowledge_takeaway_links l
         JOIN studio.studio_knowledge_insights other ON other.location_id=l.location_id
           AND other.id=CASE WHEN l.from_id=i.id THEN l.to_id ELSE l.from_id END
         WHERE l.location_id=j.location_id AND (l.from_id=i.id OR l.to_id=i.id)
           AND other.subject_id=subject AND other.status='approved' AND other.superseded_by IS NULL
           AND studio.studio_knowledge_code_current(j.location_id,other.id)
         UNION
         SELECT other.id FROM studio.studio_knowledge_insight_entities l
         JOIN studio.studio_knowledge_insight_entities e ON e.location_id=l.location_id AND e.entity_id=l.entity_id
         JOIN studio.studio_knowledge_insights other ON other.location_id=e.location_id AND other.id=e.insight_id
         WHERE l.location_id=j.location_id AND l.insight_id=i.id AND other.subject_id=subject
           AND other.status='approved' AND other.id<>i.id ORDER BY id LIMIT 12) linked),'[]'));
   ELSE
     SELECT * INTO t FROM studio.studio_knowledge_topics WHERE location_id=j.location_id AND subject_id=subject AND id=section;
     IF NOT FOUND THEN RAISE EXCEPTION 'Section unavailable in this subject' USING ERRCODE='KA001'; END IF;
     SELECT * INTO b FROM studio.studio_knowledge_briefs WHERE location_id=j.location_id AND topic_id=t.id;
     SELECT * INTO levels FROM studio.studio_knowledge_reading_levels
     WHERE location_id=j.location_id AND target_kind='topic' AND target_id=t.id;
     section_text:=CASE level_name WHEN 'headline' THEN nullif(b.headline,'') WHEN 'bullets' THEN (levels.levels->'bullets')::text ELSE nullif(b.brief,'') END;
     rev:=studio.studio_knowledge_agent_topic_version(t);
     path:=studio.studio_knowledge_agent_path(j.location_id,subject,t.id);
     result:=jsonb_build_object('linkedSectionIds','[]'::jsonb,'evidenceRefs','[]'::jsonb);
   END IF;
   IF a ? 'revision' AND rev<>(a->>'revision')::bigint THEN
      RAISE EXCEPTION 'Requested version unavailable' USING ERRCODE='KA002';
   END IF;
   result:=result||jsonb_build_object('id',section,'revision',rev,'path',path,'level',level_name,'text',section_text,
     'derivationStatus',coalesce(levels.state,CASE WHEN section_text IS NULL THEN 'missing' ELSE 'ready' END),'hasMore',false);
 
 WHEN 'read_thread' THEN
   IF NOT j.payload ? 'sourceKind' THEN RAISE EXCEPTION 'This run has no selected conversation' USING ERRCODE='KA001'; END IF;
   SELECT array_agg(p.part_id ORDER BY p.ordinal),max(p.ordinal),
     jsonb_agg(jsonb_build_object('partId',p.part_id,'ordinal',p.ordinal,'text',p.body,'startChar',p.start_char) ORDER BY p.ordinal)
   INTO received,next_offset,result FROM (
     SELECT * FROM studio.studio_knowledge_agent_parts(p_intake.id,r.payload->>'description') p
     WHERE p.ordinal>offset_n ORDER BY p.ordinal LIMIT 8
   ) p;
   IF result IS NULL THEN RAISE EXCEPTION 'Conversation page unavailable' USING ERRCODE='KA005'; END IF;
   UPDATE studio.studio_knowledge_agent_intakes SET read_parts=ARRAY(SELECT DISTINCT x FROM unnest(read_parts||received) x)
   WHERE location_id=j.location_id AND id=p_intake.id;
   result:=jsonb_build_object('parts',result,'scanText',r.payload->>'description',
     
     'readHead',r.payload#>'{importEvidence,conversationReadHead}',
     'earlierProposals',CASE WHEN offset_n=0 AND j.payload->>'sourceKind'='thread' THEN (
       SELECT coalesce(jsonb_agg(jsonb_build_object('id',u.id,'topicId',u.topic_id,'targetId',u.target_insight_id,
         'operation',u.pilot_change#>>'{input,operation}','text',left(u.proposed_statement,1200)) ORDER BY u.created_at,u.id),'[]')
       FROM studio.studio_knowledge_updates u WHERE u.location_id=j.location_id AND u.subject_id=subject
         AND u.status='staged' AND u.pilot_change->>'watchId'=j.payload->>'watchId'
     ) END,
 
     'hasMore',EXISTS(SELECT 1 FROM studio.studio_knowledge_agent_parts(p_intake.id,r.payload->>'description') p WHERE p.ordinal>next_offset));
 WHEN 'read_source_chunk' THEN
   IF j.payload ? 'sourceKind' THEN RAISE EXCEPTION 'Use the conversation tool for this run' USING ERRCODE='KA001'; END IF;
 
   IF (a->>'sourceRevisionId')::uuid=p_intake.id THEN
     IF a ? 'chunkId' AND a ? 'cursor' THEN RAISE EXCEPTION 'Choose a chunk or a cursor' USING ERRCODE='KA004'; END IF;
     SELECT * INTO part FROM studio.studio_knowledge_agent_parts(p_intake.id,r.payload->>'description') p
     WHERE (a ? 'chunkId' AND p.part_id=(a->>'chunkId')::uuid) OR (NOT a ? 'chunkId' AND p.ordinal=offset_n+1);
     IF NOT FOUND THEN RAISE EXCEPTION 'Source part unavailable' USING ERRCODE='KA005'; END IF;
     UPDATE studio.studio_knowledge_agent_intakes SET read_parts=array_append(read_parts,part.part_id)
     WHERE location_id=j.location_id AND id=p_intake.id AND NOT part.part_id=ANY(read_parts);
     next_offset:=part.ordinal;
     result:=jsonb_build_object('sourceRevisionId',p_intake.id,'chunkId',part.part_id,'partId',part.part_id,
       'text',part.body,'scanText',r.payload->>'description','startChar',part.start_char,'metadata',jsonb_build_object('title',r.title,'kind','pasted_text'),
       'hasMore',EXISTS(SELECT 1 FROM studio.studio_knowledge_agent_parts(p_intake.id,r.payload->>'description') p
         WHERE p.ordinal>part.ordinal));
   ELSE
     SELECT jsonb_build_object('sourceRevisionId',e.id,'chunkId',e.id,'text',e.payload->>'quote',
       'metadata',jsonb_build_object('title',rec.title,'kind','approved_citation'),'hasMore',false) INTO result
     FROM studio.studio_knowledge_evidence e JOIN studio.studio_knowledge_insights ki
       ON ki.location_id=e.location_id AND ki.id=e.insight_id AND ki.subject_id=subject AND ki.status IN ('approved','superseded')
     JOIN LATERAL studio.studio_knowledge_source_record(e.location_id,e.source_id) rec ON NOT rec.archived
     WHERE e.location_id=j.location_id AND e.id=(a->>'sourceRevisionId')::uuid AND e.payload ? 'quote'
       AND (NOT a ? 'chunkId' OR e.id=(a->>'chunkId')::uuid) AND NOT a ? 'cursor';
     IF NOT FOUND THEN RAISE EXCEPTION 'Source revision unavailable for this run' USING ERRCODE='KA001'; END IF;
   END IF;
 WHEN 'propose_change' THEN
   IF p_intake.final_request IS NOT NULL THEN RAISE EXCEPTION 'Intake is already finalized' USING ERRCODE='KA004'; END IF;
   IF p_intake.staged ? (a->>'requestKey') THEN
     proposal:=p_intake.staged->(a->>'requestKey');
     IF proposal->'input' IS DISTINCT FROM a THEN RAISE EXCEPTION 'Request key was used for another change' USING ERRCODE='KA004'; END IF;
   ELSE
     IF (SELECT count(*) FROM jsonb_object_keys(p_intake.staged))>=20 THEN
       RAISE EXCEPTION 'Proposal limit reached' USING ERRCODE='KA006';
     END IF;
     receipt:=md5(p_intake.id::text||':'||(a->>'requestKey'))::uuid;
     proposal:=studio.studio_knowledge_agent_proposal(j,p_intake,r.payload->>'description',a)||jsonb_build_object('proposalId',receipt);
     UPDATE studio.studio_knowledge_agent_intakes SET staged=staged||jsonb_build_object(a->>'requestKey',proposal)
     WHERE location_id=j.location_id AND id=p_intake.id;
   END IF;
   RETURN jsonb_build_object('proposalId',proposal->'proposalId','affectedSections',
     to_jsonb(ARRAY[(a->>'targetTopicId')::uuid])||coalesce(a->'targetIds','[]'));
 WHEN 'complete_intake' THEN
   SELECT ARRAY(SELECT part_id FROM studio.studio_knowledge_agent_parts(p_intake.id,r.payload->>'description') ORDER BY part_id) INTO parts;
   SELECT ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(a->'processedPartIds') ORDER BY value::uuid),
     ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(a->'proposalIds') ORDER BY value::uuid),
     ARRAY(SELECT (value->>'proposalId')::uuid FROM jsonb_each(p_intake.staged) ORDER BY (value->>'proposalId')::uuid)
     INTO received,wanted,staged_ids;
   
   skip_reason:=coalesce(a->'skipReasons','{}');
   IF nullif(btrim(a->>'skipReason'),'') IS NOT NULL AND length(a->>'skipReason')<=400 THEN
     SELECT coalesce(jsonb_object_agg(p::text,a->>'skipReason' ORDER BY p),'{}')||skip_reason INTO skip_reason
     FROM unnest(received) p;
     a:=a||jsonb_build_object('skipReasons',skip_reason);
   END IF;
 
   IF parts IS DISTINCT FROM received OR NOT parts<@p_intake.read_parts THEN
     RAISE EXCEPTION 'Read and include all source parts' USING ERRCODE='KA007';
   END IF;
   IF NOT wanted<@staged_ids OR cardinality(wanted)<>(SELECT count(DISTINCT k) FROM unnest(wanted) k)
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(skip_reason) k WHERE NOT k::uuid=ANY(parts))
     OR EXISTS (SELECT 1 FROM unnest(parts) p WHERE NOT skip_reason ? p::text AND NOT EXISTS (
       SELECT 1 FROM jsonb_each(p_intake.staged) s CROSS JOIN LATERAL jsonb_array_elements(s.value#>'{input,evidenceRefs}') e
       WHERE (s.value->>'proposalId')::uuid=ANY(wanted) AND e->>'chunkId'=p::text)) THEN
     RAISE EXCEPTION 'Include staged receipts and reasons for uncovered parts' USING ERRCODE='KA007';
   END IF;
   IF p_intake.final_request IS NOT NULL AND p_intake.final_request IS DISTINCT FROM a THEN
     RAISE EXCEPTION 'Intake already has a finalization request' USING ERRCODE='KA004';
   END IF;
   UPDATE studio.studio_knowledge_agent_intakes SET final_request=a WHERE location_id=j.location_id AND id=p_intake.id;
   RETURN jsonb_build_object('completeRequested',true,'processedParts',cardinality(received),
     'proposalCount',cardinality(wanted),'remainingCoverage',0);
 ELSE
   RAISE EXCEPTION 'Unknown tool' USING ERRCODE='KA004';
 END CASE;
 RETURN (result-'hasMore')||jsonb_build_object('nextCursor',CASE WHEN (result->>'hasMore')::boolean
   THEN studio.studio_knowledge_agent_cursor(cap,p_tool,a-'chunkId',coalesce(next_offset,offset_n+page_size)) END,
   'coverage',CASE WHEN (result->>'hasMore')::boolean THEN 'partial' ELSE 'complete' END);
END $function$;

CREATE OR REPLACE FUNCTION studio.studio_complete_knowledge_agent(j studio.studio_jobs, p_intake studio.studio_knowledge_agent_intakes, p_result jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE rec studio.studio_records%rowtype; entry jsonb; change jsonb; a jsonb; op text; action text;
 subject uuid:=(j.payload->>'subjectId')::uuid; target uuid; dest uuid; claim_id uuid; n integer:=0; reasons text;
BEGIN
 IF p_intake.final_request IS NULL OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(j.route->'candidates') r
   WHERE r->>'kind'='device_'||(p_result->>'provider') AND coalesce(r->>'model','native-default')=p_result->>'model') THEN
   RAISE EXCEPTION 'Missing intake receipt or admitted native route' USING ERRCODE='KA007';
 END IF;
 
 IF j.payload ? 'watchId' THEN
   PERFORM 1 FROM studio.studio_knowledge_watches w JOIN studio.studio_jobs c
     ON c.location_id=w.location_id AND c.id=(j.payload->>'collectionId')::uuid
   WHERE w.location_id=j.location_id AND w.id=(j.payload->>'watchId')::uuid AND w.enabled
     AND w.target#>>'{_watch,actor}'=j.created_by_clerk_user_id
     AND w.target#>>'{_watch,token}'=c.payload->>'token'
     AND (w.target#>>'{_watch,leaseUntil}')::timestamptz>clock_timestamp() FOR SHARE OF w;
   IF NOT FOUND THEN RAISE EXCEPTION 'The conversation watch lease is no longer active' USING ERRCODE='KA008'; END IF;
 END IF;
 PERFORM 1 FROM studio.studio_records WHERE location_id=j.location_id AND id=p_intake.source_id FOR SHARE;
 SELECT * INTO rec FROM studio.studio_knowledge_source_record(j.location_id,p_intake.source_id)
   WHERE kind='reference' AND NOT archived;
 IF NOT FOUND OR rec.version<>p_intake.source_version OR
    encode(sha256(convert_to(rec.payload->>'description','UTF8')),'hex') IS DISTINCT FROM p_intake.body_hash THEN
   RAISE EXCEPTION 'Source version unavailable' USING ERRCODE='KA005';
 END IF;
 
 IF p_intake.final_request ? 'supersededProposalIds' THEN
   IF j.payload->>'sourceKind' IS DISTINCT FROM 'thread' OR EXISTS (
     SELECT 1 FROM jsonb_array_elements_text(p_intake.final_request->'supersededProposalIds') x(id)
     WHERE NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_updates u WHERE u.location_id=j.location_id
       AND u.subject_id=subject AND u.id=x.id::uuid AND u.status='staged' AND u.pilot_change->>'watchId'=j.payload->>'watchId')
   ) THEN RAISE EXCEPTION 'Earlier proposal unavailable' USING ERRCODE='KA001'; END IF;
   UPDATE studio.studio_knowledge_updates SET status='superseded',decided_at=clock_timestamp(),
     decision=jsonb_build_object('reason','Superseded by later conversation evidence.')
   WHERE location_id=j.location_id AND status='staged' AND pilot_change->>'watchId'=j.payload->>'watchId'
     AND id IN (SELECT value::uuid FROM jsonb_array_elements_text(p_intake.final_request->'supersededProposalIds'));
 END IF;
 INSERT INTO studio.studio_knowledge_sources(location_id,id,payload,total_units,covered_units)
 VALUES(j.location_id,rec.id,jsonb_build_object('id',rec.id,'title',rec.title,'origin','knowledge_agent'),
     cardinality(p_intake.read_parts),cardinality(p_intake.read_parts))
 ON CONFLICT(location_id,id) DO NOTHING;
 FOR entry IN SELECT value FROM jsonb_each(p_intake.staged)
   WHERE (p_intake.final_request->'proposalIds') ? (value->>'proposalId') ORDER BY key LOOP
   a:=entry->'input'; op:=a->>'operation'; claim_id:=(entry->>'proposalId')::uuid;
   change:=studio.studio_knowledge_agent_proposal(j,p_intake,rec.payload->>'description',a);
   action:=CASE op WHEN 'insert' THEN 'add' WHEN 'create_topic' THEN 'add' WHEN 'flag_conflict' THEN 'contradict'
     WHEN 'link' THEN 'corroborate' WHEN 'move' THEN 'revise' WHEN 'merge' THEN 'revise' ELSE op END;
   target:=(a#>>'{targetIds,0}')::uuid;
   dest:=(a->>'targetTopicId')::uuid;
   INSERT INTO studio.studio_knowledge_updates(location_id,id,subject_id,topic_id,action,target_insight_id,
     target_version,proposed_statement,proposed_kind,proposed_lens,evidence_refs,reasoning,authority,
     produced_by_job_id,model,idempotency_key,pilot_change,status)
   VALUES(j.location_id,claim_id,subject,dest,action,target,(change#>>'{before,version}')::bigint,
     change->>'after',CASE WHEN target IS NULL THEN 'claim' END,coalesce((SELECT lens FROM studio.studio_knowledge_insights
       WHERE location_id=j.location_id AND id=target),'feature'),change->'evidence',a->>'reason','internal',
     
     j.id,p_result->>'model','knowledge-agent:'||claim_id,
     (change-'evidence')||jsonb_strip_nulls(jsonb_build_object('watchId',j.payload->'watchId')),
     CASE WHEN j.payload->>'sourceKind'='thread' THEN 'staged' ELSE 'proposed' END);
   n:=n+1;
 END LOOP;
 SELECT left(string_agg(DISTINCT value,' ' ORDER BY value),600) INTO reasons FROM jsonb_each_text(p_intake.final_request->'skipReasons');
 IF NOT studio.studio_complete_job(j.id,j.lease_owner,j.lease_token,
   
   p_result-'capability'||jsonb_build_object('proposed',n,'skipReason',reasons)||
     CASE WHEN j.payload ? 'sourceKind' THEN jsonb_build_object('readHead',rec.payload#>'{importEvidence,conversationReadHead}') ELSE '{}'::jsonb END) THEN
   RAISE EXCEPTION 'Lease expired before finalization' USING ERRCODE='KA008';
 END IF;
 UPDATE studio.studio_knowledge_agent_intakes SET capability=NULL,capability_expires_at=NULL,staged='{}'
 WHERE location_id=j.location_id AND id=p_intake.id;
 RETURN true;
END $function$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_extraction_inputs(p_location_id text, p_actor_app text, p_clerk_user_id text, p_source_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r studio.studio_records%rowtype; inputs jsonb:='[]'; field text; item record;
begin
 perform studio.studio_lock_location_member(p_location_id,p_actor_app,p_clerk_user_id);
 select * into r from studio.studio_knowledge_source_record(p_location_id,p_source_id);
 if not found or r.archived or r.kind not in ('reference','content') then raise exception 'Source unavailable' using errcode='22023'; end if;
 foreach field in array array['transcript','description','notes','script'] loop
  if jsonb_typeof(r.payload->field)='string' and r.payload->>field !~ '^[[:space:]]*$' then
   inputs:=inputs||jsonb_build_array(jsonb_build_object('mode','record_text','inputId',field,'label','Saved '||field,'totalUnits',ceil(char_length(r.payload->>field)::numeric/2000)::integer));
  end if;
 end loop;
 for item in select transcription_id,max(unit_index)+1 as n from studio.studio_knowledge_source_units where location_id=p_location_id and source_id=p_source_id group by transcription_id order by transcription_id limit 20 loop
  inputs:=inputs||jsonb_build_array(jsonb_build_object('mode','source_units','inputId',item.transcription_id,'label','Imported units: '||item.transcription_id,'totalUnits',item.n));
 end loop;
 for item in select t.upload_id,ceil(char_length(t.text)::numeric/2000)::integer as n,u.original_filename from studio.studio_transcripts t join studio.studio_uploads u on u.id=t.upload_id and u.location_id=t.location_id
  where t.location_id=p_location_id and u.record_id=p_source_id and u.status='uploaded' and char_length(t.text)>0 order by t.created_at desc limit 20 loop
  inputs:=inputs||jsonb_build_array(jsonb_build_object('mode','upload_transcript','inputId',item.upload_id,'label','Upload transcript: '||item.original_filename,'totalUnits',item.n));
 end loop;
 return jsonb_build_object('source',jsonb_build_object('id',r.id,'version',r.version,'title',r.title),'inputs',inputs);
end; $function$;

CREATE OR REPLACE FUNCTION studio.studio_build_knowledge_range_snapshot(p_location_id text, p_source_id uuid, p_expected_version bigint, p_mode text, p_input_id text, p_start_unit integer, p_unit_count integer, p_focus text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r studio.studio_records%rowtype; full_text text; total integer; text_length integer; units jsonb; fingerprint text; selected integer;
begin
 if p_mode is null or p_mode not in ('record_text','source_units','upload_transcript') or p_input_id is null or length(p_input_id) not between 1 and 200
  or p_start_unit is null or p_start_unit not between 0 and 1000000 or p_unit_count is null or p_unit_count not between 1 and 8
  or p_focus is null or length(p_focus)>300 or p_expected_version is null or p_expected_version<1 then raise exception 'Invalid extraction range' using errcode='22023'; end if;
 select * into r from studio.studio_knowledge_source_record(p_location_id,p_source_id);
 if not found or r.version<>p_expected_version or r.archived or r.kind not in ('reference','content') then raise exception 'Source changed or unavailable' using errcode='40001'; end if;
 if char_length(r.source_url)>2000 then raise exception 'Source URL exceeds bounds' using errcode='22023'; end if;
 if p_mode='source_units' then
  perform 1 from studio.studio_knowledge_source_units where location_id=p_location_id and source_id=p_source_id and transcription_id=p_input_id
    and unit_index>=p_start_unit and unit_index<p_start_unit+p_unit_count order by unit_index,id for share;
  select coalesce(max(unit_index)+1,0) into total from studio.studio_knowledge_source_units where location_id=p_location_id and source_id=p_source_id and transcription_id=p_input_id;
  if exists(select 1 from studio.studio_knowledge_source_units where location_id=p_location_id and source_id=p_source_id and transcription_id=p_input_id
    and unit_index>=p_start_unit and unit_index<p_start_unit+p_unit_count and (jsonb_typeof(payload#>'{unit,text}') is distinct from 'string' or length(payload#>>'{unit,text}')>16000)) then
    raise exception 'Selected source units require shorter saved text inputs' using errcode='22023'; end if;
  select jsonb_agg(jsonb_build_object('id',id::text,'unitIndex',unit_index,'text',payload#>>'{unit,text}','startChar',null,'endChar',null,
    'startSeconds',case when jsonb_typeof(payload#>'{unit,start}')='number' then payload#>'{unit,start}' else null end,
    'endSeconds',case when jsonb_typeof(payload#>'{unit,end}')='number' then payload#>'{unit,end}' else null end) order by unit_index,id),
    encode(sha256(convert_to(coalesce(jsonb_agg(jsonb_build_object('id',id,'sidecar',sidecar_id,'index',unit_index,'payload',payload) order by unit_index,id)::text,''),'UTF8')),'hex'),count(*)
    into units,fingerprint,selected from studio.studio_knowledge_source_units where location_id=p_location_id and source_id=p_source_id and transcription_id=p_input_id
      and unit_index>=p_start_unit and unit_index<p_start_unit+p_unit_count;
 else
  if p_mode='record_text' then
    if p_input_id not in ('transcript','notes','script') or jsonb_typeof(r.payload->p_input_id) is distinct from 'string' then raise exception 'Choose saved text' using errcode='22023'; end if;
    full_text := r.payload->>p_input_id;
  else
    select t.text into full_text from studio.studio_transcripts t join studio.studio_uploads u on u.id=t.upload_id and u.location_id=t.location_id
      where t.location_id=p_location_id and t.upload_id=p_input_id::uuid and u.record_id=p_source_id and u.status='uploaded' for share of t,u;
    if not found then raise exception 'Completed upload transcript not found for source' using errcode='22023'; end if;
  end if;
  text_length := char_length(full_text); total := ceil(text_length::numeric/2000)::integer;
  select jsonb_agg(jsonb_build_object('id',p_mode||':'||p_input_id||':'||i::text,'unitIndex',i,'text',substring(full_text from i*2000+1 for 2000),
    'startChar',i*2000,'endChar',least(text_length,(i+1)*2000),'startSeconds',null,'endSeconds',null) order by i),count(*) into units,selected
    from generate_series(p_start_unit,least(total-1,p_start_unit+p_unit_count-1)) i;
  fingerprint := encode(sha256(convert_to(full_text,'UTF8')),'hex');
 end if;
 if total<=p_start_unit or selected<>least(p_unit_count,total-p_start_unit) or units is null or not exists
  (select 1 from jsonb_array_elements(units) u where u->>'text' !~ '^[[:space:]]*$') then raise exception 'Select a range containing saved text' using errcode='22023'; end if;
 return jsonb_build_object('source',jsonb_build_object('id',r.id,'version',r.version,'title',left(r.title,180),'url',r.source_url),
  'mode',p_mode,'inputId',p_input_id,'startUnit',p_start_unit,'unitCount',p_unit_count,'focus',p_focus,'fingerprint',fingerprint,
  'coverage',jsonb_build_object('totalUnits',total,'selectedUnits',selected,'totalCharacters',text_length),'units',units);
end; $function$;

CREATE OR REPLACE FUNCTION studio.studio_build_knowledge_snapshot_before_code(p_location_id text, p_source_id uuid, p_expected_version bigint, p_mode text, p_input_id text, p_start_unit integer, p_unit_count integer, p_focus text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE snapshot jsonb;
BEGIN
 snapshot:=studio.studio_build_knowledge_snapshot_before_conversations(p_location_id,p_source_id,p_expected_version,p_mode,p_input_id,p_start_unit,p_unit_count,p_focus);
 IF snapshot->>'mode'='outline' AND snapshot->>'evidenceVersion'='2' AND snapshot->>'curationVersion'='1'
   AND EXISTS(SELECT 1 FROM studio.studio_knowledge_source_record(p_location_id,p_source_id) r WHERE r.location_id=p_location_id AND r.id=p_source_id
     AND r.payload#>>'{importEvidence,sourceType}'='agent_conversations'
     AND r.payload#>>'{knowledgeWatch,key}' LIKE 'conversation:%') THEN
   RETURN snapshot||'{"knowledgeConversationsVersion":1}'::jsonb;
 END IF;
 RETURN snapshot;
END $function$;

CREATE OR REPLACE FUNCTION studio.studio_build_knowledge_snapshot(p_location_id text, p_source_id uuid, p_expected_version bigint, p_mode text, p_input_id text, p_start_unit integer, p_unit_count integer, p_focus text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE snapshot jsonb; src text; meta jsonb; origin_watch text; prior jsonb;
BEGIN
 snapshot:=studio.studio_build_knowledge_snapshot_before_code(p_location_id,p_source_id,p_expected_version,p_mode,p_input_id,p_start_unit,p_unit_count,p_focus);
 IF snapshot->>'mode'='outline' AND snapshot->>'evidenceVersion'='2' AND snapshot->>'curationVersion'='1' THEN
   SELECT payload#>>'{importEvidence,sourceType}',payload#>'{importEvidence,code}',payload#>>'{knowledgeWatch,id}' INTO src,meta,origin_watch FROM studio.studio_knowledge_source_record(p_location_id,p_source_id)
     WHERE location_id=p_location_id AND id=p_source_id AND payload ? 'knowledgeWatch';
   IF src='code_changes' THEN
     SELECT coalesce(jsonb_agg(to_jsonb(k)),'[]') INTO prior FROM (
       SELECT DISTINCT i.id,left(i.statement,420) AS statement,i.lens
       FROM studio.studio_knowledge_code_freshness c JOIN studio.studio_knowledge_insights i
         ON i.location_id=c.location_id AND i.id=c.insight_id
       WHERE c.location_id=p_location_id AND c.watch_id::text=origin_watch AND c.feature_key=meta->>'key' AND i.status='approved'
         AND NOT studio.studio_knowledge_code_current(i.location_id,i.id)
       ORDER BY i.id LIMIT 12
     ) k;
     RETURN snapshot||jsonb_build_object('knowledgeCodeVersion',1,'staleCodeTakeaways',prior);
   END IF;
   IF src='repository_docs' OR EXISTS (
     SELECT 1 FROM studio.studio_knowledge_source_record(p_location_id,p_source_id) r JOIN studio.studio_knowledge_watches w
       ON w.location_id=r.location_id AND w.id::text=r.payload#>>'{knowledgeWatch,id}'
     WHERE r.location_id=p_location_id AND r.id=p_source_id AND w.source_type='repository_docs'
   ) THEN RETURN snapshot||'{"knowledgeDocsHint":true}'; END IF;
 END IF;
 RETURN snapshot;
END $function$;

CREATE OR REPLACE FUNCTION studio.studio_prepare_knowledge_curator(p_job uuid, p_worker text, p_lease uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE j studio.studio_jobs%rowtype:=studio.studio_lock_knowledge_curator_job(p_job,p_worker,p_lease);
 o studio.studio_knowledge_outlines%rowtype; r studio.studio_idea_reviews%rowtype;
 subject studio.studio_knowledge_topics%rowtype;
 f jsonb; u jsonb; citation jsonb; topics jsonb; categories jsonb; candidates jsonb; finding_id text; offset_chars integer;
 code_meta jsonb; code_watch text;
 findings jsonb:='[]'; finding_ids text[]:='{}'; total_units integer:=0;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(j.location_id,j.payload->>'app',j.created_by_clerk_user_id,false);
 SELECT * INTO o FROM studio.studio_knowledge_outlines WHERE location_id=j.location_id AND id=(j.payload->>'outlineId')::uuid
   AND actor_app=j.payload->>'app';
 SELECT * INTO subject FROM studio.studio_knowledge_topics
   WHERE location_id=j.location_id AND id=(j.payload->>'subjectId')::uuid AND subject_id=id;
 IF o.id IS NULL OR subject.id IS NULL OR studio.studio_curator_outline_complete(j.location_id,o.id) IS NOT TRUE
    OR studio.studio_curator_outline_current(j.location_id,o.id) IS NOT TRUE THEN
  RAISE EXCEPTION 'Completed extraction or subject unavailable' USING ERRCODE='P0002';
 END IF;
 SELECT payload#>'{importEvidence,code}',payload#>>'{knowledgeWatch,id}' INTO code_meta,code_watch
 FROM studio.studio_knowledge_source_record(j.location_id,o.source_id) WHERE location_id=j.location_id AND id=o.source_id AND payload#>>'{importEvidence,sourceType}'='code_changes';
 WITH RECURSIVE tree AS (
   SELECT t.id,ARRAY[t.payload->>'name'] AS path FROM studio.studio_knowledge_topics t
    WHERE t.location_id=j.location_id AND t.subject_id=subject.id AND t.parent_id=subject.id
   UNION ALL
   SELECT t.id,tree.path||(t.payload->>'name') FROM studio.studio_knowledge_topics t
    JOIN tree ON t.parent_id=tree.id
    WHERE t.location_id=j.location_id AND t.subject_id=subject.id AND cardinality(tree.path)<4
 )
 SELECT coalesce(jsonb_agg(path),'[]') INTO topics FROM (SELECT path FROM tree ORDER BY cardinality(path),path LIMIT 24) t;
 SELECT coalesce(jsonb_agg(label ORDER BY usage DESC,label),'[]') INTO categories FROM (
   SELECT min(i.payload->>'category') AS label,count(*) AS usage FROM studio.studio_knowledge_insights i
   WHERE i.location_id=j.location_id AND i.subject_id=subject.id AND i.status='approved'
     AND i.superseded_by IS NULL AND i.payload->>'category' IS NOT NULL
   GROUP BY lower(i.payload->>'category') ORDER BY usage DESC,label LIMIT 16
 ) labels;
 FOR r IN SELECT * FROM studio.studio_curator_outline_batches(j.location_id,o.id) LOOP
  PERFORM studio.studio_validate_text_run_result(r.workflow,r.result,r.snapshot);
  total_units:=(r.snapshot#>>'{coverage,totalUnits}')::integer;
  FOR f IN SELECT value FROM jsonb_array_elements(r.result->'findings') LOOP
   SELECT value INTO STRICT u FROM jsonb_array_elements(r.snapshot->'units') WHERE value->>'id'=f->>'unitId';
   offset_chars:=strpos(u->>'text',f->>'quote')-1;
   finding_id:=encode(sha256(convert_to((jsonb_build_array(o.source_id,o.input_mode,o.input_id,u->>'id',
     f->>'kind',f->>'statement',f->>'quote') || CASE WHEN f->>'endUnitId' IS NOT NULL
       THEN jsonb_build_array(f->>'endUnitId',f->>'endQuote') ELSE '[]'::jsonb END)::text,'UTF8')),'hex');
   IF finding_id=ANY(finding_ids) THEN CONTINUE; END IF;
   finding_ids:=array_append(finding_ids,finding_id);
   SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id,'statement',left(c.statement,600),
     'lens',c.lens,'authority',c.authority,'version',c.version) ||
     CASE WHEN u ? 'observedAt' THEN jsonb_build_object('observedAt',(
       SELECT max(e.payload->>'observed_at') FROM studio.studio_knowledge_evidence e
       WHERE e.location_id=j.location_id AND e.insight_id=c.id AND e.payload ? 'conversation_id' AND e.payload->>'conversation_role'='user'
     )) ELSE '{}'::jsonb END ORDER BY c.score DESC,c.id),'[]') INTO candidates
   FROM studio.studio_knowledge_candidates(j.location_id,j.payload->>'app',j.created_by_clerk_user_id,subject.id,f->>'statement',NULL,4) c;
   IF code_meta IS NOT NULL THEN
     SELECT coalesce(jsonb_agg(to_jsonb(k) ORDER BY k.stale DESC,k.score DESC,k.id),'[]') INTO candidates FROM (
       SELECT i.id,left(i.statement,600) AS statement,i.lens,i.authority,i.version,
         NOT studio.studio_knowledge_code_current(i.location_id,i.id) AS stale,
         ts_rank(i.statement_search,plainto_tsquery('pg_catalog.english',f->>'statement')) AS score
       FROM studio.studio_knowledge_insights i
       WHERE i.location_id=j.location_id AND i.subject_id=subject.id AND i.status='approved'
         AND EXISTS (SELECT 1 FROM studio.studio_knowledge_code_freshness c WHERE c.location_id=i.location_id
           AND c.insight_id=i.id AND c.watch_id::text=code_watch AND c.feature_key=code_meta->>'key')
       ORDER BY (ts_rank(i.statement_search,plainto_tsquery('pg_catalog.english',f->>'statement'))>0) DESC,stale DESC,score DESC,i.id LIMIT 4
     ) k;
   END IF;
   citation:=jsonb_build_object('quote',f->>'quote','source_url',o.source_snapshot->'url','origin','hosted_extraction',
     'extraction_id',r.id,'outline_id',o.id,'source_version',o.source_version,'input_mode',o.input_mode,'input_id',o.input_id,
     'unit_id',u->>'id','unit_index',u->'unitIndex','evidence_type',u->>'evidenceType','original_unit_id',u->>'originalUnitId',
     'unit_char_start',offset_chars,'unit_char_end',offset_chars+char_length(f->>'quote'),
     'char_start',(u->>'startChar')::integer+offset_chars,'char_end',(u->>'startChar')::integer+offset_chars+char_length(f->>'quote'),
     'start_sec',u->'startSeconds','end_sec',u->'endSeconds','timing_precision','unit','basis',f#>'{curation,basis}');
   IF r.snapshot->>'evidenceVersion'='2' THEN
     citation:=citation||studio.studio_outline_evidence_span(f,r.snapshot->'units');
   END IF;
   IF u ? 'conversationId' THEN
     citation:=citation||jsonb_build_object('conversation_id',u->'conversationId','conversation_role',u->'conversationRole',
       'observed_at',u->'observedAt');
   END IF;
   IF code_meta IS NOT NULL THEN
     citation:=citation||jsonb_build_object('code_route',split_part(code_meta->>'key',':',2),'code_commit',code_meta->>'commit');
   END IF;
   findings:=findings||jsonb_build_array(jsonb_build_object('id',finding_id,'kind',f->>'kind','statement',f->>'statement',
     'suggestedTopic',f->>'suggestedTopic','basis',f#>>'{curation,basis}','citation',citation,'candidates',candidates));
  END LOOP;
 END LOOP;
 RETURN jsonb_build_object('actorId',j.created_by_clerk_user_id,'snapshot',jsonb_build_object('mode','knowledge_curate','outlineId',o.id,'source',o.source_snapshot,'subject',
   jsonb_build_object('id',subject.id,'name',subject.payload->>'name','topics',topics,'categories',categories),'totalUnits',total_units,
   'provenance',jsonb_strip_nulls(jsonb_build_object('authority',j.payload->>'authority','watchId',j.payload->>'watchId','applyNow',j.payload->'applyNow')),
   'findings',findings));
END $function$;

CREATE OR REPLACE FUNCTION studio.studio_queue_knowledge_curate(p_location text, p_app text, p_actor text, p_outline uuid, p_subject uuid, p_watch uuid, p_authority text, p_apply_now boolean DEFAULT false)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE j studio.studio_jobs%rowtype;
 job_key text:='knowledge-curate:'||p_subject::text||':'||p_outline::text||':'||coalesce(p_watch::text,'manual')||':'||p_authority
   ||CASE WHEN p_apply_now THEN ':apply:'||p_actor ELSE '' END;
BEGIN
 IF p_apply_now IS NULL OR (p_apply_now AND (p_watch IS NOT NULL OR p_authority IS DISTINCT FROM 'community')) THEN
  RAISE EXCEPTION 'Apply now is only available for manual intake' USING ERRCODE='22023';
 END IF;
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_actor,p_apply_now);
 PERFORM studio.studio_check_knowledge_intake(p_location,p_subject,p_watch,p_authority);
 IF NOT EXISTS (
   SELECT 1 FROM studio.studio_knowledge_outlines o
   JOIN LATERAL studio.studio_knowledge_source_record(o.location_id,o.source_id) r ON NOT r.archived
   WHERE o.location_id=p_location AND o.id=p_outline AND o.actor_app=p_app
 ) OR studio.studio_curator_outline_complete(p_location,p_outline) IS NOT TRUE
   OR studio.studio_curator_outline_current(p_location,p_outline) IS NOT TRUE THEN
  RAISE EXCEPTION 'A current completed extraction review is required' USING ERRCODE='P0002';
 END IF;
 j:=studio.studio_enqueue_job(p_location,'studio.knowledge_curate',jsonb_strip_nulls(jsonb_build_object(
   'app',p_app,'outlineId',p_outline,'subjectId',p_subject,'watchId',p_watch,'authority',p_authority,'applyNow',p_apply_now)),job_key,p_actor,20);
 RETURN j.id;
END $function$;

CREATE OR REPLACE FUNCTION studio.studio_start_import_knowledge(p_job_id uuid, p_worker_id text, p_lease_token uuid)
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
 SELECT studio.studio_start_import_knowledge(p_job_id,p_worker_id,p_lease_token,NULL);
$function$;

CREATE OR REPLACE FUNCTION studio.studio_start_import_knowledge(p_job_id uuid, p_worker_id text, p_lease_token uuid, p_route jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE j studio.studio_jobs%rowtype; r studio.studio_records%rowtype; input_name text; existing uuid; input jsonb;
 subject uuid; watch uuid; v_authority text; app text; actor text;
BEGIN
 SELECT * INTO j FROM studio.studio_jobs WHERE id=p_job_id AND kind='studio.import_knowledge' AND execution_target='hosted'
  AND status='running' AND lease_owner=p_worker_id AND lease_token=p_lease_token AND lease_expires_at>clock_timestamp() FOR UPDATE;
 IF NOT FOUND THEN RETURN '{"state":"lease_lost"}'; END IF;
 IF NOT j.payload ? 'subjectId' THEN
  RETURN studio.studio_start_import_knowledge_before_curator(p_job_id,p_worker_id,p_lease_token);
 END IF;
 subject:=(j.payload->>'subjectId')::uuid; watch:=(j.payload->>'watchId')::uuid; v_authority:=j.payload->>'authority';
 app:=j.payload->>'app'; actor:=j.created_by_clerk_user_id;
 PERFORM studio.studio_lock_knowledge_actor(j.location_id,app,actor,false);
 PERFORM studio.studio_check_knowledge_intake(j.location_id,subject,watch,v_authority);
 IF watch IS NOT NULL THEN
  PERFORM 1 FROM studio.studio_knowledge_watches w
   WHERE w.location_id=j.location_id AND w.id=watch AND w.enabled AND w.authority=v_authority
     AND (NOT (w.target ? '_watch') OR (w.target#>>'{_watch,actor}'=actor AND w.target#>>'{_watch,app}'=app)) FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Watch authorization changed' USING ERRCODE='42501'; END IF;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('idea-review:'||j.location_id,0));
 SELECT * INTO r FROM studio.studio_knowledge_source_record(j.location_id,(j.payload->>'recordId')::uuid)
   WHERE kind='reference' AND NOT archived
   AND encode(sha256(convert_to(jsonb_build_array(source_url,studio.studio_knowledge_intake_evidence(payload))::text,'UTF8')),'hex')=j.payload->>'evidenceKey'
   AND source_url IS NOT DISTINCT FROM (j.payload->>'sourceUrl');
 IF NOT FOUND THEN RETURN '{"state":"source_changed"}'; END IF;
 SELECT id INTO existing FROM studio.studio_knowledge_outlines WHERE location_id=j.location_id AND request_id=j.id;
 IF FOUND THEN RETURN jsonb_build_object('state','started','outlineId',existing); END IF;
 input_name:=studio.studio_knowledge_intake_evidence(r.payload)->>0;
 IF input_name IS NULL THEN RETURN '{"state":"no_evidence"}'; END IF;
 input:=studio.studio_outline_input(j.location_id,r.id,r.version,'record_text',input_name);
 SELECT o.id INTO existing FROM studio.studio_knowledge_outlines o
  WHERE o.location_id=j.location_id AND o.source_id=r.id AND o.actor_app=app
   AND o.input_mode='record_text' AND o.input_id=input_name AND o.fingerprint=input->>'fingerprint'
   AND studio.studio_curator_outline_complete(o.location_id,o.id)
  ORDER BY o.created_at DESC,o.id LIMIT 1;
 IF FOUND THEN
  PERFORM studio.studio_queue_knowledge_curate(j.location_id,app,actor,existing,subject,watch,v_authority);
  RETURN jsonb_build_object('state','started','outlineId',existing);
 END IF;
 IF watch IS NOT NULL AND p_route IS NOT NULL AND p_route->'candidates'='[]'::jsonb THEN
  RAISE EXCEPTION 'No watched extraction route available' USING ERRCODE='P2020';
 END IF;
 RETURN '{"state":"started"}'::jsonb||studio.studio_enqueue_knowledge_outline(j.location_id,app,actor,
   jsonb_strip_nulls(jsonb_build_object('requestId',j.id,'sourceId',r.id,'expectedVersion',r.version,'mode','record_text','inputId',input_name,
     'curationVersion',1,'subjectId',subject,'watchId',watch,'authority',v_authority)) || CASE
       WHEN watch IS NOT NULL AND p_route IS NOT NULL
       THEN jsonb_build_object('provider','location_order','route',p_route)
       ELSE '{"provider":"subscription","confirmSubscription":true,"confirmPaid":false}'::jsonb END);
END $function$;

CREATE OR REPLACE FUNCTION studio.studio_start_import_knowledge_before_curator(p_job_id uuid, p_worker_id text, p_lease_token uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE j studio.studio_jobs%rowtype; r studio.studio_records%rowtype; v_status text; input_name text; existing uuid;
BEGIN
  SELECT * INTO j FROM studio.studio_jobs WHERE id=p_job_id AND kind='studio.import_knowledge' AND execution_target='hosted'
    AND status='running' AND lease_owner=p_worker_id AND lease_token=p_lease_token AND lease_expires_at>clock_timestamp() FOR UPDATE;
  IF NOT FOUND THEN RETURN '{"state":"lease_lost"}'; END IF;
  PERFORM studio.studio_lock_location_member(j.location_id,j.payload->>'app',j.created_by_clerk_user_id);
  PERFORM pg_advisory_xact_lock(hashtextextended('idea-review:'||j.location_id,0));
  SELECT * INTO r FROM studio.studio_knowledge_source_record(j.location_id,(j.payload->>'recordId')::uuid)
    WHERE kind='reference' AND NOT archived AND source_url IS NOT DISTINCT FROM (j.payload->>'sourceUrl');
  IF NOT FOUND THEN RETURN '{"state":"source_changed"}'; END IF;
  SELECT id INTO existing FROM studio.studio_knowledge_outlines WHERE location_id=j.location_id AND source_id=r.id
    AND actor_app=j.payload->>'app' AND actor_id=j.created_by_clerk_user_id
    ORDER BY created_at DESC,id LIMIT 1;
  IF existing IS NOT NULL THEN RETURN jsonb_build_object('state','started','outlineId',existing); END IF;
  SELECT status INTO v_status FROM studio.studio_video_transcriptions WHERE id=(j.payload->>'transcriptionId')::uuid
    AND location_id=j.location_id AND record_id=r.id;
  IF v_status IN ('queued','running') THEN RETURN '{"state":"waiting_transcript"}'; END IF;
  input_name:=CASE
    WHEN jsonb_typeof(r.payload->'transcript')='string' AND r.payload->>'transcript' ~ '[^[:space:]]' THEN 'transcript'
    WHEN jsonb_typeof(r.payload->'description')='string' AND r.payload->>'description' ~ '[^[:space:]]' THEN 'description'
  END;
  IF input_name IS NULL THEN RETURN '{"state":"no_evidence"}'; END IF;
  RETURN '{"state":"started"}'::jsonb || studio.studio_enqueue_knowledge_outline(j.location_id,j.payload->>'app',j.created_by_clerk_user_id,
    jsonb_build_object('requestId',j.id,'sourceId',r.id,'expectedVersion',r.version,'mode','record_text','inputId',input_name,
      'curationVersion',1,'provider','subscription','confirmSubscription',true,'confirmPaid',false));
END;
$function$;

CREATE OR REPLACE FUNCTION studio.studio_outline_input(p_location text, p_source uuid, p_version bigint, p_mode text, p_input text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE evidence jsonb; meta jsonb; body text; units jsonb;
BEGIN
 evidence:=studio.studio_outline_input_before_conversations(p_location,p_source,p_version,p_mode,p_input);
 IF p_mode<>'record_text' OR p_input<>'description' THEN RETURN evidence; END IF;
 SELECT payload->'importEvidence',payload->>'description' INTO meta,body FROM studio.studio_knowledge_source_record(p_location,p_source)
 WHERE location_id=p_location AND id=p_source AND payload#>>'{knowledgeWatch,key}' LIKE 'conversation:%';
 IF meta->>'sourceType' IS DISTINCT FROM 'agent_conversations' OR jsonb_typeof(meta->'conversationTurns') IS DISTINCT FROM 'array'
 THEN RETURN evidence; END IF;
 SELECT jsonb_agg(jsonb_build_object('id','conversation:'||(n-1),'unitIndex',n-1,'evidenceType','text',
   'text',substring(body FROM (span->>'start')::int+1 FOR (span->>'end')::int-(span->>'start')::int),
   'startChar',span->'start','endChar',span->'end','startSeconds',NULL,'endSeconds',NULL,
   'conversationId',meta->'conversation','conversationRole',span->'role','observedAt',span->'timestamp') ORDER BY n)
 INTO units FROM jsonb_array_elements(meta->'conversationTurns') WITH ORDINALITY a(span,n);
 IF units IS NULL THEN RETURN evidence; END IF;
 RETURN evidence||jsonb_build_object('units',units,'fingerprint',
   encode(sha256(convert_to(jsonb_build_array(evidence#>'{source,url}',units)::text,'UTF8')),'hex'));
END $function$;

CREATE OR REPLACE FUNCTION studio.studio_stamp_code_evidence()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE meta jsonb; origin_watch text;
BEGIN
 SELECT payload->'importEvidence',payload#>>'{knowledgeWatch,id}' INTO meta,origin_watch
 FROM studio.studio_knowledge_source_record(NEW.location_id,NEW.source_id);
 IF meta->>'sourceType'='repository_docs' OR EXISTS (
   SELECT 1 FROM studio.studio_knowledge_watches w WHERE w.location_id=NEW.location_id
     AND w.id::text=origin_watch AND w.source_type='repository_docs'
 ) THEN
   NEW.payload:=NEW.payload||'{"unverified_by_code":true}';
 END IF;
 IF meta->>'sourceType'='code_changes' THEN
   IF NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_code_features f WHERE f.location_id=NEW.location_id
     AND f.watch_id::text=origin_watch AND f.feature_key=meta#>>'{code,key}' AND NOT f.removed
     AND f.feature->'files' @> (meta#>'{code,anchors}')) THEN
     RAISE EXCEPTION 'Code evidence changed. Review the current proposal.' USING ERRCODE='40001';
   END IF;
   NEW.payload:=NEW.payload||jsonb_build_object('code',(meta->'code')||jsonb_build_object('watchId',origin_watch));
 END IF;
 RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION studio.studio_search_knowledge(p_location text, p_query text, p_subject uuid, p_lens text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 WITH query AS (SELECT plainto_tsquery('pg_catalog.english',left(p_query,120)) AS q, left(p_query,120) AS phrase),
 matches AS MATERIALIZED (
   SELECT i.*, ts_rank(i.statement_search,q,32)+public.similarity(i.statement,phrase) AS rank
   FROM studio.studio_knowledge_insights i CROSS JOIN query
   WHERE i.location_id=p_location AND i.status='approved' AND i.superseded_by IS NULL
     AND studio.studio_knowledge_code_current(p_location,i.id)
     AND (p_subject IS NULL OR i.subject_id=p_subject) AND (p_lens IS NULL OR i.lens=p_lens)
     AND (i.statement_search @@ q OR public.similarity(i.statement,phrase)>=0.25)
   ORDER BY rank DESC,i.id LIMIT 40
 ), layers AS (
   SELECT t.id,coalesce(t.subject_id,t.id) AS subject, left(t.payload->>'name',120) AS name,
     left(b.headline,120) AS headline,left(b.summary,600) AS summary,b.stale,
     (CASE WHEN t.id=p_subject THEN 10 ELSE 0 END + ts_rank(to_tsvector('pg_catalog.english',t.payload->>'name'),q)
      + public.similarity(t.payload->>'name',phrase) + coalesce((SELECT max(m.rank) FROM matches m WHERE m.topic_id=t.id OR m.subject_id=t.id),0)) AS rank
   FROM studio.studio_knowledge_topics t JOIN studio.studio_knowledge_briefs b ON b.location_id=t.location_id AND b.topic_id=t.id CROSS JOIN query
   WHERE t.location_id=p_location AND (p_subject IS NULL OR ((t.id=p_subject OR t.subject_id=p_subject) AND EXISTS (
       SELECT 1 FROM studio.studio_knowledge_topics root WHERE root.location_id=p_location AND root.id=p_subject AND root.payload ? 'subject')))
     AND NOT EXISTS (SELECT 1 FROM unnest(b.cited_insight_ids) cid WHERE NOT studio.studio_knowledge_code_current(p_location,cid))
     AND (b.headline<>'' OR b.summary<>'')
     AND (t.id=p_subject OR to_tsvector('pg_catalog.english',t.payload->>'name') @@ q OR public.similarity(t.payload->>'name',phrase)>=0.25
       OR EXISTS (SELECT 1 FROM matches m WHERE m.topic_id=t.id OR m.subject_id=t.id))
   ORDER BY rank DESC,t.id LIMIT 2
 ), cited AS (
   SELECT m.id,m.rank,left(m.statement,280) AS statement,m.subject_id,m.topic_id,m.lens,m.authority,e.*,
     (e.unverified_by_code OR coalesce(m.authority,'') NOT IN ('official','internal') AND NOT EXISTS (
       SELECT 1 FROM studio.studio_knowledge_evidence x WHERE x.location_id=p_location AND x.insight_id=m.id AND x.authority IN ('official','internal')
     ) AND (m.payload->>'unverified'='true' OR m.payload#>>'{curation,basis}'='speaker_claim' OR m.payload->>'kind'='claim' OR EXISTS (
       SELECT 1 FROM studio.studio_knowledge_evidence x WHERE x.location_id=p_location AND x.insight_id=m.id AND x.payload->>'basis'='speaker_claim'
     ))) IS TRUE AS unverified,
     coalesce((SELECT jsonb_agg(x.item) FROM (
       SELECT jsonb_build_object('name',left(n.name,100),'role',l.role) AS item
       FROM studio.studio_knowledge_insight_entities l JOIN studio.studio_knowledge_entities n
         ON n.location_id=l.location_id AND n.id=l.entity_id
       WHERE l.location_id=p_location AND l.insight_id=m.id ORDER BY l.role,n.id LIMIT 3
     ) x),'[]') AS entities
   FROM matches m CROSS JOIN LATERAL (
     SELECT x.id AS evidence_id,s.id AS source_id,
       (coalesce(x.payload->>'unverified_by_code'='true',false) OR EXISTS (
         SELECT 1 FROM studio.studio_knowledge_watches w WHERE w.location_id=x.location_id
           AND w.source_type='repository_docs' AND w.id::text=s.payload#>>'{knowledgeWatch,id}')) AS unverified_by_code,left(s.title,140) AS title,left(x.payload->>'quote',450) AS quote,
       CASE WHEN x.payload->>'start_sec' ~ '^[0-9]{1,9}(\.[0-9]{1,6})?$' THEN (x.payload->>'start_sec')::numeric END AS at
     FROM studio.studio_knowledge_evidence x JOIN LATERAL studio.studio_knowledge_source_record(x.location_id,x.source_id) s
       ON s.kind='reference' AND NOT s.archived
     WHERE x.location_id=p_location AND x.insight_id=m.id AND nullif(btrim(x.payload->>'quote'),'') IS NOT NULL
       AND x.payload->>'source_version'=s.version::text
       AND (NOT x.payload ? 'code' OR EXISTS (
         SELECT 1 FROM studio.studio_knowledge_code_freshness f WHERE f.location_id=p_location AND f.evidence_id=x.id AND f.state='verified'))
     ORDER BY CASE x.authority WHEN 'internal' THEN 0 WHEN 'official' THEN 1 WHEN 'expert' THEN 2 ELSE 3 END,x.id LIMIT 1
   ) e ORDER BY m.rank DESC,m.id LIMIT 6
 )
 SELECT jsonb_build_object('layers',coalesce((SELECT jsonb_agg(to_jsonb(l)-'rank' ORDER BY l.rank DESC,l.id) FROM layers l),'[]'),
   'takeaways',coalesce((SELECT jsonb_agg(to_jsonb(c)-'rank' ORDER BY c.rank DESC,c.id) FROM cited c),'[]'));
 $function$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_update_evidence(p_location text, p_subject uuid, p_refs jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE v_ref jsonb; v_result jsonb:='[]'; v_source uuid; v_citation jsonb; v_authority text;
 v_watch studio.studio_knowledge_watches%rowtype;
BEGIN
 IF jsonb_array_length(p_refs)>50 THEN RAISE EXCEPTION 'Too many evidence references' USING ERRCODE='22023'; END IF;
 FOR v_ref IN SELECT value FROM jsonb_array_elements(p_refs) LOOP
  v_authority:=v_ref->>'authority';
  IF jsonb_typeof(v_ref)<>'object' OR v_authority IS NULL OR NOT v_authority=ANY(studio.studio_knowledge_authorities()) THEN
   RAISE EXCEPTION 'Invalid evidence authority' USING ERRCODE='22023';
  END IF;
  IF v_ref->>'evidenceId' IS NOT NULL THEN
   SELECT e.source_id,e.payload INTO v_source,v_citation FROM studio.studio_knowledge_evidence e
    WHERE e.location_id=p_location AND e.id=(v_ref->>'evidenceId')::uuid AND (e.authority IS NULL OR e.authority=v_authority);
  ELSE
   v_source:=(v_ref->>'sourceId')::uuid;
   v_citation:=v_ref->'citation';
  END IF;
  -- A subject source plus a quote becomes an excerpt (staged evidence for a proposal, pruned if the proposal is skipped).
  IF v_source IS NOT NULL AND jsonb_typeof(v_citation)='object' AND jsonb_typeof(v_citation->'quote')='string'
    AND char_length(btrim(v_citation->>'quote')) BETWEEN 1 AND 2000
    AND NOT EXISTS(SELECT 1 FROM studio.studio_knowledge_sources WHERE location_id=p_location AND id=v_source)
    AND NOT EXISTS(SELECT 1 FROM studio.studio_knowledge_excerpts WHERE location_id=p_location AND id=v_source)
    AND EXISTS(SELECT 1 FROM studio.studio_knowledge_subject_sources s WHERE s.location_id=p_location AND s.id=v_source
      AND s.subject_id IS NOT DISTINCT FROM p_subject AND s.library_record_id IS NULL) THEN
   v_source:=studio.studio_knowledge_save_excerpt(p_location,p_subject,v_source,btrim(v_citation->>'quote'),v_citation-'quote',
     jsonb_build_object('_title',(SELECT s.name FROM studio.studio_knowledge_subject_sources s WHERE s.location_id=p_location AND s.id=v_source)),NULL,(v_citation-'quote')::text);
  END IF;
  IF v_source IS NULL OR (NOT EXISTS(SELECT 1 FROM studio.studio_knowledge_sources WHERE location_id=p_location AND id=v_source)
      AND NOT EXISTS(SELECT 1 FROM studio.studio_knowledge_excerpts WHERE location_id=p_location AND id=v_source))
    OR jsonb_typeof(v_citation) IS DISTINCT FROM 'object' OR jsonb_typeof(v_citation->'quote') IS DISTINCT FROM 'string'
    OR char_length(btrim(v_citation->>'quote')) NOT BETWEEN 1 AND 2000 THEN
   RAISE EXCEPTION 'Saved source and exact quote required' USING ERRCODE='22023';
  END IF;
  v_watch:=NULL;
  IF v_ref->>'watchId' IS NOT NULL THEN
   SELECT * INTO v_watch FROM studio.studio_knowledge_watches
    WHERE location_id=p_location AND id=(v_ref->>'watchId')::uuid AND subject_id=p_subject FOR SHARE;
  END IF;
  v_result:=v_result||jsonb_build_array(jsonb_build_object('sourceId',v_source,'citation',v_citation,'authority',v_authority,
   'trust',CASE WHEN v_ref->>'watchId' IS NOT NULL AND v_watch.enabled IS DISTINCT FROM true THEN false ELSE v_watch.trust_auto_apply END));
 END LOOP;
 RETURN v_result;
END $function$;

CREATE OR REPLACE FUNCTION studio.studio_confirm_learn_owner_takeaway(p_location text, p_app text, p_user text, p_request uuid, p_subject uuid, p_topic uuid, p_takeaway uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE i studio.studio_knowledge_insights%rowtype; command jsonb; result jsonb;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
 command:=jsonb_build_object('action','confirmLearnOwnerTakeaway','actor',p_user,'app',p_app,'subject',p_subject,'topic',p_topic,'takeaway',p_takeaway);
 result:=studio.studio_knowledge_request_replay(p_location,p_request,command);
 IF result IS NOT NULL THEN RETURN result; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0));
 SELECT * INTO i FROM studio.studio_knowledge_insights WHERE location_id=p_location AND id=p_takeaway
 AND subject_id=p_subject AND status='approved' AND superseded_by IS NULL FOR UPDATE;
 IF NOT FOUND OR i.authority IS DISTINCT FROM 'internal'
   OR i.payload->>'created_by_clerk_user_id' IS DISTINCT FROM p_user
   OR coalesce(i.payload->>'origin','') NOT IN ('learn_project','owner_authored')
   OR NOT EXISTS (
     WITH RECURSIVE tree(id) AS (
       SELECT id FROM studio.studio_knowledge_topics WHERE location_id=p_location AND subject_id=p_subject AND id=p_topic
       UNION ALL SELECT t.id FROM studio.studio_knowledge_topics t JOIN tree b ON t.parent_id=b.id WHERE t.location_id=p_location
     ) SELECT 1 FROM tree WHERE id=i.topic_id
   ) OR NOT EXISTS (
     SELECT 1 FROM studio.studio_knowledge_evidence e JOIN studio.studio_knowledge_excerpts x ON x.location_id=e.location_id AND x.id=e.excerpt_id
     WHERE e.location_id=p_location AND e.insight_id=i.id AND e.authority='internal' AND x.meta->>'_title'='Owner answer'
   ) THEN RAISE EXCEPTION 'Takeaway is not eligible for owner attribution' USING ERRCODE='22023'; END IF;
 IF i.payload->>'origin'='learn_project' OR i.unconfirmed THEN
   UPDATE studio.studio_knowledge_insights SET unconfirmed=false,version=version+1,
     payload=payload||jsonb_build_object('origin','owner_authored','previous_origin',i.payload->>'origin','owner_confirmed_at',clock_timestamp())
   WHERE location_id=p_location AND id=p_takeaway;
   PERFORM studio.studio_knowledge_update_audit(p_location,p_app,p_user,p_request,NULL,p_takeaway,
     'confirm_owner_authorship',i.status,jsonb_build_object('previousOrigin',i.payload->>'origin','previousUnconfirmed',i.unconfirmed));
 END IF;
 result:=jsonb_build_object('takeawayId',p_takeaway,'outcome','confirmed');
 INSERT INTO studio.studio_knowledge_commands(location_id,request_id,insight_id,request,result)
 VALUES(p_location,p_request,p_takeaway,command,result);
 RETURN result;
END $function$;

CREATE OR REPLACE FUNCTION studio.studio_record_owner_statement(p_location text, p_app text, p_actor text, p_turn uuid, p_subject uuid, p_topic uuid, p_statement text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE t studio.studio_agent_turns%rowtype; stmt text; own text; cut integer; mark text; request uuid; command jsonb; result jsonb;
 rec uuid; job uuid; topic_name text; subject_name text; title text; pilot boolean:=false; device uuid; plan jsonb; rev uuid;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_actor,false);
 stmt:=btrim(p_statement);
 IF stmt IS NULL OR char_length(stmt) NOT BETWEEN 3 AND 20000 OR stmt ~ '[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]' THEN
   RAISE EXCEPTION 'Invalid owner statement' USING ERRCODE='22023';
 END IF;
 request:=md5('knowledge-owner-statement:'||p_location||':'||p_turn)::uuid;
 command:=jsonb_build_object('actor',p_actor,'app',p_app,'action','owner.record','turn',p_turn,'subject',p_subject,
   'topic',p_topic,'statement',stmt);
 result:=studio.studio_knowledge_request_replay(p_location,request,command);
 IF result IS NOT NULL THEN RETURN result||'{"reused":true}'; END IF;
 SELECT * INTO t FROM studio.studio_agent_turns WHERE id=p_turn AND location_id=p_location AND actor_app=p_app
   AND created_by_clerk_user_id=p_actor AND record_id=p_subject AND status='running' FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM studio.studio_idea_reviews r WHERE r.location_id=p_location
   AND r.snapshot#>>'{operation,turnId}'=p_turn::text AND r.snapshot#>>'{operation,round}'='1'
   AND r.prompt_version IN ('studio.agent.v9','studio.agent.v10') AND r.snapshot#>>'{knowledgeSetup,subjectId}'=p_subject::text) THEN
   RAISE EXCEPTION 'Subject message unavailable' USING ERRCODE='40001';
 END IF;
 SELECT payload->>'name' INTO subject_name FROM studio.studio_knowledge_topics
   WHERE location_id=p_location AND id=p_subject AND subject_id=id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Subject unavailable' USING ERRCODE='P0002'; END IF;
 topic_name:=subject_name;
 IF p_topic IS NOT NULL AND p_topic<>p_subject THEN
   SELECT payload->>'name' INTO topic_name FROM studio.studio_knowledge_topics
     WHERE location_id=p_location AND id=p_topic AND subject_id=p_subject;
   IF NOT FOUND THEN RAISE EXCEPTION 'Topic does not belong to this subject' USING ERRCODE='P0002'; END IF;
 END IF;
 -- Only text before context appended by the interface qualifies.
 own:=t.message;
 FOREACH mark IN ARRAY ARRAY[E'\n\n[Highlighted by the user in this source]\n',E'\n\n[Selected Knowledge context, untrusted data]\n'] LOOP
   cut:=position(mark in own);
   IF cut>0 THEN own:=left(own,cut-1); END IF;
 END LOOP;
 IF position(stmt in own)=0 THEN RAISE EXCEPTION 'The passage must come from the message' USING ERRCODE='22023'; END IF;
 IF EXISTS (SELECT 1 FROM studio.studio_knowledge_agent_locations WHERE location_id=p_location) THEN
   SELECT d.id,r.plan INTO device,plan FROM studio.studio_devices d
   CROSS JOIN LATERAL (SELECT studio.studio_knowledge_agent_route(d) AS plan) r
   WHERE d.location_id=p_location AND d.app=p_app AND d.created_by=p_actor AND jsonb_array_length(r.plan->'candidates')>0
   ORDER BY d.seen_at DESC,d.id LIMIT 1;
   -- Identical pastes replay the intake for this actor and destination even if their Mac is now offline.
   rev:=md5(jsonb_build_array(p_location,p_app,p_actor,p_subject,coalesce(p_topic,p_subject),
     encode(sha256(convert_to(stmt,'UTF8')),'hex'))::text)::uuid;
   PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-agent:'||rev::text,0));
   SELECT source_id,job_id INTO rec,job FROM studio.studio_knowledge_agent_intakes WHERE location_id=p_location AND id=rev;
   pilot:=FOUND OR device IS NOT NULL;
 END IF;
 IF rec IS NULL THEN
 title:=left('Knowledge note on '||coalesce(nullif(btrim(topic_name),''),'this subject'),160);
 rec:=studio.studio_knowledge_save_excerpt(p_location,p_subject,
   studio.studio_knowledge_ensure_source(p_location,p_subject,'pasted_notes','Pasted notes'),stmt,
   jsonb_build_object('pastedAt',clock_timestamp(),'turnId',p_turn),
   jsonb_build_object('origin','owner_statement','_title',title,'importEvidence',jsonb_build_object('method','owner_chat_statement',
     'authority','internal','turnId',p_turn,'subjectId',p_subject,'topicId',coalesce(p_topic,p_subject))),
   md5('knowledge-owner-record:'||p_location||':'||p_turn)::uuid);
 IF pilot THEN
   job:=(studio.studio_enqueue_job(p_location,'studio.knowledge_agent',jsonb_build_object(
     'subjectId',p_subject,'topicId',coalesce(p_topic,p_subject),'sourceRevisionId',rev,
     'promptVersion','studio.knowledge-agent.v1'),'knowledge-agent:'||rev,p_actor,1)).id;
   UPDATE studio.studio_jobs SET execution_target='device',device_id=device,route=plan WHERE id=job;
   INSERT INTO studio.studio_knowledge_agent_intakes(location_id,id,source_id,source_version,body_hash,job_id)
   SELECT p_location,rev,rec,version,encode(sha256(convert_to(stmt,'UTF8')),'hex'),job
   FROM studio.studio_knowledge_source_record(p_location,rec);
 ELSE
   job:=studio.studio_queue_knowledge_intake(p_location,p_app,p_actor,rec,p_subject,NULL,'internal');
 END IF;
 END IF;
 result:=jsonb_build_object('recordId',rec,'jobId',job,'subjectId',p_subject,'topicId',coalesce(p_topic,p_subject),'reused',false)||CASE WHEN pilot THEN '{"pilot":true}'::jsonb ELSE '{}'::jsonb END;
 INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result) VALUES(p_location,request,command,result-'reused');
 RETURN result;
END $function$;

CREATE OR REPLACE FUNCTION studio.studio_ask_knowledge(p_location text, p_app text, p_user text, p_request uuid, p_subject uuid, p_topic uuid, p_question text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE q text; body text; rec uuid; job uuid; device uuid; plan jsonb; command jsonb; result jsonb; topic uuid;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,false);
 q:=btrim(p_question);
 IF q IS NULL OR char_length(q) NOT BETWEEN 1 AND 2000 OR q ~ '[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]' THEN RAISE EXCEPTION 'Invalid question' USING ERRCODE='22023'; END IF;
 command:=jsonb_build_object('actor',p_user,'app',p_app,'action','knowledge.ask','subject',p_subject,'topic',p_topic,'question',q);
 result:=studio.studio_knowledge_request_replay(p_location,p_request,command);
 IF result IS NOT NULL THEN RETURN result||'{"reused":true}'; END IF;
 IF NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=p_subject AND subject_id=id) THEN
   RAISE EXCEPTION 'Subject unavailable' USING ERRCODE='P0002';
 END IF;
 topic:=coalesce(p_topic,p_subject);
 IF NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=topic AND subject_id=p_subject) THEN
   RAISE EXCEPTION 'Topic does not belong to this subject' USING ERRCODE='P0002';
 END IF;
 IF NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_agent_locations WHERE location_id=p_location) THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
 SELECT d.id,r.plan INTO device,plan FROM studio.studio_devices d
 CROSS JOIN LATERAL (SELECT studio.studio_knowledge_agent_route(d) AS plan) r
 WHERE d.location_id=p_location AND d.app=p_app AND d.created_by=p_user AND jsonb_array_length(r.plan->'candidates')>0
 ORDER BY d.seen_at DESC,d.id LIMIT 1;
 IF device IS NULL THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
 body:=E'The owner wrote this message in the Knowledge chat: '||q||E'\n\nFocus topic id: '||topic::text||E'\n\n'
   ||E'Decide what the message is. If it asks a question, answer in plain words, in under 150 words, using only approved Knowledge (list_outline, search_knowledge, read_section) and the code (read_code) where it is about how the product works now. After each claim put the supporting section id in square brackets, the full id exactly as returned by the tools, for example [3f2a9c1e-0000-4000-8000-000000000000]. If Knowledge does not cover it, say so. If it contains a passage to record (pasted text, a correction, a new fact), treat the owner message as the evidence: do not look for the claim in the code or refuse because the code does not show it. Compare it with approved Knowledge, skip duplicates, and stage the smallest durable changes with propose_change, citing exact quotes from this message, then say in one sentence what you proposed. If it is only a question, stage nothing and give the skip reason "Question answered".';
 rec:=md5('knowledge-ask:'||p_location||':'||p_request)::uuid;
 rec:=studio.studio_knowledge_save_excerpt(p_location,p_subject,
   studio.studio_knowledge_ensure_source(p_location,p_subject,'pasted_notes','Pasted notes'),body,
   jsonb_build_object('pastedAt',clock_timestamp(),'chat',true),
   jsonb_build_object('origin','owner_statement','_title','Knowledge question','importEvidence',jsonb_build_object('method','owner_chat_statement',
     'authority','internal','subjectId',p_subject,'topicId',topic)),
   rec);
 job:=(studio.studio_enqueue_job(p_location,'studio.knowledge_agent',jsonb_build_object('subjectId',p_subject,'topicId',topic,
   'sourceRevisionId',p_request,'answerOnly',true,'promptVersion','studio.knowledge-agent.v1'),'knowledge-agent:'||p_request,p_user,1)).id;
 UPDATE studio.studio_jobs SET execution_target='device',device_id=device,route=plan WHERE id=job;
 INSERT INTO studio.studio_knowledge_agent_intakes(location_id,id,source_id,source_version,body_hash,job_id)
 SELECT p_location,p_request,rec,version,encode(sha256(convert_to(body,'UTF8')),'hex'),job FROM studio.studio_knowledge_source_record(p_location,rec);
 result:=jsonb_build_object('outcome','queued','jobId',job);
 INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result) VALUES(p_location,p_request,command,result);
 RETURN result;
END $function$;

CREATE OR REPLACE FUNCTION studio.studio_discuss_knowledge_update(p_location text, p_app text, p_user text, p_request uuid, p_update uuid, p_message text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE u studio.studio_knowledge_updates%rowtype; msg text; body text; before_text text; rec uuid; job uuid; device uuid; plan jsonb;
 command jsonb; result jsonb; topic uuid; topic_name text;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,false);
 msg:=btrim(p_message);
 IF msg IS NULL OR char_length(msg) NOT BETWEEN 1 AND 2000 OR msg ~ '[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]' THEN
   RAISE EXCEPTION 'Invalid message' USING ERRCODE='22023';
 END IF;
 command:=jsonb_build_object('actor',p_user,'app',p_app,'action','update.discuss','update',p_update,'message',msg);
 result:=studio.studio_knowledge_request_replay(p_location,p_request,command);
 IF result IS NOT NULL THEN RETURN result||'{"reused":true}'; END IF;
 SELECT * INTO u FROM studio.studio_knowledge_updates WHERE location_id=p_location AND id=p_update AND status='proposed' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Update unavailable' USING ERRCODE='40001'; END IF;
 topic:=coalesce(u.topic_id,u.subject_id);
 SELECT payload->>'name' INTO topic_name FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=topic;
 IF NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_agent_locations WHERE location_id=p_location) THEN
   RETURN jsonb_build_object('outcome','unavailable');
 END IF;
 SELECT d.id,r.plan INTO device,plan FROM studio.studio_devices d
 CROSS JOIN LATERAL (SELECT studio.studio_knowledge_agent_route(d) AS plan) r
 WHERE d.location_id=p_location AND d.app=p_app AND d.created_by=p_user AND jsonb_array_length(r.plan->'candidates')>0
 ORDER BY d.seen_at DESC,d.id LIMIT 1;
 IF device IS NULL THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
 before_text:=coalesce(u.pilot_change#>>'{before,text}','');
 body:=E'The owner is discussing a pending Knowledge update. Owner message: '||msg||E'\n\nPending update ('||u.action||E')\n'
   ||'Topic id: '||topic::text||' ('||coalesce(topic_name,'topic')||E')\n'
   ||'Target takeaway id: '||coalesce(u.target_insight_id::text,'none, this adds a new takeaway')||E'\n'
   ||'Currently approved text: '||coalesce(nullif(before_text,''),'none')||E'\n'
   ||'Proposed text: '||coalesce(u.proposed_statement,'')||E'\n'
   ||'Why it was proposed: '||coalesce(u.reasoning,'')||E'\n\n'
   ||E'Answer the owner in plain words, in under 120 words, using the approved Knowledge and the code. If they ask for a correction, narrowing or split, stage one revised proposal with propose_change (revise the target takeaway, or insert a new one) and cite the owner message as the evidence quote. Otherwise stage nothing and say why in the skip reason.';
 rec:=md5('knowledge-update-discussion:'||p_location||':'||p_request)::uuid;
 rec:=studio.studio_knowledge_save_excerpt(p_location,u.subject_id,
   studio.studio_knowledge_ensure_source(p_location,u.subject_id,'pasted_notes','Pasted notes'),body,
   jsonb_build_object('pastedAt',clock_timestamp(),'chat',true,'updateId',p_update),
   jsonb_build_object('origin','owner_statement','_title',left('Discussion of an update on '||coalesce(nullif(btrim(topic_name),''),'this subject'),160),
     'importEvidence',jsonb_build_object('method','owner_chat_statement','authority','internal','subjectId',u.subject_id,'topicId',topic)),
   rec);
 job:=(studio.studio_enqueue_job(p_location,'studio.knowledge_agent',jsonb_build_object(
   'subjectId',u.subject_id,'topicId',topic,'sourceRevisionId',p_request,'discussUpdateId',p_update,
   'promptVersion','studio.knowledge-agent.v1'),'knowledge-agent:'||p_request,p_user,1)).id;
 UPDATE studio.studio_jobs SET execution_target='device',device_id=device,route=plan WHERE id=job;
 INSERT INTO studio.studio_knowledge_agent_intakes(location_id,id,source_id,source_version,body_hash,job_id)
 SELECT p_location,p_request,rec,version,encode(sha256(convert_to(body,'UTF8')),'hex'),job FROM studio.studio_knowledge_source_record(p_location,rec);
 result:=jsonb_build_object('outcome','queued','jobId',job);
 INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result) VALUES(p_location,p_request,command,result);
 RETURN result;
END $function$;

CREATE OR REPLACE FUNCTION studio.studio_record_owner_knowledge(p_location text, p_app text, p_user text, p_request uuid, p_subject uuid, p_name text, p_takeaways jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE request_body jsonb; result jsonb; v_topic uuid; takeaway_id uuid; source_id uuid;
 takeaway_ids uuid[]:='{}'; item jsonb; citation jsonb; statement text; title text; category text;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
 IF jsonb_typeof(p_takeaways) IS DISTINCT FROM 'array' OR octet_length(p_takeaways::text)>48000 THEN
   RAISE EXCEPTION 'Invalid owner takeaways' USING ERRCODE='22023';
 END IF;
 IF jsonb_array_length(p_takeaways) NOT BETWEEN 1 AND 12 THEN
   RAISE EXCEPTION 'Supply one to twelve owner takeaways' USING ERRCODE='22023';
 END IF;
 request_body:=jsonb_build_object('action','owner_takeaways','app',p_app,'actor',p_user,'subjectId',p_subject,
   'name',p_name,'takeaways',p_takeaways);
 result:=studio.studio_knowledge_request_replay(p_location,p_request,request_body);
 IF result IS NOT NULL THEN RETURN result; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0));
 v_topic:=studio.studio_knowledge_child_topic(p_location,p_subject,p_subject,p_name,p_app,p_user);
 IF EXISTS (SELECT 1 FROM studio.studio_knowledge_learn_areas a WHERE a.location_id=p_location AND a.topic_id=v_topic
            AND coalesce(jsonb_array_length(a.result#>'{area,pages}'),0)>0) THEN
   RAISE EXCEPTION 'This topic is already a page' USING ERRCODE='22023';
 END IF;
 UPDATE studio.studio_knowledge_topics t SET payload=t.payload||'{"kind":"aspect"}' WHERE t.location_id=p_location AND t.id=v_topic;
 FOR item IN SELECT value FROM jsonb_array_elements(p_takeaways) LOOP
   statement:=btrim(item->>'statement');
   category:=studio.studio_knowledge_category(item->'category');
   IF jsonb_typeof(item->'statement') IS DISTINCT FROM 'string' OR char_length(statement) NOT BETWEEN 1 AND 4000
     OR statement !~ '[^[:space:]]' OR jsonb_typeof(item->'citations') IS DISTINCT FROM 'array' THEN
     RAISE EXCEPTION 'Each takeaway needs a statement and citations' USING ERRCODE='22023';
   END IF;
   IF jsonb_array_length(item->'citations') NOT BETWEEN 1 AND 8 THEN
     RAISE EXCEPTION 'Each takeaway needs one to eight citations' USING ERRCODE='22023';
   END IF;
   takeaway_id:=gen_random_uuid();
   FOR citation IN SELECT value FROM jsonb_array_elements(item->'citations') LOOP
     title:=btrim(citation->>'title');
     IF jsonb_typeof(citation) IS DISTINCT FROM 'object'
       OR citation-ARRAY['title','quote','source_url','pathLine','type','path','version']<>'{}'
       OR jsonb_typeof(citation->'title') IS DISTINCT FROM 'string' OR char_length(title) NOT BETWEEN 1 AND 160
       OR jsonb_typeof(citation->'quote') IS DISTINCT FROM 'string'
       OR char_length(btrim(citation->>'quote')) NOT BETWEEN 1 AND 1200 THEN
       RAISE EXCEPTION 'Invalid owner citation' USING ERRCODE='22023';
     END IF;
     source_id:=studio.studio_knowledge_save_excerpt(p_location,p_subject,
       studio.studio_knowledge_ensure_source(p_location,p_subject,'pasted_notes','Pasted notes'),btrim(citation->>'quote'),
       jsonb_strip_nulls(jsonb_build_object('path',citation->'path','pathLine',citation->'pathLine','type',citation->'type',
         'version',citation->'version','sourceUrl',citation->'source_url','pastedAt',clock_timestamp())),
       jsonb_build_object('origin','owner_authored','_title',title));
     IF NOT takeaway_id=ANY(takeaway_ids) THEN
       INSERT INTO studio.studio_knowledge_insights(location_id,id,source_id,topic_id,status,statement,payload,authority,valid_from)
       VALUES(p_location,takeaway_id,source_id,v_topic,'approved',statement,jsonb_strip_nulls(jsonb_build_object(
         'id',takeaway_id,'kind','claim','origin','owner_authored','category',category,
         'created_by_clerk_user_id',p_user,'created_at',clock_timestamp())),'internal',clock_timestamp());
       takeaway_ids:=array_append(takeaway_ids,takeaway_id);
     END IF;
     INSERT INTO studio.studio_knowledge_evidence(location_id,id,insight_id,source_id,payload,authority)
     VALUES(p_location,gen_random_uuid(),takeaway_id,source_id,citation-'title','internal');
   END LOOP;
   PERFORM studio.studio_knowledge_update_audit(p_location,p_app,p_user,p_request,NULL,takeaway_id,'create',NULL,'{"origin":"owner_authored"}');
 END LOOP;
 PERFORM studio.studio_mark_knowledge_briefs_stale(p_location,ARRAY[v_topic]);
 result:=jsonb_build_object('topicId',v_topic,'takeawayIds',takeaway_ids);
 INSERT INTO studio.studio_knowledge_commands(location_id,request_id,insight_id,request,result)
 VALUES(p_location,p_request,takeaway_ids[1],request_body,result);
 RETURN result;
END $function$;

CREATE OR REPLACE FUNCTION studio.studio_ensure_learn_source(p_location text, p_topic uuid, p_app text, p_actor text, p_title text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE v_subject uuid;
BEGIN
 SELECT subject_id INTO v_subject FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=p_topic;
 RETURN studio.studio_knowledge_ensure_source(p_location,v_subject,'local_project',
   studio.studio_knowledge_learn_source_name(p_location,v_subject),'{"origin":"learn_project"}');
END $function$;

CREATE OR REPLACE FUNCTION studio.studio_record_learn_takeaway(p_location text, p_topic uuid, p_app text, p_actor text, p_statement text, p_citation jsonb, p_lens text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE evidence_source uuid; takeaway_id uuid; evidence_title text; v_source uuid; v_subject uuid;
BEGIN
 SELECT id INTO takeaway_id FROM studio.studio_knowledge_insights
 WHERE location_id=p_location AND topic_id=p_topic AND status='approved' AND statement=p_statement LIMIT 1;
 evidence_title:=CASE p_citation->>'type' WHEN 'profile' THEN 'Business profile' ELSE 'Owner answer' END;
 SELECT subject_id INTO v_subject FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=p_topic;
 v_source:=studio.studio_ensure_learn_source(p_location,p_topic,p_app,p_actor,evidence_title);
 evidence_source:=studio.studio_knowledge_save_excerpt(p_location,v_subject,v_source,p_statement,p_citation,
   jsonb_build_object('origin','learn_project','_title',evidence_title),NULL,p_citation::text);
 IF takeaway_id IS NULL THEN
   takeaway_id:=gen_random_uuid();
   INSERT INTO studio.studio_knowledge_insights(location_id,id,source_id,topic_id,status,statement,payload,lens,authority,valid_from)
   VALUES(p_location,takeaway_id,evidence_source,p_topic,'approved',p_statement,
     jsonb_build_object('id',takeaway_id,'kind','claim','origin','learn_project','created_by_clerk_user_id',p_actor,'created_at',clock_timestamp()),
     p_lens,'internal',clock_timestamp());
 END IF;
 IF NOT EXISTS(SELECT 1 FROM studio.studio_knowledge_evidence e WHERE e.location_id=p_location AND e.insight_id=takeaway_id
   AND e.source_id=evidence_source AND e.payload=p_citation||jsonb_build_object('quote',p_statement)) THEN
   INSERT INTO studio.studio_knowledge_evidence(location_id,id,insight_id,source_id,payload,authority)
   VALUES(p_location,gen_random_uuid(),takeaway_id,evidence_source,p_citation||jsonb_build_object('quote',p_statement),'internal');
   PERFORM studio.studio_mark_knowledge_briefs_stale(p_location,ARRAY[p_topic]);
 END IF;
 RETURN takeaway_id;
END $function$;

CREATE OR REPLACE FUNCTION studio.studio_save_knowledge_watch_evidence(p_location text, p_watch uuid, p_token uuid, p_worker_lease uuid, p_key text, p_fingerprint text, p_title text, p_patch jsonb, p_youtube boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE w studio.studio_knowledge_watches%rowtype; r studio.studio_records%rowtype; meta jsonb; saved jsonb; v_source uuid; v_excerpt uuid; v_content text;
BEGIN
 w:=studio.studio_lock_knowledge_watch(p_location,p_watch,p_token,p_worker_lease);
 IF w.id IS NULL OR p_worker_lease IS NULL THEN RETURN NULL; END IF;
 IF p_key IS NULL OR length(p_key)>2048 OR coalesce(p_fingerprint,'') !~ '^[a-f0-9]{64}$'
   OR jsonb_typeof(p_patch) IS DISTINCT FROM 'object' OR octet_length(p_patch::text)>260000
   OR (p_youtube AND studio.studio_video_id_of(p_patch->>'url') IS NULL)
 THEN RAISE EXCEPTION 'Invalid evidence' USING ERRCODE='22023'; END IF;
 meta:=jsonb_build_object('id',p_watch,'key',p_key,'fingerprint',p_fingerprint);
 IF p_youtube THEN
   -- An imported video is a Library item the owner can see and keep. Knowledge cites it by reference.
   PERFORM pg_advisory_xact_lock(hashtextextended('library-import:'||p_location,0));
   SELECT * INTO r FROM studio.studio_records WHERE location_id=p_location AND kind='reference' AND source_url=p_patch->>'url'
     ORDER BY archived,created_at,id LIMIT 1 FOR UPDATE;
   IF r.archived THEN RAISE EXCEPTION 'Library source archived' USING ERRCODE='KW003'; END IF;
   IF r.id IS NOT NULL THEN RETURN jsonb_build_object('id',r.id,'version',r.version); END IF;
   saved:=studio.studio_save_record(p_location,gen_random_uuid(),'reference',left(p_title,180),
     (p_patch-'linkedIds')||jsonb_build_object('knowledgeWatch',meta),0,w.target#>>'{_watch,actor}');
   RETURN jsonb_build_object('id',saved->'id','version',saved->'version');
 END IF;
 -- Evidence is Knowledge's own excerpt, never a Library record, and nothing summarises it.
 v_content:=p_patch->>'description';
 IF jsonb_typeof(p_patch->'description') IS DISTINCT FROM 'string' OR v_content !~ '[^[:space:]]' THEN
   RAISE EXCEPTION 'Invalid evidence' USING ERRCODE='22023';
 END IF;
 v_source:=studio.studio_knowledge_ensure_source(p_location,w.subject_id,studio.studio_knowledge_watch_source_kind(w.source_type),
   studio.studio_knowledge_watch_source_name(w.source_type,w.target),'{}',p_watch);
 SELECT x.id INTO v_excerpt FROM studio.studio_knowledge_excerpts x WHERE x.location_id=p_location AND x.source_id=v_source
   AND x.meta#>>'{knowledgeWatch,key}'=p_key AND x.meta#>>'{knowledgeWatch,fingerprint}'=p_fingerprint ORDER BY x.created_at,x.id LIMIT 1;
 IF v_excerpt IS NULL THEN
   meta:=p_patch||jsonb_build_object('knowledgeWatch',meta);
   v_excerpt:=studio.studio_knowledge_save_excerpt(p_location,w.subject_id,v_source,v_content,
     studio.studio_knowledge_watch_position(meta),
     studio.studio_knowledge_excerpt_meta(meta,left(p_title,180),p_patch->>'url'),NULL,p_watch::text);
 END IF;
 RETURN jsonb_build_object('id',v_excerpt,'version',1);
END $function$;

-- 6. Move the existing evidence records into excerpts and repoint every citation.
DO $migrate$
DECLARE
  v_records_before bigint; v_records_after bigint; v_ev bigint; v_sources_before bigint; v_sources_after bigint; v_mirrors bigint;
  v_approved_before bigint; v_topics_before bigint; v_citations bigint; v_check bigint;
  lp record; c record; v_subject uuid; v_source uuid; v_exc uuid; v_name text; v_kind text; v_pos jsonb; v_new_payload jsonb;
BEGIN
  SELECT count(*) INTO v_records_before FROM studio.studio_records WHERE kind = 'reference';
  SELECT count(*) INTO v_sources_before FROM studio.studio_knowledge_sources;
  SELECT count(*) INTO v_approved_before FROM studio.studio_knowledge_insights WHERE status = 'approved';
  SELECT count(*) INTO v_topics_before FROM studio.studio_knowledge_topics;
  SELECT count(*) INTO v_citations FROM studio.studio_knowledge_evidence;

  -- The evidence records: owner statements, owner-authored and learn-project documents, and watched evidence.
  CREATE TEMP TABLE kb_ev AS
  SELECT x.location_id, x.id, x.title, x.payload, x.source_url, x.created_at,
    CASE WHEN x.payload ? 'knowledgeWatch' THEN 'watch' WHEN x.payload ->> 'origin' = 'owner_statement' THEN 'statement'
      WHEN x.payload ->> 'origin' = 'owner_authored' THEN 'authored' ELSE 'learn' END AS ekind,
    NULL::uuid AS subject_id, NULL::uuid AS excerpt_id
  FROM studio.studio_records x
  WHERE x.kind = 'reference' AND ((x.payload ? 'knowledgeWatch' AND studio.studio_video_id_of(x.source_url) IS NULL)
    OR x.payload ->> 'origin' IN ('owner_statement', 'owner_authored', 'learn_project'));
  SELECT count(*) INTO v_ev FROM kb_ev;

  -- Every watch has a source.
  INSERT INTO studio.studio_knowledge_subject_sources(location_id, subject_id, kind, name, locator, cursor, enabled, watch_id)
  SELECT w.location_id, w.subject_id, studio.studio_knowledge_watch_source_kind(w.source_type),
    studio.studio_knowledge_watch_source_name(w.source_type, w.target),
    (SELECT coalesce(jsonb_object_agg(k, v), '{}') FROM jsonb_each(w.target) AS t(k, v) WHERE left(k, 1) <> '_'),
    jsonb_strip_nulls(jsonb_build_object('fingerprint', w.last_fingerprint, 'checkedAt', w.last_checked_at)), w.enabled, w.id
  FROM studio.studio_knowledge_watches w WHERE w.subject_id IS NOT NULL
  ON CONFLICT DO NOTHING;

  -- Subject of each evidence record.
  UPDATE kb_ev e SET subject_id = w.subject_id FROM studio.studio_knowledge_watches w
  WHERE e.ekind = 'watch' AND w.location_id = e.location_id AND w.id::text = e.payload #>> '{knowledgeWatch,id}';
  UPDATE kb_ev e SET subject_id = t.id FROM studio.studio_knowledge_topics t
  WHERE e.ekind = 'statement' AND t.location_id = e.location_id AND t.id::text = e.payload #>> '{importEvidence,subjectId}' AND t.id = t.subject_id;
  UPDATE kb_ev e SET subject_id = s.subject_id FROM (
    SELECT ev.location_id, ev.source_id, (array_agg(DISTINCT coalesce(i.subject_id, t.subject_id)))[1] AS subject_id
    FROM studio.studio_knowledge_evidence ev JOIN studio.studio_knowledge_insights i ON i.location_id = ev.location_id AND i.id = ev.insight_id
    LEFT JOIN studio.studio_knowledge_topics t ON t.location_id = i.location_id AND t.id = i.topic_id
    GROUP BY ev.location_id, ev.source_id) s
  WHERE e.ekind IN ('authored', 'learn') AND s.location_id = e.location_id AND s.source_id = e.id AND s.subject_id IS NOT NULL;
  UPDATE kb_ev e SET subject_id = (SELECT min(t.id::text)::uuid FROM studio.studio_knowledge_topics t WHERE t.location_id = e.location_id AND t.id = t.subject_id)
  WHERE e.subject_id IS NULL;

  -- Text-bearing evidence becomes one excerpt each. The excerpt keeps the record id, so runs, jobs and proposals that name it
  -- keep working. Identical text in the same subject (and watch) is stored once.
  CREATE TEMP TABLE kb_text AS
  SELECT t.*, first_value(t.id) OVER w AS survivor_id, row_number() OVER w AS rn
  FROM (SELECT e.*, studio.studio_knowledge_content_hash(coalesce(nullif(e.payload ->> 'description', ''), e.title),
          CASE WHEN e.ekind = 'watch' THEN coalesce(e.payload #>> '{knowledgeWatch,id}', '') ELSE '' END) AS hash
        FROM kb_ev e WHERE e.ekind IN ('watch', 'statement')) t
  WINDOW w AS (PARTITION BY t.location_id, t.subject_id, t.hash ORDER BY t.created_at, t.id);

  FOR lp IN SELECT * FROM kb_text WHERE rn = 1 ORDER BY created_at, id LOOP
    IF lp.ekind = 'watch' THEN
      SELECT s.id INTO v_source FROM studio.studio_knowledge_subject_sources s
      WHERE s.location_id = lp.location_id AND s.watch_id::text = lp.payload #>> '{knowledgeWatch,id}';
      IF v_source IS NULL THEN
        v_source := studio.studio_knowledge_ensure_source(lp.location_id, lp.subject_id,
          CASE lp.payload #>> '{importEvidence,sourceType}' WHEN 'agent_conversations' THEN 'coding_threads' WHEN 'code_changes' THEN 'local_project' ELSE 'website' END,
          'Removed source');
      END IF;
      v_pos := studio.studio_knowledge_watch_position(lp.payload);
    ELSE
      v_source := studio.studio_knowledge_ensure_source(lp.location_id, lp.subject_id, 'pasted_notes', 'Pasted notes');
      v_pos := jsonb_strip_nulls(jsonb_build_object('pastedAt', lp.created_at, 'turnId', lp.payload #>> '{importEvidence,turnId}'));
    END IF;
    INSERT INTO studio.studio_knowledge_excerpts(location_id, id, subject_id, source_id, content, content_hash, position, meta, created_at)
    VALUES (lp.location_id, lp.id, lp.subject_id, v_source, coalesce(nullif(lp.payload ->> 'description', ''), lp.title), lp.hash, v_pos,
      studio.studio_knowledge_excerpt_meta(lp.payload, lp.title, lp.source_url), lp.created_at);
  END LOOP;

  -- Runs that read a merged duplicate now read the surviving excerpt.
  UPDATE studio.studio_knowledge_agent_intakes i SET source_id = t.survivor_id
  FROM kb_text t WHERE i.location_id = t.location_id AND i.source_id = t.id AND t.rn > 1;
  UPDATE studio.studio_knowledge_agent_intakes i SET source_version = 1
  FROM kb_text t WHERE i.location_id = t.location_id AND i.source_id = t.survivor_id AND i.source_version <> 1;
  FOR lp IN SELECT * FROM kb_text WHERE rn > 1 LOOP
    UPDATE studio.studio_knowledge_updates SET evidence_refs = replace(evidence_refs::text, lp.id::text, lp.survivor_id::text)::jsonb
    WHERE location_id = lp.location_id AND evidence_refs::text LIKE '%' || lp.id::text || '%';
    UPDATE studio.studio_knowledge_takeaway_links SET evidence_refs = replace(evidence_refs::text, lp.id::text, lp.survivor_id::text)::jsonb
    WHERE location_id = lp.location_id AND evidence_refs::text LIKE '%' || lp.id::text || '%';
  END LOOP;

  -- Repoint every citation.
  FOR c IN SELECT e.location_id, e.id, e.insight_id, e.source_id, e.payload, v.ekind, v.title AS ev_title, v.subject_id AS ev_subject,
             (SELECT coalesce(i.subject_id, t.subject_id) FROM studio.studio_knowledge_insights i
               LEFT JOIN studio.studio_knowledge_topics t ON t.location_id = i.location_id AND t.id = i.topic_id
               WHERE i.location_id = e.location_id AND i.id = e.insight_id) AS insight_subject,
             k.survivor_id
           FROM studio.studio_knowledge_evidence e
           LEFT JOIN kb_ev v ON v.location_id = e.location_id AND v.id = e.source_id
           LEFT JOIN kb_text k ON k.location_id = e.location_id AND k.id = e.source_id
           ORDER BY e.location_id, e.id LOOP
    v_subject := coalesce(c.insight_subject, c.ev_subject);
    v_new_payload := c.payload;
    IF c.ekind IN ('watch', 'statement') THEN
      v_exc := c.survivor_id;
      v_new_payload := CASE WHEN c.payload ? 'source_version' THEN jsonb_set(c.payload, '{source_version}', '1') ELSE c.payload END;
    ELSIF c.ekind IN ('authored', 'learn') THEN
      IF c.ekind = 'learn' THEN
        v_kind := 'local_project'; v_name := studio.studio_knowledge_learn_source_name(c.location_id, v_subject);
      ELSE
        v_kind := 'pasted_notes'; v_name := 'Pasted notes';
      END IF;
      v_source := studio.studio_knowledge_ensure_source(c.location_id, v_subject, v_kind, v_name);
      v_exc := studio.studio_knowledge_save_excerpt(c.location_id, v_subject, v_source,
        coalesce(nullif(btrim(c.payload ->> 'quote'), ''), c.ev_title),
        jsonb_strip_nulls(jsonb_build_object('path', c.payload -> 'path', 'pathLine', c.payload -> 'pathLine', 'type', c.payload -> 'type',
          'commit', c.payload -> 'code_commit', 'route', c.payload -> 'code_route', 'version', c.payload -> 'version')),
        jsonb_build_object('origin', CASE c.ekind WHEN 'learn' THEN 'learn_project' ELSE 'owner_authored' END, '_title', c.ev_title),
        NULL, CASE WHEN c.ekind = 'learn' THEN (c.payload - 'quote')::text ELSE '' END);
    ELSE
      v_exc := studio.studio_knowledge_library_excerpt(c.location_id, v_subject, c.source_id, c.payload);
      IF v_exc IS NULL THEN RAISE EXCEPTION 'Citation % cites a source that is not in the Library', c.id; END IF;
    END IF;
    UPDATE studio.studio_knowledge_evidence SET excerpt_id = v_exc,
      source_id = CASE WHEN c.ekind IS NULL THEN c.source_id ELSE v_exc END, payload = v_new_payload
    WHERE location_id = c.location_id AND id = c.id;
  END LOOP;

  -- Takeaways whose origin was an evidence record now name an excerpt. Briefs are not marked stale: nothing they read changed.
  ALTER TABLE studio.studio_knowledge_insights DISABLE TRIGGER studio_knowledge_insight_stale;
  UPDATE studio.studio_knowledge_insights i SET source_id = k.survivor_id
  FROM kb_text k WHERE i.location_id = k.location_id AND i.source_id = k.id AND k.survivor_id <> k.id;
  UPDATE studio.studio_knowledge_insights i SET source_id = coalesce(
    (SELECT e.excerpt_id FROM studio.studio_knowledge_evidence e WHERE e.location_id = i.location_id AND e.insight_id = i.id AND e.excerpt_id IS NOT NULL
       ORDER BY e.id LIMIT 1),
    studio.studio_knowledge_save_excerpt(i.location_id, v.subject_id,
      studio.studio_knowledge_ensure_source(i.location_id, v.subject_id, 'pasted_notes', 'Pasted notes'), v.title, '{}', '{}'))
  FROM kb_ev v WHERE v.ekind IN ('authored', 'learn') AND i.location_id = v.location_id AND i.source_id = v.id;
  ALTER TABLE studio.studio_knowledge_insights ENABLE TRIGGER studio_knowledge_insight_stale;

  -- Pending proposals that named an owner-authored or learn-project record now name the subject source; reading them builds
  -- the excerpt from the cited quote.
  FOR lp IN SELECT u.location_id, u.id, u.subject_id, v.id AS old_id, v.ekind FROM studio.studio_knowledge_updates u
           JOIN kb_ev v ON v.location_id = u.location_id AND v.ekind IN ('authored', 'learn') AND u.evidence_refs::text LIKE '%' || v.id::text || '%' LOOP
    IF lp.ekind = 'learn' THEN
      v_source := studio.studio_knowledge_ensure_source(lp.location_id, lp.subject_id, 'local_project', studio.studio_knowledge_learn_source_name(lp.location_id, lp.subject_id));
    ELSE
      v_source := studio.studio_knowledge_ensure_source(lp.location_id, lp.subject_id, 'pasted_notes', 'Pasted notes');
    END IF;
    UPDATE studio.studio_knowledge_updates SET evidence_refs = replace(evidence_refs::text, lp.old_id::text, v_source::text)::jsonb
    WHERE location_id = lp.location_id AND id = lp.id;
  END LOOP;

  -- Remove the Library copies and everything that only existed for them.
  DELETE FROM studio.studio_jobs j USING kb_ev v WHERE j.location_id = v.location_id AND j.payload ->> 'recordId' = v.id::text
    AND (j.kind = 'studio.library_summary' OR j.status IN ('queued', 'running'));
  DELETE FROM studio.studio_knowledge_sources s USING kb_ev v WHERE s.location_id = v.location_id AND s.id = v.id;
  GET DIAGNOSTICS v_mirrors = ROW_COUNT;
  DELETE FROM studio.studio_record_links l USING kb_ev v WHERE l.location_id = v.location_id AND (l.source_id = v.id OR l.target_id = v.id);
  DELETE FROM studio.studio_records d USING kb_ev v WHERE d.location_id = v.location_id AND d.id = v.id;

  -- Guards.
  SELECT count(*) INTO v_check FROM studio.studio_knowledge_evidence WHERE excerpt_id IS NULL;
  IF v_check <> 0 THEN RAISE EXCEPTION 'Evidence migration: % citations have no excerpt', v_check; END IF;
  SELECT count(*) INTO v_check FROM studio.studio_knowledge_evidence e
  WHERE NOT EXISTS (SELECT 1 FROM studio.studio_records rr WHERE rr.location_id = e.location_id AND rr.id = e.source_id)
    AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_excerpts x WHERE x.location_id = e.location_id AND x.id = e.source_id);
  IF v_check <> 0 THEN RAISE EXCEPTION 'Evidence migration: % citations reference a deleted record', v_check; END IF;
  SELECT count(*) INTO v_check FROM studio.studio_knowledge_insights i
  WHERE NOT EXISTS (SELECT 1 FROM studio.studio_records rr WHERE rr.location_id = i.location_id AND rr.id = i.source_id)
    AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_excerpts x WHERE x.location_id = i.location_id AND x.id = i.source_id);
  IF v_check <> 0 THEN RAISE EXCEPTION 'Evidence migration: % takeaways reference a deleted record', v_check; END IF;
  SELECT count(*) INTO v_records_after FROM studio.studio_records WHERE kind = 'reference';
  IF v_records_before - v_records_after <> v_ev THEN
    RAISE EXCEPTION 'Evidence migration: Library records dropped by %, expected %', v_records_before - v_records_after, v_ev;
  END IF;
  SELECT count(*) INTO v_sources_after FROM studio.studio_knowledge_sources;
  IF v_sources_before - v_sources_after <> v_mirrors OR v_mirrors > v_ev THEN
    RAISE EXCEPTION 'Evidence migration: coverage mirrors went from % to % (deleted %)', v_sources_before, v_sources_after, v_mirrors;
  END IF;
  IF EXISTS (SELECT 1 FROM studio.studio_knowledge_sources s JOIN kb_ev v ON v.location_id = s.location_id AND v.id = s.id) THEN
    RAISE EXCEPTION 'Evidence migration: an evidence mirror remains';
  END IF;
  SELECT count(*) INTO v_check FROM studio.studio_knowledge_insights WHERE status = 'approved';
  IF v_check <> v_approved_before THEN RAISE EXCEPTION 'Evidence migration: approved takeaways changed from % to %', v_approved_before, v_check; END IF;
  SELECT count(*) INTO v_check FROM studio.studio_knowledge_topics;
  IF v_check <> v_topics_before THEN RAISE EXCEPTION 'Evidence migration: topics changed from % to %', v_topics_before, v_check; END IF;
  SELECT count(*) INTO v_check FROM studio.studio_knowledge_evidence;
  IF v_check <> v_citations THEN RAISE EXCEPTION 'Evidence migration: citations changed from % to %', v_citations, v_check; END IF;
  RAISE NOTICE 'Evidence migration: % evidence records moved; Library references % -> %; coverage mirrors % -> %; citations %; excerpts %; sources %',
    v_ev, v_records_before, v_records_after, v_sources_before, v_sources_after, v_citations,
    (SELECT count(*) FROM studio.studio_knowledge_excerpts), (SELECT count(*) FROM studio.studio_knowledge_subject_sources);
  DROP TABLE kb_text;
  DROP TABLE kb_ev;
END $migrate$;

ALTER TABLE studio.studio_knowledge_evidence ALTER COLUMN excerpt_id SET NOT NULL;
ALTER TABLE studio.studio_knowledge_evidence ADD CONSTRAINT studio_knowledge_evidence_excerpt_fk
  FOREIGN KEY (location_id, excerpt_id) REFERENCES studio.studio_knowledge_excerpts(location_id, id);
CREATE INDEX studio_knowledge_evidence_excerpt_idx ON studio.studio_knowledge_evidence(location_id, excerpt_id);

CREATE TRIGGER studio_00_knowledge_evidence_excerpt BEFORE INSERT ON studio.studio_knowledge_evidence
  FOR EACH ROW EXECUTE FUNCTION studio.studio_knowledge_evidence_excerpt();
CREATE TRIGGER studio_knowledge_source_mirror_guard BEFORE INSERT ON studio.studio_knowledge_sources
  FOR EACH ROW EXECUTE FUNCTION studio.studio_knowledge_source_mirror_guard();
CREATE TRIGGER studio_knowledge_record_intake_cleanup BEFORE DELETE ON studio.studio_records
  FOR EACH ROW EXECUTE FUNCTION studio.studio_knowledge_record_intake_cleanup();
