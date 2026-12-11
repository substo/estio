-- Library imports learn through the single Knowledge agent.
--
-- An imported item asks for ONE `studio.knowledge_agent` run through `studio_queue_knowledge_intake`, like watches and pastes.
-- The run starts when the transcript is saved (the Mac says so before it scans slides), not when the whole transcription ends.
-- The slides arrive later as a follow-up run that reads only the on-screen text.
--
-- 1. A run may read a part of the item: its body (the default) or its slide text.
-- 2. A summary or a note saved while a run works no longer invalidates the run: the run is pinned to the text it read.
-- 3. The Mac reports "transcript saved" and the server applies the transcript to the source at once.
-- 4. An import is recorded as an intent. Triggers advance it; nothing polls.
-- 5. A subject that applies automatically applies the import run's updates without review.
-- 6. What the run taught, and the notices that go to the owner, are stored here and delivered by the server.

-- 1. Parts ------------------------------------------------------------------------------------------------------------------
ALTER TABLE studio.studio_knowledge_agent_intakes ADD COLUMN part text NOT NULL DEFAULT 'body' CHECK (part IN ('body','slides'));

-- The on-screen text of a talk, one block per slide, with the time it appeared. Empty when no slide carries text.
CREATE FUNCTION studio.studio_knowledge_agent_slides_text(p_location text, p_source uuid) RETURNS text
LANGUAGE sql STABLE SET search_path='' AS $$
 WITH run AS (
   SELECT id FROM studio.studio_video_transcriptions
   WHERE location_id=p_location AND record_id=p_source AND status IN ('ready','partial') AND visual_status='ready'
   ORDER BY created_at DESC,id LIMIT 1)
 SELECT nullif(string_agg('['||lpad(floor(f.time_seconds/3600)::text,2,'0')||':'||lpad(floor((f.time_seconds%3600)/60)::text,2,'0')||':'
     ||lpad(floor(f.time_seconds%60)::text,2,'0')||'] '||btrim(f.ocr_text),E'\n\n' ORDER BY f.time_seconds,f.frame_index),'')
 FROM studio.studio_video_frames f JOIN run ON f.transcription_id=run.id
 WHERE f.location_id=p_location AND f.status='verified' AND btrim(f.ocr_text)<>''
$$;
REVOKE ALL ON FUNCTION studio.studio_knowledge_agent_slides_text(text,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION studio.studio_knowledge_agent_part_body(p_location text, p_source uuid, p_payload jsonb, p_part text) RETURNS text
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT CASE WHEN p_part='slides' THEN studio.studio_knowledge_agent_slides_text(p_location,p_source)
   ELSE studio.studio_knowledge_agent_body(p_payload) END
$$;
REVOKE ALL ON FUNCTION studio.studio_knowledge_agent_part_body(text,uuid,jsonb,text) FROM PUBLIC,anon,authenticated,service_role;

-- 2. Pin the text, not the record version ----------------------------------------------------------------------------------
-- A finished summary, a note or a transcript refresh bumps the record version while a run reads. The text the run read is what
-- matters, so the run keeps its pin on the text hash alone. The tools and the completion read the part the run was started for.
DO $migration$
DECLARE def text; patched text;
BEGIN
 def:=pg_get_functiondef('studio.studio_knowledge_agent_tool_before_duplicate_guard(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)'::regprocedure);
 patched:=replace(def,'studio.studio_knowledge_agent_body(r.payload)','studio.studio_knowledge_agent_part_body(r.location_id,r.id,r.payload,p_intake.part)');
 patched:=replace(patched,'NOT FOUND OR r.version<>p_intake.source_version OR','NOT FOUND OR');
 -- A slide run sees what the transcript run proposed and is still waiting for review, so it does not propose it twice.
 patched:=replace(patched,'''earlierProposals'',CASE WHEN offset_n=0 AND j.payload->>''sourceKind''=''thread'' THEN (',
  '''earlierProposals'',CASE WHEN offset_n=0 AND j.payload->>''part''=''slides'' THEN (SELECT coalesce(jsonb_agg(jsonb_build_object(''id'',u.id,''topicId'',u.topic_id,
     ''targetId'',u.target_insight_id,''operation'',u.action,''text'',left(u.proposed_statement,1200)) ORDER BY u.created_at,u.id),''[]'')
     FROM studio.studio_knowledge_updates u WHERE u.location_id=j.location_id AND u.subject_id=subject AND u.status=''proposed''
       AND u.produced_by_job_id IN (SELECT ik.job_id FROM studio.studio_knowledge_agent_intakes ik
         WHERE ik.location_id=j.location_id AND ik.source_id=p_intake.source_id AND ik.part=''body''))
   WHEN offset_n=0 AND j.payload->>''sourceKind''=''thread'' THEN (');
 IF patched=def OR patched LIKE '%studio_knowledge_agent_body(%' OR patched LIKE '%r.version<>p_intake.source_version%' OR patched NOT LIKE '%j.payload->>''part''=''slides''%' THEN
  RAISE EXCEPTION 'Missing source body pin in the agent tools'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_complete_knowledge_agent(studio.studio_jobs,studio.studio_knowledge_agent_intakes,jsonb)'::regprocedure);
 patched:=replace(def,'studio.studio_knowledge_agent_body(rec.payload)','studio.studio_knowledge_agent_part_body(rec.location_id,rec.id,rec.payload,p_intake.part)');
 patched:=replace(patched,'NOT FOUND OR rec.version<>p_intake.source_version OR','NOT FOUND OR');
 IF patched=def OR patched LIKE '%studio_knowledge_agent_body(%' OR patched LIKE '%rec.version<>p_intake.source_version%' THEN
  RAISE EXCEPTION 'Missing source body pin in the agent completion'; END IF;
 EXECUTE patched;
END $migration$;

-- The single chokepoint takes the part. An unchanged item replays by its text hash, whatever the record version has become.
DO $migration$
DECLARE def text; patched text;
BEGIN
 def:=pg_get_functiondef('studio.studio_queue_knowledge_intake(text,text,text,uuid,uuid,uuid,text,uuid)'::regprocedure);
 patched:=replace(def,'p_transcription uuid DEFAULT NULL::uuid)','p_transcription uuid DEFAULT NULL::uuid, p_part text DEFAULT ''body''::text)');
 patched:=replace(patched,' body:=studio.studio_knowledge_agent_body(r.payload);',
   E' IF p_part IS NULL OR p_part NOT IN (''body'',''slides'') THEN RAISE EXCEPTION ''Invalid source part'' USING ERRCODE=''22023''; END IF;\n body:=studio.studio_knowledge_agent_part_body(p_location,r.id,r.payload,p_part);');
 patched:=replace(patched,'AND i.source_version=r.version AND i.body_hash=digest','AND i.part=p_part AND i.body_hash=digest');
 patched:=replace(patched,'jsonb_build_array(p_location,r.id,r.version,digest,p_subject,tries)','jsonb_build_array(p_location,r.id,p_part,digest,p_subject,tries)');
 patched:=replace(patched,E'\'authority\',p_authority,\'promptVersion\',\'studio.knowledge-agent.v1\')',
   E'\'authority\',p_authority,\'promptVersion\',\'studio.knowledge-agent.v1\')||CASE WHEN p_part<>\'body\' THEN jsonb_build_object(\'part\',p_part) ELSE \'{}\'::jsonb END');
 patched:=replace(patched,'INSERT INTO studio.studio_knowledge_agent_intakes(location_id,id,source_id,source_version,body_hash,job_id)
 VALUES(p_location,rev,r.id,r.version,digest,j.id);','INSERT INTO studio.studio_knowledge_agent_intakes(location_id,id,source_id,source_version,body_hash,job_id,part)
 VALUES(p_location,rev,r.id,r.version,digest,j.id,p_part);');
 IF patched=def OR patched NOT LIKE '%p_part text DEFAULT%' OR patched LIKE '%studio_knowledge_agent_body(%' OR patched LIKE '%i.source_version=r.version%'
   OR patched NOT LIKE '%body_hash,job_id,part)%' OR patched NOT LIKE '%jsonb_build_object(''part'',p_part)%' THEN
  RAISE EXCEPTION 'Missing intake part patch'; END IF;
 EXECUTE patched;
END $migration$;
DROP FUNCTION studio.studio_queue_knowledge_intake(text,text,text,uuid,uuid,uuid,text,uuid);
REVOKE ALL ON FUNCTION studio.studio_queue_knowledge_intake(text,text,text,uuid,uuid,uuid,text,uuid,text) FROM PUBLIC,anon,authenticated,service_role;

-- 3. The Mac says the transcript is saved ------------------------------------------------------------------------------------
-- Applies the saved chunks to the source like the final result does, while the slide scan is still running. The final result
-- finds the same text already there and leaves the record alone, so a run that started on the transcript keeps its pin.
CREATE FUNCTION studio.studio_apply_saved_transcript(p_location text, p_transcription uuid, p_chunks integer) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE t studio.studio_video_transcriptions%rowtype; rec studio.studio_records%rowtype; text_out text; applied boolean;
BEGIN
 SELECT * INTO t FROM studio.studio_video_transcriptions WHERE location_id=p_location AND id=p_transcription FOR UPDATE;
 IF NOT FOUND OR t.status<>'running' THEN RETURN false; END IF;
 IF p_chunks IS NULL OR p_chunks NOT BETWEEN 1 AND 80 THEN RAISE EXCEPTION 'Invalid chunk count' USING ERRCODE='22023'; END IF;
 IF (SELECT count(*) FROM studio.studio_video_transcript_chunks WHERE location_id=p_location AND transcription_id=p_transcription AND chunk_index<p_chunks)<>p_chunks THEN
  RAISE EXCEPTION 'Transcript chunks are missing' USING ERRCODE='22023';
 END IF;
 DELETE FROM studio.studio_video_transcript_chunks WHERE location_id=p_location AND transcription_id=p_transcription AND chunk_index>=p_chunks;
 SELECT string_agg('['||lpad((floor((s.v->>'start')::numeric/3600))::text,2,'0')||':'||lpad((floor(((s.v->>'start')::numeric%3600)/60))::text,2,'0')||':'||lpad((floor((s.v->>'start')::numeric%60))::text,2,'0')||'] '||btrim(s.v->>'text'),E'\n' ORDER BY c.chunk_index,s.o)
  INTO text_out FROM studio.studio_video_transcript_chunks c CROSS JOIN LATERAL jsonb_array_elements(c.segments) WITH ORDINALITY AS s(v,o)
  WHERE c.location_id=t.location_id AND c.transcription_id=t.id;
 IF coalesce(text_out,'')='' OR char_length(text_out)>400000 THEN RETURN false; END IF;
 SELECT * INTO rec FROM studio.studio_records WHERE location_id=t.location_id AND id=t.record_id FOR UPDATE;
 applied:=coalesce(FOUND AND NOT rec.archived AND (coalesce(btrim(rec.payload->>'transcript'),'')='' OR coalesce(rec.payload->>'transcriptOrigin','')='mac_local'),false);
 IF NOT applied THEN RETURN false; END IF;
 IF rec.payload->>'transcriptionId' IS DISTINCT FROM t.id::text OR rec.payload->>'transcript' IS DISTINCT FROM text_out THEN
  UPDATE studio.studio_records SET payload=payload||jsonb_strip_nulls(jsonb_build_object('transcript',text_out,'transcriptOrigin','mac_local',
    'transcriptMethod',t.method,'transcriptLanguage',t.language,'transcriptAt',clock_timestamp(),'transcriptionId',t.id)),
   version=version+1,updated_at=clock_timestamp() WHERE location_id=t.location_id AND id=t.record_id;
 END IF;
 UPDATE studio.studio_video_transcriptions SET transcript_applied=true,transcript_chars=char_length(text_out),updated_at=clock_timestamp()
 WHERE location_id=t.location_id AND id=t.id;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION studio.studio_apply_saved_transcript(text,uuid,integer) FROM PUBLIC,anon,authenticated,service_role;

DO $migration$
DECLARE def text; patched text;
BEGIN
 def:=pg_get_functiondef('studio.studio_video_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
 -- The new operation uses the same lease checks as the chunk operation.
 patched:=replace(def,'''video_transcript_chunk'',''video_frames_reserve'',''video_frames_verify''','''video_transcript_chunk'',''video_transcript_saved'',''video_frames_reserve'',''video_frames_verify''');
 patched:=replace(patched,E'  if p_operation=\'video_frames_reserve\' then\n',
  E'  if p_operation=\'video_transcript_saved\' then\n   if coalesce(p_body->>\'chunkCount\',\'\') !~ \'^[0-9]{1,2}$\' then raise exception \'Invalid chunk count\' using errcode=\'22023\'; end if;\n'
  || E'   return to_jsonb(studio.studio_apply_saved_transcript(d.location_id,t.id,(p_body->>\'chunkCount\')::integer));\n  end if;\n\n  if p_operation=\'video_frames_reserve\' then\n');
 -- The final result leaves a transcript that is already applied untouched.
 patched:=replace(patched,E'  if applied then\n   update studio.studio_records set payload=payload||jsonb_strip_nulls(jsonb_build_object(\'transcript\',text_out,',
  E'  if applied and not (rec.payload->>\'transcriptionId\' is not distinct from t.id::text and rec.payload->>\'transcript\' is not distinct from text_out) then\n   update studio.studio_records set payload=payload||jsonb_strip_nulls(jsonb_build_object(\'transcript\',text_out,');
 IF patched=def OR patched NOT LIKE '%p_operation=''video_transcript_saved''%' OR patched NOT LIKE '%if applied and not (rec.payload%' THEN
  RAISE EXCEPTION 'Missing video transcript-saved patch'; END IF;
 EXECUTE patched;
END $migration$;

-- 4. Import intents, notices and the single advance function -----------------------------------------------------------------
CREATE TABLE studio.studio_knowledge_imports (
 location_id text NOT NULL,
 record_id uuid NOT NULL,
 app text NOT NULL CHECK (app IN ('estio','substo')),
 actor text NOT NULL,
 subject_id uuid NOT NULL,
 transcription_id uuid,
 body_job_id uuid REFERENCES studio.studio_jobs(id) ON DELETE SET NULL,
 slides_job_id uuid REFERENCES studio.studio_jobs(id) ON DELETE SET NULL,
 requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (location_id,record_id),
 FOREIGN KEY (location_id,record_id) REFERENCES studio.studio_records(location_id,id) ON DELETE CASCADE,
 FOREIGN KEY (location_id,subject_id) REFERENCES studio.studio_knowledge_topics(location_id,id) ON DELETE CASCADE
);
CREATE INDEX studio_knowledge_imports_body_job ON studio.studio_knowledge_imports(body_job_id) WHERE body_job_id IS NOT NULL;
CREATE INDEX studio_knowledge_imports_slides_job ON studio.studio_knowledge_imports(slides_job_id) WHERE slides_job_id IS NOT NULL;
CREATE INDEX studio_knowledge_imports_recent ON studio.studio_knowledge_imports(location_id,requested_at);
CREATE INDEX studio_knowledge_imports_transcription ON studio.studio_knowledge_imports(location_id,transcription_id) WHERE transcription_id IS NOT NULL;
ALTER TABLE studio.studio_knowledge_imports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON studio.studio_knowledge_imports FROM PUBLIC,anon,authenticated,service_role;

-- One row per thing the owner should hear about; the server delivers it through the in-app notifications and marks it.
CREATE TABLE studio.studio_knowledge_import_notices (
 location_id text NOT NULL,
 record_id uuid NOT NULL,
 kind text NOT NULL CHECK (kind IN ('done','review','failed','blocked')),
 ref text NOT NULL DEFAULT '',
 app text NOT NULL,
 actor text NOT NULL,
 payload jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(payload)='object'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 delivered_at timestamptz,
 outcome text,
 PRIMARY KEY (location_id,record_id,kind,ref),
 FOREIGN KEY (location_id,record_id) REFERENCES studio.studio_records(location_id,id) ON DELETE CASCADE
);
CREATE INDEX studio_knowledge_import_notices_pending ON studio.studio_knowledge_import_notices(created_at) WHERE delivered_at IS NULL;
ALTER TABLE studio.studio_knowledge_import_notices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON studio.studio_knowledge_import_notices FROM PUBLIC,anon,authenticated,service_role;

-- The subject an import goes to when the owner did not choose: the last one an import used, else the one with most takeaways.
CREATE FUNCTION studio.studio_import_default_subject(p_location text) RETURNS uuid
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(
  (SELECT i.subject_id FROM studio.studio_knowledge_imports i
    JOIN studio.studio_knowledge_topics t ON t.location_id=i.location_id AND t.id=i.subject_id AND t.subject_id=t.id
   WHERE i.location_id=p_location ORDER BY i.requested_at DESC LIMIT 1),
  (SELECT t.id FROM studio.studio_knowledge_topics t WHERE t.location_id=p_location AND t.subject_id=t.id
   ORDER BY (SELECT count(*) FROM studio.studio_knowledge_insights k WHERE k.location_id=t.location_id AND k.subject_id=t.id
              AND k.status='approved' AND k.superseded_by IS NULL) DESC, lower(t.payload->>'name'), t.id LIMIT 1))
$$;
REVOKE ALL ON FUNCTION studio.studio_import_default_subject(text) FROM PUBLIC,anon,authenticated,service_role;

-- What the runs of one import taught, counted from the updates they produced.
CREATE FUNCTION studio.studio_import_taught(p_location text, p_record uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object('subjectId',i.subject_id,'subject',t.payload->>'name',
   'added',count(u.id) FILTER (WHERE u.status IN ('applied','auto_applied') AND u.undone_at IS NULL AND u.action='add'
     AND coalesce(u.pilot_change#>>'{input,operation}','insert') NOT IN ('merge','move')),
   'updated',count(u.id) FILTER (WHERE u.status IN ('applied','auto_applied') AND u.undone_at IS NULL AND (u.action<>'add'
     OR u.pilot_change#>>'{input,operation}' IN ('merge','move'))),
   'review',count(u.id) FILTER (WHERE u.status='proposed'),
   'auto',count(u.id) FILTER (WHERE u.status='auto_applied' AND u.undone_at IS NULL))
 FROM studio.studio_knowledge_imports i
 JOIN studio.studio_knowledge_topics t ON t.location_id=i.location_id AND t.id=i.subject_id
 LEFT JOIN studio.studio_knowledge_updates u ON u.location_id=i.location_id AND u.produced_by_job_id IN (i.body_job_id,i.slides_job_id)
 WHERE i.location_id=p_location AND i.record_id=p_record
 GROUP BY i.subject_id,t.payload->>'name'
$$;
REVOKE ALL ON FUNCTION studio.studio_import_taught(text,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Records one notice. A repeat of the same thing is ignored.
CREATE FUNCTION studio.studio_import_notice(p_location text, p_record uuid, p_kind text, p_ref text, p_app text, p_actor text, p_payload jsonb) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 INSERT INTO studio.studio_knowledge_import_notices(location_id,record_id,kind,ref,app,actor,payload)
 VALUES(p_location,p_record,p_kind,coalesce(p_ref,''),p_app,p_actor,coalesce(p_payload,'{}'))
 ON CONFLICT DO NOTHING
$$;
REVOKE ALL ON FUNCTION studio.studio_import_notice(text,uuid,text,text,text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- 5. A subject that applies automatically applies an import run's updates ----------------------------------------------------
-- The evidence of a proposal without a watch is trusted when its subject applies automatically. Contradictions, merges and
-- anything the command refuses stay in the inbox.
DO $migration$
DECLARE def text; patched text;
BEGIN
 def:=pg_get_functiondef('studio.studio_knowledge_update_evidence(text,uuid,jsonb)'::regprocedure);
 patched:=replace(def,'''trust'',CASE WHEN v_ref->>''watchId'' IS NOT NULL AND v_watch.enabled IS DISTINCT FROM true THEN false ELSE v_watch.trust_auto_apply END',
  '''trust'',CASE WHEN v_ref->>''watchId'' IS NULL THEN coalesce((SELECT payload#>>''{subject,outlineAutoApply}''=''true'' FROM studio.studio_knowledge_topics
     WHERE location_id=p_location AND id=p_subject AND subject_id=id),false)
     AND EXISTS (SELECT 1 FROM studio.studio_knowledge_imports i WHERE i.location_id=p_location AND i.subject_id=p_subject
       AND i.record_id=v_source AND i.body_job_id IS NOT NULL)
   WHEN v_watch.enabled IS DISTINCT FROM true THEN false ELSE v_watch.trust_auto_apply END');
 IF patched=def THEN RAISE EXCEPTION 'Missing evidence trust patch'; END IF;
 EXECUTE patched;
END $migration$;

CREATE FUNCTION studio.studio_import_auto_apply(p_location text, p_app text, p_actor text, p_job uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE u record; n integer:=0;
BEGIN
 FOR u IN SELECT up.id FROM studio.studio_knowledge_updates up
   JOIN studio.studio_knowledge_topics t ON t.location_id=up.location_id AND t.id=up.subject_id
  WHERE up.location_id=p_location AND up.produced_by_job_id=p_job AND up.status='proposed' AND up.action<>'contradict'
    AND t.payload#>>'{subject,outlineAutoApply}'='true' ORDER BY up.created_at,up.id
 LOOP
  BEGIN
   PERFORM studio.studio_knowledge_update_command(p_location,p_app,p_actor,gen_random_uuid(),u.id,'auto','{}'::jsonb);
   n:=n+1;
  EXCEPTION WHEN OTHERS THEN NULL; -- stays in the inbox for the owner
  END;
 END LOOP;
 RETURN n;
END $$;
REVOKE ALL ON FUNCTION studio.studio_import_auto_apply(text,text,text,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- 6. Advance an import --------------------------------------------------------------------------------------------------------
-- Called by the triggers below, by the request, and by the nudge. It never blocks the change that called it.
CREATE FUNCTION studio.studio_import_knowledge_advance(p_location text, p_record uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE i studio.studio_knowledge_imports%rowtype; r studio.studio_records%rowtype; t studio.studio_video_transcriptions%rowtype;
 bj studio.studio_jobs%rowtype; sj studio.studio_jobs%rowtype; job uuid; body text; slides text; pending boolean; transcribing boolean;
 slides_none boolean; taught jsonb; review integer; notice_ref text;
BEGIN
 -- Completion can already hold the tree lock. A transcription must not wait on it
 -- while it holds its own job and transcription rows.
 IF NOT pg_try_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0)) THEN RETURN; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-import:'||p_location||':'||p_record,0));
 SELECT * INTO i FROM studio.studio_knowledge_imports WHERE location_id=p_location AND record_id=p_record FOR UPDATE;
 IF NOT FOUND THEN RETURN; END IF;
 SELECT * INTO r FROM studio.studio_records WHERE location_id=p_location AND id=p_record;
 IF NOT FOUND OR r.archived THEN RETURN; END IF;
 IF i.transcription_id IS NOT NULL THEN
  SELECT * INTO t FROM studio.studio_video_transcriptions WHERE location_id=p_location AND id=i.transcription_id;
 END IF;
 transcribing:=t.id IS NOT NULL AND t.status IN ('queued','running');
 pending:=transcribing AND NOT t.transcript_applied;

 -- The transcription itself stopped.
 IF t.id IS NOT NULL AND t.status IN ('failed','cancelled') THEN
  PERFORM studio.studio_import_notice(p_location,p_record,'failed',t.id::text,i.app,i.actor,
    jsonb_build_object('subjectId',i.subject_id,'step','transcription','message',left(coalesce(t.error_message,'The transcription stopped.'),300)));
 END IF;

 -- The run on the transcript (or on the saved text when there is no transcription to wait for).
 IF i.body_job_id IS NULL AND NOT pending THEN
  body:=studio.studio_knowledge_agent_body(r.payload);
  IF body IS NULL OR body !~ '[^[:space:]]' THEN
   IF t.id IS NULL OR t.status NOT IN ('failed','cancelled') THEN
    PERFORM studio.studio_import_notice(p_location,p_record,'blocked','evidence',i.app,i.actor,
      jsonb_build_object('subjectId',i.subject_id,'reason','evidence'));
   END IF;
  ELSE
   job:=studio.studio_queue_knowledge_intake(p_location,i.app,i.actor,p_record,i.subject_id,NULL,'community',CASE WHEN t.transcript_applied THEN t.id END,'body');
   IF job IS NULL THEN
    PERFORM studio.studio_import_notice(p_location,p_record,'blocked',CASE WHEN char_length(body)>200000 THEN 'too_long' ELSE 'mac' END,i.app,i.actor,
      jsonb_build_object('subjectId',i.subject_id,'reason',CASE WHEN char_length(body)>200000 THEN 'too_long' ELSE 'mac' END));
   ELSE
    UPDATE studio.studio_knowledge_imports SET body_job_id=job WHERE location_id=p_location AND record_id=p_record RETURNING * INTO i;
    UPDATE studio.studio_knowledge_import_notices SET delivered_at=clock_timestamp(),outcome='resolved'
    WHERE location_id=p_location AND record_id=p_record AND kind='blocked' AND delivered_at IS NULL;
   END IF;
  END IF;
 END IF;
 IF i.body_job_id IS NULL THEN RETURN; END IF;

 SELECT * INTO bj FROM studio.studio_jobs WHERE location_id=p_location AND id=i.body_job_id;
 IF t.id IS NOT NULL AND t.visual_status='failed' THEN
  PERFORM studio.studio_import_notice(p_location,p_record,'failed',t.id::text||':slides',i.app,i.actor,
    jsonb_build_object('subjectId',i.subject_id,'step','slides','message',left(coalesce(t.visual_error,'The slide scan stopped.'),300)));
 END IF;
 IF bj.status IN ('failed','cancelled') THEN
  PERFORM studio.studio_import_notice(p_location,p_record,'failed',bj.id::text,i.app,i.actor,
    jsonb_build_object('subjectId',i.subject_id,'step','knowledge','message',left(coalesce(bj.last_error_message,'The Knowledge run stopped.'),300)));
  RETURN;
 END IF;
 IF bj.status<>'succeeded' THEN RETURN; END IF;
 PERFORM studio.studio_import_auto_apply(p_location,i.app,i.actor,bj.id);

 -- The slides follow, once the talk has been taught and the scan has finished with text to read.
 IF i.slides_job_id IS NULL AND t.id IS NOT NULL AND t.status IN ('ready','partial') AND t.visual_status='ready' THEN
  slides:=studio.studio_knowledge_agent_slides_text(p_location,p_record);
  IF slides IS NOT NULL AND char_length(slides) BETWEEN 1 AND 200000 THEN
   job:=studio.studio_queue_knowledge_intake(p_location,i.app,i.actor,p_record,i.subject_id,NULL,'community',NULL,'slides');
   IF job IS NOT NULL THEN
    UPDATE studio.studio_knowledge_imports SET slides_job_id=job WHERE location_id=p_location AND record_id=p_record RETURNING * INTO i;
   END IF;
  END IF;
 END IF;
 slides_none:=i.slides_job_id IS NULL AND (t.id IS NULL OR t.status IN ('failed','cancelled')
   OR (t.status IN ('ready','partial') AND (t.visual_status<>'ready'
     OR coalesce(char_length(studio.studio_knowledge_agent_slides_text(p_location,p_record)),0) NOT BETWEEN 1 AND 200000)));
 IF i.slides_job_id IS NOT NULL THEN
  SELECT * INTO sj FROM studio.studio_jobs WHERE location_id=p_location AND id=i.slides_job_id;
  IF sj.status IN ('failed','cancelled') THEN
   PERFORM studio.studio_import_notice(p_location,p_record,'failed',sj.id::text,i.app,i.actor,
    jsonb_build_object('subjectId',i.subject_id,'step','slides','message',left(coalesce(sj.last_error_message,'The slide run stopped.'),300)));
   RETURN;
  END IF;
  IF sj.status<>'succeeded' THEN RETURN; END IF;
  PERFORM studio.studio_import_auto_apply(p_location,i.app,i.actor,sj.id);
 ELSIF NOT slides_none THEN RETURN; END IF;

 -- Everything the import asked for has finished.
 IF t.id IS NOT NULL AND t.status IN ('queued','running') THEN RETURN; END IF;
 taught:=studio.studio_import_taught(p_location,p_record);
 review:=coalesce((taught->>'review')::integer,0);
 notice_ref:=i.body_job_id::text||':'||coalesce(i.slides_job_id::text,'');
 IF NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_import_notices n
   WHERE n.location_id=p_location AND n.record_id=p_record AND n.ref=notice_ref AND n.kind IN ('done','review')) THEN
  PERFORM studio.studio_import_notice(p_location,p_record,CASE WHEN review>0 THEN 'review' ELSE 'done' END,notice_ref,i.app,i.actor,taught);
 END IF;
END $$;
REVOKE ALL ON FUNCTION studio.studio_import_knowledge_advance(text,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION studio.studio_import_knowledge_after_transcription() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 BEGIN
  PERFORM studio.studio_import_knowledge_advance(NEW.location_id,NEW.record_id);
 EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'import knowledge advance failed: %',SQLERRM;
 END;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION studio.studio_import_knowledge_after_transcription() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER studio_import_knowledge_transcription AFTER UPDATE OF status,transcript_applied ON studio.studio_video_transcriptions
 FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status OR OLD.transcript_applied IS DISTINCT FROM NEW.transcript_applied)
 EXECUTE FUNCTION studio.studio_import_knowledge_after_transcription();

CREATE FUNCTION studio.studio_import_knowledge_after_job() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE x record;
BEGIN
 FOR x IN SELECT location_id,record_id FROM studio.studio_knowledge_imports
   WHERE location_id=NEW.location_id AND (body_job_id=NEW.id OR slides_job_id=NEW.id)
 LOOP
  BEGIN
   PERFORM studio.studio_import_knowledge_advance(x.location_id,x.record_id);
  EXCEPTION WHEN OTHERS THEN
   RAISE WARNING 'import knowledge advance failed: %',SQLERRM;
  END;
 END LOOP;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION studio.studio_import_knowledge_after_job() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER studio_import_knowledge_job AFTER UPDATE OF status ON studio.studio_jobs
 FOR EACH ROW WHEN (NEW.kind='studio.knowledge_agent' AND NEW.status IN ('succeeded','failed','cancelled') AND OLD.status IS DISTINCT FROM NEW.status)
 EXECUTE FUNCTION studio.studio_import_knowledge_after_job();

-- The request that an import learns. Returns where it stands: started, waiting (for the transcript), blocked or no_subject.
CREATE FUNCTION studio.studio_request_import_knowledge(p_location text, p_app text, p_actor text, p_source uuid, p_transcription uuid, p_subject uuid)
 RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r studio.studio_records%rowtype; subj uuid; i studio.studio_knowledge_imports%rowtype; transcription uuid;
BEGIN
 PERFORM studio.studio_lock_location_member(p_location,p_app,p_actor);
 SELECT * INTO r FROM studio.studio_records WHERE location_id=p_location AND id=p_source AND kind='reference' AND NOT archived;
 IF NOT FOUND THEN RAISE EXCEPTION 'Saved source evidence unavailable' USING ERRCODE='P0002'; END IF;
 IF p_transcription IS NOT NULL AND NOT EXISTS (SELECT 1 FROM studio.studio_video_transcriptions WHERE id=p_transcription AND location_id=p_location AND record_id=p_source) THEN
  RAISE EXCEPTION 'Unknown source transcription' USING ERRCODE='22023';
 END IF;
 IF p_subject IS NOT NULL AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=p_subject AND subject_id=id) THEN
  RAISE EXCEPTION 'Subject unavailable' USING ERRCODE='P0002';
 END IF;
 subj:=coalesce(p_subject,studio.studio_import_default_subject(p_location));
 IF subj IS NULL THEN RETURN jsonb_build_object('state','no_subject'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-import:'||p_location||':'||p_source,0));
 transcription:=p_transcription;
 IF transcription IS NULL THEN
  SELECT v.id INTO transcription FROM studio.studio_video_transcriptions v
  WHERE v.location_id=p_location AND v.record_id=p_source AND v.pass='full' AND NOT v.gated
    AND v.status IN ('queued','running','ready','partial')
  ORDER BY v.created_at DESC,v.id DESC LIMIT 1;
 END IF;
 INSERT INTO studio.studio_knowledge_imports(location_id,record_id,app,actor,subject_id,transcription_id)
 VALUES(p_location,p_source,p_app,p_actor,subj,transcription)
 ON CONFLICT (location_id,record_id) DO UPDATE SET app=excluded.app,actor=excluded.actor,
  transcription_id=coalesce(excluded.transcription_id,studio.studio_knowledge_imports.transcription_id),
  body_job_id=CASE WHEN studio.studio_knowledge_imports.subject_id=excluded.subject_id
     AND (excluded.transcription_id IS NULL OR studio.studio_knowledge_imports.transcription_id=excluded.transcription_id)
     AND NOT EXISTS (SELECT 1 FROM studio.studio_jobs j WHERE j.id=studio_knowledge_imports.body_job_id AND j.status IN ('failed','cancelled'))
    THEN studio.studio_knowledge_imports.body_job_id END,
  slides_job_id=CASE WHEN studio.studio_knowledge_imports.subject_id=excluded.subject_id
     AND (excluded.transcription_id IS NULL OR studio.studio_knowledge_imports.transcription_id=excluded.transcription_id)
     AND NOT EXISTS (SELECT 1 FROM studio.studio_jobs j WHERE j.id=studio_knowledge_imports.slides_job_id AND j.status IN ('failed','cancelled'))
    THEN studio.studio_knowledge_imports.slides_job_id END,
  subject_id=excluded.subject_id,requested_at=clock_timestamp();
 PERFORM studio.studio_import_knowledge_advance(p_location,p_source);
 SELECT * INTO i FROM studio.studio_knowledge_imports WHERE location_id=p_location AND record_id=p_source;
 RETURN jsonb_build_object('state',CASE WHEN i.body_job_id IS NOT NULL THEN 'started'
   WHEN EXISTS (SELECT 1 FROM studio.studio_video_transcriptions v WHERE v.id=i.transcription_id AND v.status IN ('queued','running') AND NOT v.transcript_applied) THEN 'waiting'
   ELSE 'blocked' END,'subjectId',subj);
END $$;
REVOKE ALL ON FUNCTION studio.studio_request_import_knowledge(text,text,text,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- A Mac that was away comes back: imports that could not start are tried again. Bounded, indexed and idempotent.
CREATE FUNCTION studio.studio_import_knowledge_nudge(p_location text DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE x record; n integer:=0;
BEGIN
 FOR x IN SELECT i.location_id,i.record_id FROM studio.studio_knowledge_imports i
   JOIN studio.studio_records r ON r.location_id=i.location_id AND r.id=i.record_id AND NOT r.archived
   LEFT JOIN studio.studio_video_transcriptions t ON t.location_id=i.location_id AND t.id=i.transcription_id
   LEFT JOIN studio.studio_jobs bj ON bj.id=i.body_job_id
   LEFT JOIN studio.studio_jobs sj ON sj.id=i.slides_job_id
   WHERE (p_location IS NULL OR i.location_id=p_location)
     AND i.requested_at>clock_timestamp()-interval '7 days'
     AND (t.id IS NULL OR t.transcript_applied OR t.status NOT IN ('running','queued'))
     AND (bj.id IS NULL OR bj.status='succeeded' AND (sj.id IS NULL OR sj.status='succeeded')
       AND (t.id IS NULL OR t.status NOT IN ('running','queued')))
     AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_import_notices n
       WHERE n.location_id=i.location_id AND n.record_id=i.record_id AND (
         n.kind IN ('done','review') AND n.ref=coalesce(i.body_job_id::text,'')||':'||coalesce(i.slides_job_id::text,'')
         OR i.body_job_id IS NULL AND n.kind='failed' AND n.ref=i.transcription_id::text))
   ORDER BY i.requested_at DESC LIMIT 25
 LOOP
  BEGIN
   PERFORM studio.studio_import_knowledge_advance(x.location_id,x.record_id);
   n:=n+1;
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'import knowledge nudge failed: %',SQLERRM;
  END;
 END LOOP;
 RETURN n;
END $$;
REVOKE ALL ON FUNCTION studio.studio_import_knowledge_nudge(text) FROM PUBLIC,anon,authenticated,service_role;
