-- Categories are display labels. Lens values remain available to existing Knowledge consumers.
CREATE FUNCTION studio.studio_knowledge_category(p_label jsonb) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE label text;
BEGIN
 IF p_label IS NULL OR p_label='null'::jsonb THEN RETURN NULL; END IF;
 IF jsonb_typeof(p_label) IS DISTINCT FROM 'string' OR p_label#>>'{}' ~ '[[:cntrl:]]' THEN
   RAISE EXCEPTION 'Invalid takeaway category' USING ERRCODE='22023';
 END IF;
 label:=btrim(regexp_replace(p_label#>>'{}','[[:space:]]+',' ','g'));
 IF char_length(label) NOT BETWEEN 1 AND 48 THEN
   RAISE EXCEPTION 'Invalid takeaway category' USING ERRCODE='22023';
 END IF;
 RETURN label;
END $$;
REVOKE ALL ON FUNCTION studio.studio_knowledge_category(jsonb) FROM PUBLIC;

ALTER TABLE studio.studio_knowledge_updates ADD COLUMN proposed_category text;

-- Preserve the existing validation chain and allow in-flight curator responses without a category.
CREATE OR REPLACE FUNCTION studio.studio_validate_text_run_result(p_workflow text,p_result jsonb,snapshot jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE tool jsonb; stripped jsonb;
BEGIN
 IF p_workflow='knowledge_extract' AND snapshot->>'mode'='knowledge_curate'
   AND jsonb_typeof(p_result->'decisions')='array' AND octet_length(p_result::text)<=25500 THEN
   SELECT coalesce(jsonb_agg(
     CASE WHEN jsonb_typeof(d.value)='object' AND studio.studio_knowledge_category(d.value->'category') IS NOT NULL
       THEN d.value-'category'
       WHEN jsonb_typeof(d.value)='object' AND d.value->'category'='null'::jsonb THEN d.value-'category'
       ELSE d.value END ORDER BY d.ordinality),'[]')
   INTO stripped FROM jsonb_array_elements(p_result->'decisions') WITH ORDINALITY AS d(value,ordinality);
   p_result:=jsonb_set(p_result,'{decisions}',stripped);
 END IF;
 IF snapshot->>'pageKnowledgeVersion'='1' AND p_result->>'step'='tool' THEN
   tool:=p_result->'tool';
   IF NOT tool ? 'route' THEN RAISE EXCEPTION 'Missing route field' USING ERRCODE='22023'; END IF;
   IF tool->>'name'='read_page_knowledge' THEN
     IF length(coalesce(tool->>'route','')) NOT BETWEEN 1 AND 204
       OR translate(regexp_replace(tool->>'route','^(page|api):',''),'[]','') !~ '^[A-Za-z0-9_./-]+$'
       OR EXISTS (SELECT 1 FROM jsonb_each(tool-ARRAY['name','route']) a WHERE a.value<>'null'::jsonb) THEN
       RAISE EXCEPTION 'Invalid page knowledge route' USING ERRCODE='22023';
     END IF;
     tool:=jsonb_set(tool,'{name}','"read_stage"');
   ELSIF tool->>'route' IS NOT NULL THEN
     RAISE EXCEPTION 'Unexpected route field' USING ERRCODE='22023';
   END IF;
   p_result:=jsonb_set(p_result,'{tool}',tool-'route');
 END IF;
 PERFORM studio.studio_validate_text_before_code(p_workflow,p_result,snapshot);
END $$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_update_command(
 p_location text,p_app text,p_user text,p_request uuid,p_update uuid,p_mode text,p_edits jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE u studio.studio_knowledge_updates%rowtype; target studio.studio_knowledge_insights%rowtype;
 v_command jsonb; v_result jsonb; v_effect jsonb; v_status text; v_new uuid; v_destination uuid; v_winner uuid;
 v_statement text; v_lens text; v_kind text; v_path jsonb; v_label jsonb; v_citations jsonb; v_citation record;
 v_evidence_id uuid; v_evidence_ids uuid[]:='{}'; v_evidence_target uuid; v_saved_version bigint;
BEGIN
 IF p_mode IS NULL OR p_mode NOT IN ('owner','auto','dismiss','undo') OR jsonb_typeof(p_edits) IS DISTINCT FROM 'object'
    OR (p_mode<>'owner' AND p_edits<>'{}') THEN
  RAISE EXCEPTION 'Invalid update decision' USING ERRCODE='22023';
 END IF;
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,p_mode<>'auto');
 v_command:=jsonb_build_object('actor',p_user,'app',p_app,'updateId',p_update,'mode',p_mode,'edits',p_edits);
 v_result:=studio.studio_knowledge_request_replay(p_location,p_request,v_command);
 IF v_result IS NOT NULL THEN RETURN v_result; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0));
 SELECT * INTO u FROM studio.studio_knowledge_updates WHERE location_id=p_location AND id=p_update FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Update unavailable' USING ERRCODE='P0002'; END IF;
 IF p_mode='undo' THEN
  IF u.status<>'auto_applied' OR u.undone_at IS NOT NULL THEN
   RAISE EXCEPTION 'Only an active auto-applied update can be undone' USING ERRCODE='40001';
  END IF;
  v_new:=(u.decision->>'newInsightId')::uuid;
  IF v_new IS NOT NULL THEN
   PERFORM 1 FROM studio.studio_knowledge_insights WHERE location_id=p_location AND id=v_new AND status='approved'
    AND version=(u.decision->>'newVersion')::bigint FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'New takeaway changed since application' USING ERRCODE='40001'; END IF;
  END IF;
  IF u.target_insight_id IS NOT NULL THEN
   SELECT * INTO target FROM studio.studio_knowledge_insights WHERE location_id=p_location AND id=u.target_insight_id FOR UPDATE;
   IF target.version IS DISTINCT FROM (u.decision->>'targetVersion')::bigint THEN
    RAISE EXCEPTION 'Target takeaway changed since application' USING ERRCODE='40001';
   END IF;
  END IF;
  IF v_new IS NOT NULL THEN
   UPDATE studio.studio_knowledge_insights SET status='superseded',version=version+1 WHERE location_id=p_location AND id=v_new;
   PERFORM studio.studio_knowledge_update_audit(p_location,p_app,p_user,p_request,u.id,v_new,'undo','approved',u.decision);
  END IF;
  IF target.id IS NOT NULL THEN
   IF u.action='corroborate' THEN
    DELETE FROM studio.studio_knowledge_evidence WHERE location_id=p_location AND insight_id=target.id
     AND id IN (SELECT value::uuid FROM jsonb_array_elements_text(u.decision->'evidenceIds'));
   END IF;
   UPDATE studio.studio_knowledge_insights SET status='approved',superseded_by=NULL,version=version+1
    WHERE location_id=p_location AND id=target.id;
   PERFORM studio.studio_knowledge_update_audit(p_location,p_app,p_user,p_request,u.id,target.id,'undo',target.status,u.decision);
  END IF;
  UPDATE studio.studio_knowledge_updates SET undone_by=p_user,undone_at=clock_timestamp() WHERE location_id=p_location AND id=u.id;
  v_status:=u.status;
  v_effect:=u.decision;
 ELSE
  IF u.status<>'proposed' THEN RAISE EXCEPTION 'Update was already decided' USING ERRCODE='40001'; END IF;
  v_status:=CASE p_mode WHEN 'auto' THEN 'auto_applied' WHEN 'dismiss' THEN 'dismissed' ELSE 'applied' END;
  IF p_mode<>'dismiss' THEN
   IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_edits) k WHERE k NOT IN ('statement','lens','topicPath','entities','winner'))
      OR (u.action NOT IN ('add','revise','contradict') AND p_edits<>'{}')
      OR (u.action<>'contradict' AND p_edits ? 'winner')
      OR (u.action='contradict' AND (p_mode<>'owner' OR coalesce(p_edits->>'winner','') NOT IN ('target','proposed'))) THEN
    RAISE EXCEPTION 'Invalid edits or missing conflict preference' USING ERRCODE='22023';
   END IF;
   IF u.target_insight_id IS NOT NULL THEN
    SELECT * INTO target FROM studio.studio_knowledge_insights WHERE location_id=p_location AND id=u.target_insight_id FOR UPDATE;
    IF target.status IS DISTINCT FROM 'approved' OR target.subject_id IS DISTINCT FROM u.subject_id
      OR target.version IS DISTINCT FROM u.target_version THEN
     RAISE EXCEPTION 'Target takeaway changed since proposal' USING ERRCODE='40001';
    END IF;
   END IF;
   v_lens:=CASE WHEN u.action IN ('corroborate','retire') THEN target.lens ELSE coalesce(p_edits->>'lens',u.proposed_lens,target.lens) END;
   v_citations:=studio.studio_knowledge_update_evidence(p_location,u.subject_id,u.evidence_refs);
   IF u.action<>'retire' AND jsonb_array_length(v_citations)=0 THEN
    RAISE EXCEPTION 'Cited evidence is required' USING ERRCODE='22023';
   END IF;
   IF p_mode='auto' AND (
     u.action='contradict'
     OR jsonb_array_length(v_citations)=0
     OR EXISTS(SELECT 1 FROM jsonb_array_elements(v_citations) e WHERE e->'trust' IS DISTINCT FROM 'true'::jsonb)
   ) THEN RAISE EXCEPTION 'Update requires owner review' USING ERRCODE='42501'; END IF;

   IF u.action IN ('add','revise','contradict') THEN
    v_statement:=coalesce(p_edits->>'statement',u.proposed_statement);
    v_path:=coalesce(p_edits->'topicPath',u.proposed_topic_path);
    IF v_statement IS NULL OR char_length(btrim(v_statement)) NOT BETWEEN 1 AND 4000 OR v_statement ~ '^[[:space:]]*$'
     OR (p_edits ? 'statement' AND jsonb_typeof(p_edits->'statement') IS DISTINCT FROM 'string')
     OR v_lens IS NULL OR NOT v_lens=ANY(studio.studio_knowledge_lenses())
     OR (p_edits ? 'lens' AND jsonb_typeof(p_edits->'lens') IS DISTINCT FROM 'string')
     OR jsonb_typeof(v_path) IS DISTINCT FROM 'array' OR jsonb_array_length(v_path)>8 THEN
     RAISE EXCEPTION 'Invalid proposed takeaway or topic path' USING ERRCODE='22023';
    END IF;
    IF jsonb_array_length(v_path)>0 THEN
     v_destination:=u.subject_id;
     FOR v_label IN SELECT value FROM jsonb_array_elements(v_path) LOOP
      IF jsonb_typeof(v_label) IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'Invalid topic path' USING ERRCODE='22023'; END IF;
      v_destination:=studio.studio_knowledge_child_topic(p_location,u.subject_id,v_destination,v_label#>>'{}',p_app,p_user);
     END LOOP;
    ELSE
     v_destination:=CASE WHEN p_edits ? 'topicPath' THEN u.subject_id ELSE coalesce(u.topic_id,target.topic_id,u.subject_id) END;
    END IF;
    v_new:=gen_random_uuid();
    v_kind:=coalesce(u.proposed_kind,target.payload->>'kind','claim');
    INSERT INTO studio.studio_knowledge_insights(location_id,id,source_id,topic_id,status,statement,payload,lens,authority,valid_from)
    VALUES(p_location,v_new,(v_citations#>>'{0,sourceId}')::uuid,v_destination,'approved',btrim(v_statement),
     jsonb_build_object('id',v_new,'kind',v_kind,'origin','knowledge_base','update_id',u.id,'created_at',clock_timestamp())
     || jsonb_strip_nulls(jsonb_build_object('category',coalesce(u.proposed_category,target.payload->>'category'))),
     v_lens,u.authority,clock_timestamp());
    PERFORM studio.studio_knowledge_link_update_entities(p_location,v_new,coalesce(p_edits->'entities',u.proposed_entities));
   END IF;

   IF u.action<>'retire' THEN
    v_evidence_target:=coalesce(v_new,target.id);
    FOR v_citation IN SELECT * FROM jsonb_to_recordset(v_citations) AS e("sourceId" uuid,citation jsonb,authority text) LOOP
     IF EXISTS (SELECT 1 FROM studio.studio_knowledge_evidence e WHERE e.location_id=p_location AND e.insight_id=v_evidence_target
       AND e.source_id=v_citation."sourceId" AND e.authority IS NOT DISTINCT FROM v_citation.authority AND e.payload=v_citation.citation) THEN
      CONTINUE;
     END IF;
     v_evidence_id:=gen_random_uuid();
     INSERT INTO studio.studio_knowledge_evidence(location_id,id,insight_id,source_id,payload,authority)
     VALUES(p_location,v_evidence_id,v_evidence_target,v_citation."sourceId",v_citation.citation,v_citation.authority);
     v_evidence_ids:=array_append(v_evidence_ids,v_evidence_id);
    END LOOP;
   END IF;

   IF target.id IS NOT NULL THEN
    UPDATE studio.studio_knowledge_insights
    SET status=CASE WHEN u.action IN ('revise','retire') THEN 'superseded' ELSE status END,
     superseded_by=CASE WHEN u.action='revise' THEN v_new END,version=version+1
    WHERE location_id=p_location AND id=target.id RETURNING version INTO v_saved_version;
   END IF;
   IF u.action='contradict' THEN
    v_winner:=CASE p_edits->>'winner' WHEN 'target' THEN target.id ELSE v_new END;
   END IF;
  END IF;
  v_effect:=jsonb_build_object('edits',p_edits,'newInsightId',v_new,'newVersion',CASE WHEN v_new IS NOT NULL THEN 1 END,
   'targetInsightId',u.target_insight_id,'targetVersion',v_saved_version,'evidenceIds',v_evidence_ids,'preferredInsightId',v_winner);
  IF v_new IS NOT NULL THEN
   PERFORM studio.studio_knowledge_update_audit(p_location,p_app,p_user,p_request,u.id,v_new,u.action,NULL,v_effect);
  END IF;
  IF target.id IS NOT NULL THEN
   PERFORM studio.studio_knowledge_update_audit(p_location,p_app,p_user,p_request,u.id,target.id,u.action,target.status,v_effect);
  END IF;
  UPDATE studio.studio_knowledge_updates SET status=v_status,decided_by=p_user,decided_at=clock_timestamp(),decision=v_effect
   WHERE location_id=p_location AND id=u.id;
 END IF;
 v_result:=jsonb_build_object('updateId',u.id,'status',v_status,'undone',p_mode='undo',
   'newInsightId',v_effect->'newInsightId','targetInsightId',u.target_insight_id,'preferredInsightId',v_effect->'preferredInsightId');
 INSERT INTO studio.studio_knowledge_commands(location_id,request_id,insight_id,request,result)
 VALUES(p_location,p_request,coalesce(v_new,u.target_insight_id),v_command,v_result);
 RETURN v_result;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_prepare_knowledge_curator(p_job uuid,p_worker text,p_lease uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j studio.studio_jobs%rowtype:=studio.studio_lock_knowledge_curator_job(p_job,p_worker,p_lease);
 o studio.studio_knowledge_outlines%rowtype; r studio.studio_idea_reviews%rowtype;
 subject studio.studio_knowledge_topics%rowtype;
 f jsonb; u jsonb; citation jsonb; topics jsonb; categories jsonb; candidates jsonb; finding_id text; offset_chars integer;
 code_meta jsonb; code_watch text;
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
 SELECT payload#>'{importEvidence,code}',payload#>>'{knowledgeWatch,id}' INTO code_meta,code_watch
 FROM studio.studio_records WHERE location_id=j.location_id AND id=o.source_id AND payload#>>'{importEvidence,sourceType}'='code_changes';
 WITH RECURSIVE tree AS (
   SELECT t.id,ARRAY[t.payload->>'name'] AS path FROM studio.studio_knowledge_topics t
    WHERE t.location_id=j.location_id AND t.subject_id=subject.id AND t.parent_id=subject.id
   UNION ALL
   SELECT t.id,tree.path||(t.payload->>'name') FROM studio.studio_knowledge_topics t
    JOIN tree ON t.parent_id=tree.id
    WHERE t.location_id=j.location_id AND t.subject_id=subject.id AND cardinality(tree.path)<4
 )
 SELECT coalesce(jsonb_agg(path),'[]') INTO topics FROM (SELECT path FROM tree ORDER BY cardinality(path),path LIMIT 24) t;
 SELECT coalesce(jsonb_agg(label ORDER BY usage DESC,label),'[]') INTO categories FROM (
   SELECT min(i.payload->>'category') AS label,count(*) AS usage FROM studio.studio_knowledge_insights i
   WHERE i.location_id=j.location_id AND i.subject_id=subject.id AND i.status='approved'
     AND i.superseded_by IS NULL AND i.payload->>'category' IS NOT NULL
   GROUP BY lower(i.payload->>'category') ORDER BY usage DESC,label LIMIT 16
 ) labels;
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
     'lens',c.lens,'authority',c.authority,'version',c.version) ||
     CASE WHEN u ? 'observedAt' THEN jsonb_build_object('observedAt',(
       SELECT max(e.payload->>'observed_at') FROM studio.studio_knowledge_evidence e
       WHERE e.location_id=j.location_id AND e.insight_id=c.id AND e.payload ? 'conversation_id' AND e.payload->>'conversation_role'='user'
     )) ELSE '{}'::jsonb END ORDER BY c.score DESC,c.id),'[]') INTO candidates
   FROM studio.studio_knowledge_candidates(j.location_id,j.payload->>'app',j.created_by_clerk_user_id,subject.id,f->>'statement',NULL,4) c;
   IF code_meta IS NOT NULL THEN
     SELECT coalesce(jsonb_agg(to_jsonb(k) ORDER BY k.stale DESC,k.score DESC,k.id),'[]') INTO candidates FROM (
       SELECT i.id,left(i.statement,600) AS statement,i.lens,i.authority,i.version,
         NOT studio.studio_knowledge_code_current(i.location_id,i.id) AS stale,
         ts_rank(i.statement_search,plainto_tsquery('pg_catalog.english',f->>'statement')) AS score
       FROM studio.studio_knowledge_insights i
       WHERE i.location_id=j.location_id AND i.subject_id=subject.id AND i.status='approved'
         AND EXISTS (SELECT 1 FROM studio.studio_knowledge_code_freshness c WHERE c.location_id=i.location_id
           AND c.insight_id=i.id AND c.watch_id::text=code_watch AND c.feature_key=code_meta->>'key')
       ORDER BY (ts_rank(i.statement_search,plainto_tsquery('pg_catalog.english',f->>'statement'))>0) DESC,stale DESC,score DESC,i.id LIMIT 4
     ) k;
   END IF;
   citation:=jsonb_build_object('quote',f->>'quote','source_url',o.source_snapshot->'url','origin','hosted_extraction',
     'extraction_id',r.id,'outline_id',o.id,'source_version',o.source_version,'input_mode',o.input_mode,'input_id',o.input_id,
     'unit_id',u->>'id','unit_index',u->'unitIndex','evidence_type',u->>'evidenceType','original_unit_id',u->>'originalUnitId',
     'unit_char_start',offset_chars,'unit_char_end',offset_chars+char_length(f->>'quote'),
     'char_start',(u->>'startChar')::integer+offset_chars,'char_end',(u->>'startChar')::integer+offset_chars+char_length(f->>'quote'),
     'start_sec',u->'startSeconds','end_sec',u->'endSeconds','timing_precision','unit','basis',f#>'{curation,basis}');
   IF r.snapshot->>'evidenceVersion'='2' THEN
     citation:=citation||studio.studio_outline_evidence_span(f,r.snapshot->'units');
   END IF;
   IF u ? 'conversationId' THEN
     citation:=citation||jsonb_build_object('conversation_id',u->'conversationId','conversation_role',u->'conversationRole',
       'observed_at',u->'observedAt');
   END IF;
   IF code_meta IS NOT NULL THEN
     citation:=citation||jsonb_build_object('code_route',split_part(code_meta->>'key',':',2),'code_commit',code_meta->>'commit');
   END IF;
   findings:=findings||jsonb_build_array(jsonb_build_object('id',finding_id,'kind',f->>'kind','statement',f->>'statement',
     'suggestedTopic',f->>'suggestedTopic','basis',f#>>'{curation,basis}','citation',citation,'candidates',candidates));
  END LOOP;
 END LOOP;
 RETURN jsonb_build_object('actorId',j.created_by_clerk_user_id,'snapshot',jsonb_build_object('mode','knowledge_curate','outlineId',o.id,'source',o.source_snapshot,'subject',
   jsonb_build_object('id',subject.id,'name',subject.payload->>'name','topics',topics,'categories',categories),'totalUnits',total_units,
   'provenance',jsonb_strip_nulls(jsonb_build_object('authority',j.payload->>'authority','watchId',j.payload->>'watchId','applyNow',j.payload->'applyNow')),
   'findings',findings));
END $$;

CREATE OR REPLACE FUNCTION studio.studio_save_knowledge_curator(p_job uuid,p_worker text,p_lease uuid,p_auto_findings text[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j studio.studio_jobs%rowtype:=studio.studio_lock_knowledge_curator_job(p_job,p_worker,p_lease);
 r studio.studio_idea_reviews%rowtype; snap jsonb; d jsonb; f jsonb; c jsonb;
 subject uuid; source uuid; u uuid; evidence jsonb; authority text; finding_key text;
 inserted integer:=0; applied integer:=0; owner_applied integer:=0;
 apply_now boolean; route_parts text[]; code_path jsonb;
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
  code_path:=NULL;
  IF f#>>'{citation,code_route}' IS NOT NULL THEN
   route_parts:=string_to_array(trim(both '/' FROM f#>>'{citation,code_route}'),'/');
   IF cardinality(route_parts)=0 THEN route_parts:=ARRAY['Home']; END IF;
   IF cardinality(route_parts)>6 THEN route_parts:=route_parts[1:5]||array_to_string(route_parts[6:],'/'); END IF;
   code_path:=to_jsonb(route_parts)||to_jsonb(CASE d->>'lens'
     WHEN 'feature' THEN 'Overview' WHEN 'how_to' THEN 'How it works' WHEN 'change' THEN 'History'
     WHEN 'problem' THEN 'Open items' ELSE 'Implementation' END);
  END IF;
  finding_key:='curate:'||subject::text||':'||(f->>'id');
  evidence:=jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('authority',authority,
    'watchId',snap#>'{provenance,watchId}','sourceId',source))||jsonb_build_object('citation',f->'citation'));
  INSERT INTO studio.studio_knowledge_sources(location_id,id,payload,total_units,covered_units)
   VALUES(r.location_id,source,jsonb_build_object('id',source,'title',snap#>'{source,title}','url',snap#>'{source,url}',
     'origin','hosted_extraction','coverage_origin','extraction_ranges','created_at',clock_timestamp()),(snap->>'totalUnits')::integer,0)
   ON CONFLICT(location_id,id) DO NOTHING;
  INSERT INTO studio.studio_knowledge_updates(location_id,subject_id,action,target_insight_id,target_version,
    proposed_statement,proposed_kind,proposed_lens,proposed_category,proposed_topic_path,proposed_entities,evidence_refs,reasoning,authority,
    produced_by_job_id,model,idempotency_key)
   VALUES(r.location_id,subject,d->>'action',(c->>'id')::uuid,(c->>'version')::bigint,
    f->>'statement',f->>'kind',d->>'lens',studio.studio_knowledge_category(d->'category'),coalesce(code_path,d->'topic_path'),d->'entities',evidence,btrim(d->>'reasoning'),authority,r.job_id,r.model,finding_key)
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

CREATE OR REPLACE FUNCTION studio.studio_record_learn_effects(
 p_run studio.studio_knowledge_learn_projects,p_job uuid,p_effects jsonb
) RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE item jsonb; area_id uuid; source_id uuid; target studio.studio_knowledge_insights%rowtype;
 question_limit integer; proposed_action text; area_result jsonb; key text;
BEGIN
 IF jsonb_typeof(p_effects) IS DISTINCT FROM 'object' OR octet_length(p_effects::text)>105000 THEN
   RAISE EXCEPTION 'Invalid Learn project checkpoint' USING ERRCODE='22023'; END IF;
 IF p_effects ? 'core' THEN
   INSERT INTO studio.studio_knowledge_learn_core(location_id,subject_id,run_id,core)
   VALUES(p_run.location_id,p_run.subject_id,p_run.run_id,p_effects->'core') ON CONFLICT DO NOTHING;
 END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(coalesce(p_effects->'areas','[]')) LOOP
   area_id:=studio.studio_knowledge_child_topic(p_run.location_id,p_run.subject_id,p_run.subject_id,item->>'name',p_run.app,p_run.actor_id);
   INSERT INTO studio.studio_knowledge_learn_areas(location_id,subject_id,topic_id,name,result)
   VALUES(p_run.location_id,p_run.subject_id,area_id,item->>'name',jsonb_build_object('area',item))
   ON CONFLICT(location_id,topic_id) DO UPDATE SET result=studio_knowledge_learn_areas.result||excluded.result,name=excluded.name;
 END LOOP;
 UPDATE studio.studio_knowledge_learn_areas SET stale=true
 WHERE location_id=p_run.location_id AND subject_id=p_run.subject_id AND (p_effects->'stale') ? name;
 IF p_effects ? 'card' THEN
   area_result:=p_effects->'card';
   UPDATE studio.studio_knowledge_learn_areas
   SET result=result||jsonb_build_object('card',area_result->'card','partial',area_result->'partial','reason',area_result->'reason'),
     stale=coalesce((area_result->>'partial')::boolean,true),commit_sha=area_result->>'commit'
   WHERE location_id=p_run.location_id AND subject_id=p_run.subject_id AND name=area_result->>'name'
   RETURNING topic_id INTO area_id;
 END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(coalesce(p_effects->'facts','[]')) LOOP
   IF char_length(item->>'statement') BETWEEN 1 AND 1200 AND item->>'path' ~ '^(identity|offer|audienceMarket|brandVoice)\.[A-Za-z0-9.]{1,140}$' THEN
     PERFORM studio.studio_record_learn_takeaway(p_run.location_id,p_run.subject_id,p_run.app,p_run.actor_id,item->>'statement',
       jsonb_build_object('type','profile','path',item->>'path','version',item->'version'),
       CASE split_part(item->>'path','.',1) WHEN 'audienceMarket' THEN 'audience' WHEN 'offer' THEN 'offer' ELSE 'positioning' END);
   END IF;
 END LOOP;
 SELECT 15-count(*) FILTER (WHERE body->>'runId'=p_run.run_id::text)
 INTO question_limit FROM studio.studio_knowledge_learn_questions WHERE location_id=p_run.location_id AND subject_id=p_run.subject_id;
 IF question_limit>0 THEN
   INSERT INTO studio.studio_knowledge_learn_questions(location_id,subject_id,topic_id,area,identity,body)
   SELECT p_run.location_id,p_run.subject_id,coalesce(area_id,p_run.subject_id),area_result->>'name',
     md5(coalesce(q.value->>'profilePath',lower(btrim(q.value->>'text')))),q.value||jsonb_build_object('runId',p_run.run_id)
   FROM jsonb_array_elements(coalesce(p_effects->'questions','[]')) AS q(value)
   WHERE char_length(q.value->>'text') BETWEEN 1 AND 300 AND char_length(q.value->>'why') BETWEEN 1 AND 400
   LIMIT question_limit
   ON CONFLICT(location_id,subject_id,identity) DO NOTHING;
 END IF;
 IF area_id IS NULL OR NOT p_effects ? 'updates' THEN RETURN; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p_effects->'updates') LOOP
   proposed_action:=item->>'action';
   IF proposed_action NOT IN ('add','corroborate','revise','contradict') OR
      coalesce(char_length(item->>'statement'),0) NOT BETWEEN 1 AND 1200 OR
      coalesce(char_length(item#>>'{citation,quote}'),0) NOT BETWEEN 1 AND 2000 THEN CONTINUE; END IF;
   target:=NULL;
   IF proposed_action<>'add' THEN
     SELECT * INTO target FROM studio.studio_knowledge_insights
     WHERE location_id=p_run.location_id AND subject_id=p_run.subject_id AND status='approved'
       AND id=(item->>'existingId')::uuid AND version=(item->>'version')::bigint;
     IF NOT FOUND THEN CONTINUE; END IF;
   ELSIF EXISTS(SELECT 1 FROM studio.studio_knowledge_insights WHERE location_id=p_run.location_id
      AND subject_id=p_run.subject_id AND status='approved' AND lower(statement)=lower(item->>'statement')) THEN CONTINUE;
   END IF;
   key:='learn-project:'||p_run.subject_id||':'||md5((item->>'statement')||':'||coalesce(target.id::text,''));
   IF EXISTS(SELECT 1 FROM studio.studio_knowledge_updates WHERE location_id=p_run.location_id AND idempotency_key=key) THEN CONTINUE; END IF;
   source_id:=studio.studio_ensure_learn_source(p_run.location_id,area_id,p_run.app,p_run.actor_id,'Local project');
   INSERT INTO studio.studio_knowledge_updates(location_id,subject_id,topic_id,action,target_insight_id,target_version,
     proposed_statement,proposed_kind,proposed_lens,proposed_category,evidence_refs,reasoning,authority,produced_by_job_id,idempotency_key,unconfirmed)
   VALUES(p_run.location_id,p_run.subject_id,area_id,proposed_action,target.id,target.version,item->>'statement',
     'claim',item->>'lens',studio.studio_knowledge_category(item->'category'),jsonb_build_array(jsonb_build_object('sourceId',source_id,'authority','internal','citation',item->'citation')),
     item->>'reason','internal',p_job,key,coalesce((item->>'unconfirmed')::boolean,false)) ON CONFLICT DO NOTHING;
 END LOOP;
END $$;

-- Owner-authored entries carry their own provenance and commit as one idempotent command.
CREATE FUNCTION studio.studio_record_owner_knowledge(
 p_location text,p_app text,p_user text,p_request uuid,p_subject uuid,p_name text,p_takeaways jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE request_body jsonb; result jsonb; v_topic uuid; takeaway_id uuid; source_id uuid;
 takeaway_ids uuid[]:='{}'; item jsonb; citation jsonb; statement text; title text; category text;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
 IF jsonb_typeof(p_takeaways) IS DISTINCT FROM 'array' OR octet_length(p_takeaways::text)>48000 THEN
   RAISE EXCEPTION 'Invalid owner takeaways' USING ERRCODE='22023';
 END IF;
 IF jsonb_array_length(p_takeaways) NOT BETWEEN 1 AND 12 THEN
   RAISE EXCEPTION 'Supply one to twelve owner takeaways' USING ERRCODE='22023';
 END IF;
 request_body:=jsonb_build_object('action','owner_takeaways','app',p_app,'actor',p_user,'subjectId',p_subject,
   'name',p_name,'takeaways',p_takeaways);
 result:=studio.studio_knowledge_request_replay(p_location,p_request,request_body);
 IF result IS NOT NULL THEN RETURN result; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-tree:'||p_location,0));
 v_topic:=studio.studio_knowledge_child_topic(p_location,p_subject,p_subject,p_name,p_app,p_user);
 IF EXISTS (SELECT 1 FROM studio.studio_knowledge_learn_areas a WHERE a.location_id=p_location AND a.topic_id=v_topic
            AND coalesce(jsonb_array_length(a.result#>'{area,pages}'),0)>0) THEN
   RAISE EXCEPTION 'This topic is already a page' USING ERRCODE='22023';
 END IF;
 UPDATE studio.studio_knowledge_topics t SET payload=t.payload||'{"kind":"aspect"}' WHERE t.location_id=p_location AND t.id=v_topic;
 FOR item IN SELECT value FROM jsonb_array_elements(p_takeaways) LOOP
   statement:=btrim(item->>'statement');
   category:=studio.studio_knowledge_category(item->'category');
   IF jsonb_typeof(item->'statement') IS DISTINCT FROM 'string' OR char_length(statement) NOT BETWEEN 1 AND 4000
     OR statement !~ '[^[:space:]]' OR jsonb_typeof(item->'citations') IS DISTINCT FROM 'array' THEN
     RAISE EXCEPTION 'Each takeaway needs a statement and citations' USING ERRCODE='22023';
   END IF;
   IF jsonb_array_length(item->'citations') NOT BETWEEN 1 AND 8 THEN
     RAISE EXCEPTION 'Each takeaway needs one to eight citations' USING ERRCODE='22023';
   END IF;
   takeaway_id:=gen_random_uuid();
   FOR citation IN SELECT value FROM jsonb_array_elements(item->'citations') LOOP
     title:=btrim(citation->>'title');
     IF jsonb_typeof(citation) IS DISTINCT FROM 'object'
       OR citation-ARRAY['title','quote','source_url','pathLine','type','path','version']<>'{}'
       OR jsonb_typeof(citation->'title') IS DISTINCT FROM 'string' OR char_length(title) NOT BETWEEN 1 AND 160
       OR jsonb_typeof(citation->'quote') IS DISTINCT FROM 'string'
       OR char_length(btrim(citation->>'quote')) NOT BETWEEN 1 AND 1200 THEN
       RAISE EXCEPTION 'Invalid owner citation' USING ERRCODE='22023';
     END IF;
     source_id:=md5('knowledge-owner-source:'||p_location||':'||v_topic||':'||title)::uuid;
     INSERT INTO studio.studio_records(location_id,id,kind,title,payload,created_by_clerk_user_id)
     VALUES(p_location,source_id,'reference',title,'{"origin":"owner_authored"}',p_user)
     ON CONFLICT(location_id,id) DO NOTHING;
     INSERT INTO studio.studio_knowledge_sources(location_id,id,payload,total_units,covered_units)
     VALUES(p_location,source_id,jsonb_build_object('id',source_id,'title',title,'origin','owner_authored'),1,1)
     ON CONFLICT(location_id,id) DO NOTHING;
     IF NOT takeaway_id=ANY(takeaway_ids) THEN
       INSERT INTO studio.studio_knowledge_insights(location_id,id,source_id,topic_id,status,statement,payload,authority,valid_from)
       VALUES(p_location,takeaway_id,source_id,v_topic,'approved',statement,jsonb_strip_nulls(jsonb_build_object(
         'id',takeaway_id,'kind','claim','origin','owner_authored','category',category,
         'created_by_clerk_user_id',p_user,'created_at',clock_timestamp())),'internal',clock_timestamp());
       takeaway_ids:=array_append(takeaway_ids,takeaway_id);
     END IF;
     INSERT INTO studio.studio_knowledge_evidence(location_id,id,insight_id,source_id,payload,authority)
     VALUES(p_location,gen_random_uuid(),takeaway_id,source_id,citation-'title','internal');
   END LOOP;
   PERFORM studio.studio_knowledge_update_audit(p_location,p_app,p_user,p_request,NULL,takeaway_id,'create',NULL,'{"origin":"owner_authored"}');
 END LOOP;
 PERFORM studio.studio_mark_knowledge_briefs_stale(p_location,ARRAY[v_topic]);
 result:=jsonb_build_object('topicId',v_topic,'takeawayIds',takeaway_ids);
 INSERT INTO studio.studio_knowledge_commands(location_id,request_id,insight_id,request,result)
 VALUES(p_location,p_request,takeaway_ids[1],request_body,result);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION studio.studio_record_owner_knowledge(text,text,text,uuid,uuid,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.studio_record_owner_knowledge(text,text,text,uuid,uuid,text,jsonb) TO service_role;
