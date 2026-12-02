-- Phase 12: background agent triage from the schedule sweep, and prompt chaining of a conversation backfill.
-- Migrate-only safe: new table and functions, plus one function replaced in place. Nothing is rewritten.
BEGIN;

-- Remembers when a scope was last swept so an idle or unroutable scope is not re-read every five minutes.
CREATE TABLE IF NOT EXISTS studio.studio_knowledge_triage_sweep (
  location_id text NOT NULL REFERENCES public."Location"(id) ON DELETE CASCADE,
  scope_id text NOT NULL CHECK(scope_id='updates' OR scope_id ~ '^[0-9a-f-]{36}$'),
  state text NOT NULL CHECK(state IN ('done','retry')),
  next_try_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(location_id,scope_id)
);
ALTER TABLE studio.studio_knowledge_triage_sweep ENABLE ROW LEVEL SECURITY;

-- Scopes with saved preferences and something still undecided. The actor is the person who last saved preferences (updates)
-- or the person who owns the review (outlines). A changed preference makes every scope due again.
CREATE OR REPLACE FUNCTION studio.studio_due_knowledge_triage(p_limit integer) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 WITH prefs AS (
   SELECT location_id,max(updated_at) AS changed,(array_agg(updated_by ORDER BY updated_at DESC))[1] AS actor
   FROM studio.studio_knowledge_triage_preferences WHERE jsonb_array_length(rules)>0 GROUP BY location_id
 ), due AS (
   SELECT p.location_id,'updates'::text AS target,NULL::uuid AS outline_id,
     (SELECT d.app FROM studio.studio_devices d WHERE d.location_id=p.location_id AND d.created_by=p.actor AND d.revoked_at IS NULL
        ORDER BY d.seen_at DESC NULLS LAST LIMIT 1) AS app,p.actor,NULL::uuid AS subject_id,0 AS rank,clock_timestamp() AS created_at
   FROM prefs p
   WHERE EXISTS(SELECT 1 FROM studio.studio_knowledge_updates u
       LEFT JOIN studio.studio_knowledge_update_triage t ON t.location_id=u.location_id AND t.update_id=u.id
       WHERE u.location_id=p.location_id AND u.status='proposed' AND u.action<>'contradict' AND t.update_id IS NULL)
     AND NOT EXISTS(SELECT 1 FROM studio.studio_knowledge_triage_sweep s WHERE s.location_id=p.location_id AND s.scope_id='updates'
       AND s.next_try_at>clock_timestamp() AND s.updated_at>=p.changed)
   UNION ALL
   SELECT o.location_id,'outline',o.id,o.actor_app,o.actor_id,
     (SELECT w.subject_id FROM studio.studio_knowledge_watches w WHERE w.location_id=o.location_id AND w.id::text=o.request->>'watchId'),1,o.created_at
   FROM studio.studio_knowledge_outlines o JOIN prefs p ON p.location_id=o.location_id
   WHERE o.created_at>clock_timestamp()-interval '14 days'
     AND EXISTS(SELECT 1 FROM studio.studio_idea_reviews r WHERE r.location_id=o.location_id AND r.workflow='knowledge_extract'
       AND r.snapshot->>'mode'='outline' AND r.snapshot->>'inputId'=o.id::text AND r.result IS NOT NULL)
     AND NOT EXISTS(SELECT 1 FROM studio.studio_knowledge_triage_sweep s WHERE s.location_id=o.location_id AND s.scope_id=o.id::text
       AND s.next_try_at>clock_timestamp() AND s.updated_at>=p.changed)
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('location_id',location_id,'target',target,'outline_id',outline_id,'app',app,'actor',actor,'subject_id',subject_id)
   ORDER BY rank,created_at DESC),'[]'::jsonb)
 FROM (SELECT * FROM due ORDER BY rank,created_at DESC LIMIT greatest(1,least(coalesce(p_limit,10),40))) x
$$;

CREATE OR REPLACE FUNCTION studio.studio_mark_knowledge_triage_sweep(p_location text,p_scope text,p_state text,p_retry_seconds integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_state NOT IN ('done','retry') OR (p_scope<>'updates' AND p_scope !~ '^[0-9a-f-]{36}$') THEN
   RAISE EXCEPTION 'Invalid triage sweep' USING ERRCODE='22023';
 END IF;
 INSERT INTO studio.studio_knowledge_triage_sweep(location_id,scope_id,state,next_try_at)
 VALUES(p_location,p_scope,p_state,clock_timestamp()+CASE WHEN p_state='done' THEN interval '6 hours'
   ELSE make_interval(secs=>greatest(60,least(coalesce(p_retry_seconds,900),86400))) END)
 ON CONFLICT(location_id,scope_id) DO UPDATE SET state=excluded.state,next_try_at=excluded.next_try_at,updated_at=clock_timestamp();
END $$;

REVOKE ALL ON FUNCTION studio.studio_due_knowledge_triage(integer),studio.studio_mark_knowledge_triage_sweep(text,text,text,integer) FROM PUBLIC,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_due_knowledge_triage(integer),studio.studio_mark_knowledge_triage_sweep(text,text,text,integer) TO service_role;

CREATE OR REPLACE FUNCTION studio.studio_record_knowledge_watch_check(
 p_location text,p_watch uuid,p_token uuid,p_worker_lease uuid,p_fingerprint text,p_error text,p_cursor text DEFAULT NULL,p_frontier jsonb DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w studio.studio_knowledge_watches%rowtype; state jsonb; failures integer; changed boolean; quick boolean; chained uuid; next_job uuid;
BEGIN
 -- Even a revoked original actor may have a failed scheduled check recorded. No content write is allowed on that path.
 BEGIN
   w:=studio.studio_lock_knowledge_watch(p_location,p_watch,p_token,p_worker_lease);
 EXCEPTION WHEN insufficient_privilege THEN
   IF p_error IS NULL THEN RAISE; END IF;
   SELECT * INTO w FROM studio.studio_knowledge_watches WHERE location_id=p_location AND id=p_watch AND enabled
     AND target#>>'{_watch,token}'=p_token::text AND (target#>>'{_watch,leaseUntil}')::timestamptz>clock_timestamp()
     AND EXISTS(SELECT 1 FROM studio.studio_jobs WHERE location_id=p_location AND kind='studio.knowledge_watch'
       AND idempotency_key='knowledge-watch:'||p_token AND status='running'
       AND lease_token=p_worker_lease AND lease_expires_at>clock_timestamp()) FOR UPDATE;
 END;
 IF w.id IS NULL OR p_worker_lease IS NULL THEN RETURN '{"accepted":false}'::jsonb; END IF;
 IF p_error IS NULL AND (p_fingerprint IS NULL OR p_fingerprint !~ '^[a-f0-9]{64}$') THEN
   RAISE EXCEPTION 'Invalid fingerprint' USING ERRCODE='22023';
 END IF;
 quick:=coalesce(w.target#>>'{_watch,quickTest}'='true',false);
 failures:=CASE WHEN p_error IS NULL THEN 0 ELSE least(8,coalesce((w.target#>>'{_watch,failures}')::integer,0)+1) END;
 changed:=p_error IS NULL AND p_fingerprint IS DISTINCT FROM w.last_fingerprint;
 state:=((w.target->'_watch')-'token'-'leaseUntil'-'quickTest')||jsonb_build_object('failures',failures);
 IF p_cursor IS NOT NULL THEN
   state:=state||jsonb_build_object('cursor',left(p_cursor,2048));
   IF w.source_type='repository_docs' THEN
     state:=CASE WHEN p_cursor='' THEN state-'repoSince'
       ELSE state||jsonb_build_object('repoSince',coalesce(state->>'repoSince',w.last_checked_at::text,'initial')) END;
   END IF;
 END IF;
 IF p_frontier IS NOT NULL THEN
   IF jsonb_typeof(p_frontier)<>'array' OR jsonb_array_length(p_frontier)>200 OR octet_length(p_frontier::text)>450000 THEN
     RAISE EXCEPTION 'Invalid crawl frontier' USING ERRCODE='22023';
   END IF;
   state:=state||jsonb_build_object('frontier',p_frontier);
 END IF;
 UPDATE studio.studio_knowledge_watches SET
   target=jsonb_set(target,'{_watch}',state),last_checked_at=clock_timestamp(),
   last_fingerprint=CASE WHEN changed THEN p_fingerprint ELSE last_fingerprint END,last_error=left(p_error,300),
   next_run_at=CASE WHEN quick THEN next_run_at ELSE clock_timestamp()+CASE
     WHEN source_type='agent_conversations' AND p_cursor='more' AND failures=0 THEN interval '45 seconds'
     WHEN failures=0 AND source_type='repository_docs' AND coalesce(p_cursor,'')<>'' THEN interval '5 minutes'
     WHEN failures=0 THEN make_interval(hours=>cadence_hours)
     ELSE make_interval(mins=>least(cadence_hours*60,5*(1<<(failures-1)))) END END
 WHERE location_id=p_location AND id=p_watch;
 -- A conversation backlog chains the next batch after a short spacing instead of waiting for the 5-minute sweep.
 -- One watch has at most one queued or running check: the new check carries a fresh token and lease, and starts no earlier than 45 seconds from now.
 IF NOT quick AND failures=0 AND w.source_type='agent_conversations' AND p_cursor='more' THEN
   SELECT * INTO w FROM studio.studio_knowledge_watches WHERE location_id=p_location AND id=p_watch;
   next_job:=studio.studio_queue_knowledge_watch(w);
   UPDATE studio.studio_jobs SET run_after=clock_timestamp()+interval '45 seconds' WHERE id=next_job AND status='queued';
   chained:=next_job;
 END IF;
 RETURN jsonb_build_object('accepted',true,'changed',changed)||CASE WHEN chained IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('chained',true) END;
END $$;

-- Subject Knowledge chat: new turns are stamped studio.agent.v7. Earlier v6 turns keep their version and stay readable.
CREATE OR REPLACE FUNCTION studio.studio_stamp_knowledge_consumer_prompt() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF NEW.snapshot->>'knowledgeChatVersion'='1' THEN NEW.prompt_version:='studio.agent.v7';
 ELSIF NEW.snapshot->>'knowledgeConsumerVersion'='1' THEN NEW.prompt_version:='studio.agent.v5';
 ELSIF NEW.snapshot ? 'ourBusiness' OR NEW.snapshot->>'researchScope'='internal_and_web' THEN
   NEW.prompt_version:=CASE NEW.prompt_version
      WHEN 'studio.creation.v1' THEN 'studio.creation.v2'
      WHEN 'studio.idea-review.v2' THEN 'studio.idea-review.v3'
      WHEN 'studio.script-brief.v2' THEN 'studio.script-brief.v3'
      ELSE NEW.prompt_version END;
 END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_agent_record_step(p_location text,p_app text,p_actor text,p_turn uuid,p_round integer,p_review uuid,p_observation jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE t studio.studio_agent_turns%rowtype; run studio.studio_idea_reviews%rowtype;
BEGIN
  PERFORM studio.studio_lock_location_member(p_location,p_app,p_actor);
  SELECT * INTO t FROM studio.studio_agent_turns WHERE id=p_turn AND location_id=p_location AND actor_app=p_app AND created_by_clerk_user_id=p_actor FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Message unavailable' USING ERRCODE='40001'; END IF;
  IF t.status<>'running' OR jsonb_array_length(t.rounds)>=p_round THEN RETURN to_jsonb(t); END IF;
  IF p_round NOT BETWEEN 1 AND 4 OR jsonb_array_length(t.rounds)<>p_round-1 THEN RAISE EXCEPTION 'Round out of order' USING ERRCODE='40001'; END IF;
  SELECT * INTO run FROM studio.studio_idea_reviews WHERE id=p_review AND location_id=p_location AND actor_app=p_app AND created_by_clerk_user_id=p_actor
    AND workflow='script_brief' AND prompt_version IN ('studio.agent.v1','studio.agent.v2','studio.agent.v3','studio.agent.v4','studio.agent.v5','studio.agent.v6','studio.agent.v7') AND snapshot#>>'{operation,turnId}'=p_turn::text
    AND snapshot#>>'{operation,round}'=p_round::text AND result IS NOT NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Round result unavailable' USING ERRCODE='40001'; END IF;
  IF run.result->>'step'='tool' THEN
    IF p_observation IS NULL OR jsonb_typeof(p_observation)<>'object' OR octet_length(p_observation::text)>5000 OR p_round>=4 THEN
      RAISE EXCEPTION 'Invalid tool observation' USING ERRCODE='22023';
    END IF;
    UPDATE studio.studio_agent_turns SET updated_at=clock_timestamp(),
      rounds=rounds||jsonb_build_array(jsonb_build_object('round',p_round,'reviewId',p_review,'tool',run.result->'tool','observation',p_observation))
      WHERE id=t.id RETURNING * INTO t;
  ELSIF p_observation->>'lengthRevision'='true' THEN
    -- The reply missed the requested length by a meaningful margin: keep the turn running and ask once more with the measured gap.
    IF jsonb_typeof(p_observation)<>'object' OR octet_length(p_observation::text)>5000 OR p_round>3 THEN
      RAISE EXCEPTION 'Invalid length revision' USING ERRCODE='22023';
    END IF;
    UPDATE studio.studio_agent_turns SET updated_at=clock_timestamp(),
      rounds=rounds||jsonb_build_array(jsonb_build_object('round',p_round,'reviewId',p_review,'tool',NULL,'observation',p_observation))
      WHERE id=t.id RETURNING * INTO t;
  ELSE
    UPDATE studio.studio_agent_turns SET status='done',updated_at=clock_timestamp(),
      rounds=rounds||jsonb_build_array(jsonb_build_object('round',p_round,'reviewId',p_review,'tool',NULL,'observation',NULL)),
      result=run.result-'step'-'tool' WHERE id=t.id RETURNING * INTO t;
  END IF;
  RETURN to_jsonb(t);
END;
$$;

CREATE OR REPLACE FUNCTION studio.studio_apply_knowledge_setup(p_location text,p_app text,p_user text,p_request uuid,p_subject uuid,p_turn uuid,p_index integer,p_undo boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE root studio.studio_knowledge_topics%rowtype; command jsonb; result jsonb; proposal jsonb; plan jsonb;
 topic_name text; created_topic_id uuid; created jsonb:='[]'; old_plan jsonb; child jsonb;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
 command:=jsonb_build_object('actor',p_user,'app',p_app,'action','discovery.setup','subject',p_subject,'turn',p_turn,'index',p_index,'undo',p_undo);
 result:=studio.studio_knowledge_request_replay(p_location,p_request,command);
 IF result IS NOT NULL THEN RETURN result; END IF;
 SELECT * INTO root FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=p_subject AND subject_id=id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Subject unavailable' USING ERRCODE='P0002'; END IF;
 SELECT t.result->'proposals'->p_index INTO proposal FROM studio.studio_agent_turns t
 JOIN studio.studio_idea_reviews r ON r.location_id=t.location_id AND r.id=(t.rounds#>>'{0,reviewId}')::uuid
 WHERE t.location_id=p_location AND t.record_id=p_subject AND t.id=p_turn AND t.status='done'
   AND t.actor_app=p_app AND t.created_by_clerk_user_id=p_user AND p_index=0
   AND r.snapshot#>>'{knowledgeSetup,subjectId}'=p_subject::text AND r.prompt_version IN ('studio.agent.v5','studio.agent.v6','studio.agent.v7');
 IF proposal->>'stage' IS DISTINCT FROM 'Concept' THEN RAISE EXCEPTION 'Setup proposal unavailable' USING ERRCODE='P0002'; END IF;
 IF p_undo THEN
   IF root.setup_application->>'turnId' IS DISTINCT FROM p_turn::text THEN
     RAISE EXCEPTION 'This setup changed' USING ERRCODE='40001';
   END IF;
   plan:=root.setup_application->'plan';
   IF root.payload#>'{subject,lenses}' IS DISTINCT FROM plan->'lenses' OR
      root.payload#>'{subject,goal}' IS DISTINCT FROM plan->'goal' THEN
     RAISE EXCEPTION 'This setup changed' USING ERRCODE='40001';
   END IF;
   FOR child IN SELECT value FROM jsonb_array_elements(root.setup_application->'created') LOOP
     created_topic_id:=(child->>'id')::uuid;
     PERFORM 1 FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=created_topic_id AND parent_id=p_subject
       AND payload->>'name'=child->>'name' FOR UPDATE;
     IF NOT FOUND OR EXISTS (SELECT 1 FROM studio.studio_knowledge_topics WHERE location_id=p_location AND parent_id=created_topic_id)
       OR EXISTS (SELECT 1 FROM studio.studio_knowledge_insights WHERE location_id=p_location AND topic_id=created_topic_id)
       OR EXISTS (SELECT 1 FROM studio.studio_knowledge_updates WHERE location_id=p_location AND topic_id=created_topic_id)
       OR EXISTS (SELECT 1 FROM studio.studio_knowledge_briefs WHERE location_id=p_location AND topic_id=created_topic_id) THEN
       RAISE EXCEPTION 'A proposed topic has since changed or gained Knowledge' USING ERRCODE='40001';
     END IF;
     DELETE FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=created_topic_id;
   END LOOP;
   old_plan:=root.setup_application->'previous';
   UPDATE studio.studio_knowledge_topics SET setup_application=NULL,
     payload=jsonb_set(payload,'{subject}',((payload->'subject')-'goal'::text)||old_plan)
   WHERE location_id=p_location AND id=p_subject;
 ELSE
   IF root.setup_application IS NOT NULL THEN RAISE EXCEPTION 'Undo the current setup first' USING ERRCODE='40001'; END IF;
   plan:=(proposal->>'text')::jsonb;
   IF jsonb_typeof(plan) IS DISTINCT FROM 'object' OR (plan-ARRAY['goal','lenses','topics'])<>'{}'::jsonb
      OR jsonb_typeof(plan->'goal') IS DISTINCT FROM 'string' OR char_length(btrim(plan->>'goal')) NOT BETWEEN 1 AND 400
      OR jsonb_typeof(plan->'lenses') IS DISTINCT FROM 'array' OR jsonb_array_length(plan->'lenses') NOT BETWEEN 1 AND 8
      OR NOT to_jsonb(studio.studio_knowledge_lenses()) @> (plan->'lenses')
      OR jsonb_typeof(plan->'topics') IS DISTINCT FROM 'array' OR jsonb_array_length(plan->'topics') NOT BETWEEN 1 AND 5
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(plan->'topics') x WHERE jsonb_typeof(x)<>'string')
   THEN RAISE EXCEPTION 'Invalid subject plan' USING ERRCODE='22023'; END IF;
   FOR topic_name IN SELECT value FROM jsonb_array_elements_text(plan->'topics') LOOP
     IF EXISTS (SELECT 1 FROM studio.studio_knowledge_topics WHERE location_id=p_location AND parent_id=p_subject
      AND studio.studio_knowledge_topic_key(payload->>'name')=studio.studio_knowledge_topic_key(topic_name)) THEN CONTINUE; END IF;
     created_topic_id:=studio.studio_knowledge_child_topic(p_location,p_subject,p_subject,topic_name,p_app,p_user);
     created:=created||jsonb_build_array(jsonb_build_object('id',created_topic_id,'name',btrim(topic_name)));
   END LOOP;
   UPDATE studio.studio_knowledge_topics SET setup_application=jsonb_build_object(
     'turnId',p_turn,'plan',plan,'created',created,'previous',jsonb_strip_nulls(jsonb_build_object(
       'lenses',payload#>'{subject,lenses}','goal',payload#>'{subject,goal}'))),
     payload=jsonb_set(payload,'{subject}',(payload->'subject')||jsonb_build_object('goal',plan->'goal','lenses',plan->'lenses'))
   WHERE location_id=p_location AND id=p_subject;
 END IF;
 PERFORM studio.studio_mark_knowledge_briefs_stale(p_location,ARRAY[p_subject]);
 result:=jsonb_build_object('turnId',CASE WHEN p_undo THEN NULL ELSE p_turn END);
 INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result) VALUES(p_location,p_request,command,result);
 RETURN result;
END $$;

COMMIT;
