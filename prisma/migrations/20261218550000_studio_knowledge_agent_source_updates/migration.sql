-- Connector items on the single Knowledge agent. A fetched or changed item (a video transcript, a page, a feed entry, a
-- repository document, a comment digest or a code change digest) starts ONE agent job on the paired Mac, exactly like pasted
-- text. The evidence stays where the collector saved it (a Knowledge excerpt under the typed, named source, or an imported
-- Library item cited by reference). The watch row keeps scheduling; the source keeps what was read in its cursor. Proposals use
-- the existing review flow. Locations without the agent keep the previous stages.

-- The text the agent reads for a source: an imported item's transcript when it has one, otherwise its saved text.
CREATE FUNCTION studio.studio_knowledge_agent_body(p_payload jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT CASE WHEN jsonb_typeof(p_payload->'transcript')='string' AND p_payload->>'transcript' ~ '[^[:space:]]'
   THEN p_payload->>'transcript' ELSE p_payload->>'description' END
$$;
REVOKE ALL ON FUNCTION studio.studio_knowledge_agent_body(jsonb) FROM PUBLIC;

-- The agent reads, pins and cites that text. A watch's own authority labels what it proposes.
DO $migration$
DECLARE def text; patched text;
BEGIN
 def:=pg_get_functiondef('studio.studio_knowledge_agent_tool_before_duplicate_guard(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)'::regprocedure);
 patched:=replace(replace(def,$old$r.payload->>'description'$old$,$new$studio.studio_knowledge_agent_body(r.payload)$new$),
   $old$rec.payload->>'description'$old$,$new$studio.studio_knowledge_agent_body(rec.payload)$new$);
 IF patched=def OR patched LIKE '%payload->>''description''%' THEN RAISE EXCEPTION 'Missing source body in the agent tools'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_complete_knowledge_agent(studio.studio_jobs,studio.studio_knowledge_agent_intakes,jsonb)'::regprocedure);
 patched:=replace(def,$old$rec.payload->>'description'$old$,$new$studio.studio_knowledge_agent_body(rec.payload)$new$);
 patched:=replace(patched,$old$a->>'reason','internal',$old$,$new$a->>'reason',coalesce(j.payload->>'authority','internal'),$new$);
 IF patched=def OR patched LIKE '%payload->>''description''%' OR patched NOT LIKE '%coalesce(j.payload->>''authority''%' THEN
   RAISE EXCEPTION 'Missing source body in the agent completion';
 END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_knowledge_agent_proposal(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)'::regprocedure);
 patched:=replace(def,$old$'authority','internal'$old$,$new$'authority',coalesce(j.payload->>'authority','internal')$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing proposal authority'; END IF;
 EXECUTE patched;
END $migration$;

-- A watch-backed source keeps what the agent read (its cursor) beside the scheduler's fingerprint instead of losing it on
-- every check.
CREATE OR REPLACE FUNCTION studio.studio_knowledge_watch_source_sync() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v_locator jsonb; v_cursor jsonb;
BEGIN
  IF NEW.subject_id IS NULL THEN RETURN NULL; END IF;
  SELECT coalesce(jsonb_object_agg(k, v), '{}') INTO v_locator FROM jsonb_each(NEW.target) AS t(k, v) WHERE left(k, 1) <> '_';
  v_cursor := jsonb_strip_nulls(jsonb_build_object('fingerprint', NEW.last_fingerprint, 'checkedAt', NEW.last_checked_at));
  IF TG_OP = 'INSERT' THEN
    INSERT INTO studio.studio_knowledge_subject_sources(location_id, subject_id, kind, name, locator, cursor, enabled, watch_id)
    VALUES (NEW.location_id, NEW.subject_id, studio.studio_knowledge_watch_source_kind(NEW.source_type),
      studio.studio_knowledge_watch_source_name(NEW.source_type, NEW.target), v_locator, v_cursor, NEW.enabled, NEW.id)
    ON CONFLICT DO NOTHING;
  ELSE
    UPDATE studio.studio_knowledge_subject_sources SET enabled = NEW.enabled, locator = v_locator, cursor = coalesce(cursor, '{}') || v_cursor,
      name = studio.studio_knowledge_watch_source_name(NEW.source_type, NEW.target)
    WHERE location_id = NEW.location_id AND watch_id = NEW.id
      AND (enabled, locator, cursor, name) IS DISTINCT FROM
        (NEW.enabled, v_locator, coalesce(cursor, '{}') || v_cursor, studio.studio_knowledge_watch_source_name(NEW.source_type, NEW.target));
  END IF;
  RETURN NULL;
END $$;

-- Every intake caller (a watch collector, an approved-channel transcript, consumer web research, a manual intake) goes through
-- studio_queue_knowledge_intake. In an agent Location it now starts one agent job; elsewhere it keeps the previous stages.
ALTER FUNCTION studio.studio_queue_knowledge_intake(text,text,text,uuid,uuid,uuid,text,uuid) RENAME TO studio_queue_knowledge_intake_stages;
REVOKE ALL ON FUNCTION studio.studio_queue_knowledge_intake_stages(text,text,text,uuid,uuid,uuid,text,uuid) FROM PUBLIC, service_role;

-- Returns the agent job, or NULL when nothing was queued: no ready Mac for the actor, too many unread updates for the subject,
-- an empty source, or a source too long for one bounded run. A caller that must not lose the item retries later.
CREATE FUNCTION studio.studio_queue_knowledge_intake(p_location text,p_app text,p_actor text,p_source uuid,p_subject uuid,p_watch uuid,p_authority text,p_transcription uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r studio.studio_records%rowtype; j studio.studio_jobs%rowtype; body text; digest text; rev uuid; device uuid; plan jsonb;
 tries integer; item_key text; merged jsonb;
BEGIN
 IF NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_agent_locations WHERE location_id=p_location) THEN
   RETURN studio.studio_queue_knowledge_intake_stages(p_location,p_app,p_actor,p_source,p_subject,p_watch,p_authority,p_transcription);
 END IF;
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
END $$;
REVOKE ALL ON FUNCTION studio.studio_queue_knowledge_intake(text,text,text,uuid,uuid,uuid,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.studio_queue_knowledge_intake(text,text,text,uuid,uuid,uuid,text,uuid) TO service_role;
