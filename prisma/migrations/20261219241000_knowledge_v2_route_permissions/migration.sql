-- Bind the account's permission to the current membership. Rejoining requires a new grant.
ALTER TABLE studio.studio_knowledge_subscription_optins ADD COLUMN membership_id text;

UPDATE studio.studio_knowledge_subscription_optins o SET membership_id=m.id
FROM studio.studio_location_members m
WHERE (m.location_id,m.location_app,m.clerk_user_id)=(o.location_id,o.app,o.clerk_user_id);

CREATE OR REPLACE FUNCTION studio.studio_set_knowledge_subscription_optin(p_location text,p_app text,p_user text,p_enabled boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE member_id text;
BEGIN
  IF p_enabled IS NULL THEN RAISE EXCEPTION 'Invalid opt-in request' USING ERRCODE='22023'; END IF;
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,false);
  SELECT id INTO STRICT member_id FROM studio.studio_location_members
  WHERE (location_id,location_app,clerk_user_id)=(p_location,p_app,p_user);
  IF p_enabled THEN
    INSERT INTO studio.studio_knowledge_subscription_optins(location_id,app,clerk_user_id,membership_id)
    VALUES(p_location,p_app,p_user,member_id)
    ON CONFLICT (location_id,app,clerk_user_id) DO UPDATE SET
      revoked_at=NULL,opted_in_at=clock_timestamp(),membership_id=excluded.membership_id
    WHERE studio_knowledge_subscription_optins.revoked_at IS NOT NULL
       OR studio_knowledge_subscription_optins.membership_id IS DISTINCT FROM excluded.membership_id;
  ELSE
    UPDATE studio.studio_knowledge_subscription_optins SET revoked_at=clock_timestamp()
    WHERE (location_id,app,clerk_user_id)=(p_location,p_app,p_user) AND revoked_at IS NULL;
  END IF;
  RETURN jsonb_build_object('optedIn',p_enabled);
END $$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_subscription_optin_owners(p_location text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT coalesce(jsonb_agg(DISTINCT o.clerk_user_id ORDER BY o.clerk_user_id),'[]')
  FROM studio.studio_knowledge_subscription_optins o
  JOIN studio.studio_location_members m ON (m.location_id,m.location_app,m.clerk_user_id,m.id)=
    (o.location_id,o.app,o.clerk_user_id,o.membership_id)
  WHERE o.location_id=p_location AND o.revoked_at IS NULL
$$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_subscription_admits(
  p_location text,p_device_app text,p_device_owner text,p_job_app text,p_job_actor text
) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT p_device_app=p_job_app AND EXISTS (
    SELECT FROM studio.studio_location_members a
    WHERE (a.location_id,a.location_app,a.clerk_user_id)=(p_location,p_job_app,p_job_actor)
  ) AND EXISTS (
    SELECT FROM studio.studio_location_members m
    WHERE (m.location_id,m.location_app,m.clerk_user_id)=(p_location,p_device_app,p_device_owner)
      AND (p_device_owner=p_job_actor OR EXISTS (
        SELECT FROM studio.studio_knowledge_subscription_optins o
        WHERE (o.location_id,o.app,o.clerk_user_id,o.membership_id)=(m.location_id,m.location_app,m.clerk_user_id,m.id)
          AND o.revoked_at IS NULL
      ))
  )
$$;

-- Choose from ready devices across both owners and provider kinds. The configured provider comes first.
-- Prefer the requester within that provider. A busy Mac does not stop another eligible Mac from running it.
CREATE FUNCTION studio.studio_pick_knowledge_agent_device(
  p_location text,p_app text,p_actor text,p_capability text,p_versions text[]
)
RETURNS uuid LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT d.id FROM studio.studio_devices d
  CROSS JOIN LATERAL (SELECT studio.studio_knowledge_agent_route(d) AS plan) r
  WHERE (d.location_id,d.app)=(p_location,p_app)
    AND d.report->>p_capability=ANY(p_versions)
    AND (d.created_by=p_actor OR p_capability='knowledgeAgentPasteVersion')
    AND studio.studio_knowledge_device_may_run(d,p_app,p_actor)
    AND r.plan#>>'{candidates,0,kind}' IS NOT NULL
    AND NOT EXISTS (SELECT FROM studio.studio_jobs j WHERE j.device_id=d.id
      AND j.status='running' AND j.lease_expires_at>statement_timestamp())
  ORDER BY array_position(studio.studio_location_ai_chain(p_location),r.plan#>>'{candidates,0,kind}'),
    (d.created_by=p_actor) DESC,d.seen_at DESC,d.id
  LIMIT 1
$$;

CREATE FUNCTION studio.studio_pick_knowledge_paste_device(p_location text,p_app text,p_actor text)
RETURNS uuid LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT studio.studio_pick_knowledge_agent_device(p_location,p_app,p_actor,'knowledgeAgentPasteVersion',ARRAY['2'])
$$;

-- Lock both current memberships and the grant. Bind the lease to its exact grant so revoke/regrant cannot restore it.
-- The job's requesting identity and source version remain the only scope for evidence reads and writes.
CREATE FUNCTION studio.studio_lock_paste_subscription(d studio.studio_devices,j studio.studio_jobs)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE actor text; actor_app text; member_id text; granted_at timestamptz;
BEGIN
  SELECT s.actor_clerk_user_id,s.actor_app INTO actor,actor_app
  FROM studio.studio_knowledge_paste_runs r
  JOIN studio.studio_knowledge_paste_submissions s ON (s.location_id,s.id)=(r.location_id,r.submission_id)
  WHERE (r.location_id,r.job_id,r.version_id)=(j.location_id,j.id,(j.payload->>'sourceRevisionId')::uuid)
    AND (s.id,s.subject_id,s.topic_id)=((j.payload->>'pasteSubmissionId')::uuid,
      (j.payload->>'subjectId')::uuid,(j.payload->>'topicId')::uuid);
  IF NOT FOUND OR j.location_id<>d.location_id OR j.device_id IS DISTINCT FROM d.id
    OR actor IS DISTINCT FROM j.created_by_clerk_user_id OR actor_app IS DISTINCT FROM d.app THEN RETURN NULL; END IF;
  BEGIN
    PERFORM studio.studio_lock_knowledge_actor(j.location_id,actor_app,actor,false);
  EXCEPTION WHEN insufficient_privilege THEN
    RETURN NULL;
  END;
  IF actor=d.created_by THEN RETURN '{}'::jsonb; END IF;
  SELECT id INTO member_id FROM studio.studio_location_members
  WHERE (location_id,location_app,clerk_user_id)=(d.location_id,d.app,d.created_by) FOR SHARE;
  SELECT opted_in_at INTO granted_at FROM studio.studio_knowledge_subscription_optins
  WHERE (location_id,app,clerk_user_id,membership_id)=(d.location_id,d.app,d.created_by,member_id)
    AND revoked_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('subscriptionGrantAt',extract(epoch FROM granted_at));
END $$;

REVOKE ALL ON FUNCTION studio.studio_pick_knowledge_agent_device(text,text,text,text,text[]),
  studio.studio_pick_knowledge_paste_device(text,text,text),
  studio.studio_lock_paste_subscription(studio.studio_devices,studio.studio_jobs) FROM PUBLIC,anon,authenticated,service_role;

-- Keep SQL admission in the same funding groups and Location order as resolveAiRoute.
CREATE FUNCTION studio.studio_preference_candidates(p_location text,p_candidates jsonb,p_allow_paid boolean)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT coalesce(jsonb_agg(c.step ORDER BY (c.step->>'kind' IN ('openai_key','gemini_key')), k.ordinal),'[]')
  FROM unnest(studio.studio_location_ai_chain(p_location)) WITH ORDINALITY AS k(kind,ordinal)
  JOIN jsonb_array_elements(p_candidates) AS c(step) ON c.step->>'kind'=k.kind
  WHERE p_allow_paid OR k.kind NOT IN ('openai_key','gemini_key')
$$;
REVOKE ALL ON FUNCTION studio.studio_preference_candidates(text,jsonb,boolean) FROM PUBLIC,anon,authenticated,service_role;

DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_prepare_knowledge_paste_claim(studio.studio_devices)'::regprocedure);
  patched:=replace(def,$old$AND jobs.created_by_clerk_user_id = s.actor_clerk_user_id$old$,
    $new$AND jobs.created_by_clerk_user_id = s.actor_clerk_user_id
    AND d.id = studio.studio_pick_knowledge_paste_device(s.location_id,s.actor_app,s.actor_clerk_user_id)$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing paste device selection'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_agent_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
  patched:=replace(def,'v_job_id uuid;','v_job_id uuid; paste_grant jsonb;');
  IF patched=def THEN RAISE EXCEPTION 'Missing Knowledge dispatch variables'; END IF;
  def:=patched;

  -- Parked foreground questions and setup prefer the first eligible provider across the requester's devices.
  patched:=replace(def,$old$       AND (execution_target='device' OR payload ?| ARRAY['setupOutlineVersion','answerVersion'])$old$,
    $new$       AND CASE WHEN payload ? 'answerVersion' THEN d.id=studio.studio_pick_knowledge_agent_device(
              d.location_id,d.app,created_by_clerk_user_id,'knowledgeAgentAnswerVersion',
              CASE WHEN payload->>'answerVersion'='1' THEN ARRAY['1','2'] ELSE ARRAY['2'] END)
            WHEN payload ? 'setupOutlineVersion' THEN d.id=studio.studio_pick_knowledge_agent_device(
              d.location_id,d.app,created_by_clerk_user_id,'knowledgeAgentSetupOutlineVersion',ARRAY['1'])
            ELSE true END
       AND (execution_target='device' OR payload ?| ARRAY['setupOutlineVersion','answerVersion'])$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing parked Knowledge dispatch selector'; END IF;
  def:=patched;

  -- Only paste uses the delegated route. Require the exact submission and keep the requester as job actor.
  patched:=replace(def,$old$AND studio.studio_knowledge_device_may_run(d,s.actor_app,s.actor_clerk_user_id)))$old$,
    $new$AND studio.studio_knowledge_device_may_run(d,s.actor_app,s.actor_clerk_user_id)
             AND d.id=studio.studio_pick_knowledge_paste_device(s.location_id,s.actor_app,s.actor_clerk_user_id)))$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing paste dispatch selector'; END IF;
  def:=patched;

  patched:=replace(def,$old$       IF FOUND THEN
         UPDATE studio.studio_jobs SET status='running'$old$,$new$       IF FOUND THEN
         IF j.payload ? 'pasteSubmissionId' THEN
           paste_grant:=studio.studio_lock_paste_subscription(d,j);
           IF paste_grant IS NULL THEN RETURN '[]'::jsonb; END IF;
         END IF;
         UPDATE studio.studio_jobs SET status='running'$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing paste dispatch grant lock'; END IF;
  def:=patched;

  -- Re-resolve the operation's subscription plan for a new lease, including retry.
  patched:=replace(def,$old$route=CASE WHEN j.payload ?| ARRAY['setupOutlineVersion','answerVersion'] OR EXISTS (SELECT 1 FROM studio.studio_knowledge_imports i WHERE i.location_id=j.location_id
             AND j.id IN (i.body_job_id,i.slides_job_id)) THEN studio.studio_knowledge_agent_route(d) ELSE j.route END,$old$,
    $new$route=studio.studio_knowledge_agent_route(d)||coalesce(paste_grant,'{}'::jsonb),$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing Knowledge route refresh'; END IF;
  def:=patched;

  -- Match paste protocol by the lease's device and Location first. A revoked grant returns lease lost and cannot fall through.
  patched:=replace(def,$old$(created_by_clerk_user_id=d.created_by OR payload ? 'pasteSubmissionId' AND studio.studio_knowledge_subscription_admits(
           d.location_id,d.app,d.created_by,(SELECT sub.actor_app FROM studio.studio_knowledge_paste_submissions sub
             WHERE sub.location_id=d.location_id AND sub.id=(payload->>'pasteSubmissionId')::uuid),created_by_clerk_user_id))
       AND execution_target='device' AND kind='studio.knowledge_agent') THEN$old$,
    $new$(created_by_clerk_user_id=d.created_by OR payload ? 'pasteSubmissionId')
       AND execution_target='device' AND kind='studio.knowledge_agent') THEN$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing Knowledge lease scope'; END IF;
  def:=patched;

  patched:=replace(def,$old$       IF j.status='succeeded'$old$,$new$       IF j.payload ? 'pasteSubmissionId' THEN
         paste_grant:=studio.studio_lock_paste_subscription(d,j);
         IF paste_grant IS NULL OR paste_grant->'subscriptionGrantAt' IS DISTINCT FROM j.route->'subscriptionGrantAt' THEN
           IF tool_mode THEN RAISE EXCEPTION 'Subscription permission changed. Wait for a new lease.' USING ERRCODE='KA008'; END IF;
           RETURN CASE WHEN p_operation='fail' THEN to_jsonb('lease_lost'::text) ELSE 'false'::jsonb END;
         END IF;
       END IF;
       IF j.status='succeeded'$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing Knowledge lease authority fence'; END IF;
  EXECUTE patched;


  -- The empty queue check authorizes the paired member. Operation-specific gates still run when there is work.
  def:=pg_get_functiondef('studio.studio_priority_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
  patched:=replace(def,$old$    perform studio.studio_lock_ai_manager(d.location_id,d.app,d.created_by);
    return '[]'::jsonb;$old$,$new$    perform studio.studio_lock_knowledge_actor(d.location_id,d.app,d.created_by,false);
    return '[]'::jsonb;$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing idle device membership gate'; END IF;
  EXECUTE patched;

  -- A manual paste retry queues the request for fresh admission. The old device and grant have no authority over it.
  def:=pg_get_functiondef('studio.studio_member_job_action(text,text,text,uuid,text)'::regprocedure);
  patched:=replace(def,$old$  v_device_id uuid;$old$,$new$  v_device_id uuid; paste_job boolean;$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing retry route variables'; END IF;
  def:=patched;
  patched:=replace(def,$old$select execution_target,device_id into v_target,v_device_id$old$,
    $new$select execution_target,device_id,payload ? 'pasteSubmissionId' into v_target,v_device_id,paste_job$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing retry route lookup'; END IF;
  def:=patched;
  patched:=replace(def,$old$if p_action = 'retry' and v_target = 'device' then$old$,
    $new$if p_action='retry' AND paste_job THEN
    PERFORM studio.studio_lock_knowledge_actor(p_location_id,p_actor_app,p_clerk_user_id,false);
  elsif p_action = 'retry' and v_target = 'device' then$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing paste retry membership'; END IF;
  def:=patched;
  patched:=replace(def,$old$  if p_action = 'retry' and v_job.status = 'failed' then$old$,
    $new$  IF p_action='retry' AND paste_job THEN
    IF v_job.created_by_clerk_user_id IS DISTINCT FROM p_clerk_user_id THEN
      RAISE EXCEPTION 'Only the requesting account can retry this paste' USING ERRCODE='42501';
    END IF;
  END IF;
  if p_action = 'retry' and v_job.status = 'failed' then$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing paste retry actor fence'; END IF;
  def:=patched;
  patched:=replace(def,$old$attempts=0, run_after=pg_catalog.now(), finished_at=null$old$,
    $new$attempts=0, run_after=CASE WHEN paste_job THEN 'infinity'::timestamptz ELSE pg_catalog.now() END,
      route=CASE WHEN paste_job THEN NULL ELSE route END,
      lease_token=CASE WHEN paste_job THEN NULL ELSE lease_token END, finished_at=null$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing paste retry reset'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_admit_text_route_before_synthesis(text,text,text,uuid,jsonb,jsonb,text)'::regprocedure);
  patched:=replace(def,$old$ select * into run from studio.studio_idea_reviews$old$,
    $new$ p_route:=jsonb_set(p_route,'{candidates}',studio.studio_preference_candidates(p_location,p_route->'candidates',true));
 n:=jsonb_array_length(p_route->'candidates');
 select * into run from studio.studio_idea_reviews$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing Studio text route admission'; END IF;
  def:=patched;
  patched:=replace(def,$old$coalesce(c->>'model',d.desired_config->>'textModel',CASE$old$,
    $new$coalesce(c->>'model',CASE WHEN d.desired_config->>'textProvider'=p THEN d.desired_config->>'textModel' END,CASE$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing Studio text model binding'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_admit_knowledge_synthesis(text,text,text,uuid,uuid,jsonb,text)'::regprocedure);
  patched:=replace(def,$old$ FOR step,ordinal IN$old$,$new$ p_route:=jsonb_set(p_route,'{candidates}',studio.studio_preference_candidates(p_location,p_route->'candidates',true));
 FOR step,ordinal IN$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing Knowledge synthesis admission'; END IF;
  EXECUTE patched;

  -- Triage sends one selected route at a time. The existing command still fences old callers.
  def:=pg_get_functiondef('studio.studio_request_knowledge_triage(text,text,text,text,uuid,text,jsonb,jsonb,bigint,text)'::regprocedure);
  patched:=replace(def,$old$p_nonce text)$old$,$new$p_nonce text, p_kind text)$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing triage route selector argument'; END IF;
  def:=patched;
  patched:=replace(def,$old$ ORDER BY d.seen_at DESC,d.id LIMIT 1;$old$,
    $new$   AND (p_kind IS NULL OR r.plan#>>'{candidates,0,kind}'=p_kind)
 ORDER BY array_position(studio.studio_location_ai_chain(p_location),r.plan#>>'{candidates,0,kind}'),d.seen_at DESC,d.id LIMIT 1;$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing triage route selector'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_admit_knowledge_curator_batches(uuid,text,uuid,jsonb,jsonb)'::regprocedure);
  patched:=replace(def,$old$ FOR batch IN$old$,$new$ p_route:=jsonb_set(p_route,'{candidates}',studio.studio_preference_candidates(j.location_id,p_route->'candidates',false));
 IF coalesce(jsonb_array_length(p_route->'candidates'),0)=0 THEN
   RAISE EXCEPTION 'No unattended Curator route is available' USING ERRCODE='P2020';
 END IF;
 FOR batch IN$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing Curator funding guard'; END IF;
  EXECUTE patched;

  -- Scheduled brief regeneration can use only its recorded actor's subscription or Location ChatGPT.
  def:=pg_get_functiondef('studio.studio_claim_topic_knowledge_synthesis(text,uuid,text,text,jsonb)'::regprocedure);
  patched:=replace(def,$old$'chatgpt_subscription','openai_key','device_codex','device_claude'$old$,
    $new$'chatgpt_subscription','device_codex','device_claude'$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing scheduled synthesis funding guard'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_claim_knowledge_synthesis(text,integer,jsonb)'::regprocedure);
  patched:=replace(def,$old$studio.studio_enqueue_knowledge_synthesis_job(p_location,c.topic_id,NULL,NULL,p_route,false)$old$,
    $new$studio.studio_enqueue_knowledge_synthesis_job(p_location,c.topic_id,NULL,NULL,
      jsonb_set(p_route,'{candidates}',studio.studio_preference_candidates(p_location,p_route->'candidates',false)),false)$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing bulk synthesis funding fence'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_start_import_knowledge(uuid,text,uuid,jsonb)'::regprocedure);
  patched:=replace(def,$old$ IF watch IS NOT NULL AND p_route IS NOT NULL AND p_route->'candidates'='[]'::jsonb THEN$old$,
    $new$ IF watch IS NOT NULL AND p_route IS NOT NULL THEN
   p_route:=jsonb_set(p_route,'{candidates}',studio.studio_preference_candidates(j.location_id,p_route->'candidates',false));
 END IF;
 IF watch IS NOT NULL AND p_route IS NOT NULL AND p_route->'candidates'='[]'::jsonb THEN$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing watch extraction funding fence'; END IF;
  EXECUTE patched;
END $migration$;


REVOKE ALL ON FUNCTION studio.studio_request_knowledge_triage(text,text,text,text,uuid,text,jsonb,jsonb,bigint,text,text)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_request_knowledge_triage(text,text,text,text,uuid,text,jsonb,jsonb,bigint,text,text)
  TO service_role;

CREATE OR REPLACE FUNCTION studio.studio_request_knowledge_triage(p_location text,p_app text,p_user text,p_target text,p_outline uuid,p_scope text,
 p_items jsonb,p_rules jsonb,p_rules_version bigint,p_nonce text) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT studio.studio_request_knowledge_triage(p_location,p_app,p_user,p_target,p_outline,p_scope,p_items,p_rules,p_rules_version,p_nonce,NULL)
$$;
