-- In-place Knowledge updates: saving a changed full text runs a sequential cascade.
-- Step 2 re-derives the takeaway's headline and bullets, step 3 re-checks the parent topic overview,
-- step 4 re-checks the subject overview. Each step is queued only after the previous one is applied or
-- unchanged. A skipped step stops the rest. Reuses the reading-level jobs, review rows and accept/skip commands.

CREATE TABLE studio.studio_knowledge_cascades (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 location_id text NOT NULL REFERENCES public."Location"(id) ON DELETE CASCADE,
 chain_id uuid NOT NULL,
 step integer NOT NULL CHECK(step BETWEEN 2 AND 4),
 step_kind text NOT NULL CHECK(step_kind IN ('levels','parent','subject')),
 target_kind text NOT NULL CHECK(target_kind IN ('takeaway','topic')),
 target_id uuid NOT NULL,
 subject_id uuid NOT NULL,
 insight_id uuid,
 before_text text,
 after_text text,
 status text NOT NULL CHECK(status IN ('waiting','queued','review','applied','unchanged','skipped','failed')),
 decision text CHECK(decision IN ('update','unchanged')),
 reason text CHECK(reason IS NULL OR char_length(reason)<=400),
 job_id uuid REFERENCES studio.studio_jobs(id) ON DELETE SET NULL,
 actor text NOT NULL,
 app text NOT NULL CHECK(app IN ('estio','substo')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(chain_id,step)
);
ALTER TABLE studio.studio_knowledge_cascades ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON studio.studio_knowledge_cascades TO service_role;
CREATE INDEX studio_knowledge_cascades_subject ON studio.studio_knowledge_cascades(location_id,subject_id,updated_at DESC);
CREATE INDEX studio_knowledge_cascades_job ON studio.studio_knowledge_cascades(job_id) WHERE job_id IS NOT NULL;
CREATE INDEX studio_knowledge_cascades_waiting ON studio.studio_knowledge_cascades(updated_at) WHERE status='waiting';

ALTER TABLE studio.studio_jobs DROP CONSTRAINT studio_jobs_reading_level_bounds,
 ADD CONSTRAINT studio_jobs_reading_level_bounds CHECK (
 NOT (kind='studio.text_run' AND coalesce(payload->>'promptVersion','') IN ('studio.knowledge-reading-levels.v1','studio.knowledge-reading-levels.v2','studio.knowledge-reading-levels.v3'))
 OR (octet_length(payload::text)<=57500 AND (result IS NULL OR octet_length(result::text)<=22000))
);

-- Cascade results carry an explicit decision and a one-line reason. "unchanged" means the saved levels still hold.
CREATE OR REPLACE FUNCTION studio.studio_validate_reading_level_result(p_result jsonb,p_snapshot jsonb)
RETURNS void LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE source text;
BEGIN
 IF p_snapshot ? 'cascade' THEN
   IF jsonb_typeof(p_result) IS DISTINCT FROM 'object' OR octet_length(p_result::text)>20000
     OR p_result-ARRAY['decision','reason','levels','parent','fullText']<>'{}'
     OR NOT (p_result ?& ARRAY['decision','reason','levels','parent','fullText'])
     OR p_result->>'decision' IS NULL OR p_result->>'decision' NOT IN ('update','unchanged')
     OR jsonb_typeof(p_result->'reason') IS DISTINCT FROM 'string'
     OR char_length(btrim(p_result->>'reason')) NOT BETWEEN 1 AND 400 OR p_result->>'reason' ~ '[\r\n]'
     OR p_result->'parent'<>'null' OR p_result->'fullText'<>'null' THEN
     RAISE EXCEPTION 'Invalid cascade result' USING ERRCODE='22023';
   END IF;
   IF p_result->>'decision'='unchanged' THEN
     IF p_result->'levels'<>'null' OR p_snapshot->'levels' IS NULL OR p_snapshot->'levels'='null' THEN
       RAISE EXCEPTION 'Nothing to keep unchanged' USING ERRCODE='22023';
     END IF;
     RETURN;
   END IF;
   IF p_snapshot->>'citationVersion'='1' AND NOT studio.studio_reading_level_citations_match(p_result->'levels',p_snapshot->>'text') THEN
     RAISE EXCEPTION 'Invalid reading level citations' USING ERRCODE='22023';
   END IF;
   IF NOT studio.studio_valid_reading_levels(studio.studio_reading_level_plain_bullets(p_result->'levels')) THEN
     RAISE EXCEPTION 'Invalid headline or bullets proposal' USING ERRCODE='22023';
   END IF;
   source:=concat_ws(' ',p_snapshot->>'text',p_snapshot#>>'{cascade,after}',p_snapshot#>>'{cascade,upstreamText}');
   IF NOT studio.studio_reading_levels_faithful(studio.studio_reading_level_plain_bullets(p_result->'levels'),source) THEN
     RAISE EXCEPTION 'The headline or bullets change what the full text says' USING ERRCODE='22023';
   END IF;
   RETURN;
 END IF;
 IF p_snapshot->>'citationVersion'='1' AND p_snapshot->>'direction'='derive' THEN
   IF jsonb_typeof(p_result) IS DISTINCT FROM 'object' OR
     NOT (p_result ?& ARRAY['levels','parent','fullText']) OR octet_length(p_result::text)>20000 OR
     NOT studio.studio_reading_level_citations_match(p_result->'levels',p_snapshot->>'text') OR
     (p_result->'parent'<>'null' AND NOT studio.studio_reading_level_citations_match(p_result->'parent',p_snapshot#>>'{parent,overview,brief}')) THEN
     RAISE EXCEPTION 'Invalid reading level citations' USING ERRCODE='22023';
   END IF;
   p_result:=p_result||jsonb_build_object('levels',studio.studio_reading_level_plain_bullets(p_result->'levels'),
     'parent',studio.studio_reading_level_plain_bullets(p_result->'parent'));
 END IF;
 PERFORM studio.studio_validate_plain_reading_level_result(p_result,p_snapshot);
END $$;

-- One chain per changed takeaway (or retired takeaway). Rows start as "waiting" and run strictly in order.
CREATE FUNCTION studio.studio_create_knowledge_cascade(p_location text,p_app text,p_user text,p_insight uuid,p_topic uuid,p_before text,p_after text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE chain uuid:=gen_random_uuid(); t studio.studio_knowledge_topics%rowtype; parent uuid;
BEGIN
 SELECT * INTO t FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=p_topic;
 IF NOT FOUND OR t.subject_id IS NULL THEN RETURN NULL; END IF;
 parent:=CASE WHEN t.parent_id=t.subject_id THEN t.id ELSE t.parent_id END;
 IF p_insight IS NOT NULL THEN
   INSERT INTO studio.studio_knowledge_cascades(location_id,chain_id,step,step_kind,target_kind,target_id,subject_id,insight_id,before_text,after_text,status,actor,app)
   VALUES(p_location,chain,2,'levels','takeaway',p_insight,t.subject_id,p_insight,left(p_before,4000),left(p_after,4000),'waiting',p_user,p_app);
 END IF;
 IF parent IS NOT NULL THEN
   INSERT INTO studio.studio_knowledge_cascades(location_id,chain_id,step,step_kind,target_kind,target_id,subject_id,insight_id,before_text,after_text,status,actor,app)
   VALUES(p_location,chain,3,'parent','topic',parent,t.subject_id,p_insight,left(p_before,4000),left(p_after,4000),'waiting',p_user,p_app);
 END IF;
 INSERT INTO studio.studio_knowledge_cascades(location_id,chain_id,step,step_kind,target_kind,target_id,subject_id,insight_id,before_text,after_text,status,actor,app)
 VALUES(p_location,chain,4,'subject','topic',t.subject_id,t.subject_id,p_insight,left(p_before,4000),left(p_after,4000),'waiting',p_user,p_app);
 RETURN chain;
END $$;

-- The sequencing rule lives here. The first unfinished step runs only when every earlier step is applied or
-- unchanged, and nothing is queued while a step is queued or waiting for review. A skipped step stops the chain.
CREATE FUNCTION studio.studio_advance_knowledge_cascade(p_location text,p_chain uuid,p_route jsonb DEFAULT NULL,p_retry boolean DEFAULT false)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c studio.studio_knowledge_cascades%rowtype; prev studio.studio_knowledge_cascades%rowtype; route jsonb;
 source_text text; cur_levels jsonb; cited boolean; snap jsonb; j uuid; review_id uuid; req uuid:=gen_random_uuid();
 tname text; upstream jsonb; upstream_text text; prev_levels jsonb; has_prev boolean;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-cascade:'||p_chain::text,0));
 SELECT * INTO c FROM studio.studio_knowledge_cascades
  WHERE location_id=p_location AND chain_id=p_chain AND status IN ('waiting','queued','review','failed')
  ORDER BY step LIMIT 1 FOR UPDATE;
 IF NOT FOUND THEN RETURN 'complete'; END IF;
 IF c.status='queued' AND NOT EXISTS (SELECT 1 FROM studio.studio_jobs WHERE id=c.job_id AND status IN ('queued','running','succeeded')) THEN
   UPDATE studio.studio_knowledge_cascades SET status='failed',reason='The Mac could not finish this step.',updated_at=clock_timestamp() WHERE id=c.id;
   c.status:='failed';
 END IF;
 IF c.status IN ('queued','review') THEN RETURN c.status; END IF;
 IF c.status='failed' THEN
   IF NOT p_retry THEN RETURN 'failed'; END IF;
   c.status:='waiting';
 END IF;
 SELECT * INTO prev FROM studio.studio_knowledge_cascades WHERE location_id=p_location AND chain_id=p_chain AND step<c.step ORDER BY step DESC LIMIT 1;
 has_prev:=FOUND;
 IF has_prev AND prev.status='skipped' THEN
   UPDATE studio.studio_knowledge_cascades SET status='skipped',reason='Not checked because the step before was skipped.',updated_at=clock_timestamp()
   WHERE location_id=p_location AND chain_id=p_chain AND step>=c.step AND status IN ('waiting','failed');
   RETURN 'stopped';
 END IF;
 IF c.step_kind='subject' AND has_prev AND prev.step_kind='parent' AND prev.status='unchanged' THEN
   UPDATE studio.studio_knowledge_cascades SET status='unchanged',decision='unchanged',
     reason='The parent overview did not change, so the subject overview still holds.',updated_at=clock_timestamp() WHERE id=c.id;
   RETURN 'complete';
 END IF;
 IF c.target_kind='takeaway' THEN
   SELECT i.statement INTO source_text FROM studio.studio_knowledge_insights i
   WHERE i.location_id=p_location AND i.id=c.target_id AND i.status='approved' AND i.superseded_by IS NULL;
   IF source_text IS NULL THEN
     UPDATE studio.studio_knowledge_cascades SET status='skipped',reason='The takeaway changed again, so this check was dropped.',updated_at=clock_timestamp() WHERE id=c.id;
     RETURN studio.studio_advance_knowledge_cascade(p_location,p_chain,p_route,false);
   END IF;
 ELSE
   SELECT b.brief INTO source_text FROM studio.studio_knowledge_briefs b WHERE b.location_id=p_location AND b.topic_id=c.target_id;
   IF coalesce(source_text,'')='' THEN
     UPDATE studio.studio_knowledge_cascades SET status='unchanged',decision='unchanged',
       reason='There is no overview text to check yet.',updated_at=clock_timestamp() WHERE id=c.id;
     RETURN studio.studio_advance_knowledge_cascade(p_location,p_chain,p_route,false);
   END IF;
 END IF;
 route:=coalesce(p_route,studio.studio_reading_level_route(p_location));
 IF NOT coalesce(studio.studio_valid_text_route(route),false) OR EXISTS (
   SELECT 1 FROM jsonb_array_elements(route->'candidates') x WHERE x->>'kind' NOT IN ('device_codex','device_claude')
 ) THEN RETURN 'route_unavailable'; END IF;
 BEGIN
   PERFORM studio.studio_lock_knowledge_actor(p_location,c.app,c.actor,true);
 EXCEPTION WHEN insufficient_privilege THEN
   UPDATE studio.studio_knowledge_cascades SET status='failed',reason='The account that saved this change no longer has access.',updated_at=clock_timestamp() WHERE id=c.id;
   RETURN 'failed';
 END;
 SELECT levels INTO cur_levels FROM studio.studio_knowledge_reading_levels
  WHERE location_id=p_location AND target_kind=c.target_kind AND target_id=c.target_id;
 SELECT payload->>'name' INTO tname FROM studio.studio_knowledge_topics
  WHERE location_id=p_location AND id=(CASE WHEN c.target_kind='topic' THEN c.target_id END);
 IF has_prev THEN
   SELECT levels INTO prev_levels FROM studio.studio_knowledge_reading_levels
    WHERE location_id=p_location AND target_kind=prev.target_kind AND target_id=prev.target_id;
   IF prev_levels IS NOT NULL THEN
     upstream:=jsonb_build_object('step',prev.step_kind,'decision',prev.decision,'headline',prev_levels->'headline',
       'bullets',studio.studio_reading_level_plain_bullets(prev_levels)->'bullets');
     upstream_text:=concat_ws(' ',prev_levels->>'headline',(SELECT string_agg(b,' ') FROM jsonb_array_elements_text(upstream->'bullets') b));
   END IF;
 END IF;
 cited:=cardinality(studio.studio_reading_level_citation_ids(source_text))>0;
 snap:=jsonb_build_object('mode','knowledge_reading_levels','targetKind',c.target_kind,'targetId',c.target_id,
   'subjectId',c.subject_id,'parentId',NULL,'backfill',false,'direction','derive',
   'text',CASE WHEN cited THEN source_text ELSE studio.studio_strip_citation_tokens(source_text) END,
   'levels',cur_levels,'parent',NULL,
   'cascade',jsonb_build_object('id',c.id,'chain',c.chain_id,'step',c.step_kind,'insightId',c.insight_id,
     'name',tname,'before',left(studio.studio_strip_citation_tokens(c.before_text),3000),
     'after',left(studio.studio_strip_citation_tokens(c.after_text),3000),
     'upstream',upstream,'upstreamText',upstream_text));
 IF cited THEN snap:=snap||'{"citationVersion":1}'; END IF;
 IF octet_length(snap::text)>56000 THEN
   UPDATE studio.studio_knowledge_cascades SET status='failed',reason='The text is too large to check on the Mac.',updated_at=clock_timestamp() WHERE id=c.id;
   RETURN 'failed';
 END IF;
 BEGIN
   INSERT INTO studio.studio_jobs(location_id,kind,idempotency_key,payload,created_by_clerk_user_id,max_attempts)
   VALUES(p_location,'studio.text_run','knowledge-levels:'||req,jsonb_build_object(
     'promptVersion','studio.knowledge-reading-levels.v3','snapshot',snap),c.actor,1) RETURNING id INTO j;
   INSERT INTO studio.studio_idea_reviews(location_id,request_id,created_by_clerk_user_id,actor_app,
     request,snapshot,prompt_version,job_id,workflow)
   VALUES(p_location,req,c.actor,c.app,'{}',snap,'studio.knowledge-reading-levels.v3',j,'brand_profile') RETURNING id INTO review_id;
   UPDATE studio.studio_jobs SET payload=payload||jsonb_build_object('reviewId',review_id) WHERE id=j;
   IF studio.studio_admit_text_route(p_location,c.app,c.actor,review_id,'{}',route,NULL) ? 'rejected' THEN
     RAISE EXCEPTION 'Mac subscription unavailable' USING ERRCODE='P2020';
   END IF;
   INSERT INTO studio.studio_job_events(job_id,location_id,attempt,event) VALUES(j,p_location,0,'queued');
 EXCEPTION WHEN SQLSTATE 'P2020' THEN
   RETURN 'route_unavailable';
 END;
 UPDATE studio.studio_knowledge_cascades SET status='queued',job_id=j,decision=NULL,reason=NULL,updated_at=clock_timestamp() WHERE id=c.id;
 INSERT INTO studio.studio_knowledge_reading_levels(location_id,target_kind,target_id,state,job_id,actor,app)
 VALUES(p_location,c.target_kind,c.target_id,'derive',j,c.actor,c.app)
 ON CONFLICT(location_id,target_kind,target_id) DO UPDATE SET job_id=j,actor=c.actor,app=c.app,updated_at=clock_timestamp(),
   state=CASE WHEN studio.studio_knowledge_reading_levels.state IN ('review','skipped') THEN 'derive' ELSE studio.studio_knowledge_reading_levels.state END;
 RETURN 'queued';
END $$;

-- Applies one cascade step. "unchanged" keeps the saved levels. Either way the next step is queued here.
CREATE FUNCTION studio.studio_apply_cascade_output(p_location text,p_app text,p_user text,p_request uuid,p_snapshot jsonb,p_output jsonb)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE c studio.studio_knowledge_cascades%rowtype; kind text:=p_snapshot->>'targetKind'; target uuid:=(p_snapshot->>'targetId')::uuid;
BEGIN
 PERFORM studio.studio_validate_reading_level_result(p_output,p_snapshot);
 SELECT * INTO c FROM studio.studio_knowledge_cascades WHERE location_id=p_location AND id=(p_snapshot#>>'{cascade,id}')::uuid FOR UPDATE;
 IF NOT FOUND OR c.status NOT IN ('queued','review') THEN
   RAISE EXCEPTION 'Cascade step changed. Reload and review it again.' USING ERRCODE='40001';
 END IF;
 IF p_output->>'decision'='update' THEN
   INSERT INTO studio.studio_knowledge_reading_levels(location_id,target_kind,target_id,levels,state,actor,app)
   VALUES(p_location,kind,target,p_output->'levels','current',p_user,p_app)
   ON CONFLICT(location_id,target_kind,target_id) DO UPDATE SET levels=excluded.levels,state='current',job_id=NULL,
     regenerate=false,updated_at=clock_timestamp();
   IF kind='takeaway' THEN
     PERFORM studio.studio_knowledge_update_audit(p_location,p_app,p_user,p_request,NULL,target,'reading_levels','approved',p_output);
   END IF;
 ELSE
   UPDATE studio.studio_knowledge_reading_levels SET state='current',job_id=NULL,regenerate=false,updated_at=clock_timestamp()
   WHERE location_id=p_location AND target_kind=kind AND target_id=target;
 END IF;
 UPDATE studio.studio_knowledge_cascades SET status=CASE WHEN p_output->>'decision'='update' THEN 'applied' ELSE 'unchanged' END,
   decision=p_output->>'decision',reason=btrim(p_output->>'reason'),updated_at=clock_timestamp() WHERE id=c.id;
 PERFORM studio.studio_advance_knowledge_cascade(p_location,c.chain_id);
END $$;

CREATE OR REPLACE FUNCTION studio.studio_apply_reading_level_output(p_location text,p_app text,p_user text,p_request uuid,p_snapshot jsonb,p_output jsonb)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE kind text:=p_snapshot->>'targetKind'; target uuid:=(p_snapshot->>'targetId')::uuid;
 parent uuid:=(p_snapshot->>'parentId')::uuid; previous text;
BEGIN
 IF p_snapshot ? 'cascade' THEN
   PERFORM studio.studio_apply_cascade_output(p_location,p_app,p_user,p_request,p_snapshot,p_output);
   RETURN;
 END IF;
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
     studio.studio_reading_level_context(p_location,parent)->>'fingerprint'=p_snapshot#>>'{parent,fingerprint}' AND
     (p_snapshot->>'citationVersion' IS DISTINCT FROM '1' OR p_snapshot#>>'{parent,overview,brief}' IS NULL OR
       (SELECT left(b.brief,1600) FROM studio.studio_knowledge_briefs b WHERE b.location_id=p_location AND b.topic_id=parent)
         IS NOT DISTINCT FROM p_snapshot#>>'{parent,overview,brief}') THEN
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

-- A changed takeaway now starts the sequential cascade instead of one call that also rewrote the parent.
-- Backfills and regenerate keep the earlier single-call path because their full text does not change.
CREATE OR REPLACE FUNCTION studio.studio_queue_reading_levels(
 p_location text,p_app text,p_user text,p_request uuid,p_kind text,p_target uuid,p_route jsonb,p_backfill boolean DEFAULT false
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE l studio.studio_knowledge_reading_levels%rowtype; j uuid; review_id uuid; route jsonb;
 source_text text; topic uuid; parent uuid; subject uuid; snap jsonb; parent_context jsonb; parent_brief text; cited boolean; prompt_version text; command jsonb; result jsonb;
 chain uuid; advanced text; before_text text;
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
 IF p_kind='takeaway' AND NOT p_backfill AND NOT coalesce(l.regenerate,false) AND l.state IS DISTINCT FROM 'full' THEN
   SELECT i.statement INTO before_text FROM studio.studio_knowledge_insights i
    WHERE i.location_id=p_location AND i.superseded_by=p_target ORDER BY i.id LIMIT 1;
   chain:=studio.studio_create_knowledge_cascade(p_location,p_app,p_user,p_target,topic,before_text,source_text);
   IF chain IS NOT NULL THEN
     advanced:=studio.studio_advance_knowledge_cascade(p_location,chain,route,false);
     IF advanced<>'queued' THEN
       DELETE FROM studio.studio_knowledge_cascades WHERE location_id=p_location AND chain_id=chain;
       RETURN jsonb_build_object('outcome','route_unavailable');
     END IF;
     SELECT c.job_id INTO j FROM studio.studio_knowledge_cascades c WHERE c.location_id=p_location AND c.chain_id=chain AND c.step=2;
     result:=jsonb_build_object('outcome','queued','jobId',j,'cascadeId',chain);
     INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result) VALUES(p_location,p_request,command,result);
     RETURN result;
   END IF;
 END IF;
 IF l.state IS DISTINCT FROM 'full' AND parent IS NOT NULL THEN
   parent_context:=studio.studio_reading_level_context(p_location,parent);
   SELECT left(b.brief,1600) INTO parent_brief FROM studio.studio_knowledge_briefs b
   WHERE b.location_id=p_location AND b.topic_id=parent;
 END IF;
 cited:=l.state IS DISTINCT FROM 'full' AND
   (cardinality(studio.studio_reading_level_citation_ids(source_text))>0 OR
    cardinality(studio.studio_reading_level_citation_ids(parent_brief))>0);
 prompt_version:=CASE WHEN cited THEN 'studio.knowledge-reading-levels.v2' ELSE 'studio.knowledge-reading-levels.v1' END;
 IF cited AND parent_context#>'{overview,brief}' IS NOT NULL THEN
   parent_context:=jsonb_set(parent_context,'{overview,brief}',coalesce(to_jsonb(parent_brief),'null'));
 END IF;
 snap:=jsonb_build_object('mode','knowledge_reading_levels','targetKind',p_kind,'targetId',p_target,
   'subjectId',subject,'parentId',parent,'backfill',p_backfill OR coalesce(l.regenerate,false),'direction',CASE WHEN l.state='full' THEN 'full' ELSE 'derive' END,
   'text',CASE WHEN l.state='full' OR cited THEN source_text ELSE studio.studio_strip_citation_tokens(source_text) END,
   'levels',l.levels,'parent',parent_context);
 IF cited THEN snap:=snap||'{"citationVersion":1}'; END IF;
 IF octet_length(snap::text)>56000 THEN snap:=jsonb_set(snap,'{parent,facts}','[]',false); END IF;
 IF octet_length(snap::text)>56000 THEN snap:=jsonb_set(snap,'{parent,overview,brief}','null',false); END IF;
 IF octet_length(snap::text)>56000 THEN RAISE EXCEPTION 'Reading level input exceeds the Mac text limit' USING ERRCODE='22023'; END IF;
 BEGIN
   INSERT INTO studio.studio_jobs(location_id,kind,idempotency_key,payload,created_by_clerk_user_id,max_attempts)
   VALUES(p_location,'studio.text_run','knowledge-levels:'||p_request,jsonb_build_object(
     'promptVersion',prompt_version,'snapshot',snap),p_user,1) RETURNING id INTO j;
   INSERT INTO studio.studio_idea_reviews(location_id,request_id,created_by_clerk_user_id,actor_app,
     request,snapshot,prompt_version,job_id,workflow)
   VALUES(p_location,p_request,p_user,p_app,'{}',snap,prompt_version,j,'brand_profile') RETURNING id INTO review_id;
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

CREATE OR REPLACE FUNCTION studio.studio_pick_text_device(p_location text,p_app text,p_user text,p_workflow text,p_command jsonb,p_snapshot jsonb,p_provider text,p_device uuid)
RETURNS studio.studio_devices LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d studio.studio_devices;
BEGIN
 d:=studio.studio_pick_text_device_before_reading_levels(p_location,p_app,p_user,p_workflow,p_command,p_snapshot,p_provider,p_device);
 IF p_snapshot->>'mode'='knowledge_reading_levels' AND NOT coalesce(
   d.report->>'knowledgeReadingLevelsVersion'='3' OR
   (NOT p_snapshot ? 'cascade' AND d.report->>'knowledgeReadingLevelsVersion'='2') OR
   (NOT p_snapshot ? 'cascade' AND p_snapshot->>'citationVersion' IS DISTINCT FROM '1' AND d.report->>'knowledgeReadingLevelsVersion'='1'),false
 ) THEN RETURN NULL; END IF;
 RETURN d;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_complete_job(p_job_id uuid,p_worker_id text,p_lease_token uuid,p_result jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j studio.studio_jobs%rowtype; l studio.studio_knowledge_reading_levels%rowtype; snap jsonb; applied boolean:=false; stale boolean:=false;
BEGIN
 SELECT * INTO j FROM studio.studio_jobs WHERE id=p_job_id AND status='running'
  AND lease_owner=p_worker_id AND lease_token=p_lease_token AND lease_expires_at>clock_timestamp()
  AND kind='studio.text_run' AND payload->>'promptVersion' IN ('studio.knowledge-reading-levels.v1','studio.knowledge-reading-levels.v2','studio.knowledge-reading-levels.v3') FOR UPDATE;
 IF NOT FOUND THEN RETURN studio.studio_complete_job_before_reading_levels(p_job_id,p_worker_id,p_lease_token,p_result); END IF;
 snap:=j.payload->'snapshot';
 PERFORM studio.studio_validate_reading_level_result(p_result->'output',snap);
 IF NOT studio.studio_complete_job_before_reading_levels(p_job_id,p_worker_id,p_lease_token,p_result) THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||j.location_id,0));
 SELECT * INTO l FROM studio.studio_knowledge_reading_levels WHERE location_id=j.location_id AND job_id=j.id FOR UPDATE;
 IF NOT FOUND THEN
   -- A newer edit reset the level row while this step ran. Drop the step and everything after it.
   IF snap ? 'cascade' THEN
     UPDATE studio.studio_knowledge_cascades SET status='skipped',reason='The text changed while this step was running.',updated_at=clock_timestamp()
     WHERE location_id=j.location_id AND job_id=j.id AND status IN ('queued','review');
     PERFORM studio.studio_advance_knowledge_cascade(j.location_id,(snap#>>'{cascade,chain}')::uuid);
   END IF;
   RETURN true;
 END IF;
 IF l.target_kind='takeaway' AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_insights i
   WHERE i.location_id=j.location_id AND i.id=l.target_id AND i.status='approved' AND i.superseded_by IS NULL AND studio.studio_same_level_text(i.statement,snap->>'text')) THEN stale:=true; END IF;
 IF l.target_kind='topic' AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_briefs b
   WHERE b.location_id=j.location_id AND b.topic_id=l.target_id AND studio.studio_same_level_text(b.brief,snap->>'text')) THEN stale:=true; END IF;
 IF stale THEN
   IF snap ? 'cascade' THEN
     UPDATE studio.studio_knowledge_reading_levels SET job_id=NULL,updated_at=clock_timestamp() WHERE location_id=j.location_id AND job_id=j.id;
     UPDATE studio.studio_knowledge_cascades SET status='skipped',reason='The text changed while this step was running.',updated_at=clock_timestamp()
     WHERE location_id=j.location_id AND job_id=j.id;
     PERFORM studio.studio_advance_knowledge_cascade(j.location_id,(snap#>>'{cascade,chain}')::uuid);
   END IF;
   RETURN true;
 END IF;
 IF snap->>'direction'='derive' AND (snap->>'backfill'='true'
     OR (snap ? 'cascade' AND p_result->'output'->>'decision'='unchanged')
     OR studio.studio_reading_levels_auto(j.location_id,(snap->>'subjectId')::uuid,
       CASE WHEN snap ? 'cascade' THEN (snap#>>'{cascade,insightId}')::uuid WHEN l.target_kind='takeaway' THEN l.target_id END)) THEN
   BEGIN
     PERFORM studio.studio_lock_knowledge_actor(j.location_id,l.app,l.actor,true);
     PERFORM studio.studio_apply_reading_level_output(j.location_id,l.app,l.actor,j.id,snap,p_result->'output');
     applied:=true;
   EXCEPTION WHEN insufficient_privilege THEN
     applied:=false;
   END;
 END IF;
 IF NOT applied THEN
   UPDATE studio.studio_knowledge_reading_levels SET state='review',updated_at=clock_timestamp()
   WHERE location_id=j.location_id AND job_id=j.id;
   IF snap ? 'cascade' THEN
     UPDATE studio.studio_knowledge_cascades SET status='review',decision=p_result->'output'->>'decision',
       reason=btrim(p_result->'output'->>'reason'),updated_at=clock_timestamp()
     WHERE location_id=j.location_id AND job_id=j.id;
   END IF;
 END IF;
 RETURN true;
END $$;

-- Skipping a proposed step also stops the rest of its chain.
ALTER FUNCTION studio.studio_change_reading_levels(text,text,text,uuid,text,uuid,text,jsonb) RENAME TO studio_change_reading_levels_before_cascade;
CREATE FUNCTION studio.studio_change_reading_levels(
 p_location text,p_app text,p_user text,p_request uuid,p_kind text,p_target uuid,p_action text,p_input jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb; chain uuid; step_id uuid;
BEGIN
 IF p_action='skip' AND jsonb_typeof(p_input)='object' AND p_input->>'jobId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
   SELECT c.id,c.chain_id INTO step_id,chain FROM studio.studio_knowledge_cascades c
   WHERE c.location_id=p_location AND c.job_id=(p_input->>'jobId')::uuid AND c.status='review';
 END IF;
 result:=studio.studio_change_reading_levels_before_cascade(p_location,p_app,p_user,p_request,p_kind,p_target,p_action,p_input);
 IF step_id IS NOT NULL THEN
   UPDATE studio.studio_knowledge_cascades SET status='skipped',updated_at=clock_timestamp() WHERE id=step_id AND status='review';
   PERFORM studio.studio_advance_knowledge_cascade(p_location,chain);
 END IF;
 RETURN result;
END $$;

-- Removing a takeaway has no levels to re-derive, but its parent and subject overviews still need a check.
CREATE FUNCTION studio.studio_start_retire_cascade(p_location text,p_app text,p_user text,p_request uuid,p_update uuid,p_route jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE target uuid; statement text; topic uuid; chain uuid; advanced text; command jsonb; result jsonb;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
 command:=jsonb_build_object('action','startRetireCascade','actor',p_user,'app',p_app,'update',p_update);
 result:=studio.studio_knowledge_request_replay(p_location,p_request,command);
 IF result IS NOT NULL THEN RETURN result; END IF;
 SELECT u.target_insight_id INTO target FROM studio.studio_knowledge_updates u
  WHERE u.location_id=p_location AND u.id=p_update AND u.action='retire' AND u.status IN ('applied','auto_applied');
 IF target IS NULL THEN RAISE EXCEPTION 'Applied retire update unavailable' USING ERRCODE='P0002'; END IF;
 SELECT i.statement,i.topic_id INTO statement,topic FROM studio.studio_knowledge_insights i WHERE i.location_id=p_location AND i.id=target;
 chain:=studio.studio_create_knowledge_cascade(p_location,p_app,p_user,NULL,topic,statement,NULL);
 IF chain IS NULL THEN
   result:=jsonb_build_object('outcome','current');
 ELSE
   advanced:=studio.studio_advance_knowledge_cascade(p_location,chain,p_route,false);
   IF advanced='route_unavailable' THEN
     result:=jsonb_build_object('outcome','queued','cascadeId',chain,'waiting',true);
   ELSE
     result:=jsonb_build_object('outcome','queued','cascadeId',chain);
   END IF;
 END IF;
 INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result) VALUES(p_location,p_request,command,result);
 RETURN result;
END $$;

-- Steps that could not be queued yet (no ready Mac) wait here; the schedule sweep retries them with the live route.
CREATE FUNCTION studio.studio_due_knowledge_cascades()
RETURNS TABLE(location_id text,chain_id uuid,actor text,app text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT DISTINCT ON (c.chain_id) c.location_id,c.chain_id,c.actor,c.app
 FROM studio.studio_knowledge_cascades c
 WHERE c.status='waiting' AND c.updated_at<clock_timestamp()-interval '20 seconds'
   AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_cascades p WHERE p.chain_id=c.chain_id AND p.step<c.step
     AND p.status NOT IN ('applied','unchanged','skipped'))
 ORDER BY c.chain_id,c.step LIMIT 24;
$$;

REVOKE ALL ON FUNCTION
 studio.studio_create_knowledge_cascade(text,text,text,uuid,uuid,text,text),
 studio.studio_advance_knowledge_cascade(text,uuid,jsonb,boolean),
 studio.studio_apply_cascade_output(text,text,text,uuid,jsonb,jsonb),
 studio.studio_change_reading_levels_before_cascade(text,text,text,uuid,text,uuid,text,jsonb),
 studio.studio_start_retire_cascade(text,text,text,uuid,uuid,jsonb),
 studio.studio_due_knowledge_cascades(),
 studio.studio_change_reading_levels(text,text,text,uuid,text,uuid,text,jsonb)
 FROM PUBLIC,service_role;
GRANT EXECUTE ON FUNCTION
 studio.studio_advance_knowledge_cascade(text,uuid,jsonb,boolean),
 studio.studio_start_retire_cascade(text,text,text,uuid,uuid,jsonb),
 studio.studio_due_knowledge_cascades(),
 studio.studio_change_reading_levels(text,text,text,uuid,text,uuid,text,jsonb)
 TO service_role;
