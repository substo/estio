-- A submission, rather than a shared pasted-notes binding or a content hash, owns the original.
ALTER TABLE studio.studio_knowledge_paste_submissions
  ADD COLUMN detached_at timestamptz,
  ADD COLUMN binned_at timestamptz,
  ADD COLUMN removed_at timestamptz,
  ADD COLUMN lifecycle_version bigint NOT NULL DEFAULT 0,
  ADD CHECK (removed_at IS NULL OR (binned_at IS NULL AND detached_at IS NULL));
CREATE INDEX studio_knowledge_paste_subject ON studio.studio_knowledge_paste_submissions(location_id,subject_id,created_at,id)
  WHERE removed_at IS NULL AND binned_at IS NULL;
CREATE INDEX studio_knowledge_paste_bin ON studio.studio_knowledge_paste_submissions(binned_at,id) WHERE binned_at IS NOT NULL;
CREATE INDEX studio_knowledge_paste_anchors ON studio.studio_knowledge_quote_anchors(location_id,paste_version_id)
  WHERE paste_version_id IS NOT NULL;
CREATE INDEX studio_knowledge_paste_changes ON studio.studio_knowledge_changes(location_id,paste_version_id)
  WHERE paste_version_id IS NOT NULL;

CREATE FUNCTION studio.studio_guard_knowledge_paste_lifecycle() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF TG_TABLE_NAME='studio_knowledge_paste_submissions' AND TG_OP='UPDATE' THEN
    IF OLD.removed_at IS NULL AND NEW.lifecycle_version=OLD.lifecycle_version+1
      AND (NEW.location_id,NEW.id,NEW.subject_id,NEW.topic_id,NEW.actor_app,NEW.actor_clerk_user_id,NEW.created_at)
        =(OLD.location_id,OLD.id,OLD.subject_id,OLD.topic_id,OLD.actor_app,OLD.actor_clerk_user_id,OLD.created_at) THEN
      RETURN NEW;
    END IF;
  ELSIF TG_TABLE_NAME='studio_knowledge_paste_units' AND TG_OP='DELETE' THEN
    IF EXISTS (SELECT FROM studio.studio_knowledge_paste_versions v
      JOIN studio.studio_knowledge_paste_submissions s ON (s.location_id,s.id)=(v.location_id,v.submission_id)
      WHERE (v.location_id,v.id)=(OLD.location_id,OLD.version_id) AND s.removed_at IS NOT NULL) THEN
      RETURN OLD;
    END IF;
  END IF;
  RAISE EXCEPTION 'Stored paste content is immutable' USING ERRCODE='55000';
END $$;

DROP TRIGGER studio_knowledge_paste_submissions_immutable ON studio.studio_knowledge_paste_submissions;
CREATE TRIGGER studio_knowledge_paste_submissions_immutable BEFORE UPDATE OR DELETE
  ON studio.studio_knowledge_paste_submissions FOR EACH ROW EXECUTE FUNCTION studio.studio_guard_knowledge_paste_lifecycle();
DROP TRIGGER studio_knowledge_paste_units_immutable ON studio.studio_knowledge_paste_units;
CREATE TRIGGER studio_knowledge_paste_units_immutable BEFORE UPDATE OR DELETE
  ON studio.studio_knowledge_paste_units FOR EACH ROW EXECUTE FUNCTION studio.studio_guard_knowledge_paste_lifecycle();

-- The sealed anchor retains the version and section address after the original bytes go away.
DO $migration$
DECLARE old_key name;
BEGIN
  SELECT conname INTO STRICT old_key FROM pg_constraint WHERE contype='f'
    AND conrelid='studio.studio_knowledge_quote_anchors'::regclass
    AND confrelid='studio.studio_knowledge_paste_units'::regclass;
  EXECUTE format('ALTER TABLE studio.studio_knowledge_quote_anchors DROP CONSTRAINT %I',old_key);
END $migration$;
ALTER TABLE studio.studio_knowledge_quote_anchors
  ADD FOREIGN KEY (location_id,paste_version_id) REFERENCES studio.studio_knowledge_paste_versions(location_id,id);

DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_check_knowledge_paste_quote_anchor()'::regprocedure);
  patched:=replace(def,$old$  IF NOT FOUND OR NEW.unit_id$old$,$new$  IF NOT FOUND AND EXISTS (
    SELECT FROM studio.studio_knowledge_paste_versions v
    JOIN studio.studio_knowledge_paste_submissions p ON (p.location_id,p.id)=(v.location_id,v.submission_id)
    JOIN studio.studio_knowledge_statements st ON (st.location_id,st.subject_id)=(p.location_id,p.subject_id)
    JOIN studio.studio_knowledge_quote_anchors a ON (a.location_id,a.paste_version_id)=(v.location_id,v.id)
    JOIN studio.studio_knowledge_citation_snapshots c ON (c.location_id,c.statement_id,c.revision_no,c.evidence_id)
      =(a.location_id,a.statement_id,a.revision_no,a.evidence_id)
    WHERE (v.location_id,v.id,st.id,p.id::text)=(NEW.location_id,NEW.paste_version_id,NEW.statement_id,ev.payload->>'submissionId')
      AND p.removed_at IS NOT NULL AND a.evidence_id=NEW.evidence_id
      AND (a.status,a.paste_ordinal,a.unit_id,a.unit_hash,a.start_byte,a.end_byte,a.quote,a.native_position_verified)
        =(NEW.status,NEW.paste_ordinal,NEW.unit_id,NEW.unit_hash,NEW.start_byte,NEW.end_byte,NEW.quote,NEW.native_position_verified)
      AND c.quote=a.quote AND c.quote_sha256=encode(sha256(convert_to(a.quote,'UTF8')),'hex')
      AND (ev.payload->>'sourceRevisionId',ev.payload->>'ordinal',ev.payload->>'partId',ev.payload->>'startByte',ev.payload->>'endByte',ev.payload->>'quote')
        =(NEW.paste_version_id::text,NEW.paste_ordinal::text,NEW.unit_id,NEW.start_byte::text,NEW.end_byte::text,NEW.quote)
  ) THEN RETURN NEW; END IF;
  IF unit.ordinal IS NULL OR NEW.unit_id$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing paste anchor validation'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_resolve_evidence_before_visibility(text,text,text,uuid,bigint,uuid)'::regprocedure);
  patched:=replace(def,'  record_id uuid;','  record_id uuid; paste studio.studio_knowledge_paste_submissions; paste_saved boolean:=false;');
  IF patched=def THEN RAISE EXCEPTION 'Missing paste resolver declarations'; END IF;
  def:=patched;
  patched:=replace(def,'  quote:=coalesce(reopened,',$new$  IF a.unit_kind='paste_unit' THEN
    SELECT p.* INTO paste FROM studio.studio_knowledge_paste_submissions p
    JOIN studio.studio_knowledge_paste_versions v ON (v.location_id,v.submission_id)=(p.location_id,p.id)
    WHERE (v.location_id,v.id)=(p_location,a.paste_version_id);
    paste_saved:=EXISTS (SELECT FROM studio.studio_knowledge_paste_units u
      WHERE (u.location_id,u.version_id,u.ordinal)=(p_location,a.paste_version_id,a.paste_ordinal));
    removed:=NOT paste_saved OR paste.binned_at IS NOT NULL OR paste.detached_at IS NOT NULL;
  END IF;
  quote:=coalesce(reopened,$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing paste resolver body'; END IF;
  def:=patched;
  patched:=replace(def,'coalesce(a.unit_kind=''paste_unit'',false)','paste_saved');
  IF patched=def THEN RAISE EXCEPTION 'Missing paste resolver availability'; END IF;
  def:=patched;
  patched:=replace(def,$old$'originalSaved',unit_present OR paste_saved$old$,$new$'originalSaved',unit_present OR paste_saved,
      'pasteId',CASE WHEN paste_saved AND NOT removed AND (
        (paste.actor_app,paste.actor_clerk_user_id)=(p_app,p_user) OR EXISTS (
          SELECT FROM studio.studio_knowledge_paste_runs r JOIN studio.studio_location_members m
            ON (m.location_id,m.location_app,m.clerk_user_id)=(r.location_id,p_app,p_user)
          WHERE (r.location_id,r.submission_id)=(paste.location_id,paste.id) AND m.role IN ('owner','admin')
        )
      ) THEN paste.id END$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing original availability in paste citation'; END IF;
  EXECUTE patched;

  -- Never re-enqueue an original whose submission key already belongs to an inactive paste.
  def:=pg_get_functiondef('studio.studio_queue_knowledge_intake(text,text,text,uuid,uuid,uuid,bytea,text)'::regprocedure);
  patched:=replace(def,'  SELECT id INTO STRICT saved_version',$new$  IF EXISTS (SELECT FROM studio.studio_knowledge_paste_submissions s
    WHERE (s.location_id,s.id)=(p_location,p_submission)
      AND (s.detached_at IS NOT NULL OR s.binned_at IS NOT NULL OR s.removed_at IS NOT NULL)) THEN
    RETURN p_submission;
  END IF;
  SELECT id INTO STRICT saved_version$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing paste enqueue state check'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_review_proposal(text,uuid)'::regprocedure);
  patched:=replace(def,'  WHERE ps.location_id=p_location',$new$  WHERE sub.detached_at IS NULL AND sub.binned_at IS NULL AND sub.removed_at IS NULL
    AND ps.location_id=p_location$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing paste review state check'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_queue_knowledge_change_notice()'::regprocedure);
  patched:=replace(def,'AND changes.receipt IS NOT NULL','AND changes.receipt IS NOT NULL
    AND s.detached_at IS NULL AND s.binned_at IS NULL AND s.removed_at IS NULL');
  IF patched=def THEN RAISE EXCEPTION 'Missing paste notice state check'; END IF;
  EXECUTE patched;
END $migration$;

CREATE FUNCTION studio.studio_knowledge_paste_impact(p_location text,p_paste uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
WITH original AS (
  SELECT s.id,s.lifecycle_version,v.id AS version_id
  FROM studio.studio_knowledge_paste_submissions s
  JOIN studio.studio_knowledge_paste_versions v ON (v.location_id,v.submission_id)=(s.location_id,s.id)
  WHERE (s.location_id,s.id)=(p_location,p_paste) AND s.removed_at IS NULL
), evidence AS MATERIALIZED (
  SELECT a.statement_id,a.revision_no,a.evidence_id,e.relation
  FROM original o
  JOIN studio.studio_knowledge_quote_anchors a ON (a.location_id,a.paste_version_id)=(p_location,o.version_id)
  JOIN studio.studio_knowledge_statement_evidence e ON (e.location_id,e.statement_id,e.revision_no,e.evidence_id)
    =(a.location_id,a.statement_id,a.revision_no,a.evidence_id)
), affected AS (
  SELECT DISTINCT h.id,h.head_revision,h.subject_id
  FROM evidence e JOIN studio.studio_knowledge_statements h
    ON (h.location_id,h.id,h.head_revision)=(p_location,e.statement_id,e.revision_no)
  WHERE h.status='approved' AND h.superseded_by IS NULL
), sole AS (
  SELECT h.id FROM affected h
  WHERE EXISTS (SELECT FROM evidence e WHERE (e.statement_id,e.revision_no)=(h.id,h.head_revision)
    AND e.relation IN ('supports','unspecified','support'))
  AND NOT EXISTS (
    SELECT FROM studio.studio_knowledge_statement_evidence other
    WHERE (other.location_id,other.statement_id,other.revision_no)=(p_location,h.id,h.head_revision)
      AND other.relation IN ('supports','unspecified','support')
      AND NOT EXISTS (SELECT FROM evidence e WHERE (e.statement_id,e.revision_no,e.evidence_id)=
          (other.statement_id,other.revision_no,other.evidence_id))
  )
), run AS (
  SELECT j.id,j.status,j.lease_token,r.next_ordinal,r.read_lease,r.staged
  FROM studio.studio_knowledge_paste_runs r
  JOIN studio.studio_jobs j ON (j.location_id,j.id)=(r.location_id,r.job_id)
  WHERE (r.location_id,r.submission_id)=(p_location,p_paste)
), pending AS (
  SELECT c.id,c.result FROM original o
  JOIN studio.studio_knowledge_changes c ON (c.location_id,c.paste_version_id)=(p_location,o.version_id)
  WHERE c.status='pending'
)
SELECT jsonb_build_object('libraryItems',0,'statements',(SELECT count(*) FROM affected),
  'citations',(SELECT count(*) FROM evidence),'soleSupport',(SELECT count(*) FROM sole),
  'subjects',1,'restrictedSources',0,'activeJobs',(SELECT count(*) FROM run WHERE status IN ('queued','running')),
  'pendingChanges',(SELECT count(*) FROM pending),
  'soleStatementIds',to_jsonb(ARRAY(SELECT id FROM sole ORDER BY id)),
  'stamp',encode(sha256(convert_to(jsonb_build_array(o.id,o.lifecycle_version,
    (SELECT jsonb_agg(to_jsonb(e) ORDER BY statement_id,revision_no,evidence_id) FROM evidence e),
    (SELECT jsonb_agg(to_jsonb(h) ORDER BY id) FROM affected h),
    (SELECT jsonb_agg(id ORDER BY id) FROM sole),
    (SELECT to_jsonb(r) FROM run r),
    (SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM pending p)
  )::text,'UTF8')),'hex'))
FROM original o
$$;

CREATE FUNCTION studio.studio_knowledge_paste_preview(p_location text,p_app text,p_user text,p_subject uuid,p_paste uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
  IF NOT EXISTS (SELECT FROM studio.studio_knowledge_paste_submissions s
    WHERE (s.location_id,s.subject_id,s.id)=(p_location,p_subject,p_paste)) THEN RETURN NULL; END IF;
  RETURN studio.studio_knowledge_paste_impact(p_location,p_paste)-'soleStatementIds';
END $$;

CREATE FUNCTION studio.studio_knowledge_paste_name(p_id uuid,p_at timestamptz) RETURNS text
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT 'Pasted text · '||to_char(p_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI "UTC"')||' · '||left(p_id::text,8)
$$;

CREATE FUNCTION studio.studio_list_knowledge_pastes(p_location text,p_app text,p_user text,p_subject uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,false);
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('id',s.id,'name',studio.studio_knowledge_paste_name(s.id,s.created_at),
      'detached',s.detached_at IS NOT NULL,'canOpen',s.detached_at IS NULL
        AND ((s.actor_app,s.actor_clerk_user_id)=(p_app,p_user) OR (r.job_id IS NOT NULL AND m.role IN ('owner','admin'))))
      ORDER BY s.created_at DESC,s.id)
    FROM studio.studio_knowledge_paste_submissions s
    JOIN studio.studio_knowledge_paste_versions v ON (v.location_id,v.submission_id)=(s.location_id,s.id)
    JOIN studio.studio_location_members m ON (m.location_id,m.location_app,m.clerk_user_id)=(s.location_id,p_app,p_user)
    LEFT JOIN studio.studio_knowledge_paste_runs r ON (r.location_id,r.submission_id)=(s.location_id,s.id)
    WHERE (s.location_id,s.subject_id)=(p_location,p_subject) AND s.binned_at IS NULL AND s.removed_at IS NULL
      AND ((s.actor_app,s.actor_clerk_user_id)=(p_app,p_user) OR m.role IN ('owner','admin'))
  ),'[]');
END $$;

CREATE FUNCTION studio.studio_read_knowledge_paste(p_location text,p_app text,p_user text,p_subject uuid,p_paste uuid,p_ordinal integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,false);
  -- Use intake's masked text. A storage-only original has no intake display, so only its author can open it.
  RETURN (
    SELECT jsonb_build_object('name',studio.studio_knowledge_paste_name(s.id,s.created_at),
      'text',coalesce(r.redacted_units->>u.ordinal::text,studio.studio_knowledge_paste_text(u.body)),
      'maskOnRead',r.job_id IS NULL,
      'sectionCount',(SELECT count(*) FROM studio.studio_knowledge_paste_units t
        WHERE (t.location_id,t.version_id)=(v.location_id,v.id)))
    FROM studio.studio_knowledge_paste_submissions s
    JOIN studio.studio_location_members m ON (m.location_id,m.location_app,m.clerk_user_id)=(s.location_id,p_app,p_user)
    JOIN studio.studio_knowledge_paste_versions v ON (v.location_id,v.submission_id)=(s.location_id,s.id)
    JOIN studio.studio_knowledge_paste_units u ON (u.location_id,u.version_id,u.ordinal)=(v.location_id,v.id,p_ordinal)
    LEFT JOIN studio.studio_knowledge_paste_runs r ON (r.location_id,r.submission_id)=(s.location_id,s.id)
    WHERE (s.location_id,s.subject_id,s.id)=(p_location,p_subject,p_paste)
      AND s.binned_at IS NULL AND s.removed_at IS NULL AND s.detached_at IS NULL
      AND ((s.actor_app,s.actor_clerk_user_id)=(p_app,p_user) OR (r.job_id IS NOT NULL AND m.role IN ('owner','admin')))
  );
END $$;

-- Use the same Knowledge write lock order as companion checkpoint and completion.
-- The submission lock also serializes retries of the original intake command.
CREATE FUNCTION studio.studio_lock_knowledge_paste(p_location text,p_paste uuid,p_subject uuid)
RETURNS studio.studio_knowledge_paste_submissions LANGUAGE plpgsql SET search_path='' AS $$
DECLARE s studio.studio_knowledge_paste_submissions;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-paste:'||p_location||':'||p_paste,0));
  SELECT * INTO s FROM studio.studio_knowledge_paste_submissions
  WHERE (location_id,id)=(p_location,p_paste) AND (p_subject IS NULL OR subject_id=p_subject) FOR UPDATE;
  IF s.id IS NULL OR s.removed_at IS NOT NULL THEN RETURN s; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0));
  PERFORM 1 FROM studio.studio_knowledge_paste_runs r JOIN studio.studio_jobs j
    ON (j.location_id,j.id)=(r.location_id,r.job_id)
  WHERE (r.location_id,r.submission_id)=(p_location,p_paste) FOR UPDATE OF j;
  RETURN s;
END $$;

CREATE FUNCTION studio.studio_set_knowledge_paste_work(p_location text,p_paste uuid,p_active boolean)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF p_active THEN
    UPDATE studio.studio_jobs j SET status='queued',run_after='infinity',finished_at=NULL,execution_target='hosted',device_id=NULL,
      last_error_code=NULL,last_error_message=NULL,updated_at=clock_timestamp()
    FROM studio.studio_knowledge_paste_runs r WHERE (r.location_id,r.submission_id)=(p_location,p_paste)
      AND (j.location_id,j.id)=(r.location_id,r.job_id) AND j.status='cancelled' AND j.last_error_code='knowledge_paste_inactive';
  ELSE
    UPDATE studio.studio_jobs j SET status='cancelled',lease_token=NULL,lease_owner=NULL,lease_expires_at=NULL,
      last_error_code='knowledge_paste_inactive',last_error_message=NULL,finished_at=clock_timestamp(),updated_at=clock_timestamp()
    FROM studio.studio_knowledge_paste_runs r WHERE (r.location_id,r.submission_id)=(p_location,p_paste)
      AND (j.location_id,j.id)=(r.location_id,r.job_id) AND j.status IN ('queued','running');
    UPDATE studio.studio_knowledge_paste_runs SET read_lease=NULL,staged='{}',comparison_lease=NULL,searched=false,compared_heads='{}'
    WHERE (location_id,submission_id)=(p_location,p_paste);
  END IF;
END $$;

CREATE FUNCTION studio.studio_remove_knowledge_paste_bytes(p_location text,p_paste uuid)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE paste_version uuid; a studio.studio_knowledge_quote_anchors;
BEGIN
  SELECT v.id INTO STRICT paste_version FROM studio.studio_knowledge_paste_versions v
  JOIN studio.studio_knowledge_paste_submissions s ON (s.location_id,s.id)=(v.location_id,v.submission_id)
  WHERE (s.location_id,s.id)=(p_location,p_paste) AND s.removed_at IS NOT NULL;
  FOR a IN SELECT * FROM studio.studio_knowledge_quote_anchors
    WHERE location_id=p_location AND paste_version_id=paste_version
  LOOP
    PERFORM studio.studio_knowledge_snapshot_citation(a.location_id,a.statement_id,a.revision_no,a.evidence_id);
    IF NOT EXISTS (
      SELECT FROM studio.studio_knowledge_citation_snapshots c
      JOIN studio.studio_knowledge_paste_units u ON (u.location_id,u.version_id,u.ordinal)=(c.location_id,paste_version,a.paste_ordinal)
      WHERE (c.location_id,c.statement_id,c.revision_no,c.evidence_id)=(a.location_id,a.statement_id,a.revision_no,a.evidence_id)
        AND c.quote=a.quote AND c.quote_sha256=encode(sha256(convert_to(a.quote,'UTF8')),'hex')
        AND (c.unit_hash,c.start_byte,c.end_byte)=(a.unit_hash,a.start_byte,a.end_byte)
        AND a.unit_hash=encode(sha256(u.body),'hex')
        AND substring(u.body FROM a.start_byte+1 FOR a.end_byte-a.start_byte)=convert_to(a.quote,'UTF8')
    ) THEN RAISE EXCEPTION 'Saved quote failed retention verification' USING ERRCODE='KW009'; END IF;
  END LOOP;
  -- Applied and previously decided receipts remain history. Unapplied proposals can no longer be learned.
  UPDATE studio.studio_knowledge_changes SET status='dismissed',receipt=NULL,reason='Paste original removed',
    result=jsonb_build_object('outcome','dismissed','reason','source_removed','changeId',id,'receiptId',idempotency_key),
    decided_at=clock_timestamp()
  WHERE location_id=p_location AND paste_version_id=paste_version AND status='pending';
  DELETE FROM studio.studio_knowledge_change_notices n USING studio.studio_knowledge_paste_runs r
  WHERE (r.location_id,r.submission_id)=(p_location,p_paste) AND (n.location_id,n.job_id)=(r.location_id,r.job_id)
    AND n.delivered_at IS NULL;
  UPDATE studio.studio_knowledge_paste_runs SET redacted_units='{}'
  WHERE (location_id,submission_id)=(p_location,p_paste);
  DELETE FROM studio.studio_knowledge_paste_sections ps WHERE (ps.location_id,ps.version_id)=(p_location,paste_version);
  DELETE FROM studio.studio_knowledge_paste_units u WHERE (u.location_id,u.version_id)=(p_location,paste_version);
END $$;

-- Existing source controls retire only heads which lack other support. Share that write path.
CREATE FUNCTION studio.studio_retire_knowledge_statement_ids(p_location text,p_app text,p_user text,p_ids uuid[])
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE st studio.studio_knowledge_statement_heads; rev bigint;
BEGIN
  FOR st IN SELECT * FROM studio.studio_knowledge_statement_heads WHERE location_id=p_location AND id=ANY(p_ids) ORDER BY id LOOP
    rev:=studio.studio_knowledge_append_revision(p_location,st.id,st.statement,st.levels,st.level_state,
      'Retired with source','rejected',p_app,p_user);
    PERFORM studio.studio_knowledge_carry_evidence(p_location,st.id,st.version,st.id,rev);
    UPDATE studio.studio_knowledge_statements SET status='rejected',head_revision=rev
      WHERE (location_id,id)=(p_location,st.id);
  END LOOP;
  PERFORM studio.studio_knowledge_mark_affected(p_location,p_ids);
END $$;

CREATE OR REPLACE FUNCTION studio.studio_retire_knowledge_source_statements(p_location text,p_app text,p_user text,p_sources uuid[],p_records uuid[])
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  SELECT studio.studio_retire_knowledge_statement_ids(p_location,p_app,p_user,ARRAY(
    SELECT jsonb_array_elements_text(studio.studio_knowledge_source_impact(p_location,p_sources,p_records)->'soleStatementIds')::uuid))
$$;

CREATE FUNCTION studio.studio_change_knowledge_paste(p_location text,p_app text,p_user text,p_subject uuid,p_paste uuid,
  p_action text,p_stamp text,p_request uuid,p_keep_knowledge boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s studio.studio_knowledge_paste_submissions; impact jsonb; command jsonb; result jsonb:='{"outcome":"ok"}';
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
  IF p_subject IS NULL OR p_paste IS NULL OR p_request IS NULL OR p_action IS NULL
    OR p_action NOT IN ('detach','reattach','bin','forever') OR p_stamp IS NULL OR p_stamp !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'Invalid paste action' USING ERRCODE='22023';
  END IF;
  command:=jsonb_build_object('app',p_app,'actor',p_user,'action','paste.'||p_action,
    'subject',p_subject,'paste',p_paste,'stamp',p_stamp,'keepKnowledge',coalesce(p_keep_knowledge,true));
  SELECT studio.studio_knowledge_request_replay(p_location,p_request,command) INTO impact;
  IF impact IS NOT NULL THEN RETURN impact; END IF;
  s:=studio.studio_lock_knowledge_paste(p_location,p_paste,p_subject);
  IF s.id IS NULL OR s.removed_at IS NOT NULL OR (s.binned_at IS NOT NULL AND p_action<>'forever') THEN
    RETURN '{"outcome":"unavailable"}';
  END IF;
  impact:=studio.studio_knowledge_paste_impact(p_location,p_paste);
  IF impact->>'stamp' IS DISTINCT FROM p_stamp THEN
    RETURN jsonb_build_object('outcome','stale','impact',impact-'soleStatementIds');
  END IF;
  IF p_action='forever' AND p_keep_knowledge IS FALSE THEN
    PERFORM studio.studio_retire_knowledge_statement_ids(p_location,p_app,p_user,
      ARRAY(SELECT jsonb_array_elements_text(impact->'soleStatementIds')::uuid));
  END IF;
  UPDATE studio.studio_knowledge_paste_submissions SET lifecycle_version=lifecycle_version+1,
    detached_at=CASE WHEN p_action='detach' THEN coalesce(detached_at,clock_timestamp())
      WHEN p_action IN ('reattach','forever') THEN NULL ELSE detached_at END,
    binned_at=CASE WHEN p_action='bin' THEN clock_timestamp() WHEN p_action='forever' THEN NULL ELSE binned_at END,
    removed_at=CASE WHEN p_action='forever' THEN clock_timestamp() ELSE NULL END
  WHERE (location_id,id)=(p_location,p_paste);
  PERFORM studio.studio_set_knowledge_paste_work(p_location,p_paste,p_action='reattach');
  IF p_action='forever' THEN PERFORM studio.studio_remove_knowledge_paste_bytes(p_location,p_paste); END IF;
  INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result) VALUES(p_location,p_request,command,result);
  RETURN result;
END $$;

CREATE FUNCTION studio.studio_restore_knowledge_paste(p_location text,p_app text,p_user text,p_id uuid)
RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
DECLARE s studio.studio_knowledge_paste_submissions;
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
  s:=studio.studio_lock_knowledge_paste(p_location,p_id,NULL);
  IF s.id IS NULL OR s.removed_at IS NOT NULL THEN RETURN false; END IF;
  IF s.binned_at IS NULL THEN RETURN true; END IF;
  UPDATE studio.studio_knowledge_paste_submissions SET binned_at=NULL,lifecycle_version=lifecycle_version+1
  WHERE (location_id,id)=(p_location,p_id);
  IF s.detached_at IS NULL THEN PERFORM studio.studio_set_knowledge_paste_work(p_location,p_id,true); END IF;
  RETURN true;
END $$;

CREATE FUNCTION studio.studio_expire_knowledge_paste(p_location text,p_id uuid,p_cutoff timestamptz)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s studio.studio_knowledge_paste_submissions;
BEGIN
  IF p_cutoff IS NULL THEN RETURN false; END IF;
  s:=studio.studio_lock_knowledge_paste(p_location,p_id,NULL);
  IF s.removed_at IS NOT NULL THEN RETURN true; END IF;
  IF s.binned_at IS NULL OR s.binned_at>p_cutoff THEN RETURN false; END IF;
  UPDATE studio.studio_knowledge_paste_submissions SET binned_at=NULL,detached_at=NULL,
    removed_at=clock_timestamp(),lifecycle_version=lifecycle_version+1 WHERE (location_id,id)=(p_location,p_id);
  PERFORM studio.studio_set_knowledge_paste_work(p_location,p_id,false);
  PERFORM studio.studio_remove_knowledge_paste_bytes(p_location,p_id);
  RETURN true;
END $$;

-- Paste expiry is available even when media storage is unconfigured.
CREATE FUNCTION studio.studio_bin_paste_purge_candidates(p_cutoff timestamptz,p_limit integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('kind','knowledge_paste','id',s.id,'locationId',s.location_id)
    ORDER BY s.binned_at,s.id),'[]')
  FROM (SELECT id,location_id,binned_at FROM studio.studio_knowledge_paste_submissions WHERE binned_at<=p_cutoff
    ORDER BY binned_at,id LIMIT greatest(0,least(p_limit,200))) s
$$;

DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_list_bin(text,text,text)'::regprocedure);
  patched:=replace(def,'  RETURN ordinary||coalesce(',$new$  ordinary:=ordinary||coalesce((
    SELECT jsonb_agg(jsonb_build_object('kind','knowledge_paste','id',s.id,'name',studio.studio_knowledge_paste_name(s.id,s.created_at),
      'deletedAt',s.binned_at,'subjectId',s.subject_id,'purgeStarted',false) ORDER BY s.binned_at DESC,s.id)
    FROM studio.studio_knowledge_paste_submissions s WHERE s.location_id=p_location_id AND s.binned_at IS NOT NULL
  ),'[]');
  RETURN ordinary||coalesce($new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing Bin list hook'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_restore_bin_item(text,text,text,text,uuid)'::regprocedure);
  patched:=replace(def,$old$  IF p_kind<>'knowledge_source' THEN$old$,$new$  IF p_kind='knowledge_paste' THEN
    RETURN studio.studio_restore_knowledge_paste(p_location_id,p_actor_app,p_clerk_user_id,p_id);
  END IF;
  IF p_kind<>'knowledge_source' THEN$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing Bin restore hook'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_bin_purge_candidates(timestamptz,integer)'::regprocedure);
  patched:=replace(def,$old$  RETURN ordinary||extra;$old$,$new$  ordinary:=ordinary||extra;
  RETURN ordinary||studio.studio_bin_paste_purge_candidates(p_cutoff,p_limit-jsonb_array_length(ordinary));$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing Bin expiry hook'; END IF;
  EXECUTE patched;
END $migration$;

REVOKE ALL ON FUNCTION studio.studio_guard_knowledge_paste_lifecycle(),studio.studio_knowledge_paste_impact(text,uuid),
  studio.studio_knowledge_paste_name(uuid,timestamptz),studio.studio_lock_knowledge_paste(text,uuid,uuid),
  studio.studio_set_knowledge_paste_work(text,uuid,boolean),studio.studio_remove_knowledge_paste_bytes(text,uuid),
  studio.studio_retire_knowledge_statement_ids(text,text,text,uuid[]),
  studio.studio_restore_knowledge_paste(text,text,text,uuid),
  studio.studio_knowledge_paste_preview(text,text,text,uuid,uuid),
  studio.studio_list_knowledge_pastes(text,text,text,uuid),
  studio.studio_read_knowledge_paste(text,text,text,uuid,uuid,integer),
  studio.studio_change_knowledge_paste(text,text,text,uuid,uuid,text,text,uuid,boolean),
  studio.studio_expire_knowledge_paste(text,uuid,timestamptz),studio.studio_bin_paste_purge_candidates(timestamptz,integer)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_knowledge_paste_preview(text,text,text,uuid,uuid),
  studio.studio_list_knowledge_pastes(text,text,text,uuid),
  studio.studio_read_knowledge_paste(text,text,text,uuid,uuid,integer),
  studio.studio_change_knowledge_paste(text,text,text,uuid,uuid,text,text,uuid,boolean),
  studio.studio_expire_knowledge_paste(text,uuid,timestamptz),studio.studio_bin_paste_purge_candidates(timestamptz,integer)
  TO service_role;

CREATE FUNCTION studio.studio_knowledge_paste_version_active(p_location text,p_version uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT p_version IS NULL OR EXISTS (
    SELECT FROM studio.studio_knowledge_paste_versions v
    JOIN studio.studio_knowledge_paste_submissions s ON (s.location_id,s.id)=(v.location_id,v.submission_id)
    WHERE (v.location_id,v.id)=(p_location,p_version)
      AND s.detached_at IS NULL AND s.binned_at IS NULL AND s.removed_at IS NULL)
$$;
REVOKE ALL ON FUNCTION studio.studio_knowledge_paste_version_active(text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_knowledge_paste_version_active(text,uuid) TO service_role;

DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_prepare_knowledge_paste_claim(studio.studio_devices)'::regprocedure);
  patched:=replace(def,'  WHERE s.location_id = d.location_id AND',$new$  WHERE s.location_id = d.location_id
    AND s.detached_at IS NULL AND s.binned_at IS NULL AND s.removed_at IS NULL AND$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing paste claim state check'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_agent_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
  patched:=replace(def,$old$       IF p_operation='complete' THEN PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||d.location_id,0)); END IF;$old$,
    $new$       IF p_operation='complete' OR tool_mode AND EXISTS (
         SELECT FROM studio.studio_knowledge_paste_runs r WHERE (r.location_id,r.job_id)=(d.location_id,v_job_id)
       ) THEN PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||d.location_id,0)); END IF;$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing companion write lock'; END IF;
  def:=patched;
  patched:=replace(def,$old$       IF j.status='succeeded'$old$,$new$       IF j.payload ? 'pasteSubmissionId' AND NOT
         studio.studio_knowledge_paste_version_active(j.location_id,(j.payload->>'sourceRevisionId')::uuid) THEN
         IF tool_mode THEN RAISE EXCEPTION 'The run lease is no longer active' USING ERRCODE='KA008'; END IF;
         RETURN CASE WHEN p_operation='fail' THEN to_jsonb('lease_lost'::text) ELSE 'false'::jsonb END;
       END IF;
       IF j.status='succeeded'$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing companion lease fence'; END IF;
  def:=patched;
  patched:=replace(def,$old$AND (NOT payload ? 'pasteSubmissionId' OR d.report$old$,$new$AND (NOT payload ? 'pasteSubmissionId' OR
           studio.studio_knowledge_paste_version_active(d.location_id,(payload->>'sourceRevisionId')::uuid) AND d.report$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing companion claim fence'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_member_job_action(text,text,text,uuid,text)'::regprocedure);
  patched:=replace(def,$old$  if p_action = 'retry' and v_job.status = 'failed' then$old$,$new$  if p_action='retry' and v_job.payload ? 'pasteSubmissionId'
    and not studio.studio_knowledge_paste_version_active(p_location_id,(v_job.payload->>'sourceRevisionId')::uuid) then
    raise exception 'Paste original is unavailable' using errcode='22023';
  end if;
  if p_action = 'retry' and v_job.status = 'failed' then$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing manual retry fence'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_pending_quotes(text,text,text,uuid,jsonb)'::regprocedure);
  patched:=replace(def,$old$      WHERE unit.location_id=p_location$old$,$new$      WHERE p.binned_at IS NULL AND p.detached_at IS NULL AND p.removed_at IS NULL
        AND unit.location_id=p_location$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing pending paste quote fence'; END IF;
  EXECUTE patched;
END $migration$;
