-- One-time website imports keep the readable capture alongside publisher metadata.
CREATE OR REPLACE FUNCTION studio.studio_knowledge_agent_body(p_payload jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT CASE
   WHEN jsonb_typeof(p_payload->'transcript')='string' AND p_payload->>'transcript' ~ '[^[:space:]]' THEN p_payload->>'transcript'
   WHEN jsonb_typeof(p_payload->'websiteText')='string' AND p_payload->>'websiteText' ~ '[^[:space:]]' THEN p_payload->>'websiteText'
   ELSE p_payload->>'description' END
$$;

-- A discovery result admits a public Library video to a particular channel watch.
-- The Library record remains shared within its Location and carries no watch metadata.
CREATE TABLE studio.studio_knowledge_channel_items (
  location_id text NOT NULL,
  watch_id uuid NOT NULL,
  target_hash text NOT NULL,
  video_id text NOT NULL CHECK (video_id ~ '^[A-Za-z0-9_-]{11}$'),
  record_id uuid NOT NULL,
  actor text NOT NULL,
  app text NOT NULL,
  connection_version uuid NOT NULL,
  last_media_offer_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  last_intake_offer_at timestamptz,
  PRIMARY KEY (location_id,watch_id,target_hash,video_id),
  FOREIGN KEY (location_id,watch_id) REFERENCES studio.studio_knowledge_watches(location_id,id) ON DELETE CASCADE,
  FOREIGN KEY (location_id,record_id) REFERENCES studio.studio_records(location_id,id) ON DELETE CASCADE
);
CREATE INDEX studio_knowledge_channel_items_record ON studio.studio_knowledge_channel_items(location_id,record_id);
CREATE INDEX studio_knowledge_channel_items_due
  ON studio.studio_knowledge_channel_items(location_id,watch_id,target_hash,last_intake_offer_at NULLS FIRST,video_id);
ALTER TABLE studio.studio_knowledge_channel_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON studio.studio_knowledge_channel_items FROM PUBLIC,anon,authenticated,service_role;

-- Recover videos already admitted by the same watch and profile. A previously
-- saved transcript can complete after the video has left the uploads page.
INSERT INTO studio.studio_knowledge_channel_items(location_id,watch_id,target_hash,video_id,record_id,actor,app,connection_version)
SELECT DISTINCT ON (w.location_id,w.id,link->>'videoId')
  w.location_id,w.id,md5((w.target-'_watch')::text),link->>'videoId',r.id,run.created_by_clerk_user_id,run.actor_app,run.connection_version
FROM studio.studio_youtube_schedule_runs run
JOIN studio.studio_jobs j ON (j.location_id,j.id)=(run.location_id,run.job_id)
JOIN studio.studio_knowledge_watches w ON (w.location_id,w.id::text)=(j.location_id,j.payload->>'knowledgeWatchId')
JOIN studio.studio_youtube_channels c ON (c.location_id,c.channel_id)=(w.location_id,w.target->>'channelId')
JOIN studio.platform_google_youtube_connections g
  ON (g.app,g.clerk_user_id,g.version)=(run.actor_app,run.created_by_clerk_user_id,run.connection_version)
CROSS JOIN LATERAL jsonb_array_elements(run.result->'links') link
JOIN studio.studio_records r ON r.location_id=w.location_id AND r.id::text=link->>'recordId'
WHERE run.source_mode='approved_channel' AND run.channel_id=c.channel_id AND w.source_type='youtube_channel'
  AND (w.target#>>'{_watch,actor}',w.target#>>'{_watch,app}')=(run.created_by_clerk_user_id,run.actor_app)
  AND r.kind='reference' AND r.deleted_at IS NULL AND NOT r.archived
  AND studio.studio_video_id_of(r.source_url)=link->>'videoId'
  AND g.granted_scopes @> ARRAY['https://www.googleapis.com/auth/youtube.readonly']
ORDER BY w.location_id,w.id,link->>'videoId',run.completed_at DESC NULLS LAST,run.id;

CREATE FUNCTION studio.studio_knowledge_channel_item(w studio.studio_knowledge_watches,r studio.studio_records)
RETURNS studio.studio_knowledge_channel_items LANGUAGE plpgsql SET search_path='' AS $$
DECLARE item studio.studio_knowledge_channel_items;
BEGIN
  SELECT x.* INTO item FROM studio.studio_knowledge_channel_items x
  JOIN studio.studio_youtube_channels c ON (c.location_id,c.channel_id)=(x.location_id,w.target->>'channelId')
  JOIN studio.platform_google_youtube_connections g ON (g.app,g.clerk_user_id,g.version)=(x.app,x.actor,x.connection_version)
  WHERE w.enabled AND w.source_type='youtube_channel' AND r.location_id=w.location_id
    AND (x.location_id,x.watch_id,x.target_hash)=(w.location_id,w.id,md5((w.target-'_watch')::text))
    AND x.record_id=r.id AND x.video_id=studio.studio_video_id_of(r.source_url)
    AND (x.actor,x.app)=(w.target#>>'{_watch,actor}',w.target#>>'{_watch,app}')
    AND 'https://www.googleapis.com/auth/youtube.readonly'=ANY(g.granted_scopes)
  FOR SHARE OF x,c,g;
  RETURN item;
END $$;

DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_queue_knowledge_intake(text,text,text,uuid,uuid,uuid,text,uuid,text)'::regprocedure);
  patched:=replace(def,'project_compat boolean:=false;', 'project_compat boolean:=false; channel_item studio.studio_knowledge_channel_items;');
  patched:=replace(patched,$old$    IF w.target#>>'{_watch,actor}'$old$,$new$    IF w.source_type='youtube_channel' THEN
      channel_item:=studio.studio_knowledge_channel_item(w,r);
      IF channel_item.video_id IS NULL THEN RAISE EXCEPTION 'Channel item outside source scope' USING ERRCODE='42501'; END IF;
    END IF;
    IF w.target#>>'{_watch,actor}'$new$);
  patched:=replace(patched,$old$      OR r.payload#>>'{knowledgeWatch,id}' IS DISTINCT FROM p_watch::text$old$,
    $new$      OR (w.source_type<>'youtube_channel' AND (r.payload#>>'{knowledgeWatch,id}' IS DISTINCT FROM p_watch::text$new$);
  patched:=replace(patched,$old$IS DISTINCT FROM md5((w.target-'_watch')::text)) THEN$old$,
    $new$IS DISTINCT FROM md5((w.target-'_watch')::text)))) THEN$new$);
  patched:=replace(patched,$old$'key',r.payload#>'{knowledgeWatch,key}'$old$,
    $new$'key',coalesce(to_jsonb(channel_item.video_id),r.payload#>'{knowledgeWatch,key}')$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing channel intake fence'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_lock_knowledge_source_intake(studio.studio_jobs,studio.studio_knowledge_agent_intakes)'::regprocedure);
  patched:=replace(def,$old$  IF NOT FOUND OR NOT EXISTS (SELECT FROM studio.studio_knowledge_source_version$old$,
    $new$  IF w.source_type='youtube_channel' AND (studio.studio_knowledge_channel_item(w,r)).video_id IS DISTINCT FROM (i.source_item->>'key') THEN
    RAISE EXCEPTION 'Channel item authorization changed' USING ERRCODE='KA008';
  END IF;
  IF r.id IS NULL OR NOT EXISTS (SELECT FROM studio.studio_knowledge_source_version$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing channel version fence'; END IF;
  EXECUTE patched;
END $migration$;

-- Re-offer only unfinished current versions, including videos that have moved
-- out of the latest uploads page. Delayed OCR uses the existing media trigger.
CREATE FUNCTION studio.studio_offer_knowledge_channel_items(w studio.studio_knowledge_watches,p_record uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE item record; binding uuid; goal text;
BEGIN
  IF NOT EXISTS (SELECT FROM studio.studio_knowledge_agent_locations WHERE location_id=w.location_id) THEN RETURN; END IF;
  PERFORM studio.studio_lock_knowledge_actor(w.location_id,w.target#>>'{_watch,app}',w.target#>>'{_watch,actor}',true);
  SELECT s.id INTO binding FROM studio.studio_knowledge_subject_sources s
  WHERE (s.location_id,s.watch_id,s.subject_id)=(w.location_id,w.id,w.subject_id)
    AND s.enabled AND s.retired_at IS NULL AND s.binned_at IS NULL;
  IF binding IS NULL THEN RETURN; END IF;
  goal:=studio.studio_knowledge_source_goal(w.location_id,w.subject_id);
  FOR item IN
    WITH selected AS (
      SELECT x.video_id FROM studio.studio_knowledge_channel_items x
      JOIN studio.studio_records r ON (r.location_id,r.id)=(x.location_id,x.record_id)
      JOIN studio.platform_google_youtube_connections g ON (g.app,g.clerk_user_id,g.version)=(x.app,x.actor,x.connection_version)
      WHERE (x.location_id,x.watch_id,x.target_hash)=(w.location_id,w.id,md5((w.target-'_watch')::text))
        AND (x.actor,x.app)=(w.target#>>'{_watch,actor}',w.target#>>'{_watch,app}')
        AND g.granted_scopes @> ARRAY['https://www.googleapis.com/auth/youtube.readonly']
        AND (p_record IS NULL OR r.id=p_record)
        AND r.kind='reference' AND NOT r.archived AND r.deleted_at IS NULL
        AND studio.studio_video_id_of(r.source_url)=x.video_id
        AND coalesce(btrim(r.payload->>'transcript'),'')<>''
      ORDER BY x.last_intake_offer_at NULLS FIRST,x.video_id LIMIT 12 FOR UPDATE OF x SKIP LOCKED
    ), offered AS (
      UPDATE studio.studio_knowledge_channel_items x SET last_intake_offer_at=clock_timestamp()
      FROM selected
      WHERE (x.location_id,x.watch_id,x.target_hash,x.video_id)=
        (w.location_id,w.id,md5((w.target-'_watch')::text),selected.video_id)
      RETURNING x.*
    )
    SELECT r.id,p.part FROM offered x JOIN studio.studio_records r ON (r.location_id,r.id)=(x.location_id,x.record_id)
    CROSS JOIN (VALUES ('body'),('slides')) p(part)
    CROSS JOIN LATERAL studio.studio_knowledge_source_version(r,p.part) v
    WHERE char_length(v.body)<=200000
      AND NOT EXISTS (
        SELECT FROM studio.studio_knowledge_agent_intakes i JOIN studio.studio_jobs j ON (j.location_id,j.id)=(i.location_id,i.job_id)
        WHERE (i.location_id,i.source_id,i.part,i.source_fingerprint)=(x.location_id,x.record_id,p.part,v.fingerprint)
          AND i.source_item @> jsonb_build_object('bindingId',binding,'key',x.video_id,'targetHash',x.target_hash,
            'authority',w.authority,'app',x.app)
          AND ((j.status='succeeded' AND i.source_outcome IS NOT NULL AND
                (i.source_goal=goal OR i.source_outcome->>'outcome'='processed'))
            OR (i.source_goal=goal AND j.created_by_clerk_user_id=x.actor
                AND (j.status='queued' OR j.status='running' AND j.lease_expires_at>clock_timestamp()))))
    ORDER BY r.created_at,r.id,p.part
  LOOP
    EXIT WHEN studio.studio_queue_knowledge_intake(w.location_id,w.target#>>'{_watch,app}',w.target#>>'{_watch,actor}',
      item.id,w.subject_id,w.id,w.authority,NULL,item.part) IS NULL;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_attach_youtube_knowledge_intake(
  p_location text,p_run uuid,p_job uuid,p_worker text,p_lease uuid,p_videos jsonb
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE run studio.studio_youtube_schedule_runs; g studio.platform_youtube_schedule_authorizations;
  w studio.studio_knowledge_watches; specific_watch text; watch_token text;
BEGIN
  run:=studio.studio_lock_youtube_run(p_location,p_run,p_job,p_worker,p_lease);
  g:=studio.studio_lock_youtube_source(p_location,p_run);
  IF g.source_mode IS DISTINCT FROM 'approved_channel' OR run.result IS NULL THEN RETURN; END IF;
  SELECT payload->>'knowledgeWatchId',payload->>'knowledgeWatchToken' INTO specific_watch,watch_token FROM studio.studio_jobs WHERE (location_id,id)=(p_location,p_job);
  -- Hold the watch configuration through association and intake admission.
  FOR w IN SELECT * FROM studio.studio_knowledge_watches x
    WHERE x.location_id=p_location AND x.enabled AND x.source_type='youtube_channel'
      AND x.target->>'channelId'=g.channel_id
      AND (x.target#>>'{_watch,actor}',x.target#>>'{_watch,app}')=(g.clerk_user_id,g.app)
      AND (specific_watch IS NULL OR (x.id::text=specific_watch
        AND x.target#>>'{_watch,token}'=watch_token
        AND (x.target#>>'{_watch,leaseUntil}')::timestamptz>clock_timestamp()))
    ORDER BY x.id FOR SHARE
  LOOP
    INSERT INTO studio.studio_knowledge_channel_items AS x
      (location_id,watch_id,target_hash,video_id,record_id,actor,app,connection_version)
    SELECT p_location,w.id,md5((w.target-'_watch')::text),link->>'videoId',r.id,g.clerk_user_id,g.app,g.connection_version
    FROM jsonb_array_elements(run.result->'links') link
    JOIN studio.studio_records r ON (r.location_id,r.id)=(p_location,(link->>'recordId')::uuid)
    WHERE r.kind='reference' AND NOT r.archived AND r.deleted_at IS NULL
      AND studio.studio_video_id_of(r.source_url)=link->>'videoId'
    ON CONFLICT (location_id,watch_id,target_hash,video_id) DO UPDATE SET
      record_id=excluded.record_id,actor=excluded.actor,app=excluded.app,connection_version=excluded.connection_version,
      last_intake_offer_at=NULL
    WHERE (x.record_id,x.actor,x.app,x.connection_version) IS DISTINCT FROM
      (excluded.record_id,excluded.actor,excluded.app,excluded.connection_version);
    PERFORM studio.studio_offer_knowledge_channel_items(w);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_intake_youtube_transcript() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w studio.studio_knowledge_watches;
BEGIN
  FOR w IN
    SELECT watch.* FROM studio.studio_knowledge_watches watch
    WHERE watch.location_id=NEW.location_id AND watch.enabled AND EXISTS (
      SELECT FROM studio.studio_knowledge_channel_items x
      WHERE (x.location_id,x.record_id,x.watch_id,x.target_hash)=
        (NEW.location_id,NEW.record_id,watch.id,md5((watch.target-'_watch')::text)))
    ORDER BY watch.id
  LOOP
    BEGIN
      PERFORM studio.studio_offer_knowledge_channel_items(w,NEW.record_id);
    EXCEPTION WHEN insufficient_privilege OR no_data_found THEN NULL;
    END;
  END LOOP;
  RETURN NEW;
END $$;

DROP TRIGGER studio_intake_youtube_transcript ON studio.studio_video_transcriptions;
CREATE TRIGGER studio_intake_youtube_transcript
  AFTER UPDATE OF status,transcript_applied,visual_status ON studio.studio_video_transcriptions
  FOR EACH ROW WHEN ((NOT OLD.transcript_applied AND NEW.transcript_applied)
    OR (NEW.visual_status='ready' AND NEW.status IN ('ready','partial')
      AND (OLD.status IS DISTINCT FROM NEW.status OR OLD.visual_status IS DISTINCT FROM NEW.visual_status)))
  EXECUTE FUNCTION studio.studio_intake_youtube_transcript();

-- Store the uploads position with the saved discovery result. The watch
-- copies it only after the discovery job has finished its Library handoff.
CREATE FUNCTION studio.studio_finish_knowledge_watch_discovery(
  p_location text,p_run uuid,p_job uuid,p_worker text,p_lease uuid,p_videos jsonb,p_next_page text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE run studio.studio_youtube_schedule_runs; saved jsonb;
BEGIN
  run:=studio.studio_lock_youtube_run(p_location,p_run,p_job,p_worker,p_lease);
  IF run.schedule_id<>'00000000-0000-4000-8000-000000000004'::uuid OR p_next_page IS NULL OR length(p_next_page)>1024 THEN
    RAISE EXCEPTION 'Invalid channel watch position' USING ERRCODE='22023';
  END IF;
  IF run.result IS NOT NULL THEN RETURN run.result; END IF;
  saved:=studio.studio_finish_youtube_discovery(p_location,p_run,p_job,p_worker,p_lease,p_videos)
    ||jsonb_build_object('nextWatchPage',p_next_page);
  UPDATE studio.studio_youtube_schedule_runs SET result=saved
    WHERE (location_id,id)=(p_location,p_run);
  RETURN saved;
END $$;

DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_knowledge_watch_discovery(text,uuid,uuid,uuid)'::regprocedure);
  patched:=replace(def,$old$'knowledgeWatchToken',p_token)$old$,$new$'knowledgeWatchToken',p_token,'watchPage',coalesce(w.target#>>'{_watch,cursor}',''))$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing discovery position pin'; END IF;
  EXECUTE patched;
END $migration$;

REVOKE ALL ON FUNCTION studio.studio_knowledge_channel_item(studio.studio_knowledge_watches,studio.studio_records),
  studio.studio_offer_knowledge_channel_items(studio.studio_knowledge_watches,uuid),
  studio.studio_finish_knowledge_watch_discovery(text,uuid,uuid,text,uuid,jsonb,text)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_finish_knowledge_watch_discovery(text,uuid,uuid,text,uuid,jsonb,text) TO service_role;

CREATE OR REPLACE FUNCTION studio.studio_enqueue_discovered_video_transcriptions(p_location text,p_run uuid,p_job uuid,p_worker text,p_lease uuid,p_context jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
declare run studio.studio_youtube_schedule_runs%rowtype; g studio.platform_youtube_schedule_authorizations%rowtype; link jsonb; v_out jsonb:='[]'; gate jsonb; rec uuid; vid text; r jsonb; sug studio.studio_video_transcriptions%rowtype; k text; watched studio.studio_knowledge_watches; links jsonb; backlog jsonb;
begin
 run:=studio.studio_lock_youtube_run(p_location,p_run,p_job,p_worker,p_lease);
 if run.result is null then raise exception 'Discovery result required' using errcode='22023'; end if;
 g:=studio.studio_lock_youtube_source(p_location,p_run);
 perform studio.studio_lock_ai_manager(p_location,g.app,g.clerk_user_id);
 perform pg_advisory_xact_lock(hashtextextended('video:'||p_location,0));
 gate:=studio.studio_video_gate(coalesce(p_context,'{}'::jsonb));
 links:=coalesce(run.result->'links','[]'::jsonb);
 IF run.schedule_id='00000000-0000-4000-8000-000000000004'::uuid THEN
   SELECT w.* INTO watched FROM studio.studio_knowledge_watches w
   JOIN studio.studio_jobs j ON (j.location_id,j.payload->>'knowledgeWatchId')=(w.location_id,w.id::text)
   WHERE (j.location_id,j.id)=(p_location,p_job) AND w.enabled
     AND w.target#>>'{_watch,token}'=j.payload->>'knowledgeWatchToken'
     AND (w.target#>>'{_watch,leaseUntil}')::timestamptz>clock_timestamp() FOR SHARE OF w;
   IF NOT FOUND THEN RAISE EXCEPTION 'Watch authorization changed' USING ERRCODE='42501'; END IF;

   -- Reserve a bounded share for saved items with transient media failures.
   -- The current discovery result is still the only input to new associations.
   WITH next AS (
     SELECT x.video_id,x.record_id FROM studio.studio_knowledge_channel_items x
     JOIN studio.studio_records r ON (r.location_id,r.id)=(x.location_id,x.record_id)
     WHERE (x.location_id,x.watch_id,x.target_hash)=(p_location,watched.id,md5((watched.target-'_watch')::text))
       AND (x.app,x.actor,x.connection_version)=(g.app,g.clerk_user_id,g.connection_version)
       AND r.kind='reference' AND NOT r.archived AND r.deleted_at IS NULL
       AND coalesce(btrim(r.payload->>'transcript'),'')=''
       AND NOT EXISTS (SELECT FROM jsonb_array_elements(links) v WHERE v->>'videoId'=x.video_id)
       AND NOT EXISTS (SELECT FROM studio.studio_video_transcriptions t
         WHERE (t.location_id,t.record_id)=(x.location_id,x.record_id)
           AND (t.status IN ('queued','running','ready','partial','suggested') OR t.error_code='relevance_low'))
     ORDER BY x.last_media_offer_at,x.video_id LIMIT 5
   ), offered AS (
     UPDATE studio.studio_knowledge_channel_items x SET last_media_offer_at=clock_timestamp()
     FROM next WHERE (x.location_id,x.watch_id,x.target_hash,x.video_id)=
       (p_location,watched.id,md5((watched.target-'_watch')::text),next.video_id)
     RETURNING x.video_id,x.record_id
   )
   SELECT coalesce(jsonb_agg(jsonb_build_object('videoId',video_id,'recordId',record_id)),'[]') INTO backlog FROM offered;
   links:=links||backlog;
 END IF;
 FOR link IN SELECT value FROM jsonb_array_elements(links) LIMIT 15 LOOP
  rec:=(link->>'recordId')::uuid; vid:=link->>'videoId'; k:='discovery:'||p_run::text||':'||vid;
  if vid is null or vid !~ '^[A-Za-z0-9_-]{11}$' or not exists(select 1 from studio.studio_records x where x.location_id=p_location and x.id=rec and x.kind='reference' and not x.archived and x.deleted_at is null and x.source_url='https://www.youtube.com/watch?v='||vid) then continue; end if;
  if exists (select 1 from studio.studio_jobs j where j.location_id=p_location and j.id=p_job and j.payload ? 'knowledgeWatchId')
   and not exists (select 1 from studio.studio_records x where x.location_id=p_location and x.id=rec
     and coalesce(btrim(x.payload->>'transcript'),'')<>'')
   and exists (select 1 from studio.studio_video_transcriptions t where t.location_id=p_location and t.record_id=rec
     and t.origin='approved_channel' and t.error_code='relevance_low') then
   -- Keep unchanged irrelevant videos from repeatedly running the paid-free relevance model.
   r:=jsonb_build_object('status','skipped_existing','reused',true);
  elsif g.source_mode='approved_channel' and exists(select 1 from studio.studio_youtube_channels where location_id=p_location and channel_id=g.channel_id) then
   r:=studio.studio_video_enqueue_core(p_location,g.app,g.clerk_user_id,rec,'approved_channel',k,gate,false);
  else
   -- Unapproved channels (search/subscription) are suggestions only: no job, no download.
   if exists(select 1 from studio.studio_video_transcriptions where location_id=p_location and request_key=k)
    or exists(select 1 from studio.studio_video_transcriptions where location_id=p_location and record_id=rec and status in ('queued','running','ready','partial','suggested'))
    or exists(select 1 from studio.studio_records x where x.location_id=p_location and x.id=rec and coalesce(btrim(x.payload->>'transcript'),'')<>'') then
    r:=jsonb_build_object('status','skipped_existing');
   else
    insert into studio.studio_video_transcriptions(location_id,record_id,video_id,origin,actor_app,actor_id,request_key,status,gated,error_code,error_message)
     values(p_location,rec,vid,'discovery_suggestion',g.app,g.clerk_user_id,k,'suggested',false,'channel_not_approved','Suggested only: this channel is not approved for automatic transcription.') returning * into sug;
    r:=jsonb_build_object('transcriptionId',sug.id,'status','suggested');
   end if;
  end if;
  v_out:=v_out||jsonb_build_array(r||jsonb_build_object('recordId',rec,'videoId',vid));
 end loop;
 return jsonb_build_object('videos',v_out);
end $$;

-- Channel citations retain their exact saved position and can open the same
-- Library item as a direct import. The existing resolver applies visibility,
-- removal and erasure checks before returning the destination.
DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_knowledge_resolve_evidence_before_visibility(text,text,text,uuid,bigint,uuid)'::regprocedure);
  patched:=replace(def,$old$    IF NOT removed THEN record_id:=src.library_record_id; END IF;
  END IF;$old$,$new$    IF NOT removed THEN record_id:=src.library_record_id; END IF;
  ELSIF coalesce(src.kind,snap.source_kind)='youtube_channel' THEN
    SELECT r.id INTO record_id FROM studio.studio_records r
    WHERE (r.location_id,r.id)=(p_location,e.source_id) AND r.kind='reference' AND NOT r.archived AND r.deleted_at IS NULL
      AND studio.studio_video_id_of(r.source_url)=
        studio.studio_video_id_of(coalesce(x.meta->>'_sourceUrl',x.meta->>'url',snap.source_url));
    removed:=record_id IS NULL;
  END IF;$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing channel citation destination'; END IF;
  EXECUTE patched;
END $migration$;

-- Channel jobs pin a shared Library record. Cancel by source binding so
-- disabling one watch never cancels another subject's use of the same item.
DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_cancel_knowledge_source_intake(text,uuid,uuid[],uuid[])'::regprocedure);
  patched:=replace(def,'(i.source_id=ANY(p_records) OR EXISTS (',
    '(i.source_id=ANY(p_records) OR (i.source_item->>''bindingId'')::uuid=ANY(p_bindings) OR EXISTS (');
  IF patched=def THEN RAISE EXCEPTION 'Missing source binding cancellation'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_knowledge_source_impact(text,uuid[],uuid[])'::regprocedure);
  patched:=replace(def,'(i.source_id=ANY(p_records) OR i.source_id IN (SELECT id FROM excerpts))',
    '(i.source_id=ANY(p_records) OR (i.source_item->>''bindingId'')::uuid=ANY(p_bindings) OR i.source_id IN (SELECT id FROM excerpts))');
  IF patched=def THEN RAISE EXCEPTION 'Missing source binding impact'; END IF;
  EXECUTE patched;
END $migration$;

CREATE FUNCTION studio.studio_cancel_disabled_external_watch() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM studio.studio_cancel_knowledge_source_intake(OLD.location_id,OLD.subject_id,
    ARRAY(SELECT s.id FROM studio.studio_knowledge_subject_sources s WHERE (s.location_id,s.watch_id)=(OLD.location_id,OLD.id)),
    '{}'::uuid[]);
  RETURN NULL;
END $$;
CREATE TRIGGER studio_cancel_disabled_external_watch AFTER UPDATE OF enabled,target,authority ON studio.studio_knowledge_watches
FOR EACH ROW WHEN (OLD.enabled AND OLD.source_type IN ('youtube_channel','youtube_comments','web_page','web_section','rss')
  AND (NOT NEW.enabled OR (OLD.target-'_watch',OLD.target#>>'{_watch,actor}',OLD.target#>>'{_watch,app}',OLD.authority)
    IS DISTINCT FROM (NEW.target-'_watch',NEW.target#>>'{_watch,actor}',NEW.target#>>'{_watch,app}',NEW.authority)))
EXECUTE FUNCTION studio.studio_cancel_disabled_external_watch();
REVOKE ALL ON FUNCTION studio.studio_cancel_disabled_external_watch() FROM PUBLIC,anon,authenticated,service_role;

-- Hold the current watch configuration through discovery writes. The watch
-- command locks its authorizer before locking the watch, then locks the profile.
DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_lock_youtube_source(text,uuid)'::regprocedure);
  patched:=replace(def,$old$ if run.schedule_id='00000000-0000-4000-8000-000000000004'::uuid AND NOT EXISTS (
   SELECT 1 FROM studio.studio_jobs j JOIN studio.studio_knowledge_watches w$old$,
    $new$ IF run.schedule_id='00000000-0000-4000-8000-000000000004'::uuid THEN
   PERFORM studio.studio_lock_knowledge_actor(p_location,run.actor_app,run.created_by_clerk_user_id,true);
   PERFORM 1 FROM studio.studio_jobs j JOIN studio.studio_knowledge_watches w$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing discovery watch authorization'; END IF;
  def:=replace(patched,$old$ ) THEN RAISE EXCEPTION 'Watch authorization changed' USING ERRCODE='42501'; END IF;$old$,
    $new$   FOR SHARE OF w;
   IF NOT FOUND THEN RAISE EXCEPTION 'Watch authorization changed' USING ERRCODE='42501'; END IF;
 END IF;$new$);
  IF def=patched THEN RAISE EXCEPTION 'Missing discovery authorization fence'; END IF;
  EXECUTE def;

  -- A replay can start while another call holds the job lock and commits its result.
  def:=pg_get_functiondef('studio.studio_lock_youtube_run(text,uuid,uuid,text,uuid)'::regprocedure);
  patched:=replace(def,$old$ return run;$old$,
    $new$ SELECT * INTO STRICT run FROM studio.studio_youtube_schedule_runs
   WHERE (location_id,id,job_id)=(p_location,p_run,p_job);
 RETURN run;$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing discovery result replay fence'; END IF;
  EXECUTE patched;
END $migration$;
