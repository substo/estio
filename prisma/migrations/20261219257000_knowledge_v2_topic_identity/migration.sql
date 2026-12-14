-- A merged topic remains the owner of its old identity and historical references.
ALTER TABLE studio.studio_knowledge_topics
  ADD COLUMN merged_into uuid,
  ADD COLUMN name_pinned boolean NOT NULL DEFAULT false,
  ADD COLUMN position_pinned boolean NOT NULL DEFAULT false,
  ADD COLUMN structure_version bigint NOT NULL DEFAULT 0,
  ADD CONSTRAINT studio_knowledge_topic_merge_target FOREIGN KEY (location_id,merged_into,subject_id)
    REFERENCES studio.studio_knowledge_topics(location_id,id,subject_id),
  ADD CONSTRAINT studio_knowledge_topic_merge_shape CHECK (
    merged_into IS NULL OR (parent_id IS NOT NULL AND merged_into<>id AND NOT name_pinned AND NOT position_pinned));

DO $migration$
BEGIN
  DROP INDEX studio.studio_knowledge_topic_sibling_name;
  CREATE UNIQUE INDEX studio_knowledge_topic_sibling_name
    ON studio.studio_knowledge_topics(location_id,parent_id,studio.studio_knowledge_topic_key(payload->>'name'))
    NULLS NOT DISTINCT WHERE subject_id IS NOT NULL AND merged_into IS NULL;
END $migration$;

ALTER TABLE studio.studio_knowledge_statements ADD COLUMN placement_version bigint NOT NULL DEFAULT 0;

CREATE TABLE studio.studio_knowledge_structure_history (
  location_id text NOT NULL,
  id uuid NOT NULL,
  subject_id uuid NOT NULL,
  topic_id uuid NOT NULL,
  operation text NOT NULL CHECK (operation IN ('rename','move','merge','split','pins','undo')),
  actor_app text NOT NULL,
  actor text NOT NULL,
  proposal jsonb NOT NULL,
  before_state jsonb NOT NULL,
  after_state jsonb NOT NULL,
  affected_topics uuid[] NOT NULL,
  reverts uuid,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (location_id,id),
  FOREIGN KEY (location_id,topic_id,subject_id) REFERENCES studio.studio_knowledge_topics(location_id,id,subject_id),
  FOREIGN KEY (location_id,reverts) REFERENCES studio.studio_knowledge_structure_history(location_id,id),
  CHECK ((operation='undo')=(reverts IS NOT NULL))
);
CREATE UNIQUE INDEX studio_knowledge_structure_one_undo ON studio.studio_knowledge_structure_history(location_id,reverts)
  WHERE reverts IS NOT NULL;
CREATE INDEX studio_knowledge_structure_subject ON studio.studio_knowledge_structure_history(location_id,subject_id,created_at DESC,id);
ALTER TABLE studio.studio_knowledge_structure_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON studio.studio_knowledge_structure_history FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER studio_seal_knowledge_structure BEFORE UPDATE OR DELETE ON studio.studio_knowledge_structure_history
  FOR EACH ROW EXECUTE FUNCTION studio.studio_reject_knowledge_history_mutation();
CREATE TRIGGER studio_preserve_knowledge_structure BEFORE TRUNCATE ON studio.studio_knowledge_structure_history
  FOR EACH STATEMENT EXECUTE FUNCTION studio.studio_reject_knowledge_history_mutation();

-- A path has the highest visibility restriction of its topics. Retired IDs retain their old scope.
CREATE FUNCTION studio.studio_knowledge_topic_scope(p_location text,p_subject uuid,p_topic uuid)
RETURNS integer LANGUAGE sql STABLE SET search_path='' AS $$
  WITH RECURSIVE path AS (
    SELECT parent_id,payload FROM studio.studio_knowledge_topics
      WHERE (location_id,subject_id,id)=(p_location,p_subject,p_topic)
    UNION ALL
    SELECT t.parent_id,t.payload FROM studio.studio_knowledge_topics t JOIN path p ON p.parent_id=t.id
      WHERE (t.location_id,t.subject_id)=(p_location,p_subject)
  )
  SELECT max(CASE payload->>'visibility' WHEN 'private' THEN 2 WHEN 'restricted' THEN 1 ELSE 0 END) FROM path
$$;

CREATE FUNCTION studio.studio_knowledge_current_topic(p_location text,p_subject uuid,p_topic uuid)
RETURNS uuid LANGUAGE sql STABLE SET search_path='' AS $$
  WITH RECURSIVE chain(id,merged_into) AS (
    SELECT id,merged_into FROM studio.studio_knowledge_topics WHERE (location_id,subject_id,id)=(p_location,p_subject,p_topic)
    UNION
    SELECT t.id,t.merged_into FROM studio.studio_knowledge_topics t JOIN chain c ON t.id=c.merged_into
      WHERE (t.location_id,t.subject_id)=(p_location,p_subject)
        AND studio.studio_knowledge_topic_scope(p_location,p_subject,t.id)
          =studio.studio_knowledge_topic_scope(p_location,p_subject,c.id)
  )
  SELECT id FROM chain WHERE merged_into IS NULL
$$;

CREATE FUNCTION studio.studio_stamp_topic_structure() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF OLD.name_pinned AND (OLD.payload->>'name',OLD.merged_into) IS DISTINCT FROM (NEW.payload->>'name',NEW.merged_into)
    OR OLD.position_pinned AND (OLD.parent_id,OLD.depth,OLD.merged_into) IS DISTINCT FROM (NEW.parent_id,NEW.depth,NEW.merged_into)
  THEN RAISE EXCEPTION 'A topic pin blocks this change' USING ERRCODE='KST01'; END IF;
  NEW.structure_version:=OLD.structure_version+(
    (OLD.payload->>'name',OLD.payload->>'visibility',OLD.parent_id,OLD.depth,OLD.merged_into,OLD.name_pinned,OLD.position_pinned)
    IS DISTINCT FROM
    (NEW.payload->>'name',NEW.payload->>'visibility',NEW.parent_id,NEW.depth,NEW.merged_into,NEW.name_pinned,NEW.position_pinned))::int;
  RETURN NEW;
END $$;
CREATE TRIGGER studio_stamp_topic_structure BEFORE UPDATE ON studio.studio_knowledge_topics
  FOR EACH ROW EXECUTE FUNCTION studio.studio_stamp_topic_structure();

CREATE FUNCTION studio.studio_stamp_statement_placement() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
DECLARE current_id uuid;
BEGIN
  IF NEW.subject_id IS NOT NULL AND NEW.topic_id IS NOT NULL THEN
    current_id:=studio.studio_knowledge_current_topic(NEW.location_id,NEW.subject_id,NEW.topic_id);
    IF current_id IS NULL THEN RAISE EXCEPTION 'Topic placement unavailable' USING ERRCODE='P0002'; END IF;
    NEW.topic_id:=current_id;
  END IF;
  IF TG_OP='UPDATE' THEN
    NEW.placement_version:=OLD.placement_version+((OLD.subject_id,OLD.topic_id) IS DISTINCT FROM (NEW.subject_id,NEW.topic_id))::int;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER studio_stamp_statement_placement BEFORE INSERT OR UPDATE OF subject_id,topic_id,placement_version ON studio.studio_knowledge_statements
  FOR EACH ROW EXECUTE FUNCTION studio.studio_stamp_statement_placement();

CREATE FUNCTION studio.studio_knowledge_structure_branch(p_location text,p_subject uuid,p_topic uuid)
RETURNS SETOF uuid LANGUAGE sql STABLE SET search_path='' AS $$
  WITH RECURSIVE branch(id) AS (
    SELECT id FROM studio.studio_knowledge_topics WHERE (location_id,subject_id,id)=(p_location,p_subject,p_topic)
    UNION ALL
    SELECT t.id FROM studio.studio_knowledge_topics t JOIN branch b ON b.id=t.parent_id
      WHERE (t.location_id,t.subject_id)=(p_location,p_subject)
  )
  SELECT id FROM branch
$$;

-- Write only structural fields and placement addresses to history. Evidence stays in the revision store.
CREATE FUNCTION studio.studio_knowledge_structure_state(
  p_location text,p_subject uuid,p_nodes uuid[],p_branches uuid[],p_statements uuid[],p_legacy uuid[]
) RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT jsonb_build_object(
    'nodes',coalesce((SELECT jsonb_object_agg(t.id,jsonb_build_object(
      'name',t.payload->>'name','parent',t.parent_id,'depth',t.depth,'mergedInto',t.merged_into,
      'namePinned',t.name_pinned,'positionPinned',t.position_pinned,'version',t.structure_version,
      'scope',studio.studio_knowledge_topic_scope(p_location,p_subject,t.id),
      'children',CASE WHEN t.id=ANY(p_branches) THEN (
        SELECT coalesce(jsonb_agg(c.id ORDER BY c.id),'[]') FROM studio.studio_knowledge_topics c
        WHERE (c.location_id,c.subject_id,c.parent_id)=(p_location,p_subject,t.id)
      ) END))
      FROM studio.studio_knowledge_topics t WHERE (t.location_id,t.subject_id)=(p_location,p_subject) AND t.id=ANY(p_nodes)),'{}'),
    'statements',coalesce((SELECT jsonb_object_agg(s.id,jsonb_build_object(
      'topic',s.topic_id,'revision',s.head_revision,'placement',s.placement_version,'status',s.status))
      FROM studio.studio_knowledge_statements s WHERE (s.location_id,s.subject_id)=(p_location,p_subject) AND s.id=ANY(p_statements)),'{}'),
    'legacy',coalesce((SELECT jsonb_object_agg(s.id,jsonb_build_object('topic',s.topic_id,'version',s.version))
      FROM studio.studio_knowledge_insights s WHERE (s.location_id,s.subject_id)=(p_location,p_subject) AND s.id=ANY(p_legacy)),'{}'))
$$;

-- Builds the same impact set for preview and apply. The token binds the operation and relevant state.
CREATE FUNCTION studio.studio_knowledge_structure_plan(p_location text,p_subject uuid,p_change jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE
  operation text:=p_change->>'operation'; name text:=btrim(p_change->>'name');
  source studio.studio_knowledge_topics; dest studio.studio_knowledge_topics;
  branch uuid[]; nodes uuid[]; statements uuid[]:='{}'; legacy uuid[]:='{}';
  state jsonb; delta int; blocked boolean:=false;
BEGIN
  IF jsonb_typeof(p_change) IS DISTINCT FROM 'object' OR operation IS NULL
    OR operation NOT IN ('rename','move','merge','split','pins')
  THEN RAISE EXCEPTION 'Invalid topic operation' USING ERRCODE='22023'; END IF;
  SELECT * INTO source FROM studio.studio_knowledge_topics
  WHERE (location_id,subject_id,id)=(p_location,p_subject,(p_change->>'topicId')::uuid)
    AND parent_id IS NOT NULL AND merged_into IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Topic unavailable' USING ERRCODE='P0002'; END IF;

  IF operation IN ('move','merge','split') THEN
    SELECT * INTO dest FROM studio.studio_knowledge_topics WHERE (location_id,subject_id,id)=
      (p_location,p_subject,CASE WHEN operation='split' THEN source.parent_id ELSE (p_change->>'destinationId')::uuid END)
      AND merged_into IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Destination unavailable in this subject' USING ERRCODE='P0002'; END IF;
  END IF;
  branch:=CASE WHEN operation IN ('move','merge') THEN ARRAY(
    SELECT studio.studio_knowledge_structure_branch(p_location,p_subject,source.id)
  ) ELSE ARRAY[source.id] END;
  nodes:=branch||ARRAY[source.parent_id,dest.id];

  IF operation IN ('rename','split') AND (name IS NULL OR char_length(name) NOT BETWEEN 1 AND 120 OR name ~ '[[:cntrl:]]') THEN
    RAISE EXCEPTION 'Topic name required' USING ERRCODE='22023';
  END IF;
  IF operation IN ('rename','split') AND EXISTS (
    SELECT FROM studio.studio_knowledge_topics t WHERE t.location_id=p_location AND t.parent_id=source.parent_id AND t.merged_into IS NULL
      AND (operation='split' OR t.id<>source.id)
      AND studio.studio_knowledge_topic_key(t.payload->>'name')=studio.studio_knowledge_topic_key(name)
  ) THEN RAISE EXCEPTION 'A topic already uses this name here' USING ERRCODE='23505'; END IF;

  IF operation IN ('move','merge') THEN
    delta:=dest.depth-source.depth+CASE WHEN operation='move' THEN 1 ELSE 0 END;
    IF dest.id=ANY(branch) OR EXISTS (
      SELECT FROM studio.studio_knowledge_topics t WHERE t.location_id=p_location AND t.id=ANY(branch)
        AND (operation='move' OR t.id<>source.id) AND t.depth+delta>8
    ) THEN RAISE EXCEPTION 'Destination creates a cycle or exceeds depth eight' USING ERRCODE='22023'; END IF;
    IF operation='merge' AND studio.studio_knowledge_topic_scope(p_location,p_subject,source.id)
                            <>studio.studio_knowledge_topic_scope(p_location,p_subject,dest.id)
      OR operation='move' AND studio.studio_knowledge_topic_scope(p_location,p_subject,source.id)
           <>greatest(studio.studio_knowledge_topic_scope(p_location,p_subject,dest.id),
               CASE source.payload->>'visibility' WHEN 'private' THEN 2 WHEN 'restricted' THEN 1 ELSE 0 END)
    THEN RAISE EXCEPTION 'The topics have different visibility' USING ERRCODE='KST02'; END IF;
    IF EXISTS (
      SELECT FROM studio.studio_knowledge_topics incoming
      JOIN studio.studio_knowledge_topics existing ON
        (existing.location_id,existing.parent_id)=(incoming.location_id,dest.id) AND existing.id<>incoming.id AND existing.merged_into IS NULL
        AND studio.studio_knowledge_topic_key(existing.payload->>'name')=studio.studio_knowledge_topic_key(incoming.payload->>'name')
      WHERE incoming.location_id=p_location AND incoming.merged_into IS NULL AND
        (operation='move' AND incoming.id=source.id OR operation='merge' AND incoming.parent_id=source.id)
    ) THEN RAISE EXCEPTION 'A topic already uses this name at the destination' USING ERRCODE='23505'; END IF;
    blocked:=(operation='merge' AND source.name_pinned) OR EXISTS (
      SELECT FROM studio.studio_knowledge_topics t WHERE t.location_id=p_location AND t.id=ANY(branch)
        AND t.position_pinned AND (operation='merge' OR dest.id<>source.parent_id)
    );
  ELSIF operation='rename' THEN
    blocked:=source.name_pinned AND source.payload->>'name'<>name;
  ELSIF operation='pins' THEN
    IF jsonb_typeof(p_change->'namePinned') IS DISTINCT FROM 'boolean'
      OR jsonb_typeof(p_change->'positionPinned') IS DISTINCT FROM 'boolean'
    THEN RAISE EXCEPTION 'Both pin states are required' USING ERRCODE='22023'; END IF;
  END IF;

  IF operation='merge' THEN
    statements:=ARRAY(SELECT id FROM studio.studio_knowledge_statements WHERE (location_id,subject_id,topic_id)=(p_location,p_subject,source.id));
    IF NOT studio.studio_knowledge_v2_reader_enabled() THEN
      legacy:=ARRAY(SELECT id FROM studio.studio_knowledge_insights WHERE (location_id,subject_id,topic_id)=(p_location,p_subject,source.id));
    END IF;
  ELSIF operation='split' THEN
    IF jsonb_typeof(p_change->'statementIds') IS DISTINCT FROM 'array'
      OR jsonb_array_length(p_change->'statementIds')=0
    THEN RAISE EXCEPTION 'Select Statements to move' USING ERRCODE='22023'; END IF;
    statements:=ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(p_change->'statementIds'));
    IF cardinality(statements)<>(SELECT count(*) FROM studio.studio_knowledge_statements
      WHERE (location_id,subject_id,topic_id)=(p_location,p_subject,source.id)
        AND id=ANY(statements) AND status='approved' AND superseded_by IS NULL
        AND studio.studio_knowledge_code_current(p_location,id))
    THEN RAISE EXCEPTION 'Some selected Statements have changed placement or status' USING ERRCODE='40001'; END IF;
    IF NOT studio.studio_knowledge_v2_reader_enabled() THEN
      legacy:=ARRAY(SELECT id FROM studio.studio_knowledge_insights
        WHERE (location_id,subject_id,topic_id)=(p_location,p_subject,source.id) AND id=ANY(statements));
    END IF;
  END IF;

  state:=studio.studio_knowledge_structure_state(p_location,p_subject,nodes,branch,statements,legacy);
  RETURN jsonb_build_object('state',state,'nodes',nodes,'branch',branch,'statements',statements,'legacy',legacy,
    'token',encode(sha256(convert_to(jsonb_build_array(p_location,p_subject,p_change,state)::text,'UTF8')),'hex'),
    'blocked',blocked,'topicName',source.payload->>'name','destinationName',dest.payload->>'name',
    'statementCount',CASE WHEN studio.studio_knowledge_v2_reader_enabled() THEN cardinality(statements) ELSE cardinality(legacy) END,
    'descendantCount',(SELECT count(*) FROM studio.studio_knowledge_topics t
      WHERE t.location_id=p_location AND t.id=ANY(branch) AND t.id<>source.id AND t.merged_into IS NULL),'delta',delta);
END $$;

CREATE FUNCTION studio.studio_preview_knowledge_structure(p_location text,p_app text,p_user text,p_subject uuid,p_change jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE plan jsonb;
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
  plan:=studio.studio_knowledge_structure_plan(p_location,p_subject,p_change);
  RETURN plan-ARRAY['state','nodes','branch','statements','legacy','delta'];
END $$;

CREATE FUNCTION studio.studio_knowledge_structure_write(
  p_location text,p_app text,p_user text,p_request uuid,p_subject uuid,p_change jsonb,p_token text,p_command jsonb
) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  operation text:=p_change->>'operation'; topic uuid:=(p_change->>'topicId')::uuid;
  dest uuid:=(p_change->>'destinationId')::uuid; result_topic uuid:=topic;
  prior studio.studio_knowledge_structure_history; plan jsonb; before_state jsonb; after_state jsonb; result jsonb;
  nodes uuid[]; branch uuid[]; statements uuid[]; legacy uuid[]; old_ancestors uuid[]; affected uuid[]:='{}'; delta int;
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
  result:=studio.studio_knowledge_request_replay(p_location,p_request,p_command);
  IF result IS NOT NULL THEN RETURN result; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0));

  IF operation='undo' THEN
    SELECT h.* INTO prior FROM studio.studio_knowledge_structure_history h
      WHERE (h.location_id,h.subject_id,h.id)=(p_location,p_subject,(p_change->>'historyId')::uuid) AND h.operation<>'undo';
    IF NOT FOUND THEN RAISE EXCEPTION 'Topic history unavailable' USING ERRCODE='P0002'; END IF;
    IF EXISTS (SELECT FROM studio.studio_knowledge_structure_history WHERE location_id=p_location AND reverts=prior.id)
    THEN RAISE EXCEPTION 'This topic change was already undone' USING ERRCODE='40001'; END IF;
    topic:=prior.topic_id;
    result_topic:=topic;
    nodes:=ARRAY(SELECT jsonb_object_keys(prior.after_state->'nodes')::uuid);
    branch:=ARRAY(SELECT key::uuid FROM jsonb_each(prior.after_state->'nodes') WHERE value->'children'<>'null');
    statements:=ARRAY(SELECT jsonb_object_keys(prior.after_state->'statements')::uuid);
    legacy:=ARRAY(SELECT jsonb_object_keys(prior.after_state->'legacy')::uuid);
  ELSE
    plan:=studio.studio_knowledge_structure_plan(p_location,p_subject,p_change);
    nodes:=ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(plan->'nodes'));
    branch:=ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(plan->'branch'));
    statements:=ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(plan->'statements'));
    legacy:=ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(plan->'legacy'));
  END IF;

  -- Statement writers use the same tree lock. Row locks also cover edits to these exact revision heads.
  PERFORM 1 FROM studio.studio_knowledge_topics t WHERE t.location_id=p_location AND t.id=ANY(nodes) ORDER BY t.id FOR UPDATE;
  PERFORM 1 FROM studio.studio_knowledge_statements s WHERE s.location_id=p_location AND s.id=ANY(statements) ORDER BY s.id FOR UPDATE;
  PERFORM 1 FROM studio.studio_knowledge_insights s WHERE s.location_id=p_location AND s.id=ANY(legacy) ORDER BY s.id FOR UPDATE;
  before_state:=studio.studio_knowledge_structure_state(p_location,p_subject,nodes,branch,statements,legacy);
  old_ancestors:=studio.studio_knowledge_affected_topics(p_location,statements,branch||ARRAY[dest]);

  IF operation='undo' THEN
    IF before_state IS DISTINCT FROM prior.after_state
      THEN RAISE EXCEPTION 'The topics or Statements changed after this decision' USING ERRCODE='40001'; END IF;
    IF prior.operation='split' THEN
      SELECT key::uuid INTO STRICT dest FROM jsonb_object_keys(prior.after_state->'nodes') AS t(key)
        WHERE NOT (prior.before_state->'nodes') ? key;
      IF EXISTS (SELECT FROM studio.studio_knowledge_statements WHERE location_id=p_location AND topic_id=dest AND NOT id=ANY(statements))
        OR EXISTS (SELECT FROM studio.studio_knowledge_insights WHERE location_id=p_location AND topic_id=dest AND NOT id=ANY(legacy))
      THEN RAISE EXCEPTION 'The split topic has additional Statements' USING ERRCODE='40001'; END IF;
    END IF;
    UPDATE studio.studio_knowledge_topics t SET
      parent_id=(s.value->>'parent')::uuid,depth=(s.value->>'depth')::int,merged_into=(s.value->>'mergedInto')::uuid,
      payload=jsonb_set(t.payload,'{name}',s.value->'name'),
      name_pinned=(s.value->>'namePinned')::boolean,position_pinned=(s.value->>'positionPinned')::boolean
    FROM jsonb_each(prior.before_state->'nodes') s
    WHERE (t.location_id,t.subject_id,t.id)=(p_location,p_subject,s.key::uuid)
      AND (t.id=ANY(branch) OR t.id=topic)
      AND (t.parent_id,t.depth,t.merged_into,t.payload->>'name',t.name_pinned,t.position_pinned) IS DISTINCT FROM
        ((s.value->>'parent')::uuid,(s.value->>'depth')::int,(s.value->>'mergedInto')::uuid,s.value->>'name',
          (s.value->>'namePinned')::boolean,(s.value->>'positionPinned')::boolean);
    -- A restore may not change who can see the branch or expose a historical Statement placement.
    IF EXISTS (SELECT FROM jsonb_each(prior.before_state->'nodes') s
      WHERE (s.value->>'scope')::int IS DISTINCT FROM studio.studio_knowledge_topic_scope(p_location,p_subject,s.key::uuid))
    THEN RAISE EXCEPTION 'The original visibility cannot be restored' USING ERRCODE='KST02'; END IF;
    UPDATE studio.studio_knowledge_statements t SET topic_id=(s.value->>'topic')::uuid
      FROM jsonb_each(prior.before_state->'statements') s
      WHERE (t.location_id,t.subject_id,t.id)=(p_location,p_subject,s.key::uuid) AND t.topic_id<>(s.value->>'topic')::uuid;
    UPDATE studio.studio_knowledge_insights t SET topic_id=(s.value->>'topic')::uuid,version=t.version+1
      FROM jsonb_each(prior.before_state->'legacy') s
      WHERE (t.location_id,t.subject_id,t.id)=(p_location,p_subject,s.key::uuid) AND t.topic_id<>(s.value->>'topic')::uuid;
    IF prior.operation='split' THEN
      UPDATE studio.studio_knowledge_topics SET merged_into=topic WHERE location_id=p_location AND id=dest;
    END IF;
  ELSE
    IF (p_token IS NOT NULL AND p_token IS DISTINCT FROM plan->>'token') OR before_state IS DISTINCT FROM plan->'state'
    THEN RAISE EXCEPTION 'The topic change preview is stale' USING ERRCODE='40001'; END IF;
    IF (plan->>'blocked')::boolean THEN RAISE EXCEPTION 'A topic pin blocks this change' USING ERRCODE='KST01'; END IF;
    IF operation='rename' THEN
      UPDATE studio.studio_knowledge_topics SET payload=jsonb_set(payload,'{name}',to_jsonb(btrim(p_change->>'name')))
        WHERE location_id=p_location AND id=topic;
    ELSIF operation='pins' THEN
      UPDATE studio.studio_knowledge_topics SET name_pinned=(p_change->>'namePinned')::boolean,position_pinned=(p_change->>'positionPinned')::boolean
        WHERE location_id=p_location AND id=topic;
    ELSIF operation='split' THEN
      dest:=gen_random_uuid();
      INSERT INTO studio.studio_knowledge_topics(location_id,id,subject_id,parent_id,depth,payload)
        SELECT p_location,dest,p_subject,t.parent_id,t.depth,jsonb_strip_nulls(jsonb_build_object(
          'id',dest,'name',btrim(p_change->>'name'),'visibility',t.payload->'visibility','origin','hosted',
          'created_at',clock_timestamp(),'created_by_clerk_user_id',p_user,'actor_app',p_app))
        FROM studio.studio_knowledge_topics t WHERE t.location_id=p_location AND t.id=topic;
      nodes:=array_append(nodes,dest);
      branch:=array_append(branch,dest);
      result_topic:=dest;
    ELSE
      delta:=(plan->>'delta')::int;
      UPDATE studio.studio_knowledge_topics t SET depth=t.depth+delta,
        parent_id=CASE WHEN (operation='move' AND t.id=topic) OR (operation='merge' AND t.parent_id=topic)
                       THEN dest ELSE t.parent_id END
        WHERE t.location_id=p_location AND t.id=ANY(branch) AND (operation='move' OR t.id<>topic);
      IF operation='merge' THEN
        UPDATE studio.studio_knowledge_topics SET merged_into=dest WHERE location_id=p_location AND id=topic;
        result_topic:=dest;
      END IF;
    END IF;
    IF operation IN ('merge','split') THEN
      UPDATE studio.studio_knowledge_statements SET topic_id=dest WHERE location_id=p_location AND id=ANY(statements);
      UPDATE studio.studio_knowledge_insights SET topic_id=dest,version=version+1 WHERE location_id=p_location AND id=ANY(legacy);
    END IF;
  END IF;

  after_state:=studio.studio_knowledge_structure_state(p_location,p_subject,nodes,branch,statements,legacy);
  IF after_state IS DISTINCT FROM before_state THEN
    IF operation<>'pins' AND (operation<>'undo' OR prior.operation<>'pins') THEN
      affected:=studio.studio_knowledge_mark_affected(p_location,statements,old_ancestors||branch||ARRAY[dest]);
    END IF;
    INSERT INTO studio.studio_knowledge_structure_history(location_id,id,subject_id,topic_id,operation,actor_app,actor,
      proposal,before_state,after_state,affected_topics,reverts)
    VALUES(p_location,p_request,p_subject,topic,operation,p_app,p_user,p_change,before_state,after_state,affected,prior.id);
  END IF;
  result:=jsonb_build_object('topicId',result_topic);
  INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result) VALUES(p_location,p_request,p_command,result);
  RETURN result;
END $$;

CREATE FUNCTION studio.studio_apply_knowledge_structure(
  p_location text,p_app text,p_user text,p_request uuid,p_subject uuid,p_change jsonb,p_token text
) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF p_subject IS NULL OR p_change IS NULL OR (p_change->>'operation'='undo' AND p_token IS NOT NULL)
    OR (p_change->>'operation' IS DISTINCT FROM 'undo' AND (p_token IS NULL OR p_token !~ '^[a-f0-9]{64}$'))
  THEN RAISE EXCEPTION 'Preview the topic change before applying it' USING ERRCODE='22023'; END IF;
  RETURN studio.studio_knowledge_structure_write(p_location,p_app,p_user,p_request,p_subject,p_change,p_token,
    jsonb_build_object('actor',p_user,'app',p_app,'action','topic_structure','subject',p_subject,'change',p_change,'token',p_token));
END $$;

-- Existing command entry points use the same write path. Retain the deployed request receipts.
CREATE FUNCTION studio.studio_knowledge_legacy_structure(
  p_location text,p_app text,p_user text,p_request uuid,p_action text,p_input jsonb
) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE subject uuid; command jsonb; result jsonb; operation text;
BEGIN
  command:=jsonb_build_object('actor',p_user,'app',p_app,'action',p_action,'input',p_input);
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
  result:=studio.studio_knowledge_request_replay(p_location,p_request,command);
  IF result IS NOT NULL THEN RETURN result; END IF;
  SELECT subject_id INTO subject FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=(p_input->>'id')::uuid;
  operation:=CASE p_action WHEN 'move_topic' THEN 'move' WHEN 'merge_topics' THEN 'merge' ELSE 'rename' END;
  RETURN studio.studio_knowledge_structure_write(p_location,p_app,p_user,p_request,subject,jsonb_build_object(
    'operation',operation,'topicId',p_input->>'id','destinationId',coalesce(p_input->>'parentId',p_input->>'intoId'),'name',p_input->>'name'),NULL,command);
END $$;

CREATE OR REPLACE FUNCTION studio.studio_rename_knowledge_topic(
  p_location text,p_app text,p_user text,p_request uuid,p_topic uuid,p_name text
) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  SELECT studio.studio_knowledge_legacy_structure(p_location,p_app,p_user,p_request,'rename_topic',
    jsonb_build_object('id',p_topic,'name',p_name))
$$;

DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_knowledge_tree_command(text,text,text,uuid,text,jsonb)'::regprocedure);
  patched:=regexp_replace(def,$old$ ELSIF p_action IN \('move_topic','merge_topics'\) THEN[\s\S]+? ELSE\n  RAISE EXCEPTION 'Invalid topic command'$old$,
    $new$ ELSIF p_action IN ('move_topic','merge_topics') THEN
  RETURN studio.studio_knowledge_legacy_structure(p_location,p_app,p_user,p_request,p_action,p_input);
 ELSE
  RAISE EXCEPTION 'Invalid topic command'$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing deployed tree command branch'; END IF;
  patched:=replace(patched,' v_other uuid;','');
  patched:=replace(patched,' v_dest studio.studio_knowledge_topics%rowtype; v_delta integer; v_outside boolean;','');
  patched:=replace(patched,$old$ v_other:=(p_input->>'intoId')::uuid;$old$,'');
  EXECUTE patched;

  -- An explicit parent address can follow a merge. Name lookup uses the active children.
  def:=pg_get_functiondef('studio.studio_knowledge_child_topic(text,uuid,uuid,text,text,text)'::regprocedure);
  patched:=replace(def,$old$ SELECT * INTO v_parent FROM studio.studio_knowledge_topics$old$,$new$
 p_parent:=studio.studio_knowledge_current_topic(p_location,p_subject,p_parent);
 SELECT * INTO v_parent FROM studio.studio_knowledge_topics$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing child parent lookup'; END IF;
  def:=patched;
  patched:=replace(def,'WHERE t.location_id=p_location AND t.parent_id=p_parent',
    'WHERE t.location_id=p_location AND t.parent_id=p_parent AND t.merged_into IS NULL');
  IF patched=def THEN RAISE EXCEPTION 'Missing child name lookup'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_apply_proposal(text,text,text,uuid,uuid,text,text)'::regprocedure);
  patched:=replace(def,$old$dest:=(input->>'targetTopicId')::uuid;$old$,
    $new$dest:=studio.studio_knowledge_current_topic(p_location,subject,(input->>'targetTopicId')::uuid);$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing Statement target lookup'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_find_knowledge_topics(text,text,text,text)'::regprocedure);
  patched:=replace(def,'where t.location_id=p_location','where t.location_id=p_location and t.merged_into is null');
  IF patched=def THEN RAISE EXCEPTION 'Missing topic picker scope'; END IF;
  EXECUTE patched;
END $migration$;

REVOKE ALL ON FUNCTION studio.studio_knowledge_topic_scope(text,uuid,uuid),
  studio.studio_stamp_topic_structure(),studio.studio_stamp_statement_placement(),
  studio.studio_knowledge_structure_branch(text,uuid,uuid),
  studio.studio_knowledge_structure_state(text,uuid,uuid[],uuid[],uuid[],uuid[]),
  studio.studio_knowledge_structure_plan(text,uuid,jsonb),
  studio.studio_knowledge_structure_write(text,text,text,uuid,uuid,jsonb,text,jsonb),
  studio.studio_knowledge_legacy_structure(text,text,text,uuid,text,jsonb),
  studio.studio_knowledge_current_topic(text,uuid,uuid),
  studio.studio_preview_knowledge_structure(text,text,text,uuid,jsonb),
  studio.studio_apply_knowledge_structure(text,text,text,uuid,uuid,jsonb,text)
  FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION studio.studio_preview_knowledge_structure(text,text,text,uuid,jsonb) SECURITY DEFINER;
ALTER FUNCTION studio.studio_apply_knowledge_structure(text,text,text,uuid,uuid,jsonb,text) SECURITY DEFINER;
GRANT EXECUTE ON FUNCTION studio.studio_preview_knowledge_structure(text,text,text,uuid,jsonb),
  studio.studio_apply_knowledge_structure(text,text,text,uuid,uuid,jsonb,text) TO service_role;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_agent_path(p_location text,p_subject uuid,p_topic uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
  WITH RECURSIVE tree AS (
    SELECT id,parent_id,depth,payload->>'name' AS name FROM studio.studio_knowledge_topics
    WHERE location_id=p_location AND subject_id=p_subject AND id=studio.studio_knowledge_current_topic(p_location,p_subject,p_topic)
    UNION ALL
    SELECT t.id,t.parent_id,t.depth,t.payload->>'name' FROM studio.studio_knowledge_topics t JOIN tree ON t.id=tree.parent_id
    WHERE t.location_id=p_location AND t.subject_id=p_subject
  )
  SELECT jsonb_agg(jsonb_build_object('id',id,'name',name) ORDER BY depth) FROM tree
$$;

-- Adding columns alone must not change the reader's saved topic versions.
CREATE OR REPLACE FUNCTION studio.studio_knowledge_agent_topic_version(t studio.studio_knowledge_topics)
RETURNS bigint LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT ('x'||left(md5(((to_jsonb(t)-ARRAY['merged_into','name_pinned','position_pinned','structure_version'])||
    CASE WHEN t.structure_version=0 THEN '{}'::jsonb ELSE jsonb_build_object('structure_version',t.structure_version) END)::text),13))::bit(52)::bigint+1
$$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_overview_children(p_location text,p_topic uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT jsonb_build_object(
    'statements',coalesce((SELECT jsonb_object_agg(id::text,head_revision) FROM studio.studio_knowledge_statements
      WHERE location_id=p_location AND topic_id=p_topic AND status='approved' AND superseded_by IS NULL),'{}'),
    'topics',coalesce((SELECT jsonb_object_agg(t.id::text,coalesce((SELECT max(generation)
      FROM studio.studio_knowledge_overview_stamps o WHERE (o.location_id,o.topic_id)=(t.location_id,t.id)),0))
      FROM studio.studio_knowledge_topics t WHERE t.location_id=p_location AND t.parent_id=p_topic AND t.merged_into IS NULL),'{}'))
$$;

DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_knowledge_read_v2(text,uuid,text,jsonb)'::regprocedure);
  patched:=replace(def,'   path:=studio.studio_knowledge_agent_path(p_location,p_subject,root);',
    '   root:=studio.studio_knowledge_current_topic(p_location,p_subject,root);
   path:=studio.studio_knowledge_agent_path(p_location,p_subject,root);');
  IF patched=def THEN RAISE EXCEPTION 'Missing v2 reader root lookup'; END IF;
  def:=patched;
  patched:=replace(def,'WHERE child.location_id=p_location AND child.subject_id = p_subject',
    'WHERE child.location_id=p_location AND child.subject_id = p_subject AND child.merged_into IS NULL');
  IF patched=def THEN RAISE EXCEPTION 'Missing v2 reader outline'; END IF;
  def:=patched;
  patched:=replace(def,'     SELECT * INTO t FROM studio.studio_knowledge_topics WHERE location_id=p_location AND subject_id = p_subject AND id=section;',
    '     section:=studio.studio_knowledge_current_topic(p_location,p_subject,section);
     SELECT * INTO t FROM studio.studio_knowledge_topics WHERE location_id=p_location AND subject_id = p_subject AND id=section;');
  IF patched=def THEN RAISE EXCEPTION 'Missing v2 reader section lookup'; END IF;
  EXECUTE patched;

  -- Keep the fallback reader working if the release is rolled back to the legacy store.
  def:=pg_get_functiondef('studio.studio_knowledge_agent_tool_before_duplicate_guard(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)'::regprocedure);
  patched:=replace(def,'   path:=studio.studio_knowledge_agent_path(j.location_id,subject,root);',
    '   root:=studio.studio_knowledge_current_topic(j.location_id,subject,root);
   path:=studio.studio_knowledge_agent_path(j.location_id,subject,root);');
  IF patched=def THEN RAISE EXCEPTION 'Missing fallback reader root lookup'; END IF;
  def:=patched;
  patched:=replace(def,'WHERE child.location_id=j.location_id AND child.subject_id=subject',
    'WHERE child.location_id=j.location_id AND child.subject_id=subject AND child.merged_into IS NULL');
  IF patched=def THEN RAISE EXCEPTION 'Missing fallback reader outline'; END IF;
  def:=patched;
  patched:=replace(def,'     SELECT * INTO t FROM studio.studio_knowledge_topics WHERE location_id=j.location_id AND subject_id=subject AND id=section;',
    '     section:=studio.studio_knowledge_current_topic(j.location_id,subject,section);
     SELECT * INTO t FROM studio.studio_knowledge_topics WHERE location_id=j.location_id AND subject_id=subject AND id=section;');
  IF patched=def THEN RAISE EXCEPTION 'Missing fallback reader section lookup'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_read_knowledge_coding_grant(text,text,text,jsonb)'::regprocedure);
  patched:=replace(def,$old$  IF NOT EXISTS (SELECT FROM studio.studio_location_members$old$,
    $new$  PERFORM pg_advisory_xact_lock_shared(hashtextextended('knowledge-tree:'||g.location_id,0));
  IF NOT EXISTS (SELECT FROM studio.studio_location_members$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing coding reader structure lock'; END IF;
  def:=patched;
  patched:=replace(def,$old$    IF path IS NULL THEN RETURN '{"outcome":"unavailable"}'; END IF;
    IF p_tool='search_decisions'$old$,
    $new$    IF path IS NULL THEN RETURN '{"outcome":"unavailable"}'; END IF;
    root:=(path->-1->>'id')::uuid;
    IF p_tool='search_decisions'$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing coding reader topic lookup'; END IF;
  def:=patched;
  patched:=replace(def,'AND (after_topic IS NULL OR t.id>after_topic)', 'AND t.merged_into IS NULL AND (after_topic IS NULL OR t.id>after_topic)');
  IF patched=def THEN RAISE EXCEPTION 'Missing coding reader children'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_answer_scope(studio.studio_knowledge_answer_turns,uuid,uuid)'::regprocedure);
  patched:=replace(def,'(t.location_id,t.subject_id,t.topic_id)',
    '(t.location_id,t.subject_id,studio.studio_knowledge_current_topic(t.location_id,t.subject_id,t.topic_id))');
  IF patched=def THEN RAISE EXCEPTION 'Missing saved answer topic scope'; END IF;
  EXECUTE patched;

  -- Keep pending project proposals under the existing registration check. A running job
  -- must start again from the current topic before it can read the merged branch.
  def:=pg_get_functiondef('studio.studio_knowledge_project_current(studio.studio_jobs,studio.studio_devices)'::regprocedure);
  patched:=replace(def,$old$AND t.id<>t.subject_id))$old$,$new$AND t.id<>t.subject_id
      AND (t.merged_into IS NULL OR j.status='succeeded'
        AND studio.studio_knowledge_current_topic(t.location_id,t.subject_id,t.id) IS NOT NULL)))$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing current project topic check'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_synthesis_candidates(text)'::regprocedure);
  patched:=replace(def,'WHERE t.location_id=p_location AND (','WHERE t.location_id=p_location AND t.merged_into IS NULL AND (');
  IF patched=def THEN RAISE EXCEPTION 'Missing adaptive refresh candidates'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_synthesis_snapshot_before_grounding(text,uuid)'::regprocedure);
  patched:=replace(def,'WHERE d.parent_id=p_topic AND (','WHERE d.parent_id=p_topic AND t.merged_into IS NULL AND (');
  IF patched=def THEN RAISE EXCEPTION 'Missing active overview children'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_enqueue_knowledge_synthesis_job(text,uuid,text,text,jsonb,boolean)'::regprocedure);
  patched:=replace(def,'id=p_topic) THEN','id=p_topic AND merged_into IS NULL) THEN');
  patched:=replace(patched,'t.parent_id=p_topic AND child.stale','t.parent_id=p_topic AND t.merged_into IS NULL AND child.stale');
  IF patched=def THEN RAISE EXCEPTION 'Missing active overview enqueue checks'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_record_overview_stamp(text,uuid,jsonb)'::regprocedure);
  patched:=replace(def,$old$  IF NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_topics$old$,$new$
  IF EXISTS (SELECT FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=p_topic AND merged_into IS NOT NULL)
  THEN RETURN '{"outcome":"stale"}'; END IF;
  IF NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_topics$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing active overview stamp check'; END IF;
  EXECUTE patched;
END $migration$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_insight_scope() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF TG_OP='UPDATE' AND OLD.status='superseded' AND NEW.status IN ('pending','rejected') THEN
    RAISE EXCEPTION 'A superseded finding cannot be reopened through legacy review' USING ERRCODE='22023';
  END IF;
  SELECT t.subject_id INTO NEW.subject_id FROM studio.studio_knowledge_topics t WHERE t.location_id=NEW.location_id AND t.id=NEW.topic_id;
  IF NEW.subject_id IS NOT NULL THEN
    NEW.topic_id:=studio.studio_knowledge_current_topic(NEW.location_id,NEW.subject_id,NEW.topic_id);
    IF NEW.topic_id IS NULL THEN RAISE EXCEPTION 'Topic placement unavailable' USING ERRCODE='P0002'; END IF;
  END IF;
  RETURN NEW;
END $$;


-- Include structure changes in the adaptive quiet window, including a new split without a brief.
CREATE OR REPLACE FUNCTION studio.studio_knowledge_synthesis_settled(p_location text,p_topic uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
  WITH quiet(q) AS (
    SELECT coalesce(nullif(current_setting('studio.knowledge_synthesis_quiet',true),'')::interval,interval '45 seconds')
  ), brief AS (
    SELECT b.* FROM studio.studio_knowledge_briefs b WHERE b.location_id=p_location AND b.topic_id=p_topic
  ), subject AS (
    SELECT coalesce(t.subject_id,t.id) AS id FROM studio.studio_knowledge_topics t WHERE t.location_id=p_location AND t.id=p_topic
  )
  SELECT CASE WHEN EXISTS (
    SELECT FROM brief b WHERE b.stale AND coalesce(b.stale_since,b.updated_at)<=clock_timestamp()-interval '10 minutes'
  ) THEN true ELSE NOT EXISTS (
    SELECT FROM brief b,quiet WHERE b.stale AND b.updated_at>clock_timestamp()-quiet.q
  ) AND NOT EXISTS (
    SELECT FROM studio.studio_knowledge_changes c,subject s,quiet
    WHERE (c.location_id,c.subject_id)=(p_location,s.id) AND c.status='applied'
      AND coalesce(c.decided_at,c.created_at)>clock_timestamp()-quiet.q
  ) AND NOT EXISTS (
    SELECT FROM studio.studio_knowledge_structure_history h,subject s,quiet
    WHERE (h.location_id,h.subject_id)=(p_location,s.id) AND h.created_at>clock_timestamp()-quiet.q
      AND p_topic=ANY(h.affected_topics)
  ) END
$$;
