BEGIN;

ALTER TABLE studio.studio_agent_turns ADD COLUMN research_scope text NOT NULL DEFAULT 'internal'
  CHECK (research_scope IN ('internal','internal_and_web'));

-- Use the same English full text and trigram indexes as candidate retrieval. Topic matching also
-- includes topics reached through matched takeaways, so vocabulary inside a topic can find its layers.
DO $migration$
DECLARE ext text;
BEGIN
 SELECT n.nspname INTO STRICT ext FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace WHERE e.extname='pg_trgm';
 EXECUTE format($definition$
 CREATE FUNCTION studio.studio_search_knowledge(p_location text,p_query text,p_subject uuid,p_lens text)
 RETURNS jsonb LANGUAGE sql STABLE SET search_path='' SET pg_trgm.similarity_threshold='0.25' AS $fn$
 WITH query AS (SELECT plainto_tsquery('pg_catalog.english',left(p_query,120)) AS q, left(p_query,120) AS phrase),
 matches AS MATERIALIZED (
   SELECT i.*, ts_rank(i.statement_search,q,32)+%1$I.similarity(i.statement,phrase) AS rank
   FROM studio.studio_knowledge_insights i CROSS JOIN query
   WHERE i.location_id=p_location AND i.status='approved' AND i.superseded_by IS NULL
     AND (p_subject IS NULL OR i.subject_id=p_subject) AND (p_lens IS NULL OR i.lens=p_lens)
     AND (i.statement_search @@ q OR i.statement OPERATOR(%1$I.%%) phrase)
   ORDER BY rank DESC,i.id LIMIT 40
 ), layers AS (
   SELECT t.id,coalesce(t.subject_id,t.id) AS subject, left(t.payload->>'name',120) AS name,
     left(b.headline,120) AS headline,left(b.summary,600) AS summary,b.stale,
     (CASE WHEN t.id=p_subject THEN 10 ELSE 0 END + ts_rank(to_tsvector('pg_catalog.english',t.payload->>'name'),q)
      + %1$I.similarity(t.payload->>'name',phrase) + coalesce((SELECT max(m.rank) FROM matches m WHERE m.topic_id=t.id OR m.subject_id=t.id),0)) AS rank
   FROM studio.studio_knowledge_topics t JOIN studio.studio_knowledge_briefs b ON b.location_id=t.location_id AND b.topic_id=t.id CROSS JOIN query
   WHERE t.location_id=p_location AND (p_subject IS NULL OR ((t.id=p_subject OR t.subject_id=p_subject) AND EXISTS (
       SELECT 1 FROM studio.studio_knowledge_topics root WHERE root.location_id=p_location AND root.id=p_subject AND root.payload ? 'subject')))
     AND (b.headline<>'' OR b.summary<>'')
     AND (t.id=p_subject OR to_tsvector('pg_catalog.english',t.payload->>'name') @@ q OR (t.payload->>'name') OPERATOR(%1$I.%%) phrase
       OR EXISTS (SELECT 1 FROM matches m WHERE m.topic_id=t.id OR m.subject_id=t.id))
   ORDER BY rank DESC,t.id LIMIT 2
 ), cited AS (
   SELECT m.id,m.rank,left(m.statement,280) AS statement,m.subject_id,m.topic_id,m.lens,m.authority,e.*,
     (coalesce(m.authority,'') NOT IN ('official','internal') AND NOT EXISTS (
       SELECT 1 FROM studio.studio_knowledge_evidence x WHERE x.location_id=p_location AND x.insight_id=m.id AND x.authority IN ('official','internal')
     ) AND (m.payload->>'unverified'='true' OR m.payload#>>'{curation,basis}'='speaker_claim' OR m.payload->>'kind'='claim' OR EXISTS (
       SELECT 1 FROM studio.studio_knowledge_evidence x WHERE x.location_id=p_location AND x.insight_id=m.id AND x.payload->>'basis'='speaker_claim'
     ))) IS TRUE AS unverified,
     coalesce((SELECT jsonb_agg(x.item) FROM (
       SELECT jsonb_build_object('name',left(n.name,100),'role',l.role) AS item
       FROM studio.studio_knowledge_insight_entities l JOIN studio.studio_knowledge_entities n
         ON n.location_id=l.location_id AND n.id=l.entity_id
       WHERE l.location_id=p_location AND l.insight_id=m.id ORDER BY l.role,n.id LIMIT 3
     ) x),'[]') AS entities
   FROM matches m CROSS JOIN LATERAL (
     SELECT x.id AS evidence_id,s.id AS source_id,left(s.title,140) AS title,left(x.payload->>'quote',450) AS quote,
       CASE WHEN x.payload->>'start_sec' ~ '^[0-9]{1,9}(\.[0-9]{1,6})?$' THEN (x.payload->>'start_sec')::numeric END AS at
     FROM studio.studio_knowledge_evidence x JOIN studio.studio_records s
       ON s.location_id=x.location_id AND s.id=x.source_id AND s.kind='reference' AND NOT s.archived
     WHERE x.location_id=p_location AND x.insight_id=m.id AND nullif(btrim(x.payload->>'quote'),'') IS NOT NULL
       AND x.payload->>'source_version'=s.version::text
     ORDER BY CASE x.authority WHEN 'internal' THEN 0 WHEN 'official' THEN 1 WHEN 'expert' THEN 2 ELSE 3 END,x.id LIMIT 1
   ) e ORDER BY m.rank DESC,m.id LIMIT 6
 )
 SELECT jsonb_build_object('layers',coalesce((SELECT jsonb_agg(to_jsonb(l)-'rank' ORDER BY l.rank DESC,l.id) FROM layers l),'[]'),
   'takeaways',coalesce((SELECT jsonb_agg(to_jsonb(c)-'rank' ORDER BY c.rank DESC,c.id) FROM cited c),'[]'));
 $fn$;
 $definition$,ext);
END $migration$;

CREATE FUNCTION studio.studio_consumer_research_subject(p_location text,p_phrase text,p_matches jsonb)
RETURNS uuid LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT t.id FROM studio.studio_knowledge_topics t
 WHERE t.location_id=p_location AND t.payload ? 'subject' AND (
   t.id::text IN (p_matches#>>'{layers,0,subject}',p_matches#>>'{takeaways,0,subject_id}')
   OR to_tsvector('pg_catalog.english',p_phrase) @@ plainto_tsquery('pg_catalog.english',t.payload->>'name')
   OR t.payload#>'{subject,is_our_business}'='true')
 ORDER BY (to_tsvector('pg_catalog.english',p_phrase) @@ plainto_tsquery('pg_catalog.english',t.payload->>'name')) DESC,
   (t.id::text=coalesce(p_matches#>>'{layers,0,subject}',p_matches#>>'{takeaways,0,subject_id}','')) DESC,t.id
 LIMIT 1
$$;

CREATE FUNCTION studio.studio_our_business_context(p_location text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object('subjectId',t.id,'name',left(t.payload->>'name',120),'summary',left(b.summary,600),
   'brief',left(regexp_replace(b.brief,'\[t:([0-9a-f-]{36})\]','\1','gi'),2500),'stale',b.stale)
 FROM studio.studio_knowledge_topics t JOIN studio.studio_knowledge_briefs b ON b.location_id=t.location_id AND b.topic_id=t.id
 WHERE t.location_id=p_location AND t.payload#>'{subject,is_our_business}'='true'
   AND (b.summary<>'' OR b.brief<>'')
$$;

CREATE FUNCTION studio.studio_consumer_business_profile(p_location text) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE facts jsonb;
BEGIN
 SELECT jsonb_object_agg(f.key,left(d.payload#>>f.path,400)) INTO facts
 FROM public.settings_documents d
 CROSS JOIN (VALUES ('summary',ARRAY['identity','summary','value']),('offer',ARRAY['offer','description','value']),
   ('audience',ARRAY['audienceMarket','audience','value']),('tone',ARRAY['brandVoice','tone','value'])) f(key,path)
 WHERE d.scope_type::text='LOCATION' AND d.scope_id=p_location AND d.domain='location.business'
   AND d.payload#>>(f.path[1:2]||ARRAY['status'])='known' AND d.payload#>>f.path IS NOT NULL;
 RETURN facts;
END $$;

-- Reuse the evidence turn's membership, ownership, replay and passage checks under the same lock.
CREATE FUNCTION studio.studio_agent_begin_scoped_turn(p_location text,p_app text,p_actor text,p_record uuid,p_turn uuid,
 p_message text,p_provider text,p_target integer,p_selection jsonb,p_evidence uuid[],p_scope text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE prior text; begun jsonb;
BEGIN
 IF p_scope IS NULL OR p_scope NOT IN ('internal','internal_and_web') THEN RAISE EXCEPTION 'Invalid research scope' USING ERRCODE='22023'; END IF;
 PERFORM studio.studio_lock_location_member(p_location,p_app,p_actor);
 PERFORM pg_advisory_xact_lock(hashtextextended('agent:'||p_location||':'||p_record::text,0));
 SELECT research_scope INTO prior FROM studio.studio_agent_turns WHERE id=p_turn;
 IF FOUND AND prior<>p_scope THEN RAISE EXCEPTION 'Message research scope already used' USING ERRCODE='23505'; END IF;
 begun:=studio.studio_agent_begin_evidence_turn(p_location,p_app,p_actor,p_record,p_turn,p_message,p_provider,p_target,p_selection,p_evidence);
 IF prior IS NULL AND p_scope='internal_and_web' THEN
   UPDATE studio.studio_agent_turns SET research_scope=p_scope WHERE id=p_turn AND location_id=p_location;
 END IF;
 RETURN begun;
END $$;

ALTER FUNCTION studio.studio_build_selected_text_snapshot(text,jsonb,text,text) RENAME TO studio_build_snapshot_before_consumers;
CREATE FUNCTION studio.studio_build_selected_text_snapshot(p_location_id text,p_selection jsonb,p_focus text,p_workflow text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE snap jsonb; business jsonb; scope text; topics jsonb; turn studio.studio_agent_turns%rowtype; prior jsonb; matches jsonb; phrase text;
BEGIN
 snap:=studio.studio_build_snapshot_before_consumers(p_location_id,p_selection,p_focus,p_workflow);
 IF p_workflow NOT IN ('idea_review','script_brief') THEN RETURN snap; END IF;
 business:=studio.studio_our_business_context(p_location_id);
 -- The old SQL snapshots already impose bounds. Fit optional context without shrinking existing evidence.
 IF business IS NOT NULL AND octet_length((snap||jsonb_build_object('ourBusiness',business))::text)>22000 THEN
   business:=business-'brief';
 END IF;
 IF business IS NOT NULL AND octet_length((snap||jsonb_build_object('ourBusiness',business))::text)<=22000 THEN
   snap:=snap||jsonb_build_object('ourBusiness',business);
   IF NOT snap ? 'profile' THEN
     snap:=snap||jsonb_build_object('profile',studio.studio_consumer_business_profile(p_location_id));
   END IF;
 END IF;
 IF snap->>'mode'='studio_agent' THEN
   SELECT * INTO turn FROM studio.studio_agent_turns WHERE id=(snap#>>'{operation,turnId}')::uuid AND location_id=p_location_id;
   SELECT r.snapshot INTO prior FROM studio.studio_idea_reviews r
   WHERE r.location_id=p_location_id AND r.snapshot#>>'{operation,turnId}'=turn.id::text
     AND r.snapshot->>'mode'='studio_agent' ORDER BY r.created_at,r.id LIMIT 1;
   scope:=turn.research_scope;
   IF scope='internal_and_web' AND (snap#>>'{operation,round}')::int>1 THEN
     SELECT j.result->'webSources' INTO matches FROM studio.studio_idea_reviews r
     JOIN studio.studio_jobs j ON j.location_id=r.location_id AND j.id=r.job_id
     WHERE r.location_id=p_location_id AND r.snapshot#>>'{operation,turnId}'=turn.id::text
       AND r.snapshot#>>'{operation,round}'='1' AND j.result ? 'webSources';
     IF matches IS NOT NULL AND octet_length((snap||jsonb_build_object('webSources',matches))::text)<=23000 THEN
       snap:=snap||jsonb_build_object('webSources',matches);
     END IF;
   END IF;
   IF (prior IS NOT NULL AND NOT prior ? 'knowledgeConsumerVersion') OR
      (prior IS NULL AND scope='internal' AND EXISTS (
       SELECT 1 FROM studio.studio_devices d WHERE d.location_id=p_location_id AND d.app=turn.actor_app
         AND d.created_by=turn.created_by_clerk_user_id AND d.revoked_at IS NULL
      ) AND NOT EXISTS (
       SELECT 1 FROM studio.studio_devices d WHERE d.location_id=p_location_id AND d.app=turn.actor_app
         AND d.created_by=turn.created_by_clerk_user_id AND d.revoked_at IS NULL AND d.report->>'knowledgeWebResearchVersion'='1'
      )) THEN RETURN snap-'ourBusiness'; END IF;
   snap:=snap||jsonb_build_object('knowledgeConsumerVersion',1,'contract',4);
   IF turn.evidence_choice IS NOT NULL THEN
     snap:=jsonb_set(snap,'{observations,0,result,note}',to_jsonb('Use the owner-selected source passages and approved internal Knowledge. Cite only supplied evidence IDs.'::text));
   END IF;
 ELSE
   scope:=p_selection#>>'{0,researchScope}';
 END IF;
 IF scope='internal_and_web' THEN
   phrase:=left(coalesce(nullif(snap->>'message',''),nullif(p_focus,''),snap#>>'{ideas,0,title}',''),120);
   matches:=studio.studio_search_knowledge(p_location_id,phrase,NULL,NULL);
   snap:=snap||jsonb_build_object('researchScope',scope,
     'researchSubjectId',coalesce(prior->'researchSubjectId',to_jsonb(studio.studio_consumer_research_subject(p_location_id,phrase,matches))));
   IF octet_length((snap||jsonb_build_object('researchTopics',matches->'layers'))::text)<=23000 THEN
     snap:=snap||jsonb_build_object('researchTopics',matches->'layers');
   END IF;
 END IF;
 IF octet_length(snap::text)>24000 THEN RAISE EXCEPTION 'Creation inputs exceed the bounded review size' USING ERRCODE='22023'; END IF;
 RETURN snap;
END $$;

CREATE FUNCTION studio.studio_stamp_knowledge_consumer_prompt() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF NEW.snapshot->>'knowledgeConsumerVersion'='1' THEN NEW.prompt_version:='studio.agent.v5';
 ELSIF NEW.snapshot ? 'ourBusiness' OR NEW.snapshot->>'researchScope'='internal_and_web' THEN
   NEW.prompt_version:=CASE NEW.prompt_version
      WHEN 'studio.creation.v1' THEN 'studio.creation.v2'
      WHEN 'studio.idea-review.v2' THEN 'studio.idea-review.v3'
      WHEN 'studio.script-brief.v2' THEN 'studio.script-brief.v3'
      ELSE NEW.prompt_version END;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER studio_text_prompt_version_zz_consumers BEFORE INSERT ON studio.studio_idea_reviews
FOR EACH ROW EXECUTE FUNCTION studio.studio_stamp_knowledge_consumer_prompt();

CREATE OR REPLACE FUNCTION studio.studio_agent_record_step(p_location text,p_app text,p_actor text,p_turn uuid,p_round integer,p_review uuid,p_observation jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE t studio.studio_agent_turns%rowtype; run studio.studio_idea_reviews%rowtype;
BEGIN
  PERFORM studio.studio_lock_location_member(p_location,p_app,p_actor);
  SELECT * INTO t FROM studio.studio_agent_turns WHERE id=p_turn AND location_id=p_location AND actor_app=p_app AND created_by_clerk_user_id=p_actor FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Message unavailable' USING ERRCODE='40001'; END IF;
  IF t.status<>'running' OR jsonb_array_length(t.rounds)>=p_round THEN RETURN to_jsonb(t); END IF;
  IF p_round NOT BETWEEN 1 AND 4 OR jsonb_array_length(t.rounds)<>p_round-1 THEN RAISE EXCEPTION 'Round out of order' USING ERRCODE='40001'; END IF;
  SELECT * INTO run FROM studio.studio_idea_reviews WHERE id=p_review AND location_id=p_location AND actor_app=p_app AND created_by_clerk_user_id=p_actor
    AND workflow='script_brief' AND prompt_version IN ('studio.agent.v1','studio.agent.v2','studio.agent.v3','studio.agent.v4','studio.agent.v5') AND snapshot#>>'{operation,turnId}'=p_turn::text
    AND snapshot#>>'{operation,round}'=p_round::text AND result IS NOT NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Round result unavailable' USING ERRCODE='40001'; END IF;
  IF run.result->>'step'='tool' THEN
    IF p_observation IS NULL OR jsonb_typeof(p_observation)<>'object' OR octet_length(p_observation::text)>5000 OR p_round>=4 THEN
      RAISE EXCEPTION 'Invalid tool observation' USING ERRCODE='22023';
    END IF;
    UPDATE studio.studio_agent_turns SET updated_at=clock_timestamp(),
      rounds=rounds||jsonb_build_array(jsonb_build_object('round',p_round,'reviewId',p_review,'tool',run.result->'tool','observation',p_observation))
      WHERE id=t.id RETURNING * INTO t;
  ELSIF p_observation->>'lengthRevision'='true' THEN
    -- The reply missed the requested length by a meaningful margin: keep the turn running and ask once more with the measured gap.
    IF jsonb_typeof(p_observation)<>'object' OR octet_length(p_observation::text)>5000 OR p_round>3 THEN
      RAISE EXCEPTION 'Invalid length revision' USING ERRCODE='22023';
    END IF;
    UPDATE studio.studio_agent_turns SET updated_at=clock_timestamp(),
      rounds=rounds||jsonb_build_array(jsonb_build_object('round',p_round,'reviewId',p_review,'tool',NULL,'observation',p_observation))
      WHERE id=t.id RETURNING * INTO t;
  ELSE
    UPDATE studio.studio_agent_turns SET status='done',updated_at=clock_timestamp(),
      rounds=rounds||jsonb_build_array(jsonb_build_object('round',p_round,'reviewId',p_review,'tool',NULL,'observation',NULL)),
      result=run.result-'step'-'tool' WHERE id=t.id RETURNING * INTO t;
  END IF;
  RETURN to_jsonb(t);
END;
$$;

CREATE OR REPLACE FUNCTION studio.studio_agent_keep_original(p_location text,p_app text,p_actor text,p_turn uuid,p_round integer,p_review uuid,p_summary text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE t studio.studio_agent_turns%rowtype; run studio.studio_idea_reviews%rowtype; last_round jsonb;
BEGIN
  PERFORM studio.studio_lock_location_member(p_location,p_app,p_actor);
  SELECT * INTO t FROM studio.studio_agent_turns WHERE id=p_turn AND location_id=p_location AND actor_app=p_app AND created_by_clerk_user_id=p_actor FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Message unavailable' USING ERRCODE='40001'; END IF;
  IF t.status<>'running' THEN RETURN to_jsonb(t); END IF;
  IF p_round NOT BETWEEN 2 AND 4 OR jsonb_array_length(t.rounds)<>p_round-1 THEN RAISE EXCEPTION 'Round out of order' USING ERRCODE='40001'; END IF;
  IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(t.rounds) r WHERE r->'observation'->>'lengthRevision'='true' AND r->>'reviewId'=p_review::text) THEN
    RAISE EXCEPTION 'No length revision to fall back from' USING ERRCODE='40001';
  END IF;
  SELECT * INTO run FROM studio.studio_idea_reviews WHERE id=p_review AND location_id=p_location AND actor_app=p_app AND created_by_clerk_user_id=p_actor
    AND workflow='script_brief' AND prompt_version IN ('studio.agent.v1','studio.agent.v2','studio.agent.v3','studio.agent.v4','studio.agent.v5') AND snapshot#>>'{operation,turnId}'=p_turn::text
    AND result IS NOT NULL AND result->>'step'='reply';
  IF NOT FOUND THEN RAISE EXCEPTION 'Original reply unavailable' USING ERRCODE='40001'; END IF;
  UPDATE studio.studio_agent_turns SET status='done',updated_at=clock_timestamp(),
    rounds=rounds||jsonb_build_array(jsonb_build_object('round',p_round,'reviewId',p_review,'tool',NULL,'observation',jsonb_build_object('untrusted',true,'items','[]'::jsonb,'summary',left(p_summary,200)))),
    result=run.result-'step'-'tool' WHERE id=t.id RETURNING * INTO t;
  RETURN to_jsonb(t);
END;
$$;

CREATE OR REPLACE FUNCTION studio.studio_apply_script_brief(p_location_id text, p_actor_app text, p_clerk_user_id text, p_review_id uuid, p_request_id uuid, p_expected_version bigint, p_confirm_replace boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare run studio.studio_idea_reviews%rowtype; application studio.studio_script_brief_applications%rowtype;
  r studio.studio_records%rowtype; v_request jsonb; v_result jsonb; item jsonb;
begin
  perform studio.studio_lock_location_member(p_location_id,p_actor_app,p_clerk_user_id);
  if p_review_id is null or p_request_id is null or p_expected_version is null or p_expected_version<1 or p_confirm_replace is distinct from true then
    raise exception 'Explicit script replacement confirmation required' using errcode='22023'; end if;
  v_request := jsonb_build_object('reviewId',p_review_id,'version',p_expected_version,'confirm',p_confirm_replace,'app',p_actor_app,'actor',p_clerk_user_id);
  select * into run from studio.studio_idea_reviews where id=p_review_id and location_id=p_location_id and workflow='script_brief' for update;
  if not found then raise exception 'Script brief not found' using errcode='22023'; end if;
  select * into application from studio.studio_script_brief_applications where location_id=p_location_id and request_id=p_request_id;
  if found then
    if application.request is distinct from v_request then raise exception 'Application request already used' using errcode='23505'; end if;
    return application.result;
  end if;
  if exists(select 1 from studio.studio_script_brief_applications where review_id=run.id) then
    raise exception 'This brief was already applied' using errcode='40001'; end if;
  if run.result is null or run.stale_at_completion is distinct from false or run.prompt_version not in ('studio.script-brief.v1','studio.script-brief.v2','studio.script-brief.v3')
    or jsonb_array_length(run.snapshot->'ideas')<>1 then raise exception 'A current completed brief is required' using errcode='40001'; end if;
  perform studio.studio_validate_text_run_result('script_brief',run.result,run.snapshot);
  -- Lock every input in UUID order; any changed/deleted source blocks application.
  perform 1 from studio.studio_records rec where rec.location_id=p_location_id and rec.id in
    (select (i->>'id')::uuid from jsonb_array_elements(run.snapshot->'ideas') i union
     select (s->>'id')::uuid from jsonb_array_elements(run.snapshot->'ideas') i,jsonb_array_elements(i->'sources') s) order by rec.id for update;
  for item in select i from jsonb_array_elements(run.snapshot->'ideas') i union all
    select s from jsonb_array_elements(run.snapshot->'ideas') i,jsonb_array_elements(i->'sources') s loop
    if not exists(select 1 from studio.studio_records rec where rec.location_id=p_location_id and rec.id=(item->>'id')::uuid
      and rec.version=(item->>'version')::bigint) then raise exception 'An input changed; keep this historical draft and generate a fresh brief before applying' using errcode='40001'; end if;
  end loop;
  select * into r from studio.studio_records where location_id=p_location_id and id=(run.snapshot->'ideas'->0->>'id')::uuid;
  if r.kind<>'content' or r.archived or r.version<>p_expected_version or r.version<>(run.snapshot->'ideas'->0->>'version')::bigint
    or r.payload->>'stage' is distinct from 'idea' then raise exception 'Content changed; reload before applying' using errcode='40001'; end if;
  update studio.studio_records set payload=payload||jsonb_build_object('script',run.result->>'script','stage','script','approved',false),
    version=version+1,updated_at=clock_timestamp() where location_id=p_location_id and id=r.id;
  v_result := jsonb_build_object('reviewId',run.id,'recordId',r.id,'recordVersion',r.version+1);
  insert into studio.studio_script_brief_applications(location_id,review_id,record_id,request_id,actor_app,actor_clerk_user_id,
    previous_version,record_version,previous_script,previous_stage,previous_approved,request,result)
    values(p_location_id,run.id,r.id,p_request_id,p_actor_app,p_clerk_user_id,r.version,r.version+1,r.payload->'script',r.payload->'stage',r.payload->'approved',v_request,v_result);
  return v_result;
end; $$;

CREATE OR REPLACE FUNCTION studio.studio_save_creation(p_location text,p_app text,p_actor text,p_id uuid,p_version bigint,
  p_title text,p_patch jsonb,p_template_selected boolean,p_template_id uuid,p_source_id uuid,p_source_version bigint,p_review_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE current_record studio.studio_records%rowtype; prior studio.studio_idea_reviews%rowtype; saved jsonb;
BEGIN
  PERFORM studio.studio_lock_location_member(p_location,p_app,p_actor);
  PERFORM pg_advisory_xact_lock(hashtextextended('creation:'||p_location||':'||p_id::text,0));
  IF p_version>0 THEN
    SELECT * INTO current_record FROM studio.studio_records WHERE location_id=p_location AND id=p_id
      AND version=p_version AND kind='content' AND NOT archived AND payload#>>'{creation,schema}'='1' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Creation draft changed' USING ERRCODE='40001'; END IF;
  ELSE
    SELECT * INTO current_record FROM studio.studio_records WHERE location_id=p_location AND id=p_id FOR UPDATE;
    IF FOUND THEN
      IF current_record.created_by_clerk_user_id=p_actor AND current_record.kind='content'
        AND current_record.version=(CASE WHEN p_source_id IS NULL THEN 1 ELSE 2 END)
        AND current_record.title=btrim(p_title) AND current_record.payload-'linkedIds'=p_patch
        AND current_record.script_template_version_id IS NOT DISTINCT FROM p_template_id
        AND (p_source_id IS NULL OR current_record.payload->'linkedIds'=jsonb_build_array(p_source_id::text)) THEN
        RETURN to_jsonb(current_record);
      END IF;
      RAISE EXCEPTION 'Creation request already used' USING ERRCODE='23505';
    END IF;
    IF p_source_id IS NOT NULL THEN
      PERFORM 1 FROM studio.studio_records WHERE location_id=p_location AND id=p_source_id AND version=p_source_version
        AND kind='reference' AND NOT archived FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Reference changed' USING ERRCODE='40001'; END IF;
    END IF;
  END IF;
  IF p_review_id IS NOT NULL THEN
    SELECT * INTO prior FROM studio.studio_idea_reviews WHERE location_id=p_location AND id=p_review_id
      AND actor_app=p_app AND created_by_clerk_user_id=p_actor AND workflow='script_brief' AND prompt_version IN ('studio.creation.v1','studio.creation.v2')
      AND result IS NOT NULL AND stale_at_completion=false AND snapshot#>>'{ideas,0,id}'=p_id::text
      AND snapshot#>>'{ideas,0,version}'=p_version::text;
    IF NOT FOUND THEN RAISE EXCEPTION 'Review inputs changed' USING ERRCODE='40001'; END IF;
    PERFORM 1 FROM studio.studio_records s WHERE location_id=p_location
      AND id IN (SELECT (link->>'id')::uuid FROM jsonb_array_elements(prior.snapshot#>'{ideas,0,sources}') link)
      ORDER BY id FOR SHARE;
    PERFORM 1 FROM public.settings_documents d WHERE d.scope_type::text='LOCATION'
      AND d.scope_id=p_location AND d.domain='location.business' FOR SHARE;
    PERFORM 1 FROM studio.studio_knowledge_insights i JOIN studio.studio_knowledge_evidence e
      ON e.location_id=i.location_id AND e.insight_id=i.id
      WHERE e.location_id=p_location AND e.id::text IN (SELECT c->>'id' FROM jsonb_array_elements(prior.snapshot->'evidence') c)
      ORDER BY i.id,e.id FOR SHARE OF i,e;
    IF (studio.studio_build_selected_text_snapshot(p_location,prior.request->'selection','','script_brief')
      - CASE WHEN prior.prompt_version='studio.creation.v1' THEN 'ourBusiness' ELSE '' END) IS DISTINCT FROM prior.snapshot THEN
      RAISE EXCEPTION 'Review inputs changed' USING ERRCODE='40001';
    END IF;
  END IF;
  IF p_template_selected THEN
    saved:=studio.studio_save_content_template_selection(p_location,p_app,p_actor,p_id,p_title,p_patch,p_version,p_template_id);
  ELSE
    saved:=studio.studio_save_record(p_location,p_id,'content',p_title,p_patch,p_version,p_actor);
  END IF;
  IF p_version=0 AND p_source_id IS NOT NULL THEN
    PERFORM studio.studio_change_record_link(p_location,p_id,p_source_id,'add',1,p_app,p_actor);
    SELECT to_jsonb(r) INTO saved FROM studio.studio_records r WHERE location_id=p_location AND id=p_id;
  END IF;
  RETURN saved;
END;
$$;

CREATE OR REPLACE FUNCTION studio.studio_request_video_assembly(p_location_id text,p_actor_app text,p_clerk_user_id text,p_record_id uuid,p_options jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
declare rec studio.studio_records%rowtype; d studio.studio_devices%rowtype; j studio.studio_jobs%rowtype; script text; media jsonb; vo boolean; mu boolean; po boolean; why text; v studio.studio_voices%rowtype; vj jsonb; vids uuid[]; vopt jsonb; vcount integer; business jsonb; scope text; topics jsonb;
begin
 if p_options is null or jsonb_typeof(p_options)<>'object' or exists(select 1 from jsonb_object_keys(p_options) k where k not in ('voiceover','music','portrait','voice','researchScope'))
  or exists(select 1 from jsonb_each(p_options) e where e.key not in ('voice','researchScope') and jsonb_typeof(e.value)<>'boolean')
  or (p_options ? 'voice' and (jsonb_typeof(p_options->'voice')<>'object' or exists(select 1 from jsonb_object_keys(p_options->'voice') k where k not in ('voiceId','uploadIds'))
      or coalesce(p_options#>>'{voice,voiceId}','') !~ '^[0-9a-f-]{36}$'
      or (p_options->'voice' ? 'uploadIds' and (jsonb_typeof(p_options#>'{voice,uploadIds}')<>'array' or jsonb_array_length(p_options#>'{voice,uploadIds}')>200
          or exists(select 1 from jsonb_array_elements(p_options#>'{voice,uploadIds}') e where jsonb_typeof(e)<>'string' or e#>>'{}' !~ '^[0-9a-f-]{36}$'))))) then raise exception 'Invalid video options' using errcode='22023'; end if;
 scope:=coalesce(p_options->>'researchScope','internal');
 if scope not in ('internal','internal_and_web') then raise exception 'Invalid research scope' using errcode='22023'; end if;
 vo:=coalesce((p_options->>'voiceover')::boolean,false); mu:=coalesce((p_options->>'music')::boolean,false); po:=coalesce((p_options->>'portrait')::boolean,false);
 perform studio.studio_lock_location_member(p_location_id,p_actor_app,p_clerk_user_id);
 perform studio.studio_lock_ai_manager(p_location_id,p_actor_app,p_clerk_user_id);
 select * into rec from studio.studio_records where location_id=p_location_id and id=p_record_id and kind='content' for update;
 if not found then raise exception 'Content not found' using errcode='VA001'; end if;
 script:=btrim(coalesce(rec.payload->>'script',''));
 if char_length(script)<1 then raise exception 'No saved script' using errcode='VA002'; end if;
 if char_length(script)>20000 then raise exception 'Script too long' using errcode='VA003'; end if;
 select * into j from studio.studio_jobs where location_id=p_location_id and kind='studio.video_assemble' and payload->>'recordId'=p_record_id::text and status in ('queued','running') limit 1;
  if found then
   if scope='internal_and_web' AND j.payload->>'researchScope' IS DISTINCT FROM scope THEN
    raise exception 'An internal video request is already in progress' using errcode='VA015';
   end if;
   return jsonb_build_object('jobId',j.id,'status',j.status,'reused',true);
  end if;
 vj:=null;
 if vo then
  if not p_options ? 'voice' then raise exception 'Choose a voice' using errcode='VA006'; end if;
  select * into v from studio.studio_voices x where x.location_id=p_location_id and x.id=(p_options#>>'{voice,voiceId}')::uuid;
  if not found then raise exception 'Voice not found' using errcode='VA006'; end if;
  if v.provider='local' then
   vj:=jsonb_build_object('engine','local','model','mlx-community/Qwen3-TTS-12Hz-0.6B-CustomVoice-4bit','speaker',v.provider_voice_id);
  else
   select coalesce(array_agg(x::uuid),'{}') into vids from jsonb_array_elements_text(coalesce(p_options#>'{voice,uploadIds}','[]'::jsonb)) x;
   select count(*) into vcount from studio.studio_uploads u where u.location_id=p_location_id and u.record_id=p_record_id and u.status='uploaded' and u.id=any(vids) and u.original_filename ~ '^Narration ';
   if coalesce(array_length(vids,1),0)=0 or vcount<>array_length(vids,1) then raise exception 'Narration is not ready' using errcode='VA007'; end if;
   vj:=jsonb_build_object('engine','hosted','provider',v.provider,'name',left(v.name,80),'uploadIds',to_jsonb(vids));
  end if;
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('uploadId',u.id,'name',u.original_filename,'contentType',u.content_type,'byteSize',u.byte_size) order by u.created_at),'[]'::jsonb) into media
  from (select * from studio.studio_uploads x where x.location_id=p_location_id and x.record_id=p_record_id and x.status='uploaded' and x.media_object_id is not null
         and (x.content_type like 'video/%' or x.content_type like 'audio/%') and x.original_filename !~ '^Edited video ' and x.original_filename !~ '^Narration ' order by x.created_at limit 40) u;
 if jsonb_array_length(media)=0 and not vo then raise exception 'No footage' using errcode='VA004'; end if;
 if (select coalesce(sum((m->>'byteSize')::bigint),0) from jsonb_array_elements(media) m)>21474836480 then raise exception 'Footage too large' using errcode='VA005'; end if;
 select * into d from studio.studio_devices x where x.location_id=p_location_id and x.app=p_actor_app and x.created_by=p_clerk_user_id and x.revoked_at is null
  and x.processing_enabled and 'studio.video_assemble'=any(x.allowed_kinds) and x.report->'handlers' ? 'studio.video_assemble'
  and x.report#>>'{videoAssembly,ready}'='true'
  and (scope='internal' or (x.report->>'knowledgeWebResearchVersion'='1' and not x.paused
    and x.seen_at BETWEEN clock_timestamp()-interval '90 seconds' AND clock_timestamp()
    and coalesce(x.report->>'draining','false')='false'
    and x.report#>>'{claude,ready}'='true' and x.report#>>'{claude,loginMethod}'='claudeai')) order by x.seen_at desc nulls last limit 1 for share;
 if not found then
  if scope='internal_and_web' then raise exception 'Internet research needs companion 24' using errcode='KW006'; end if;
  why:=case
   when not exists(select 1 from studio.studio_devices x where x.location_id=p_location_id and x.app=p_actor_app and x.created_by=p_clerk_user_id and x.revoked_at is null) then 'VA011'
   when not exists(select 1 from studio.studio_devices x where x.location_id=p_location_id and x.app=p_actor_app and x.created_by=p_clerk_user_id and x.revoked_at is null and x.processing_enabled) then 'VA012'
   when not exists(select 1 from studio.studio_devices x where x.location_id=p_location_id and x.app=p_actor_app and x.created_by=p_clerk_user_id and x.revoked_at is null and x.processing_enabled and x.report->'handlers' ? 'studio.video_assemble') then 'VA014'
   else 'VA013' end;
  raise exception 'No ready Mac' using errcode=why;
 end if;
 business:=studio.studio_our_business_context(p_location_id);
 IF scope='internal_and_web' THEN
   topics:=studio.studio_search_knowledge(p_location_id,left(rec.title,120),NULL,NULL);
 END IF;
 j:=studio.studio_enqueue_job(p_location_id,'studio.video_assemble',
   jsonb_build_object('recordId',p_record_id,'recordVersion',rec.version,'title',left(rec.title,200),'script',script,'options',jsonb_build_object('voiceover',vo,'music',mu,'portrait',po),'media',media)||case when vj is null then '{}'::jsonb else jsonb_build_object('voice',vj) end
   || CASE WHEN business IS NULL AND scope='internal' THEN '{}'::jsonb ELSE
      jsonb_strip_nulls(jsonb_build_object('briefVersion',2,'ourBusiness',business,'researchScope',scope,
        'profile',studio.studio_consumer_business_profile(p_location_id),'researchTopics',topics->'layers',
        'researchSubjectId',CASE WHEN scope='internal_and_web' THEN studio.studio_consumer_research_subject(p_location_id,left(rec.title,120),topics) END))
      END,
   'vassemble:'||p_record_id::text||':'||gen_random_uuid()::text,p_clerk_user_id,1);
 if j.execution_target<>'device' then update studio.studio_jobs set execution_target='device',device_id=d.id where id=j.id returning * into j; end if;
 return jsonb_build_object('jobId',j.id,'status',j.status,'reused',false);
end $$;

ALTER FUNCTION studio.studio_validate_text_run_result(text,jsonb,jsonb) RENAME TO studio_validate_text_before_consumers;
CREATE FUNCTION studio.studio_validate_text_run_result(p_workflow text,p_result jsonb,snapshot jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE tool jsonb; valid_uuid constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
BEGIN
 IF snapshot->>'knowledgeConsumerVersion'='1' AND p_result->>'step'='tool' THEN
   tool:=p_result->'tool';
   IF NOT tool ?& ARRAY['subjectId','lens','topicId']
      OR (tool->>'subjectId' IS NOT NULL AND tool->>'subjectId' !~* valid_uuid)
      OR (tool->>'topicId' IS NOT NULL AND tool->>'topicId' !~* valid_uuid)
      OR (tool->>'lens' IS NOT NULL AND NOT tool->>'lens'=ANY(studio.studio_knowledge_lenses()))
      OR (CASE tool->>'name'
        WHEN 'search_knowledge' THEN tool->>'topicId' IS NOT NULL OR nullif(btrim(tool->>'query'),'') IS NULL
        WHEN 'read_topic_brief' THEN tool->>'topicId' IS NULL OR tool->>'subjectId' IS NOT NULL OR tool->>'lens' IS NOT NULL
          OR tool->>'query' IS NOT NULL OR tool->>'sourceId' IS NOT NULL OR tool->>'stage' IS NOT NULL OR tool->>'skill' IS NOT NULL
        ELSE tool->>'subjectId' IS NOT NULL OR tool->>'topicId' IS NOT NULL OR tool->>'lens' IS NOT NULL
      END) THEN RAISE EXCEPTION 'Invalid Knowledge tool arguments' USING ERRCODE='22023'; END IF;
   tool:=tool-ARRAY['subjectId','lens','topicId'];
   IF tool->>'name'='read_topic_brief' THEN tool:=jsonb_set(tool,'{name}','"read_stage"'); END IF;
   p_result:=jsonb_set(p_result,'{tool}',tool);
 END IF;
 PERFORM studio.studio_validate_text_before_consumers(p_workflow,p_result,snapshot);
END $$;

ALTER FUNCTION studio.studio_pick_text_device(text,text,text,text,jsonb,jsonb,text,uuid) RENAME TO studio_pick_text_device_before_consumers;
CREATE FUNCTION studio.studio_pick_text_device(p_location text,p_app text,p_user text,p_workflow text,p_command jsonb,p_snapshot jsonb,p_provider text,p_device uuid)
RETURNS studio.studio_devices LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT d.* FROM studio.studio_pick_text_device_before_consumers(p_location,p_app,p_user,p_workflow,p_command,p_snapshot,p_provider,p_device) d
 WHERE (p_snapshot->>'knowledgeConsumerVersion' IS DISTINCT FROM '1'
   AND p_snapshot->>'researchScope' IS DISTINCT FROM 'internal_and_web' AND NOT p_snapshot ? 'ourBusiness')
   OR d.report->>'knowledgeWebResearchVersion'='1'
$$;

ALTER FUNCTION studio.studio_enqueue_routed_text_run(text,text,text,text,jsonb) RENAME TO studio_enqueue_text_before_consumers;
CREATE FUNCTION studio.studio_enqueue_routed_text_run(p_location_id text,p_actor_app text,p_clerk_user_id text,p_workflow text,p_command jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE scope text:=p_command->>'researchScope'; saved_scope text; begun jsonb; j studio.studio_jobs%rowtype;
BEGIN
 IF p_workflow='script_brief' AND p_command#>>'{ideas,0,agent,turnId}' IS NOT NULL THEN
   SELECT research_scope INTO saved_scope FROM studio.studio_agent_turns
   WHERE location_id=p_location_id AND actor_app=p_actor_app AND created_by_clerk_user_id=p_clerk_user_id
     AND id=(p_command#>>'{ideas,0,agent,turnId}')::uuid;
   IF saved_scope='internal_and_web' AND scope IS DISTINCT FROM saved_scope THEN
     RAISE EXCEPTION 'Use the agent turn research scope' USING ERRCODE='22023';
   END IF;
 END IF;
 IF scope IS NOT NULL AND scope NOT IN ('internal','internal_and_web') THEN RAISE EXCEPTION 'Invalid research scope' USING ERRCODE='22023'; END IF;
 IF scope='internal_and_web' THEN
   IF p_workflow<>'script_brief' OR NOT p_command ? 'route'
      OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_command#>'{route,candidates}') c WHERE c->>'kind' NOT IN ('device_codex','device_claude')) THEN
     RAISE EXCEPTION 'Internet research requires a paired Mac route' USING ERRCODE='22023';
   END IF;
   IF NOT (p_command#>'{ideas,0}') ? 'agent' THEN
     p_command:=jsonb_set(p_command,'{ideas,0,researchScope}',to_jsonb(scope));
   END IF;
 END IF;
 begun:=studio.studio_enqueue_text_before_consumers(p_location_id,p_actor_app,p_clerk_user_id,p_workflow,p_command);
 IF scope='internal_and_web' THEN
   SELECT * INTO j FROM studio.studio_jobs WHERE location_id=p_location_id AND id=(begun->>'jobId')::uuid;
   IF j.execution_target IS DISTINCT FROM 'device' OR j.payload#>>'{snapshot,researchScope}' IS DISTINCT FROM 'internal_and_web' THEN
     RAISE EXCEPTION 'Internet research requires a ready paired Mac' USING ERRCODE='KW006';
   END IF;
 END IF;
 RETURN begun;
END $$;

-- A completed Mac lease can publish a bounded set of quoted sources. A missing watch and
-- conservative authority use the same Ask policy as a manual intake. No fetch or model call here.
CREATE FUNCTION studio.studio_intake_consumer_web_sources(p_location text,p_app text,p_actor text,p_subject uuid,p_sources jsonb)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE item jsonb; rec uuid; source_key text;
BEGIN
 IF jsonb_typeof(p_sources) IS DISTINCT FROM 'array' OR jsonb_array_length(p_sources)>4 THEN
   RAISE EXCEPTION 'Invalid web research sources' USING ERRCODE='22023';
 END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p_sources) ORDER BY value->>'url',value->>'quote' LOOP
   IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR NOT item ?& ARRAY['url','title','quote']
     OR item-ARRAY['url','title','quote']<>'{}' OR EXISTS (
       SELECT 1 FROM jsonb_each(item) f WHERE jsonb_typeof(f.value) IS DISTINCT FROM 'string'
     ) OR item->>'url' !~* '^https?://[^/@[:space:]]+([/?][^[:space:]]*)?$'
     OR length(item->>'url')>1000 OR length(btrim(item->>'title')) NOT BETWEEN 1 AND 160
     OR length(btrim(item->>'quote')) NOT BETWEEN 1 AND 450 THEN
     RAISE EXCEPTION 'Invalid web research source' USING ERRCODE='22023';
   END IF;
   IF p_subject IS NULL OR NOT EXISTS (
     SELECT 1 FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=p_subject AND payload ? 'subject'
   ) THEN CONTINUE; END IF;
   source_key:=encode(sha256(convert_to(jsonb_build_array(item->>'url',item->>'quote')::text,'UTF8')),'hex');
   PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-web:'||p_location||':'||source_key,0));
   SELECT id INTO rec FROM studio.studio_records WHERE location_id=p_location AND kind='reference'
     AND payload#>>'{importEvidence,knowledgeWebKey}'=source_key ORDER BY id LIMIT 1;
   IF rec IS NULL THEN
     rec:=gen_random_uuid();
     PERFORM studio.studio_save_record(p_location,rec,'reference',item->>'title',
       jsonb_build_object('url',item->>'url','description',item->>'quote','platform','other','format','post',
         'importEvidence',jsonb_build_object('method','knowledge_web_research','knowledgeWebKey',source_key)),0,p_actor);
   ELSIF EXISTS (SELECT 1 FROM studio.studio_records WHERE location_id=p_location AND id=rec AND archived) THEN
     CONTINUE;
   END IF;
   PERFORM studio.studio_queue_knowledge_intake(p_location,p_app,p_actor,rec,p_subject,NULL,'community');
 END LOOP;
END $$;

-- Preserve both existing device validators, leases and export verification. Intake and the
-- stored structured sources commit with the validated completion, never before it.
CREATE FUNCTION studio.studio_complete_consumer_sources(p_job_id uuid,p_sources jsonb)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE j studio.studio_jobs%rowtype; device_app text; intent jsonb;
BEGIN
 SELECT * INTO j FROM studio.studio_jobs WHERE id=p_job_id AND execution_target='device' AND status='succeeded'
   AND kind IN ('studio.text_run','studio.video_assemble');
 intent:=CASE WHEN j.kind='studio.text_run' THEN j.payload->'snapshot' ELSE j.payload END;
 IF intent->>'researchScope' IS DISTINCT FROM 'internal_and_web' THEN
   RAISE EXCEPTION 'Internet research was not requested' USING ERRCODE='22023';
 END IF;
 SELECT app INTO STRICT device_app FROM studio.studio_devices WHERE id=j.device_id AND location_id=j.location_id AND created_by=j.created_by_clerk_user_id;
 PERFORM studio.studio_intake_consumer_web_sources(j.location_id,device_app,j.created_by_clerk_user_id,(intent->>'researchSubjectId')::uuid,p_sources);
 UPDATE studio.studio_jobs SET result=result||jsonb_build_object('webSources',p_sources) WHERE id=j.id;
END $$;

ALTER FUNCTION studio.studio_text_device_command(text,text,text,jsonb,text) RENAME TO studio_text_device_before_consumers;
CREATE FUNCTION studio.studio_text_device_command(p_token_hash text,p_app text,p_operation text,p_body jsonb,p_estio_authorized_by text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE completed jsonb; sources jsonb:=p_body#>'{result,webSources}';
BEGIN
 completed:=studio.studio_text_device_before_consumers(p_token_hash,p_app,p_operation,p_body#-'{result,webSources}',p_estio_authorized_by);
 IF p_operation='complete' AND completed='true' AND sources IS NOT NULL THEN
   PERFORM studio.studio_complete_consumer_sources((p_body->>'jobId')::uuid,sources);
 END IF;
 RETURN completed;
END $$;

ALTER FUNCTION studio.studio_video_assembly_device_command(text,text,text,jsonb,text,jsonb) RENAME TO studio_assembly_device_before_consumers;
CREATE FUNCTION studio.studio_video_assembly_device_command(p_token_hash text,p_app text,p_operation text,p_body jsonb,p_estio_authorized_by text DEFAULT NULL,p_observed jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE completed jsonb; sources jsonb:=p_body#>'{result,webSources}';
BEGIN
 completed:=studio.studio_assembly_device_before_consumers(p_token_hash,p_app,p_operation,p_body#-'{result,webSources}',p_estio_authorized_by,p_observed);
 IF p_operation='complete' AND completed='true' AND sources IS NOT NULL THEN
   PERFORM studio.studio_complete_consumer_sources((p_body->>'jobId')::uuid,sources);
 END IF;
 RETURN completed;
END $$;

REVOKE ALL ON FUNCTION studio.studio_search_knowledge(text,text,uuid,text),studio.studio_our_business_context(text),
 studio.studio_agent_begin_scoped_turn(text,text,text,uuid,uuid,text,text,integer,jsonb,uuid[],text),
 studio.studio_build_selected_text_snapshot(text,jsonb,text,text),studio.studio_build_snapshot_before_consumers(text,jsonb,text,text),
 studio.studio_consumer_business_profile(text),studio.studio_consumer_research_subject(text,text,jsonb),studio.studio_stamp_knowledge_consumer_prompt(),studio.studio_validate_text_run_result(text,jsonb,jsonb),
 studio.studio_validate_text_before_consumers(text,jsonb,jsonb),studio.studio_pick_text_device(text,text,text,text,jsonb,jsonb,text,uuid),
 studio.studio_pick_text_device_before_consumers(text,text,text,text,jsonb,jsonb,text,uuid),
 studio.studio_enqueue_routed_text_run(text,text,text,text,jsonb),studio.studio_enqueue_text_before_consumers(text,text,text,text,jsonb),
 studio.studio_intake_consumer_web_sources(text,text,text,uuid,jsonb),studio.studio_complete_consumer_sources(uuid,jsonb),
 studio.studio_text_device_command(text,text,text,jsonb,text),studio.studio_text_device_before_consumers(text,text,text,jsonb,text),
 studio.studio_video_assembly_device_command(text,text,text,jsonb,text,jsonb),studio.studio_assembly_device_before_consumers(text,text,text,jsonb,text,jsonb) FROM PUBLIC,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_search_knowledge(text,text,uuid,text),
 studio.studio_agent_begin_scoped_turn(text,text,text,uuid,uuid,text,text,integer,jsonb,uuid[],text),
 studio.studio_build_selected_text_snapshot(text,jsonb,text,text),studio.studio_validate_text_run_result(text,jsonb,jsonb),
 studio.studio_enqueue_routed_text_run(text,text,text,text,jsonb),
 studio.studio_text_device_command(text,text,text,jsonb,text),
 studio.studio_video_assembly_device_command(text,text,text,jsonb,text,jsonb) TO service_role;
COMMIT;
