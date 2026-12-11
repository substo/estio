ALTER TABLE studio.studio_knowledge_imports
  ADD COLUMN retry_after timestamptz NOT NULL DEFAULT '-infinity',
  ADD COLUMN retry_count integer NOT NULL DEFAULT 0,
  ADD COLUMN transcription_wait text;

CREATE INDEX studio_knowledge_import_retry_due
  ON studio.studio_knowledge_imports(retry_after, requested_at);

-- Re-use the exact owner-scoped route used by intake. These labels help distinguish route
-- availability from a failed job or a source with no usable evidence.
CREATE FUNCTION studio.studio_import_knowledge_wait_reason(i studio.studio_knowledge_imports) RETURNS text
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT CASE
  WHEN NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_agent_locations WHERE location_id=i.location_id) THEN 'knowledge_disabled'
  WHEN coalesce(jsonb_array_length(studio.studio_knowledge_agent_route(d)->'candidates'),0)>0
    AND d.report->>'knowledgeAgentConversationVersion'='1' THEN NULL
  WHEN d.id IS NULL THEN 'no_mac'
  WHEN d.seen_at IS NULL OR d.seen_at < statement_timestamp()-interval '90 seconds'
    OR d.report->>'draining'='true' THEN 'mac_offline'
  WHEN d.paused OR NOT d.processing_enabled OR coalesce(d.report->'processingBlocked','[]')<>'[]' THEN 'mac_paused'
  WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(d.report->'knowledgeCliChecks','[]')) c
    WHERE c->>'result'='checking') THEN 'cli_checking'
  WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(d.report->'knowledgeCliChecks','[]')) c
    WHERE c->>'result'='failed') THEN 'cli_check_failed'
  ELSE 'subscription_unavailable'
 END FROM (SELECT 1) seed LEFT JOIN LATERAL (
   SELECT * FROM studio.studio_devices x WHERE x.location_id=i.location_id AND x.app=i.app AND x.created_by=i.actor AND x.revoked_at IS NULL
   ORDER BY (coalesce(jsonb_array_length(studio.studio_knowledge_agent_route(x)->'candidates'),0)>0
     AND x.report->>'knowledgeAgentConversationVersion'='1') DESC NULLS LAST, x.seen_at DESC NULLS LAST,x.id LIMIT 1
 ) d ON true
$$;
REVOKE ALL ON FUNCTION studio.studio_import_knowledge_wait_reason(studio.studio_knowledge_imports) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION studio.studio_wait_import_transcription(p_location text, p_app text, p_actor text, p_source uuid, p_reason text, p_subject uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE subject uuid;
BEGIN
 PERFORM studio.studio_note_import_transcription_blocked(p_location,p_app,p_actor,p_source,p_reason);
 IF p_reason NOT IN ('no_mac','transcription_off','tools_missing','companion_outdated') THEN RETURN; END IF;
 subject:=coalesce(p_subject,studio.studio_import_default_subject(p_location));
 IF subject IS NULL THEN RETURN; END IF;
 IF NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=subject AND subject_id=id) THEN
   RAISE EXCEPTION 'Subject unavailable' USING ERRCODE='P0002';
 END IF;
 INSERT INTO studio.studio_knowledge_imports(location_id,record_id,app,actor,subject_id,transcription_wait)
 VALUES(p_location,p_source,p_app,p_actor,subject,p_reason)
 ON CONFLICT (location_id,record_id) DO NOTHING;
END $$;
REVOKE ALL ON FUNCTION studio.studio_wait_import_transcription(text,text,text,uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Claiming an import after a provider change must refresh its subscription-only route.
-- The empty-queue path skips the layered dispatch while preserving authentication and recovery.
DO $migration$
DECLARE def text; patched text;
BEGIN
 def:=pg_get_functiondef('studio.studio_knowledge_agent_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
 patched:=replace(def,$old$AND (NOT payload ? 'sourceKind' OR d.report->>'knowledgeAgentConversationVersion'='1')$old$,
  $new$AND (NOT payload ? 'sourceKind' OR d.report->>'knowledgeAgentConversationVersion'='1')
         AND jsonb_array_length(coalesce(studio.studio_knowledge_agent_route(d)->'candidates','[]'))>0$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing Knowledge readiness predicate'; END IF;
 def:=patched;
 patched:=replace(def,$old$UPDATE studio.studio_jobs SET status='running',attempts=attempts+1,lease_owner=p_body->>'workerId',lease_token=gen_random_uuid(),$old$,
  $new$UPDATE studio.studio_jobs SET status='running',attempts=attempts+1,lease_owner=p_body->>'workerId',lease_token=gen_random_uuid(),
           route=CASE WHEN EXISTS (SELECT 1 FROM studio.studio_knowledge_imports i WHERE i.location_id=j.location_id
             AND j.id IN (i.body_job_id,i.slides_job_id)) THEN studio.studio_knowledge_agent_route(d) ELSE j.route END,$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing Knowledge claim update'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_priority_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
 patched:=replace(def,$old$begin
 if p_operation='claim'$old$,$new$begin
 if p_operation='claim' then
  select * into d from studio.studio_devices where token_hash=p_token_hash and app=p_app and revoked_at is null;
  if not found or (d.app='estio' and p_estio_authorized_by is distinct from d.created_by) then
    raise exception 'Device authentication failed' using errcode='42501';
  end if;
  if not exists (select 1 from studio.studio_jobs where device_id=d.id and status='queued' and run_after<=statement_timestamp())
   and not exists (select 1 from studio.studio_jobs where device_id=d.id and status='running' and lease_expires_at<=statement_timestamp()) then
    perform studio.studio_lock_ai_manager(d.location_id,d.app,d.created_by);
    return '[]'::jsonb;
  end if;
 end if;
 if p_operation='claim'$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing priority device command entry'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_import_knowledge_advance(text,uuid)'::regprocedure);
 patched:=replace(def,$old$IF NOT FOUND THEN RETURN; END IF;
 SELECT * INTO r$old$,$new$IF NOT FOUND OR i.transcription_wait IS NOT NULL THEN RETURN; END IF;
 SELECT * INTO r$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing import lock check'; END IF;
 def:=patched;
 patched:=replace(def,$old$IF t.id IS NOT NULL AND t.status IN ('failed','cancelled') THEN$old$,
  $new$IF t.id IS NOT NULL AND t.status IN ('failed','cancelled') AND t.error_code IS DISTINCT FROM 'worker_lease_expired' THEN$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing transcription failure guard'; END IF;
 def:=patched;
 patched:=replace(def,$old$IF t.id IS NOT NULL AND t.status IN ('queued','running') THEN RETURN; END IF;$old$,
  $new$IF t.id IS NOT NULL AND (t.status IN ('queued','running') OR t.status='failed' AND t.error_code='worker_lease_expired') THEN RETURN; END IF;$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing unfinished transcription guard'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_enqueue_video_pass(text,text,text,jsonb)'::regprocedure);
 patched:=replace(def,$old$and status in ('ready','partial') order by created_at desc, id desc limit 1;$old$,
  $new$and (status in ('ready','partial') or (status='failed' and error_code='worker_lease_expired' and transcript_applied
    and (p_command->>'resumeFrom')=id::text))
   order by created_at desc, id desc limit 1;$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing saved slides parent selector'; END IF;
 patched:=replace(patched,$old$parent.visual_status not in ('ready','failed','skipped')$old$,
  $new$(parent.visual_status not in ('ready','failed','skipped') and parent.status<>'failed')$new$);
 IF patched NOT LIKE '%parent.status<>''failed''%' THEN RAISE EXCEPTION 'Missing saved slides status selector'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_request_import_knowledge(text,text,text,uuid,uuid,uuid)'::regprocedure);
 patched:=replace(def,$old$subject_id=excluded.subject_id,requested_at=clock_timestamp();$old$,
  $new$subject_id=excluded.subject_id,requested_at=clock_timestamp(),transcription_wait=NULL,retry_after='-infinity',retry_count=0;$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing import request reset'; END IF;
 EXECUTE patched;
END $migration$;

CREATE OR REPLACE FUNCTION studio.studio_import_knowledge_nudge(p_location text DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE x record; i studio.studio_knowledge_imports%rowtype; j studio.studio_jobs%rowtype; n integer:=0;
 v jsonb; reason text; saved_transcript boolean; retry_body boolean; retry_slides boolean;
BEGIN
 FOR x IN SELECT q.location_id,q.record_id FROM studio.studio_knowledge_imports q
   JOIN studio.studio_records r ON r.location_id=q.location_id AND r.id=q.record_id AND NOT r.archived
   LEFT JOIN studio.studio_video_transcriptions t ON t.location_id=q.location_id AND t.id=q.transcription_id
   LEFT JOIN studio.studio_jobs b ON b.id=q.body_job_id
   LEFT JOIN studio.studio_jobs s ON s.id=q.slides_job_id
   WHERE (p_location IS NULL OR q.location_id=p_location) AND q.retry_after<=statement_timestamp()
     AND (q.transcription_wait IS NOT NULL
       OR t.status='failed' AND t.error_code='worker_lease_expired'
       OR (t.id IS NULL OR t.transcript_applied OR t.status NOT IN ('running','queued'))
       AND (
         b.id IS NULL AND (t.id IS NULL OR t.status NOT IN ('failed','cancelled') OR t.transcript_applied)
         OR b.status='failed' AND b.last_error_code IN ('worker_lease_expired','subscription_capacity','processing_paused')
         OR b.status='running' AND b.lease_expires_at<=statement_timestamp()
         OR b.status='succeeded' AND (t.id IS NULL OR t.status NOT IN ('running','queued')) AND (
           s.id IS NULL OR s.status='succeeded'
           OR s.status='failed' AND s.last_error_code IN ('worker_lease_expired','subscription_capacity','processing_paused')
           OR s.status='running' AND s.lease_expires_at<=statement_timestamp()
         )
       ))
     AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_import_notices a
       WHERE a.location_id=q.location_id AND a.record_id=q.record_id AND a.kind IN ('done','review')
         AND a.ref=coalesce(q.body_job_id::text,'')||':'||coalesce(q.slides_job_id::text,''))
   ORDER BY q.retry_after,q.requested_at LIMIT 12
 LOOP
  BEGIN
   IF NOT pg_try_advisory_xact_lock(hashtextextended('knowledge-tree:'||x.location_id,0)) THEN CONTINUE; END IF;
   SELECT * INTO i FROM studio.studio_knowledge_imports WHERE location_id=x.location_id AND record_id=x.record_id
     AND retry_after<=statement_timestamp() FOR UPDATE SKIP LOCKED;
   IF NOT FOUND THEN CONTINUE; END IF;
   UPDATE studio.studio_knowledge_imports SET retry_count=least(retry_count+1,5),
     retry_after=clock_timestamp()+make_interval(mins=>least(60,5*(1<<retry_count)))
     WHERE location_id=i.location_id AND record_id=i.record_id;

   SELECT transcript_applied INTO saved_transcript FROM studio.studio_video_transcriptions
     WHERE id=i.transcription_id AND location_id=i.location_id AND status='failed' AND error_code='worker_lease_expired';
   IF i.transcription_wait IS NOT NULL OR saved_transcript IS NOT NULL THEN
    BEGIN
     v:=jsonb_build_object('recordId',i.record_id,'requestKey','import-resume:'||i.record_id||':'||coalesce(i.transcription_id::text,'initial'));
     IF saved_transcript THEN
      v:=studio.studio_enqueue_video_pass(i.location_id,i.app,i.actor,v||jsonb_build_object('pass','slides','resumeFrom',i.transcription_id));
     ELSE
      v:=studio.studio_enqueue_video_transcription(i.location_id,i.app,i.actor,v||'{"origin":"paste"}');
     END IF;
     UPDATE studio.studio_knowledge_imports SET transcription_wait=NULL,transcription_id=(v->>'transcriptionId')::uuid,
       retry_after='-infinity' WHERE location_id=i.location_id AND record_id=i.record_id;
     UPDATE studio.studio_knowledge_import_notices SET delivered_at=clock_timestamp(),outcome='resolved'
       WHERE location_id=i.location_id AND record_id=i.record_id AND kind='blocked'
         AND payload->>'step'='transcription' AND delivered_at IS NULL;
    EXCEPTION WHEN SQLSTATE 'VT001' OR SQLSTATE 'VT002' OR SQLSTATE 'VT003' OR SQLSTATE 'VT004' OR SQLSTATE 'VT005' OR insufficient_privilege THEN
     reason:=CASE SQLSTATE WHEN 'VT001' THEN 'no_mac' WHEN 'VT002' THEN 'transcription_off'
       WHEN 'VT003' THEN 'tools_missing' WHEN 'VT004' THEN 'companion_outdated' END;
     UPDATE studio.studio_knowledge_imports SET transcription_wait=reason,
       retry_after=CASE WHEN reason IS NULL THEN 'infinity' ELSE retry_after END
       WHERE location_id=i.location_id AND record_id=i.record_id;
     CONTINUE;
    END;
   END IF;

   -- Retire expired job leases before creating a new intake. Completion uses the same tree lock.
   FOR j IN SELECT * FROM studio.studio_jobs WHERE location_id=i.location_id AND id IN (i.body_job_id,i.slides_job_id)
       AND status='running' AND lease_expires_at<=clock_timestamp() FOR UPDATE SKIP LOCKED
   LOOP
    UPDATE studio.studio_knowledge_agent_intakes SET capability=NULL,capability_expires_at=NULL,read_parts='{}',staged='{}',final_request=NULL
      WHERE job_id=j.id;
    UPDATE studio.studio_jobs SET status='failed',lease_owner=NULL,lease_token=NULL,lease_expires_at=NULL,
      last_error_code='worker_lease_expired',last_error_message='The Mac stopped before finishing this Knowledge run.',
      finished_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=j.id;
    INSERT INTO studio.studio_job_events(job_id,location_id,attempt,event,worker_id,error_code)
      VALUES(j.id,j.location_id,j.attempts,'lease_expired',j.lease_owner,'worker_lease_expired');
   END LOOP;
   reason:=studio.studio_import_knowledge_wait_reason(i);
   IF reason IS NULL THEN
    SELECT EXISTS (SELECT 1 FROM studio.studio_jobs WHERE id=i.body_job_id AND status='failed'
      AND last_error_code IN ('worker_lease_expired','subscription_capacity','processing_paused')),
      EXISTS (SELECT 1 FROM studio.studio_jobs WHERE id=i.slides_job_id AND status='failed'
      AND last_error_code IN ('worker_lease_expired','subscription_capacity','processing_paused'))
      INTO retry_body,retry_slides;
    IF retry_body OR retry_slides THEN
     UPDATE studio.studio_knowledge_imports SET
       body_job_id=CASE WHEN retry_body THEN NULL ELSE body_job_id END,
       slides_job_id=CASE WHEN retry_slides THEN NULL ELSE slides_job_id END
       WHERE location_id=i.location_id AND record_id=i.record_id;
    END IF;
   END IF;
   PERFORM studio.studio_import_knowledge_advance(i.location_id,i.record_id);
   n:=n+1;
  EXCEPTION WHEN insufficient_privilege THEN
   UPDATE studio.studio_knowledge_imports SET retry_after='infinity'
     WHERE location_id=x.location_id AND record_id=x.record_id;
  WHEN OTHERS THEN
   UPDATE studio.studio_knowledge_imports SET retry_after=clock_timestamp()+interval '15 minutes'
     WHERE location_id=x.location_id AND record_id=x.record_id;
   RAISE WARNING 'import knowledge nudge failed: %', SQLSTATE;
  END;
 END LOOP;
 RETURN n;
END $$;
