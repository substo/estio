-- A video import needs an explicit destination. Existing import rows are history,
-- with no permission to start new video work.
ALTER TABLE studio.studio_knowledge_imports
  ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN destination_id uuid,
  ADD COLUMN destination_path uuid[],
  ADD COLUMN destination_label text,
  ADD COLUMN confirmed_mode text CHECK (confirmed_mode IN ('ask','auto')),
  ADD COLUMN revoked_at timestamptz;
ALTER TABLE studio.studio_knowledge_imports
  DROP CONSTRAINT studio_knowledge_imports_pkey,
  -- A missing subject makes the stored destination unavailable.
  DROP CONSTRAINT studio_knowledge_imports_location_id_subject_id_fkey,
  ADD PRIMARY KEY (id);
CREATE UNIQUE INDEX studio_knowledge_import_legacy ON studio.studio_knowledge_imports(location_id,record_id)
  WHERE destination_id IS NULL;
CREATE UNIQUE INDEX studio_knowledge_import_destination
  ON studio.studio_knowledge_imports(location_id,record_id,destination_id) WHERE destination_id IS NOT NULL;

CREATE FUNCTION studio.studio_knowledge_is_library_video(r studio.studio_records) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT coalesce(studio.studio_video_id_of(r.source_url) IS NOT NULL
    OR nullif(r.payload->>'transcriptionId','') IS NOT NULL
    OR r.source_url ~* '(\.(mp4|mov|webm|m4v)([?#]|$)|/(video|videos|reel|reels|shorts)/|^https?://(www\.)?(vimeo\.com|fb\.watch)/)'
    OR lower(coalesce(r.payload->>'format',r.payload->>'mediaType',r.payload->>'media_type','')) ~ 'video|short|reel'
    OR EXISTS (SELECT FROM studio.studio_video_transcriptions t WHERE (t.location_id,t.record_id)=(r.location_id,r.id)),false)
$$;

CREATE FUNCTION studio.studio_knowledge_destination_paths(p_location text)
RETURNS TABLE(id uuid,subject_id uuid,parent_id uuid,name text,path text,path_ids uuid[],scope integer)
LANGUAGE sql STABLE SET search_path='' AS $$
  WITH RECURSIVE paths(id,subject_id,parent_id,name,path,path_ids,scope) AS (
    SELECT t.id,t.subject_id,t.parent_id,t.payload->>'name',t.payload->>'name',ARRAY[t.id],
      CASE t.payload->>'visibility' WHEN 'private' THEN 2 WHEN 'restricted' THEN 1 ELSE 0 END
    FROM studio.studio_knowledge_topics t WHERE t.location_id=p_location AND t.id=t.subject_id AND t.merged_into IS NULL
    UNION ALL
    SELECT t.id,t.subject_id,t.parent_id,t.payload->>'name',p.path||' / '||(t.payload->>'name'),p.path_ids||t.id,
      greatest(p.scope,CASE t.payload->>'visibility' WHEN 'private' THEN 2 WHEN 'restricted' THEN 1 ELSE 0 END)
    FROM paths p JOIN studio.studio_knowledge_topics t ON (t.location_id,t.subject_id,t.parent_id)=(p_location,p.subject_id,p.id)
    WHERE t.merged_into IS NULL AND NOT t.id=ANY(p.path_ids)
  )
  SELECT * FROM paths
$$;

CREATE FUNCTION studio.studio_video_destination_mode(p_location text,p_record uuid,p_subject uuid)
RETURNS text LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT studio.studio_knowledge_resolve_learning_mode(p_location,p_subject,ARRAY(
    SELECT s.id FROM studio.studio_knowledge_subject_sources s WHERE
      (s.location_id,s.subject_id,s.library_record_id)=(p_location,p_subject,p_record)
      AND s.enabled AND s.binned_at IS NULL AND s.retired_at IS NULL AND s.detached_at IS NULL
  ))->>'mode'
$$;

-- A stable binding owned by the confirming Account. Section continuations,
-- corrected-quote replay and allowance renewal can all check this same scope.
CREATE FUNCTION studio.studio_video_destination_current(i studio.studio_knowledge_imports) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT i.destination_id IS NOT NULL AND i.revoked_at IS NULL AND EXISTS (
   SELECT FROM studio.studio_records r
   JOIN studio.studio_location_members m ON (m.location_id,m.location_app,m.clerk_user_id)=(i.location_id,i.app,i.actor)
   JOIN studio.studio_knowledge_topics t ON (t.location_id,t.subject_id,t.id)=(i.location_id,i.subject_id,i.destination_id)
     AND t.merged_into IS NULL
   JOIN LATERAL (
     SELECT array_agg((element.value->>'id')::uuid ORDER BY element.ordinality) AS path_ids
     FROM jsonb_array_elements(studio.studio_knowledge_agent_path(i.location_id,i.subject_id,i.destination_id))
       WITH ORDINALITY element
   ) p ON p.path_ids=i.destination_path
   WHERE (r.location_id,r.id)=(i.location_id,i.record_id) AND NOT r.archived AND r.deleted_at IS NULL
     AND coalesce(r.payload->>'visibility','') NOT IN ('private','restricted')
     AND (studio.studio_knowledge_topic_scope(i.location_id,i.subject_id,i.destination_id)=0 OR m.role IN ('owner','admin'))
     AND NOT EXISTS (SELECT FROM studio.platform_profile_deletions d WHERE (d.app,d.clerk_user_id)=(i.app,i.actor))
     AND NOT EXISTS (SELECT FROM studio.studio_knowledge_subject_sources s
       WHERE (s.location_id,s.subject_id,s.library_record_id)=(i.location_id,i.subject_id,i.record_id)
         AND (s.detached_at IS NOT NULL OR s.binned_at IS NOT NULL OR s.retired_at IS NOT NULL OR NOT s.enabled))
 )
$$;

DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_request_import_knowledge(text,text,text,uuid,uuid,uuid)'::regprocedure);
  patched:=replace(def,' subj:=coalesce(p_subject,studio.studio_import_default_subject(p_location));',
    $new$ IF studio.studio_knowledge_is_library_video(r) THEN RETURN jsonb_build_object('state','library_only'); END IF;
 subj:=p_subject;$new$);
  patched:=replace(patched,'ON CONFLICT (location_id,record_id) DO UPDATE',
    'ON CONFLICT (location_id,record_id) WHERE destination_id IS NULL DO UPDATE');
  IF patched=def OR patched LIKE '%studio_import_default_subject%' THEN RAISE EXCEPTION 'Missing import request gate'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_wait_import_transcription(text,text,text,uuid,text,uuid)'::regprocedure);
  patched:=replace(def,' subject:=coalesce(p_subject,studio.studio_import_default_subject(p_location));',$new$
 IF EXISTS (SELECT FROM studio.studio_records r WHERE (r.location_id,r.id)=(p_location,p_source)
   AND studio.studio_knowledge_is_library_video(r)) THEN RETURN; END IF;
 subject:=p_subject;$new$);
  patched:=replace(patched,'ON CONFLICT (location_id,record_id) DO NOTHING',
    'ON CONFLICT (location_id,record_id) WHERE destination_id IS NULL DO NOTHING');
  IF patched=def OR patched LIKE '%studio_import_default_subject%' THEN RAISE EXCEPTION 'Missing transcription wait gate'; END IF;
  EXECUTE patched;
END $migration$;

DROP FUNCTION studio.studio_import_default_subject(text);

-- Pass authorization explicitly into the existing 4.6 queue. The original
-- overload remains for non-video Library records and authorized watches.
DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_queue_knowledge_intake(text,text,text,uuid,uuid,uuid,text,uuid,text)'::regprocedure);
  patched:=replace(def,'p_transcription uuid DEFAULT NULL::uuid, p_part text DEFAULT ''body''::text)',
    'p_transcription uuid, p_part text, p_destination_binding uuid)');
  patched:=replace(patched,'project_compat boolean:=false;', 'project_compat boolean:=false; destination studio.studio_knowledge_imports;');
  patched:=replace(patched,'  IF p_watch IS NULL THEN',$new$
  IF p_watch IS NULL THEN
    IF studio.studio_knowledge_is_library_video(r) THEN
      SELECT * INTO destination FROM studio.studio_knowledge_imports WHERE id=p_destination_binding
        AND (location_id,app,actor,record_id,subject_id)=(p_location,p_app,p_actor,p_source,p_subject);
      IF NOT FOUND OR NOT studio.studio_video_destination_current(destination) THEN RETURN NULL; END IF;
    END IF;$new$);
  patched:=replace(patched,$old$'authority',p_authority);$old$,$new$'authority',p_authority)
      ||CASE WHEN destination.id IS NULL THEN '{}'::jsonb
        ELSE jsonb_build_object('videoDestinationId',destination.id,'destinationTopicId',destination.destination_id) END;$new$);
  patched:=replace(patched,$old$'subjectId',p_subject,'topicId',p_subject,$old$,
    $new$'subjectId',p_subject,'topicId',coalesce(destination.destination_id,p_subject),$new$);
  patched:=replace(patched,$old$    CASE WHEN sectioned THEN '{"sourceSectionsVersion":1}'::jsonb ELSE '{}'::jsonb END||$old$,
    $new$    CASE WHEN destination.id IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('videoDestinationId',destination.id) END||
    CASE WHEN sectioned THEN '{"sourceSectionsVersion":1}'::jsonb ELSE '{}'::jsonb END||$new$);
  IF patched NOT LIKE '%p_destination_binding uuid)%' OR patched NOT LIKE '%destination.destination_id,p_subject%'
    OR patched NOT LIKE '%studio_video_destination_current%' THEN RAISE EXCEPTION 'Missing explicit queue binding'; END IF;
  EXECUTE patched;
END $migration$;

CREATE OR REPLACE FUNCTION studio.studio_queue_knowledge_intake(
  p_location text,p_app text,p_actor text,p_source uuid,p_subject uuid,p_watch uuid,p_authority text,
  p_transcription uuid DEFAULT NULL,p_part text DEFAULT 'body'
) RETURNS uuid LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  SELECT studio.studio_queue_knowledge_intake(p_location,p_app,p_actor,p_source,p_subject,p_watch,p_authority,p_transcription,p_part,NULL::uuid)
$$;

-- Keep the existing workflow for each binding independently, including its
-- transcript and later OCR checkpoints. The two-argument entry still serves
-- transcription events, job completion and existing callers.
DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_import_knowledge_advance(text,uuid)'::regprocedure);
  patched:=replace(def,'p_record uuid)','p_record uuid, p_binding uuid)');
  patched:=replace(patched,'WHERE location_id=p_location AND record_id=p_record FOR UPDATE;',
    'WHERE location_id=p_location AND record_id=p_record AND id=p_binding FOR UPDATE;');
  patched:=replace(patched,'IF NOT FOUND OR r.archived OR r.deleted_at IS NOT NULL THEN RETURN; END IF;',
    $new$IF NOT FOUND OR r.archived OR r.deleted_at IS NOT NULL
   OR (studio.studio_knowledge_is_library_video(r) AND NOT studio.studio_video_destination_current(i)) THEN RETURN; END IF;
 IF i.transcription_wait IS NOT NULL THEN
   IF i.destination_id IS NULL THEN RETURN; END IF;
   UPDATE studio.studio_knowledge_imports SET transcription_id=capture.id,transcription_wait=NULL
     FROM studio.studio_video_transcriptions capture WHERE studio_knowledge_imports.id=p_binding
       AND (capture.location_id,capture.record_id,capture.id::text)=(p_location,p_record,r.payload->>'transcriptionId')
       AND capture.transcript_applied
   RETURNING studio_knowledge_imports.* INTO i;
   IF NOT FOUND THEN RETURN; END IF;
 END IF;$new$);
  patched:=replace(patched,'IF NOT FOUND OR i.transcription_wait IS NOT NULL THEN RETURN; END IF;',
    'IF NOT FOUND THEN RETURN; END IF;');
  patched:=replace(patched,'WHERE (location_id,record_id)=(p_location,p_record)','WHERE id=p_binding');
  patched:=replace(patched,'WHERE location_id=p_location AND record_id=p_record RETURNING * INTO i;',
    'WHERE id=p_binding RETURNING * INTO i;');
  patched:=replace(patched,$old$END,'body');$old$,$new$END,'body',i.id);$new$);
  patched:=replace(patched,$old$NULL::uuid,'slides');$old$,$new$NULL::uuid,'slides',i.id);$new$);
  patched:=replace(patched,'taught:=studio.studio_import_taught(p_location,p_record);',$new$
 taught:=jsonb_strip_nulls(jsonb_build_object('subjectId',i.subject_id,'destinationId',i.destination_id,
   'bindingId',CASE WHEN i.destination_id IS NOT NULL THEN i.id END))||
   studio.studio_import_result_summary(p_location,p_record,i.subject_id,array_remove(ARRAY[i.body_job_id,i.slides_job_id],NULL));$new$);
  IF patched NOT LIKE '%p_binding uuid)%' OR patched NOT LIKE '%studio_video_destination_current(i)%'
    OR patched NOT LIKE '%''body'',i.id)%' OR patched NOT LIKE '%''slides'',i.id)%'
    OR patched LIKE '%studio_import_taught(p_location,p_record)%' THEN RAISE EXCEPTION 'Missing per-destination advance'; END IF;
  EXECUTE patched;
END $migration$;

CREATE OR REPLACE FUNCTION studio.studio_import_knowledge_advance(p_location text,p_record uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE binding uuid;
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0)) THEN RETURN; END IF;
  FOR binding IN SELECT id FROM studio.studio_knowledge_imports
    WHERE (location_id,record_id)=(p_location,p_record) AND revoked_at IS NULL ORDER BY id
  LOOP
    PERFORM studio.studio_import_knowledge_advance(p_location,p_record,binding);
  END LOOP;
END $$;

DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_import_knowledge_nudge(text)'::regprocedure);
  patched:=replace(def,'SELECT q.location_id,q.record_id FROM','SELECT q.location_id,q.record_id,q.id FROM');
  patched:=replace(patched,'AND q.retry_after<=statement_timestamp()',$new$AND q.retry_after<=statement_timestamp()
     AND (NOT studio.studio_knowledge_is_library_video(r) OR studio.studio_video_destination_current(q))$new$);
  patched:=replace(patched,'WHERE location_id=x.location_id AND record_id=x.record_id','WHERE id=x.id');
  patched:=replace(patched,'WHERE location_id=i.location_id AND record_id=i.record_id','WHERE id=i.id');
  -- The second update is a source notice, whose key is still the Library record.
  patched:=replace(patched,$old$WHERE id=i.id AND kind='blocked'$old$,
    $new$WHERE location_id=i.location_id AND record_id=i.record_id AND kind='blocked'$new$);
  patched:=replace(patched,'studio_import_knowledge_advance(i.location_id,i.record_id)',
    'studio_import_knowledge_advance(i.location_id,i.record_id,i.id)');
  IF patched NOT LIKE '%studio_video_destination_current(q)%' OR patched NOT LIKE '%WHERE id=x.id%'
    THEN RAISE EXCEPTION 'Missing scoped recovery'; END IF;
  EXECUTE patched;
END $migration$;

CREATE FUNCTION studio.studio_confirm_video_destination(p_location text,p_app text,p_actor text,p_source uuid,
  p_request uuid,p_choice jsonb,p_mode text,p_transcription uuid,p_wait text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r studio.studio_records; destination record; choice_id uuid; parent uuid; label text; result jsonb;
  i studio.studio_knowledge_imports; member_role text; replay jsonb; command jsonb; capture uuid;
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_actor,false);
  PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0));
  PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-import:'||p_location||':'||p_source,0));
  SELECT * INTO r FROM studio.studio_records WHERE (location_id,id)=(p_location,p_source) AND kind='reference'
    AND NOT archived AND deleted_at IS NULL FOR SHARE;
  IF NOT FOUND OR NOT studio.studio_knowledge_is_library_video(r)
    OR coalesce(r.payload->>'visibility','') IN ('private','restricted') THEN
    RAISE EXCEPTION 'Video is unavailable for Knowledge' USING ERRCODE='P0002';
  END IF;
  IF p_request IS NULL OR p_mode IS NULL OR p_mode NOT IN ('ask','auto') THEN
    RAISE EXCEPTION 'Confirm a destination and review setting' USING ERRCODE='22023';
  END IF;
  command:=jsonb_build_object('action','confirm_video_destination','actor',p_actor,'app',p_app,'source',p_source,
    'choice',p_choice,'mode',p_mode);
  SELECT c.request,c.result INTO replay,result FROM studio.studio_knowledge_commands c
    WHERE (c.location_id,c.request_id)=(p_location,p_request);
  IF FOUND THEN
    IF replay IS DISTINCT FROM command THEN RAISE EXCEPTION 'Request already used' USING ERRCODE='40001'; END IF;
    RETURN result;
  END IF;
  SELECT m.role INTO STRICT member_role FROM studio.studio_location_members m
    WHERE (m.location_id,m.location_app,m.clerk_user_id)=(p_location,p_app,p_actor);
  IF p_choice->>'kind'='existing' THEN
    choice_id:=(p_choice->>'id')::uuid;
  ELSIF p_choice->>'kind' IN ('subject','topic') THEN
    label:=btrim(p_choice->>'name');
    IF coalesce(char_length(label),0) NOT BETWEEN 1 AND 120 THEN
      RAISE EXCEPTION 'Enter a destination name' USING ERRCODE='22023';
    END IF;
    IF p_choice->>'kind'='topic' THEN
      parent:=(p_choice->>'parentId')::uuid;
      SELECT * INTO destination FROM studio.studio_knowledge_destination_paths(p_location) t WHERE t.id=parent;
      IF NOT FOUND OR destination.path IS DISTINCT FROM p_choice->>'expectedParentPath'
        OR (destination.scope>0 AND member_role NOT IN ('owner','admin')) THEN
        RAISE EXCEPTION 'Parent topic unavailable' USING ERRCODE='P0002';
      END IF;
    END IF;
    IF EXISTS (SELECT FROM studio.studio_knowledge_topics t
      WHERE t.location_id=p_location AND t.parent_id IS NOT DISTINCT FROM parent AND t.merged_into IS NULL
        AND studio.studio_knowledge_topic_key(t.payload->>'name')=studio.studio_knowledge_topic_key(label)) THEN
      RAISE EXCEPTION 'This destination already exists. Select it from search.' USING ERRCODE='23505';
    END IF;
    IF parent IS NULL THEN
      result:=studio.studio_create_knowledge_subject(p_location,p_app,p_actor,md5('video-subject:'||p_request)::uuid,label,p_choice->>'template',ARRAY(SELECT jsonb_array_elements_text(coalesce(p_choice->'lenses','[]'))));
    ELSE
      result:=studio.studio_create_knowledge_topic(p_location,p_app,p_actor,md5('video-topic:'||p_request)::uuid,destination.subject_id,parent,label);
    END IF;
    choice_id:=(result->>'topicId')::uuid;
  END IF;
  SELECT * INTO destination FROM studio.studio_knowledge_destination_paths(p_location) t WHERE t.id=choice_id;
  IF NOT FOUND OR (destination.scope>0 AND member_role NOT IN ('owner','admin')) THEN
    RAISE EXCEPTION 'Destination unavailable' USING ERRCODE='P0002';
  END IF;
  IF p_choice->>'kind'='existing' AND destination.path IS DISTINCT FROM p_choice->>'expectedPath' THEN
    RAISE EXCEPTION 'Destination moved. Confirm its current path.' USING ERRCODE='40001';
  END IF;
  IF p_mode IS DISTINCT FROM studio.studio_video_destination_mode(p_location,p_source,destination.subject_id) THEN
    RAISE EXCEPTION 'Review setting changed. Confirm the current setting.' USING ERRCODE='40001';
  END IF;
  SELECT t.id INTO capture FROM studio.studio_video_transcriptions t
    WHERE (t.location_id,t.record_id)=(p_location,p_source) AND t.pass='full' AND NOT t.gated
      AND t.status IN ('queued','running','ready','partial') AND (p_transcription IS NULL OR t.id=p_transcription)
    ORDER BY t.created_at DESC,t.id DESC LIMIT 1;
  INSERT INTO studio.studio_knowledge_imports(id,location_id,record_id,app,actor,subject_id,destination_id,destination_path,
    destination_label,confirmed_mode,transcription_id,transcription_wait)
  VALUES(p_request,p_location,p_source,p_app,p_actor,destination.subject_id,destination.id,destination.path_ids,destination.path,p_mode,
    capture,CASE WHEN capture IS NULL AND p_wait IN ('no_mac','transcription_off','tools_missing','companion_outdated') THEN p_wait END)
  ON CONFLICT (location_id,record_id,destination_id) WHERE destination_id IS NOT NULL DO NOTHING
  RETURNING * INTO i;
  IF NOT FOUND THEN
    SELECT * INTO STRICT i FROM studio.studio_knowledge_imports WHERE
      (location_id,record_id,destination_id)=(p_location,p_source,destination.id) FOR UPDATE;
    IF i.actor=p_actor AND i.app=p_app THEN
      UPDATE studio.studio_knowledge_imports SET revoked_at=NULL,confirmed_mode=p_mode,destination_path=destination.path_ids,
        destination_label=destination.path,transcription_id=coalesce(capture,transcription_id),
        retry_after='-infinity',retry_count=0,transcription_wait=CASE WHEN capture IS NOT NULL THEN NULL ELSE transcription_wait END,
        body_job_id=CASE WHEN EXISTS (SELECT FROM studio.studio_jobs j WHERE j.id=i.body_job_id
          AND j.status IN ('failed','dead','cancelled') AND coalesce(j.knowledge_ms_left,1)>0 AND coalesce(j.knowledge_tokens_left,1)>0)
          THEN NULL ELSE body_job_id END,
        slides_job_id=CASE WHEN EXISTS (SELECT FROM studio.studio_jobs j WHERE j.id=i.slides_job_id
          AND j.status IN ('failed','dead','cancelled') AND coalesce(j.knowledge_ms_left,1)>0 AND coalesce(j.knowledge_tokens_left,1)>0)
          THEN NULL ELSE slides_job_id END
      WHERE id=i.id RETURNING * INTO i;
    END IF;
  END IF;
  IF NOT studio.studio_video_destination_current(i) THEN
    RAISE EXCEPTION 'Destination link is unavailable' USING ERRCODE='P0002';
  END IF;
  PERFORM studio.studio_import_knowledge_advance(p_location,p_source,i.id);
  SELECT * INTO STRICT i FROM studio.studio_knowledge_imports WHERE id=i.id;
  result:=jsonb_build_object('state',CASE WHEN i.body_job_id IS NOT NULL THEN 'started' ELSE 'waiting' END,
    'bindingId',i.id,'subjectId',i.subject_id,'destinationId',i.destination_id,'path',destination.path);
  INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result) VALUES(p_location,p_request,command,result);
  RETURN result;
END $$;

CREATE FUNCTION studio.studio_revoke_video_destination(p_location text,p_app text,p_actor text,p_source uuid,p_binding uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_actor,false);
  PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0));
  UPDATE studio.studio_knowledge_imports i SET revoked_at=coalesce(i.revoked_at,clock_timestamp())
    WHERE (i.location_id,i.app,i.record_id,i.id)=(p_location,p_app,p_source,p_binding)
      AND i.destination_id IS NOT NULL AND (i.actor=p_actor OR EXISTS (
        SELECT FROM studio.studio_location_members m WHERE (m.location_id,m.location_app,m.clerk_user_id)=(p_location,p_app,p_actor)
          AND m.role IN ('owner','admin')
      ));
  IF NOT FOUND THEN RAISE EXCEPTION 'Destination link unavailable' USING ERRCODE='P0002'; END IF;
  WITH active AS (
    SELECT j.id FROM studio.studio_knowledge_imports i JOIN studio.studio_jobs j
      ON (j.location_id,j.id) IN ((i.location_id,i.body_job_id),(i.location_id,i.slides_job_id))
    WHERE i.id=p_binding AND j.status IN ('queued','running') FOR UPDATE OF j SKIP LOCKED
  )
  UPDATE studio.studio_jobs j
    SET status='cancelled',lease_token=NULL,lease_owner=NULL,lease_expires_at=NULL,
      finished_at=clock_timestamp(),updated_at=clock_timestamp(),last_error_code='knowledge_source_inactive'
    FROM active WHERE j.id=active.id;
END $$;

-- Fence every new read and write, including a leased run whose consent was
-- withdrawn. Authorized channel watches use their existing separate checks.
DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_lock_knowledge_source_intake(studio.studio_jobs,studio.studio_knowledge_agent_intakes)'::regprocedure);
  patched:=replace(def,'  IF s.visibility=', $new$
  IF watch IS NULL AND studio.studio_knowledge_is_library_video(r) AND NOT EXISTS (
    SELECT FROM studio.studio_knowledge_imports v
    WHERE v.id::text=i.source_item->>'videoDestinationId'
      AND (v.location_id,v.record_id,v.subject_id,v.destination_id::text,v.actor,v.app)=
        (j.location_id,i.source_id,subject,j.payload->>'topicId',j.created_by_clerk_user_id,i.source_item->>'app')
      AND studio.studio_video_destination_current(v)
  ) THEN RAISE EXCEPTION 'Video destination authorization unavailable' USING ERRCODE='KA008'; END IF;
  IF w.source_type='youtube_channel' AND EXISTS (SELECT FROM studio.studio_records v WHERE (v.location_id,v.id)=(j.location_id,i.source_id)) THEN
    PERFORM 1 FROM studio.studio_knowledge_channel_items x
    JOIN studio.platform_google_youtube_connections g ON (g.app,g.clerk_user_id,g.version)=(x.app,x.actor,x.connection_version)
    WHERE (x.location_id,x.record_id,x.watch_id,x.target_hash,x.app,x.actor)=
      (j.location_id,i.source_id,watch,i.source_item->>'targetHash',i.source_item->>'app',j.created_by_clerk_user_id)
      AND x.video_id=studio.studio_video_id_of(r.source_url)
      AND g.granted_scopes @> ARRAY['https://www.googleapis.com/auth/youtube.readonly']
    FOR SHARE OF x,g;
    IF NOT FOUND THEN RAISE EXCEPTION 'Channel evidence authorization unavailable' USING ERRCODE='KA008'; END IF;
  END IF;
  IF s.visibility=$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing video read and write fence'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_agent_proposal(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)'::regprocedure);
  patched:=replace(def,$old$j.payload->>'sourceKind'='topic' AND NOT$old$,
    $new$(j.payload->>'sourceKind'='topic' OR j.payload ? 'videoDestinationId') AND NOT$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing proposal destination scope'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_import_result_runs(text,text,text,uuid)'::regprocedure);
  patched:=replace(def,'SELECT i.subject_id,NULL::uuid,j.id','SELECT i.subject_id,CASE WHEN i.destination_id IS NOT NULL THEN i.id END,j.id');
  patched:=replace(patched,' WHERE (a.manages OR NOT EXISTS (',$new$
 WHERE (i.destination_id IS NULL OR a.manages OR studio.studio_knowledge_topic_scope(p_location,i.subject_id,i.destination_id)=0)
 AND (a.manages OR NOT EXISTS ($new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing result destination'; END IF;
  EXECUTE patched;
END $migration$;

REVOKE ALL ON FUNCTION
  studio.studio_knowledge_is_library_video(studio.studio_records),
  studio.studio_knowledge_destination_paths(text),
  studio.studio_video_destination_mode(text,uuid,uuid),
  studio.studio_video_destination_current(studio.studio_knowledge_imports),
  studio.studio_queue_knowledge_intake(text,text,text,uuid,uuid,uuid,text,uuid,text,uuid),
  studio.studio_import_knowledge_advance(text,uuid,uuid),
  studio.studio_confirm_video_destination(text,text,text,uuid,uuid,jsonb,text,uuid,text),
  studio.studio_revoke_video_destination(text,text,text,uuid,uuid)
FROM PUBLIC,anon,authenticated,service_role;

-- Prevent a retry or claim from reviving an inferred legacy link.
CREATE FUNCTION studio.studio_video_job_destination_allowed(j studio.studio_jobs) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT CASE WHEN j.payload ? 'videoDestinationId' THEN EXISTS (
    SELECT FROM studio.studio_knowledge_agent_intakes i
    JOIN studio.studio_knowledge_imports v ON (v.location_id,v.record_id)=(i.location_id,i.source_id)
    WHERE (i.location_id,i.job_id)=(j.location_id,j.id)
      AND v.id::text=j.payload->>'videoDestinationId' AND v.id::text=i.source_item->>'videoDestinationId'
      AND (v.subject_id::text,v.destination_id::text,v.actor,v.app)=
        (j.payload->>'subjectId',j.payload->>'topicId',j.created_by_clerk_user_id,i.source_item->>'app')
      AND studio.studio_video_destination_current(v)
  ) ELSE NOT EXISTS (
    SELECT FROM studio.studio_knowledge_agent_intakes i
    JOIN studio.studio_records r ON (r.location_id,r.id)=(i.location_id,i.source_id)
    WHERE (i.location_id,i.job_id)=(j.location_id,j.id) AND studio.studio_knowledge_is_library_video(r)
      AND NOT coalesce(i.source_item ? 'watchId',false)
  ) END
$$;

DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_knowledge_agent_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure);
  patched:=replace(def,$old$         AND (NOT payload ? 'sourceKind'$old$,
    $new$         AND studio.studio_video_job_destination_allowed(studio_jobs)
         AND (NOT payload ? 'sourceKind'$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing video claim fence'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_member_job_action(text,text,text,uuid,text)'::regprocedure);
  patched:=replace(def,$old$    IF j.kind='studio.knowledge_synthesize'$old$,$new$
    IF j.kind='studio.knowledge_agent' AND NOT studio.studio_video_job_destination_allowed(j) THEN
      RAISE EXCEPTION 'Confirm a current video destination before retrying' USING ERRCODE='KA008';
    END IF;
    IF j.kind='studio.knowledge_synthesize'$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing video retry fence'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_agent_tool(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)'::regprocedure);
  patched:=replace(def,'DECLARE r studio.studio_records;', 'DECLARE scoped jsonb; can_manage boolean; r studio.studio_records;');
  patched:=replace(patched,$old$BEGIN
  IF i.source_sections IS NOT NULL$old$,$new$BEGIN
  IF NOT studio.studio_video_job_destination_allowed(j) THEN
    RAISE EXCEPTION 'Confirm a current video destination before reading' USING ERRCODE='KA008';
  END IF;
  IF j.payload ? 'videoDestinationId' THEN
    can_manage:=EXISTS (SELECT FROM studio.studio_location_members m
      WHERE (m.location_id,m.location_app,m.clerk_user_id)=(j.location_id,i.source_item->>'app',j.created_by_clerk_user_id)
        AND m.role IN ('owner','admin'));
    IF p_tool IN ('list_outline','search_knowledge') THEN
      -- The broker may send an explicit root. Reject wider or sibling scopes.
      IF a ? 'rootId' AND NOT coalesce(studio.studio_knowledge_topic_within(j.location_id,(j.payload->>'subjectId')::uuid,
           (j.payload->>'topicId')::uuid,(a->>'rootId')::uuid),false) THEN
        RAISE EXCEPTION 'Comparison is outside the chosen destination' USING ERRCODE='KA001';
      END IF;
      IF NOT a ? 'rootId' THEN a:=a||jsonb_build_object('rootId',j.payload->'topicId'); END IF;
      IF NOT can_manage AND studio.studio_knowledge_topic_scope(j.location_id,(j.payload->>'subjectId')::uuid,
          (a->>'rootId')::uuid) IS DISTINCT FROM 0 THEN
        RAISE EXCEPTION 'Comparison is outside the available destination' USING ERRCODE='KA001';
      END IF;
    END IF;
    IF p_tool='read_section' OR p_tool='search_knowledge' AND a ? 'relatedTo' THEN
      IF NOT EXISTS (
        SELECT FROM (
          SELECT id AS ref,topic_id FROM studio.studio_knowledge_statements WHERE location_id=j.location_id
          UNION ALL SELECT id,topic_id FROM studio.studio_knowledge_insights WHERE location_id=j.location_id AND NOT studio.studio_knowledge_v2_reader_enabled()
          UNION ALL SELECT id,id FROM studio.studio_knowledge_topics WHERE location_id=j.location_id
        ) selected
        WHERE selected.ref=coalesce(a->>'id',a->>'relatedTo')::uuid AND studio.studio_knowledge_topic_within(
          j.location_id,(j.payload->>'subjectId')::uuid,(j.payload->>'topicId')::uuid,selected.topic_id)
          AND (can_manage OR studio.studio_knowledge_topic_scope(j.location_id,(j.payload->>'subjectId')::uuid,selected.topic_id)=0)
      ) THEN RAISE EXCEPTION 'Comparison is outside the chosen destination' USING ERRCODE='KA001'; END IF;
    END IF;
  END IF;
  IF i.source_sections IS NOT NULL$new$);
  patched:=replace(patched,$old$    RETURN studio.studio_knowledge_agent_tool_before_library_sections(j,i,p_tool,a);$old$,$new$
    scoped:=studio.studio_knowledge_agent_tool_before_library_sections(j,i,p_tool,a);
    IF j.payload ? 'videoDestinationId' AND NOT can_manage AND p_tool IN ('list_outline','search_knowledge') THEN
      scoped:=jsonb_set(scoped,'{items}',coalesce((
        SELECT jsonb_agg(item.value ORDER BY item.ordinality)
        FROM jsonb_array_elements(scoped->'items') WITH ORDINALITY item
        WHERE studio.studio_knowledge_topic_scope(j.location_id,(j.payload->>'subjectId')::uuid,
          coalesce(item.value->>'topicId',CASE WHEN p_tool='list_outline' THEN item.value->>'id' END)::uuid)=0
      ),'[]'));
    END IF;
    RETURN scoped;$new$);
  IF patched=def OR patched NOT LIKE '%RETURN scoped%' THEN RAISE EXCEPTION 'Missing scoped comparison'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_agent_proposal(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)'::regprocedure);
  patched:=replace(def,' IF path IS NULL OR', $new$
 IF j.payload ? 'videoDestinationId' AND op='insert' AND dest::text IS DISTINCT FROM j.payload->>'topicId' THEN
   RAISE EXCEPTION 'Add new findings to the chosen destination' USING ERRCODE='KA001';
 END IF;
 IF path IS NULL OR$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing placement fence'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_complete_knowledge_agent(studio.studio_jobs,studio.studio_knowledge_agent_intakes,jsonb)'::regprocedure);
  patched:=regexp_replace(def,'
BEGIN
',$new$
BEGIN
  IF NOT studio.studio_video_job_destination_allowed(j) THEN
    RAISE EXCEPTION 'Confirm a current video destination before saving' USING ERRCODE='KA008';
  END IF;
$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing completion fence'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_admit_proposal(text,text,text,uuid,uuid)'::regprocedure);
  patched:=replace(def,'  IF proposal ? ''conversationWatchId'' THEN',$new$
  IF EXISTS (
    SELECT FROM studio.studio_jobs j JOIN studio.studio_knowledge_imports i ON i.id::text=j.payload->>'videoDestinationId'
    WHERE (j.location_id,j.id::text)=(p_location,proposal->>'sourceIntakeJobId') AND i.confirmed_mode='ask'
  ) THEN v_mode:=jsonb_build_object('mode','ask','origin','video_confirmation','askSources','[]'::jsonb); END IF;
  IF proposal ? 'conversationWatchId' THEN$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing confirmed review mode'; END IF;
  EXECUTE patched;

  -- Unenrolled extraction still stores its verified output on the source
  -- outline. Old publishing commands cannot turn it into shared pending work.
  def:=pg_get_functiondef('studio.studio_apply_knowledge_extraction_findings(text,text,text,uuid,uuid,bigint,jsonb,boolean)'::regprocedure);
  patched:=replace(def,$old$ v_source_id:=(run.snapshot#>>'{source,id}')::uuid;$old$,$new$
 v_source_id:=(run.snapshot#>>'{source,id}')::uuid;
 IF EXISTS (SELECT FROM studio.studio_records r WHERE (r.location_id,r.id)=(p_location_id,v_source_id)
   AND studio.studio_knowledge_is_library_video(r)) THEN
   RAISE EXCEPTION 'Use Add to Knowledge from the video' USING ERRCODE='P0002';
 END IF;$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing legacy extraction publication fence'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_queue_knowledge_curate(text,text,text,uuid,uuid,uuid,text,boolean)'::regprocedure);
  patched:=replace(def,$old$ PERFORM studio.studio_check_knowledge_intake(p_location,p_subject,p_watch,p_authority);$old$,$new$
 PERFORM studio.studio_check_knowledge_intake(p_location,p_subject,p_watch,p_authority);
 IF p_watch IS NULL AND EXISTS (SELECT FROM studio.studio_knowledge_outlines o JOIN studio.studio_records r
   ON (r.location_id,r.id)=(o.location_id,o.source_id)
   WHERE (o.location_id,o.id)=(p_location,p_outline) AND studio.studio_knowledge_is_library_video(r)) THEN
   RAISE EXCEPTION 'Use Add to Knowledge from the video' USING ERRCODE='P0002';
 END IF;$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing curator publication fence'; END IF;
  EXECUTE patched;
END $migration$;

REVOKE ALL ON FUNCTION studio.studio_video_job_destination_allowed(studio.studio_jobs)
FROM PUBLIC,anon,authenticated,service_role;
