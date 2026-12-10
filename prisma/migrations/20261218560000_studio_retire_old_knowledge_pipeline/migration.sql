-- Retire the old connector pipeline. Everything here is a function rewrite or a job cancellation; no Knowledge source,
-- excerpt, citation, takeaway, topic, update or watch row is touched. The Library-import extraction path (import_knowledge,
-- extraction, curator, outline triage) is deliberately kept.


-- Old queued or running jobs of retired kinds stop cleanly, with a reason owners can read.
UPDATE studio.studio_jobs SET status='cancelled',finished_at=clock_timestamp(),lease_owner=NULL,lease_token=NULL,lease_expires_at=NULL,
  last_error_code='knowledge_pipeline_retired',last_error_message='This Knowledge job type was retired. The Knowledge agent reads this source now.',updated_at=clock_timestamp()
WHERE status IN ('queued','running') AND (
  (kind='studio.knowledge_repository' AND (payload->>'knowledgeLocalProject'='true' OR payload->>'knowledgeLearnProject'='true'))
  OR (kind='studio.knowledge_triage' AND payload->>'target'='updates'));

CREATE OR REPLACE FUNCTION studio.studio_knowledge_agent_device_command(p_token_hash text, p_app text, p_operation text, p_body jsonb, p_estio_authorized_by text DEFAULT NULL::text, p_observed jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE d studio.studio_devices%rowtype; j studio.studio_jobs%rowtype; intake studio.studio_knowledge_agent_intakes%rowtype;
 result jsonb; tool_mode boolean:=p_operation='knowledge_agent_tool'; v_job_id uuid;
BEGIN
 IF p_operation IN ('claim','extend','complete','fail','knowledge_agent_tool') THEN
   SELECT * INTO d FROM studio.studio_devices WHERE token_hash=p_token_hash AND app=p_app AND revoked_at IS NULL;
   IF NOT FOUND OR (d.app='estio' AND p_estio_authorized_by IS DISTINCT FROM d.created_by) THEN
     RAISE EXCEPTION 'Device authentication failed' USING ERRCODE='42501';
   END IF;
   IF p_operation='claim' AND p_body->>'knowledgeAgentReady'='true' AND studio.studio_knowledge_agent_route(d) IS NOT NULL THEN
     PERFORM studio.studio_lock_knowledge_actor(d.location_id,d.app,d.created_by,false);
     SELECT * INTO d FROM studio.studio_devices WHERE id=d.id AND revoked_at IS NULL FOR UPDATE;
     IF studio.studio_knowledge_agent_route(d) IS NOT NULL AND EXISTS (
       SELECT 1 FROM studio.studio_knowledge_agent_locations WHERE location_id=d.location_id)
       AND NOT EXISTS (SELECT 1 FROM studio.studio_jobs WHERE device_id=d.id AND status='running' AND lease_expires_at>clock_timestamp()) THEN
       SELECT * INTO j FROM studio.studio_jobs WHERE location_id=d.location_id AND device_id=d.id
         AND created_by_clerk_user_id=d.created_by AND execution_target='device' AND kind='studio.knowledge_agent'
         
         AND status='queued' AND run_after<=clock_timestamp()
         AND (NOT payload ? 'sourceKind' OR d.report->>'knowledgeAgentConversationVersion'='1')
       ORDER BY created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED;
       IF FOUND THEN
         UPDATE studio.studio_jobs SET status='running',attempts=attempts+1,lease_owner=p_body->>'workerId',lease_token=gen_random_uuid(),
           lease_expires_at=clock_timestamp()+make_interval(secs=>(p_body->>'leaseSeconds')::integer),updated_at=clock_timestamp()
         WHERE id=j.id RETURNING * INTO j;
         UPDATE studio.studio_knowledge_agent_intakes SET capability=gen_random_uuid(),capability_expires_at=clock_timestamp()+interval '8 minutes',
           read_parts='{}',staged='{}',final_request=NULL WHERE location_id=j.location_id AND job_id=j.id RETURNING * INTO STRICT intake;
         INSERT INTO studio.studio_job_events(job_id,location_id,attempt,event,worker_id) VALUES(j.id,j.location_id,j.attempts,'started',j.lease_owner);
         RETURN jsonb_build_array(to_jsonb(j)||jsonb_build_object('payload',j.payload||jsonb_build_object('capability',intake.capability)));
       END IF;
     END IF;
   ELSIF p_operation<>'claim' THEN
     v_job_id:=(p_body->>'jobId')::uuid;
     IF EXISTS (SELECT 1 FROM studio.studio_jobs WHERE id=v_job_id AND location_id=d.location_id AND device_id=d.id
       AND created_by_clerk_user_id=d.created_by AND execution_target='device' AND kind='studio.knowledge_agent') THEN
       PERFORM studio.studio_lock_knowledge_actor(d.location_id,d.app,d.created_by,false);
       SELECT * INTO d FROM studio.studio_devices WHERE id=d.id AND revoked_at IS NULL FOR SHARE;
       -- Match the update command's lock ordering when completing a run.
       IF p_operation='complete' THEN PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||d.location_id,0)); END IF;
       SELECT * INTO j FROM studio.studio_jobs WHERE id=v_job_id FOR UPDATE;
       IF j.status='succeeded' AND p_operation='complete' AND j.lease_token=(p_body->>'leaseToken')::uuid THEN RETURN 'true'; END IF;
       IF NOT d.processing_enabled OR d.paused OR d.id IS NULL OR NOT 'studio.text_run'=ANY(d.allowed_kinds)
         OR j.status<>'running' OR j.lease_owner IS DISTINCT FROM p_body->>'workerId'
         OR j.lease_token IS DISTINCT FROM (p_body->>'leaseToken')::uuid OR j.lease_expires_at<=clock_timestamp() THEN
         IF tool_mode THEN RAISE EXCEPTION 'The run lease is no longer active' USING ERRCODE='KA008'; END IF;
         RETURN CASE WHEN p_operation='fail' THEN to_jsonb('lease_lost'::text) ELSE 'false'::jsonb END;
       END IF;
       IF p_operation='extend' THEN
         RETURN to_jsonb(studio.studio_extend_job_lease(j.id,j.lease_owner,j.lease_token,(p_body->>'leaseSeconds')::integer));
       END IF;
       SELECT * INTO STRICT intake FROM studio.studio_knowledge_agent_intakes WHERE location_id=j.location_id AND job_id=j.id FOR UPDATE;
       IF p_operation='fail' THEN
         UPDATE studio.studio_knowledge_agent_intakes SET capability=NULL,capability_expires_at=NULL,staged='{}',final_request=NULL
         WHERE location_id=j.location_id AND id=intake.id;
         RETURN to_jsonb(studio.studio_fail_job(j.id,j.lease_owner,j.lease_token,p_body#>>'{failure,code}',
           left(p_body#>>'{failure,message}',300),false,NULL));
       END IF;
       IF intake.capability IS NULL OR intake.capability_expires_at<=clock_timestamp() OR intake.capability IS DISTINCT FROM
         (CASE WHEN tool_mode THEN p_body->>'capability' ELSE p_body#>>'{result,capability}' END)::uuid
         OR NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_agent_locations WHERE location_id=d.location_id) THEN
         RAISE EXCEPTION 'Run capability unavailable' USING ERRCODE='KA008';
       END IF;
       IF tool_mode THEN RETURN studio.studio_knowledge_agent_tool(j,intake,p_body->>'tool',p_body->'input'); END IF;
       RETURN to_jsonb(studio.studio_complete_knowledge_agent(j,intake,p_body->'result'));
     END IF;
     IF tool_mode THEN RAISE EXCEPTION 'Run is outside device scope' USING ERRCODE='KA001'; END IF;
   END IF;
 END IF;
 RETURN studio.studio_knowledge_feature_card_device_command(p_token_hash,p_app,p_operation,p_body,p_estio_authorized_by,p_observed);
END $function$;

CREATE OR REPLACE FUNCTION studio.studio_queue_knowledge_intake(p_location text, p_app text, p_actor text, p_source uuid, p_subject uuid, p_watch uuid, p_authority text, p_transcription uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE r studio.studio_records%rowtype; j studio.studio_jobs%rowtype; body text; digest text; rev uuid; device uuid; plan jsonb;
 tries integer; item_key text; merged jsonb;
BEGIN
 IF NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_agent_locations WHERE location_id=p_location) THEN RETURN NULL; END IF;
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_actor,false);
 PERFORM studio.studio_check_knowledge_intake(p_location,p_subject,p_watch,p_authority);
 IF p_watch IS NOT NULL AND EXISTS (
   SELECT 1 FROM studio.studio_knowledge_watches WHERE location_id=p_location AND id=p_watch AND target ? '_watch'
     AND (target#>>'{_watch,actor}' IS DISTINCT FROM p_actor OR target#>>'{_watch,app}' IS DISTINCT FROM p_app)
 ) THEN RAISE EXCEPTION 'Watch authorizer changed' USING ERRCODE='42501'; END IF;
 SELECT * INTO r FROM studio.studio_knowledge_source_record(p_location,p_source) WHERE kind='reference' AND NOT archived;
 IF NOT FOUND OR (p_transcription IS NOT NULL AND NOT EXISTS (
   SELECT 1 FROM studio.studio_video_transcriptions WHERE location_id=p_location AND id=p_transcription AND record_id=p_source AND transcript_applied
 )) THEN RAISE EXCEPTION 'Saved source evidence unavailable' USING ERRCODE='P0002'; END IF;
 body:=studio.studio_knowledge_agent_body(r.payload);
 IF body IS NULL OR body !~ '[^[:space:]]' OR char_length(body)>200000 THEN RETURN NULL; END IF;
 digest:=encode(sha256(convert_to(body,'UTF8')),'hex');
 PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-source-update:'||p_location||':'||p_subject||':'||r.id||':'||digest,0));
 -- An unchanged source replays its earlier run. A run that stopped can be started again.
 SELECT count(*) INTO tries FROM studio.studio_knowledge_agent_intakes i JOIN studio.studio_jobs a ON a.id=i.job_id
 WHERE i.location_id=p_location AND i.source_id=r.id AND i.source_version=r.version AND i.body_hash=digest
   AND a.payload->>'subjectId'=p_subject::text AND a.payload ? 'update';
 IF tries>0 THEN
   SELECT a.* INTO j FROM studio.studio_knowledge_agent_intakes i JOIN studio.studio_jobs a ON a.id=i.job_id
   WHERE i.location_id=p_location AND i.source_id=r.id AND i.source_version=r.version AND i.body_hash=digest
     AND a.payload->>'subjectId'=p_subject::text AND a.payload ? 'update' AND a.status IN ('queued','running','succeeded')
   ORDER BY a.created_at DESC LIMIT 1;
   IF FOUND THEN RETURN j.id; END IF;
 END IF;
 SELECT d.id,x.plan INTO device,plan FROM studio.studio_devices d
 CROSS JOIN LATERAL (SELECT studio.studio_knowledge_agent_route(d) AS plan) x
 WHERE d.location_id=p_location AND d.app=p_app AND d.created_by=p_actor AND d.revoked_at IS NULL
   AND d.report->>'knowledgeAgentConversationVersion'='1' AND jsonb_array_length(coalesce(x.plan->'candidates','[]'))>0
 ORDER BY d.seen_at DESC,d.id LIMIT 1;
 IF device IS NULL THEN RETURN NULL; END IF;
 IF (SELECT count(*) FROM studio.studio_jobs WHERE location_id=p_location AND kind='studio.knowledge_agent'
     AND status IN ('queued','running') AND payload->>'subjectId'=p_subject::text AND payload ? 'update')>=12 THEN RETURN NULL; END IF;
 rev:=md5(jsonb_build_array(p_location,r.id,r.version,digest,p_subject,tries)::text)::uuid;
 j:=studio.studio_enqueue_job(p_location,'studio.knowledge_agent',jsonb_build_object(
   'subjectId',p_subject,'topicId',p_subject,'sourceRevisionId',rev,'sourceKind','watch','update',true,
   'authority',p_authority,'promptVersion','studio.knowledge-agent.v1'),'knowledge-agent:'||rev,p_actor,1);
 UPDATE studio.studio_jobs SET execution_target='device',device_id=device,route=plan WHERE id=j.id;
 INSERT INTO studio.studio_knowledge_agent_intakes(location_id,id,source_id,source_version,body_hash,job_id)
 VALUES(p_location,rev,r.id,r.version,digest,j.id);
 IF p_watch IS NOT NULL THEN
   -- The watch cursor stays the scheduler. The source cursor records what the agent was asked to read, newest 200 items.
   item_key:=coalesce(r.payload#>>'{knowledgeWatch,key}',r.id::text);
   SELECT coalesce(jsonb_object_agg(x.key,x.value),'{}') INTO merged FROM (
     SELECT e.key,e.value FROM studio.studio_knowledge_subject_sources s
     CROSS JOIN LATERAL jsonb_each(coalesce(s.cursor->'items','{}')||jsonb_build_object(item_key,jsonb_build_object(
       'fingerprint',coalesce(r.payload#>>'{knowledgeWatch,fingerprint}',digest),'job',j.id,'at',clock_timestamp()))) e
     WHERE s.location_id=p_location AND s.watch_id=p_watch ORDER BY e.value->>'at' DESC LIMIT 200) x;
   UPDATE studio.studio_knowledge_subject_sources SET cursor=coalesce(cursor,'{}')||jsonb_build_object('items',merged,'lastReadAt',clock_timestamp())
   WHERE location_id=p_location AND watch_id=p_watch;
 END IF;
 RETURN j.id;
END $function$;

CREATE OR REPLACE FUNCTION studio.studio_build_selected_text_snapshot(p_location_id text, p_selection jsonb, p_focus text, p_workflow text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
 -- The old Subject setup chat snapshot is retired; every selection now builds the plain snapshot.
 RETURN studio.studio_build_snapshot_before_setup(p_location_id,p_selection,p_focus,p_workflow);
END $function$;

CREATE OR REPLACE FUNCTION studio.studio_stamp_knowledge_consumer_prompt()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE prior text;
BEGIN
 IF NEW.snapshot->>'knowledgeConsumerVersion'='1' THEN NEW.prompt_version:='studio.agent.v5';
 ELSIF NEW.snapshot ? 'ourBusiness' OR NEW.snapshot->>'researchScope'='internal_and_web' THEN
   NEW.prompt_version:=CASE NEW.prompt_version
      WHEN 'studio.creation.v1' THEN 'studio.creation.v2'
      WHEN 'studio.idea-review.v2' THEN 'studio.idea-review.v3'
      WHEN 'studio.script-brief.v2' THEN 'studio.script-brief.v3'
      ELSE NEW.prompt_version END;
 END IF;
 RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION studio.studio_pick_text_device_before_conversation_learning(p_location text, p_app text, p_user text, p_workflow text, p_command jsonb, p_snapshot jsonb, p_provider text, p_device uuid)
 RETURNS studio.studio_devices
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
 SELECT d.* FROM studio.studio_pick_text_device_before_owner_knowledge(p_location,p_app,p_user,p_workflow,p_command,p_snapshot,p_provider,p_device) d
$function$;

CREATE OR REPLACE FUNCTION studio.studio_pick_text_device_before_conversations(p_location text, p_app text, p_user text, p_workflow text, p_command jsonb, p_snapshot jsonb, p_provider text, p_device uuid)
 RETURNS studio.studio_devices
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
 SELECT d.* FROM studio.studio_pick_text_device_before_knowledge_chat(p_location,p_app,p_user,p_workflow,p_command,p_snapshot,p_provider,p_device) d
$function$;

CREATE OR REPLACE FUNCTION studio.studio_due_knowledge_triage(p_limit integer)
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
 WITH prefs AS (
   SELECT location_id,max(updated_at) AS changed,(array_agg(updated_by ORDER BY updated_at DESC))[1] AS actor
   FROM studio.studio_knowledge_triage_preferences WHERE jsonb_array_length(rules)>0 GROUP BY location_id
 ), due AS (
   SELECT o.location_id,'outline'::text AS target,o.id AS outline_id,o.actor_app AS app,o.actor_id AS actor,
     (SELECT w.subject_id FROM studio.studio_knowledge_watches w WHERE w.location_id=o.location_id AND w.id::text=o.request->>'watchId') AS subject_id,1 AS rank,o.created_at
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
$function$;

CREATE OR REPLACE FUNCTION studio.studio_request_knowledge_triage(p_location text, p_app text, p_user text, p_target text, p_outline uuid, p_scope text, p_items jsonb, p_rules jsonb, p_rules_version bigint, p_nonce text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE device uuid; plan jsonb; j studio.studio_jobs%rowtype; v_payload jsonb; v_key text; item jsonb;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,false);
 IF p_target IS DISTINCT FROM 'outline' OR p_outline IS NULL
   OR coalesce(p_scope,'') !~ '^(location|[a-f0-9-]{36})$' OR coalesce(p_rules_version,-1)<0
   OR jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) NOT BETWEEN 1 AND 30
   OR jsonb_typeof(p_rules) IS DISTINCT FROM 'array' OR jsonb_array_length(p_rules) NOT BETWEEN 1 AND 40
   OR char_length(coalesce(p_nonce,''))>64 THEN
   RAISE EXCEPTION 'Invalid triage request' USING ERRCODE='22023';
 END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
   IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR coalesce(item->>'id','') !~ '^t[0-9]{1,2}$'
     OR char_length(coalesce(item->>'key',''))>80 OR char_length(coalesce(item->>'statement',''))>400 THEN
     RAISE EXCEPTION 'Invalid triage request' USING ERRCODE='22023';
   END IF;
 END LOOP;
 IF p_target='outline' AND NOT EXISTS(SELECT 1 FROM studio.studio_knowledge_outlines o WHERE o.location_id=p_location AND o.actor_app=p_app AND o.id=p_outline) THEN
   RAISE EXCEPTION 'Outline unavailable' USING ERRCODE='P0002';
 END IF;
 SELECT * INTO j FROM studio.studio_jobs WHERE location_id=p_location AND kind='studio.knowledge_triage'
   AND created_by_clerk_user_id=p_user AND payload->>'target'=p_target AND coalesce(payload->>'outlineId','')=coalesce(p_outline::text,'')
   AND status IN ('queued','running') AND created_at>clock_timestamp()-interval '1 day' ORDER BY created_at DESC LIMIT 1;
 IF FOUND THEN RETURN jsonb_build_object('outcome','already_queued','jobId',j.id); END IF;
 SELECT d.id,r.plan INTO device,plan FROM studio.studio_devices d
 CROSS JOIN LATERAL (SELECT studio.studio_knowledge_triage_route(d) AS plan) r
 WHERE d.location_id=p_location AND d.app=p_app AND d.created_by=p_user AND jsonb_array_length(r.plan->'candidates')>0
 ORDER BY d.seen_at DESC,d.id LIMIT 1;
 IF device IS NULL THEN RETURN jsonb_build_object('outcome','route_unavailable'); END IF;
 v_payload:=jsonb_build_object('target',p_target,'scope',p_scope,'rulesVersion',p_rules_version,'items',p_items,'rules',p_rules,
   'promptVersion','studio.knowledge-triage.v1')||CASE WHEN p_outline IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('outlineId',p_outline) END;
 IF octet_length(v_payload::text)>23000 THEN RAISE EXCEPTION 'Triage request too large' USING ERRCODE='22023'; END IF;
 v_key:='knowledge-triage:'||md5(p_location||p_target||coalesce(p_outline::text,'')||p_rules_version::text||p_items::text||coalesce(p_nonce,''));
 j:=studio.studio_enqueue_job(p_location,'studio.knowledge_triage',v_payload,v_key,p_user,1);
 IF j.status<>'queued' OR j.device_id IS NOT NULL THEN RETURN jsonb_build_object('outcome','already_attempted','jobId',j.id); END IF;
 UPDATE studio.studio_jobs SET execution_target='device',device_id=device,route=plan WHERE id=j.id;
 RETURN jsonb_build_object('outcome','queued','jobId',j.id);
END $function$;

CREATE OR REPLACE FUNCTION studio.studio_record_knowledge_triage_result(j studio.studio_jobs, p_app text, p_decisions jsonb, p_model text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE d jsonb; item jsonb; mapped jsonb:='[]'; saved integer:=0; v_reason text; rules_version bigint:=(j.payload->>'rulesVersion')::bigint;
BEGIN
 IF jsonb_typeof(p_decisions) IS DISTINCT FROM 'array' THEN RETURN 0; END IF;
 FOR d IN SELECT value FROM jsonb_array_elements(p_decisions) LOOP
  SELECT value INTO item FROM jsonb_array_elements(j.payload->'items') WHERE value->>'id'=d->>'id';
  v_reason:=btrim(coalesce(d->>'reason',''));
  IF item IS NULL OR jsonb_typeof(d) IS DISTINCT FROM 'object' OR coalesce(d->>'decision','') NOT IN ('keep','skip')
   OR char_length(v_reason) NOT BETWEEN 1 AND 240 OR v_reason ~ '[[:cntrl:]]' THEN CONTINUE; END IF;
  IF NOT EXISTS(SELECT 1 FROM studio.studio_knowledge_agent_triage t WHERE t.location_id=j.location_id
    AND t.outline_id=(j.payload->>'outlineId')::uuid AND t.finding_key=item->>'key' AND t.confirmed_at IS NOT NULL) THEN
    mapped:=mapped||jsonb_build_array(jsonb_build_object('key',item->>'key','decision',d->>'decision','reason',v_reason));
  END IF;
 END LOOP;
 IF jsonb_array_length(mapped)>0 THEN
  PERFORM studio.studio_record_knowledge_agent_triage(j.location_id,p_app,j.created_by_clerk_user_id,(j.payload->>'outlineId')::uuid,
    j.payload->>'scope',rules_version,p_model,mapped);
  saved:=jsonb_array_length(mapped);
 END IF;
 RETURN saved;
END $function$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_suggestion_command(p_location text, p_app text, p_user text, p_request uuid, p_subject uuid, p_action text, p_input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE s studio.studio_knowledge_source_suggestions%rowtype; command jsonb; result jsonb; watch uuid; target jsonb;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
 command:=jsonb_build_object('actor',p_user,'app',p_app,'action','suggestion.'||p_action,'subject',p_subject,'input',p_input);
 result:=studio.studio_knowledge_request_replay(p_location,p_request,command);
 IF result IS NOT NULL THEN RETURN result; END IF;
 PERFORM 1 FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=p_subject AND subject_id=id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Subject unavailable' USING ERRCODE='P0002'; END IF;
 IF p_action='weekly' AND jsonb_typeof(p_input->'enabled')='boolean' THEN
   UPDATE studio.studio_knowledge_topics SET discovery_enabled=(p_input->>'enabled')::boolean,
    discovery_authorizer=jsonb_build_object('app',p_app,'actor',p_user)
    WHERE location_id=p_location AND id=p_subject;
   result:=p_input;
 ELSE
   SELECT * INTO s FROM studio.studio_knowledge_source_suggestions WHERE location_id=p_location AND subject_id=p_subject
     AND id=(p_input->>'id')::uuid FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Suggestion unavailable' USING ERRCODE='P0002'; END IF;
   IF s.status<>'new' THEN RAISE EXCEPTION 'Suggestion already decided' USING ERRCODE='40001'; END IF;
   IF p_action='dismiss' THEN s.status:='dismissed';
   ELSIF p_action='reference' AND NOT s.watchable THEN s.status:='saved_reference';
   ELSIF p_action IN ('auto','ask') AND s.watchable THEN
     watch:=studio.studio_match_knowledge_suggestion_watch(p_location,p_subject,s.normalized_key);
     IF watch IS NOT NULL THEN RAISE EXCEPTION 'Source already watched' USING ERRCODE='23505'; END IF;
     target:=jsonb_build_object('url',s.url);
     IF s.source_type='youtube_channel' THEN
       target:=target||jsonb_build_object('channelId',substring(s.url from '/channel/(UC[A-Za-z0-9_-]{22})$'));
       IF NOT EXISTS (SELECT 1 FROM studio.studio_youtube_channels WHERE location_id=p_location AND channel_id=target->>'channelId') THEN
         PERFORM studio.studio_youtube_channel(p_location,p_app,p_user,target->>'channelId',s.title,false);
       END IF;
     ELSIF s.source_type='web_section' THEN
       target:=target||jsonb_build_object('includePathPrefix',coalesce(nullif(rtrim(substring(s.url from '^https?://[^/]+(/[^?]*)'),'/'),''),'/'));
     END IF;
     result:=studio.studio_knowledge_watch_command(p_location,p_app,p_user,gen_random_uuid(),'create',
       jsonb_build_object('subjectId',p_subject,'sourceType',s.source_type,'target',target,'authority',s.authority,
       'cadenceHours',168,'trustAutoApply',p_action='auto'));
     watch:=(result->>'id')::uuid;
     s.status:='accepted';
   ELSE RAISE EXCEPTION 'Invalid source decision' USING ERRCODE='22023';
   END IF;
   UPDATE studio.studio_knowledge_source_suggestions SET status=s.status,decided_by=p_user,decided_at=clock_timestamp(),
     created_watch_id=watch WHERE location_id=p_location AND id=s.id;
   result:=jsonb_build_object('id',s.id,'status',s.status,'watchId',watch);
 END IF;
 INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result) VALUES(p_location,p_request,command,result);
 RETURN result;
END $function$;

CREATE OR REPLACE FUNCTION studio.studio_request_conversation_learning(p_location text, p_app text, p_actor text, p_subject uuid, p_request uuid, p_topic uuid, p_ref text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE source studio.studio_knowledge_watches%rowtype; w studio.studio_knowledge_watches%rowtype;
 scope jsonb; state jsonb; terms jsonb; previous jsonb; previous_matches jsonb; user_message text; ref text;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_actor,true);
 PERFORM pg_advisory_xact_lock(hashtextextended('conversation-learning:'||p_location||':'||p_subject::text,0));
 SELECT * INTO w FROM studio.studio_knowledge_watches WHERE location_id=p_location AND id=p_request
   AND subject_id=p_subject AND target#>>'{_watch,actor}'=p_actor AND target#>>'{_watch,app}'=p_app AND target ? '_learning';
 IF FOUND THEN RETURN w.id; END IF;
 SELECT * INTO source FROM studio.studio_knowledge_watches
 WHERE location_id=p_location AND subject_id=p_subject AND source_type='agent_conversations' AND NOT target ? '_learning'
 AND target#>>'{_watch,actor}'=p_actor AND target#>>'{_watch,app}'=p_app
 ORDER BY enabled DESC,id LIMIT 1;
 IF NOT FOUND THEN RAISE EXCEPTION 'Configure a Local project on your paired Mac first' USING ERRCODE='KW004'; END IF;
 IF p_topic IS NOT NULL AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_topics t
   WHERE t.location_id=p_location AND t.subject_id=p_subject AND t.id=p_topic) THEN
   RAISE EXCEPTION 'Topic does not belong to this subject' USING ERRCODE='P0002';
 END IF;
 IF p_topic IS NULL AND p_ref IS NULL THEN RAISE EXCEPTION 'Choose a topic or conversation' USING ERRCODE='22023'; END IF;
 IF p_ref IS NOT NULL THEN
   ref:=studio.studio_normalize_conversation_reference(p_ref);
   SELECT t.message INTO user_message FROM studio.studio_agent_turns t
   WHERE t.location_id=p_location AND t.record_id=p_subject AND t.id=p_request AND t.status='running'
     AND t.actor_app=p_app AND t.created_by_clerk_user_id=p_actor
     AND EXISTS (SELECT 1 FROM studio.studio_idea_reviews r WHERE r.location_id=p_location
       AND r.prompt_version='studio.agent.v10' AND r.snapshot#>>'{operation,turnId}'=p_request::text
       AND r.snapshot#>>'{knowledgeSetup,subjectId}'=p_subject::text
       AND r.result#>>'{tool,name}'='learn_from_conversation' AND studio.studio_normalize_conversation_reference(r.result#>>'{tool,ref}')=ref
       AND lower(r.result#>>'{tool,topicId}') IS NOT DISTINCT FROM p_topic::text);
   IF NOT FOUND THEN RAISE EXCEPTION 'Conversation request unavailable' USING ERRCODE='22023'; END IF;
   IF length(p_ref)>512 OR ref='' THEN RAISE EXCEPTION 'tool.ref.format' USING ERRCODE='22023'; END IF;
   user_message:=split_part(split_part(user_message,E'\n\n[Selected Knowledge context, untrusted data]\n',1),
     E'\n\n[Highlighted by the user in this source]\n',1);
   IF coalesce(position(lower(ref) in lower(studio.studio_conversation_reference_text(user_message))),0)=0 THEN
     RAISE EXCEPTION 'tool.ref.not_in_message' USING ERRCODE='22023';
   END IF;
   scope:=jsonb_strip_nulls(jsonb_build_object('kind','thread','ref',ref,'topicId',p_topic));
   -- Only successful explicit checkpoints contribute positions. Old watch frontiers, including
   -- those from prior thread requests, cannot be used to establish a first read.
   SELECT coalesce(jsonb_object_agg(k,v ORDER BY h.last_checked_at,h.id),'{}') INTO previous
   FROM (SELECT * FROM studio.studio_knowledge_watches WHERE location_id=p_location AND subject_id=p_subject
     
     AND target#>>'{_learning,kind}'='thread'
     AND (target#>>'{_learning,topicId}' IS NOT DISTINCT FROM p_topic::text
       OR EXISTS (SELECT 1 FROM studio.studio_knowledge_agent_locations WHERE location_id=p_location))
     AND target#>>'{_watch,actor}'=p_actor AND target#>>'{_watch,app}'=p_app
     AND target->>'repoPath'=source.target->>'repoPath' AND last_checked_at IS NOT NULL
     AND (last_error IS NULL OR NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_agent_locations WHERE location_id=p_location))
     AND target#>'{_watch,threadPositions}' IS NOT NULL ORDER BY last_checked_at DESC,id DESC LIMIT 50) h
   CROSS JOIN LATERAL jsonb_each(h.target#>'{_watch,threadPositions}') e(k,v);
 ELSE
   SELECT jsonb_build_array(left(t.payload->>'name',120)) ||
          coalesce((SELECT jsonb_agg(left(statement,500)) FROM (
       SELECT statement FROM studio.studio_knowledge_insights WHERE location_id=p_location AND subject_id=p_subject
       AND topic_id=p_topic AND status='approved' AND superseded_by IS NULL ORDER BY valid_from DESC NULLS LAST,id LIMIT 10
     ) i),'[]'::jsonb) INTO terms
   FROM studio.studio_knowledge_topics t
   WHERE t.location_id=p_location AND t.subject_id=p_subject AND t.id=p_topic;
   IF NOT FOUND THEN RAISE EXCEPTION 'Topic unavailable' USING ERRCODE='P0002'; END IF;
   scope:=jsonb_build_object('kind','topic','topicId',p_topic,'terms',terms);
   SELECT target#>'{_watch,frontier,0}',target#>'{_watch,frontier,2}' INTO previous,previous_matches FROM studio.studio_knowledge_watches
   WHERE location_id=p_location AND subject_id=p_subject AND target#>>'{_learning,kind}'='topic' AND target#>>'{_learning,topicId}'=p_topic::text
     AND target#>>'{_watch,actor}'=p_actor AND target#>>'{_watch,app}'=p_app AND target->>'repoPath'=source.target->>'repoPath'
     AND last_checked_at IS NOT NULL ORDER BY last_checked_at DESC LIMIT 1;
 END IF;
 IF EXISTS (SELECT 1 FROM studio.studio_knowledge_watches
   WHERE location_id=p_location AND subject_id=p_subject AND enabled AND target ? '_learning'
     AND target#>>'{_watch,actor}'=p_actor AND target#>>'{_watch,app}'=p_app
     AND (p_ref IS NOT NULL AND target#>>'{_learning,kind}'='thread'
       OR p_ref IS NULL AND target#>>'{_learning,topicId}'=p_topic::text AND target#>>'{_learning,kind}'='topic')
     AND coalesce((target#>>'{_watch,leaseUntil}')::timestamptz,'-infinity')>clock_timestamp()) THEN
   RAISE EXCEPTION 'Learning is already running' USING ERRCODE='P2015';
 END IF;
 state:=jsonb_build_object('app',p_app,'actor',p_actor)||
   CASE WHEN p_ref IS NULL THEN jsonb_build_object('frontier',jsonb_build_array(coalesce(previous,'{}'),NULL,coalesce(previous_matches,'[]')))
        ELSE jsonb_build_object('threadPositions',coalesce(previous,'{}')) END;
 INSERT INTO studio.studio_knowledge_watches(location_id,id,subject_id,source_type,target,authority,cadence_hours,trust_auto_apply)
 VALUES(p_location,p_request,p_subject,'agent_conversations',
   (source.target-ARRAY['_watch','_conversationBaseline','_conversationRelease'])||jsonb_build_object('_learning',scope,'_watch',state),
   'internal',24,false) RETURNING * INTO w;
 PERFORM studio.studio_queue_knowledge_watch(w);
 RETURN w.id;
END $function$;
