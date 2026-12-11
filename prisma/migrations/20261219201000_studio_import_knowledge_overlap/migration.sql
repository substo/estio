-- A paired Mac may claim just the active video's transcript intake during its slide scan.
-- Retain the agent's existing admission, device lock, provider order and lease machinery.
DO $migration$
DECLARE def text; patched text;
BEGIN
 def:=pg_get_functiondef('studio.studio_knowledge_agent_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
 patched:=replace(def,
  'AND NOT EXISTS (SELECT 1 FROM studio.studio_jobs WHERE device_id=d.id AND status=''running'' AND lease_expires_at>clock_timestamp()) THEN',
  $body$AND NOT EXISTS (
   SELECT 1 FROM studio.studio_jobs active
   WHERE active.device_id=d.id AND active.status='running' AND active.lease_expires_at>clock_timestamp()
     AND (p_body->>'importKnowledgeOnly' IS DISTINCT FROM 'true'
       OR active.kind<>'studio.video_transcribe'
       OR active.lease_owner IS DISTINCT FROM p_body->>'workerId')
  ) THEN$body$);
 IF patched=def THEN RAISE EXCEPTION 'Missing serialized Knowledge claim'; END IF;
 def:=patched;
 patched:=replace(def,'ORDER BY created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED;',
  $body$AND (p_body->>'importKnowledgeOnly' IS DISTINCT FROM 'true' OR EXISTS (
     SELECT 1 FROM studio.studio_knowledge_imports i
     JOIN studio.studio_video_transcriptions t ON t.location_id=i.location_id AND t.id=i.transcription_id
     JOIN studio.studio_jobs video ON video.id=t.job_id AND video.location_id=t.location_id
     WHERE i.location_id=d.location_id AND i.body_job_id=studio_jobs.id AND t.transcript_applied
       AND t.status='running' AND video.kind='studio.video_transcribe'
       AND video.device_id=d.id AND video.status='running' AND video.lease_expires_at>clock_timestamp()
       AND video.lease_owner=p_body->>'workerId'
   ))
   ORDER BY created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED;$body$);
 IF patched=def THEN RAISE EXCEPTION 'Missing Knowledge job selector'; END IF;
 def:=patched;
 patched:=replace(def,' RETURN studio.studio_knowledge_feature_card_device_command',
  E' IF p_operation=''claim'' AND p_body->>''importKnowledgeOnly''=''true'' THEN RETURN ''[]''::jsonb; END IF;\n RETURN studio.studio_knowledge_feature_card_device_command');
 IF patched=def THEN RAISE EXCEPTION 'Missing Knowledge claim fallthrough'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_priority_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
 patched:=replace(def,$body$ if p_operation='claim' and p_body->>'ownerVideoOnly'='true' then$body$,
  $body$ if p_operation='claim' and p_body->>'importKnowledgeOnly'='true' then
  return studio.studio_knowledge_agent_device_command(p_token_hash,p_app,p_operation,p_body,p_estio_authorized_by,p_observed);
 end if;
 if p_operation='claim' and p_body->>'ownerVideoOnly'='true' then$body$);
 IF patched=def THEN RAISE EXCEPTION 'Missing priority claim'; END IF;
 EXECUTE patched;
END $migration$;
