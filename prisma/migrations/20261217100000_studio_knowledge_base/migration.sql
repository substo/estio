BEGIN;

CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_lenses() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
 SELECT ARRAY['offer','feature','pricing','how_to','problem','change','result','tactic','tool','audience','positioning','statistic'];
$$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_authorities() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
 SELECT ARRAY['official','internal','expert','community'];
$$;

ALTER TABLE studio.studio_knowledge_topics
 ADD COLUMN IF NOT EXISTS parent_id uuid,
 ADD COLUMN IF NOT EXISTS subject_id uuid,
 ADD COLUMN IF NOT EXISTS depth integer NOT NULL DEFAULT 0,
 ADD COLUMN IF NOT EXISTS parent_depth integer GENERATED ALWAYS AS (depth-1) STORED;

ALTER TABLE studio.studio_knowledge_insights
 ADD COLUMN IF NOT EXISTS subject_id uuid,
 ADD COLUMN IF NOT EXISTS lens text,
 ADD COLUMN IF NOT EXISTS authority text,
 ADD COLUMN IF NOT EXISTS valid_from timestamptz,
 ADD COLUMN IF NOT EXISTS superseded_by uuid,
 ADD COLUMN IF NOT EXISTS statement_search tsvector GENERATED ALWAYS AS (to_tsvector('pg_catalog.english',statement)) STORED;

ALTER TABLE studio.studio_knowledge_evidence ADD COLUMN IF NOT EXISTS authority text;
-- Use the existing request ledger for commands that do not yet have an insight.
ALTER TABLE studio.studio_knowledge_commands ALTER COLUMN insight_id DROP NOT NULL;

DO $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='studio.studio_knowledge_topics'::regclass AND conname='studio_knowledge_topic_tree_key') THEN
  ALTER TABLE studio.studio_knowledge_topics
   ADD CONSTRAINT studio_knowledge_topic_tree_key UNIQUE (location_id,id,subject_id,depth),
   ADD CONSTRAINT studio_knowledge_topic_subject_key UNIQUE (location_id,id,subject_id),
   ADD CONSTRAINT studio_knowledge_topic_parent_fk FOREIGN KEY (location_id,parent_id,subject_id,parent_depth)
     REFERENCES studio.studio_knowledge_topics(location_id,id,subject_id,depth) DEFERRABLE INITIALLY DEFERRED,
   ADD CONSTRAINT studio_knowledge_topic_shape CHECK (
     depth BETWEEN 0 AND 8 AND
     CASE WHEN parent_id IS NOT NULL THEN depth>0 AND subject_id IS NOT NULL AND subject_id<>id AND NOT payload ? 'subject'
          WHEN subject_id IS NULL THEN depth=0 AND NOT payload ? 'subject'
          ELSE depth=0 AND subject_id=id AND coalesce(
            jsonb_typeof(payload->'subject')='object' AND
            jsonb_typeof(payload#>'{subject,template}')='string' AND
            char_length(btrim(payload#>>'{subject,template}')) BETWEEN 1 AND 120 AND
            jsonb_typeof(payload#>'{subject,lenses}')='array' AND
            to_jsonb(studio.studio_knowledge_lenses()) @> (payload#>'{subject,lenses}') AND
            jsonb_typeof(payload#>'{subject,is_our_business}')='boolean',false)
     END AND (subject_id IS NULL OR coalesce(jsonb_typeof(payload->'name')='string' AND
       char_length(btrim(payload->>'name')) BETWEEN 1 AND 120 AND payload->>'name' !~ '[[:cntrl:]]',false))
   );
  ALTER TABLE studio.studio_knowledge_insights
   DROP CONSTRAINT studio_knowledge_insights_status_check,
   ADD CONSTRAINT studio_knowledge_insights_status_check CHECK (status IN ('pending','approved','rejected','superseded')),
   ADD CONSTRAINT studio_knowledge_insight_lens_check CHECK (lens=ANY(studio.studio_knowledge_lenses())),
   ADD CONSTRAINT studio_knowledge_insight_authority_check CHECK (authority=ANY(studio.studio_knowledge_authorities())),
   ADD CONSTRAINT studio_knowledge_insight_topic_subject_fk FOREIGN KEY (location_id,topic_id,subject_id)
     REFERENCES studio.studio_knowledge_topics(location_id,id,subject_id),
   ADD CONSTRAINT studio_knowledge_insight_successor_fk FOREIGN KEY (location_id,superseded_by)
     REFERENCES studio.studio_knowledge_insights(location_id,id),
   ADD CONSTRAINT studio_knowledge_insight_successor_check CHECK (superseded_by IS NULL OR (status='superseded' AND superseded_by<>id)),
   ADD CONSTRAINT studio_knowledge_insight_subject_topic_check CHECK (subject_id IS NULL OR topic_id IS NOT NULL);
  -- Evidence from another saved source can corroborate an insight in the same Location.
  ALTER TABLE studio.studio_knowledge_evidence
   DROP CONSTRAINT studio_knowledge_evidence_location_id_insight_id_source_id_fkey,
   ADD CONSTRAINT studio_knowledge_evidence_insight_fk FOREIGN KEY (location_id,insight_id)
     REFERENCES studio.studio_knowledge_insights(location_id,id) ON DELETE CASCADE,
   ADD CONSTRAINT studio_knowledge_evidence_authority_check CHECK (authority=ANY(studio.studio_knowledge_authorities()));
 END IF;
END $$;

-- Historic imports may contain duplicate flat names. Keep those rows and their explicit IDs.
-- All managed topics have a unique sibling name; the legacy resolver owns the flat root namespace.
CREATE UNIQUE INDEX IF NOT EXISTS studio_knowledge_topic_sibling_name
 ON studio.studio_knowledge_topics(location_id,parent_id,studio.studio_knowledge_topic_key(payload->>'name'))
 NULLS NOT DISTINCT WHERE subject_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS studio_knowledge_topic_subject_idx ON studio.studio_knowledge_topics(location_id,subject_id);
CREATE INDEX IF NOT EXISTS studio_knowledge_topic_parent_idx ON studio.studio_knowledge_topics(location_id,parent_id);
CREATE UNIQUE INDEX IF NOT EXISTS studio_knowledge_our_business
 ON studio.studio_knowledge_topics(location_id) WHERE payload#>'{subject,is_our_business}'='true'::jsonb;
CREATE INDEX IF NOT EXISTS studio_knowledge_active_subject_idx ON studio.studio_knowledge_insights(location_id,subject_id,lens)
 WHERE status='approved' AND superseded_by IS NULL;
CREATE INDEX IF NOT EXISTS studio_knowledge_insight_topic_idx ON studio.studio_knowledge_insights(location_id,topic_id);
CREATE INDEX IF NOT EXISTS studio_knowledge_statement_search_idx ON studio.studio_knowledge_insights USING gin(statement_search)
 WHERE status='approved' AND superseded_by IS NULL;

-- Respect the schema of an existing pg_trgm installation.
DO $$
DECLARE extension_schema text;
BEGIN
 SELECT n.nspname INTO STRICT extension_schema FROM pg_extension e JOIN pg_namespace n ON e.extnamespace=n.oid WHERE e.extname='pg_trgm';
 EXECUTE format('CREATE INDEX IF NOT EXISTS studio_knowledge_statement_trgm_idx ON studio.studio_knowledge_insights
   USING gin(statement %I.gin_trgm_ops) WHERE status=''approved'' AND superseded_by IS NULL',extension_schema);
END $$;

CREATE TABLE IF NOT EXISTS studio.studio_knowledge_entities (
 location_id text NOT NULL REFERENCES public."Location"(id) ON DELETE CASCADE,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 kind text NOT NULL CHECK (kind IN ('creator','company','product','offer','person')),
 name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120 AND name !~ '[[:cntrl:]]'),
 name_key text GENERATED ALWAYS AS (studio.studio_knowledge_topic_key(name)) STORED,
 channel_record_id uuid,
 PRIMARY KEY (location_id,id),
 UNIQUE (location_id,kind,name_key),
 FOREIGN KEY (location_id,channel_record_id) REFERENCES studio.studio_records(location_id,id) ON DELETE SET NULL (channel_record_id),
 CHECK (channel_record_id IS NULL OR kind='creator')
);

CREATE TABLE IF NOT EXISTS studio.studio_knowledge_insight_entities (
 location_id text NOT NULL REFERENCES public."Location"(id) ON DELETE CASCADE,
 insight_id uuid NOT NULL,
 entity_id uuid NOT NULL,
 role text NOT NULL CHECK (role IN ('about','by','competitor_of')),
 PRIMARY KEY (location_id,insight_id,entity_id,role),
 FOREIGN KEY (location_id,insight_id) REFERENCES studio.studio_knowledge_insights(location_id,id) ON DELETE CASCADE,
 FOREIGN KEY (location_id,entity_id) REFERENCES studio.studio_knowledge_entities(location_id,id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS studio_knowledge_insight_entities_entity_idx ON studio.studio_knowledge_insight_entities(location_id,entity_id);

CREATE TABLE IF NOT EXISTS studio.studio_knowledge_updates (
 location_id text NOT NULL REFERENCES public."Location"(id) ON DELETE CASCADE,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 subject_id uuid NOT NULL,
 topic_id uuid,
 action text NOT NULL CHECK (action IN ('add','corroborate','revise','contradict','retire')),
 target_insight_id uuid,
 target_version bigint CHECK (target_version>0),
 proposed_statement text,
 proposed_kind text CHECK (proposed_kind IN ('claim','method','example','question','objection','content_pattern')),
 proposed_lens text CHECK (proposed_lens=ANY(studio.studio_knowledge_lenses())),
 proposed_topic_path jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(proposed_topic_path)='array'),
 proposed_entities jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(proposed_entities)='array'),
 evidence_refs jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(evidence_refs)='array'),
 reasoning text NOT NULL,
 authority text NOT NULL CHECK (authority=ANY(studio.studio_knowledge_authorities())),
 status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','applied','auto_applied','dismissed')),
 decided_by text,
 decided_at timestamptz,
 produced_by_job_id uuid REFERENCES studio.studio_jobs(id) ON DELETE SET NULL,
 model text,
 idempotency_key text NOT NULL CHECK (btrim(idempotency_key)<>''),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 decision jsonb,
 undone_by text,
 undone_at timestamptz,
 PRIMARY KEY (location_id,id),
 UNIQUE (location_id,idempotency_key),
 FOREIGN KEY (location_id,subject_id) REFERENCES studio.studio_knowledge_topics(location_id,id),
 FOREIGN KEY (location_id,topic_id,subject_id) REFERENCES studio.studio_knowledge_topics(location_id,id,subject_id),
 FOREIGN KEY (location_id,target_insight_id) REFERENCES studio.studio_knowledge_insights(location_id,id),
 CHECK ((action='add')=(target_insight_id IS NULL)),
 CHECK ((target_version IS NULL)=(target_insight_id IS NULL)),
 CHECK ((status='proposed' AND decided_by IS NULL AND decided_at IS NULL AND decision IS NULL)
    OR (status<>'proposed' AND decided_by IS NOT NULL AND decided_at IS NOT NULL AND jsonb_typeof(decision)='object')),
 CHECK ((undone_at IS NULL AND undone_by IS NULL) OR (status='auto_applied' AND undone_at IS NOT NULL AND undone_by IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS studio_knowledge_updates_inbox_idx
 ON studio.studio_knowledge_updates(location_id,subject_id,status,created_at DESC,id DESC);

CREATE TABLE IF NOT EXISTS studio.studio_knowledge_briefs (
 location_id text NOT NULL REFERENCES public."Location"(id) ON DELETE CASCADE,
 topic_id uuid NOT NULL,
 headline text NOT NULL,
 summary text NOT NULL,
 brief text NOT NULL,
 cited_insight_ids uuid[] NOT NULL DEFAULT '{}',
 version bigint NOT NULL DEFAULT 1 CHECK (version>0),
 stale boolean NOT NULL DEFAULT true,
 stale_since timestamptz DEFAULT clock_timestamp(),
 generated_by_job_id uuid REFERENCES studio.studio_jobs(id) ON DELETE SET NULL,
 model text,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (location_id,topic_id),
 FOREIGN KEY (location_id,topic_id) REFERENCES studio.studio_knowledge_topics(location_id,id) ON DELETE CASCADE,
 CHECK (stale=(stale_since IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS studio_knowledge_briefs_stale_idx ON studio.studio_knowledge_briefs(location_id,stale_since,topic_id) WHERE stale;

CREATE TABLE IF NOT EXISTS studio.studio_knowledge_watches (
 location_id text NOT NULL REFERENCES public."Location"(id) ON DELETE CASCADE,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 subject_id uuid NOT NULL,
 source_type text NOT NULL CHECK (source_type IN ('youtube_channel','web_page','web_section','rss','youtube_comments','repository_docs')),
 target jsonb NOT NULL CHECK (jsonb_typeof(target)='object'),
 authority text NOT NULL CHECK (authority=ANY(studio.studio_knowledge_authorities())),
 cadence_hours integer NOT NULL CHECK (cadence_hours>0),
 trust_auto_apply boolean,
 enabled boolean NOT NULL DEFAULT true,
 last_checked_at timestamptz,
 last_fingerprint text,
 next_run_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 last_error text,
 PRIMARY KEY (location_id,id),
 FOREIGN KEY (location_id,subject_id) REFERENCES studio.studio_knowledge_topics(location_id,id)
);
CREATE INDEX IF NOT EXISTS studio_knowledge_watches_subject_idx ON studio.studio_knowledge_watches(location_id,subject_id);
CREATE INDEX IF NOT EXISTS studio_knowledge_watches_due_idx ON studio.studio_knowledge_watches(next_run_at,location_id,id) WHERE enabled;

ALTER TABLE studio.studio_knowledge_entities ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio.studio_knowledge_insight_entities ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio.studio_knowledge_updates ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio.studio_knowledge_briefs ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio.studio_knowledge_watches ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON studio.studio_knowledge_entities, studio.studio_knowledge_insight_entities,
 studio.studio_knowledge_updates, studio.studio_knowledge_briefs, studio.studio_knowledge_watches TO service_role;

CREATE OR REPLACE FUNCTION studio.studio_lock_knowledge_actor(p_location text,p_app text,p_user text,p_owner boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
 PERFORM studio.studio_lock_location_member(p_location,p_app,p_user);
 -- Check canonical membership in both realms, including owner-only decisions.
 PERFORM 1 FROM studio.studio_location_members
 WHERE location_id=p_location AND location_app=p_app AND clerk_user_id=p_user
   AND (NOT p_owner OR role IN ('owner','admin')) FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Location access denied' USING ERRCODE='42501'; END IF;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_mark_knowledge_briefs_stale(p_location text,p_topic_ids uuid[]) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path TO '' AS $$
 WITH RECURSIVE ancestors AS (
   SELECT id,parent_id FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=ANY(p_topic_ids)
   UNION
   SELECT t.id,t.parent_id FROM studio.studio_knowledge_topics t JOIN ancestors a ON a.parent_id=t.id WHERE t.location_id=p_location
 )
 UPDATE studio.studio_knowledge_briefs b SET stale=true,stale_since=coalesce(b.stale_since,clock_timestamp()),updated_at=clock_timestamp()
 WHERE b.location_id=p_location AND b.topic_id IN (SELECT id FROM ancestors);
$$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_insight_scope() RETURNS trigger
LANGUAGE plpgsql SET search_path TO '' AS $$
BEGIN
 IF TG_OP='UPDATE' AND OLD.status='superseded' AND NEW.status IN ('pending','rejected') THEN
  RAISE EXCEPTION 'A superseded finding cannot be reopened through legacy review' USING ERRCODE='22023';
 END IF;
 SELECT t.subject_id INTO NEW.subject_id FROM studio.studio_knowledge_topics t WHERE t.location_id=NEW.location_id AND t.id=NEW.topic_id;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_insight_stale() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.status='approved' THEN PERFORM studio.studio_mark_knowledge_briefs_stale(NEW.location_id,ARRAY[NEW.topic_id]); END IF;
 ELSIF TG_OP='DELETE' THEN
  IF OLD.status='approved' THEN PERFORM studio.studio_mark_knowledge_briefs_stale(OLD.location_id,ARRAY[OLD.topic_id]); END IF;
 ELSIF OLD.status='approved' OR NEW.status='approved' THEN
  PERFORM studio.studio_mark_knowledge_briefs_stale(NEW.location_id,ARRAY[OLD.topic_id,NEW.topic_id]);
 END IF;
 RETURN NULL;
END $$;

CREATE OR REPLACE TRIGGER studio_knowledge_insight_scope BEFORE INSERT OR UPDATE OF topic_id,subject_id,status
 ON studio.studio_knowledge_insights FOR EACH ROW EXECUTE FUNCTION studio.studio_knowledge_insight_scope();
CREATE OR REPLACE TRIGGER studio_knowledge_insight_stale AFTER INSERT OR UPDATE OR DELETE
 ON studio.studio_knowledge_insights FOR EACH ROW EXECUTE FUNCTION studio.studio_knowledge_insight_stale();

CREATE OR REPLACE FUNCTION studio.studio_knowledge_provenance_scope() RETURNS trigger
LANGUAGE plpgsql SET search_path TO '' AS $$
DECLARE v_subject uuid; v_job uuid; v_target record;
BEGIN
 IF TG_TABLE_NAME='studio_knowledge_briefs' THEN
  v_job:=NEW.generated_by_job_id;
 ELSE
  v_subject:=NEW.subject_id;
  IF NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_topics WHERE location_id=NEW.location_id AND id=v_subject AND subject_id=id) THEN
   RAISE EXCEPTION 'Subject unavailable' USING ERRCODE='23503';
  END IF;
 END IF;
 IF TG_TABLE_NAME='studio_knowledge_updates' THEN
  v_job:=NEW.produced_by_job_id;
  IF NEW.target_insight_id IS NOT NULL AND (
   TG_OP='INSERT' OR NEW.target_insight_id IS DISTINCT FROM OLD.target_insight_id OR NEW.subject_id IS DISTINCT FROM OLD.subject_id
  ) THEN
   SELECT i.subject_id,i.version INTO v_target FROM studio.studio_knowledge_insights i
    WHERE i.location_id=NEW.location_id AND i.id=NEW.target_insight_id;
   IF NOT FOUND OR v_target.subject_id IS DISTINCT FROM v_subject THEN
    RAISE EXCEPTION 'Update target unavailable in subject' USING ERRCODE='23503';
   END IF;
   NEW.target_version:=coalesce(NEW.target_version,v_target.version);
  END IF;
 END IF;
 IF v_job IS NOT NULL AND NOT EXISTS (SELECT 1 FROM studio.studio_jobs WHERE id=v_job AND location_id=NEW.location_id) THEN
  RAISE EXCEPTION 'Knowledge job unavailable in Location' USING ERRCODE='23503';
 END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE TRIGGER studio_knowledge_update_scope BEFORE INSERT OR UPDATE
 ON studio.studio_knowledge_updates FOR EACH ROW EXECUTE FUNCTION studio.studio_knowledge_provenance_scope();
CREATE OR REPLACE TRIGGER studio_knowledge_brief_scope BEFORE INSERT OR UPDATE OF generated_by_job_id,location_id
 ON studio.studio_knowledge_briefs FOR EACH ROW EXECUTE FUNCTION studio.studio_knowledge_provenance_scope();
CREATE OR REPLACE TRIGGER studio_knowledge_watch_scope BEFORE INSERT OR UPDATE OF subject_id,location_id
 ON studio.studio_knowledge_watches FOR EACH ROW EXECUTE FUNCTION studio.studio_knowledge_provenance_scope();

CREATE OR REPLACE FUNCTION studio.studio_resolve_knowledge_topic(p_location text,p_name text,p_app text,p_user text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE k text; v_topic uuid; matches uuid[];
BEGIN
 IF p_name IS NULL OR char_length(btrim(p_name)) NOT BETWEEN 1 AND 120 OR p_name ~ '[[:cntrl:]]' THEN
  RAISE EXCEPTION 'Topic name required' USING ERRCODE='22023';
 END IF;
 k:=studio.studio_knowledge_topic_key(p_name);
 PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-topic:'||p_location||':'||k,0));
 SELECT topic_id INTO v_topic FROM studio.studio_knowledge_topic_names WHERE location_id=p_location AND name_key=k;
 IF FOUND THEN RETURN v_topic; END IF;
 SELECT array_agg(id ORDER BY id) INTO matches FROM studio.studio_knowledge_topics
 WHERE location_id=p_location AND parent_id IS NULL
   AND jsonb_typeof(payload->'name')='string' AND studio.studio_knowledge_topic_key(payload->>'name')=k;
 IF cardinality(matches)>1 THEN
  RAISE EXCEPTION 'Multiple existing topics match; select an existing ID' USING ERRCODE='22023';
 END IF;
 v_topic:=matches[1];
 IF v_topic IS NULL THEN
  v_topic:=gen_random_uuid();
  INSERT INTO studio.studio_knowledge_topics(location_id,id,payload) VALUES(p_location,v_topic,jsonb_build_object(
   'id',v_topic,'name',btrim(p_name),'created_at',clock_timestamp(),'origin','hosted','created_by_clerk_user_id',p_user,'actor_app',p_app));
 END IF;
 INSERT INTO studio.studio_knowledge_topic_names(location_id,name_key,topic_id) VALUES(p_location,k,v_topic);
 RETURN v_topic;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_child_topic(p_location text,p_subject uuid,p_parent uuid,p_name text,p_app text,p_user text)
RETURNS uuid LANGUAGE plpgsql SET search_path TO '' AS $$
DECLARE v_parent studio.studio_knowledge_topics%rowtype; v_id uuid;
BEGIN
 IF p_name IS NULL OR char_length(btrim(p_name)) NOT BETWEEN 1 AND 120 OR p_name ~ '[[:cntrl:]]' THEN
  RAISE EXCEPTION 'Topic name required' USING ERRCODE='22023';
 END IF;
 SELECT * INTO v_parent FROM studio.studio_knowledge_topics
 WHERE location_id=p_location AND id=p_parent AND subject_id=p_subject;
 IF NOT FOUND THEN RAISE EXCEPTION 'Parent topic unavailable' USING ERRCODE='P0002'; END IF;
 IF v_parent.depth=8 THEN RAISE EXCEPTION 'Topic depth cannot exceed eight' USING ERRCODE='22023'; END IF;
 SELECT t.id INTO v_id FROM studio.studio_knowledge_topics t
 WHERE t.location_id=p_location AND t.parent_id=p_parent
 AND studio.studio_knowledge_topic_key(t.payload->>'name')=studio.studio_knowledge_topic_key(p_name);
 IF FOUND THEN RETURN v_id; END IF;
 v_id:=gen_random_uuid();
 INSERT INTO studio.studio_knowledge_topics(location_id,id,parent_id,subject_id,depth,payload)
 VALUES(p_location,v_id,p_parent,p_subject,v_parent.depth+1,jsonb_build_object(
   'id',v_id,'name',btrim(p_name),'created_at',clock_timestamp(),'origin','hosted','created_by_clerk_user_id',p_user,'actor_app',p_app));
 PERFORM studio.studio_mark_knowledge_briefs_stale(p_location,ARRAY[p_parent]);
 RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_request_replay(p_location text,p_request uuid,p_command jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path TO '' AS $$
DECLARE prior studio.studio_knowledge_commands%rowtype;
BEGIN
 IF p_request IS NULL THEN RAISE EXCEPTION 'Request ID required' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-command:'||p_location||':'||p_request,0));
 SELECT * INTO prior FROM studio.studio_knowledge_commands WHERE location_id=p_location AND request_id=p_request;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF prior.request IS DISTINCT FROM p_command THEN RAISE EXCEPTION 'Knowledge request reused' USING ERRCODE='23505'; END IF;
 RETURN prior.result;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_tree_command(
 p_location text,p_app text,p_user text,p_request uuid,p_action text,p_input jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v_command jsonb; v_result jsonb; v_id uuid; v_other uuid; v_parent uuid; v_name text; v_key text;
 v_topic studio.studio_knowledge_topics%rowtype; v_dest studio.studio_knowledge_topics%rowtype; v_delta integer; v_outside boolean;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,p_action='set_our_business');
 v_command:=jsonb_build_object('actor',p_user,'app',p_app,'action',p_action,'input',p_input);
 v_result:=studio.studio_knowledge_request_replay(p_location,p_request,v_command);
 IF v_result IS NOT NULL THEN RETURN v_result; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0));
 v_name:=p_input->>'name';
 v_id:=(p_input->>'id')::uuid;
 v_parent:=(p_input->>'parentId')::uuid;
 v_other:=(p_input->>'intoId')::uuid;
 IF p_action IN ('create_subject','rename_subject') THEN
  IF v_name IS NULL OR char_length(btrim(v_name)) NOT BETWEEN 1 AND 120 OR v_name ~ '[[:cntrl:]]' THEN
   RAISE EXCEPTION 'Subject name required' USING ERRCODE='22023';
  END IF;
  v_key:=studio.studio_knowledge_topic_key(v_name);
  PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-topic:'||p_location||':'||v_key,0));
 END IF;
 IF p_action='create_subject' THEN
  SELECT * INTO v_topic FROM studio.studio_knowledge_topics
   WHERE location_id=p_location AND parent_id IS NULL AND studio.studio_knowledge_topic_key(payload->>'name')=v_key
   ORDER BY id LIMIT 1;
  IF v_topic.subject_id IS NOT NULL OR (v_topic.id IS NOT NULL AND EXISTS (
   SELECT 1 FROM studio.studio_knowledge_topics WHERE location_id=p_location AND parent_id IS NULL
     AND studio.studio_knowledge_topic_key(payload->>'name')=v_key AND id<>v_topic.id
  )) THEN
   RAISE EXCEPTION 'Subject name is already in use or ambiguous' USING ERRCODE='23505';
  END IF;
  v_id:=coalesce(v_topic.id,gen_random_uuid());
  INSERT INTO studio.studio_knowledge_topics(location_id,id,subject_id,payload)
  VALUES(p_location,v_id,v_id,coalesce(v_topic.payload,jsonb_build_object(
   'id',v_id,'created_at',clock_timestamp(),'origin','hosted','created_by_clerk_user_id',p_user,'actor_app',p_app))
   ||jsonb_build_object('name',btrim(v_name),'subject',jsonb_build_object(
    'template',p_input->'template','lenses',p_input->'lenses','is_our_business',false)))
  ON CONFLICT(location_id,id) DO UPDATE SET subject_id=excluded.subject_id,payload=excluded.payload;
  INSERT INTO studio.studio_knowledge_topic_names(location_id,name_key,topic_id) VALUES(p_location,v_key,v_id)
  ON CONFLICT(location_id,name_key) DO UPDATE SET topic_id=excluded.topic_id;
  IF v_topic.id IS NOT NULL THEN
   UPDATE studio.studio_knowledge_insights SET subject_id=v_id,version=version+1 WHERE location_id=p_location AND topic_id=v_id;
  END IF;
 ELSIF p_action IN ('rename_subject','set_our_business') THEN
  IF p_action='rename_subject' OR v_id IS NOT NULL THEN
   SELECT * INTO v_topic FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=v_id AND subject_id=id;
   IF NOT FOUND THEN RAISE EXCEPTION 'Subject unavailable' USING ERRCODE='P0002'; END IF;
  END IF;
  IF p_action='rename_subject' THEN
   PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-topic:'||p_location||':'||studio.studio_knowledge_topic_key(v_topic.payload->>'name'),0));
   IF EXISTS (SELECT 1 FROM studio.studio_knowledge_topics WHERE location_id=p_location AND parent_id IS NULL
       AND id<>v_id AND studio.studio_knowledge_topic_key(payload->>'name')=v_key) THEN
    RAISE EXCEPTION 'Subject name is already in use' USING ERRCODE='23505';
   END IF;
   UPDATE studio.studio_knowledge_topics SET payload=jsonb_set(payload,'{name}',to_jsonb(btrim(v_name)))
    WHERE location_id=p_location AND id=v_id;
   DELETE FROM studio.studio_knowledge_topic_names WHERE location_id=p_location AND topic_id=v_id AND name_key<>v_key;
   INSERT INTO studio.studio_knowledge_topic_names(location_id,name_key,topic_id) VALUES(p_location,v_key,v_id)
    ON CONFLICT(location_id,name_key) DO UPDATE SET topic_id=excluded.topic_id;
   PERFORM studio.studio_mark_knowledge_briefs_stale(p_location,ARRAY[v_id]);
  ELSE
   UPDATE studio.studio_knowledge_topics SET payload=jsonb_set(payload,'{subject,is_our_business}','false')
    WHERE location_id=p_location AND id IS DISTINCT FROM v_id AND payload#>'{subject,is_our_business}'='true';
   UPDATE studio.studio_knowledge_topics SET payload=jsonb_set(payload,'{subject,is_our_business}','true')
    WHERE location_id=p_location AND id=v_id AND payload#>'{subject,is_our_business}'<>'true';
  END IF;
 ELSIF p_action='rename_topic' THEN
  IF v_name IS NULL OR char_length(btrim(v_name)) NOT BETWEEN 1 AND 120 OR v_name ~ '[[:cntrl:]]' THEN
   RAISE EXCEPTION 'Topic name required' USING ERRCODE='22023';
  END IF;
  UPDATE studio.studio_knowledge_topics SET payload=jsonb_set(payload,'{name}',to_jsonb(btrim(v_name)))
   WHERE location_id=p_location AND id=v_id AND parent_id IS NOT NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Topic unavailable' USING ERRCODE='P0002'; END IF;
  PERFORM studio.studio_mark_knowledge_briefs_stale(p_location,ARRAY[v_id]);
 ELSIF p_action='create_topic' THEN
  v_id:=studio.studio_knowledge_child_topic(p_location,v_id,coalesce(v_parent,v_id),v_name,p_app,p_user);
 ELSIF p_action IN ('move_topic','merge_topics') THEN
  SELECT * INTO v_topic FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=v_id AND parent_id IS NOT NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Topic unavailable' USING ERRCODE='P0002'; END IF;
  SELECT * INTO v_dest FROM studio.studio_knowledge_topics
   WHERE location_id=p_location AND id=coalesce(v_parent,v_other) AND subject_id=v_topic.subject_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Destination unavailable in subject' USING ERRCODE='P0002'; END IF;
  v_delta:=v_dest.depth-v_topic.depth+CASE WHEN p_action='move_topic' THEN 1 ELSE 0 END;
  WITH RECURSIVE branch AS (
   SELECT id,depth FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=v_id
   UNION ALL
   SELECT t.id,t.depth FROM studio.studio_knowledge_topics t JOIN branch b ON t.parent_id=b.id WHERE t.location_id=p_location
  )
  SELECT bool_or(id=v_dest.id OR (id<>v_id AND depth+v_delta>8)) INTO v_outside FROM branch;
  IF v_outside OR (p_action='move_topic' AND v_topic.depth+v_delta>8) THEN
   RAISE EXCEPTION 'Topic destination creates a cycle or exceeds depth eight' USING ERRCODE='22023';
  END IF;
  IF p_action='merge_topics' OR v_topic.parent_id<>v_dest.id THEN
   PERFORM studio.studio_mark_knowledge_briefs_stale(p_location,ARRAY[v_id,v_dest.id]);
   WITH RECURSIVE branch AS (
    SELECT id,parent_id FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=v_id
    UNION ALL
    SELECT t.id,t.parent_id FROM studio.studio_knowledge_topics t JOIN branch b ON t.parent_id=b.id WHERE t.location_id=p_location
   )
   UPDATE studio.studio_knowledge_topics t SET depth=t.depth+v_delta,
    parent_id=CASE WHEN (p_action='move_topic' AND t.id=v_id) OR (p_action='merge_topics' AND t.parent_id=v_id)
      THEN v_dest.id ELSE t.parent_id END
   FROM branch b WHERE t.location_id=p_location AND t.id=b.id AND (p_action='move_topic' OR t.id<>v_id);
   IF p_action='merge_topics' THEN
    UPDATE studio.studio_knowledge_insights SET topic_id=v_dest.id,version=version+1 WHERE location_id=p_location AND topic_id=v_id;
    UPDATE studio.studio_knowledge_updates SET topic_id=v_dest.id WHERE location_id=p_location AND topic_id=v_id;
    UPDATE studio.studio_knowledge_briefs SET topic_id=v_dest.id WHERE location_id=p_location AND topic_id=v_id
     AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_briefs WHERE location_id=p_location AND topic_id=v_dest.id);
    DELETE FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=v_id;
    v_id:=v_dest.id;
   END IF;
  END IF;
 ELSE
  RAISE EXCEPTION 'Invalid topic command' USING ERRCODE='22023';
 END IF;
 v_result:=jsonb_build_object('topicId',v_id);
 INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result) VALUES(p_location,p_request,v_command,v_result);
 RETURN v_result;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_create_knowledge_subject(p_location text,p_app text,p_user text,p_request uuid,p_name text,p_template text,p_lenses text[])
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path TO '' AS $$
 SELECT studio.studio_knowledge_tree_command(p_location,p_app,p_user,p_request,'create_subject',
   jsonb_build_object('name',p_name,'template',p_template,'lenses',p_lenses));
$$;
CREATE OR REPLACE FUNCTION studio.studio_rename_knowledge_subject(p_location text,p_app text,p_user text,p_request uuid,p_subject uuid,p_name text)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path TO '' AS $$
 SELECT studio.studio_knowledge_tree_command(p_location,p_app,p_user,p_request,'rename_subject',jsonb_build_object('id',p_subject,'name',p_name));
$$;
CREATE OR REPLACE FUNCTION studio.studio_set_knowledge_our_business(p_location text,p_app text,p_user text,p_request uuid,p_subject uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path TO '' AS $$
 SELECT studio.studio_knowledge_tree_command(p_location,p_app,p_user,p_request,'set_our_business',jsonb_build_object('id',p_subject));
$$;
CREATE OR REPLACE FUNCTION studio.studio_create_knowledge_topic(p_location text,p_app text,p_user text,p_request uuid,p_subject uuid,p_parent uuid,p_name text)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path TO '' AS $$
 SELECT studio.studio_knowledge_tree_command(p_location,p_app,p_user,p_request,'create_topic',
   jsonb_build_object('id',p_subject,'parentId',p_parent,'name',p_name));
$$;
CREATE OR REPLACE FUNCTION studio.studio_rename_knowledge_topic(p_location text,p_app text,p_user text,p_request uuid,p_topic uuid,p_name text)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path TO '' AS $$
 SELECT studio.studio_knowledge_tree_command(p_location,p_app,p_user,p_request,'rename_topic',jsonb_build_object('id',p_topic,'name',p_name));
$$;

CREATE OR REPLACE FUNCTION studio.studio_move_knowledge_topic(p_location text,p_app text,p_user text,p_request uuid,p_topic uuid,p_parent uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path TO '' AS $$
 SELECT studio.studio_knowledge_tree_command(p_location,p_app,p_user,p_request,'move_topic',jsonb_build_object('id',p_topic,'parentId',p_parent));
$$;
CREATE OR REPLACE FUNCTION studio.studio_merge_knowledge_topics(p_location text,p_app text,p_user text,p_request uuid,p_from uuid,p_into uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path TO '' AS $$
 SELECT studio.studio_knowledge_tree_command(p_location,p_app,p_user,p_request,'merge_topics',jsonb_build_object('id',p_from,'intoId',p_into));
$$;

DO $migration$
DECLARE extension_schema text;
BEGIN
 SELECT n.nspname INTO STRICT extension_schema FROM pg_extension e JOIN pg_namespace n ON e.extnamespace=n.oid WHERE e.extname='pg_trgm';
 EXECUTE format($definition$
 CREATE OR REPLACE FUNCTION studio.studio_knowledge_candidates(
  p_location text,p_app text,p_user text,p_subject uuid,p_text text,p_lens text,p_limit integer
 ) RETURNS TABLE(id uuid,topic_id uuid,statement text,lens text,kind text,authority text,version bigint,score real)
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' SET pg_trgm.similarity_threshold TO '0.25' AS $function$
 DECLARE q tsquery;
 BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,false);
  IF p_text IS NULL OR char_length(btrim(p_text)) NOT BETWEEN 1 AND 4000 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100
    OR (p_lens IS NOT NULL AND NOT p_lens=ANY(studio.studio_knowledge_lenses())) THEN
   RAISE EXCEPTION 'Invalid Knowledge candidate query' USING ERRCODE='22023';
  END IF;
  q:=plainto_tsquery('pg_catalog.english',p_text);
  RETURN QUERY
  SELECT i.id,i.topic_id,i.statement,i.lens,i.payload->>'kind',i.authority,i.version,
   (ts_rank(i.statement_search,q,32)+%1$I.similarity(i.statement,p_text))::real AS rank
  FROM studio.studio_knowledge_insights i
  WHERE i.location_id=p_location AND i.subject_id=p_subject AND i.status='approved' AND i.superseded_by IS NULL
   AND (p_lens IS NULL OR i.lens=p_lens) AND (i.statement_search @@ q OR i.statement OPERATOR(%1$I.%%) p_text)
  ORDER BY rank DESC,i.id LIMIT p_limit;
 END $function$;
 $definition$,extension_schema);
END $migration$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_update_evidence(p_location text,p_subject uuid,p_refs jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path TO '' AS $$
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
  IF v_source IS NULL OR NOT EXISTS(SELECT 1 FROM studio.studio_knowledge_sources WHERE location_id=p_location AND id=v_source)
    OR jsonb_typeof(v_citation) IS DISTINCT FROM 'object' OR jsonb_typeof(v_citation->'quote') IS DISTINCT FROM 'string'
    OR char_length(btrim(v_citation->>'quote')) NOT BETWEEN 1 AND 2000 THEN
   RAISE EXCEPTION 'Saved source and exact quote required' USING ERRCODE='22023';
  END IF;
  v_watch:=NULL;
  IF v_ref->>'watchId' IS NOT NULL THEN
   SELECT * INTO v_watch FROM studio.studio_knowledge_watches
    WHERE location_id=p_location AND id=(v_ref->>'watchId')::uuid AND subject_id=p_subject AND authority=v_authority FOR SHARE;
  END IF;
  v_result:=v_result||jsonb_build_array(jsonb_build_object('sourceId',v_source,'citation',v_citation,'authority',v_authority,
   'trust',CASE WHEN v_ref->>'watchId' IS NOT NULL AND v_watch.enabled IS DISTINCT FROM true THEN false ELSE v_watch.trust_auto_apply END));
 END LOOP;
 RETURN v_result;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_link_update_entities(p_location text,p_insight uuid,p_entities jsonb) RETURNS void
LANGUAGE plpgsql SET search_path TO '' AS $$
DECLARE v_item jsonb; v_kind text; v_name text; v_role text; v_entity uuid; v_channel uuid;
BEGIN
 IF jsonb_typeof(p_entities) IS DISTINCT FROM 'array' OR jsonb_array_length(p_entities)>30 THEN
  RAISE EXCEPTION 'Invalid proposed entities' USING ERRCODE='22023';
 END IF;
 FOR v_item IN SELECT value FROM jsonb_array_elements(p_entities) LOOP
  v_kind:=v_item->>'kind';
  v_name:=v_item->>'name';
  v_role:=v_item->>'role';
  v_channel:=(v_item->>'channelRecordId')::uuid;
  IF jsonb_typeof(v_item) IS DISTINCT FROM 'object' OR jsonb_typeof(v_item->'name') IS DISTINCT FROM 'string'
    OR v_kind IS NULL OR v_kind NOT IN ('creator','company','product','offer','person')
    OR v_role IS NULL OR v_role NOT IN ('about','by','competitor_of') THEN
   RAISE EXCEPTION 'Invalid proposed entity' USING ERRCODE='22023';
  END IF;
  IF v_channel IS NOT NULL AND NOT EXISTS (
   SELECT 1 FROM studio.studio_records WHERE location_id=p_location AND id=v_channel AND kind='channel'
  ) THEN RAISE EXCEPTION 'Channel record unavailable' USING ERRCODE='23503'; END IF;
  INSERT INTO studio.studio_knowledge_entities(location_id,kind,name,channel_record_id)
  VALUES(p_location,v_kind,btrim(v_name),v_channel)
  ON CONFLICT(location_id,kind,name_key) DO UPDATE SET channel_record_id=coalesce(studio_knowledge_entities.channel_record_id,excluded.channel_record_id)
   WHERE excluded.channel_record_id IS NULL OR studio_knowledge_entities.channel_record_id IS NULL
      OR studio_knowledge_entities.channel_record_id=excluded.channel_record_id
  RETURNING id INTO v_entity;
  IF NOT FOUND THEN RAISE EXCEPTION 'Entity already has a different channel record' USING ERRCODE='23505'; END IF;
  INSERT INTO studio.studio_knowledge_insight_entities(location_id,insight_id,entity_id,role)
  VALUES(p_location,p_insight,v_entity,v_role) ON CONFLICT DO NOTHING;
 END LOOP;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_update_audit(
 p_location text,p_app text,p_user text,p_request uuid,p_update uuid,p_insight uuid,p_action text,p_previous text,p_details jsonb
) RETURNS void LANGUAGE sql SET search_path TO '' AS $$
 INSERT INTO studio.studio_knowledge_reviews(location_id,id,insight_id,payload)
 SELECT p_location,gen_random_uuid(),i.id,jsonb_build_object(
   'action',p_action,'previous_status',p_previous,'new_status',i.status,'new_statement',i.statement,'new_topic_id',i.topic_id,
   'at',clock_timestamp(),'actor_app',p_app,'actor_clerk_user_id',p_user,'request_id',p_request,'update_id',p_update,
   'version',i.version,'origin','knowledge_base','decision',p_details)
 FROM studio.studio_knowledge_insights i WHERE i.location_id=p_location AND i.id=p_insight;
$$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_update_command(
 p_location text,p_app text,p_user text,p_request uuid,p_update uuid,p_mode text,p_edits jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE u studio.studio_knowledge_updates%rowtype; target studio.studio_knowledge_insights%rowtype;
 v_command jsonb; v_result jsonb; v_effect jsonb; v_status text; v_new uuid; v_destination uuid; v_winner uuid;
 v_statement text; v_lens text; v_kind text; v_path jsonb; v_label jsonb; v_citations jsonb; v_citation record;
 v_evidence_id uuid; v_evidence_ids uuid[]:='{}'; v_evidence_target uuid; v_saved_version bigint;
BEGIN
 IF p_mode IS NULL OR p_mode NOT IN ('owner','auto','dismiss','undo') OR jsonb_typeof(p_edits) IS DISTINCT FROM 'object'
    OR (p_mode<>'owner' AND p_edits<>'{}') THEN
  RAISE EXCEPTION 'Invalid update decision' USING ERRCODE='22023';
 END IF;
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,p_mode<>'auto');
 v_command:=jsonb_build_object('actor',p_user,'app',p_app,'updateId',p_update,'mode',p_mode,'edits',p_edits);
 v_result:=studio.studio_knowledge_request_replay(p_location,p_request,v_command);
 IF v_result IS NOT NULL THEN RETURN v_result; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0));
 SELECT * INTO u FROM studio.studio_knowledge_updates WHERE location_id=p_location AND id=p_update FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Update unavailable' USING ERRCODE='P0002'; END IF;
 IF p_mode='undo' THEN
  IF u.status<>'auto_applied' OR u.undone_at IS NOT NULL THEN
   RAISE EXCEPTION 'Only an active auto-applied update can be undone' USING ERRCODE='40001';
  END IF;
  v_new:=(u.decision->>'newInsightId')::uuid;
  IF v_new IS NOT NULL THEN
   PERFORM 1 FROM studio.studio_knowledge_insights WHERE location_id=p_location AND id=v_new AND status='approved'
    AND version=(u.decision->>'newVersion')::bigint FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'New takeaway changed since application' USING ERRCODE='40001'; END IF;
  END IF;
  IF u.target_insight_id IS NOT NULL THEN
   SELECT * INTO target FROM studio.studio_knowledge_insights WHERE location_id=p_location AND id=u.target_insight_id FOR UPDATE;
   IF target.version IS DISTINCT FROM (u.decision->>'targetVersion')::bigint THEN
    RAISE EXCEPTION 'Target takeaway changed since application' USING ERRCODE='40001';
   END IF;
  END IF;
  IF v_new IS NOT NULL THEN
   UPDATE studio.studio_knowledge_insights SET status='superseded',version=version+1 WHERE location_id=p_location AND id=v_new;
   PERFORM studio.studio_knowledge_update_audit(p_location,p_app,p_user,p_request,u.id,v_new,'undo','approved',u.decision);
  END IF;
  IF target.id IS NOT NULL THEN
   IF u.action='corroborate' THEN
    DELETE FROM studio.studio_knowledge_evidence WHERE location_id=p_location AND insight_id=target.id
     AND id IN (SELECT value::uuid FROM jsonb_array_elements_text(u.decision->'evidenceIds'));
   END IF;
   UPDATE studio.studio_knowledge_insights SET status='approved',superseded_by=NULL,version=version+1
    WHERE location_id=p_location AND id=target.id;
   PERFORM studio.studio_knowledge_update_audit(p_location,p_app,p_user,p_request,u.id,target.id,'undo',target.status,u.decision);
  END IF;
  UPDATE studio.studio_knowledge_updates SET undone_by=p_user,undone_at=clock_timestamp() WHERE location_id=p_location AND id=u.id;
  v_status:=u.status;
  v_effect:=u.decision;
 ELSE
  IF u.status<>'proposed' THEN RAISE EXCEPTION 'Update was already decided' USING ERRCODE='40001'; END IF;
  v_status:=CASE p_mode WHEN 'auto' THEN 'auto_applied' WHEN 'dismiss' THEN 'dismissed' ELSE 'applied' END;
  IF p_mode<>'dismiss' THEN
   IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_edits) k WHERE k NOT IN ('statement','lens','topicPath','entities','winner'))
      OR (u.action NOT IN ('add','revise','contradict') AND p_edits<>'{}')
      OR (u.action<>'contradict' AND p_edits ? 'winner')
      OR (u.action='contradict' AND (p_mode<>'owner' OR coalesce(p_edits->>'winner','') NOT IN ('target','proposed'))) THEN
    RAISE EXCEPTION 'Invalid edits or missing conflict preference' USING ERRCODE='22023';
   END IF;
   IF u.target_insight_id IS NOT NULL THEN
    SELECT * INTO target FROM studio.studio_knowledge_insights WHERE location_id=p_location AND id=u.target_insight_id FOR UPDATE;
    IF target.status IS DISTINCT FROM 'approved' OR target.subject_id IS DISTINCT FROM u.subject_id
      OR target.version IS DISTINCT FROM u.target_version THEN
     RAISE EXCEPTION 'Target takeaway changed since proposal' USING ERRCODE='40001';
    END IF;
   END IF;
   v_lens:=CASE WHEN u.action IN ('corroborate','retire') THEN target.lens ELSE coalesce(p_edits->>'lens',u.proposed_lens,target.lens) END;
   v_citations:=studio.studio_knowledge_update_evidence(p_location,u.subject_id,u.evidence_refs);
   IF u.action<>'retire' AND jsonb_array_length(v_citations)=0 THEN
    RAISE EXCEPTION 'Cited evidence is required' USING ERRCODE='22023';
   END IF;
   IF p_mode='auto' AND (
     u.action NOT IN ('add','corroborate','revise')
     OR EXISTS(SELECT 1 FROM jsonb_array_elements(v_citations) e WHERE e->'trust'='false')
     OR (u.action<>'corroborate' AND (
       coalesce(v_lens,'') NOT IN ('feature','pricing','change','how_to','statistic')
       OR EXISTS(SELECT 1 FROM jsonb_array_elements(v_citations) e
        WHERE e->>'authority' NOT IN ('official','internal') AND e->'trust'<>'true')
     ))
   ) THEN RAISE EXCEPTION 'Update requires owner review' USING ERRCODE='42501'; END IF;

   IF u.action IN ('add','revise','contradict') THEN
    v_statement:=coalesce(p_edits->>'statement',u.proposed_statement);
    v_path:=coalesce(p_edits->'topicPath',u.proposed_topic_path);
    IF v_statement IS NULL OR char_length(btrim(v_statement)) NOT BETWEEN 1 AND 4000 OR v_statement ~ '^[[:space:]]*$'
     OR (p_edits ? 'statement' AND jsonb_typeof(p_edits->'statement') IS DISTINCT FROM 'string')
     OR v_lens IS NULL OR NOT v_lens=ANY(studio.studio_knowledge_lenses())
     OR (p_edits ? 'lens' AND jsonb_typeof(p_edits->'lens') IS DISTINCT FROM 'string')
     OR jsonb_typeof(v_path) IS DISTINCT FROM 'array' OR jsonb_array_length(v_path)>8 THEN
     RAISE EXCEPTION 'Invalid proposed takeaway or topic path' USING ERRCODE='22023';
    END IF;
    IF jsonb_array_length(v_path)>0 THEN
     v_destination:=u.subject_id;
     FOR v_label IN SELECT value FROM jsonb_array_elements(v_path) LOOP
      IF jsonb_typeof(v_label) IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'Invalid topic path' USING ERRCODE='22023'; END IF;
      v_destination:=studio.studio_knowledge_child_topic(p_location,u.subject_id,v_destination,v_label#>>'{}',p_app,p_user);
     END LOOP;
    ELSE
     v_destination:=CASE WHEN p_edits ? 'topicPath' THEN u.subject_id ELSE coalesce(u.topic_id,target.topic_id,u.subject_id) END;
    END IF;
    v_new:=gen_random_uuid();
    v_kind:=coalesce(u.proposed_kind,target.payload->>'kind','claim');
    INSERT INTO studio.studio_knowledge_insights(location_id,id,source_id,topic_id,status,statement,payload,lens,authority,valid_from)
    VALUES(p_location,v_new,(v_citations#>>'{0,sourceId}')::uuid,v_destination,'approved',btrim(v_statement),
     jsonb_build_object('id',v_new,'kind',v_kind,'origin','knowledge_base','update_id',u.id,'created_at',clock_timestamp()),
     v_lens,u.authority,clock_timestamp());
    PERFORM studio.studio_knowledge_link_update_entities(p_location,v_new,coalesce(p_edits->'entities',u.proposed_entities));
   END IF;

   IF u.action<>'retire' THEN
    v_evidence_target:=coalesce(v_new,target.id);
    FOR v_citation IN SELECT * FROM jsonb_to_recordset(v_citations) AS e("sourceId" uuid,citation jsonb,authority text) LOOP
     IF EXISTS (SELECT 1 FROM studio.studio_knowledge_evidence e WHERE e.location_id=p_location AND e.insight_id=v_evidence_target
       AND e.source_id=v_citation."sourceId" AND e.authority IS NOT DISTINCT FROM v_citation.authority AND e.payload=v_citation.citation) THEN
      CONTINUE;
     END IF;
     v_evidence_id:=gen_random_uuid();
     INSERT INTO studio.studio_knowledge_evidence(location_id,id,insight_id,source_id,payload,authority)
     VALUES(p_location,v_evidence_id,v_evidence_target,v_citation."sourceId",v_citation.citation,v_citation.authority);
     v_evidence_ids:=array_append(v_evidence_ids,v_evidence_id);
    END LOOP;
   END IF;

   IF target.id IS NOT NULL THEN
    UPDATE studio.studio_knowledge_insights
    SET status=CASE WHEN u.action IN ('revise','retire') THEN 'superseded' ELSE status END,
     superseded_by=CASE WHEN u.action='revise' THEN v_new END,version=version+1
    WHERE location_id=p_location AND id=target.id RETURNING version INTO v_saved_version;
   END IF;
   IF u.action='contradict' THEN
    v_winner:=CASE p_edits->>'winner' WHEN 'target' THEN target.id ELSE v_new END;
   END IF;
  END IF;
  v_effect:=jsonb_build_object('edits',p_edits,'newInsightId',v_new,'newVersion',CASE WHEN v_new IS NOT NULL THEN 1 END,
   'targetInsightId',u.target_insight_id,'targetVersion',v_saved_version,'evidenceIds',v_evidence_ids,'preferredInsightId',v_winner);
  IF v_new IS NOT NULL THEN
   PERFORM studio.studio_knowledge_update_audit(p_location,p_app,p_user,p_request,u.id,v_new,u.action,NULL,v_effect);
  END IF;
  IF target.id IS NOT NULL THEN
   PERFORM studio.studio_knowledge_update_audit(p_location,p_app,p_user,p_request,u.id,target.id,u.action,target.status,v_effect);
  END IF;
  UPDATE studio.studio_knowledge_updates SET status=v_status,decided_by=p_user,decided_at=clock_timestamp(),decision=v_effect
   WHERE location_id=p_location AND id=u.id;
 END IF;
 v_result:=jsonb_build_object('updateId',u.id,'status',v_status,'undone',p_mode='undo',
   'newInsightId',v_effect->'newInsightId','targetInsightId',u.target_insight_id,'preferredInsightId',v_effect->'preferredInsightId');
 INSERT INTO studio.studio_knowledge_commands(location_id,request_id,insight_id,request,result)
 VALUES(p_location,p_request,coalesce(v_new,u.target_insight_id),v_command,v_result);
 RETURN v_result;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_apply_knowledge_update(
 p_location text,p_app text,p_user text,p_request uuid,p_update uuid,p_mode text,p_edits jsonb DEFAULT '{}'
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
 IF coalesce(p_mode,'') NOT IN ('owner','auto') THEN RAISE EXCEPTION 'Invalid application mode' USING ERRCODE='22023'; END IF;
 RETURN studio.studio_knowledge_update_command(p_location,p_app,p_user,p_request,p_update,p_mode,p_edits);
END $$;
CREATE OR REPLACE FUNCTION studio.studio_dismiss_knowledge_update(p_location text,p_app text,p_user text,p_request uuid,p_update uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path TO '' AS $$
 SELECT studio.studio_knowledge_update_command(p_location,p_app,p_user,p_request,p_update,'dismiss','{}');
$$;
CREATE OR REPLACE FUNCTION studio.studio_undo_knowledge_update(p_location text,p_app text,p_user text,p_request uuid,p_update uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path TO '' AS $$
 SELECT studio.studio_knowledge_update_command(p_location,p_app,p_user,p_request,p_update,'undo','{}');
$$;

REVOKE ALL ON FUNCTION
 studio.studio_knowledge_lenses(),studio.studio_knowledge_authorities(),
 studio.studio_lock_knowledge_actor(text,text,text,boolean),
 studio.studio_mark_knowledge_briefs_stale(text,uuid[]),
 studio.studio_knowledge_insight_scope(),studio.studio_knowledge_insight_stale(),studio.studio_knowledge_provenance_scope(),
 studio.studio_knowledge_child_topic(text,uuid,uuid,text,text,text),
 studio.studio_knowledge_request_replay(text,uuid,jsonb),
 studio.studio_knowledge_tree_command(text,text,text,uuid,text,jsonb),
 studio.studio_knowledge_update_evidence(text,uuid,jsonb),
 studio.studio_knowledge_link_update_entities(text,uuid,jsonb),
 studio.studio_knowledge_update_audit(text,text,text,uuid,uuid,uuid,text,text,jsonb),
 studio.studio_knowledge_update_command(text,text,text,uuid,uuid,text,jsonb)
 FROM PUBLIC;

REVOKE ALL ON FUNCTION
 studio.studio_create_knowledge_subject(text,text,text,uuid,text,text,text[]),
 studio.studio_rename_knowledge_subject(text,text,text,uuid,uuid,text),
 studio.studio_set_knowledge_our_business(text,text,text,uuid,uuid),
 studio.studio_create_knowledge_topic(text,text,text,uuid,uuid,uuid,text),
 studio.studio_rename_knowledge_topic(text,text,text,uuid,uuid,text),
 studio.studio_move_knowledge_topic(text,text,text,uuid,uuid,uuid),
 studio.studio_merge_knowledge_topics(text,text,text,uuid,uuid,uuid),
 studio.studio_knowledge_candidates(text,text,text,uuid,text,text,integer),
 studio.studio_apply_knowledge_update(text,text,text,uuid,uuid,text,jsonb),
 studio.studio_dismiss_knowledge_update(text,text,text,uuid,uuid),
 studio.studio_undo_knowledge_update(text,text,text,uuid,uuid)
 FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
 studio.studio_create_knowledge_subject(text,text,text,uuid,text,text,text[]),
 studio.studio_rename_knowledge_subject(text,text,text,uuid,uuid,text),
 studio.studio_set_knowledge_our_business(text,text,text,uuid,uuid),
 studio.studio_create_knowledge_topic(text,text,text,uuid,uuid,uuid,text),
 studio.studio_rename_knowledge_topic(text,text,text,uuid,uuid,text),
 studio.studio_move_knowledge_topic(text,text,text,uuid,uuid,uuid),
 studio.studio_merge_knowledge_topics(text,text,text,uuid,uuid,uuid),
 studio.studio_knowledge_candidates(text,text,text,uuid,text,text,integer),
 studio.studio_apply_knowledge_update(text,text,text,uuid,uuid,text,jsonb),
 studio.studio_dismiss_knowledge_update(text,text,text,uuid,uuid),
 studio.studio_undo_knowledge_update(text,text,text,uuid,uuid)
 TO service_role;

COMMIT;
