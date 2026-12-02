BEGIN;

CREATE FUNCTION studio.studio_check_knowledge_intake(p_location text,p_subject uuid,p_watch uuid,p_authority text)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF p_authority IS NULL OR NOT p_authority=ANY(studio.studio_knowledge_authorities()) THEN
  RAISE EXCEPTION 'Invalid evidence authority' USING ERRCODE='22023';
 END IF;
 IF NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=p_subject AND subject_id=id) THEN
  RAISE EXCEPTION 'Subject unavailable' USING ERRCODE='P0002';
 END IF;
 IF p_watch IS NOT NULL AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_watches
   WHERE location_id=p_location AND id=p_watch AND subject_id=p_subject AND authority=p_authority AND enabled) THEN
  RAISE EXCEPTION 'Watch unavailable' USING ERRCODE='P0002';
 END IF;
END $$;

-- Latest retry for each planned batch. The same selection rule is used in the review UI.
CREATE FUNCTION studio.studio_curator_outline_batches(p_location text,p_outline uuid)
RETURNS SETOF studio.studio_idea_reviews LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT DISTINCT ON ((r.snapshot->>'startUnit')::integer) r.*
 FROM studio.studio_idea_reviews r
 WHERE r.location_id=p_location AND r.workflow='knowledge_extract' AND r.snapshot->>'mode'='outline' AND r.snapshot->>'inputId'=p_outline::text
 ORDER BY (r.snapshot->>'startUnit')::integer,r.created_at DESC,r.id DESC
$$;

CREATE FUNCTION studio.studio_curator_outline_complete(p_location text,p_outline uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT count(*)=jsonb_array_length(o.plan)
    AND coalesce(bool_and(r.result IS NOT NULL AND r.stale_at_completion IS FALSE),false)
 FROM studio.studio_knowledge_outlines o
 CROSS JOIN LATERAL studio.studio_curator_outline_batches(o.location_id,o.id) r
 WHERE o.location_id=p_location AND o.id=p_outline
 GROUP BY o.plan
$$;

CREATE FUNCTION studio.studio_curator_outline_current(p_location text,p_outline uuid)
RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
DECLARE o studio.studio_knowledge_outlines%rowtype;
BEGIN
 SELECT * INTO o FROM studio.studio_knowledge_outlines WHERE location_id=p_location AND id=p_outline;
 IF NOT FOUND THEN RETURN false; END IF;
 RETURN (studio.studio_outline_input(p_location,o.source_id,NULL,o.input_mode,o.input_id)->>'fingerprint')=o.fingerprint;
EXCEPTION WHEN serialization_failure OR invalid_parameter_value OR invalid_text_representation OR SQLSTATE 'P2010' THEN
 RETURN false;
END $$;

-- An outline can contribute to multiple subjects. Manual intake uses conservative community provenance.
CREATE FUNCTION studio.studio_queue_knowledge_curate(p_location text,p_app text,p_actor text,p_outline uuid,
 p_subject uuid,p_watch uuid,p_authority text,p_apply_now boolean DEFAULT false)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j studio.studio_jobs%rowtype;
 job_key text:='knowledge-curate:'||p_subject::text||':'||p_outline::text||':'||coalesce(p_watch::text,'manual')||':'||p_authority
   ||CASE WHEN p_apply_now THEN ':apply:'||p_actor ELSE '' END;
BEGIN
 IF p_apply_now IS NULL OR (p_apply_now AND (p_watch IS NOT NULL OR p_authority IS DISTINCT FROM 'community')) THEN
  RAISE EXCEPTION 'Apply now is only available for manual intake' USING ERRCODE='22023';
 END IF;
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_actor,p_apply_now);
 PERFORM studio.studio_check_knowledge_intake(p_location,p_subject,p_watch,p_authority);
 IF NOT EXISTS (
   SELECT 1 FROM studio.studio_knowledge_outlines o
   JOIN studio.studio_records r ON r.location_id=o.location_id AND r.id=o.source_id AND NOT r.archived
   WHERE o.location_id=p_location AND o.id=p_outline AND o.actor_app=p_app
 ) OR studio.studio_curator_outline_complete(p_location,p_outline) IS NOT TRUE
   OR studio.studio_curator_outline_current(p_location,p_outline) IS NOT TRUE THEN
  RAISE EXCEPTION 'A current completed extraction review is required' USING ERRCODE='P0002';
 END IF;
 j:=studio.studio_enqueue_job(p_location,'studio.knowledge_curate',jsonb_strip_nulls(jsonb_build_object(
   'app',p_app,'outlineId',p_outline,'subjectId',p_subject,'watchId',p_watch,'authority',p_authority,'applyNow',p_apply_now)),job_key,p_actor,20);
 RETURN j.id;
END $$;

CREATE FUNCTION studio.studio_knowledge_intake_evidence(p_payload jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT CASE
  WHEN jsonb_typeof(p_payload->'transcript')='string' AND p_payload->>'transcript' ~ '[^[:space:]]'
   THEN jsonb_build_array('transcript',p_payload->'transcript',p_payload->'transcriptEvidence',
     p_payload->'transcriptionId',p_payload->'transcriptOrigin')
  WHEN jsonb_typeof(p_payload->'description')='string' AND p_payload->>'description' ~ '[^[:space:]]'
   THEN jsonb_build_array('description',p_payload->'description')
  ELSE '[]'::jsonb END
$$;

CREATE FUNCTION studio.studio_queue_knowledge_intake(p_location text,p_app text,p_actor text,p_source uuid,
 p_subject uuid,p_watch uuid,p_authority text,p_transcription uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r studio.studio_records%rowtype; j studio.studio_jobs%rowtype; evidence_key text;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_actor,false);
 PERFORM studio.studio_check_knowledge_intake(p_location,p_subject,p_watch,p_authority);
 SELECT * INTO r FROM studio.studio_records WHERE location_id=p_location AND id=p_source AND kind='reference' AND NOT archived;
 IF NOT FOUND OR (p_transcription IS NOT NULL AND NOT EXISTS (
   SELECT 1 FROM studio.studio_video_transcriptions WHERE location_id=p_location AND id=p_transcription AND record_id=p_source AND transcript_applied
 )) THEN RAISE EXCEPTION 'Saved source evidence unavailable' USING ERRCODE='P0002'; END IF;
 evidence_key:=encode(sha256(convert_to(jsonb_build_array(r.source_url,studio.studio_knowledge_intake_evidence(r.payload))::text,'UTF8')),'hex');
 j:=studio.studio_enqueue_job(p_location,'studio.import_knowledge',jsonb_strip_nulls(jsonb_build_object(
    'app',p_app,'recordId',p_source,'sourceUrl',r.source_url,'subjectId',p_subject,'watchId',p_watch,
    'authority',p_authority,'evidenceKey',evidence_key)),
    'knowledge-intake:'||encode(sha256(convert_to(jsonb_build_array(p_source,p_subject,p_watch,p_authority,evidence_key)::text,'UTF8')),'hex'),
    p_actor,20);
 RETURN j.id;
END $$;

-- Preserve the existing import path. Subject imports carry provenance in the outline's existing request document.
ALTER FUNCTION studio.studio_start_import_knowledge(uuid,text,uuid) RENAME TO studio_start_import_knowledge_before_curator;
CREATE FUNCTION studio.studio_start_import_knowledge(p_job_id uuid,p_worker_id text,p_lease_token uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j studio.studio_jobs%rowtype; r studio.studio_records%rowtype; input_name text; existing uuid; input jsonb;
 subject uuid; watch uuid; authority text; app text; actor text;
BEGIN
 SELECT * INTO j FROM studio.studio_jobs WHERE id=p_job_id AND kind='studio.import_knowledge' AND execution_target='hosted'
  AND status='running' AND lease_owner=p_worker_id AND lease_token=p_lease_token AND lease_expires_at>clock_timestamp() FOR UPDATE;
 IF NOT FOUND THEN RETURN '{"state":"lease_lost"}'; END IF;
 IF NOT j.payload ? 'subjectId' THEN
  RETURN studio.studio_start_import_knowledge_before_curator(p_job_id,p_worker_id,p_lease_token);
 END IF;
 subject:=(j.payload->>'subjectId')::uuid; watch:=(j.payload->>'watchId')::uuid; authority:=j.payload->>'authority';
 app:=j.payload->>'app'; actor:=j.created_by_clerk_user_id;
 PERFORM studio.studio_lock_knowledge_actor(j.location_id,app,actor,false);
 PERFORM studio.studio_check_knowledge_intake(j.location_id,subject,watch,authority);
 PERFORM pg_advisory_xact_lock(hashtextextended('idea-review:'||j.location_id,0));
 SELECT * INTO r FROM studio.studio_records WHERE location_id=j.location_id AND id=(j.payload->>'recordId')::uuid
   AND kind='reference' AND NOT archived
   AND encode(sha256(convert_to(jsonb_build_array(source_url,studio.studio_knowledge_intake_evidence(payload))::text,'UTF8')),'hex')=j.payload->>'evidenceKey'
   AND source_url IS NOT DISTINCT FROM (j.payload->>'sourceUrl') FOR SHARE;
 IF NOT FOUND THEN RETURN '{"state":"source_changed"}'; END IF;
 SELECT id INTO existing FROM studio.studio_knowledge_outlines WHERE location_id=j.location_id AND request_id=j.id;
 IF FOUND THEN RETURN jsonb_build_object('state','started','outlineId',existing); END IF;
 input_name:=studio.studio_knowledge_intake_evidence(r.payload)->>0;
 IF input_name IS NULL THEN RETURN '{"state":"no_evidence"}'; END IF;
 input:=studio.studio_outline_input(j.location_id,r.id,r.version,'record_text',input_name);
 SELECT o.id INTO existing FROM studio.studio_knowledge_outlines o
  WHERE o.location_id=j.location_id AND o.source_id=r.id AND o.actor_app=app
   AND o.input_mode='record_text' AND o.input_id=input_name AND o.fingerprint=input->>'fingerprint'
   AND studio.studio_curator_outline_complete(o.location_id,o.id)
  ORDER BY o.created_at DESC,o.id LIMIT 1;
 IF FOUND THEN
  PERFORM studio.studio_queue_knowledge_curate(j.location_id,app,actor,existing,subject,watch,authority);
  RETURN jsonb_build_object('state','started','outlineId',existing);
 END IF;
 RETURN '{"state":"started"}'::jsonb||studio.studio_enqueue_knowledge_outline(j.location_id,app,actor,
   jsonb_strip_nulls(jsonb_build_object('requestId',j.id,'sourceId',r.id,'expectedVersion',r.version,'mode','record_text','inputId',input_name,
     'curationVersion',1,'provider','subscription','confirmSubscription',true,'confirmPaid',false,
     'subjectId',subject,'watchId',watch,'authority',authority)));
END $$;

CREATE FUNCTION studio.studio_validate_outline_knowledge_intake() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM studio.studio_check_knowledge_intake(NEW.location_id,(NEW.request->>'subjectId')::uuid,
   (NEW.request->>'watchId')::uuid,NEW.request->>'authority');
 RETURN NEW;
END $$;
CREATE TRIGGER studio_validate_outline_knowledge_intake BEFORE INSERT ON studio.studio_knowledge_outlines
 FOR EACH ROW WHEN (NEW.request ? 'subjectId') EXECUTE FUNCTION studio.studio_validate_outline_knowledge_intake();

-- The two completion transports both commit the same review row. Serialize only associated outlines
-- so concurrent last batches can see each other's committed results before deciding whether to enqueue.
CREATE FUNCTION studio.studio_curator_on_review_result() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE o studio.studio_knowledge_outlines%rowtype;
BEGIN
 IF NEW.snapshot->>'mode'='knowledge_curate' THEN
  PERFORM studio.studio_enqueue_job(NEW.location_id,'studio.knowledge_curate',
   jsonb_build_object('curatorReviewId',NEW.id),'knowledge-curate-save:'||NEW.id::text,NEW.created_by_clerk_user_id,5);
 ELSIF NEW.snapshot->>'mode'='outline' AND NEW.stale_at_completion IS FALSE THEN
  SELECT * INTO o FROM studio.studio_knowledge_outlines WHERE location_id=NEW.location_id AND id=(NEW.snapshot->>'inputId')::uuid
   AND request ? 'subjectId' FOR NO KEY UPDATE;
  IF FOUND AND studio.studio_curator_outline_complete(o.location_id,o.id) THEN
   BEGIN
    PERFORM studio.studio_queue_knowledge_curate(o.location_id,o.actor_app,o.actor_id,o.id,
      (o.request->>'subjectId')::uuid,(o.request->>'watchId')::uuid,o.request->>'authority');
   EXCEPTION WHEN insufficient_privilege OR no_data_found THEN
    -- A revoked member/watch must not prevent the existing extraction result from being saved.
    NULL;
   END;
  END IF;
 END IF;
 RETURN NEW;
END $$;

CREATE TRIGGER studio_curator_on_review_result AFTER UPDATE OF result ON studio.studio_idea_reviews
 FOR EACH ROW WHEN (OLD.result IS NULL AND NEW.result IS NOT NULL AND NEW.workflow='knowledge_extract')
 EXECUTE FUNCTION studio.studio_curator_on_review_result();

CREATE FUNCTION studio.studio_lock_knowledge_curator_job(p_job uuid,p_worker text,p_lease uuid)
RETURNS studio.studio_jobs LANGUAGE plpgsql SET search_path='' AS $$
DECLARE j studio.studio_jobs%rowtype;
BEGIN
 SELECT * INTO j FROM studio.studio_jobs WHERE id=p_job AND kind='studio.knowledge_curate' AND execution_target='hosted'
   AND status='running' AND lease_owner=p_worker AND lease_token=p_lease AND lease_expires_at>clock_timestamp() FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Curator lease unavailable' USING ERRCODE='40001'; END IF;
 RETURN j;
END $$;

-- This snapshot is built only from completed, cited extraction results and Location-scoped candidates.
CREATE FUNCTION studio.studio_prepare_knowledge_curator(p_job uuid,p_worker text,p_lease uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j studio.studio_jobs%rowtype:=studio.studio_lock_knowledge_curator_job(p_job,p_worker,p_lease);
 o studio.studio_knowledge_outlines%rowtype; r studio.studio_idea_reviews%rowtype;
 subject studio.studio_knowledge_topics%rowtype;
 f jsonb; u jsonb; citation jsonb; topics jsonb; candidates jsonb; finding_id text; offset_chars integer;
 findings jsonb:='[]'; finding_ids text[]:='{}'; total_units integer:=0;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(j.location_id,j.payload->>'app',j.created_by_clerk_user_id,false);
 SELECT * INTO o FROM studio.studio_knowledge_outlines WHERE location_id=j.location_id AND id=(j.payload->>'outlineId')::uuid
   AND actor_app=j.payload->>'app';
 SELECT * INTO subject FROM studio.studio_knowledge_topics
   WHERE location_id=j.location_id AND id=(j.payload->>'subjectId')::uuid AND subject_id=id;
 IF o.id IS NULL OR subject.id IS NULL OR studio.studio_curator_outline_complete(j.location_id,o.id) IS NOT TRUE
    OR studio.studio_curator_outline_current(j.location_id,o.id) IS NOT TRUE THEN
  RAISE EXCEPTION 'Completed extraction or subject unavailable' USING ERRCODE='P0002';
 END IF;
 WITH RECURSIVE tree AS (
   SELECT t.id,ARRAY[t.payload->>'name'] AS path FROM studio.studio_knowledge_topics t
    WHERE t.location_id=j.location_id AND t.subject_id=subject.id AND t.parent_id=subject.id
   UNION ALL
   SELECT t.id,tree.path||(t.payload->>'name') FROM studio.studio_knowledge_topics t
    JOIN tree ON t.parent_id=tree.id
    WHERE t.location_id=j.location_id AND t.subject_id=subject.id AND cardinality(tree.path)<4
 )
 SELECT coalesce(jsonb_agg(path),'[]') INTO topics FROM (SELECT path FROM tree ORDER BY cardinality(path),path LIMIT 24) t;
 FOR r IN SELECT * FROM studio.studio_curator_outline_batches(j.location_id,o.id) LOOP
  PERFORM studio.studio_validate_text_run_result(r.workflow,r.result,r.snapshot);
  total_units:=(r.snapshot#>>'{coverage,totalUnits}')::integer;
  FOR f IN SELECT value FROM jsonb_array_elements(r.result->'findings') LOOP
   SELECT value INTO STRICT u FROM jsonb_array_elements(r.snapshot->'units') WHERE value->>'id'=f->>'unitId';
   offset_chars:=strpos(u->>'text',f->>'quote')-1;
   finding_id:=encode(sha256(convert_to(jsonb_build_array(o.source_id,o.input_mode,o.input_id,u->>'id',
     f->>'kind',f->>'statement',f->>'quote')::text,'UTF8')),'hex');
   IF finding_id=ANY(finding_ids) THEN CONTINUE; END IF;
   finding_ids:=array_append(finding_ids,finding_id);
   SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id,'statement',left(c.statement,600),
     'lens',c.lens,'authority',c.authority,'version',c.version) ORDER BY c.score DESC,c.id),'[]') INTO candidates
   FROM studio.studio_knowledge_candidates(j.location_id,j.payload->>'app',j.created_by_clerk_user_id,subject.id,f->>'statement',NULL,4) c;
   citation:=jsonb_build_object('quote',f->>'quote','source_url',o.source_snapshot->'url','origin','hosted_extraction',
     'extraction_id',r.id,'outline_id',o.id,'source_version',o.source_version,'input_mode',o.input_mode,'input_id',o.input_id,
     'unit_id',u->>'id','unit_index',u->'unitIndex','evidence_type',u->>'evidenceType','original_unit_id',u->>'originalUnitId',
     'unit_char_start',offset_chars,'unit_char_end',offset_chars+char_length(f->>'quote'),
     'char_start',(u->>'startChar')::integer+offset_chars,'char_end',(u->>'startChar')::integer+offset_chars+char_length(f->>'quote'),
     'start_sec',u->'startSeconds','end_sec',u->'endSeconds','timing_precision','unit','basis',f#>'{curation,basis}');
   findings:=findings||jsonb_build_array(jsonb_build_object('id',finding_id,'kind',f->>'kind','statement',f->>'statement',
     'suggestedTopic',f->>'suggestedTopic','basis',f#>>'{curation,basis}','citation',citation,'candidates',candidates));
  END LOOP;
 END LOOP;
 RETURN jsonb_build_object('actorId',j.created_by_clerk_user_id,'snapshot',jsonb_build_object('mode','knowledge_curate','outlineId',o.id,'source',o.source_snapshot,'subject',
   jsonb_build_object('id',subject.id,'name',subject.payload->>'name','topics',topics),'totalUnits',total_units,
   'provenance',jsonb_strip_nulls(jsonb_build_object('authority',j.payload->>'authority','watchId',j.payload->>'watchId','applyNow',j.payload->'applyNow')),
   'findings',findings));
END $$;

-- Curator uses the extraction text-run envelope so it inherits the same lease, fallback and spend ledger.
ALTER FUNCTION studio.studio_enqueue_routed_text_run(text,text,text,text,jsonb) RENAME TO studio_enqueue_text_before_curator;
CREATE FUNCTION studio.studio_enqueue_routed_text_run(p_location_id text,p_actor_app text,p_clerk_user_id text,p_workflow text,p_command jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j studio.studio_jobs%rowtype; run_id uuid:=gen_random_uuid(); snap jsonb:=p_command->'snapshot';
 batch_request uuid; prior studio.studio_idea_reviews%rowtype; route jsonb; reason text;
BEGIN
 IF p_workflow IS DISTINCT FROM 'knowledge_curate' THEN
  RETURN studio.studio_enqueue_text_before_curator(p_location_id,p_actor_app,p_clerk_user_id,p_workflow,p_command);
 END IF;
 j:=studio.studio_lock_knowledge_curator_job((p_command->>'jobId')::uuid,p_command->>'workerId',(p_command->>'leaseToken')::uuid);
 IF j.location_id IS DISTINCT FROM p_location_id OR j.created_by_clerk_user_id IS DISTINCT FROM p_clerk_user_id
   OR j.payload->>'app' IS DISTINCT FROM p_actor_app OR j.payload->>'subjectId' IS DISTINCT FROM snap#>>'{subject,id}'
   OR j.payload->>'outlineId' IS DISTINCT FROM snap->>'outlineId' OR snap->>'mode' IS DISTINCT FROM 'knowledge_curate'
   OR snap#>>'{provenance,authority}' IS DISTINCT FROM j.payload->>'authority'
   OR snap#>>'{provenance,watchId}' IS DISTINCT FROM j.payload->>'watchId'
   OR snap#>'{provenance,applyNow}' IS DISTINCT FROM j.payload->'applyNow'
   OR jsonb_typeof(snap->'findings') IS DISTINCT FROM 'array' OR jsonb_array_length(snap->'findings') NOT BETWEEN 1 AND 4
   OR studio.studio_valid_text_route(p_command->'route') IS NOT TRUE THEN
  RAISE EXCEPTION 'Invalid curator batch' USING ERRCODE='22023';
 END IF;
 PERFORM studio.studio_lock_knowledge_actor(p_location_id,p_actor_app,p_clerk_user_id,false);
 PERFORM pg_advisory_xact_lock(hashtextextended('idea-review:'||p_location_id,0));
 batch_request:=md5(j.id::text||':'||(SELECT string_agg(f->>'id',',' ORDER BY n)
     FROM jsonb_array_elements(snap->'findings') WITH ORDINALITY AS x(f,n)))::uuid;
 SELECT * INTO prior FROM studio.studio_idea_reviews WHERE location_id=p_location_id AND studio_idea_reviews.request_id=batch_request;
 IF FOUND THEN RETURN jsonb_build_object('reviewId',prior.id,'jobId',prior.job_id); END IF;
 j:=studio.studio_enqueue_job(p_location_id,'studio.knowledge_extract',jsonb_build_object('reviewId',run_id),
   'text-run:'||batch_request::text,p_clerk_user_id,5);
 INSERT INTO studio.studio_idea_reviews(id,location_id,request_id,created_by_clerk_user_id,actor_app,request,snapshot,job_id,workflow,prompt_version)
  VALUES(run_id,p_location_id,batch_request,p_clerk_user_id,p_actor_app,'{}',snap,j.id,'knowledge_extract','studio.knowledge-curate.v1');
 route:=p_command->'route';
 SELECT s->>'reason' INTO reason FROM jsonb_array_elements(coalesce(route->'skipped','[]')) s
  WHERE s->>'kind'=route#>>'{requested,kind}' LIMIT 1;
 route:=studio.studio_admit_text_route(p_location_id,p_actor_app,p_clerk_user_id,run_id,'{}',route,reason);
 IF route ? 'rejected' THEN RAISE EXCEPTION 'No ready Curator route' USING ERRCODE='P2020'; END IF;
 RETURN jsonb_build_object('reviewId',run_id,'jobId',j.id);
END $$;

CREATE OR REPLACE FUNCTION studio.studio_pick_text_device(p_location text,p_app text,p_user text,p_workflow text,p_command jsonb,p_snapshot jsonb,p_provider text,p_device uuid)
RETURNS studio.studio_devices LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 select * from studio.studio_devices where location_id=p_location and app=p_app and created_by=p_user and (p_device is null or id=p_device)
  and revoked_at is null and not paused and processing_enabled and 'studio.text_run'=any(allowed_kinds)
  and seen_at<=clock_timestamp() and seen_at>clock_timestamp()-interval '90 seconds' and coalesce(report->>'draining','false')='false'
  and report->'handlers' ? 'studio.text_run'
  and (p_snapshot->>'mode' is distinct from 'knowledge_curate' or report->>'knowledgeCuratorVersion'='1')
  and (p_workflow<>'knowledge_extract' or p_command->>'mode' is distinct from 'outline' or report->>'knowledgeOutlineVersion'='2')
  and (p_snapshot->>'curationVersion' is distinct from '1' or report->>'knowledgeCurationVersion'='1')
  and (p_workflow<>'knowledge_extract' or p_command->>'mode' is distinct from 'script_template' or report->>'videoTemplateVersion'='1')
  and (p_workflow<>'knowledge_extract' or p_command->>'mode' is distinct from 'source_assist' or report->>'sourceAssistVersion'='1')
  and (p_snapshot->>'mode' is distinct from 'staged_creation' or report->>'stagedCreationVersion'='1')
  -- A v2 round (its snapshot carries scriptLimits) needs a companion reporting studioAgentVersion 2. A round stored under the v1
  -- contract (no scriptLimits) runs on a companion reporting 1 or 2, each executing it with the v1 prompt and validator it was stamped with.
  -- Contract 3 (creative-priority prompt) needs a companion reporting 3; v2 rounds (scriptLimits only) run on 2 or 3; v1 rounds on 1, 2 or 3.
  -- Every companion runs a round with the exact prompt and validator it was stamped with.
  and (p_snapshot->>'mode' is distinct from 'studio_agent' or case
    when p_snapshot->>'contract'='4' then report->>'studioAgentVersion'='4'
    when p_snapshot->>'contract'='3' then report->>'studioAgentVersion' in ('3','4')
    when p_snapshot ? 'scriptLimits' then report->>'studioAgentVersion' in ('2','3','4')
    else report->>'studioAgentVersion' in ('1','2','3','4') end)
  and (p_snapshot->>'selectedOutline' is null or report->>'knowledgeCurationVersion'='1')
  and desired_config#>>'{features,text}'='true' and config_version=applied_config_version and config_status='applied'
  and (desired_config->>'textProvider'=p_provider or report->>'textRouteVersion'='1')
  and report#>>ARRAY[p_provider,'ready']='true' and report#>>ARRAY[p_provider,'authenticated']='true'
  and report#>>ARRAY[p_provider,'loginMethod']=case p_provider when 'codex' then 'chatgpt' else 'claudeai' end
  and report#>>ARRAY['capacity',p_provider]='true'
  and coalesce(report->'processingBlocked','[]'::jsonb)='[]'::jsonb
  order by seen_at desc limit 1 for update;
$$;

CREATE FUNCTION studio.studio_admit_knowledge_curator_batches(p_job uuid,p_worker text,p_lease uuid,p_batches jsonb,p_route jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j studio.studio_jobs%rowtype:=studio.studio_lock_knowledge_curator_job(p_job,p_worker,p_lease);
 batch jsonb;
BEGIN
 IF j.payload ? 'admittedBatches' THEN RETURN (j.payload->>'admittedBatches')::integer; END IF;
 IF jsonb_typeof(p_batches) IS DISTINCT FROM 'array' OR jsonb_array_length(p_batches)>480 THEN
  RAISE EXCEPTION 'Invalid curator batch count' USING ERRCODE='22023';
 END IF;
 IF studio.studio_curator_outline_current(j.location_id,(j.payload->>'outlineId')::uuid) IS NOT TRUE THEN
  RAISE EXCEPTION 'Extraction source changed' USING ERRCODE='P0002';
 END IF;
 FOR batch IN SELECT value FROM jsonb_array_elements(p_batches) LOOP
  PERFORM studio.studio_enqueue_routed_text_run(j.location_id,j.payload->>'app',j.created_by_clerk_user_id,'knowledge_curate',
   jsonb_build_object('jobId',p_job,'workerId',p_worker,'leaseToken',p_lease,'snapshot',batch,'route',p_route));
 END LOOP;
 UPDATE studio.studio_jobs SET payload=payload||jsonb_build_object('admittedBatches',jsonb_array_length(p_batches)) WHERE id=j.id;
 RETURN jsonb_array_length(p_batches);
END $$;

ALTER FUNCTION studio.studio_knowledge_snapshot_current(text,jsonb) RENAME TO studio_knowledge_current_before_curator;
CREATE FUNCTION studio.studio_knowledge_snapshot_current(p_location_id text,p_snapshot jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_snapshot->>'mode' IS DISTINCT FROM 'knowledge_curate' THEN
  RETURN studio.studio_knowledge_current_before_curator(p_location_id,p_snapshot);
 END IF;
 RETURN studio.studio_curator_outline_current(p_location_id,(p_snapshot->>'outlineId')::uuid);
END $$;

-- The companion validates before returning. The server independently validates before either transport commits.
ALTER FUNCTION studio.studio_validate_text_run_result(text,jsonb,jsonb) RENAME TO studio_validate_text_before_curator;
CREATE FUNCTION studio.studio_validate_text_run_result(p_workflow text,p_result jsonb,snapshot jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d jsonb; f jsonb; action text; target text;
BEGIN
 IF p_workflow IS DISTINCT FROM 'knowledge_extract' OR snapshot->>'mode' IS DISTINCT FROM 'knowledge_curate' THEN
  PERFORM studio.studio_validate_text_before_curator(p_workflow,p_result,snapshot);
  RETURN;
 END IF;
 IF jsonb_typeof(p_result) IS DISTINCT FROM 'object' OR p_result-'decisions'<>'{}'
  OR jsonb_typeof(p_result->'decisions') IS DISTINCT FROM 'array'
  OR jsonb_array_length(p_result->'decisions') IS DISTINCT FROM jsonb_array_length(snapshot->'findings')
  OR (SELECT count(DISTINCT value->>'finding_id') FROM jsonb_array_elements(p_result->'decisions'))
      <>jsonb_array_length(snapshot->'findings') OR octet_length(p_result::text)>23000 THEN
  RAISE EXCEPTION 'Curator must decide once per finding' USING ERRCODE='22023';
 END IF;
 FOR d IN SELECT value FROM jsonb_array_elements(p_result->'decisions') LOOP
  IF jsonb_typeof(d) IS DISTINCT FROM 'object'
   OR d-ARRAY['finding_id','action','candidate_id','topic_path','lens','entities','reasoning']<>'{}'
   OR NOT d ?& ARRAY['finding_id','action','candidate_id','topic_path','lens','entities','reasoning']
   OR jsonb_typeof(d->'finding_id') IS DISTINCT FROM 'string' OR jsonb_typeof(d->'action') IS DISTINCT FROM 'string'
   OR coalesce(d->>'action','') NOT IN ('add','corroborate','revise','contradict','ignore')
   OR NOT coalesce(d->>'lens','')=ANY(studio.studio_knowledge_lenses())
   OR jsonb_typeof(d->'reasoning') IS DISTINCT FROM 'string' OR char_length(btrim(d->>'reasoning')) NOT BETWEEN 1 AND 500
   OR d->>'reasoning' !~ '[^[:space:]]'
   OR jsonb_typeof(d->'topic_path') IS DISTINCT FROM 'array' OR jsonb_array_length(d->'topic_path')>4
   OR jsonb_typeof(d->'entities') IS DISTINCT FROM 'array' OR jsonb_array_length(d->'entities')>8 THEN
   RAISE EXCEPTION 'Invalid curator decision' USING ERRCODE='22023';
  END IF;
  SELECT value INTO f FROM jsonb_array_elements(snapshot->'findings') WHERE value->>'id'=d->>'finding_id';
  action:=d->>'action'; target:=d->>'candidate_id';
  IF f IS NULL OR (action IN ('add','ignore') AND d->'candidate_id'<>'null'::jsonb) OR
   (action IN ('corroborate','revise','contradict') AND (jsonb_typeof(d->'candidate_id') IS DISTINCT FROM 'string'
    OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(f->'candidates') c WHERE c->>'id'=target))) THEN
   RAISE EXCEPTION 'Unknown curator finding or candidate' USING ERRCODE='22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(d->'topic_path') t
    WHERE jsonb_typeof(t)<>'string' OR char_length(t#>>'{}') NOT BETWEEN 1 AND 120
      OR t#>>'{}' !~ '^[^[:space:]].*[^[:space:]]$|^[^[:space:]]$' OR t#>>'{}' ~ '[[:cntrl:]]')
   OR EXISTS (SELECT 1 FROM jsonb_array_elements(d->'entities') e
    WHERE jsonb_typeof(e)<>'object' OR e-ARRAY['kind','name','role']<>'{}'
     OR coalesce(e->>'kind','') NOT IN ('creator','company','product','offer','person')
     OR coalesce(e->>'role','') NOT IN ('about','by','competitor_of') OR jsonb_typeof(e->'name') IS DISTINCT FROM 'string'
     OR char_length(e->>'name') NOT BETWEEN 1 AND 120 OR e->>'name' !~ '^[^[:space:]].*[^[:space:]]$|^[^[:space:]]$'
     OR e->>'name' ~ '[[:cntrl:]]') THEN
   RAISE EXCEPTION 'Invalid curator topic or entity' USING ERRCODE='22023';
  END IF;
 END LOOP;
END $$;

CREATE FUNCTION studio.studio_save_knowledge_curator(p_job uuid,p_worker text,p_lease uuid,p_auto_findings text[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j studio.studio_jobs%rowtype:=studio.studio_lock_knowledge_curator_job(p_job,p_worker,p_lease);
 r studio.studio_idea_reviews%rowtype; snap jsonb; d jsonb; f jsonb; c jsonb;
 subject uuid; source uuid; u uuid; evidence jsonb; authority text; finding_key text;
 inserted integer:=0; applied integer:=0; owner_applied integer:=0;
 apply_now boolean;
BEGIN
 SELECT * INTO r FROM studio.studio_idea_reviews WHERE location_id=j.location_id AND id=(j.payload->>'curatorReviewId')::uuid
   AND prompt_version='studio.knowledge-curate.v1' AND result IS NOT NULL AND created_by_clerk_user_id=j.created_by_clerk_user_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Curator result unavailable' USING ERRCODE='P0002'; END IF;
 PERFORM studio.studio_lock_knowledge_actor(r.location_id,r.actor_app,r.created_by_clerk_user_id,false);
 PERFORM studio.studio_validate_text_run_result(r.workflow,r.result,r.snapshot);
 snap:=r.snapshot; subject:=(snap#>>'{subject,id}')::uuid; source:=(snap#>>'{source,id}')::uuid;
 authority:=snap#>>'{provenance,authority}';
 apply_now:=snap#>'{provenance,applyNow}' = 'true'::jsonb;
 IF r.stale_at_completion IS DISTINCT FROM false OR studio.studio_knowledge_snapshot_current(r.location_id,snap) IS NOT TRUE THEN
  RETURN '{"stale":true}';
 END IF;
 -- Use the same lock order as Phase 1 application. Inserts and policy application commit together.
 PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||r.location_id,0));
 FOR d IN SELECT value FROM jsonb_array_elements(r.result->'decisions') WHERE value->>'action'<>'ignore' LOOP
  SELECT value INTO STRICT f FROM jsonb_array_elements(snap->'findings') WHERE value->>'id'=d->>'finding_id';
  SELECT value INTO c FROM jsonb_array_elements(f->'candidates') WHERE value->>'id'=d->>'candidate_id';
  finding_key:='curate:'||subject::text||':'||(f->>'id');
  evidence:=jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('authority',authority,
    'watchId',snap#>'{provenance,watchId}','sourceId',source))||jsonb_build_object('citation',f->'citation'));
  INSERT INTO studio.studio_knowledge_sources(location_id,id,payload,total_units,covered_units)
   VALUES(r.location_id,source,jsonb_build_object('id',source,'title',snap#>'{source,title}','url',snap#>'{source,url}',
     'origin','hosted_extraction','coverage_origin','extraction_ranges','created_at',clock_timestamp()),(snap->>'totalUnits')::integer,0)
   ON CONFLICT(location_id,id) DO NOTHING;
  INSERT INTO studio.studio_knowledge_updates(location_id,subject_id,action,target_insight_id,target_version,
    proposed_statement,proposed_kind,proposed_lens,proposed_topic_path,proposed_entities,evidence_refs,reasoning,authority,
    produced_by_job_id,model,idempotency_key)
   VALUES(r.location_id,subject,d->>'action',(c->>'id')::uuid,(c->>'version')::bigint,
    f->>'statement',f->>'kind',d->>'lens',d->'topic_path',d->'entities',evidence,btrim(d->>'reasoning'),authority,r.job_id,r.model,finding_key)
   ON CONFLICT(location_id,idempotency_key) DO NOTHING RETURNING id INTO u;
  IF u IS NOT NULL THEN
   inserted:=inserted+1;
  ELSIF apply_now AND d->>'action'<>'contradict' THEN
   SELECT id INTO u FROM studio.studio_knowledge_updates WHERE location_id=r.location_id AND idempotency_key=finding_key
     AND status='proposed' AND action=d->>'action' AND target_insight_id IS NOT DISTINCT FROM (c->>'id')::uuid;
  END IF;
  IF u IS NULL OR d->>'action'='contradict' THEN CONTINUE; END IF;
  IF apply_now THEN
   BEGIN
    PERFORM studio.studio_apply_knowledge_update(r.location_id,r.actor_app,r.created_by_clerk_user_id,u,u,'owner','{}');
    owner_applied:=owner_applied+1;
   EXCEPTION WHEN serialization_failure OR insufficient_privilege THEN NULL;
   END;
  ELSIF (f->>'id')=ANY(p_auto_findings) THEN
   BEGIN
    PERFORM studio.studio_apply_knowledge_update(r.location_id,r.actor_app,r.created_by_clerk_user_id,u,u,'auto','{}');
    applied:=applied+1;
   EXCEPTION WHEN serialization_failure OR insufficient_privilege THEN
    -- The pinned candidate version or watch trust changed. Keep the proposal for review.
    NULL;
   END;
  END IF;
 END LOOP;
 RETURN jsonb_build_object('inserted',inserted,'autoApplied',applied)
   ||CASE WHEN apply_now THEN jsonb_build_object('ownerApplied',owner_applied) ELSE '{}'::jsonb END;
END $$;

-- Attached after the discovery enqueue commits, so a completing Mac and the discovery worker
-- take the same transcription job lock before reading or writing its intake association.
CREATE FUNCTION studio.studio_attach_youtube_knowledge_intake(p_location text,p_run uuid,p_job uuid,p_worker text,p_lease uuid,p_videos jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE run studio.studio_youtube_schedule_runs%rowtype; g studio.platform_youtube_schedule_authorizations%rowtype;
 watch studio.studio_knowledge_watches%rowtype; t studio.studio_video_transcriptions%rowtype;
 v jsonb; j studio.studio_jobs%rowtype; source_record_id uuid; matches jsonb;
BEGIN
 run:=studio.studio_lock_youtube_run(p_location,p_run,p_job,p_worker,p_lease);
 g:=studio.studio_lock_youtube_source(p_location,p_run);
 IF g.source_mode IS DISTINCT FROM 'approved_channel' OR run.result IS NULL THEN RETURN; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('watchId',w.id,'subjectId',w.subject_id,'authority',w.authority,'app',g.app,'actor',g.clerk_user_id) ORDER BY w.id),'[]')
 INTO matches FROM studio.studio_knowledge_watches w
 WHERE w.location_id=p_location AND w.source_type='youtube_channel' AND w.enabled
   AND w.target->>'channelId'=g.channel_id;
 IF matches='[]' THEN RETURN; END IF;
 FOR v IN SELECT value FROM jsonb_array_elements(p_videos) LIMIT 10 LOOP
  source_record_id:=(v->>'recordId')::uuid;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(run.result->'links') x
    WHERE x->>'recordId'=source_record_id::text AND x->>'videoId'=v->>'videoId') THEN CONTINUE; END IF;
  SELECT * INTO t FROM studio.studio_video_transcriptions x WHERE x.location_id=p_location AND x.record_id=source_record_id
   AND x.id=(v->>'transcriptionId')::uuid;
  IF t.job_id IS NOT NULL THEN
   SELECT * INTO j FROM studio.studio_jobs WHERE location_id=p_location AND id=t.job_id FOR UPDATE;
   SELECT * INTO t FROM studio.studio_video_transcriptions WHERE location_id=p_location AND id=t.id;
   IF NOT t.transcript_applied THEN
    UPDATE studio.studio_jobs SET payload=payload||jsonb_build_object('knowledgeIntake',
      (SELECT jsonb_agg(DISTINCT x) FROM jsonb_array_elements(coalesce(j.payload->'knowledgeIntake','[]')||matches) x)) WHERE id=j.id;
    CONTINUE;
   END IF;
  END IF;
  IF t.transcript_applied OR (v->>'status'='skipped_existing' AND EXISTS (
    SELECT 1 FROM studio.studio_records r WHERE r.location_id=p_location AND r.id=source_record_id AND NOT r.archived
      AND r.payload->>'transcript' ~ '[^[:space:]]'
  )) THEN
   FOR watch IN SELECT * FROM studio.studio_knowledge_watches w WHERE w.location_id=p_location
     AND EXISTS (SELECT 1 FROM jsonb_array_elements(matches) m WHERE (m->>'watchId')::uuid=w.id)
   LOOP
    PERFORM studio.studio_queue_knowledge_intake(p_location,g.app,g.clerk_user_id,source_record_id,watch.subject_id,watch.id,watch.authority);
   END LOOP;
  END IF;
 END LOOP;
END $$;

CREATE INDEX studio_youtube_knowledge_intake_source ON studio.studio_jobs(location_id,(payload->>'recordId'))
 WHERE kind='studio.video_transcribe' AND payload ? 'knowledgeIntake';

CREATE FUNCTION studio.studio_intake_youtube_transcript() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE p jsonb;
BEGIN
 -- A user-confirmed suggestion may finish through a second transcription job for the same record.
 FOR p IN SELECT DISTINCT x FROM studio.studio_jobs j CROSS JOIN LATERAL jsonb_array_elements(j.payload->'knowledgeIntake') x
   WHERE j.location_id=NEW.location_id AND j.kind='studio.video_transcribe' AND j.payload ? 'knowledgeIntake'
     AND j.payload->>'recordId'=NEW.record_id::text
 LOOP
  BEGIN
   PERFORM studio.studio_queue_knowledge_intake(NEW.location_id,p->>'app',p->>'actor',
    NEW.record_id,(p->>'subjectId')::uuid,(p->>'watchId')::uuid,p->>'authority',NEW.id);
  EXCEPTION WHEN insufficient_privilege OR no_data_found THEN NULL;
  END;
 END LOOP;
 RETURN NEW;
END $$;
CREATE TRIGGER studio_intake_youtube_transcript AFTER UPDATE OF transcript_applied ON studio.studio_video_transcriptions
 FOR EACH ROW WHEN (NOT OLD.transcript_applied AND NEW.transcript_applied)
 EXECUTE FUNCTION studio.studio_intake_youtube_transcript();

REVOKE ALL ON FUNCTION
 studio.studio_start_import_knowledge_before_curator(uuid,text,uuid),
 studio.studio_enqueue_text_before_curator(text,text,text,text,jsonb),
 studio.studio_knowledge_current_before_curator(text,jsonb),
 studio.studio_validate_text_before_curator(text,jsonb,jsonb)
 FROM PUBLIC,service_role;

REVOKE ALL ON FUNCTION
 studio.studio_check_knowledge_intake(text,uuid,uuid,text),
 studio.studio_curator_outline_batches(text,uuid),
 studio.studio_curator_outline_complete(text,uuid),
 studio.studio_curator_outline_current(text,uuid),
 studio.studio_knowledge_intake_evidence(jsonb),
 studio.studio_queue_knowledge_curate(text,text,text,uuid,uuid,uuid,text,boolean),
 studio.studio_queue_knowledge_intake(text,text,text,uuid,uuid,uuid,text,uuid),
 studio.studio_start_import_knowledge(uuid,text,uuid),
 studio.studio_validate_outline_knowledge_intake(),
 studio.studio_curator_on_review_result(),
 studio.studio_lock_knowledge_curator_job(uuid,text,uuid),
 studio.studio_prepare_knowledge_curator(uuid,text,uuid),
 studio.studio_enqueue_routed_text_run(text,text,text,text,jsonb),
 studio.studio_admit_knowledge_curator_batches(uuid,text,uuid,jsonb,jsonb),
 studio.studio_knowledge_snapshot_current(text,jsonb),
 studio.studio_validate_text_run_result(text,jsonb,jsonb),
 studio.studio_save_knowledge_curator(uuid,text,uuid,text[]),
 studio.studio_attach_youtube_knowledge_intake(text,uuid,uuid,text,uuid,jsonb),
 studio.studio_intake_youtube_transcript()
 FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
 studio.studio_queue_knowledge_curate(text,text,text,uuid,uuid,uuid,text,boolean),
 studio.studio_queue_knowledge_intake(text,text,text,uuid,uuid,uuid,text,uuid),
 studio.studio_start_import_knowledge(uuid,text,uuid),
 studio.studio_prepare_knowledge_curator(uuid,text,uuid),
 studio.studio_enqueue_routed_text_run(text,text,text,text,jsonb),
 studio.studio_admit_knowledge_curator_batches(uuid,text,uuid,jsonb,jsonb),
 studio.studio_save_knowledge_curator(uuid,text,uuid,text[]),
 studio.studio_attach_youtube_knowledge_intake(text,uuid,uuid,text,uuid,jsonb)
 TO service_role;

COMMIT;
