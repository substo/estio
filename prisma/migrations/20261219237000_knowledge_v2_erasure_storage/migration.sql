-- A committed request must have a durable external journal position. The service
-- role can still preview/read, but can no longer invoke the unjournaled command.
ALTER TABLE studio.studio_knowledge_erasure_requests
  ADD COLUMN ledger_position integer CHECK (ledger_position > 0),
  ADD COLUMN ledger_mac text CHECK (ledger_mac ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT studio_erasure_journal_pair CHECK ((ledger_position IS NULL) = (ledger_mac IS NULL)),
  ADD UNIQUE (ledger_position);

REVOKE EXECUTE ON FUNCTION studio.studio_request_knowledge_erasure(text,text,text,uuid,text,uuid,integer,text)
FROM service_role;

CREATE FUNCTION studio.studio_require_knowledge_erasure_journal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NOT EXISTS (SELECT FROM studio.studio_knowledge_erasure_requests r
      WHERE (r.location_id,r.id)=(NEW.location_id,NEW.id) AND r.ledger_position IS NOT NULL) THEN
    RAISE EXCEPTION 'Knowledge erasure has no durable recovery journal position' USING ERRCODE='KW011';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER studio_require_knowledge_erasure_journal
  AFTER INSERT ON studio.studio_knowledge_erasure_requests DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION studio.studio_require_knowledge_erasure_journal();

CREATE FUNCTION studio.studio_mark_knowledge_erasure_journal(p_location text,p_request uuid,p_position integer,p_mac text)
RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  UPDATE studio.studio_knowledge_erasure_requests r SET ledger_position=p_position,ledger_mac=p_mac
    WHERE (r.location_id,r.id)=(p_location,p_request)
      AND (r.ledger_position IS NULL OR (r.ledger_position,r.ledger_mac)=(p_position,p_mac));
  IF NOT FOUND THEN RAISE EXCEPTION 'Knowledge erasure journal conflicts with the database'; END IF;
  UPDATE studio.studio_knowledge_erasure_receipts SET confirmed_at=coalesce(confirmed_at,clock_timestamp())
    WHERE (location_id,request_id,store,address)=(p_location,p_request,'restore','inventory');
  RETURN true;
END $$;

-- Snapshot copies retain the obligation to replay, but never inherit serving
-- authority. A fresh database must verify the live journal before serving.
CREATE TABLE studio.studio_knowledge_erasure_installation (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  ledger_id uuid NOT NULL
);
CREATE UNLOGGED TABLE studio.studio_knowledge_erasure_ready (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  ledger_id uuid NOT NULL,
  database_oid oid NOT NULL,
  cluster_id bigint NOT NULL
);
REVOKE ALL ON studio.studio_knowledge_erasure_installation,studio.studio_knowledge_erasure_ready
  FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION studio.studio_set_knowledge_erasure_ready(p_ledger uuid) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  INSERT INTO studio.studio_knowledge_erasure_installation(ledger_id) VALUES(p_ledger) ON CONFLICT DO NOTHING;
  IF NOT EXISTS (SELECT FROM studio.studio_knowledge_erasure_installation WHERE ledger_id=p_ledger) THEN
    RAISE EXCEPTION 'Knowledge erasure recovery journal belongs to another installation' USING ERRCODE='KW011';
  END IF;
  INSERT INTO studio.studio_knowledge_erasure_ready(ledger_id,database_oid,cluster_id)
    SELECT p_ledger,d.oid,c.system_identifier FROM pg_database d CROSS JOIN pg_control_system() c
    WHERE d.datname=current_database()
  ON CONFLICT(singleton) DO UPDATE SET ledger_id=excluded.ledger_id,database_oid=excluded.database_oid,cluster_id=excluded.cluster_id;
END $$;

CREATE FUNCTION studio.studio_assert_knowledge_erasure_ready(p_ledger uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF p_ledger IS NULL THEN
    IF EXISTS (SELECT FROM studio.studio_knowledge_erasure_requests) OR
       EXISTS (SELECT FROM studio.studio_knowledge_erasure_installation) THEN
      RAISE EXCEPTION 'Knowledge erasure recovery configuration is required' USING ERRCODE='KW011';
    END IF;
    RETURN true;
  END IF;
  IF NOT EXISTS (SELECT FROM studio.studio_knowledge_erasure_ready r
    JOIN pg_database d ON d.oid=r.database_oid AND d.datname=current_database()
    CROSS JOIN pg_control_system() c WHERE r.ledger_id=p_ledger AND r.cluster_id=c.system_identifier) THEN
    RAISE EXCEPTION 'Knowledge erasure recovery has not been verified' USING ERRCODE='KW011';
  END IF;
  RETURN true;
END $$;

ALTER TABLE studio.studio_knowledge_erasure_receipts
  DROP CONSTRAINT studio_knowledge_erasure_receipts_store_check,
  ADD CONSTRAINT studio_knowledge_erasure_receipts_store_check
    CHECK (store IN ('object','device','browser','restore','backup_expiry','database_retention')),
  ADD COLUMN pending_reason text,
  ADD COLUMN object_verification text CHECK (object_verification IN ('head_absent'));

CREATE FUNCTION studio.studio_note_knowledge_erasure_retention() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NEW.database_applied_at IS NOT NULL THEN
    INSERT INTO studio.studio_knowledge_erasure_receipts(location_id,request_id,store,address,pending_reason)
    VALUES(NEW.location_id,NEW.id,'backup_expiry','inventory','backup_expiry_unverified') ON CONFLICT DO NOTHING;
    UPDATE studio.studio_knowledge_erasure_receipts SET pending_reason='physical_database_retention_unverified'
      WHERE (location_id,request_id,store,address)=(NEW.location_id,NEW.id,'database_retention','inventory')
        AND confirmed_at IS NULL;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER studio_note_knowledge_erasure_retention AFTER UPDATE OF database_applied_at
  ON studio.studio_knowledge_erasure_requests FOR EACH ROW EXECUTE FUNCTION studio.studio_note_knowledge_erasure_retention();
INSERT INTO studio.studio_knowledge_erasure_receipts(location_id,request_id,store,address,pending_reason)
  SELECT location_id,id,'backup_expiry','inventory','backup_expiry_unverified'
  FROM studio.studio_knowledge_erasure_requests ON CONFLICT DO NOTHING;
UPDATE studio.studio_knowledge_erasure_receipts SET pending_reason='physical_database_retention_unverified'
  WHERE store='database_retention' AND confirmed_at IS NULL;

CREATE TABLE studio.studio_knowledge_erasure_scan (
  location_id text NOT NULL,
  request_id uuid NOT NULL,
  bucket text NOT NULL,
  cursor text,
  next_scan_at timestamptz NOT NULL DEFAULT '-infinity',
  PRIMARY KEY (location_id,request_id,bucket),
  FOREIGN KEY (location_id,request_id) REFERENCES studio.studio_knowledge_erasure_requests(location_id,id)
);
CREATE TABLE studio.studio_knowledge_erasure_object_claims (
  digest text PRIMARY KEY CHECK (digest ~ '^[0-9a-f]{64}$'),
  location_id text NOT NULL,
  request_id uuid NOT NULL,
  bucket text NOT NULL,
  object_key text,
  next_attempt_at timestamptz NOT NULL DEFAULT '-infinity',
  FOREIGN KEY (location_id,request_id) REFERENCES studio.studio_knowledge_erasure_requests(location_id,id)
);
REVOKE ALL ON studio.studio_knowledge_erasure_scan,studio.studio_knowledge_erasure_object_claims
  FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION studio.studio_erasure_object_digest(p_bucket text,p_key text)
RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
  SELECT encode(sha256(convert_to(jsonb_build_array(p_bucket,p_key)::text,'UTF8')),'hex')
$$;

-- Every registered physical reference participates in the same address lock, even
-- when its row belongs to another Location or has not yet been verified.
CREATE FUNCTION studio.studio_lock_erasure_object_reference() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF TG_OP='UPDATE' AND (OLD.bucket_id,OLD.object_key,OLD.location_id)
      IS NOT DISTINCT FROM (NEW.bucket_id,NEW.object_key,NEW.location_id) THEN RETURN NEW; END IF;
  IF NOT pg_try_advisory_xact_lock_shared(hashtextextended('studio-erasure-object:'||NEW.object_key,0)) THEN
    RAISE EXCEPTION 'Object is being checked for erasure' USING ERRCODE='55P03';
  END IF;
  IF studio.studio_knowledge_erasure_fenced(NEW.location_id,'object',
       studio.studio_erasure_object_digest(NEW.bucket_id,NEW.object_key))
    OR EXISTS (SELECT FROM studio.studio_knowledge_erasure_object_claims q
    WHERE q.digest=studio.studio_erasure_object_digest(NEW.bucket_id,NEW.object_key)
      OR (NEW.bucket_id IS NULL AND q.location_id=NEW.location_id
        AND q.digest=studio.studio_erasure_object_digest(q.bucket,NEW.object_key))) THEN
    RAISE EXCEPTION 'Object address has been erased' USING ERRCODE='KW010';
  END IF;
  RETURN NEW;
END $$;
DO $migration$
DECLARE target regclass;
BEGIN
  FOREACH target IN ARRAY ARRAY['studio.studio_uploads','studio.studio_media_objects','studio.studio_knowledge_media_links',
      'studio.studio_legacy_media_transfers','studio.studio_video_frames']::regclass[] LOOP
    EXECUTE format('CREATE TRIGGER studio_lock_erasure_object_reference BEFORE INSERT OR UPDATE OF bucket_id,object_key,location_id ON %s
      FOR EACH ROW EXECUTE FUNCTION studio.studio_lock_erasure_object_reference()',target);
  END LOOP;
END $migration$;

CREATE INDEX studio_erasure_video_frame_address ON studio.studio_video_frames(object_key,bucket_id);

CREATE FUNCTION studio.studio_erasure_object_is_referenced(p_bucket text,p_key text)
RETURNS boolean LANGUAGE sql VOLATILE SET search_path='' AS $$
  SELECT EXISTS (SELECT FROM studio.studio_media_objects WHERE (bucket_id,object_key)=(p_bucket,p_key))
    OR EXISTS (SELECT FROM studio.studio_uploads WHERE (bucket_id,object_key)=(p_bucket,p_key))
    OR EXISTS (SELECT FROM studio.studio_knowledge_media_links WHERE (bucket_id,object_key)=(p_bucket,p_key))
    OR EXISTS (SELECT FROM studio.studio_legacy_media_transfers WHERE (bucket_id,object_key)=(p_bucket,p_key))
    OR EXISTS (SELECT FROM studio.studio_video_frames WHERE object_key=p_key AND (bucket_id IS NULL OR bucket_id=p_bucket))
$$;

-- Resolve only listed keys. Receipts for other buckets, missing digests and
-- jobs without an owned object namespace remain open.
CREATE FUNCTION studio.studio_stage_erasure_object(p_location text,p_request uuid,p_bucket text,p_key text)
RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
DECLARE object_digest text:=studio.studio_erasure_object_digest(p_bucket,p_key);
BEGIN
  IF p_location !~ '^[A-Za-z0-9_-]+$' OR p_location='__estio_knowledge_erasure'
      OR split_part(p_key,'/',1)<>p_location OR p_key !~ '/[^/]+$'
      OR p_key ~ '[[:cntrl:]]|(^|/)\.{1,2}(/|$)|\\' OR octet_length(p_key)>1024 THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT FROM studio.studio_knowledge_erasure_receipts r
      JOIN studio.studio_knowledge_erasure_requests q ON (q.location_id,q.id)=(r.location_id,r.request_id)
      WHERE (r.location_id,r.request_id,r.store,r.address)=(p_location,p_request,'object',object_digest)
        AND r.confirmed_at IS NULL AND q.ledger_position IS NOT NULL
        AND q.database_applied_at < clock_timestamp()-interval '24 hours') THEN RETURN false; END IF;

  IF substring(p_key from position('/' in p_key)+1) !~
      '^(uploads/[0-9a-f-]{36}/original|video-frames/[0-9a-f-]{36}/[0-9]{1,3}-[0-9a-f]{64}\.jpg|legacy-knowledge/(unit|evidence)/[0-9a-f-]{36}/[0-9a-f]{64}|legacy-library/[0-9a-f-]{36}/[0-9a-f]{64}|character/[0-9a-f]{40}/sheets/[0-9a-f-]{36}/transcript\.json)$' THEN
    UPDATE studio.studio_knowledge_erasure_receipts SET pending_reason='object_namespace_unverified'
      WHERE (location_id,request_id,store,address)=(p_location,p_request,'object',object_digest);
    RETURN false;
  END IF;

  -- Persist the quarantine before I/O, so a crash after DELETE cannot allow
  -- a new reference to acquire this exact address before the retry.
  IF NOT pg_try_advisory_xact_lock(hashtextextended('studio-erasure-object:'||p_key,0)) THEN
    RAISE EXCEPTION 'Concurrent object reference write' USING ERRCODE='55P03';
  END IF;
  IF studio.studio_erasure_object_is_referenced(p_bucket,p_key) THEN
    UPDATE studio.studio_knowledge_erasure_receipts SET pending_reason='shared_or_registered_reference'
      WHERE (location_id,request_id,store,address)=(p_location,p_request,'object',object_digest);
    RETURN false;
  END IF;

  INSERT INTO studio.studio_knowledge_erasure_object_claims(digest,location_id,request_id,bucket,object_key)
    VALUES(object_digest,p_location,p_request,p_bucket,p_key)
    ON CONFLICT ON CONSTRAINT studio_knowledge_erasure_object_claims_pkey DO NOTHING;
  -- Another request can refer to an address already verifiably deleted.
  UPDATE studio.studio_knowledge_erasure_receipts r
    SET confirmed_at=clock_timestamp(),object_verification='head_absent',pending_reason=NULL
    FROM studio.studio_knowledge_erasure_object_claims q
    WHERE (r.location_id,r.request_id,r.store,r.address)=(p_location,p_request,'object',object_digest)
      AND q.digest=r.address AND q.object_key IS NULL AND q.location_id=p_location AND q.bucket=p_bucket;
  RETURN true;
END $$;

CREATE FUNCTION studio.studio_check_erasure_object(p_location text,p_request uuid,p_bucket text,p_key text,p_digest text)
RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF p_digest IS DISTINCT FROM studio.studio_erasure_object_digest(p_bucket,p_key) OR
      NOT pg_try_advisory_xact_lock(hashtextextended('studio-erasure-object:'||p_key,0)) THEN RETURN false; END IF;
  RETURN EXISTS (SELECT FROM studio.studio_knowledge_erasure_object_claims q
    WHERE (q.location_id,q.request_id,q.bucket,q.object_key,q.digest)=(p_location,p_request,p_bucket,p_key,p_digest))
    AND NOT studio.studio_erasure_object_is_referenced(p_bucket,p_key);
END $$;

CREATE FUNCTION studio.studio_ack_erasure_object(p_location text,p_request uuid,p_bucket text,p_key text,p_digest text)
RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF NOT studio.studio_check_erasure_object(p_location,p_request,p_bucket,p_key,p_digest) THEN RETURN false; END IF;
  UPDATE studio.studio_knowledge_erasure_receipts SET
    confirmed_at=clock_timestamp(),object_verification='head_absent',pending_reason=NULL
    WHERE (location_id,store,address)=(p_location,'object',p_digest) AND confirmed_at IS NULL;
  UPDATE studio.studio_knowledge_erasure_object_claims SET object_key=NULL WHERE digest=p_digest;
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION studio.studio_require_knowledge_erasure_journal(),
  studio.studio_mark_knowledge_erasure_journal(text,uuid,integer,text),
  studio.studio_set_knowledge_erasure_ready(uuid),studio.studio_assert_knowledge_erasure_ready(uuid),
  studio.studio_note_knowledge_erasure_retention(),studio.studio_erasure_object_digest(text,text),
  studio.studio_lock_erasure_object_reference(),studio.studio_erasure_object_is_referenced(text,text),
  studio.studio_stage_erasure_object(text,uuid,text,text),studio.studio_check_erasure_object(text,uuid,text,text,text),
  studio.studio_ack_erasure_object(text,uuid,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_assert_knowledge_erasure_ready(uuid) TO service_role;

-- Return a bounded, content-free inventory to the Location owner. These bindings
-- may belong to older watches whose original ID was lost before provenance tracking.
CREATE FUNCTION studio.studio_inventory_retired_knowledge_watches(
  p_location text,p_app text,p_user text,p_after uuid DEFAULT NULL
) RETURNS TABLE(id uuid,"subjectId" uuid) LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM studio.studio_knowledge_erasure_actor(p_location,p_app,p_user);
  RETURN QUERY SELECT s.id,s.subject_id FROM studio.studio_knowledge_subject_sources s
    WHERE s.location_id=p_location AND s.original_watch_id IS NULL AND s.watch_id IS NULL
      AND s.retired_at IS NOT NULL AND s.kind IN ('local_project','coding_threads','github','youtube_channel','website','rss')
      AND (p_after IS NULL OR s.id>p_after) ORDER BY s.id LIMIT 100;
END $$;

CREATE FUNCTION studio.studio_finish_erasure_object_scan(p_location text,p_request uuid,p_eligible boolean)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  UPDATE studio.studio_knowledge_erasure_receipts r SET pending_reason=CASE
    WHEN NOT p_eligible THEN 'location_namespace_unverified'
    WHEN r.address LIKE 'job/%' THEN 'job_object_provenance_unverified'
    WHEN r.address='inventory' AND q.kind='watch' AND EXISTS (
      SELECT FROM studio.studio_knowledge_subject_sources s WHERE s.location_id=p_location
        AND s.original_watch_id IS NULL AND s.watch_id IS NULL AND s.retired_at IS NOT NULL
        AND s.kind IN ('local_project','coding_threads','github','youtube_channel','website','rss')
    ) THEN 'retired_watch_provenance_missing'
    WHEN r.address='inventory' THEN 'unattributed_object_inventory_unverified'
    ELSE 'configured_bucket_address_not_found' END
  FROM studio.studio_knowledge_erasure_requests q
  WHERE (q.location_id,q.id)=(p_location,p_request)
    AND (r.location_id,r.request_id,r.store)=(q.location_id,q.id,'object') AND r.confirmed_at IS NULL
    AND (r.pending_reason IS NULL OR r.address='inventory');
END $$;

CREATE FUNCTION studio.studio_retry_erasure_object(p_location text,p_request uuid,p_digest text,p_reason text)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  UPDATE studio.studio_knowledge_erasure_object_claims SET next_attempt_at=clock_timestamp()+interval '30 minutes'
    WHERE (location_id,request_id,digest)=(p_location,p_request,p_digest);
  UPDATE studio.studio_knowledge_erasure_receipts SET pending_reason=p_reason
    WHERE (location_id,request_id,store,address)=(p_location,p_request,'object',p_digest) AND confirmed_at IS NULL;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_erasure_summary(p_location text,p_request uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT jsonb_build_object('outcome','accepted','requestId',r.id,'kind',r.kind,'originalId',r.original_id,
    'databaseAppliedAt',r.database_applied_at,
    'pending',coalesce((SELECT jsonb_object_agg(store,total) FROM (
      SELECT store,count(*) AS total FROM studio.studio_knowledge_erasure_receipts
      WHERE (location_id,request_id)=(p_location,p_request) AND confirmed_at IS NULL GROUP BY store
    ) pending),'{}'),
    'pendingReasons',coalesce((SELECT jsonb_object_agg(store,reasons) FROM (
      SELECT store,jsonb_object_agg(reason,total) AS reasons FROM (
        SELECT store,coalesce(pending_reason,'awaiting_verification') AS reason,count(*) AS total
        FROM studio.studio_knowledge_erasure_receipts
        WHERE (location_id,request_id)=(p_location,p_request) AND confirmed_at IS NULL GROUP BY 1,2
      ) by_reason GROUP BY store
    ) by_store),'{}'))
  FROM studio.studio_knowledge_erasure_requests r WHERE (r.location_id,r.id)=(p_location,p_request)
$$;

REVOKE ALL ON FUNCTION studio.studio_inventory_retired_knowledge_watches(text,text,text,uuid),
  studio.studio_finish_erasure_object_scan(text,uuid,boolean),studio.studio_retry_erasure_object(text,uuid,text,text)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_inventory_retired_knowledge_watches(text,text,text,uuid) TO service_role;

-- Record proven bucket ownership for newly issued transcript upload URLs. Older
-- URLs have no durable bucket binding and their job inventory stays pending.
CREATE TABLE studio.studio_knowledge_erasure_transcript_objects (
  location_id text NOT NULL,
  job_id uuid NOT NULL REFERENCES studio.studio_jobs(id) ON DELETE CASCADE,
  digest text NOT NULL CHECK(digest ~ '^[0-9a-f]{64}$'),
  PRIMARY KEY(location_id,job_id,digest)
);
REVOKE ALL ON studio.studio_knowledge_erasure_transcript_objects FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION studio.studio_record_erasure_transcript_object(p_location text,p_job uuid,p_lease uuid,p_bucket text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE owner_id text; key text;
BEGIN
  IF p_bucket !~ '^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$'
    OR NOT pg_try_advisory_xact_lock_shared(hashtextextended('knowledge-erasure:'||p_location,0)) THEN RETURN false; END IF;
  SELECT j.created_by_clerk_user_id INTO owner_id FROM studio.studio_jobs j
    WHERE (j.location_id,j.id,j.lease_token)=(p_location,p_job,p_lease) AND j.kind='studio.character_sheet'
      AND j.payload->>'sheet'='transcript' AND j.status='running' AND j.lease_expires_at>clock_timestamp() FOR SHARE;
  IF owner_id IS NULL THEN RETURN false; END IF;
  key:=p_location||'/character/'||left(encode(sha256(convert_to(owner_id,'UTF8')),'hex'),40)||'/sheets/'||p_job||'/transcript.json';
  INSERT INTO studio.studio_knowledge_erasure_transcript_objects(location_id,job_id,digest)
    VALUES(p_location,p_job,studio.studio_erasure_object_digest(p_bucket,key)) ON CONFLICT DO NOTHING;
  RETURN true;
END $$;

CREATE FUNCTION studio.studio_capture_erasure_transcript_objects() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  INSERT INTO studio.studio_knowledge_erasure_dependencies(location_id,request_id,kind,address)
    SELECT NEW.location_id,NEW.request_id,'object',o.digest
    FROM studio.studio_knowledge_erasure_transcript_objects o
    WHERE (o.location_id,o.job_id)=(NEW.location_id,NEW.address::uuid)
      AND NOT EXISTS (SELECT FROM studio.studio_uploads u WHERE u.transcription_job_id=o.job_id
        AND NOT EXISTS (SELECT FROM studio.studio_knowledge_erasure_dependencies d
          WHERE (d.location_id,d.request_id,d.kind,d.address)=(u.location_id,NEW.request_id,'upload',u.id::text)
            AND u.location_id=NEW.location_id))
    ON CONFLICT DO NOTHING;
  RETURN NULL;
END $$;
CREATE TRIGGER studio_capture_erasure_transcript_objects AFTER INSERT ON studio.studio_knowledge_erasure_dependencies
  FOR EACH ROW WHEN (NEW.kind='job') EXECUTE FUNCTION studio.studio_capture_erasure_transcript_objects();

REVOKE ALL ON FUNCTION studio.studio_record_erasure_transcript_object(text,uuid,uuid,text),
  studio.studio_capture_erasure_transcript_objects() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_record_erasure_transcript_object(text,uuid,uuid,text) TO service_role;

CREATE TRIGGER studio_deny_erased_transcript_binding BEFORE INSERT OR UPDATE OF transcription_job_id ON studio.studio_uploads
  FOR EACH ROW WHEN (NEW.transcription_job_id IS NOT NULL)
  EXECUTE FUNCTION studio.studio_deny_erased_knowledge_write('job','transcription_job_id');

CREATE FUNCTION studio.studio_begin_erasure_object_scan(p_location text,p_request uuid,p_bucket text)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE scan jsonb;
BEGIN
  -- Avoid two purge calls waiting on the same initial inventory insert.
  IF NOT pg_try_advisory_xact_lock(hashtextextended('studio-erasure-scan:'||p_location||':'||p_request,0)) THEN RETURN NULL; END IF;
  INSERT INTO studio.studio_knowledge_erasure_scan(location_id,request_id,bucket)
    VALUES(p_location,p_request,p_bucket) ON CONFLICT DO NOTHING;
  SELECT jsonb_build_object('cursor',cursor) INTO scan FROM studio.studio_knowledge_erasure_scan
    WHERE (location_id,request_id,bucket)=(p_location,p_request,p_bucket) AND next_scan_at<=clock_timestamp()
    FOR UPDATE SKIP LOCKED;
  RETURN scan;
END $$;

CREATE FUNCTION studio.studio_advance_erasure_object_scan(p_location text,p_request uuid,p_bucket text,p_next text)
RETURNS void LANGUAGE sql SET search_path='' AS $$
  UPDATE studio.studio_knowledge_erasure_scan SET cursor=p_next,next_scan_at=clock_timestamp()+CASE
    WHEN p_next IS NULL THEN interval '1 day' ELSE interval '1 minute' END
  WHERE (location_id,request_id,bucket)=(p_location,p_request,p_bucket)
$$;
REVOKE ALL ON FUNCTION studio.studio_begin_erasure_object_scan(text,uuid,text),
  studio.studio_advance_erasure_object_scan(text,uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;

-- Generic acknowledgements are reserved for the future browser and device
-- protocols. Server receipts require their own verification paths.
CREATE OR REPLACE FUNCTION studio.studio_confirm_knowledge_erasure_store(p_location text,p_request uuid,p_store text,p_address text)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  WITH acknowledged AS (
    UPDATE studio.studio_knowledge_erasure_receipts
    SET confirmed_at=coalesce(confirmed_at,clock_timestamp()),pending_reason=NULL
    WHERE (location_id,request_id,store,address)=(p_location,p_request,p_store,p_address)
      AND store IN ('browser','device')
    RETURNING true
  )
  SELECT EXISTS (SELECT FROM acknowledged)
$$;
