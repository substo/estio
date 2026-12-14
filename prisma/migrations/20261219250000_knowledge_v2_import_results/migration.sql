-- The Library, Review and bell all use the same current part scope.
CREATE FUNCTION studio.studio_import_result_runs(p_location text,p_app text,p_user text,p_record uuid)
RETURNS TABLE(subject_id uuid,binding_id uuid,job_id uuid,part text,status text,actor text,source_outcome jsonb)
LANGUAGE sql STABLE SET search_path='' AS $$
 WITH source AS MATERIALIZED (
   SELECT r AS record,m.role IN ('owner','admin') AS manages
   FROM studio.studio_records r JOIN studio.studio_location_members m
     ON (m.location_id,m.location_app,m.clerk_user_id)=(r.location_id,p_app,p_user)
   WHERE (r.location_id,r.id)=(p_location,p_record) AND r.kind='reference'
     AND NOT r.archived AND r.deleted_at IS NULL
     AND (coalesce(r.payload->>'visibility','') NOT IN ('private','restricted') OR m.role IN ('owner','admin'))
     AND NOT EXISTS (SELECT FROM studio.platform_profile_deletions d WHERE (d.app,d.clerk_user_id)=(p_app,p_user))
 ), scheduled AS (
   SELECT DISTINCT ON (s.id,i.part) s.subject_id,s.id,j.id,i.part,j.status,j.created_by_clerk_user_id,i.source_outcome
   FROM source a
   JOIN studio.studio_knowledge_channel_items x ON (x.location_id,x.record_id)=(p_location,p_record) AND x.app=p_app
   JOIN studio.studio_knowledge_watches w ON (w.location_id,w.id)=(x.location_id,x.watch_id) AND w.enabled AND w.source_type='youtube_channel'
     AND x.target_hash=md5((w.target-'_watch')::text)
     AND (x.actor,x.app)=(w.target#>>'{_watch,actor}',w.target#>>'{_watch,app}')
   JOIN studio.studio_youtube_channels channel ON (channel.location_id,channel.channel_id)=(x.location_id,w.target->>'channelId')
   JOIN studio.platform_google_youtube_connections g ON (g.app,g.clerk_user_id,g.version)=(x.app,x.actor,x.connection_version)
     AND 'https://www.googleapis.com/auth/youtube.readonly'=ANY(g.granted_scopes)
   JOIN studio.studio_knowledge_subject_sources s ON (s.location_id,s.watch_id,s.subject_id)=(w.location_id,w.id,w.subject_id)
     AND s.enabled AND s.retired_at IS NULL AND s.binned_at IS NULL AND (s.visibility<>'restricted' OR a.manages)
   JOIN studio.studio_knowledge_agent_intakes i ON (i.location_id,i.source_id)=(x.location_id,x.record_id)
     AND i.source_item @> jsonb_build_object('bindingId',s.id,'key',x.video_id,'targetHash',x.target_hash,'app',x.app,'watchId',w.id,'authority',w.authority)
   JOIN studio.studio_jobs j ON (j.location_id,j.id)=(i.location_id,i.job_id)
     AND j.payload->>'subjectId'=s.subject_id::text AND j.created_by_clerk_user_id=x.actor
   WHERE studio.studio_video_id_of((a.record).source_url)=x.video_id
     AND studio.studio_knowledge_import_part_current(a.record,i.job_id,i.part,s.subject_id)
   ORDER BY s.id,i.part,(j.status='succeeded' AND i.source_outcome IS NOT NULL) DESC,j.created_at DESC,j.id DESC
 )
 SELECT i.subject_id,NULL::uuid,j.id,p.part,j.status,i.actor,audit.source_outcome
 FROM source a JOIN studio.studio_knowledge_imports i ON (i.location_id,i.record_id,i.app)=(p_location,p_record,p_app)
 CROSS JOIN LATERAL (VALUES (i.body_job_id,'body'),(i.slides_job_id,'slides')) p(job_id,part)
 JOIN studio.studio_jobs j ON (j.location_id,j.id)=(i.location_id,p.job_id) AND j.payload->>'subjectId'=i.subject_id::text
 LEFT JOIN studio.studio_knowledge_agent_intakes audit ON (audit.location_id,audit.job_id,audit.source_id,audit.part)=(i.location_id,j.id,i.record_id,p.part)
 LEFT JOIN studio.studio_knowledge_subject_sources s ON s.location_id=i.location_id AND s.id::text=audit.source_item->>'bindingId'
 WHERE (a.manages OR NOT EXISTS (
   SELECT FROM studio.studio_knowledge_subject_sources restricted
   WHERE (restricted.location_id,restricted.subject_id,restricted.library_record_id)=(i.location_id,i.subject_id,i.record_id)
     AND restricted.visibility='restricted'
 ))
 AND (audit.source_item IS NULL OR (s.subject_id=i.subject_id AND s.library_record_id=i.record_id
   AND s.enabled AND s.retired_at IS NULL AND s.binned_at IS NULL AND (s.visibility<>'restricted' OR a.manages)
   AND studio.studio_knowledge_import_part_current(a.record,j.id,p.part,i.subject_id)))
 UNION ALL
 SELECT * FROM scheduled
$$;

CREATE INDEX studio_knowledge_source_receipt_job ON studio.studio_knowledge_changes
  (location_id,subject_id,(receipt->>'sourceIntakeJobId')) WHERE receipt ? 'sourceIntakeJobId';

-- Count one receipt even when it touches several Statements. Keep earlier decisions in normal History.
CREATE FUNCTION studio.studio_import_result_changes(p_location text,p_record uuid,p_subject uuid,p_jobs uuid[])
RETURNS TABLE(id uuid,kind text,state text,automatic boolean,conflict boolean,target_id uuid,created_at timestamptz,job_id uuid,v2 boolean)
LANGUAGE sql STABLE SET search_path='' AS $$
 WITH v2 AS (
   SELECT c.idempotency_key::uuid AS id,c.kind,
     CASE WHEN c.undone_by_change_id IS NOT NULL THEN 'undone'
       WHEN c.status='applied' AND c.kind='confirm' AND EXISTS (
         SELECT FROM studio.studio_knowledge_change_effects effect
         WHERE (effect.location_id,effect.change_id,effect.role)=(c.location_id,c.id,'confirmed')
           AND NOT EXISTS (
             SELECT FROM jsonb_array_elements(c.receipt->'evidence') candidate
             WHERE NOT EXISTS (
               SELECT FROM studio.studio_knowledge_statement_evidence e
               JOIN studio.studio_knowledge_quote_anchors a USING (location_id,statement_id,revision_no,evidence_id)
               WHERE (e.location_id,e.statement_id,e.revision_no,e.source_id)=
                 (effect.location_id,effect.statement_id,effect.previous_revision,p_record)
                 AND a.quote=candidate#>>'{citation,quote}'
             )
           )
       ) THEN 'duplicate' ELSE c.status END AS state,
     c.mode='auto' AS automatic,c.conflict,(c.receipt#>>'{input,targetIds,0}')::uuid AS target_id,c.created_at,j.id AS job_id,true AS v2
   FROM unnest(p_jobs) AS j(id)
   JOIN studio.studio_knowledge_changes c ON (c.location_id,c.subject_id,c.receipt->>'sourceIntakeJobId')=(p_location,p_subject,j.id::text)
     AND c.receipt ? 'sourceIntakeJobId' AND c.receipt->>'sourceRecordId'=p_record::text
   WHERE c.kind IN ('add','revise','merge','link','confirm')
     AND c.result->>'reason' IS DISTINCT FROM 'source_removed'
 )
 SELECT * FROM v2
 UNION ALL
 SELECT u.id,CASE
     WHEN u.action='add' AND coalesce(u.pilot_change#>>'{input,operation}','insert') NOT IN ('merge','move') THEN 'add'
     WHEN u.action='corroborate' OR u.pilot_change#>>'{input,operation}'='corroborate' THEN 'confirm'
     WHEN u.pilot_change#>>'{input,operation}'='link' THEN 'link'
     ELSE 'revise' END,
   CASE WHEN u.undone_at IS NOT NULL THEN 'undone'
     WHEN u.status IN ('applied','auto_applied') THEN 'applied' WHEN u.status='proposed' THEN 'pending' ELSE 'dismissed' END,
   u.status='auto_applied',u.action='contradict',u.target_insight_id,u.created_at,u.produced_by_job_id,false
 FROM studio.studio_knowledge_updates u
 WHERE (u.location_id,u.subject_id)=(p_location,p_subject) AND u.produced_by_job_id=ANY(p_jobs)
   AND NOT EXISTS (SELECT FROM v2 WHERE v2.id=u.id)
$$;

CREATE FUNCTION studio.studio_import_result_summary(p_location text,p_record uuid,p_subject uuid,p_jobs uuid[])
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object(
   'added',count(*) FILTER (WHERE state='applied' AND kind='add'),
   'updated',count(*) FILTER (WHERE state='applied' AND kind IN ('revise','merge')),
   'confirmed',count(*) FILTER (WHERE state='applied' AND kind='confirm'),
   'linked',count(*) FILTER (WHERE state='applied' AND kind='link'),
   'review',count(*) FILTER (WHERE state='pending'),
   'auto',count(*) FILTER (WHERE state='applied' AND automatic),
   'duplicates',count(*) FILTER (WHERE state='duplicate'),
   'dismissed',count(*) FILTER (WHERE state='dismissed'),
   'undone',count(*) FILTER (WHERE state='undone'),
   'skips',coalesce((
     SELECT jsonb_agg(reason ORDER BY reason) FROM (
       SELECT DISTINCT reason FROM studio.studio_knowledge_source_cursor c
       CROSS JOIN LATERAL jsonb_each_text(c.source_outcome->'skipReasons') s(unit,reason)
       WHERE (c.location_id,c.source_id)=(p_location,p_record) AND c.job_id=ANY(p_jobs)
     ) reasons
   ),'[]'))
 FROM studio.studio_import_result_changes(p_location,p_record,p_subject,p_jobs)
$$;

CREATE OR REPLACE FUNCTION studio.studio_import_taught(p_location text,p_record uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object('subjectId',i.subject_id,'subject',t.payload->>'name') ||
   studio.studio_import_result_summary(p_location,p_record,i.subject_id,array_remove(ARRAY[i.body_job_id,i.slides_job_id],NULL))
 FROM studio.studio_knowledge_imports i
 JOIN studio.studio_knowledge_topics t ON (t.location_id,t.id)=(i.location_id,i.subject_id)
 WHERE (i.location_id,i.record_id)=(p_location,p_record)
$$;

-- A scheduled result follows its completed part. The body can arrive before OCR.
-- Use the existing notice queue and delivery channel.
CREATE FUNCTION studio.studio_notify_knowledge_channel_part() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE run record;
BEGIN
  SELECT j.created_by_clerk_user_id AS actor,j.payload->>'subjectId' AS subject,w.id AS watch
  INTO run
  FROM studio.studio_jobs j
  JOIN studio.studio_knowledge_watches w ON (w.location_id,w.id::text)=(j.location_id,NEW.source_item->>'watchId')
  WHERE (j.location_id,j.id)=(NEW.location_id,NEW.job_id) AND j.status='succeeded' AND w.source_type='youtube_channel';
  IF FOUND THEN
    PERFORM studio.studio_import_notice(NEW.location_id,NEW.source_id,'done','scheduled:'||NEW.job_id::text,
      NEW.source_item->>'app',run.actor,jsonb_build_object('subjectId',run.subject,'bindingId',NEW.source_item->'bindingId'));
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER studio_notify_knowledge_channel_part AFTER UPDATE OF source_outcome ON studio.studio_knowledge_agent_intakes
FOR EACH ROW WHEN (OLD.source_outcome IS NULL AND NEW.source_outcome IS NOT NULL AND NEW.source_item ? 'watchId')
EXECUTE FUNCTION studio.studio_notify_knowledge_channel_part();

REVOKE ALL ON FUNCTION studio.studio_import_result_runs(text,text,text,uuid),
  studio.studio_import_result_changes(text,uuid,uuid,uuid[]),
  studio.studio_import_result_summary(text,uuid,uuid,uuid[]),
  studio.studio_notify_knowledge_channel_part() FROM PUBLIC,anon,authenticated,service_role;
