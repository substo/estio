-- New prepared levels have exact full-text spans and revision-local evidence.
-- Keep the legacy shape readable while the v2 writer and reader are gated.
ALTER TABLE studio.studio_knowledge_reading_levels
  DROP CONSTRAINT studio_knowledge_reading_levels_levels_check,
  ADD CONSTRAINT studio_knowledge_reading_levels_levels_check CHECK (levels IS NULL OR (
    studio.studio_valid_reading_levels(studio.studio_reading_level_plain_bullets(levels-'sentenceSpans'))
    AND studio.studio_reading_level_citations_match(levels,NULL,true)
    AND (NOT levels ? 'sentenceSpans' OR target_kind='takeaway' AND jsonb_typeof(levels->'sentenceSpans')='array')
  ));

CREATE FUNCTION studio.studio_valid_revision_bullet(p_text text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE
  word_pattern text := '[[:alpha:][:digit:]]+(?:[-’''][[:alpha:][:digit:]]+)*';
  sentence text;
BEGIN
  sentence:=substring(p_text COLLATE pg_catalog."und-x-icu" FROM '^\*\*'||word_pattern||'(?: '||word_pattern||'){1,3}(?::\*\* |\*\* — )([^\r\n]+)$');
  RETURN coalesce(sentence ~ '^[^[:space:]*`\[\]]([^*`\[\]]*[^[:space:]*`\[\]])?$'
    AND sentence ~ '[.!?]$' AND sentence !~ '[.!?][[:space:]]',false);
END $$;

-- Resolve only indexes into the accepted proposal's evidence. UUIDs must already belong to this exact revision.
CREATE FUNCTION studio.studio_revision_citations(p_citations jsonb,p_allowed uuid[],p_proposal uuid[])
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE item jsonb; id uuid; result jsonb:='[]';
BEGIN
  IF jsonb_typeof(p_citations) IS DISTINCT FROM 'array' THEN RETURN NULL; END IF;
  IF jsonb_array_length(p_citations)>12 THEN RETURN NULL; END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(p_citations) LOOP
    IF jsonb_typeof(item)='number' AND item::text ~ '^[0-7]$' THEN
      id:=p_proposal[(item::text)::integer+1];
    ELSIF jsonb_typeof(item)='string' AND item#>>'{}' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN
      id:=(item#>>'{}')::uuid;
    ELSE
      RETURN NULL;
    END IF;
    IF NOT coalesce(id=ANY(p_allowed),false) THEN RETURN NULL; END IF;
    -- Distinct proposal refs can resolve to the same saved evidence row.
    IF NOT result ? id::text THEN result:=result||to_jsonb(id); END IF;
  END LOOP;
  IF (SELECT count(DISTINCT value) FROM jsonb_array_elements(p_citations))<>jsonb_array_length(p_citations) THEN
    RETURN NULL;
  END IF;
  RETURN result;
END $$;

-- Return the validated levels with saved evidence IDs, or NULL for an invalid set.
-- For legacy proposals only, allow a set prepared before explicit sentence spans.
CREATE FUNCTION studio.studio_validate_revision_reading_levels(
  p_full_text text,p_levels jsonb,p_allowed uuid[],p_require_spans boolean,p_proposal uuid[] DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE plain jsonb; has_spans boolean; span jsonb; bullet jsonb; citations jsonb;
  span_refs jsonb:='[]'; spans jsonb:='[]'; bullets jsonb:='[]';
  span_start integer; span_end integer; previous_end integer:=0;
BEGIN
  IF jsonb_typeof(p_levels) IS DISTINCT FROM 'object' THEN RETURN NULL; END IF;
  plain:=studio.studio_reading_level_plain_bullets(p_levels-'sentenceSpans');
  IF p_full_text IS NULL OR char_length(p_full_text) NOT BETWEEN 1 AND 4000 OR p_full_text !~ '[^[:space:]]'
    OR p_full_text ~ '\[[a-zA-Z]{1,3}:[0-9a-fA-F-]{8,40}\]'
    OR NOT studio.studio_valid_reading_levels(plain)
    OR NOT studio.studio_reading_levels_faithful(plain,p_full_text) THEN RETURN NULL; END IF;
  has_spans:=p_levels ? 'sentenceSpans';
  IF p_require_spans AND NOT has_spans THEN RETURN NULL; END IF;
  IF has_spans THEN
    IF jsonb_typeof(p_levels->'sentenceSpans') IS DISTINCT FROM 'array' THEN RETURN NULL; END IF;
    IF jsonb_array_length(p_levels->'sentenceSpans') NOT BETWEEN 1 AND char_length(p_full_text) THEN RETURN NULL; END IF;
    FOR span IN SELECT value FROM jsonb_array_elements(p_levels->'sentenceSpans') LOOP
      IF jsonb_typeof(span) IS DISTINCT FROM 'object' OR span-ARRAY['start','end','citations']<>'{}'
        OR jsonb_typeof(span->'start') IS DISTINCT FROM 'number' OR jsonb_typeof(span->'end') IS DISTINCT FROM 'number'
        OR coalesce(span->>'start','') !~ '^[0-9]{1,4}$' OR coalesce(span->>'end','') !~ '^[0-9]{1,4}$'
      THEN RETURN NULL; END IF;
      span_start:=(span->>'start')::integer;
      span_end:=(span->>'end')::integer;
      IF span_start<previous_end OR span_end<=span_start OR span_end>char_length(p_full_text) THEN RETURN NULL; END IF;
      IF substr(p_full_text,previous_end+1,span_start-previous_end) ~ '[^[:space:]]'
        OR substr(p_full_text,span_start+1,span_end-span_start) !~ '[^[:space:]]' THEN RETURN NULL; END IF;
      citations:=studio.studio_revision_citations(span->'citations',p_allowed,p_proposal);
      IF citations IS NULL OR citations='[]' THEN RETURN NULL; END IF;
      span_refs:=span_refs||citations;
      spans:=spans||jsonb_build_array(jsonb_set(span,'{citations}',citations));
      previous_end:=span_end;
    END LOOP;
    IF substr(p_full_text,previous_end+1) ~ '[^[:space:]]' THEN RETURN NULL; END IF;
  END IF;
  FOR bullet IN SELECT value FROM jsonb_array_elements(p_levels->'bullets') LOOP
    IF jsonb_typeof(bullet)='string' THEN
      IF has_spans OR NOT studio.studio_valid_revision_bullet(bullet#>>'{}') THEN RETURN NULL; END IF;
    ELSE
      IF jsonb_typeof(bullet) IS DISTINCT FROM 'object' OR bullet-ARRAY['text','citations']<>'{}'
        OR NOT studio.studio_valid_revision_bullet(bullet->>'text') THEN RETURN NULL; END IF;
      citations:=studio.studio_revision_citations(bullet->'citations',p_allowed,p_proposal);
      IF citations IS NULL OR (has_spans AND (citations='[]' OR NOT citations<@span_refs)) THEN RETURN NULL; END IF;
      bullet:=jsonb_set(bullet,'{citations}',citations);
    END IF;
    bullets:=bullets||jsonb_build_array(bullet);
  END LOOP;
  p_levels:=jsonb_set(p_levels,'{bullets}',bullets);
  IF has_spans THEN p_levels:=jsonb_set(p_levels,'{sentenceSpans}',spans); END IF;
  RETURN p_levels;
END $$;

CREATE FUNCTION studio.studio_check_revision_reading_levels() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE allowed uuid[];
BEGIN
  -- The baseline copy preserves the saved legacy levels, including missing levels and missing spans.
  IF NEW.reason='legacy snapshot' AND EXISTS (
    SELECT 1 FROM studio.studio_knowledge_baseline_revisions b
    WHERE (b.location_id,b.statement_id,b.revision_no)=(NEW.location_id,NEW.statement_id,NEW.revision_no)
      AND (b.full_text,b.levels,b.level_state) IS NOT DISTINCT FROM (NEW.full_text,NEW.levels,NEW.level_state)
  ) THEN RETURN NEW; END IF;
  SELECT ARRAY(SELECT e.evidence_id FROM studio.studio_knowledge_statement_evidence e
    WHERE (e.location_id,e.statement_id,e.revision_no)=(NEW.location_id,NEW.statement_id,NEW.revision_no)) INTO allowed;
  IF studio.studio_validate_revision_reading_levels(NEW.full_text,NEW.levels,allowed,true) IS DISTINCT FROM NEW.levels
    OR NEW.levels IS NULL THEN
    RAISE EXCEPTION 'Invalid StatementRevision reading levels' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;

-- Evidence is appended in the same transaction, after the immutable revision is inserted.
CREATE CONSTRAINT TRIGGER studio_validate_revision_reading_levels
  AFTER INSERT ON studio.studio_knowledge_statement_revisions DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION studio.studio_check_revision_reading_levels();

REVOKE ALL ON FUNCTION studio.studio_valid_revision_bullet(text),
  studio.studio_revision_citations(jsonb,uuid[],uuid[]),
  studio.studio_validate_revision_reading_levels(text,jsonb,uuid[],boolean,uuid[]),
  studio.studio_check_revision_reading_levels() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION studio.studio_apply_prepared_update_levels(p_location text,p_app text,p_user text,p_update uuid,p_insight uuid,p_route jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE u studio.studio_knowledge_updates%rowtype; i studio.studio_knowledge_insights%rowtype;
 levels jsonb; chain uuid; before_text text; advanced text; allowed uuid[]; proposal_evidence uuid[]; saved_result jsonb;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
 SELECT * INTO u FROM studio.studio_knowledge_updates WHERE location_id=p_location AND id=p_update
   AND status IN ('applied','auto_applied') AND action IN ('add','revise') FOR UPDATE;
 IF NOT FOUND OR p_insight IS NULL OR u.decision->>'newInsightId' IS DISTINCT FROM p_insight::text THEN RETURN jsonb_build_object('outcome','none'); END IF;
 levels:=u.pilot_change#>'{input,levels}';
 IF jsonb_typeof(levels) IS DISTINCT FROM 'object' THEN RETURN jsonb_build_object('outcome','none','why','not_written'); END IF;
 SELECT * INTO i FROM studio.studio_knowledge_insights WHERE location_id=p_location AND id=p_insight AND status='approved' AND superseded_by IS NULL FOR UPDATE;
 IF NOT FOUND OR i.statement IS DISTINCT FROM u.pilot_change#>>'{input,text}'
   OR (u.decision ? 'newVersion' AND to_jsonb(i.version) IS DISTINCT FROM u.decision->'newVersion') THEN
   RETURN jsonb_build_object('outcome','none','why','edited');
 END IF;
 SELECT r.payload#>'{decision,preparedResult}' INTO saved_result
 FROM studio.studio_knowledge_reviews r WHERE r.location_id=p_location AND r.insight_id=p_insight
   AND r.payload->>'update_id'=p_update::text AND r.payload->>'action'='reading_levels'
   AND r.payload#>'{decision,preparedResult}' IS NOT NULL LIMIT 1;
 IF FOUND THEN RETURN saved_result; END IF;

 SELECT ARRAY(SELECT e.id FROM studio.studio_knowledge_evidence e
   WHERE e.location_id=p_location AND e.insight_id=p_insight) INTO allowed;
 IF levels ? 'sentenceSpans' AND jsonb_array_length(u.evidence_refs)>0 THEN
   -- Keep the proposal order, including repeated refs that resolved to one evidence row.
   SELECT array_agg(saved.id ORDER BY ref.ordinality) INTO proposal_evidence
   FROM jsonb_array_elements(studio.studio_knowledge_update_evidence(p_location,u.subject_id,u.evidence_refs))
     WITH ORDINALITY AS ref(value,ordinality)
   LEFT JOIN LATERAL (
     SELECT e.id FROM studio.studio_knowledge_evidence e
     WHERE e.location_id=p_location AND e.insight_id=p_insight AND e.source_id=(ref.value->>'sourceId')::uuid
       AND e.payload=ref.value->'citation' AND e.authority IS NOT DISTINCT FROM ref.value->>'authority'
     ORDER BY e.id LIMIT 1
   ) saved ON true;
 END IF;
 levels:=studio.studio_validate_revision_reading_levels(i.statement,levels,allowed,false,proposal_evidence);
 IF levels IS NULL THEN RETURN jsonb_build_object('outcome','none','why','invalid'); END IF;
 INSERT INTO studio.studio_knowledge_reading_levels(location_id,target_kind,target_id,levels,state,actor,app)
 VALUES(p_location,'takeaway',p_insight,levels,'current',p_user,p_app)
 ON CONFLICT(location_id,target_kind,target_id) DO UPDATE SET levels=excluded.levels,state='current',job_id=NULL,
   regenerate=false,updated_at=clock_timestamp();
 before_text:=coalesce(u.pilot_change#>>'{before,text}',
   (SELECT t.statement FROM studio.studio_knowledge_insights t WHERE t.location_id=p_location AND t.id=u.target_insight_id),'');
 chain:=studio.studio_create_knowledge_cascade(p_location,p_app,p_user,p_insight,i.topic_id,before_text,i.statement);
 IF chain IS NOT NULL THEN
   UPDATE studio.studio_knowledge_cascades SET status='applied',decision='update',
     reason='Bullets and headline were written with the proposal.',updated_at=clock_timestamp()
   WHERE location_id=p_location AND chain_id=chain AND step=2;
   advanced:=studio.studio_advance_knowledge_cascade(p_location,chain,p_route,false);
 END IF;
 saved_result:=jsonb_build_object('outcome','prepared','chainId',chain,'advanced',advanced,'decision','update');
 PERFORM studio.studio_knowledge_update_audit(p_location,p_app,p_user,gen_random_uuid(),p_update,p_insight,'reading_levels','approved',
   jsonb_build_object('decision','update','reason','Written with the proposal.','levels',levels,'preparedResult',saved_result));
 RETURN saved_result;
END $$;
