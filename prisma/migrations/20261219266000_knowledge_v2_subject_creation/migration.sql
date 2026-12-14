-- A selected-subject run stores addresses, never a copy of the source text.
CREATE TABLE studio.studio_subject_creation_applications (
  review_id uuid PRIMARY KEY REFERENCES studio.studio_idea_reviews(id) ON DELETE CASCADE,
  applied_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE studio.studio_subject_creation_applications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON studio.studio_subject_creation_applications FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION studio.studio_subject_creation_root(p_location text,p_subject uuid)
RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF p_subject IS NULL THEN RETURN false; END IF;
 PERFORM 1 FROM studio.studio_knowledge_topics t
 WHERE (t.location_id,t.id,t.subject_id)=(p_location,p_subject,p_subject) AND t.payload ? 'subject'
   AND t.merged_into IS NULL AND coalesce(t.payload->>'visibility','') NOT IN ('private','restricted') FOR SHARE;
 IF NOT FOUND THEN RETURN false; END IF;
 -- Local-only paste provenance can survive changes to its original source. Keep
 -- this subject off the creation text routes, which have no local-only adapter.
 RETURN NOT EXISTS (
   SELECT FROM studio.studio_knowledge_paste_submissions s
   JOIN studio.studio_knowledge_paste_runs r ON (r.location_id,r.submission_id)=(s.location_id,s.id)
   WHERE (s.location_id,s.subject_id)=(p_location,p_subject) AND r.local_only);
END $$;

CREATE FUNCTION studio.studio_subject_creation_item(
 p_location text,p_app text,p_user text,p_subject uuid,p_statement uuid,p_revision bigint,p_evidence uuid
) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE st studio.studio_knowledge_statements; e uuid; saved jsonb; item jsonb; fact text;
BEGIN
 SELECT * INTO st FROM studio.studio_knowledge_statements
 WHERE (location_id,subject_id,id)=(p_location,p_subject,p_statement)
   AND status='approved' AND superseded_by IS NULL FOR SHARE;
 IF NOT FOUND OR p_revision IS DISTINCT FROM studio.studio_knowledge_effective_revision(st)
   OR studio.studio_knowledge_coding_path(p_location,p_subject,st.topic_id) IS NULL THEN RETURN NULL; END IF;
 SELECT full_text INTO fact FROM studio.studio_knowledge_statement_revisions
 WHERE (location_id,statement_id,revision_no)=(p_location,p_statement,p_revision);
 IF octet_length(fact)>1800 THEN RETURN NULL; END IF;
 FOR e IN SELECT a.evidence_id FROM studio.studio_knowledge_quote_anchors a
   WHERE (a.location_id,a.statement_id,a.revision_no)=(p_location,p_statement,p_revision)
     AND a.status='verified' AND octet_length(a.quote)<=1500
     AND (p_evidence IS NULL OR a.evidence_id=p_evidence)
   ORDER BY a.evidence_id LIMIT 12
 LOOP
   saved:=studio.studio_knowledge_resolve_evidence_for_reader(p_location,p_app,p_user,p_statement,p_revision,e,true);
   IF saved->>'status' IS DISTINCT FROM 'ok' OR saved->>'relation' IS DISTINCT FROM 'supports'
      OR coalesce(saved->>'positionStatus','') NOT IN ('verified_native','verified_text') THEN CONTINUE; END IF;
   -- The saved-evidence reader permits historical retention. Creation also
   -- needs current authority, an active binding and the Phase 6 source checks.
   PERFORM 1 FROM studio.studio_knowledge_statement_evidence raw
   LEFT JOIN studio.studio_knowledge_excerpts x ON (x.location_id,x.id)=(raw.location_id,raw.excerpt_id)
   LEFT JOIN studio.studio_knowledge_citation_snapshots snap
     ON (snap.location_id,snap.statement_id,snap.revision_no,snap.evidence_id)
       =(raw.location_id,raw.statement_id,raw.revision_no,raw.evidence_id)
   JOIN studio.studio_knowledge_subject_sources src ON (src.location_id,src.id)=(raw.location_id,coalesce(x.source_id,snap.source_binding_id))
   JOIN studio.studio_knowledge_watches w ON (w.location_id,w.id)=(src.location_id,src.watch_id)
   WHERE (raw.location_id,raw.statement_id,raw.revision_no,raw.evidence_id)=(p_location,p_statement,p_revision,e)
   FOR SHARE OF w;
   IF NOT EXISTS (
     SELECT FROM studio.studio_knowledge_research_evidence v
     JOIN studio.studio_knowledge_statement_evidence raw
       ON (raw.location_id,raw.statement_id,raw.revision_no,raw.evidence_id)=(v.location_id,v.statement_id,v.version,v.evidence_id)
     LEFT JOIN studio.studio_knowledge_excerpts x ON (x.location_id,x.id)=(raw.location_id,raw.excerpt_id)
     LEFT JOIN studio.studio_knowledge_citation_snapshots snap
       ON (snap.location_id,snap.statement_id,snap.revision_no,snap.evidence_id)
         =(raw.location_id,raw.statement_id,raw.revision_no,raw.evidence_id)
     LEFT JOIN studio.studio_knowledge_subject_sources src ON (src.location_id,src.id)=(raw.location_id,coalesce(x.source_id,snap.source_binding_id))
     LEFT JOIN studio.studio_knowledge_watches w ON (w.location_id,w.id)=(src.location_id,src.watch_id)
     WHERE (v.location_id,v.statement_id,v.version,v.evidence_id)=(p_location,p_statement,p_revision,e)
       AND v.quote=saved->>'quote' AND NOT v.unverified_by_code
       AND (src.id IS NULL OR (src.enabled AND src.detached_at IS NULL AND src.binned_at IS NULL
          AND src.retired_at IS NULL AND src.visibility='location'
          AND (src.subject_id IS NULL OR src.subject_id=p_subject)
          AND src.locator#>>'{grant,policy,localOnly}' IS DISTINCT FROM 'true'))
       AND (w.id IS NULL OR NOT w.authorization_revoked)
   ) THEN CONTINUE; END IF;
   item:=jsonb_build_object('statementId',p_statement,'revision',p_revision,'evidenceId',e,
     'text',fact,'quote',saved->'quote','source',left(saved#>>'{source,name}',160),
     'quoteSha256',saved->'quoteSha256','byteRange',saved->'byteRange');
   RETURN item||jsonb_build_object('digest',encode(sha256(convert_to(item::text,'UTF8')),'hex'));
 END LOOP;
 RETURN NULL;
END $$;

CREATE FUNCTION studio.studio_subject_creation_research(
 p_location text,p_app text,p_user text,p_subject uuid,p_focus text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE hits jsonb; hit jsonb; item jsonb; items jsonb:='[]';
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,false);
 IF p_focus IS NULL OR char_length(btrim(p_focus)) NOT BETWEEN 1 AND 120 THEN
   RAISE EXCEPTION 'Enter a research phrase' USING ERRCODE='22023';
 END IF;
 IF NOT studio.studio_subject_creation_root(p_location,p_subject) THEN
   RAISE EXCEPTION 'Subject unavailable for creation' USING ERRCODE='P0002';
 END IF;
 hits:=studio.studio_knowledge_statement_search(p_location,p_subject,p_subject,true,btrim(p_focus),NULL,NULL,0,20);
 FOR hit IN SELECT value FROM jsonb_array_elements(hits->'items') LOOP
   item:=studio.studio_subject_creation_item(p_location,p_app,p_user,p_subject,
     (hit->>'id')::uuid,(hit->>'revision')::bigint,NULL);
   IF item IS NOT NULL AND octet_length((items||jsonb_build_array(item))::text)<=19000 THEN
     items:=items||jsonb_build_array(item);
     EXIT WHEN jsonb_array_length(items)=6;
   END IF;
 END LOOP;
 RETURN items;
END $$;

CREATE FUNCTION studio.studio_subject_creation_membership(p_location text,p_app text,p_user text)
RETURNS text LANGUAGE plpgsql SET search_path='' AS $$
DECLARE member text;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,false);
 SELECT id INTO member FROM studio.studio_location_members
 WHERE (location_id,location_app,clerk_user_id)=(p_location,p_app,p_user);
 RETURN member;
END $$;

-- Existing text admission still owns provider choice, cost limits and retries.
-- Build this snapshot before any general draft, profile or Library read.
ALTER FUNCTION studio.studio_build_selected_text_snapshot(text,jsonb,text,text) RENAME TO studio_build_snapshot_before_subject_creation;
CREATE FUNCTION studio.studio_build_selected_text_snapshot(p_location_id text,p_selection jsonb,p_focus text,p_workflow text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE arg jsonb:=p_selection#>'{0,subjectCreation}'; draft jsonb:=p_selection->0; pins jsonb; member text;
BEGIN
 IF arg IS NULL THEN
   RETURN studio.studio_build_snapshot_before_subject_creation(p_location_id,p_selection,p_focus,p_workflow);
 END IF;
 IF p_workflow<>'script_brief' OR jsonb_array_length(p_selection)<>1
   OR draft-ARRAY['id','version','subjectCreation']<>'{}' OR arg-ARRAY['subjectId','app','actor']<>'{}' THEN
   RAISE EXCEPTION 'Invalid subject creation request' USING ERRCODE='22023';
 END IF;
 member:=studio.studio_subject_creation_membership(p_location_id,arg->>'app',arg->>'actor');
 PERFORM 1 FROM studio.studio_records WHERE (location_id,id,version)=(p_location_id,(draft->>'id')::uuid,(draft->>'version')::bigint)
   AND kind='content' AND NOT archived AND deleted_at IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Draft changed' USING ERRCODE='40001'; END IF;
 SELECT coalesce(jsonb_agg(item-ARRAY['text','quote','source','quoteSha256','byteRange'] ORDER BY ord),'[]') INTO pins
 FROM jsonb_array_elements(studio.studio_subject_creation_research(
   p_location_id,arg->>'app',arg->>'actor',(arg->>'subjectId')::uuid,p_focus)) WITH ORDINALITY AS r(item,ord);
 IF pins='[]' THEN RAISE EXCEPTION 'No usable evidence matched this phrase' USING ERRCODE='P0002'; END IF;
 RETURN jsonb_build_object('mode','subject_creation','subjectId',arg->'subjectId','focus',btrim(p_focus),'membershipId',member,
   'ideas',jsonb_build_array(jsonb_build_object('id',draft->'id','version',draft->'version','sources','[]'::jsonb)), 'pins',pins);
END $$;

CREATE FUNCTION studio.studio_subject_creation_stamp() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF NEW.snapshot->>'mode'='subject_creation' THEN
   IF (NEW.request#>>'{selection,0,subjectCreation,app}',NEW.request#>>'{selection,0,subjectCreation,actor}')
     IS DISTINCT FROM (NEW.actor_app,NEW.created_by_clerk_user_id) THEN
     RAISE EXCEPTION 'Subject creation actor mismatch' USING ERRCODE='42501';
   END IF;
   NEW.prompt_version:='studio.subject-creation.v1';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER studio_text_prompt_version_zzzz_subject_creation BEFORE INSERT ON studio.studio_idea_reviews
FOR EACH ROW EXECUTE FUNCTION studio.studio_subject_creation_stamp();

-- Reopen and verify every pinned input before dispatch, completion, reopening or use.
CREATE FUNCTION studio.studio_subject_creation_hydrate(run studio.studio_idea_reviews)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE pin jsonb; item jsonb; items jsonb:='[]'; scope uuid:=(run.snapshot->>'subjectId')::uuid;
BEGIN
 IF run.prompt_version IS DISTINCT FROM 'studio.subject-creation.v1' THEN RETURN NULL; END IF;
 IF studio.studio_subject_creation_membership(run.location_id,run.actor_app,run.created_by_clerk_user_id)
   IS DISTINCT FROM run.snapshot->>'membershipId' THEN RETURN NULL; END IF;
 IF NOT studio.studio_subject_creation_root(run.location_id,scope) THEN RETURN NULL; END IF;
 PERFORM 1 FROM studio.studio_records WHERE (location_id,id)=(run.location_id,(run.snapshot#>>'{ideas,0,id}')::uuid)
   AND kind='content' AND NOT archived AND deleted_at IS NULL FOR SHARE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 FOR pin IN SELECT value FROM jsonb_array_elements(run.snapshot->'pins') LOOP
   item:=studio.studio_subject_creation_item(run.location_id,run.actor_app,run.created_by_clerk_user_id,scope,
     (pin->>'statementId')::uuid,(pin->>'revision')::bigint,(pin->>'evidenceId')::uuid);
   IF item IS NULL OR item->>'digest' IS DISTINCT FROM pin->>'digest' THEN RETURN NULL; END IF;
   items:=items||jsonb_build_array(item-'digest');
 END LOOP;
 IF items='[]' THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('mode','subject_creation','focus',run.snapshot->'focus','items',items);
EXCEPTION WHEN insufficient_privilege OR no_data_found THEN
 RETURN NULL;
END $$;

CREATE FUNCTION studio.studio_prepare_subject_creation(
 p_location text,p_review uuid,p_job uuid,p_worker text,p_lease uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE run studio.studio_idea_reviews;
BEGIN
 PERFORM studio.studio_lock_text_run_lease(p_location,p_review,p_job,p_worker,p_lease);
 SELECT * INTO run FROM studio.studio_idea_reviews
 WHERE (location_id,id,job_id)=(p_location,p_review,p_job);
 RETURN studio.studio_subject_creation_hydrate(run);
END $$;

-- Check the actual Mac lease immediately before returning hydrated text.
ALTER FUNCTION studio.studio_text_device_command(text,text,text,jsonb,text) RENAME TO studio_text_device_before_subject_creation;
CREATE FUNCTION studio.studio_text_device_command(p_token_hash text,p_app text,p_operation text,p_body jsonb,p_estio_authorized_by text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE response jsonb; run studio.studio_idea_reviews; data jsonb; reason text;
BEGIN
 response:=studio.studio_text_device_before_subject_creation(p_token_hash,p_app,p_operation,p_body,p_estio_authorized_by);
 IF p_operation<>'claim' OR response#>>'{0,payload,promptVersion}' IS DISTINCT FROM 'studio.subject-creation.v1' THEN RETURN response; END IF;
 SELECT * INTO run FROM studio.studio_idea_reviews
 WHERE (location_id,job_id,id)=(response#>>'{0,location_id}',(response#>>'{0,id}')::uuid,(response#>>'{0,payload,reviewId}')::uuid);
 IF EXISTS (SELECT FROM studio.studio_devices d WHERE d.id=(response#>>'{0,device_id}')::uuid
   AND d.report->>'subjectCreationVersion'='1') THEN
   data:=studio.studio_subject_creation_hydrate(run);
   reason:='The selected Knowledge changed. Research it again.';
 ELSE
   reason:='Update your paired Mac companion before requesting this workflow again.';
 END IF;
 IF data IS NULL THEN
   UPDATE studio.studio_jobs SET status='cancelled',finished_at=clock_timestamp(),lease_token=NULL,lease_owner=NULL,lease_expires_at=NULL,
     last_error_message=reason WHERE id=(response#>>'{0,id}')::uuid;
   RETURN '[]';
 END IF;
 RETURN jsonb_set(response,'{0,payload,snapshot}',data);
END $$;

-- Existing companions must never claim a contract they do not recognize.
ALTER FUNCTION studio.studio_pick_text_device(text,text,text,text,jsonb,jsonb,text,uuid) RENAME TO studio_pick_text_device_before_subject_creation;
CREATE FUNCTION studio.studio_pick_text_device(p_location text,p_app text,p_user text,p_workflow text,p_command jsonb,p_snapshot jsonb,p_provider text,p_device uuid)
RETURNS studio.studio_devices LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT d.* FROM studio.studio_pick_text_device_before_subject_creation(p_location,p_app,p_user,p_workflow,p_command,p_snapshot,p_provider,p_device) d
 WHERE p_snapshot->>'mode' IS DISTINCT FROM 'subject_creation' OR d.report->>'subjectCreationVersion'='1'
$$;

-- No free-text facts can enter a result. An index always addresses one complete
-- server-owned Statement/evidence pair. Database completion checks the same contract.
ALTER FUNCTION studio.studio_validate_text_run_result(text,jsonb,jsonb) RENAME TO studio_validate_text_before_subject_creation;
CREATE FUNCTION studio.studio_validate_text_run_result(p_workflow text,p_result jsonb,snapshot jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE beat jsonb; fact jsonb; seen jsonb:='[]';
BEGIN
 IF snapshot->>'mode' IS DISTINCT FROM 'subject_creation' THEN
   PERFORM studio.studio_validate_text_before_subject_creation(p_workflow,p_result,snapshot);
   RETURN;
 END IF;
 IF p_workflow<>'script_brief' OR jsonb_typeof(p_result) IS DISTINCT FROM 'object'
   OR p_result-ARRAY['opening','middle','close','gap']<>'{}'
   OR NOT p_result ?& ARRAY['opening','middle','close','gap']
   OR coalesce(p_result->>'gap','') NOT IN ('none','partial','missing','conflict') THEN
   RAISE EXCEPTION 'Invalid subject creation result' USING ERRCODE='22023';
 END IF;
 FOREACH beat IN ARRAY ARRAY[p_result->'opening',p_result->'middle',p_result->'close'] LOOP
   IF jsonb_typeof(beat) IS DISTINCT FROM 'object' OR beat-ARRAY['direction','facts']<>'{}'
      OR coalesce(beat->>'direction','') NOT IN ('question','demonstration','explanation','comparison','recap')
      OR jsonb_typeof(beat->'facts') IS DISTINCT FROM 'array' OR jsonb_array_length(beat->'facts')>3 THEN
     RAISE EXCEPTION 'Invalid subject creation section' USING ERRCODE='22023';
   END IF;
   FOR fact IN SELECT value FROM jsonb_array_elements(beat->'facts') LOOP
     IF jsonb_typeof(fact)<>'number' OR fact::text !~ '^[0-5]$'
       OR (fact::text)::int>=jsonb_array_length(snapshot->'pins') OR seen @> jsonb_build_array(fact) THEN
       RAISE EXCEPTION 'Invalid subject citation' USING ERRCODE='22023';
     END IF;
     seen:=seen||jsonb_build_array(fact);
   END LOOP;
 END LOOP;
 IF (seen='[]' AND p_result->>'gap' NOT IN ('missing','conflict'))
   OR (seen<>'[]' AND p_result->>'gap' IN ('missing','conflict')) THEN
   RAISE EXCEPTION 'Invalid evidence coverage' USING ERRCODE='22023';
 END IF;
END $$;

CREATE FUNCTION studio.studio_subject_creation_complete() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.prompt_version='studio.subject-creation.v1' AND OLD.result IS NULL AND NEW.result IS NOT NULL THEN
   PERFORM studio.studio_validate_text_run_result(NEW.workflow,NEW.result,NEW.snapshot);
   IF studio.studio_subject_creation_hydrate(NEW) IS NULL THEN
     NEW.result:=NULL;
     NEW.stale_at_completion:=true;
   END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER studio_subject_creation_complete BEFORE UPDATE OF result ON studio.studio_idea_reviews
FOR EACH ROW EXECUTE FUNCTION studio.studio_subject_creation_complete();

CREATE FUNCTION studio.studio_subject_creation_open(p_location text,p_app text,p_user text,p_review uuid,p_apply boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE run studio.studio_idea_reviews; data jsonb; job studio.studio_jobs; applied boolean; record_version bigint; subject_name text;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,false);
 SELECT * INTO run FROM studio.studio_idea_reviews
 WHERE (location_id,actor_app,created_by_clerk_user_id,id)=(p_location,p_app,p_user,p_review)
   AND prompt_version='studio.subject-creation.v1';
 IF NOT FOUND THEN RETURN NULL; END IF;
 data:=studio.studio_subject_creation_hydrate(run);
 IF data IS NULL OR run.stale_at_completion IS TRUE THEN
   RETURN jsonb_build_object('id',run.id,'state','stale');
 END IF;
 SELECT * INTO job FROM studio.studio_jobs WHERE (location_id,id)=(p_location,run.job_id);
 IF p_apply THEN
   SELECT version INTO record_version FROM studio.studio_records
     WHERE (location_id,id)=(p_location,(run.snapshot#>>'{ideas,0,id}')::uuid) FOR SHARE;
   IF job.status<>'succeeded' OR run.result IS NULL OR record_version::text IS DISTINCT FROM run.snapshot#>>'{ideas,0,version}' THEN
     RAISE EXCEPTION 'Draft or evidence changed' USING ERRCODE='40001';
   END IF;
   PERFORM studio.studio_validate_text_run_result(run.workflow,run.result,run.snapshot);
   -- Attach the private reference to its original draft. This never copies
   -- source material into editable fields or into general Assistant context.
   INSERT INTO studio.studio_subject_creation_applications(review_id) VALUES(run.id) ON CONFLICT DO NOTHING;
 END IF;
 SELECT EXISTS(SELECT FROM studio.studio_subject_creation_applications WHERE review_id=run.id) INTO applied;
 SELECT left(payload->>'name',160) INTO subject_name FROM studio.studio_knowledge_topics
 WHERE (location_id,id)=(p_location,(run.snapshot->>'subjectId')::uuid);
 RETURN data||jsonb_build_object('id',run.id,'subjectId',run.snapshot->'subjectId','recordId',run.snapshot#>'{ideas,0,id}',
   'subjectName',subject_name,
   'state',CASE WHEN run.result IS NOT NULL THEN 'done' WHEN job.status IN ('failed','dead','cancelled') THEN 'failed' ELSE 'pending' END,
   'result',run.result,'applied',applied);
END $$;

REVOKE ALL ON FUNCTION
 studio.studio_subject_creation_root(text,uuid),studio.studio_subject_creation_item(text,text,text,uuid,uuid,bigint,uuid),
 studio.studio_subject_creation_membership(text,text,text),studio.studio_subject_creation_hydrate(studio.studio_idea_reviews),
 studio.studio_subject_creation_stamp(),studio.studio_subject_creation_complete(),
 studio.studio_subject_creation_research(text,text,text,uuid,text),
 studio.studio_subject_creation_open(text,text,text,uuid,boolean),
 studio.studio_build_selected_text_snapshot(text,jsonb,text,text),studio.studio_build_snapshot_before_subject_creation(text,jsonb,text,text),
 studio.studio_prepare_subject_creation(text,uuid,uuid,text,uuid),
 studio.studio_text_device_command(text,text,text,jsonb,text),studio.studio_text_device_before_subject_creation(text,text,text,jsonb,text),
 studio.studio_pick_text_device(text,text,text,text,jsonb,jsonb,text,uuid),studio.studio_pick_text_device_before_subject_creation(text,text,text,text,jsonb,jsonb,text,uuid),
 studio.studio_validate_text_run_result(text,jsonb,jsonb),studio.studio_validate_text_before_subject_creation(text,jsonb,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;

GRANT EXECUTE ON FUNCTION studio.studio_subject_creation_research(text,text,text,uuid,text),
 studio.studio_subject_creation_open(text,text,text,uuid,boolean),studio.studio_prepare_subject_creation(text,uuid,uuid,text,uuid),
 studio.studio_build_selected_text_snapshot(text,jsonb,text,text),studio.studio_text_device_command(text,text,text,jsonb,text),
 studio.studio_pick_text_device(text,text,text,text,jsonb,jsonb,text,uuid),studio.studio_validate_text_run_result(text,jsonb,jsonb)
 TO service_role;

CREATE FUNCTION studio.studio_enqueue_subject_creation(
 p_location text,p_app text,p_user text,p_record uuid,p_version bigint,p_subject uuid,p_focus text,
 p_request uuid,p_route jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE resolved_version bigint:=p_version; prior studio.studio_idea_reviews; command jsonb;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,false);
 IF p_record IS NULL OR p_version IS NULL OR p_version<0 OR p_request IS NULL
   OR studio.studio_valid_text_route(p_route) IS DISTINCT FROM true OR p_subject IS NULL THEN
   RAISE EXCEPTION 'Invalid subject creation request' USING ERRCODE='22023';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('idea-review:'||p_location,0));
 SELECT * INTO prior FROM studio.studio_idea_reviews WHERE (location_id,request_id)=(p_location,p_request);
 IF p_version=0 THEN
   resolved_version:=1;
 END IF;
 command:=jsonb_build_object('requestId',p_request,'focus',p_focus,'route',p_route,'ideas',jsonb_build_array(
   jsonb_build_object('id',p_record,'version',resolved_version,'subjectCreation',
     jsonb_build_object('subjectId',p_subject,'app',p_app,'actor',p_user))));
 IF prior.id IS NULL AND p_version=0 THEN
   PERFORM studio.studio_save_creation(p_location,p_app,p_user,p_record,0,'Untitled video',
     '{"creation":{"schema":1,"source":null,"brief":"","direction":{"choice":"conversation","publisher":"","viewer":"","goal":"","angle":"","rationale":""},"stages":{},"history":[]},"stage":"idea","title":"Untitled video","approved":false}',
      false,NULL,NULL,NULL,NULL);
 END IF;
 RETURN studio.studio_enqueue_routed_text_run(p_location,p_app,p_user,'script_brief',command);
END $$;

CREATE FUNCTION studio.studio_subject_creation_options(p_location text,p_app text,p_user text,p_record uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE member text; subjects jsonb; recent jsonb;
BEGIN
 member:=studio.studio_subject_creation_membership(p_location,p_app,p_user);
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name) ORDER BY lower(name),id),'[]') INTO subjects FROM (
   SELECT id,left(payload->>'name',160) AS name FROM studio.studio_knowledge_topics t
   WHERE (t.location_id,t.id)=(p_location,t.subject_id) AND t.payload ? 'subject' AND t.merged_into IS NULL
     AND coalesce(t.payload->>'visibility','') NOT IN ('private','restricted')
 ) t;
 SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.applied DESC,r.created_at DESC,r.id),'[]') INTO recent FROM (
   SELECT r.id,r.created_at,a.review_id IS NOT NULL AS applied
   FROM studio.studio_idea_reviews r
   JOIN studio.studio_records d ON (d.location_id,d.id)=(r.location_id,(r.snapshot#>>'{ideas,0,id}')::uuid)
   LEFT JOIN studio.studio_subject_creation_applications a ON r.id=a.review_id
   WHERE (r.location_id,r.actor_app,r.created_by_clerk_user_id)=(p_location,p_app,p_user)
     AND r.prompt_version='studio.subject-creation.v1' AND r.snapshot->>'membershipId'=member
     AND (p_record IS NULL OR d.id=p_record) AND NOT d.archived AND d.deleted_at IS NULL
   ORDER BY (a.review_id IS NOT NULL) DESC,r.created_at DESC,r.id LIMIT 30
 ) r;
 RETURN jsonb_build_object('subjects',subjects,'recent',recent);
END $$;

REVOKE ALL ON FUNCTION studio.studio_enqueue_subject_creation(text,text,text,uuid,bigint,uuid,text,uuid,jsonb),
 studio.studio_subject_creation_options(text,text,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_enqueue_subject_creation(text,text,text,uuid,bigint,uuid,text,uuid,jsonb),
 studio.studio_subject_creation_options(text,text,text,uuid) TO service_role;

CREATE FUNCTION studio.studio_subject_creation_citation(
 p_location text,p_app text,p_user text,p_review uuid,p_statement uuid,p_revision bigint,p_evidence uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE run jsonb:=studio.studio_subject_creation_open(p_location,p_app,p_user,p_review,false);
BEGIN
 IF run->>'state' IS DISTINCT FROM 'done' OR NOT EXISTS (
   SELECT FROM jsonb_array_elements((run#>'{result,opening,facts}')||(run#>'{result,middle,facts}')||(run#>'{result,close,facts}')) f
   CROSS JOIN LATERAL (SELECT (run->'items')->((f.value::text)::int) AS item) selected
   WHERE (item->>'statementId',item->>'revision',item->>'evidenceId')=(p_statement::text,p_revision::text,p_evidence::text)
 ) THEN RETURN NULL; END IF;
 RETURN studio.studio_knowledge_resolve_evidence_for_reader(p_location,p_app,p_user,p_statement,p_revision,p_evidence,true)
   ||jsonb_build_object('historical',false,'headRevision',p_revision);
END $$;

REVOKE ALL ON FUNCTION studio.studio_subject_creation_citation(text,text,text,uuid,uuid,bigint,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_subject_creation_citation(text,text,text,uuid,uuid,bigint,uuid) TO service_role;
