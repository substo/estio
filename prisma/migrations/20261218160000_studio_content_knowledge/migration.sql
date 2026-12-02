BEGIN;

-- Existing outlines and retries retain their pinned prompt. Only newly created outlines get spans.
ALTER TABLE studio.studio_knowledge_outlines ADD COLUMN evidence_version smallint;
ALTER TABLE studio.studio_knowledge_outlines ALTER COLUMN evidence_version SET DEFAULT 2;

ALTER FUNCTION studio.studio_build_knowledge_snapshot(text,uuid,bigint,text,text,integer,integer,text)
 RENAME TO studio_build_knowledge_snapshot_before_spans;
CREATE FUNCTION studio.studio_build_knowledge_snapshot(p_location_id text,p_source_id uuid,p_expected_version bigint,p_mode text,
 p_input_id text,p_start_unit integer,p_unit_count integer,p_focus text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE snapshot jsonb;
BEGIN
 snapshot:=studio.studio_build_knowledge_snapshot_before_spans(p_location_id,p_source_id,p_expected_version,p_mode,p_input_id,p_start_unit,p_unit_count,p_focus);
 IF p_mode='outline' AND EXISTS(SELECT 1 FROM studio.studio_knowledge_outlines
   WHERE location_id=p_location_id AND id=p_input_id::uuid AND evidence_version=2) THEN
   RETURN snapshot||'{"evidenceVersion":2}'::jsonb;
 END IF;
 RETURN snapshot;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_text_prompt_version() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF new.workflow='idea_review' THEN new.prompt_version:='studio.idea-review.v2';
 ELSIF new.workflow='script_brief' THEN new.prompt_version:='studio.script-brief.v2';
 ELSIF new.workflow='knowledge_extract' AND new.snapshot->>'mode'='outline' THEN
   IF new.snapshot->>'evidenceVersion'='2' THEN
     new.prompt_version:=CASE WHEN new.snapshot->>'curationVersion'='1' THEN 'studio.knowledge-extract.v4' ELSE 'studio.knowledge-extract.v5' END;
   ELSE
     new.prompt_version:=CASE WHEN new.snapshot->>'curationVersion'='1' THEN 'studio.knowledge-extract.v3' ELSE 'studio.knowledge-extract.v2' END;
   END IF;
 ELSIF new.workflow='knowledge_extract' AND new.snapshot->>'mode'='script_template' THEN new.prompt_version:='studio.video-template.v1';
 ELSIF new.workflow='knowledge_extract' AND new.snapshot->>'mode'='source_assist' THEN
   new.prompt_version:=CASE WHEN new.snapshot ? 'selectedOutline' THEN 'studio.source-assist.selected-idea.v1' ELSE 'studio.source-assist.v1' END;
 END IF;
 RETURN new;
END $$;

ALTER FUNCTION studio.studio_pick_text_device(text,text,text,text,jsonb,jsonb,text,uuid) RENAME TO studio_pick_text_device_before_spans;
CREATE FUNCTION studio.studio_pick_text_device(p_location text,p_app text,p_user text,p_workflow text,p_command jsonb,p_snapshot jsonb,p_provider text,p_device uuid)
RETURNS studio.studio_devices LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT d.* FROM studio.studio_pick_text_device_before_spans(p_location,p_app,p_user,p_workflow,p_command,p_snapshot,p_provider,p_device) d
 WHERE p_snapshot->>'evidenceVersion' IS DISTINCT FROM '2' OR d.report->>'knowledgeEvidenceVersion'='2'
$$;

-- Derive the stored quote and clip from the saved evidence, never from model-supplied offsets.
CREATE FUNCTION studio.studio_outline_evidence_span(f jsonb, units jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE first_unit jsonb; last_unit jsonb; u jsonb; first_n integer; last_n integer; n integer;
 start_anchor text:=f->>'quote'; end_anchor text:=f->>'endQuote'; role text:=f->>'evidenceRole';
 start_offset integer; end_offset integer; passage text; separator text;
BEGIN
 IF role IS NULL OR role NOT IN ('proof','explanation') OR jsonb_typeof(f->'quote') IS DISTINCT FROM 'string'
   OR start_anchor !~ '[^[:space:]]' OR length(start_anchor)>(CASE WHEN role='explanation' AND f->>'endUnitId' IS NULL
     THEN 2000 ELSE 600 END) THEN
   RAISE EXCEPTION 'Invalid evidence role or quote' USING ERRCODE='22023';
 END IF;
 SELECT unit, ord INTO first_unit, first_n FROM jsonb_array_elements(units) WITH ORDINALITY AS x(unit,ord)
 WHERE unit->>'id'=f->>'unitId';
 IF first_unit IS NULL OR strpos(first_unit->>'text',start_anchor)=0 THEN
   RAISE EXCEPTION 'Invalid start anchor' USING ERRCODE='22023';
 END IF;
 IF f->>'endUnitId' IS NULL AND end_anchor IS NULL THEN
   RETURN jsonb_build_object('evidence_role',role);
 END IF;

 SELECT unit, ord INTO last_unit, last_n FROM jsonb_array_elements(units) WITH ORDINALITY AS x(unit,ord)
 WHERE unit->>'id'=f->>'endUnitId';
 IF role<>'explanation' OR jsonb_typeof(f->'endUnitId') IS DISTINCT FROM 'string'
   OR jsonb_typeof(f->'endQuote') IS DISTINCT FROM 'string' OR end_anchor !~ '[^[:space:]]' OR length(end_anchor)>600
   OR last_unit IS NULL OR last_n<=first_n OR first_unit->>'evidenceType' IS DISTINCT FROM 'speech'
   OR last_unit->>'evidenceType' IS DISTINCT FROM 'speech' THEN
   RAISE EXCEPTION 'Invalid explanation range' USING ERRCODE='22023';
 END IF;
 start_offset:=strpos(first_unit->>'text',start_anchor)-1;
 end_offset:=strpos(last_unit->>'text',end_anchor)-1;
 IF end_offset<0 OR strpos(substring(first_unit->>'text' FROM start_offset+2), start_anchor)>0
   OR strpos(substring(last_unit->>'text' FROM end_offset+2),end_anchor)>0
   OR (last_unit->>'endSeconds')::numeric-(first_unit->>'startSeconds')::numeric NOT BETWEEN 0 AND 90 THEN
   RAISE EXCEPTION 'Invalid explanation anchor or duration' USING ERRCODE='22023';
 END IF;
 separator:=CASE WHEN first_unit->>'startChar' IS NOT NULL AND last_unit->>'endChar' IS NOT NULL THEN '' ELSE chr(10) END;
 passage:=substring(first_unit->>'text' FROM start_offset+1);
 FOR u,n IN SELECT unit,ord FROM jsonb_array_elements(units) WITH ORDINALITY AS x(unit,ord)
   WHERE ord BETWEEN first_n AND last_n ORDER BY ord LOOP
   IF (u->>'unitIndex')::integer IS DISTINCT FROM (first_unit->>'unitIndex')::integer+n-first_n
     OR coalesce(u->>'evidenceType','') NOT IN ('speech','ocr') THEN
     RAISE EXCEPTION 'Explanation units must be contiguous' USING ERRCODE='22023';
   END IF;
   IF n>first_n AND n<last_n AND u->>'evidenceType'='speech' THEN passage:=passage||separator||(u->>'text'); END IF;
 END LOOP;
 end_offset:=end_offset+length(end_anchor);
 passage:=passage||separator||left(last_unit->>'text',end_offset);
 IF length(passage)>2000 THEN RAISE EXCEPTION 'Explanation exceeds 2000 characters' USING ERRCODE='22023'; END IF;
 RETURN jsonb_build_object('quote',passage,'evidence_role',role,'end_unit_id',last_unit->>'id','end_unit_index',last_unit->'unitIndex',
   'end_unit_char_end',end_offset,'unit_char_end',NULL,'char_end',(last_unit->>'startChar')::integer+end_offset,
   'end_sec',last_unit->'endSeconds','timing_precision','unit_range');
END $$;

ALTER FUNCTION studio.studio_validate_text_run_result(text,jsonb,jsonb) RENAME TO studio_validate_text_before_spans;
CREATE FUNCTION studio.studio_validate_text_run_result(p_workflow text,p_result jsonb,snapshot jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE f jsonb; checked jsonb:=p_result;
BEGIN
 IF p_workflow='knowledge_extract' AND snapshot->>'mode'='outline' AND snapshot->>'evidenceVersion'='2'
   AND jsonb_typeof(p_result->'findings')='array' AND octet_length(p_result::text)<=24000 THEN
   -- The legacy validator checks structure, roles, paths and exact quotes. Give it a short exact
   -- substring for long single-unit explanations, then check the full original quote below.
   SELECT jsonb_set(p_result,'{findings}',coalesce(jsonb_agg(
     CASE WHEN item.value->>'evidenceRole'='explanation' AND item.value->>'endUnitId' IS NULL
       AND jsonb_typeof(item.value->'quote')='string' AND length(item.value->>'quote')>600
       THEN jsonb_set(item.value,'{quote}',to_jsonb(left(regexp_replace(item.value->>'quote','^[[:space:]]+',''),600)))
       ELSE item.value END ORDER BY n),'[]'::jsonb)) INTO checked
     FROM jsonb_array_elements(p_result->'findings') WITH ORDINALITY AS item(value,n);
 END IF;
 PERFORM studio.studio_validate_text_before_spans(p_workflow,checked,snapshot);
 IF p_workflow='knowledge_extract' AND snapshot->>'mode'='outline' AND snapshot->>'evidenceVersion'='2' THEN
   FOR f IN SELECT value FROM jsonb_array_elements(p_result->'findings') LOOP
     PERFORM studio.studio_outline_evidence_span(f,snapshot->'units');
   END LOOP;
 END IF;
END $$;

-- Existing approval inserts the first anchor. Enrich that citation from the immutable finding.
CREATE OR REPLACE FUNCTION studio.studio_label_outline_citation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE snapshot jsonb; unit jsonb; finding jsonb;
BEGIN
 IF new.payload->>'input_mode' IS DISTINCT FROM 'outline' THEN RETURN new; END IF;
 SELECT r.snapshot, r.result->'findings'->((i.payload->>'finding_index')::integer) INTO snapshot, finding
 FROM studio.studio_idea_reviews r JOIN studio.studio_knowledge_insights i ON i.location_id=r.location_id AND i.id=new.insight_id
 WHERE r.location_id=new.location_id AND r.id=(new.payload->>'extraction_id')::uuid AND r.snapshot->>'mode'='outline';
 SELECT u INTO unit FROM jsonb_array_elements(snapshot->'units') u WHERE u->>'id'=new.payload->>'unit_id';
 IF unit IS NULL THEN RAISE EXCEPTION 'Outline citation is unavailable' USING ERRCODE='22023'; END IF;
 new.payload:=new.payload||jsonb_build_object('outline_id',snapshot->>'inputId',
   'input_mode',snapshot->>'evidenceMode','input_id',snapshot->>'evidenceInputId',
   'evidence_type',unit->>'evidenceType','original_unit_id',unit->>'originalUnitId');
 IF snapshot->>'evidenceVersion'='2' THEN
   new.payload:=new.payload||studio.studio_outline_evidence_span(finding,snapshot->'units')||jsonb_build_object('basis',finding#>'{curation,basis}');
 END IF;
 RETURN new;
END $$;

-- Explicit subscription admission also checks the span contract before assigning the job.
CREATE OR REPLACE FUNCTION studio.studio_enqueue_routed_text_run_before_chain(p_location_id text,p_actor_app text,p_clerk_user_id text,p_workflow text,p_command jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
declare route text:=coalesce(p_command->>'provider','openai'); r jsonb; run studio.studio_idea_reviews%rowtype; d studio.studio_devices%rowtype; prior uuid;
begin
 if p_workflow='knowledge_extract' and p_command->>'mode'='script_template' then
  perform studio.studio_lock_script_template_actor(p_location_id,p_actor_app,p_clerk_user_id,false);
 else
  perform studio.studio_lock_location_member(p_location_id,p_actor_app,p_clerk_user_id);
 end if;
 if route not in ('openai','subscription') or p_workflow not in ('idea_review','script_brief','knowledge_extract')
 or (route='openai' and p_command->>'confirmPaid' is distinct from 'true')
 or (route='subscription' and p_command->>'confirmSubscription' is distinct from 'true') then raise exception 'Explicit provider authorization required' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended('idea-review:'||p_location_id,0));
 select id into prior from studio.studio_idea_reviews where location_id=p_location_id and request_id=(p_command->>'requestId')::uuid;
 if prior is null and route='openai' and not exists(select 1 from public.settings_secrets where scope_type::text='LOCATION' and scope_id=p_location_id and domain='location.ai' and secret_key='openai_api_key') then
  raise exception 'Add a Location OpenAI API key before queuing this workflow' using errcode='22023';
 end if;
 if p_workflow='knowledge_extract' then
  r:=studio.studio_enqueue_knowledge_extraction(p_location_id,p_actor_app,p_clerk_user_id,(p_command->>'requestId')::uuid,(p_command->>'sourceId')::uuid,(p_command->>'expectedVersion')::bigint,p_command->>'mode',p_command->>'inputId',(p_command->>'startUnit')::integer,(p_command->>'unitCount')::integer,p_command->>'focus',true);
 else
  r:=studio.studio_enqueue_text_run(p_location_id,p_actor_app,p_clerk_user_id,(p_command->>'requestId')::uuid,p_command->'ideas',p_command->>'focus',true,p_workflow);
 end if;
 select * into run from studio.studio_idea_reviews where id=(r->>'reviewId')::uuid for update;
 if prior is not null then
  if run.execution_provider<>route then raise exception 'Request provider changed' using errcode='23505'; end if;
  return r;
 end if;
 if route='subscription' then
  -- Account-scoped: a teammate's subscription is never borrowed. AI-manager consent is required for Mac work.
  perform studio.studio_lock_ai_manager(p_location_id,p_actor_app,p_clerk_user_id);
  select * into d from studio.studio_devices where location_id=p_location_id and app=p_actor_app and created_by=p_clerk_user_id
   and revoked_at is null and not paused and processing_enabled and 'studio.text_run'=any(allowed_kinds)
   and seen_at<=clock_timestamp() and seen_at>clock_timestamp()-interval '90 seconds' and coalesce(report->>'draining','false')='false'
   and report->'handlers' ? 'studio.text_run'
   and (p_workflow<>'knowledge_extract' or p_command->>'mode' is distinct from 'outline' or report->>'knowledgeOutlineVersion'='2')
   and (run.snapshot->>'evidenceVersion' is distinct from '2' or report->>'knowledgeEvidenceVersion'='2')
   and (run.snapshot->>'curationVersion' is distinct from '1' or report->>'knowledgeCurationVersion'='1')
   and (p_workflow<>'knowledge_extract' or p_command->>'mode' is distinct from 'script_template' or report->>'videoTemplateVersion'='1')
   and (p_workflow<>'knowledge_extract' or p_command->>'mode' is distinct from 'source_assist' or report->>'sourceAssistVersion'='1')
   and (run.snapshot->>'selectedOutline' is null or report->>'knowledgeCurationVersion'='1')
   and desired_config#>>'{features,text}'='true'
   and desired_config->>'textProvider' in ('codex','claude') and config_version=applied_config_version and config_status='applied'
   and report#>>ARRAY[desired_config->>'textProvider','ready']='true'
   and report#>>ARRAY[desired_config->>'textProvider','authenticated']='true'
   and report#>>ARRAY[desired_config->>'textProvider','loginMethod']=case desired_config->>'textProvider' when 'codex' then 'chatgpt' else 'claudeai' end
   and report#>>ARRAY['capacity',desired_config->>'textProvider']='true'
   and coalesce(report->'processingBlocked','[]'::jsonb)='[]'::jsonb
   order by seen_at desc limit 1 for update;
  if not found then
   if p_workflow='knowledge_extract' and p_command->>'mode'='script_template' then
    raise exception 'The template-capable paired Mac is not ready' using errcode='P2014';
   end if;
   if p_workflow='knowledge_extract' and p_command->>'mode'='source_assist' then
    raise exception 'The assistant-capable paired Mac is not ready' using errcode='P2016';
   end if;
   if p_workflow='knowledge_extract' and p_command->>'mode'='outline' then
    raise exception 'The updated paired Mac is not ready' using errcode='P2011';
   end if;
   raise exception 'Your paired Mac must be ready with Text work and a subscription provider selected and applied' using errcode='22023';
  end if;
  update studio.studio_idea_reviews set execution_provider=route,model='mac_'||(d.desired_config->>'textProvider')||':'||coalesce(d.desired_config->>'textModel','native-default') where id=run.id;
  update studio.studio_jobs set kind='studio.text_run',execution_target='device',device_id=d.id,max_attempts=1,
   payload=payload||jsonb_build_object('workflow',run.workflow,'snapshot',run.snapshot,'promptVersion',run.prompt_version,'provider',d.desired_config->>'textProvider','model',d.desired_config->'textModel','configVersion',d.config_version)
   where id=run.job_id;
 end if;
 return r;
end $$;

CREATE OR REPLACE FUNCTION studio.studio_prepare_knowledge_curator(p_job uuid,p_worker text,p_lease uuid)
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
   finding_id:=encode(sha256(convert_to((jsonb_build_array(o.source_id,o.input_mode,o.input_id,u->>'id',
     f->>'kind',f->>'statement',f->>'quote') || CASE WHEN f->>'endUnitId' IS NOT NULL
       THEN jsonb_build_array(f->>'endUnitId',f->>'endQuote') ELSE '[]'::jsonb END)::text,'UTF8')),'hex');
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
   IF r.snapshot->>'evidenceVersion'='2' THEN
     citation:=citation||studio.studio_outline_evidence_span(f,r.snapshot->'units');
   END IF;
   findings:=findings||jsonb_build_array(jsonb_build_object('id',finding_id,'kind',f->>'kind','statement',f->>'statement',
     'suggestedTopic',f->>'suggestedTopic','basis',f#>>'{curation,basis}','citation',citation,'candidates',candidates));
  END LOOP;
 END LOOP;
 RETURN jsonb_build_object('actorId',j.created_by_clerk_user_id,'snapshot',jsonb_build_object('mode','knowledge_curate','outlineId',o.id,'source',o.source_snapshot,'subject',
   jsonb_build_object('id',subject.id,'name',subject.payload->>'name','topics',topics),'totalUnits',total_units,
   'provenance',jsonb_strip_nulls(jsonb_build_object('authority',j.payload->>'authority','watchId',j.payload->>'watchId','applyNow',j.payload->'applyNow')),
   'findings',findings));
END $$;

CREATE OR REPLACE FUNCTION studio.studio_findings_for_idea(p_location text,p_source uuid,p_outline uuid,p_refs jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE outline studio.studio_knowledge_outlines%rowtype; batch studio.studio_idea_reviews%rowtype;
  item jsonb; finding jsonb; unit jsonb; gathered jsonb:='[]'; at_index integer; span jsonb;
BEGIN
  SELECT * INTO outline FROM studio.studio_knowledge_outlines o
    WHERE o.location_id=p_location AND o.source_id=p_source AND o.id=p_outline;
  IF NOT FOUND OR jsonb_typeof(p_refs) IS DISTINCT FROM 'array' OR jsonb_array_length(p_refs) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'Select findings from this source' USING ERRCODE='22023';
  END IF;
  IF studio.studio_outline_input(p_location,p_source,NULL,outline.input_mode,outline.input_id)->>'fingerprint'
    IS DISTINCT FROM outline.fingerprint THEN RAISE EXCEPTION 'Source evidence changed' USING ERRCODE='40001'; END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(p_refs) LOOP
    IF jsonb_typeof(item->'index') IS DISTINCT FROM 'number' OR item->>'index' !~ '^[0-9]$' THEN
      RAISE EXCEPTION 'Invalid finding reference' USING ERRCODE='22023';
    END IF;
    at_index:=(item->>'index')::integer;
    SELECT * INTO batch FROM studio.studio_idea_reviews r
      WHERE r.location_id=p_location AND r.id=(item->>'reviewId')::uuid AND r.workflow='knowledge_extract'
        AND r.snapshot->>'mode'='outline' AND r.snapshot->>'inputId'=p_outline::text AND r.stale_at_completion=false;
    IF NOT FOUND THEN RAISE EXCEPTION 'Finding is unavailable for this source' USING ERRCODE='22023'; END IF;
    finding:=batch.result->'findings'->at_index;
    SELECT u INTO unit FROM jsonb_array_elements(batch.snapshot->'units') u WHERE u->>'id'=finding->>'unitId';
    IF unit IS NULL OR nullif(btrim(finding->>'quote'),'') IS NULL OR strpos(unit->>'text',coalesce(span->>'quote',finding->>'quote'))=0 THEN
      RAISE EXCEPTION 'The selected quote does not match its saved passage' USING ERRCODE='22023';
    END IF;
    span:=CASE WHEN batch.snapshot->>'evidenceVersion'='2'
      THEN studio.studio_outline_evidence_span(finding,batch.snapshot->'units') ELSE '{}'::jsonb END;
    gathered:=gathered||jsonb_build_array(jsonb_build_object(
      'id',batch.id::text||':'||at_index,'reviewId',batch.id,'findingIndex',at_index,'statement',finding->>'statement',
      'unverified',finding->>'kind'='claim' OR coalesce(finding#>>'{curation,basis}'='speaker_claim',false),
      'text',coalesce(span->>'quote',finding->>'quote'),'evidenceType',unit->'evidenceType','unitIndex',unit->'unitIndex',
      'startSeconds',unit->'startSeconds','endSeconds',CASE WHEN span ? 'end_unit_id' THEN span->'end_sec' ELSE unit->'endSeconds' END));
  END LOOP;
  IF (SELECT count(DISTINCT v->>'id') FROM jsonb_array_elements(gathered) v)<>jsonb_array_length(gathered) THEN
    RAISE EXCEPTION 'Choose distinct finding references' USING ERRCODE='22023';
  END IF;
  RETURN gathered;
END;
$$;

REVOKE ALL ON FUNCTION studio.studio_build_knowledge_snapshot(text,uuid,bigint,text,text,integer,integer,text),
 studio.studio_pick_text_device(text,text,text,text,jsonb,jsonb,text,uuid),
 studio.studio_outline_evidence_span(jsonb,jsonb), studio.studio_validate_text_run_result(text,jsonb,jsonb) FROM PUBLIC;
COMMIT;
