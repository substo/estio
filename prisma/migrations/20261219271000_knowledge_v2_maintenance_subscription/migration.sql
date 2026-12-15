-- Scheduled outline comparisons require their own account and membership grant.
-- Keep the old consent_at as history. It identifies runs admitted under the paste permission.
CREATE TABLE studio.studio_knowledge_maintenance_subscriptions (
 location_id text NOT NULL,
 app text NOT NULL CHECK (app IN ('estio','substo')),
 actor text NOT NULL,
 member_id text NOT NULL,
 grant_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
 revoked_at timestamptz,
 PRIMARY KEY (location_id,app,actor)
);
ALTER TABLE studio.studio_knowledge_maintenance_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio.studio_knowledge_maintenance_runs ADD COLUMN subscription_grant_id uuid;

CREATE FUNCTION studio.studio_knowledge_maintenance_subscription(p_location text,p_app text,p_user text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object(
   'grantId',g.grant_id,
   'canEnable',coalesce(m.role IN ('owner','admin')
     AND studio.studio_knowledge_is_decision_maker(p_location,p_app,p_user),false))
 FROM (VALUES (1)) account(single_row)
 LEFT JOIN studio.studio_location_members m
   ON (m.location_id,m.location_app,m.clerk_user_id)=(p_location,p_app,p_user)
 LEFT JOIN studio.studio_knowledge_maintenance_subscriptions g
   ON (g.location_id,g.app,g.actor,g.member_id)=(m.location_id,m.location_app,m.clerk_user_id,m.id)
   AND g.revoked_at IS NULL
$$;

CREATE FUNCTION studio.studio_set_knowledge_maintenance_subscription(p_location text,p_app text,p_user text,p_enabled boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE member text; member_role text;
BEGIN
 IF p_enabled IS NULL THEN RAISE EXCEPTION 'Invalid subscription permission' USING ERRCODE='22023'; END IF;
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,p_enabled);
 SELECT m.id,m.role INTO STRICT member,member_role FROM studio.studio_location_members m
 WHERE (m.location_id,m.location_app,m.clerk_user_id)=(p_location,p_app,p_user);
 IF p_enabled THEN
   IF member_role<>'owner' THEN
     PERFORM FROM studio.studio_knowledge_decision_makers
     WHERE (location_id,app,clerk_user_id)=(p_location,p_app,p_user) AND revoked_at IS NULL FOR SHARE;
     IF NOT FOUND THEN RAISE EXCEPTION 'A Knowledge decision-maker is required' USING ERRCODE='42501'; END IF;
   END IF;
   INSERT INTO studio.studio_knowledge_maintenance_subscriptions(location_id,app,actor,member_id)
   VALUES(p_location,p_app,p_user,member)
   ON CONFLICT (location_id,app,actor) DO UPDATE
     SET grant_id=excluded.grant_id,member_id=excluded.member_id,revoked_at=NULL
     WHERE studio_knowledge_maintenance_subscriptions.revoked_at IS NOT NULL
       OR studio_knowledge_maintenance_subscriptions.member_id IS DISTINCT FROM excluded.member_id;
 ELSE
   UPDATE studio.studio_knowledge_maintenance_subscriptions SET revoked_at=clock_timestamp()
   WHERE (location_id,app,actor,member_id)=(p_location,p_app,p_user,member) AND revoked_at IS NULL;
 END IF;
 RETURN jsonb_build_object('optedIn',p_enabled);
END $$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_maintenance_authority(r studio.studio_knowledge_maintenance_runs)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT r.consent_at IS NULL
   AND EXISTS (SELECT FROM studio.studio_location_members m
     WHERE (m.location_id,m.location_app,m.clerk_user_id,m.id)=(r.location_id,r.app,r.actor,r.member_id)
       AND m.role=r.member_role
       AND (m.role='owner' OR EXISTS (SELECT FROM studio.studio_knowledge_decision_makers d
        WHERE (d.location_id,d.app,d.clerk_user_id,d.designated_at)=(r.location_id,r.app,r.actor,r.decision_at)
          AND d.revoked_at IS NULL)))
   AND (r.subscription_grant_id IS NULL OR (
     EXISTS (SELECT FROM studio.studio_knowledge_maintenance_subscriptions g
       WHERE (g.location_id,g.app,g.actor,g.member_id,g.grant_id)=(r.location_id,r.app,r.actor,r.member_id,r.subscription_grant_id)
         AND g.revoked_at IS NULL)
     AND EXISTS (SELECT FROM studio.studio_knowledge_synthesis_authorizer(r.location_id,r.subject_id) a
       WHERE (a.app,a.actor)=(r.app,r.actor))))
$$;

CREATE OR REPLACE FUNCTION studio.studio_lock_knowledge_maintenance_authority(r studio.studio_knowledge_maintenance_runs)
RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF NOT studio.studio_knowledge_maintenance_authority(r) THEN RETURN false; END IF;
 PERFORM studio.studio_lock_knowledge_actor(r.location_id,r.app,r.actor,true);
 PERFORM FROM studio.studio_knowledge_decision_makers
   WHERE (location_id,app,clerk_user_id,designated_at)=(r.location_id,r.app,r.actor,r.decision_at) AND revoked_at IS NULL FOR SHARE;
 IF r.subscription_grant_id IS NOT NULL THEN
   PERFORM FROM studio.studio_knowledge_maintenance_subscriptions
   WHERE (location_id,app,actor,member_id,grant_id)=(r.location_id,r.app,r.actor,r.member_id,r.subscription_grant_id)
     AND revoked_at IS NULL FOR SHARE;
   IF NOT FOUND THEN RETURN false; END IF;
 END IF;
 RETURN studio.studio_knowledge_maintenance_authority(r);
EXCEPTION WHEN insufficient_privilege THEN RETURN false;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_maintenance_device(j studio.studio_jobs,d studio.studio_devices)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS (SELECT FROM studio.studio_knowledge_maintenance_runs r
   WHERE (r.location_id,r.job_id,r.app,r.actor)=(j.location_id,j.id,d.app,d.created_by)
     AND (j.location_id,j.device_id,j.created_by_clerk_user_id)=(d.location_id,d.id,d.created_by)
     AND j.payload->>'subjectId'=r.subject_id::text
     AND d.report->>'knowledgeMaintenanceVersion'='1'
     AND studio.studio_knowledge_maintenance_authority(r)
     AND studio.studio_knowledge_maintenance_shared(r.location_id,r.subject_id))
$$;

CREATE FUNCTION studio.studio_lock_knowledge_maintenance_job(j studio.studio_jobs,d studio.studio_devices)
RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
DECLARE r studio.studio_knowledge_maintenance_runs;
BEGIN
 IF NOT studio.studio_knowledge_maintenance_device(j,d) THEN RETURN false; END IF;
 -- The device command holds the job lock. Read the immutable run scope without a second row lock.
 SELECT * INTO STRICT r FROM studio.studio_knowledge_maintenance_runs WHERE job_id=j.id;
 RETURN studio.studio_lock_knowledge_maintenance_authority(r);
END $$;

-- A comparison that lost permission before producing an outcome must not
-- prevent a later eligible attempt. Keep the existing daily limit separately.
CREATE FUNCTION studio.studio_knowledge_maintenance_counts_attempt(r studio.studio_knowledge_maintenance_runs)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT (r.consent_at IS NULL AND r.subscription_grant_id IS NULL)
   OR coalesce(r.outcome IN ('unchanged','applied','dismissed'),false)
   OR studio.studio_knowledge_maintenance_authority(r)
$$;

REVOKE ALL ON TABLE studio.studio_knowledge_maintenance_subscriptions FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION studio.studio_lock_knowledge_maintenance_job(studio.studio_jobs,studio.studio_devices),
 studio.studio_knowledge_maintenance_counts_attempt(studio.studio_knowledge_maintenance_runs)
 FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION studio.studio_knowledge_maintenance_subscription(text,text,text),
 studio.studio_set_knowledge_maintenance_subscription(text,text,text,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION studio.studio_knowledge_maintenance_subscription(text,text,text),
 studio.studio_set_knowledge_maintenance_subscription(text,text,text,boolean) TO service_role;

DO $migration$
DECLARE def text; patched text;
BEGIN
 def:=pg_get_functiondef('studio.studio_knowledge_maintenance_sections_status(text,uuid,text,text,text)'::regprocedure);
 patched:=replace(def,$old$=(p_location,p_subject,s.section_key,h.digest)$old$,
   $new$=(p_location,p_subject,s.section_key,h.digest) AND studio.studio_knowledge_maintenance_counts_attempt(r)$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing maintenance section attempt check'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_knowledge_maintenance_changed(text,uuid)'::regprocedure);
 patched:=replace(def,'(r.location_id,r.subject_id)=(p_location,p_subject)',
   '(r.location_id,r.subject_id)=(p_location,p_subject) AND studio.studio_knowledge_maintenance_counts_attempt(r)');
 IF patched=def THEN RAISE EXCEPTION 'Missing maintenance change threshold check'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_knowledge_maintenance_candidates(integer)'::regprocedure);
 patched:=replace(def,$old$JOIN studio.studio_knowledge_subscription_optins o ON (o.location_id,o.app,o.clerk_user_id)=(t.location_id,a.app,a.actor)
   JOIN studio.studio_location_members m ON (m.location_id,m.location_app,m.clerk_user_id)=(t.location_id,a.app,a.actor)
   WHERE t.id=t.subject_id AND o.revoked_at IS NULL AND o.membership_id=m.id AND m.role IN ('owner','admin')$old$,
   $new$JOIN studio.studio_location_members m ON (m.location_id,m.location_app,m.clerk_user_id)=(t.location_id,a.app,a.actor)
   JOIN studio.studio_knowledge_maintenance_subscriptions g
     ON (g.location_id,g.app,g.actor,g.member_id)=(m.location_id,m.location_app,m.clerk_user_id,m.id)
   WHERE t.id=t.subject_id AND g.revoked_at IS NULL AND m.role IN ('owner','admin')$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing maintenance candidate permission'; END IF;
 def:=patched;
 patched:=replace(def,$old$j.status IN ('queued','running') OR r.outcome='pending'$old$,
   $new$j.status IN ('queued','running') AND studio.studio_knowledge_maintenance_authority(r)
           OR r.outcome='pending'$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing maintenance candidate run check'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_knowledge_subject_maintenance(text,text,text,uuid,uuid,text,uuid)'::regprocedure);
 patched:=replace(def,'decision_at timestamptz; consent timestamptz;', 'decision_at timestamptz; grant_id uuid;');
 IF patched=def THEN RAISE EXCEPTION 'Missing maintenance consent variable'; END IF;
 def:=patched;
 patched:=replace(def,$old$IF r.outcome='pending' THEN
     plan:=$old$,$new$IF r.outcome IS NULL AND job.status IN ('queued','running')
     AND NOT studio.studio_knowledge_maintenance_authority(r) THEN
     r.outcome:='stale';
   ELSIF r.outcome='pending' THEN
     plan:=$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing maintenance status check'; END IF;
 def:=patched;
 patched:=replace(def,$old$run_outcome:=CASE WHEN p_action='dismiss' THEN 'dismissed'$old$,
   $new$run_outcome:=CASE
     WHEN (r.consent_at IS NOT NULL OR r.subscription_grant_id IS NOT NULL)
       AND NOT studio.studio_lock_knowledge_maintenance_authority(r) THEN 'stale'
     WHEN p_action='dismiss' THEN 'dismissed'$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing pending maintenance check'; END IF;
 def:=patched;
 -- For a schedule command, p_run carries the exact grant selected by the scheduler.
 patched:=replace(def,$old$SELECT opted_in_at INTO consent FROM studio.studio_knowledge_subscription_optins
     WHERE (location_id,app,clerk_user_id,membership_id)=(p_location,p_app,p_user,member) AND revoked_at IS NULL FOR SHARE;
     IF consent IS NULL OR NOT studio.studio_knowledge_maintenance_changed(p_location,p_subject)$old$,
   $new$SELECT g.grant_id INTO grant_id FROM studio.studio_knowledge_maintenance_subscriptions g
     WHERE (g.location_id,g.app,g.actor,g.member_id,g.grant_id)=(p_location,p_app,p_user,member,p_run)
       AND g.revoked_at IS NULL FOR SHARE;
     IF grant_id IS NULL OR NOT EXISTS (SELECT FROM studio.studio_knowledge_synthesis_authorizer(p_location,p_subject) a
         WHERE (a.app,a.actor)=(p_app,p_user))
       OR NOT studio.studio_knowledge_maintenance_changed(p_location,p_subject)$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing maintenance dispatch permission'; END IF;
 def:=patched;
 patched:=replace(def,$old$decision_at,consent_at,comparison_hash,section_key)
       VALUES(p_location,p_subject,job.id,p_app,p_user,member,member_role,decision_at,consent,digest,section)$old$,
   $new$decision_at,subscription_grant_id,comparison_hash,section_key)
       VALUES(p_location,p_subject,job.id,p_app,p_user,member,member_role,decision_at,grant_id,digest,section)$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing maintenance run consent binding'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_knowledge_agent_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
 patched:=replace(def,$old$         UPDATE studio.studio_jobs SET status='running',execution_target='device',device_id=d.id,$old$,
   $new$         IF j.payload ? 'maintenanceVersion' AND NOT studio.studio_lock_knowledge_maintenance_job(j,d)
         THEN RETURN '[]'::jsonb; END IF;
         UPDATE studio.studio_jobs SET status='running',execution_target='device',device_id=d.id,$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing maintenance claim lock'; END IF;
 def:=patched;
 patched:=replace(def,$old$       IF j.payload ? 'maintenanceVersion' THEN
         IF p_operation='fail' THEN$old$,
   $new$       IF j.payload ? 'maintenanceVersion' THEN
         IF (p_operation='extend' OR p_operation='fail' AND EXISTS (
           SELECT FROM studio.studio_knowledge_maintenance_runs r WHERE r.job_id=j.id
             AND (r.consent_at IS NOT NULL OR r.subscription_grant_id IS NOT NULL)
         )) AND NOT studio.studio_lock_knowledge_maintenance_job(j,d) THEN
           RETURN CASE WHEN p_operation='fail' THEN '"lease_lost"'::jsonb ELSE 'false'::jsonb END;
         END IF;
         IF p_operation='fail' THEN$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing maintenance failure and extension fence'; END IF;
 EXECUTE patched;
END $migration$;
