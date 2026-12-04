-- Reading levels must be clean text. Citation markers stay in the full text and levels never change certainty.
CREATE FUNCTION studio.studio_strip_citation_tokens(p_text text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT btrim(regexp_replace(regexp_replace(p_text,'[[:space:]]*\[[a-zA-Z]{1,3}:[0-9a-fA-F-]{8,40}\]','','g'),'[[:space:]]+([.,;:])','\1','g'));
$$;

CREATE FUNCTION studio.studio_same_level_text(p_current text,p_snapshot text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT p_current IS NOT DISTINCT FROM p_snapshot OR studio.studio_strip_citation_tokens(p_current) IS NOT DISTINCT FROM p_snapshot;
$$;

CREATE OR REPLACE FUNCTION studio.studio_valid_reading_levels(p_levels jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
BEGIN
 IF jsonb_typeof(p_levels) IS DISTINCT FROM 'object' OR p_levels-ARRAY['headline','bullets']<>'{}'
  OR jsonb_typeof(p_levels->'headline') IS DISTINCT FROM 'string'
  OR char_length(btrim(p_levels->>'headline')) NOT BETWEEN 1 AND 100 OR p_levels->>'headline' ~ '[\r\n]'
  OR jsonb_typeof(p_levels->'bullets') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
 IF p_levels::text ~ '\[[a-zA-Z]{1,3}:[0-9a-fA-F-]{8,40}\]' THEN RETURN false; END IF;
 RETURN jsonb_array_length(p_levels->'bullets') BETWEEN 3 AND 6
  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_levels->'bullets') b
   WHERE jsonb_typeof(b)<>'string' OR char_length(btrim(b#>>'{}')) NOT BETWEEN 1 AND 1200 OR b#>>'{}' ~ '[\r\n]');
END $$;

-- Mirrors readingLevelFidelityIssues in lib/studio/knowledge-reading-levels-policy.ts.
CREATE FUNCTION studio.studio_reading_levels_faithful(p_levels jsonb,p_source text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE src text:=studio.studio_strip_citation_tokens(coalesce(p_source,'')); line text; phrase text;
 word text:='\m(planned|proposed|draft|tentative|unconfirmed|unverified|speculative|upcoming)\M';
BEGIN
 IF p_levels->>'headline' ~* word AND EXISTS (
   SELECT 1 FROM regexp_split_to_table(src,'[.!?;\n]+') s WHERE btrim(s)<>'' AND s !~* word
 ) THEN RETURN false; END IF;
 FOR line IN SELECT p_levels->>'headline' UNION ALL SELECT b#>>'{}' FROM jsonb_array_elements(p_levels->'bullets') b LOOP
   phrase:=lower(regexp_replace(substring(line from '(?i)\m(?:is|are)[[:space:]]+(?:planned|proposed|draft|tentative|unconfirmed)\M'),'[[:space:]]+',' ','g'));
   IF phrase IS NOT NULL AND position(phrase in lower(regexp_replace(src,'[[:space:]]+',' ','g')))=0 THEN RETURN false; END IF;
 END LOOP;
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_validate_reading_level_result(p_result jsonb,p_snapshot jsonb)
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
 ELSIF p_snapshot->>'text' IS NOT NULL AND NOT studio.studio_reading_levels_faithful(p_result->'levels',p_snapshot->>'text') THEN
   RAISE EXCEPTION 'The headline or bullets change what the full text says' USING ERRCODE='22023';
 END IF;
END $$;

ALTER TABLE studio.studio_knowledge_reading_levels ADD COLUMN regenerate boolean NOT NULL DEFAULT false;


CREATE OR REPLACE FUNCTION studio.studio_reading_level_context(p_location text,p_topic uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 WITH RECURSIVE tree(id) AS (
   SELECT p_topic UNION ALL SELECT t.id FROM studio.studio_knowledge_topics t JOIN tree b ON t.parent_id=b.id
     WHERE t.location_id=p_location
 ), facts AS (
   SELECT i.id,i.statement FROM studio.studio_knowledge_insights i JOIN tree t ON t.id=i.topic_id
   WHERE i.location_id=p_location AND i.status='approved' AND i.superseded_by IS NULL
 ), overview AS (
   SELECT jsonb_build_object('name',t.payload->>'name','headline',coalesce(l.levels->'headline',to_jsonb(b.headline)),
     'bullets',l.levels->'bullets','summary',left(studio.studio_strip_citation_tokens(b.summary),600),'brief',left(studio.studio_strip_citation_tokens(b.brief),1600)) AS body
   FROM studio.studio_knowledge_topics t
   LEFT JOIN studio.studio_knowledge_briefs b ON b.location_id=t.location_id AND b.topic_id=t.id
   LEFT JOIN studio.studio_knowledge_reading_levels l ON l.location_id=t.location_id AND l.target_kind='topic' AND l.target_id=t.id
   WHERE t.location_id=p_location AND t.id=p_topic
 )
 SELECT jsonb_build_object('overview',(SELECT body FROM overview),
   'facts',coalesce((SELECT jsonb_agg(left(studio.studio_strip_citation_tokens(statement),750) ORDER BY id) FROM (SELECT * FROM facts ORDER BY id LIMIT 14) f),'[]'),
   'fingerprint',md5(coalesce((SELECT body::text FROM overview),'')
     ||coalesce((SELECT string_agg(id::text||md5(statement),'' ORDER BY id) FROM facts),'')));
$$;

CREATE OR REPLACE FUNCTION studio.studio_queue_reading_levels(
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
 IF p_backfill AND NOT coalesce(l.regenerate,false) AND (p_kind<>'takeaway' OR l.state IS NOT NULL AND l.state NOT IN ('derive','current')) THEN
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
   'subjectId',subject,'parentId',parent,'backfill',p_backfill OR coalesce(l.regenerate,false),'direction',CASE WHEN l.state='full' THEN 'full' ELSE 'derive' END,
   'text',CASE WHEN l.state IS DISTINCT FROM 'full' THEN studio.studio_strip_citation_tokens(source_text) ELSE source_text END,'levels',l.levels,'parent',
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

CREATE OR REPLACE FUNCTION studio.studio_apply_reading_level_output(p_location text,p_app text,p_user text,p_request uuid,p_snapshot jsonb,p_output jsonb)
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
   UPDATE studio.studio_knowledge_reading_levels SET levels=p_output->'levels',state='current',job_id=NULL,regenerate=false,updated_at=clock_timestamp()
   WHERE location_id=p_location AND target_kind=kind AND target_id=target;
   IF kind='takeaway' THEN
     PERFORM studio.studio_knowledge_update_audit(p_location,p_app,p_user,p_request,NULL,target,'reading_levels','approved',p_output);
   END IF;
 END IF;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_complete_job(p_job_id uuid,p_worker_id text,p_lease_token uuid,p_result jsonb)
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
   WHERE i.location_id=j.location_id AND i.id=l.target_id AND i.status='approved' AND i.superseded_by IS NULL AND studio.studio_same_level_text(i.statement,snap->>'text')) THEN RETURN true; END IF;
 IF l.target_kind='topic' AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_briefs b
   WHERE b.location_id=j.location_id AND b.topic_id=l.target_id AND studio.studio_same_level_text(b.brief,snap->>'text')) THEN RETURN true; END IF;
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

CREATE OR REPLACE FUNCTION studio.studio_change_reading_levels(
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
     IF NOT FOUND OR NOT studio.studio_same_level_text(old_text,snap->>'text') THEN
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
-- Existing generated levels that carry markers or change certainty are discarded; the renderer falls back to the full text.
DELETE FROM studio.studio_knowledge_reading_levels l
WHERE l.target_kind='topic' AND l.levels IS NOT NULL AND (
  l.levels::text ~ '\[[a-zA-Z]{1,3}:[0-9a-fA-F-]{8,40}\]'
  OR NOT studio.studio_reading_levels_faithful(l.levels,(SELECT b.brief FROM studio.studio_knowledge_briefs b WHERE b.location_id=l.location_id AND b.topic_id=l.target_id))
);
UPDATE studio.studio_knowledge_reading_levels l SET state='derive',job_id=NULL,updated_at=clock_timestamp()
WHERE l.state='review' AND EXISTS (
  SELECT 1 FROM studio.studio_jobs j WHERE j.id=l.job_id AND (
    j.result::text ~ '\[[a-zA-Z]{1,3}:[0-9a-fA-F-]{8,40}\]'
    OR (j.result->'output'->'levels') IS NOT NULL AND jsonb_typeof(j.result->'output'->'levels')='object'
      AND NOT studio.studio_reading_levels_faithful(j.result->'output'->'levels',j.payload#>>'{snapshot,text}')));

-- A subject keeps few reusable categories. Existing labels are reused case-insensitively; a new one is added only below the cap.
CREATE FUNCTION studio.studio_cap_knowledge_categories() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE label text:=NEW.payload->>'category'; existing text; used integer;
BEGIN
 IF label IS NULL OR NEW.subject_id IS NULL THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND OLD.payload->>'category' IS NOT DISTINCT FROM label THEN RETURN NEW; END IF;
 SELECT min(i.payload->>'category') INTO existing FROM studio.studio_knowledge_insights i
 WHERE i.location_id=NEW.location_id AND i.subject_id=NEW.subject_id AND i.id<>NEW.id AND i.status='approved'
   AND i.superseded_by IS NULL AND lower(i.payload->>'category')=lower(label);
 IF existing IS NOT NULL THEN
   NEW.payload:=jsonb_set(NEW.payload,'{category}',to_jsonb(existing));
 ELSE
   SELECT count(DISTINCT lower(i.payload->>'category')) INTO used FROM studio.studio_knowledge_insights i
   WHERE i.location_id=NEW.location_id AND i.subject_id=NEW.subject_id AND i.id<>NEW.id AND i.status='approved'
     AND i.superseded_by IS NULL AND i.payload->>'category' IS NOT NULL;
   IF used>=7 THEN NEW.payload:=NEW.payload-'category'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER studio_cap_knowledge_categories BEFORE INSERT OR UPDATE OF payload
 ON studio.studio_knowledge_insights FOR EACH ROW EXECUTE FUNCTION studio.studio_cap_knowledge_categories();

-- One audited pass: keep up to seven categories used at least twice (and only if three or more qualify);
-- every other takeaway falls back to its small, fixed lens label. Statements and versions are untouched.
CREATE FUNCTION studio.studio_consolidate_knowledge_categories(p_location text,p_app text,p_user text,p_request uuid,p_subject uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE command jsonb; result jsonb; kept text[]; changed uuid[]; item uuid;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
 command:=jsonb_build_object('action','consolidateCategories','actor',p_user,'app',p_app,'subject',p_subject);
 result:=studio.studio_knowledge_request_replay(p_location,p_request,command);
 IF result IS NOT NULL THEN RETURN result; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0));
 IF NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=p_subject AND subject_id=id) THEN
   RAISE EXCEPTION 'Subject unavailable' USING ERRCODE='P0002';
 END IF;
 SELECT coalesce(array_agg(key ORDER BY usage DESC,key),'{}') INTO kept FROM (
   SELECT lower(payload->>'category') AS key,count(*) AS usage FROM studio.studio_knowledge_insights
   WHERE location_id=p_location AND subject_id=p_subject AND status='approved' AND superseded_by IS NULL AND payload->>'category' IS NOT NULL
   GROUP BY 1 HAVING count(*)>=2 ORDER BY usage DESC,key LIMIT 7) k;
 IF cardinality(kept)<3 THEN kept:='{}'; END IF;
 SELECT coalesce(array_agg(id),'{}') INTO changed FROM studio.studio_knowledge_insights
 WHERE location_id=p_location AND subject_id=p_subject AND superseded_by IS NULL AND payload->>'category' IS NOT NULL
   AND NOT lower(payload->>'category')=ANY(kept);
 FOREACH item IN ARRAY changed LOOP
   UPDATE studio.studio_knowledge_insights SET payload=payload-'category' WHERE location_id=p_location AND id=item;
   PERFORM studio.studio_knowledge_update_audit(p_location,p_app,p_user,p_request,NULL,item,'consolidate_category',
     (SELECT status FROM studio.studio_knowledge_insights WHERE location_id=p_location AND id=item),'{}');
 END LOOP;
 result:=jsonb_build_object('outcome','saved','changed',cardinality(changed),'kept',to_jsonb(kept));
 INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result) VALUES(p_location,p_request,command,result);
 RETURN result;
END $$;

-- Regenerate every level in a topic branch (or a whole subject) from the current full text. Idempotent: rerunning only resets
-- levels that are not already queued. The existing schedule sweep queues the work; results apply without review because the
-- full text is unchanged.
CREATE FUNCTION studio.studio_regenerate_reading_levels(p_location text,p_app text,p_user text,p_request uuid,p_topic uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE command jsonb; result jsonb; takeaways integer; topics integer;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
 command:=jsonb_build_object('action','regenerateReadingLevels','actor',p_user,'app',p_app,'topic',p_topic);
 result:=studio.studio_knowledge_request_replay(p_location,p_request,command);
 IF result IS NOT NULL THEN RETURN result; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0));
 IF NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=p_topic) THEN
   RAISE EXCEPTION 'Topic unavailable' USING ERRCODE='P0002';
 END IF;
 WITH RECURSIVE regen_tree(id) AS (
   SELECT p_topic UNION ALL SELECT t.id FROM studio.studio_knowledge_topics t JOIN regen_tree b ON t.parent_id=b.id WHERE t.location_id=p_location
 ), changed AS (
   INSERT INTO studio.studio_knowledge_reading_levels(location_id,target_kind,target_id,state,actor,app,regenerate)
   SELECT p_location,'takeaway',i.id,'derive',p_user,p_app,true FROM studio.studio_knowledge_insights i
   JOIN regen_tree t ON t.id=i.topic_id
   WHERE i.location_id=p_location AND i.status='approved' AND i.superseded_by IS NULL
   ON CONFLICT(location_id,target_kind,target_id) DO UPDATE SET state='derive',job_id=NULL,actor=p_user,app=p_app,
     regenerate=true,updated_at=clock_timestamp()
   RETURNING 1) SELECT count(*) INTO takeaways FROM changed;
 WITH RECURSIVE regen_tree(id) AS (
   SELECT p_topic UNION ALL SELECT t.id FROM studio.studio_knowledge_topics t JOIN regen_tree b ON t.parent_id=b.id WHERE t.location_id=p_location
 ), changed AS (
   INSERT INTO studio.studio_knowledge_reading_levels(location_id,target_kind,target_id,state,actor,app,regenerate)
   SELECT p_location,'topic',b.topic_id,'derive',p_user,p_app,true FROM studio.studio_knowledge_briefs b
   JOIN regen_tree t ON t.id=b.topic_id
   WHERE b.location_id=p_location AND coalesce(b.brief,'')<>''
   ON CONFLICT(location_id,target_kind,target_id) DO UPDATE SET state='derive',job_id=NULL,actor=p_user,app=p_app,
     regenerate=true,updated_at=clock_timestamp()
   RETURNING 1) SELECT count(*) INTO topics FROM changed;
 result:=jsonb_build_object('outcome','saved','takeaways',takeaways,'topics',topics);
 INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result) VALUES(p_location,p_request,command,result);
 RETURN result;
END $$;

REVOKE ALL ON FUNCTION
 studio.studio_strip_citation_tokens(text),
 studio.studio_same_level_text(text,text),
 studio.studio_reading_levels_faithful(jsonb,text),
 studio.studio_cap_knowledge_categories(),
 studio.studio_consolidate_knowledge_categories(text,text,text,uuid,uuid),
 studio.studio_regenerate_reading_levels(text,text,text,uuid,uuid)
 FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_valid_reading_levels(jsonb),studio.studio_validate_reading_level_result(jsonb,jsonb),
 studio.studio_apply_reading_level_output(text,text,text,uuid,jsonb,jsonb),studio.studio_reading_level_context(text,uuid)
 FROM PUBLIC,service_role;
GRANT EXECUTE ON FUNCTION
 studio.studio_consolidate_knowledge_categories(text,text,text,uuid,uuid),
 studio.studio_regenerate_reading_levels(text,text,text,uuid,uuid)
 TO service_role;
