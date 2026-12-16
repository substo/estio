-- Status and the reduction cursor are private to the source outline. Stage jobs use
-- the existing subscription lease, failure, and accounting path.
ALTER TABLE studio.studio_knowledge_outlines ADD COLUMN video_synthesis jsonb;
ALTER TABLE studio.studio_idea_reviews DROP CONSTRAINT studio_idea_reviews_workflow_check,
  ADD CONSTRAINT studio_idea_reviews_workflow_check
    CHECK (workflow IN ('idea_review','script_brief','knowledge_extract','brand_profile','video_synthesis'));

CREATE FUNCTION studio.studio_video_synthesis_stamp(o studio.studio_knowledge_outlines,v jsonb) RETURNS text
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT encode(sha256(convert_to(jsonb_build_array(o.fingerprint,(
    SELECT jsonb_agg(jsonb_build_array(b->'reviewId',b->'result') ORDER BY n)
    FROM jsonb_array_elements(v->'batches') WITH ORDINALITY AS x(b,n)
  ))::text,'UTF8')),'hex')
  WHERE v->>'stale'='false'
    AND jsonb_array_length(o.plan)>0
    AND jsonb_array_length(v->'batches')=jsonb_array_length(o.plan)
    AND NOT EXISTS (
      SELECT FROM jsonb_array_elements(v->'batches') WITH ORDINALITY AS x(b,n)
      WHERE b->>'status' IS DISTINCT FROM 'succeeded' OR b->>'stale' IS DISTINCT FROM 'false'
        OR jsonb_typeof(b#>'{result,findings}') IS DISTINCT FROM 'array'
        OR b#>'{snapshot,startUnit}' IS DISTINCT FROM o.plan->(n::integer-1)->'start'
        OR b#>'{snapshot,unitCount}' IS DISTINCT FROM o.plan->(n::integer-1)->'count'
    )
    AND EXISTS (
      SELECT FROM studio.studio_records r WHERE (r.location_id,r.id)=(o.location_id,o.source_id)
        AND r.kind='reference' AND r.deleted_at IS NULL AND studio.studio_knowledge_is_library_video(r)
    )
    AND o.id=(SELECT x.id FROM studio.studio_knowledge_outlines x
      WHERE (x.location_id,x.actor_app,x.source_id)=(o.location_id,o.actor_app,o.source_id)
      ORDER BY x.created_at DESC,x.id LIMIT 1)
$$;

CREATE FUNCTION studio.studio_video_synthesis_groups(v jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE batch jsonb; f jsonb; n integer; u jsonb; span jsonb; point jsonb;
  groups jsonb:='[]'; points jsonb:='[]'; bytes integer:=0; size integer;
BEGIN
  FOR batch IN SELECT value FROM jsonb_array_elements(v->'batches') LOOP
    FOR f,n IN SELECT value,ordinality::integer FROM jsonb_array_elements(batch#>'{result,findings}') WITH ORDINALITY LOOP
      IF n>10 OR coalesce(jsonb_array_length(f->'topicPath'),0)=0 THEN CONTINUE; END IF;
      SELECT value INTO u FROM jsonb_array_elements(batch#>'{snapshot,units}') WHERE value->>'id'=f->>'unitId';
      IF u IS NULL THEN CONTINUE; END IF;
      BEGIN
        span:=studio.studio_outline_evidence_span(
          jsonb_build_object('evidenceRole','proof')||f,batch#>'{snapshot,units}');
      EXCEPTION WHEN invalid_parameter_value THEN CONTINUE;
      END;
      point:=jsonb_build_object('ref','finding:'||(batch->>'reviewId')||':'||(n-1),
        'statement',f->>'statement','quote',coalesce(span->>'quote',f->>'quote'),'type',u->>'evidenceType',
        'start',u->'startSeconds','end',coalesce(span->'end_sec',u->'endSeconds'),
        'kind',f->>'kind','basis',f#>>'{curation,basis}');
      size:=octet_length(point::text)+2;
      IF bytes+size>20000 AND bytes>0 THEN
        groups:=groups||jsonb_build_array(points);
        points:='[]';
        bytes:=0;
      END IF;
      points:=points||jsonb_build_array(point);
      bytes:=bytes+size;
    END LOOP;
  END LOOP;
  IF bytes>0 THEN groups:=groups||jsonb_build_array(points); END IF;
  RETURN groups;
END $$;

-- Existing text admission handles app, membership, config, authentication, capacity,
-- provider attribution and pre-generation switching. Require the new capability too.
ALTER FUNCTION studio.studio_pick_text_device(text,text,text,text,jsonb,jsonb,text,uuid)
  RENAME TO studio_pick_text_device_before_video_synthesis;
CREATE FUNCTION studio.studio_pick_text_device(
  p_location text,p_app text,p_user text,p_workflow text,p_command jsonb,p_snapshot jsonb,p_provider text,p_device uuid
) RETURNS studio.studio_devices
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  SELECT d.* FROM studio.studio_pick_text_device_before_video_synthesis(
    p_location,p_app,p_user,p_workflow,p_command,p_snapshot,p_provider,p_device) d
  WHERE p_workflow<>'video_synthesis' OR (d.report->>'videoSynthesisVersion'='1' AND d.report->>'textRouteVersion'='1')
$$;

CREATE FUNCTION studio.studio_video_synthesis_route(o studio.studio_knowledge_outlines, actor text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
  WITH steps AS (
    SELECT DISTINCT ON (s.step->>'kind') s.step
    FROM studio.studio_devices d
    CROSS JOIN LATERAL jsonb_array_elements(studio.studio_device_local_ai_route(d,'summaries')->'candidates') AS s(step)
    WHERE (d.location_id,d.app,d.created_by)=(o.location_id,o.actor_app,actor)
      AND d.revoked_at IS NULL AND NOT d.paused AND d.processing_enabled AND 'studio.text_run'=ANY(d.allowed_kinds)
      AND d.desired_config#>>'{features,text}'='true' AND d.config_version=d.applied_config_version AND d.config_status='applied'
      AND d.seen_at BETWEEN statement_timestamp()-interval '90 seconds' AND statement_timestamp()
      AND coalesce(d.report->>'draining','false')='false' AND coalesce(d.report->'processingBlocked','[]')='[]'
      AND d.report->'handlers' ? 'studio.text_run'
      AND d.report->>'videoSynthesisVersion'='1' AND d.report->>'textRouteVersion'='1'
      AND d.report#>>ARRAY[substring(s.step->>'kind' from 8),'ready']='true'
      AND d.report#>>ARRAY[substring(s.step->>'kind' from 8),'authenticated']='true'
      AND d.report#>>ARRAY[substring(s.step->>'kind' from 8),'loginMethod']=
        CASE s.step->>'kind' WHEN 'device_codex' THEN 'chatgpt' ELSE 'claudeai' END
      AND d.report#>>ARRAY['capacity',substring(s.step->>'kind' from 8)]='true'
    ORDER BY s.step->>'kind',d.seen_at DESC,d.id
  ), ordered AS (
    SELECT jsonb_agg(step ORDER BY array_position(studio.studio_location_ai_chain(o.location_id),step->>'kind')) AS candidates
    FROM steps
  )
  SELECT jsonb_build_object('requested',(candidates->0)-'deviceId','candidates',candidates) FROM ordered
  WHERE candidates IS NOT NULL
$$;

CREATE FUNCTION studio.studio_queue_video_synthesis_step(o studio.studio_knowledge_outlines,s jsonb) RETURNS uuid
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE actor text:=s->>'actor'; route jsonb; j studio.studio_jobs; review_id uuid:=gen_random_uuid();
  snap jsonb:=jsonb_build_object('stage',s->>'stage','sections',s#>'{pending,0}');
BEGIN
  PERFORM studio.studio_lock_ai_manager(o.location_id,o.actor_app,actor);
  route:=studio.studio_video_synthesis_route(o,actor);
  IF route IS NULL THEN RETURN NULL; END IF;
  IF (SELECT count(*) FROM studio.studio_jobs a WHERE a.location_id=o.location_id AND a.kind='studio.text_run'
      AND a.payload->>'workflow'='video_synthesis'
      AND (a.status='queued' OR (a.status='running' AND a.lease_expires_at>clock_timestamp())))>=12 THEN
    RAISE EXCEPTION 'Video synthesis queue is full' USING ERRCODE='P2012';
  END IF;
  BEGIN
    j:=studio.studio_enqueue_job(o.location_id,'studio.text_run',
      jsonb_build_object('reviewId',review_id,'outlineId',o.id,'sourceId',o.source_id),'video-synthesis:'||review_id,actor,1);
    INSERT INTO studio.studio_idea_reviews(id,location_id,request_id,created_by_clerk_user_id,actor_app,
      request,snapshot,job_id,workflow,prompt_version)
    VALUES(review_id,o.location_id,review_id,actor,o.actor_app,jsonb_build_object('outlineId',o.id,'sourceId',o.source_id),
      snap,j.id,'video_synthesis','studio.video-synthesis.v1');
    route:=studio.studio_admit_text_route(o.location_id,o.actor_app,actor,review_id,'{}',route,NULL);
    IF route ? 'rejected' THEN RAISE EXCEPTION 'No ready subscription' USING ERRCODE='P2020'; END IF;
    RETURN j.id;
  EXCEPTION WHEN SQLSTATE 'P2020' THEN
    RETURN NULL;
  END;
END $$;

CREATE FUNCTION studio.studio_new_video_synthesis(stamp text,actor text,groups jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE n integer:=jsonb_array_length(groups); pending jsonb; total integer:=1; stage text;
BEGIN
  IF n=0 THEN
    RETURN jsonb_build_object('stamp',stamp,'actor',actor,'stage','unavailable','completed',0,'total',0);
  ELSIF n=1 THEN
    pending:=jsonb_build_array(groups);
    stage:='final';
  ELSE
    SELECT jsonb_agg(jsonb_build_array(value) ORDER BY ordinality) INTO pending
      FROM jsonb_array_elements(groups) WITH ORDINALITY;
    stage:='digest';
    total:=total+n;
    WHILE n>8 LOOP
      n:=(n+7)/8;
      total:=total+n;
    END LOOP;
  END IF;
  RETURN jsonb_build_object('stamp',stamp,'actor',actor,'stage',stage,'pending',pending,
    'digests','[]'::jsonb,'completed',0,'total',total);
END $$;

CREATE FUNCTION studio.studio_start_video_synthesis(p_location text,p_app text,p_actor text,p_command jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE o studio.studio_knowledge_outlines; v jsonb; s jsonb; stamp text; j uuid; status text;
  outline uuid:=(p_command->>'outlineId')::uuid; v_request_id uuid:=(p_command->>'requestId')::uuid;
  intent jsonb; prior studio.studio_knowledge_outline_commands; response jsonb;
BEGIN
  PERFORM studio.studio_lock_ai_manager(p_location,p_app,p_actor);
  IF p_command->>'action' IS DISTINCT FROM 'synthesizeVideo' OR p_command->>'provider' IS DISTINCT FROM 'subscription'
    OR p_command->'confirmSubscription' IS DISTINCT FROM 'true'::jsonb OR outline IS NULL OR v_request_id IS NULL THEN
    RAISE EXCEPTION 'Authorize video synthesis on your subscription' USING ERRCODE='22023';
  END IF;
  -- Serialize explicit requests for the same key, including conflicts between outlines.
  PERFORM pg_advisory_xact_lock(hashtextextended('video-synthesis:'||p_location||':'||v_request_id,0));
  PERFORM FROM studio.studio_knowledge_outlines r JOIN studio.studio_records source
    ON (source.location_id,source.id)=(r.location_id,r.source_id)
    WHERE (r.location_id,r.actor_app,r.id)=(p_location,p_app,outline) AND source.deleted_at IS NULL
    FOR SHARE OF source;
  IF NOT FOUND THEN RAISE EXCEPTION 'Video read unavailable' USING ERRCODE='P0002'; END IF;
  SELECT * INTO o FROM studio.studio_knowledge_outlines
    WHERE (location_id,actor_app,id)=(p_location,p_app,outline) FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Video read unavailable' USING ERRCODE='P0002'; END IF;
  v:=studio.studio_get_outline_before_video_synthesis(p_location,p_app,p_actor,outline);
  stamp:=studio.studio_video_synthesis_stamp(o,v);
  IF stamp IS NULL THEN RAISE EXCEPTION 'Video read unavailable' USING ERRCODE='P0002'; END IF;
  intent:=jsonb_build_object('action','synthesizeVideo','outlineId',outline,'app',p_app,'actor',p_actor);
  SELECT * INTO prior FROM studio.studio_knowledge_outline_commands
    WHERE location_id=p_location AND studio_knowledge_outline_commands.request_id=v_request_id;
  IF FOUND THEN
    IF prior.request IS DISTINCT FROM intent THEN RAISE EXCEPTION 'Synthesis request reused' USING ERRCODE='23505'; END IF;
    RETURN prior.result;
  END IF;
  s:=o.video_synthesis;
  IF s->>'stamp'=stamp THEN
    j:=(s->>'jobId')::uuid;
    SELECT CASE WHEN a.status='running' AND a.lease_expires_at<=clock_timestamp() THEN 'failed' ELSE a.status END
      INTO status FROM studio.studio_jobs a WHERE (a.location_id,a.id)=(p_location,j);
  END IF;
  IF status IS NULL OR status NOT IN ('queued','running','succeeded') THEN
    IF s->>'stamp' IS DISTINCT FROM stamp OR s->>'actor' IS DISTINCT FROM p_actor THEN
      s:=studio.studio_new_video_synthesis(stamp,p_actor,studio.studio_video_synthesis_groups(v));
    END IF;
    IF s->>'stage'<>'unavailable' THEN
      j:=studio.studio_queue_video_synthesis_step(o,s);
      IF j IS NULL THEN RAISE EXCEPTION 'Ready Studio Companion 103 required' USING ERRCODE='P2020'; END IF;
    END IF;
    UPDATE studio.studio_knowledge_outlines SET video_synthesis=s||jsonb_build_object('jobId',j)
      WHERE (location_id,id)=(p_location,outline);
  END IF;
  response:=jsonb_build_object('outlineId',outline,'jobId',j);
  INSERT INTO studio.studio_knowledge_outline_commands(location_id,request_id,outline_id,request,result)
    VALUES(p_location,v_request_id,outline,intent,response);
  RETURN response;
END $$;

-- Match the companion's strict schema and check each reference independently.
CREATE FUNCTION studio.studio_video_synthesis_block(b jsonb,allowed jsonb,p_idea boolean DEFAULT false) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE field record; expected text[]:=CASE WHEN p_idea THEN ARRAY['title','angle','hook','payoff','refs'] ELSE ARRAY['title','text','refs'] END;
BEGIN
  IF jsonb_typeof(b) IS DISTINCT FROM 'object' OR NOT (b ?& expected) OR b-expected<>'{}'
    OR jsonb_typeof(b->'refs') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
  IF jsonb_array_length(b->'refs') NOT BETWEEN 1 AND 8
    OR (SELECT count(DISTINCT value) FROM jsonb_array_elements(b->'refs'))<>jsonb_array_length(b->'refs')
    OR EXISTS (SELECT FROM jsonb_array_elements(b->'refs') x WHERE jsonb_typeof(x) IS DISTINCT FROM 'string' OR NOT allowed @> jsonb_build_array(x))
    THEN RETURN false; END IF;
  FOR field IN SELECT key,value FROM jsonb_each(b-'refs') LOOP
    IF jsonb_typeof(field.value) IS DISTINCT FROM 'string' OR (b->>field.key) !~ '[^[:space:]]'
      OR length(b->>field.key)>(CASE field.key WHEN 'title' THEN 100 WHEN 'text' THEN 600 WHEN 'angle' THEN 350 ELSE 240 END)
      THEN RETURN false; END IF;
  END LOOP;
  RETURN true;
END $$;

ALTER FUNCTION studio.studio_validate_text_run_result(text,jsonb,jsonb) RENAME TO studio_validate_text_before_video_synthesis;
CREATE FUNCTION studio.studio_validate_text_run_result(p_workflow text,p_result jsonb,snapshot jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE allowed jsonb; block jsonb; detail jsonb;
BEGIN
  IF p_workflow<>'video_synthesis' THEN
    PERFORM studio.studio_validate_text_before_video_synthesis(p_workflow,p_result,snapshot);
    RETURN;
  END IF;
  SELECT coalesce(jsonb_agg(DISTINCT k), '[]') INTO allowed
    FROM jsonb_array_elements(snapshot->'sections') s, jsonb_array_elements(s) item,
      jsonb_array_elements(coalesce(item->'refs',jsonb_build_array(item->'ref'))) k;
  IF jsonb_typeof(p_result) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Invalid video synthesis result' USING ERRCODE='22023';
  END IF;
  IF snapshot->>'stage'='digest' THEN
    IF p_result-'notes'<>'{}' OR jsonb_typeof(p_result->'notes') IS DISTINCT FROM 'array'
      OR jsonb_array_length(p_result->'notes') NOT BETWEEN 1 AND 4 OR octet_length(p_result::text)>2050 THEN
      RAISE EXCEPTION 'Invalid video synthesis notes' USING ERRCODE='22023';
    END IF;
    FOR block IN SELECT value FROM jsonb_array_elements(p_result->'notes') LOOP
      IF NOT studio.studio_video_synthesis_block(block,allowed) THEN
        RAISE EXCEPTION 'Invalid video synthesis note references' USING ERRCODE='22023';
      END IF;
    END LOOP;
    RETURN;
  END IF;
  IF snapshot->>'stage' IS DISTINCT FROM 'final' OR p_result-ARRAY['overview','concepts','ideas']<>'{}'
    OR NOT studio.studio_video_synthesis_block(p_result->'overview',allowed)
    OR jsonb_typeof(p_result->'concepts') IS DISTINCT FROM 'array' OR jsonb_array_length(p_result->'concepts') NOT BETWEEN 1 AND 8
    OR jsonb_typeof(p_result->'ideas') IS DISTINCT FROM 'array' OR jsonb_array_length(p_result->'ideas')>5
    OR octet_length(p_result::text)>23000 THEN
    RAISE EXCEPTION 'Invalid video synthesis shape or overview references' USING ERRCODE='22023';
  END IF;
  FOR block IN SELECT value FROM jsonb_array_elements(p_result->'concepts') LOOP
    IF NOT studio.studio_video_synthesis_block(block-ARRAY['kind','details','steps'],allowed)
      OR coalesce(block->>'kind','') NOT IN ('method','idea','viewpoint','question')
      OR jsonb_typeof(block->'details') IS DISTINCT FROM 'array' OR jsonb_array_length(block->'details')>5
      OR jsonb_typeof(block->'steps') IS DISTINCT FROM 'array' OR jsonb_array_length(block->'steps')>
        (CASE WHEN block->>'kind'='method' THEN 8 ELSE 0 END) THEN
      RAISE EXCEPTION 'Invalid video synthesis concept or references' USING ERRCODE='22023';
    END IF;
    FOR detail IN SELECT value FROM jsonb_array_elements((block->'details')||(block->'steps')) LOOP
      IF NOT studio.studio_video_synthesis_block(detail,allowed) THEN
        RAISE EXCEPTION 'Invalid video synthesis detail or step references' USING ERRCODE='22023';
      END IF;
    END LOOP;
  END LOOP;
  FOR block IN SELECT value FROM jsonb_array_elements(p_result->'ideas') LOOP
    IF NOT studio.studio_video_synthesis_block(block,allowed,true) THEN
      RAISE EXCEPTION 'Invalid video synthesis idea references' USING ERRCODE='22023';
    END IF;
  END LOOP;
END $$;

ALTER FUNCTION studio.studio_get_knowledge_outline(text,text,text,uuid) RENAME TO studio_get_outline_before_video_synthesis;

CREATE FUNCTION studio.studio_video_synthesis_job_current(j studio.studio_jobs) RETURNS boolean
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE o studio.studio_knowledge_outlines; v jsonb;
BEGIN
  SELECT * INTO o FROM studio.studio_knowledge_outlines
    WHERE (location_id,id)=(j.location_id,(j.payload->>'outlineId')::uuid);
  IF o.video_synthesis->>'jobId' IS DISTINCT FROM j.id::text THEN RETURN false; END IF;
  -- The existing claim/complete command already locked this Mac's current AI manager.
  v:=studio.studio_get_outline_before_video_synthesis(o.location_id,o.actor_app,j.created_by_clerk_user_id,o.id);
  RETURN coalesce(o.video_synthesis->>'stamp'=studio.studio_video_synthesis_stamp(o,v),false);
END $$;

DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_admit_text_route_before_synthesis(text,text,text,uuid,jsonb,jsonb,text)'::regprocedure);
  patched:=replace(def,$old$m:=case when d.report->>'textRouteVersion'='1'$old$,
    $new$m:=case when run.workflow='video_synthesis' then c->>'model' when d.report->>'textRouteVersion'='1'$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing routed native model selection'; END IF;
  EXECUTE patched;
END $migration$;

-- Fence the pinned text protocol before dispatch and before saving a result.
-- Leave older companions free to claim other jobs. A downgrade must not issue synthesis input.
DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_text_device_command_before_stage(text,text,text,jsonb,text)'::regprocedure);
  patched:=replace(def,
    $old$      order by created_at limit 1 for update skip locked;$old$,
    $new$      and (payload->>'workflow' is distinct from 'video_synthesis'
        or (d.report->>'videoSynthesisVersion'='1' and d.report->>'textRouteVersion'='1'))
      order by created_at limit 1 for update skip locked;
   if found and j.payload->>'workflow'='video_synthesis' and (
      not coalesce(j.route#>>'{actual,kind}'=any(studio.studio_location_ai_chain(d.location_id)),false)
      or not studio.studio_video_synthesis_job_current(j)) then
    update studio.studio_jobs set status='cancelled',last_error_code='video_synthesis_changed',
      finished_at=clock_timestamp(),updated_at=clock_timestamp() where id=j.id;
    return '[]'::jsonb;
   end if;$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing text claim selection'; END IF;
  def:=patched;
  -- Match the source-before-job lock order in the Library Bin command.
  patched:=replace(def,
    $old$ elsif p_operation in ('extend','complete','fail') then
  select * into j$old$,
    $new$ elsif p_operation in ('extend','complete','fail') then
  if p_operation='complete' then
   perform 1 from studio.studio_jobs a join studio.studio_records source
     on (source.location_id,source.id::text)=(a.location_id,a.payload->>'sourceId')
   where a.id=(p_body->>'jobId')::uuid and a.device_id=d.id and a.location_id=d.location_id
     and a.payload->>'workflow'='video_synthesis' for share of source;
  end if;
  select * into j$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing source completion lock'; END IF;
  def:=patched;
  patched:=replace(def,
    $old$   if p_operation='extend' then return to_jsonb(studio.studio_extend_job_lease(j.id,j.lease_owner,j.lease_token,(p_body->>'leaseSeconds')::integer)); end if;$old$,
    $new$   if p_operation in ('extend','complete') and j.payload->>'workflow'='video_synthesis'
     and not studio.studio_video_synthesis_job_current(j) then
    perform studio.studio_fail_job(j.id,j.lease_owner,j.lease_token,'video_synthesis_stale','The saved video read changed.',false,null);
    return 'false'::jsonb;
   end if;
   if p_operation='extend' then return to_jsonb(studio.studio_extend_job_lease(j.id,j.lease_owner,j.lease_token,(p_body->>'leaseSeconds')::integer)); end if;$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing text completion fence'; END IF;
  EXECUTE patched;
END $migration$;

CREATE FUNCTION studio.studio_get_knowledge_outline(p_location text,p_app text,p_actor text,p_outline uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v jsonb; o studio.studio_knowledge_outlines; j studio.studio_jobs; s jsonb; status text;
BEGIN
  v:=studio.studio_get_outline_before_video_synthesis(p_location,p_app,p_actor,p_outline);
  IF v IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO o FROM studio.studio_knowledge_outlines
    WHERE (location_id,id,actor_app)=(p_location,p_outline,p_app);
  s:=o.video_synthesis;
  IF s IS NULL THEN RETURN v; END IF;
  SELECT * INTO j FROM studio.studio_jobs a WHERE (a.location_id,a.id)=(p_location,(s->>'jobId')::uuid);
  status:=CASE
    WHEN s->>'stamp' IS DISTINCT FROM studio.studio_video_synthesis_stamp(o,v) THEN 'stale'
    WHEN s->>'stage'='unavailable' THEN 'unavailable'
    WHEN s->>'stage'='ready' AND j.status='succeeded' THEN 'ready'
    WHEN j.status='queued' THEN 'queued'
    WHEN j.status='running' AND j.lease_expires_at>clock_timestamp() THEN 'running'
    ELSE 'failed' END;
  RETURN v||jsonb_build_object('synthesis',jsonb_build_object('status',status,'completed',s->'completed','total',s->'total')
    ||CASE WHEN status='ready' THEN jsonb_build_object('result',j.result->'output') ELSE '{}' END);
END $$;

CREATE FUNCTION studio.studio_advance_video_synthesis() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE o studio.studio_knowledge_outlines; r studio.studio_idea_reviews; v jsonb; s jsonb;
  outline uuid; next_job uuid; stamp text; pending jsonb; digests jsonb; actor text;
BEGIN
  IF NEW.payload->>'workflow'='video_synthesis' THEN
    outline:=(NEW.payload->>'outlineId')::uuid;
    SELECT * INTO o FROM studio.studio_knowledge_outlines
      WHERE (location_id,id)=(NEW.location_id,outline) FOR NO KEY UPDATE;
    s:=o.video_synthesis;
    IF s->>'jobId' IS DISTINCT FROM NEW.id::text THEN RETURN NULL; END IF;
    s:=jsonb_set(s,'{completed}',to_jsonb((s->>'completed')::integer+1));
    IF s->>'stage'='final' THEN
      UPDATE studio.studio_knowledge_outlines SET video_synthesis=(s-'pending'-'digests')||'{"stage":"ready"}'
        WHERE (location_id,id)=(NEW.location_id,outline);
      RETURN NULL;
    END IF;
    pending:=(s->'pending')-0;
    digests:=(s->'digests')||jsonb_build_array(NEW.result#>'{output,notes}');
    IF jsonb_array_length(pending)=0 THEN
      IF jsonb_array_length(digests)<=8 THEN
        pending:=jsonb_build_array(digests);
        s:=jsonb_set(s,'{stage}','"final"');
      ELSE
        SELECT jsonb_agg(sections ORDER BY group_number) INTO pending FROM (
          SELECT (ordinality-1)/8 AS group_number,jsonb_agg(value ORDER BY ordinality) AS sections
          FROM jsonb_array_elements(digests) WITH ORDINALITY GROUP BY 1
        ) wave;
      END IF;
      digests:='[]';
    END IF;
    s:=s||jsonb_build_object('pending',pending,'digests',digests);
  ELSIF NEW.payload ? 'reviewId' THEN
    SELECT * INTO r FROM studio.studio_idea_reviews WHERE (location_id,id,job_id)=
      (NEW.location_id,(NEW.payload->>'reviewId')::uuid,NEW.id) AND workflow='knowledge_extract' AND snapshot->>'mode'='outline';
    IF NOT FOUND THEN RETURN NULL; END IF;
    outline:=(r.snapshot->>'inputId')::uuid;
    SELECT * INTO o FROM studio.studio_knowledge_outlines WHERE (location_id,id)=(NEW.location_id,outline)
      AND request->'synthesizeVideo'='true'::jsonb AND request->'confirmSubscription'='true'::jsonb
      AND request->>'provider' IN ('location_order','subscription');
    IF NOT FOUND OR o.video_synthesis IS NOT NULL THEN RETURN NULL; END IF;
    actor:=o.actor_id;
    BEGIN
      PERFORM studio.studio_lock_ai_manager(o.location_id,o.actor_app,actor);
      PERFORM FROM studio.studio_records
        WHERE (location_id,id)=(o.location_id,o.source_id) AND deleted_at IS NULL FOR SHARE;
      IF NOT FOUND THEN RETURN NULL; END IF;
      SELECT * INTO o FROM studio.studio_knowledge_outlines
        WHERE (location_id,id)=(NEW.location_id,outline) FOR NO KEY UPDATE;
      IF NOT FOUND OR o.video_synthesis IS NOT NULL THEN RETURN NULL; END IF;
      v:=studio.studio_get_outline_before_video_synthesis(o.location_id,o.actor_app,actor,outline);
      stamp:=studio.studio_video_synthesis_stamp(o,v);
      IF stamp IS NULL THEN RETURN NULL; END IF;
      s:=studio.studio_new_video_synthesis(stamp,actor,studio.studio_video_synthesis_groups(v));
    EXCEPTION WHEN insufficient_privilege THEN
      RETURN NULL;
    END;
  ELSE
    RETURN NULL;
  END IF;
  IF s->>'stage'<>'unavailable' THEN
    BEGIN
      next_job:=studio.studio_queue_video_synthesis_step(o,s);
    EXCEPTION WHEN insufficient_privilege OR SQLSTATE 'P2012' THEN
      next_job:=NULL;
    END;
  END IF;
  UPDATE studio.studio_knowledge_outlines SET video_synthesis=s||jsonb_build_object('jobId',next_job)
    WHERE (location_id,id)=(NEW.location_id,outline);
  RETURN NULL;
END $$;
CREATE TRIGGER studio_advance_video_synthesis AFTER UPDATE OF status ON studio.studio_jobs
  FOR EACH ROW WHEN (NEW.status='succeeded' AND OLD.status<>'succeeded'
    AND NEW.kind IN ('studio.text_run','studio.knowledge_extract'))
  EXECUTE FUNCTION studio.studio_advance_video_synthesis();

-- A Library or outline erasure already follows the sourceId and outlineId on jobs.
-- Also register the review dependency so snapshots and model output are scrubbed.
DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_knowledge_erasure_graph(text,text,uuid)'::regprocedure);
  patched:=replace(def,
    $old$WHERE r.location_id=p_location AND r.workflow='knowledge_extract' AND r.snapshot->>'mode'='outline'$old$,
    $new$WHERE r.location_id=p_location AND r.workflow='knowledge_extract' AND r.snapshot->>'mode'='outline'
  UNION ALL SELECT 'outline',r.request->>'outlineId','extraction_review',r.id::text FROM studio.studio_idea_reviews r
    WHERE r.location_id=p_location AND r.workflow='video_synthesis'$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing outline erasure dependency'; END IF;
  EXECUTE patched;
  def:=pg_get_functiondef('studio.studio_scrub_knowledge_erasure_originals(text,uuid)'::regprocedure);
  patched:=replace(def,$old$AND workflow='knowledge_extract'
    AND id=ANY(studio.studio_knowledge_erasure_ids(p_location,p_request,'extraction_review'))$old$,
    $new$AND workflow IN ('knowledge_extract','video_synthesis')
    AND id=ANY(studio.studio_knowledge_erasure_ids(p_location,p_request,'extraction_review'))$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing review erasure scrub'; END IF;
  EXECUTE patched;
END $migration$;

CREATE FUNCTION studio.studio_remove_video_synthesis() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF TG_OP='UPDATE' THEN
    UPDATE studio.studio_jobs SET status='cancelled',lease_token=NULL,lease_owner=NULL,lease_expires_at=NULL,
      last_error_code='video_in_bin',finished_at=clock_timestamp(),updated_at=clock_timestamp()
      WHERE location_id=NEW.location_id AND payload->>'sourceId'=NEW.id::text
      AND payload->>'workflow'='video_synthesis' AND status IN ('queued','running');
  ELSE
    UPDATE studio.studio_jobs SET status='cancelled',payload='{}',result=NULL,route=NULL,
      lease_token=NULL,lease_owner=NULL,lease_expires_at=NULL,last_error_code='video_removed',last_error_message=NULL,
      finished_at=clock_timestamp(),updated_at=clock_timestamp()
      WHERE location_id=OLD.location_id AND payload->>'sourceId'=OLD.id::text AND payload->>'workflow'='video_synthesis';
    DELETE FROM studio.studio_idea_reviews
      WHERE location_id=OLD.location_id AND workflow='video_synthesis' AND request->>'sourceId'=OLD.id::text;
    UPDATE studio.studio_knowledge_outlines SET video_synthesis=NULL
      WHERE location_id=OLD.location_id AND source_id=OLD.id AND video_synthesis IS NOT NULL;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER studio_bin_video_synthesis AFTER UPDATE OF deleted_at ON studio.studio_records
  FOR EACH ROW WHEN (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
  EXECUTE FUNCTION studio.studio_remove_video_synthesis();
CREATE TRIGGER studio_purge_video_synthesis AFTER DELETE ON studio.studio_records
  FOR EACH ROW WHEN (OLD.kind='reference') EXECUTE FUNCTION studio.studio_remove_video_synthesis();

REVOKE ALL ON FUNCTION studio.studio_video_synthesis_stamp(studio.studio_knowledge_outlines,jsonb),
  studio.studio_video_synthesis_groups(jsonb),
  studio.studio_pick_text_device_before_video_synthesis(text,text,text,text,jsonb,jsonb,text,uuid),
  studio.studio_pick_text_device(text,text,text,text,jsonb,jsonb,text,uuid),
  studio.studio_video_synthesis_route(studio.studio_knowledge_outlines,text),
  studio.studio_queue_video_synthesis_step(studio.studio_knowledge_outlines,jsonb),
  studio.studio_new_video_synthesis(text,text,jsonb),
  studio.studio_start_video_synthesis(text,text,text,jsonb),
  studio.studio_video_synthesis_block(jsonb,jsonb,boolean),
  studio.studio_validate_text_before_video_synthesis(text,jsonb,jsonb),
  studio.studio_validate_text_run_result(text,jsonb,jsonb),
  studio.studio_get_outline_before_video_synthesis(text,text,text,uuid),
  studio.studio_video_synthesis_job_current(studio.studio_jobs),
  studio.studio_get_knowledge_outline(text,text,text,uuid),
  studio.studio_advance_video_synthesis(),studio.studio_remove_video_synthesis() FROM PUBLIC, service_role;
GRANT EXECUTE ON FUNCTION studio.studio_start_video_synthesis(text,text,text,jsonb),
  studio.studio_get_knowledge_outline(text,text,text,uuid) TO service_role;
