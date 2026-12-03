CREATE FUNCTION studio.studio_valid_reading_levels(p_levels jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
BEGIN
 IF jsonb_typeof(p_levels) IS DISTINCT FROM 'object' OR p_levels-ARRAY['headline','bullets']<>'{}'
  OR jsonb_typeof(p_levels->'headline') IS DISTINCT FROM 'string'
  OR char_length(btrim(p_levels->>'headline')) NOT BETWEEN 1 AND 100 OR p_levels->>'headline' ~ '[\r\n]'
  OR jsonb_typeof(p_levels->'bullets') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
 RETURN jsonb_array_length(p_levels->'bullets') BETWEEN 3 AND 6
  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_levels->'bullets') b
   WHERE jsonb_typeof(b)<>'string' OR char_length(btrim(b#>>'{}')) NOT BETWEEN 1 AND 1200 OR b#>>'{}' ~ '[\r\n]');
END $$;

CREATE TABLE studio.studio_knowledge_reading_levels (
 location_id text NOT NULL REFERENCES public."Location"(id) ON DELETE CASCADE,
 target_kind text NOT NULL CHECK(target_kind IN ('takeaway','topic')),
 target_id uuid NOT NULL,
 levels jsonb CHECK(levels IS NULL OR studio.studio_valid_reading_levels(levels)),
 state text NOT NULL CHECK(state IN ('current','derive','full','skipped','review')),
 job_id uuid REFERENCES studio.studio_jobs(id) ON DELETE SET NULL,
 actor text,
 app text CHECK(app IN ('estio','substo')),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(location_id,target_kind,target_id)
);
ALTER TABLE studio.studio_knowledge_reading_levels ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON studio.studio_knowledge_reading_levels TO service_role;
CREATE INDEX studio_knowledge_reading_levels_due ON studio.studio_knowledge_reading_levels(updated_at)
 WHERE state='derive' AND job_id IS NULL;

-- Only changed authoritative text schedules regeneration. Legacy rows enter through an explicit backfill.
CREATE FUNCTION studio.studio_track_reading_level_source()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
DECLARE target uuid; kind text; write_state text:='derive';
BEGIN
 IF TG_TABLE_NAME='studio_knowledge_insights' THEN
   kind:='takeaway';
   target:=NEW.id;
   IF NEW.status<>'approved' OR NEW.topic_id IS NULL OR NEW.superseded_by IS NOT NULL THEN RETURN NEW; END IF;
   IF TG_OP='UPDATE' THEN
     IF NEW.statement IS NOT DISTINCT FROM OLD.statement AND OLD.status='approved' THEN RETURN NEW; END IF;
   ELSIF NEW.payload->>'origin' IS DISTINCT FROM 'knowledge_base' THEN RETURN NEW;
   END IF;
 ELSE
   kind:='topic';
   target:=NEW.topic_id;
   IF NEW.model IS DISTINCT FROM ':owner-pinned' THEN
     IF TG_OP='UPDATE' AND NEW.brief IS DISTINCT FROM OLD.brief THEN
       DELETE FROM studio.studio_knowledge_reading_levels WHERE location_id=NEW.location_id AND target_kind=kind AND target_id=target;
     END IF;
     RETURN NEW;
   END IF;
   IF TG_OP='UPDATE' AND NEW.brief IS NOT DISTINCT FROM OLD.brief THEN
     IF (NEW.headline,NEW.summary) IS NOT DISTINCT FROM (OLD.headline,OLD.summary) THEN RETURN NEW; END IF;
     write_state:='full';
   END IF;
 END IF;
 INSERT INTO studio.studio_knowledge_reading_levels(location_id,target_kind,target_id,state)
 VALUES(NEW.location_id,kind,target,write_state)
 ON CONFLICT(location_id,target_kind,target_id) DO UPDATE SET
   state=excluded.state,job_id=NULL,updated_at=clock_timestamp(),
   levels=CASE WHEN write_state='full' AND kind='topic' THEN NULL ELSE studio.studio_knowledge_reading_levels.levels END,
   actor=NULL,app=NULL;
 RETURN NEW;
END $$;
CREATE TRIGGER studio_track_takeaway_reading_levels AFTER INSERT OR UPDATE OF statement,status
 ON studio.studio_knowledge_insights FOR EACH ROW EXECUTE FUNCTION studio.studio_track_reading_level_source();
CREATE TRIGGER studio_track_brief_reading_levels AFTER INSERT OR UPDATE OF brief,headline,summary
 ON studio.studio_knowledge_briefs FOR EACH ROW EXECUTE FUNCTION studio.studio_track_reading_level_source();

-- Check a topic's whole branch when deciding whether its overview needs an update.
CREATE FUNCTION studio.studio_reading_level_context(p_location text,p_topic uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 WITH RECURSIVE tree(id) AS (
   SELECT p_topic UNION ALL SELECT t.id FROM studio.studio_knowledge_topics t JOIN tree b ON t.parent_id=b.id
     WHERE t.location_id=p_location
 ), facts AS (
   SELECT i.id,i.statement FROM studio.studio_knowledge_insights i JOIN tree t ON t.id=i.topic_id
   WHERE i.location_id=p_location AND i.status='approved' AND i.superseded_by IS NULL
 ), overview AS (
   SELECT jsonb_build_object('name',t.payload->>'name','headline',coalesce(l.levels->'headline',to_jsonb(b.headline)),
     'bullets',l.levels->'bullets','summary',left(b.summary,600),'brief',left(b.brief,1600)) AS body
   FROM studio.studio_knowledge_topics t
   LEFT JOIN studio.studio_knowledge_briefs b ON b.location_id=t.location_id AND b.topic_id=t.id
   LEFT JOIN studio.studio_knowledge_reading_levels l ON l.location_id=t.location_id AND l.target_kind='topic' AND l.target_id=t.id
   WHERE t.location_id=p_location AND t.id=p_topic
 )
 SELECT jsonb_build_object('overview',(SELECT body FROM overview),
   'facts',coalesce((SELECT jsonb_agg(left(statement,750) ORDER BY id) FROM (SELECT * FROM facts ORDER BY id LIMIT 14) f),'[]'),
   'fingerprint',md5(coalesce((SELECT body::text FROM overview),'')
     ||coalesce((SELECT string_agg(id::text||md5(statement),'' ORDER BY id) FROM facts),'')));
$$;

CREATE FUNCTION studio.studio_reading_levels_auto(p_location text,p_subject uuid,p_takeaway uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce((SELECT payload#>>'{subject,outlineAutoApply}'='true' FROM studio.studio_knowledge_topics
   WHERE location_id=p_location AND id=p_subject),false)
 OR EXISTS (
   SELECT 1 FROM studio.studio_knowledge_updates u
   JOIN studio.studio_knowledge_insights i ON i.location_id=u.location_id AND i.payload->>'update_id'=u.id::text
   WHERE u.location_id=p_location AND i.id=p_takeaway AND u.status='auto_applied'
 )
 OR EXISTS (
   SELECT 1 FROM studio.studio_knowledge_insights i JOIN studio.studio_knowledge_evidence e
     ON e.location_id=i.location_id AND e.insight_id=i.id
   JOIN studio.studio_knowledge_watches w ON w.location_id=e.location_id AND w.subject_id=p_subject
     AND w.id::text=coalesce(e.payload->>'watchId',e.payload->>'watch_id')
   WHERE i.location_id=p_location AND i.id=p_takeaway AND w.enabled AND w.trust_auto_apply
 );
$$;

-- Current Location subscription order for operator backfills and deferred runs.
CREATE FUNCTION studio.studio_reading_level_route(p_location text)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object('candidates',coalesce(jsonb_agg(jsonb_build_object('kind',kind) ORDER BY ord),'[]'))
 FROM unnest(studio.studio_location_ai_chain(p_location)) WITH ORDINALITY c(kind,ord)
 WHERE kind IN ('device_codex','device_claude');
$$;

CREATE FUNCTION studio.studio_queue_reading_levels(
 p_location text,p_app text,p_user text,p_request uuid,p_kind text,p_target uuid,p_route jsonb,p_backfill boolean DEFAULT false
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE l studio.studio_knowledge_reading_levels%rowtype; j uuid; review_id uuid; route jsonb;
 source_text text; topic uuid; parent uuid; subject uuid; snap jsonb; command jsonb; result jsonb;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
 IF p_kind IS NULL OR p_kind NOT IN ('takeaway','topic') OR p_target IS NULL OR p_request IS NULL THEN
   RAISE EXCEPTION 'Invalid reading level target' USING ERRCODE='22023';
 END IF;
 command:=jsonb_build_object('action','queueReadingLevels','actor',p_user,'app',p_app,'kind',p_kind,'target',p_target,'backfill',p_backfill);
 result:=studio.studio_knowledge_request_replay(p_location,p_request,command);
 IF result IS NOT NULL THEN RETURN result; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0));
 IF p_kind='takeaway' THEN
   SELECT i.statement,i.topic_id,t.subject_id,
     CASE WHEN t.parent_id=t.subject_id THEN t.id ELSE t.parent_id END
   INTO source_text,topic,subject,parent
   FROM studio.studio_knowledge_insights i JOIN studio.studio_knowledge_topics t ON t.location_id=i.location_id AND t.id=i.topic_id
   WHERE i.location_id=p_location AND i.id=p_target AND i.status='approved' AND i.superseded_by IS NULL FOR SHARE OF i;
 ELSE
   SELECT b.brief,t.id,t.subject_id,t.parent_id INTO source_text,topic,subject,parent
   FROM studio.studio_knowledge_topics t LEFT JOIN studio.studio_knowledge_briefs b ON b.location_id=t.location_id AND b.topic_id=t.id
   WHERE t.location_id=p_location AND t.id=p_target;
 END IF;
 IF topic IS NULL OR coalesce(source_text,'')='' THEN RAISE EXCEPTION 'Full text unavailable' USING ERRCODE='P0002'; END IF;
 SELECT * INTO l FROM studio.studio_knowledge_reading_levels
   WHERE location_id=p_location AND target_kind=p_kind AND target_id=p_target FOR UPDATE;
 IF p_backfill AND (p_kind<>'takeaway' OR l.state IS NOT NULL AND l.state NOT IN ('derive','current')) THEN
   RAISE EXCEPTION 'Backfill is only for missing takeaway levels' USING ERRCODE='22023';
 END IF;
 IF l.state='current' AND l.levels IS NOT NULL THEN RETURN jsonb_build_object('outcome','current'); END IF;
 IF l.state='review' THEN RETURN jsonb_build_object('outcome','review'); END IF;
 IF l.job_id IS NOT NULL AND EXISTS (SELECT 1 FROM studio.studio_jobs WHERE id=l.job_id AND status IN ('queued','running')) THEN
   RETURN jsonb_build_object('outcome','queued','jobId',l.job_id);
 END IF;
 route:=coalesce(p_route,studio.studio_reading_level_route(p_location));
 IF NOT coalesce(studio.studio_valid_text_route(route),false) OR EXISTS (
   SELECT 1 FROM jsonb_array_elements(route->'candidates') c WHERE c->>'kind' NOT IN ('device_codex','device_claude')
 ) THEN RETURN jsonb_build_object('outcome','route_unavailable'); END IF;
 snap:=jsonb_build_object('mode','knowledge_reading_levels','targetKind',p_kind,'targetId',p_target,
   'subjectId',subject,'parentId',parent,'backfill',p_backfill,'direction',CASE WHEN l.state='full' THEN 'full' ELSE 'derive' END,
   'text',source_text,'levels',l.levels,'parent',
   CASE WHEN parent IS NOT NULL AND l.state IS DISTINCT FROM 'full' THEN studio.studio_reading_level_context(p_location,parent) END);
 -- Keep the complete authoritative text. Omit bounded overview excerpts where necessary.
 IF octet_length(snap::text)>56000 THEN snap:=jsonb_set(snap,'{parent,facts}','[]',false); END IF;
 IF octet_length(snap::text)>56000 THEN snap:=jsonb_set(snap,'{parent,overview,brief}','null',false); END IF;
 IF octet_length(snap::text)>56000 THEN RAISE EXCEPTION 'Reading level input exceeds the Mac text limit' USING ERRCODE='22023'; END IF;
 BEGIN
   INSERT INTO studio.studio_jobs(location_id,kind,idempotency_key,payload,created_by_clerk_user_id,max_attempts)
   VALUES(p_location,'studio.text_run','knowledge-levels:'||p_request,jsonb_build_object(
     'promptVersion','studio.knowledge-reading-levels.v1','snapshot',snap),p_user,1) RETURNING id INTO j;
   INSERT INTO studio.studio_idea_reviews(location_id,request_id,created_by_clerk_user_id,actor_app,
     request,snapshot,prompt_version,job_id,workflow)
   VALUES(p_location,p_request,p_user,p_app,'{}',snap,'studio.knowledge-reading-levels.v1',j,'brand_profile') RETURNING id INTO review_id;
   UPDATE studio.studio_jobs SET payload=payload||jsonb_build_object('reviewId',review_id) WHERE id=j;
   IF studio.studio_admit_text_route(p_location,p_app,p_user,review_id,'{}',route,NULL) ? 'rejected' THEN
     RAISE EXCEPTION 'Mac subscription unavailable' USING ERRCODE='P2020';
   END IF;
   INSERT INTO studio.studio_job_events(job_id,location_id,attempt,event) VALUES(j,p_location,0,'queued');
   INSERT INTO studio.studio_knowledge_reading_levels(location_id,target_kind,target_id,state,job_id,actor,app)
   VALUES(p_location,p_kind,p_target,'derive',j,p_user,p_app)
   ON CONFLICT(location_id,target_kind,target_id) DO UPDATE SET job_id=j,actor=p_user,app=p_app,
     state=CASE WHEN l.state='full' THEN 'full' ELSE 'derive' END,updated_at=clock_timestamp();
 EXCEPTION WHEN SQLSTATE 'P2020' THEN
   RETURN jsonb_build_object('outcome','route_unavailable');
 END;
 result:=jsonb_build_object('outcome','queued','jobId',j);
 INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result) VALUES(p_location,p_request,command,result);
 RETURN result;
END $$;

ALTER FUNCTION studio.studio_pick_text_device(text,text,text,text,jsonb,jsonb,text,uuid)
 RENAME TO studio_pick_text_device_before_reading_levels;
CREATE FUNCTION studio.studio_pick_text_device(p_location text,p_app text,p_user text,p_workflow text,p_command jsonb,p_snapshot jsonb,p_provider text,p_device uuid)
RETURNS studio.studio_devices LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d studio.studio_devices;
BEGIN
 d:=studio.studio_pick_text_device_before_reading_levels(p_location,p_app,p_user,p_workflow,p_command,p_snapshot,p_provider,p_device);
 IF p_snapshot->>'mode'='knowledge_reading_levels' AND d.report->>'knowledgeReadingLevelsVersion' IS DISTINCT FROM '1' THEN RETURN NULL; END IF;
 RETURN d;
END $$;

CREATE FUNCTION studio.studio_validate_reading_level_result(p_result jsonb,p_snapshot jsonb)
RETURNS void LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
BEGIN
 IF jsonb_typeof(p_result) IS DISTINCT FROM 'object' OR octet_length(p_result::text)>20000
   OR p_result-ARRAY['levels','parent','fullText']<>'{}'
   OR NOT (p_result ?& ARRAY['levels','parent','fullText']) THEN
   RAISE EXCEPTION 'Invalid reading level result' USING ERRCODE='22023';
 END IF;
 IF p_snapshot->>'direction'='full' THEN
   IF p_result->'levels'<>'null' OR p_result->'parent'<>'null'
     OR jsonb_typeof(p_result->'fullText') IS DISTINCT FROM 'string'
     OR char_length(btrim(p_result->>'fullText')) NOT BETWEEN 1 AND (CASE WHEN p_snapshot->>'targetKind'='topic' THEN 12500 ELSE 4000 END) THEN
     RAISE EXCEPTION 'Invalid full text proposal' USING ERRCODE='22023';
   END IF;
 ELSIF NOT studio.studio_valid_reading_levels(p_result->'levels') OR p_result->'fullText'<>'null'
   OR (p_result->'parent'<>'null' AND (p_snapshot->>'parentId' IS NULL OR NOT studio.studio_valid_reading_levels(p_result->'parent'))) THEN
   RAISE EXCEPTION 'Invalid headline or bullets proposal' USING ERRCODE='22023';
 END IF;
END $$;

ALTER FUNCTION studio.studio_validate_text_run_result(text,jsonb,jsonb) RENAME TO studio_validate_text_before_reading_levels;
CREATE FUNCTION studio.studio_validate_text_run_result(p_workflow text,p_result jsonb,snapshot jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_workflow='brand_profile' AND snapshot->>'mode'='knowledge_reading_levels' THEN
   PERFORM studio.studio_validate_reading_level_result(p_result,snapshot);
 ELSE
   PERFORM studio.studio_validate_text_before_reading_levels(p_workflow,p_result,snapshot);
 END IF;
END $$;

CREATE FUNCTION studio.studio_apply_reading_level_output(p_location text,p_app text,p_user text,p_request uuid,p_snapshot jsonb,p_output jsonb)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE kind text:=p_snapshot->>'targetKind'; target uuid:=(p_snapshot->>'targetId')::uuid;
 parent uuid:=(p_snapshot->>'parentId')::uuid; previous text;
BEGIN
 PERFORM studio.studio_validate_reading_level_result(p_output,p_snapshot);
 IF p_snapshot->>'direction'='full' THEN
   IF kind='takeaway' THEN
     UPDATE studio.studio_knowledge_insights SET statement=btrim(p_output->>'fullText'),version=version+1
     WHERE location_id=p_location AND id=target AND status='approved' AND superseded_by IS NULL RETURNING statement INTO previous;
     IF NOT FOUND THEN RAISE EXCEPTION 'Takeaway changed' USING ERRCODE='40001'; END IF;
     PERFORM studio.studio_knowledge_update_audit(p_location,p_app,p_user,p_request,NULL,target,'edit_full_text','approved',
       jsonb_build_object('previousStatement',p_snapshot->>'text','source','reading_levels'));
     PERFORM studio.studio_mark_knowledge_briefs_stale(p_location,ARRAY[
       (SELECT topic_id FROM studio.studio_knowledge_insights WHERE location_id=p_location AND id=target)]);
   ELSE
     UPDATE studio.studio_knowledge_briefs SET brief=btrim(p_output->>'fullText'),version=version+1,updated_at=clock_timestamp()
     WHERE location_id=p_location AND topic_id=target;
     IF NOT FOUND THEN RAISE EXCEPTION 'Topic brief changed' USING ERRCODE='40001'; END IF;
   END IF;
   INSERT INTO studio.studio_knowledge_reading_levels(location_id,target_kind,target_id,state,actor,app)
   VALUES(p_location,kind,target,'derive',p_user,p_app)
   ON CONFLICT(location_id,target_kind,target_id) DO UPDATE SET state='derive',job_id=NULL,actor=p_user,app=p_app,updated_at=clock_timestamp();
 ELSE
   -- Another edit can change the parent while this proposal is open. Keep that newer overview.
   IF parent IS NOT NULL AND jsonb_typeof(p_output->'parent')='object' AND
     studio.studio_reading_level_context(p_location,parent)->>'fingerprint'=p_snapshot#>>'{parent,fingerprint}' THEN
     INSERT INTO studio.studio_knowledge_reading_levels(location_id,target_kind,target_id,levels,state)
     VALUES(p_location,'topic',parent,p_output->'parent','current')
     ON CONFLICT(location_id,target_kind,target_id) DO UPDATE SET levels=excluded.levels,state='current',job_id=NULL,updated_at=clock_timestamp()
       WHERE studio.studio_knowledge_reading_levels.state='current';
   END IF;
   UPDATE studio.studio_knowledge_reading_levels SET levels=p_output->'levels',state='current',job_id=NULL,updated_at=clock_timestamp()
   WHERE location_id=p_location AND target_kind=kind AND target_id=target;
   IF kind='takeaway' THEN
     PERFORM studio.studio_knowledge_update_audit(p_location,p_app,p_user,p_request,NULL,target,'reading_levels','approved',p_output);
   END IF;
 END IF;
END $$;

ALTER FUNCTION studio.studio_complete_job(uuid,text,uuid,jsonb) RENAME TO studio_complete_job_before_reading_levels;
CREATE FUNCTION studio.studio_complete_job(p_job_id uuid,p_worker_id text,p_lease_token uuid,p_result jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j studio.studio_jobs%rowtype; l studio.studio_knowledge_reading_levels%rowtype; snap jsonb; applied boolean:=false;
BEGIN
 SELECT * INTO j FROM studio.studio_jobs WHERE id=p_job_id AND status='running'
  AND lease_owner=p_worker_id AND lease_token=p_lease_token AND lease_expires_at>clock_timestamp()
  AND kind='studio.text_run' AND payload->>'promptVersion'='studio.knowledge-reading-levels.v1' FOR UPDATE;
 IF NOT FOUND THEN RETURN studio.studio_complete_job_before_reading_levels(p_job_id,p_worker_id,p_lease_token,p_result); END IF;
 snap:=j.payload->'snapshot';
 PERFORM studio.studio_validate_reading_level_result(p_result->'output',snap);
 IF NOT studio.studio_complete_job_before_reading_levels(p_job_id,p_worker_id,p_lease_token,p_result) THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||j.location_id,0));
 SELECT * INTO l FROM studio.studio_knowledge_reading_levels WHERE location_id=j.location_id AND job_id=j.id FOR UPDATE;
 IF NOT FOUND THEN RETURN true; END IF;
 IF l.target_kind='takeaway' AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_insights i
   WHERE i.location_id=j.location_id AND i.id=l.target_id AND i.status='approved' AND i.superseded_by IS NULL AND i.statement=snap->>'text') THEN RETURN true; END IF;
 IF l.target_kind='topic' AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_briefs b
   WHERE b.location_id=j.location_id AND b.topic_id=l.target_id AND b.brief=snap->>'text') THEN RETURN true; END IF;
 IF snap->>'direction'='derive' AND (snap->>'backfill'='true' OR studio.studio_reading_levels_auto(j.location_id,
     (snap->>'subjectId')::uuid,CASE WHEN l.target_kind='takeaway' THEN l.target_id END)) THEN
   BEGIN
     PERFORM studio.studio_lock_knowledge_actor(j.location_id,l.app,l.actor,true);
     PERFORM studio.studio_apply_reading_level_output(j.location_id,l.app,l.actor,j.id,snap,p_result->'output');
     applied:=true;
   EXCEPTION WHEN insufficient_privilege THEN
     applied:=false;
   END;
 END IF;
 IF NOT applied THEN UPDATE studio.studio_knowledge_reading_levels SET state='review',updated_at=clock_timestamp()
   WHERE location_id=j.location_id AND job_id=j.id; END IF;
 RETURN true;
END $$;

CREATE FUNCTION studio.studio_change_reading_levels(
 p_location text,p_app text,p_user text,p_request uuid,p_kind text,p_target uuid,p_action text,p_input jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE l studio.studio_knowledge_reading_levels%rowtype; i studio.studio_knowledge_insights%rowtype;
 j studio.studio_jobs%rowtype; b studio.studio_knowledge_briefs%rowtype; command jsonb; result jsonb; output jsonb; snap jsonb; old_text text;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
 IF p_kind IS NULL OR p_kind NOT IN ('takeaway','topic') OR p_target IS NULL OR
   p_action IS NULL OR p_action NOT IN ('editText','editLevels','accept','skip','policy') OR
   jsonb_typeof(p_input) IS DISTINCT FROM 'object' OR octet_length(p_input::text)>22000 THEN
   RAISE EXCEPTION 'Invalid reading level command' USING ERRCODE='22023';
 END IF;
 command:=jsonb_build_object('action',p_action,'actor',p_user,'app',p_app,'kind',p_kind,'target',p_target,'input',p_input);
 result:=studio.studio_knowledge_request_replay(p_location,p_request,command);
 IF result IS NOT NULL THEN RETURN result; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0));
 IF p_action='policy' THEN
   IF p_kind<>'topic' OR jsonb_typeof(p_input->'autoApply') IS DISTINCT FROM 'boolean' THEN
     RAISE EXCEPTION 'Invalid reading level review policy' USING ERRCODE='22023';
   END IF;
   UPDATE studio.studio_knowledge_topics SET payload=jsonb_set(payload,'{subject,outlineAutoApply}',p_input->'autoApply')
   WHERE location_id=p_location AND id=p_target AND subject_id=id AND jsonb_typeof(payload->'subject')='object';
   IF NOT FOUND THEN RAISE EXCEPTION 'Subject unavailable' USING ERRCODE='P0002'; END IF;
 ELSE
   IF p_kind='takeaway' THEN
     SELECT * INTO i FROM studio.studio_knowledge_insights WHERE location_id=p_location AND id=p_target
       AND status='approved' AND superseded_by IS NULL AND topic_id IS NOT NULL FOR UPDATE;
     IF NOT FOUND THEN RAISE EXCEPTION 'Approved takeaway unavailable' USING ERRCODE='P0002'; END IF;
     old_text:=i.statement;
   ELSE
     SELECT * INTO b FROM studio.studio_knowledge_briefs WHERE location_id=p_location AND topic_id=p_target FOR UPDATE;
     old_text:=b.brief;
   END IF;
   SELECT * INTO l FROM studio.studio_knowledge_reading_levels WHERE location_id=p_location AND target_kind=p_kind AND target_id=p_target FOR UPDATE;
   IF p_action IN ('accept','skip') THEN
     IF l.state IS DISTINCT FROM 'review' OR l.job_id::text IS DISTINCT FROM p_input->>'jobId' THEN
       RAISE EXCEPTION 'Reading level proposal changed. Reload and review it again.' USING ERRCODE='40001';
     END IF;
     SELECT * INTO j FROM studio.studio_jobs WHERE location_id=p_location AND id=l.job_id AND status='succeeded';
     snap:=j.payload->'snapshot';
     IF NOT FOUND OR old_text IS DISTINCT FROM snap->>'text' THEN
       RAISE EXCEPTION 'Full text changed. Generate a new proposal.' USING ERRCODE='40001';
     END IF;
     IF p_action='skip' THEN
       UPDATE studio.studio_knowledge_reading_levels
       SET state=CASE WHEN snap->>'direction'='full' THEN 'full' ELSE 'skipped' END,
         job_id=NULL,updated_at=clock_timestamp()
       WHERE location_id=p_location AND target_kind=p_kind AND target_id=p_target;
     ELSE
       output:=coalesce(p_input->'output',j.result->'output');
       PERFORM studio.studio_apply_reading_level_output(p_location,p_app,p_user,p_request,snap,output);
     END IF;
   ELSE
     IF (CASE WHEN p_kind='takeaway' THEN i.version ELSE b.version END)::text IS DISTINCT FROM p_input->>'version'
       OR l.updated_at IS DISTINCT FROM (p_input->>'revision')::timestamptz THEN
       RAISE EXCEPTION 'Knowledge changed. Reload before editing.' USING ERRCODE='40001';
     END IF;
     IF p_action='editText' THEN
       IF p_kind<>'takeaway' OR jsonb_typeof(p_input->'text') IS DISTINCT FROM 'string'
         OR char_length(btrim(p_input->>'text')) NOT BETWEEN 1 AND 4000 OR btrim(p_input->>'text')=old_text THEN
         RAISE EXCEPTION 'Enter changed full text for the takeaway' USING ERRCODE='22023';
       END IF;
       PERFORM studio.studio_apply_reading_level_output(p_location,p_app,p_user,p_request,
         jsonb_build_object('targetKind',p_kind,'targetId',p_target,'direction','full','text',old_text),
         jsonb_build_object('levels',NULL,'parent',NULL,'fullText',p_input->>'text'));
     ELSE
       IF NOT studio.studio_valid_reading_levels(p_input->'levels') THEN
         RAISE EXCEPTION 'Enter a headline and three to six bullets' USING ERRCODE='22023';
       END IF;
       INSERT INTO studio.studio_knowledge_reading_levels(location_id,target_kind,target_id,levels,state,actor,app)
       VALUES(p_location,p_kind,p_target,p_input->'levels','full',p_user,p_app)
       ON CONFLICT(location_id,target_kind,target_id) DO UPDATE SET levels=excluded.levels,state='full',
         job_id=NULL,updated_at=clock_timestamp(),actor=p_user,app=p_app;
       IF p_kind='takeaway' THEN
         PERFORM studio.studio_knowledge_update_audit(p_location,p_app,p_user,p_request,NULL,p_target,'edit_reading_levels','approved',p_input->'levels');
       END IF;
     END IF;
   END IF;
 END IF;
 result:=jsonb_build_object('outcome','saved');
 INSERT INTO studio.studio_knowledge_commands(location_id,request_id,insight_id,request,result)
 VALUES(p_location,p_request,CASE WHEN p_kind='takeaway' THEN p_target END,command,result);
 RETURN result;
END $$;

ALTER FUNCTION studio.studio_edit_knowledge_brief(text,text,text,uuid,uuid,jsonb) RENAME TO studio_edit_brief_before_reading_levels;
CREATE FUNCTION studio.studio_edit_knowledge_brief(p_location text,p_app text,p_user text,p_request uuid,p_topic uuid,p_layers jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
 result:=studio.studio_edit_brief_before_reading_levels(p_location,p_app,p_user,p_request,p_topic,p_layers);
 IF p_layers IS NOT NULL THEN
   UPDATE studio.studio_knowledge_reading_levels SET actor=p_user,app=p_app
   WHERE location_id=p_location AND target_kind='topic' AND target_id=p_topic AND actor IS NULL AND state='derive';
 END IF;
 RETURN result;
END $$;

-- Existing owner/AI update applications write their reviewer in the same transaction as the replacement.
CREATE FUNCTION studio.studio_due_reading_levels()
RETURNS TABLE(location_id text,target_kind text,target_id uuid,actor text,app text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT l.location_id,l.target_kind,l.target_id,coalesce(l.actor,r.actor),coalesce(l.app,r.app)
 FROM studio.studio_knowledge_reading_levels l
 LEFT JOIN LATERAL (
   SELECT a.payload->>'actor_clerk_user_id' AS actor,a.payload->>'actor_app' AS app
   FROM studio.studio_knowledge_reviews a JOIN studio.studio_knowledge_insights i
     ON i.location_id=a.location_id AND i.id=a.insight_id AND i.status='approved' AND i.superseded_by IS NULL
   WHERE l.target_kind='takeaway' AND l.actor IS NULL AND a.location_id=l.location_id AND a.insight_id=l.target_id
     AND a.payload->>'actor_clerk_user_id' IS NOT NULL AND a.payload->>'actor_app' IN ('estio','substo')
   ORDER BY a.payload->>'at' DESC,a.id LIMIT 1
 ) r ON true
 WHERE l.state='derive' AND l.job_id IS NULL AND coalesce(l.actor,r.actor) IS NOT NULL
 ORDER BY l.updated_at,l.target_id LIMIT 24;
$$;

-- Re-attribute in place so links, evidence, approval history and IDs survive.
CREATE FUNCTION studio.studio_confirm_learn_owner_takeaway(
 p_location text,p_app text,p_user text,p_request uuid,p_subject uuid,p_topic uuid,p_takeaway uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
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
     SELECT 1 FROM studio.studio_knowledge_evidence e JOIN studio.studio_knowledge_sources s ON s.location_id=e.location_id AND s.id=e.source_id
     WHERE e.location_id=p_location AND e.insight_id=i.id AND e.authority='internal' AND s.payload->>'title'='Owner answer'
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
END $$;

-- These are versioned studio.text_run jobs. The existing generic job limits remain in force alongside these narrower limits.
ALTER TABLE studio.studio_jobs ADD CONSTRAINT studio_jobs_reading_level_bounds CHECK (
 NOT (kind='studio.text_run' AND coalesce(payload->>'promptVersion','')='studio.knowledge-reading-levels.v1')
 OR (octet_length(payload::text)<=57500 AND (result IS NULL OR octet_length(result::text)<=22000))
);

REVOKE ALL ON FUNCTION
 studio.studio_valid_reading_levels(jsonb),
 studio.studio_track_reading_level_source(),
 studio.studio_reading_level_context(text,uuid),
 studio.studio_reading_levels_auto(text,uuid,uuid),
 studio.studio_reading_level_route(text),
 studio.studio_validate_reading_level_result(jsonb,jsonb),
 studio.studio_apply_reading_level_output(text,text,text,uuid,jsonb,jsonb),
 studio.studio_pick_text_device_before_reading_levels(text,text,text,text,jsonb,jsonb,text,uuid),
 studio.studio_validate_text_before_reading_levels(text,jsonb,jsonb),
 studio.studio_complete_job_before_reading_levels(uuid,text,uuid,jsonb),
 studio.studio_edit_brief_before_reading_levels(text,text,text,uuid,uuid,jsonb)
 FROM PUBLIC,service_role;

REVOKE ALL ON FUNCTION
 studio.studio_pick_text_device(text,text,text,text,jsonb,jsonb,text,uuid),
 studio.studio_validate_text_run_result(text,jsonb,jsonb),
 studio.studio_complete_job(uuid,text,uuid,jsonb),
 studio.studio_edit_knowledge_brief(text,text,text,uuid,uuid,jsonb),
 studio.studio_queue_reading_levels(text,text,text,uuid,text,uuid,jsonb,boolean),
 studio.studio_change_reading_levels(text,text,text,uuid,text,uuid,text,jsonb),
 studio.studio_due_reading_levels(),
 studio.studio_confirm_learn_owner_takeaway(text,text,text,uuid,uuid,uuid,uuid)
 FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
 studio.studio_pick_text_device(text,text,text,text,jsonb,jsonb,text,uuid),
 studio.studio_validate_text_run_result(text,jsonb,jsonb),
 studio.studio_complete_job(uuid,text,uuid,jsonb),
 studio.studio_edit_knowledge_brief(text,text,text,uuid,uuid,jsonb),
 studio.studio_queue_reading_levels(text,text,text,uuid,text,uuid,jsonb,boolean),
 studio.studio_change_reading_levels(text,text,text,uuid,text,uuid,text,jsonb),
 studio.studio_due_reading_levels(),
 studio.studio_confirm_learn_owner_takeaway(text,text,text,uuid,uuid,uuid,uuid)
 TO service_role;
