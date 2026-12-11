-- Bulk Keep from the Knowledge inbox: every kept takeaway still runs its own sequential cascade (full text, bullets), but the
-- overview checks above it are coalesced. A batch is opened before the bulk Keep and sealed after it. Chains created in
-- between share the batch. Their topic overview is checked once per topic and their subject overview once per subject, with
-- every change of the batch passed to that one check. A batch that is never sealed stops holding checks after five minutes.
-- Forward-only: new table, one new column, and replacements of the create, advance and due functions from
-- 20261218340000_studio_knowledge_inline_updates.

CREATE TABLE studio.studio_knowledge_cascade_batches (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 location_id text NOT NULL REFERENCES public."Location"(id) ON DELETE CASCADE,
 actor text NOT NULL,
 app text NOT NULL CHECK(app IN ('estio','substo')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 sealed_at timestamptz
);
ALTER TABLE studio.studio_knowledge_cascade_batches ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON studio.studio_knowledge_cascade_batches TO service_role;
CREATE INDEX studio_knowledge_cascade_batches_open ON studio.studio_knowledge_cascade_batches(location_id,actor,created_at DESC) WHERE sealed_at IS NULL;

ALTER TABLE studio.studio_knowledge_cascades
 ADD COLUMN batch_id uuid REFERENCES studio.studio_knowledge_cascade_batches(id) ON DELETE SET NULL;
CREATE INDEX studio_knowledge_cascades_batch ON studio.studio_knowledge_cascades(batch_id,step_kind,target_id) WHERE batch_id IS NOT NULL;

CREATE FUNCTION studio.studio_open_knowledge_cascade_batch(p_location text,p_app text,p_user text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE batch uuid;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
 UPDATE studio.studio_knowledge_cascade_batches SET sealed_at=clock_timestamp()
  WHERE location_id=p_location AND actor=p_user AND sealed_at IS NULL;
 INSERT INTO studio.studio_knowledge_cascade_batches(location_id,actor,app) VALUES(p_location,p_user,p_app) RETURNING id INTO batch;
 RETURN batch;
END $$;

-- Sealing releases the held overview checks. The chains that still wait are returned so the caller can advance each one.
CREATE FUNCTION studio.studio_seal_knowledge_cascade_batch(p_location text,p_app text,p_user text,p_batch uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
 UPDATE studio.studio_knowledge_cascade_batches SET sealed_at=coalesce(sealed_at,clock_timestamp())
  WHERE location_id=p_location AND id=p_batch AND actor=p_user;
 IF NOT FOUND THEN RAISE EXCEPTION 'Batch unavailable' USING ERRCODE='P0002'; END IF;
 RETURN jsonb_build_object('chains',coalesce((SELECT jsonb_agg(chain_id ORDER BY chain_id) FROM (
   SELECT DISTINCT c.chain_id FROM studio.studio_knowledge_cascades c
   WHERE c.location_id=p_location AND c.batch_id=p_batch AND c.status='waiting') waiting),'[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION studio.studio_create_knowledge_cascade(p_location text,p_app text,p_user text,p_insight uuid,p_topic uuid,p_before text,p_after text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE chain uuid:=gen_random_uuid(); t studio.studio_knowledge_topics%rowtype; parent uuid; batch uuid;
BEGIN
 SELECT * INTO t FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=p_topic;
 IF NOT FOUND OR t.subject_id IS NULL THEN RETURN NULL; END IF;
 parent:=CASE WHEN t.parent_id=t.subject_id THEN t.id ELSE t.parent_id END;
 -- A chain created while its actor has a batch open joins that batch.
 SELECT b.id INTO batch FROM studio.studio_knowledge_cascade_batches b
  WHERE b.location_id=p_location AND b.actor=p_user AND b.sealed_at IS NULL AND b.created_at>clock_timestamp()-interval '5 minutes'
  ORDER BY b.created_at DESC LIMIT 1;
 IF p_insight IS NOT NULL THEN
   INSERT INTO studio.studio_knowledge_cascades(location_id,chain_id,step,step_kind,target_kind,target_id,subject_id,insight_id,before_text,after_text,status,actor,app,batch_id)
   VALUES(p_location,chain,2,'levels','takeaway',p_insight,t.subject_id,p_insight,left(p_before,4000),left(p_after,4000),'waiting',p_user,p_app,batch);
 END IF;
 IF parent IS NOT NULL THEN
   INSERT INTO studio.studio_knowledge_cascades(location_id,chain_id,step,step_kind,target_kind,target_id,subject_id,insight_id,before_text,after_text,status,actor,app,batch_id)
   VALUES(p_location,chain,3,'parent','topic',parent,t.subject_id,p_insight,left(p_before,4000),left(p_after,4000),'waiting',p_user,p_app,batch);
 END IF;
 INSERT INTO studio.studio_knowledge_cascades(location_id,chain_id,step,step_kind,target_kind,target_id,subject_id,insight_id,before_text,after_text,status,actor,app,batch_id)
 VALUES(p_location,chain,4,'subject','topic',t.subject_id,t.subject_id,p_insight,left(p_before,4000),left(p_after,4000),'waiting',p_user,p_app,batch);
 RETURN chain;
END $$;

-- The sequencing rule is unchanged: the first unfinished step runs only when every earlier one is applied or unchanged.
-- New: an overview step (parent or subject) of a batch waits until the batch is sealed and every other chain of the batch has
-- finished the steps before the same overview. The last one to become ready then checks the overview once with all the
-- changes, and marks the other waiting steps of that overview "unchanged: checked together". A check of the same overview that
-- is already running or in review is never duplicated: later steps wait for it.
CREATE OR REPLACE FUNCTION studio.studio_advance_knowledge_cascade(p_location text,p_chain uuid,p_route jsonb DEFAULT NULL,p_retry boolean DEFAULT false)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c studio.studio_knowledge_cascades%rowtype; prev studio.studio_knowledge_cascades%rowtype; route jsonb;
 source_text text; cur_levels jsonb; cited boolean; snap jsonb; j uuid; review_id uuid; req uuid:=gen_random_uuid();
 tname text; upstream jsonb; upstream_text text; prev_levels jsonb; has_prev boolean;
 covered uuid[]:='{}'; k integer; per integer; comb_before text; comb_after text; peer record; peer_levels jsonb;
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
     reason=CASE WHEN prev.reason LIKE 'Checked together%' THEN prev.reason
       ELSE 'The parent overview did not change, so the subject overview still holds.' END,updated_at=clock_timestamp() WHERE id=c.id;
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
 IF c.batch_id IS NOT NULL AND c.step_kind IN ('parent','subject') THEN
   -- Chains lock first, then the batch, always in that order.
   PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-cascade-batch:'||c.batch_id::text,0));
   IF EXISTS (SELECT 1 FROM studio.studio_knowledge_cascade_batches b WHERE b.id=c.batch_id AND b.sealed_at IS NULL
       AND b.created_at>clock_timestamp()-interval '5 minutes') THEN
     UPDATE studio.studio_knowledge_cascades SET updated_at=clock_timestamp() WHERE id=c.id;
     RETURN 'batch_open';
   END IF;
   IF EXISTS (
     SELECT 1 FROM studio.studio_knowledge_cascades p
     WHERE p.location_id=p_location AND p.batch_id=c.batch_id AND p.step_kind=c.step_kind AND p.target_id=c.target_id AND p.id<>c.id
       AND (p.status IN ('queued','review') OR p.status='waiting' AND EXISTS (
         SELECT 1 FROM studio.studio_knowledge_cascades e WHERE e.chain_id=p.chain_id AND e.step<p.step AND e.status IN ('waiting','queued','review')))
   ) THEN
     UPDATE studio.studio_knowledge_cascades SET updated_at=clock_timestamp() WHERE id=c.id;
     RETURN 'waiting_peers';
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
 comb_before:=c.before_text;
 comb_after:=c.after_text;
 IF c.batch_id IS NOT NULL AND c.step_kind IN ('parent','subject') THEN
   -- Waiting steps of the same overview whose earlier step changed something ride along on this one check. A row another
   -- session holds is left to run its own check later.
   SELECT coalesce(array_agg(s.id ORDER BY s.id),'{}') INTO covered FROM (
     SELECT p.id FROM studio.studio_knowledge_cascades p
     WHERE p.location_id=p_location AND p.batch_id=c.batch_id AND p.step_kind=c.step_kind AND p.target_id=c.target_id
       AND p.id<>c.id AND p.status='waiting'
       AND (SELECT e.status FROM studio.studio_knowledge_cascades e WHERE e.chain_id=p.chain_id AND e.step<p.step ORDER BY e.step DESC LIMIT 1)
         = ANY(CASE WHEN c.step_kind='parent' THEN ARRAY['applied','unchanged'] ELSE ARRAY['applied'] END)
     ORDER BY p.id FOR UPDATE OF p SKIP LOCKED) s;
   k:=cardinality(covered)+1;
   IF k>1 THEN
     per:=greatest(300,3000/k);
     comb_before:='';
     comb_after:='';
     upstream_text:=coalesce(upstream_text,'');
     FOR peer IN
       SELECT row_number() OVER (ORDER BY x.ord,x.id) AS n,x.* FROM (
         SELECT 0 AS ord,c.id,c.chain_id,c.step,c.before_text,c.after_text
         UNION ALL
         SELECT 1,p.id,p.chain_id,p.step,p.before_text,p.after_text FROM studio.studio_knowledge_cascades p WHERE p.id=ANY(covered)
       ) x ORDER BY x.ord,x.id
     LOOP
       comb_before:=comb_before||CASE WHEN comb_before='' THEN '' ELSE E'\n\n' END||'[Change '||peer.n||' of '||k||'] '||coalesce(left(studio.studio_strip_citation_tokens(peer.before_text),per),'(new)');
       comb_after:=comb_after||CASE WHEN comb_after='' THEN '' ELSE E'\n\n' END||'[Change '||peer.n||' of '||k||'] '||coalesce(left(studio.studio_strip_citation_tokens(peer.after_text),per),'(removed)');
       IF peer.id<>c.id THEN
         SELECT l.levels INTO peer_levels FROM studio.studio_knowledge_cascades e
           JOIN studio.studio_knowledge_reading_levels l ON l.location_id=e.location_id AND l.target_kind=e.target_kind AND l.target_id=e.target_id
          WHERE e.chain_id=peer.chain_id AND e.step<peer.step ORDER BY e.step DESC LIMIT 1;
         IF peer_levels IS NOT NULL THEN
           upstream_text:=left(concat_ws(' ',upstream_text,peer_levels->>'headline',
             (SELECT string_agg(b,' ') FROM jsonb_array_elements_text(studio.studio_reading_level_plain_bullets(peer_levels)->'bullets') b)),4000);
         END IF;
       END IF;
     END LOOP;
   END IF;
 END IF;
 cited:=cardinality(studio.studio_reading_level_citation_ids(source_text))>0;
 snap:=jsonb_build_object('mode','knowledge_reading_levels','targetKind',c.target_kind,'targetId',c.target_id,
   'subjectId',c.subject_id,'parentId',NULL,'backfill',false,'direction','derive',
   'text',CASE WHEN cited THEN source_text ELSE studio.studio_strip_citation_tokens(source_text) END,
   'levels',cur_levels,'parent',NULL,
   'cascade',jsonb_build_object('id',c.id,'chain',c.chain_id,'step',c.step_kind,'insightId',c.insight_id,
     'name',tname,'before',left(studio.studio_strip_citation_tokens(comb_before),3000),
     'after',left(studio.studio_strip_citation_tokens(comb_after),3000),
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
 IF cardinality(covered)>0 THEN
   UPDATE studio.studio_knowledge_cascades SET status='unchanged',decision='unchanged',
     reason='Checked together with the other changes to this overview.',updated_at=clock_timestamp() WHERE id=ANY(covered);
 END IF;
 INSERT INTO studio.studio_knowledge_reading_levels(location_id,target_kind,target_id,state,job_id,actor,app)
 VALUES(p_location,c.target_kind,c.target_id,'derive',j,c.actor,c.app)
 ON CONFLICT(location_id,target_kind,target_id) DO UPDATE SET job_id=j,actor=c.actor,app=c.app,updated_at=clock_timestamp(),
   state=CASE WHEN studio.studio_knowledge_reading_levels.state IN ('review','skipped') THEN 'derive' ELSE studio.studio_knowledge_reading_levels.state END;
 RETURN 'queued';
END $$;

-- The sweep takes the longest-waiting chains first, so a large batch held for its peers cannot starve the others.
CREATE OR REPLACE FUNCTION studio.studio_due_knowledge_cascades()
RETURNS TABLE(location_id text,chain_id uuid,actor text,app text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT due.location_id,due.chain_id,due.actor,due.app FROM (
   SELECT DISTINCT ON (c.chain_id) c.location_id,c.chain_id,c.actor,c.app,c.updated_at
   FROM studio.studio_knowledge_cascades c
   WHERE c.status='waiting' AND c.updated_at<clock_timestamp()-interval '20 seconds'
     AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_cascades p WHERE p.chain_id=c.chain_id AND p.step<c.step
       AND p.status NOT IN ('applied','unchanged','skipped'))
   ORDER BY c.chain_id,c.step
 ) due ORDER BY due.updated_at,due.chain_id LIMIT 24;
$$;

REVOKE ALL ON FUNCTION
 studio.studio_open_knowledge_cascade_batch(text,text,text),
 studio.studio_seal_knowledge_cascade_batch(text,text,text,uuid)
 FROM PUBLIC,service_role;
GRANT EXECUTE ON FUNCTION
 studio.studio_open_knowledge_cascade_batch(text,text,text),
 studio.studio_seal_knowledge_cascade_batch(text,text,text,uuid)
 TO service_role;
