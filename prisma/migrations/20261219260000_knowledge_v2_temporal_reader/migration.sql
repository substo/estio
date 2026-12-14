-- Use the same effective revision in lexical search, hybrid search and exact evidence selection.
DO $migration$
DECLARE def text; patched text;
BEGIN
 def:=pg_get_functiondef('studio.studio_knowledge_statement_search(text,uuid,uuid,boolean,text,date,uuid,integer,integer)'::regprocedure);
 patched:=replace(def,$old$SELECT s.id,s.topic_id,s.head_revision,s.valid_from,b.name FROM studio.studio_knowledge_statements s JOIN branch b ON b.id=s.topic_id
    WHERE s.location_id=p_location AND s.subject_id=p_subject
      AND CASE WHEN p_as_of IS NULL THEN s.status='approved' AND s.superseded_by IS NULL
           AND studio.studio_knowledge_code_current(p_location,s.id)
        ELSE s.status IN ('approved','superseded') AND s.valid_from::date<=p_as_of
          AND NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_statements n WHERE n.location_id=s.location_id
            AND n.id=s.superseded_by AND n.valid_from::date<=p_as_of) END$old$,
   $new$SELECT s.id,s.topic_id,selected.revision AS head_revision,s.head_revision AS stored_head,b.name,
      m.effective_from::timestamp AT TIME ZONE 'UTC' AS valid_from
    FROM studio.studio_knowledge_statements s JOIN branch b ON b.id=s.topic_id
    CROSS JOIN LATERAL (SELECT studio.studio_knowledge_effective_revision(s,p_as_of) AS revision) selected
    CROSS JOIN LATERAL studio.studio_knowledge_revision_effect(s.location_id,s.id,selected.revision) m
    WHERE s.location_id=p_location AND s.subject_id=p_subject AND selected.revision IS NOT NULL
      AND (p_as_of IS NOT NULL OR studio.studio_knowledge_code_current(p_location,s.id))$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing temporal search scope'; END IF;
 def:=patched;
 patched:=replace(def,$old$WHERE p_as_of IS NOT NULL AND (to_tsvector('pg_catalog.english',r.full_text) @@ q.ts$old$,
   $new$WHERE (p_as_of IS NOT NULL OR e.head_revision<>e.stored_head) AND (to_tsvector('pg_catalog.english',r.full_text) @@ q.ts$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing historical text search'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_search_knowledge_hybrid(text,uuid,jsonb,jsonb,boolean)'::regprocedure);
 patched:=replace(def,$old$SELECT h.statement_id AS id,h.revision_no,h.topic_id,h.full_text,s.valid_from,s.authority
        FROM studio.studio_knowledge_lexical_heads h JOIN branch b ON b.id=h.topic_id
        JOIN studio.studio_knowledge_statements s ON (s.location_id,s.id,s.head_revision)=(h.location_id,h.statement_id,h.revision_no)
        WHERE (h.location_id,h.subject_id)=(p_location,p_subject)
          AND s.status='approved' AND s.superseded_by IS NULL
          AND studio.studio_knowledge_code_current(h.location_id,h.statement_id)$old$,
   $new$SELECT s.id,r.revision_no,s.topic_id,r.full_text,m.effective_from::timestamp AT TIME ZONE 'UTC' AS valid_from,coalesce(m.claim_authority,s.authority) AS authority
        FROM studio.studio_knowledge_statements s JOIN branch b ON b.id=s.topic_id
        JOIN studio.studio_knowledge_statement_revisions r
          ON (r.location_id,r.statement_id,r.revision_no)=(s.location_id,s.id,studio.studio_knowledge_effective_revision(s))
        CROSS JOIN LATERAL studio.studio_knowledge_revision_effect(s.location_id,s.id,r.revision_no) m
        WHERE (s.location_id,s.subject_id)=(p_location,p_subject)
          AND studio.studio_knowledge_code_current(s.location_id,s.id)$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing hybrid effective revision scope'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_knowledge_read_v2(text,uuid,text,jsonb)'::regprocedure);
 patched:=replace(def,$old$   SELECT * INTO i FROM studio.studio_knowledge_statement_heads WHERE location_id=p_location AND subject_id = p_subject AND id=section
     AND ((status='approved' AND superseded_by IS NULL AND studio.studio_knowledge_code_current(p_location,id))
       OR (status='superseded' AND a ? 'revision' AND version=(a->>'revision')::bigint));$old$,
   $new$   SELECT h.location_id,h.id,h.legacy_insight_id,h.subject_id,h.topic_id,h.status,h.source_id,coalesce(m.claim_authority,h.authority),h.lens,
     m.effective_from::timestamp AT TIME ZONE 'UTC',h.payload,h.superseded_by,h.head_revision,r.revision_no,r.full_text,
     to_tsvector('pg_catalog.english',r.full_text),r.levels,r.level_state,h.unconfirmed,
     coalesce(r.category,nullif(btrim(h.payload->>'category'),'')),studio.studio_knowledge_fact_freshness(m,statement_timestamp())
   INTO i
   FROM studio.studio_knowledge_statements s
   JOIN studio.studio_knowledge_statement_heads h ON (h.location_id,h.id)=(s.location_id,s.id)
   JOIN studio.studio_knowledge_statement_revisions r
     ON (r.location_id,r.statement_id,r.revision_no)=(s.location_id,s.id,
       CASE WHEN a ? 'revision' THEN (a->>'revision')::bigint
         ELSE studio.studio_knowledge_effective_revision(s,(a->>'asOf')::date) END)
   CROSS JOIN LATERAL studio.studio_knowledge_revision_effect(s.location_id,s.id,r.revision_no) m
   WHERE (s.location_id,s.subject_id,s.id)=(p_location,p_subject,section)
     AND s.status IN ('approved','superseded') AND r.original_status IN ('approved','superseded')
     AND NOT studio.studio_knowledge_erasure_fenced(s.location_id,'revision',s.id||'/'||r.revision_no)
     AND ((a ? 'revision' AND NOT a ? 'asOf') OR (a ? 'asOf' OR studio.studio_knowledge_code_current(p_location,s.id))
       AND r.revision_no=studio.studio_knowledge_effective_revision(s,(a->>'asOf')::date));$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing exact Statement read'; END IF;
 def:=patched;
 patched:=replace(def,$old$'lens',i.lens,'validFrom',i.valid_from,'kind',i.payload->>'kind','category',i.category),$old$,
   $new$'lens',i.lens,'validFrom',i.valid_from,'kind',i.payload->>'kind','category',i.category,'freshness',i.freshness),$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing freshness qualifiers'; END IF;
 EXECUTE patched;
END $migration$;

CREATE FUNCTION studio.studio_knowledge_answer_options(t studio.studio_knowledge_answer_turns,p_statement uuid,p_day date)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE st studio.studio_knowledge_statements; selected bigint; e uuid; saved jsonb; option jsonb; options jsonb:='[]';
BEGIN
 SELECT * INTO st FROM studio.studio_knowledge_statements
 WHERE (location_id,id)=(t.location_id,p_statement) AND status='approved' AND superseded_by IS NULL FOR SHARE;
 IF NOT FOUND OR NOT studio.studio_knowledge_answer_scope(t,st.subject_id,st.topic_id)
   OR (p_day IS NULL AND NOT studio.studio_knowledge_code_current(t.location_id,st.id)) THEN RETURN options; END IF;
 IF p_day>(statement_timestamp() AT TIME ZONE 'UTC')::date THEN RETURN options; END IF;
 selected:=studio.studio_knowledge_effective_revision(st,p_day);
 IF selected IS NULL THEN RETURN options; END IF;
 FOR e IN SELECT evidence_id FROM studio.studio_knowledge_statement_evidence
   WHERE (location_id,statement_id,revision_no)=(st.location_id,st.id,selected)
   ORDER BY evidence_id LIMIT 12 LOOP
   saved:=studio.studio_knowledge_resolve_evidence(t.location_id,t.app,t.actor,st.id,selected,e);
   IF saved->>'status'='ok' AND char_length(saved->>'quote') BETWEEN 1 AND 1200
     AND ((saved->>'relation'='supports' AND saved->>'positionStatus' IN ('verified_native','verified_text'))
       OR saved->>'relation' IN ('supports','unspecified') AND saved->>'quote'=saved->>'statementText') THEN
     option:=jsonb_build_object('statementId',st.id,'revision',selected,'evidenceId',e,'text',saved->>'quote');
     IF p_day IS NOT NULL THEN option:=option||jsonb_build_object('asOf',p_day); END IF;
     options:=options||jsonb_build_array(option);
   END IF;
 END LOOP;
 RETURN options;
END $$;
REVOKE ALL ON FUNCTION studio.studio_knowledge_answer_options(studio.studio_knowledge_answer_turns,uuid,date)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_answer_options(t studio.studio_knowledge_answer_turns,p_statement uuid)
RETURNS jsonb LANGUAGE sql SET search_path='' AS $$
 SELECT studio.studio_knowledge_answer_options(t,p_statement,NULL)
$$;

DO $migration$
DECLARE def text; patched text;
BEGIN
 def:=pg_get_functiondef('studio.studio_knowledge_agent_tool_before_attributed_review(studio.studio_jobs,studio.studio_knowledge_agent_intakes,text,jsonb)'::regprocedure);
 patched:=replace(def,$old$  IF p_tool='read_section' THEN
    options:=studio.studio_knowledge_answer_options(t,(a->>'id')::uuid);$old$,
   $new$  IF a ? 'asOf' THEN PERFORM studio.studio_knowledge_evidence_date(a->'asOf'); END IF;
  IF p_tool='read_section' THEN
    options:=studio.studio_knowledge_answer_options(t,(a->>'id')::uuid,(a->>'asOf')::date);
    IF a ? 'revision' THEN
      SELECT coalesce(jsonb_agg(claim),'[]') INTO options FROM jsonb_array_elements(options) claim
      WHERE claim->'revision'=a->'revision';
    END IF;$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing Ask AI exact evidence read'; END IF;
 def:=patched;
 patched:=replace(def,$old$ARRAY['rootId','asOf','cursor','relatedTo','includeDescendants']$old$,
   $new$ARRAY['rootId','cursor','relatedTo','includeDescendants']$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing Ask AI search filter'; END IF;
 def:=patched;
 patched:=replace(def,$old$options:=studio.studio_knowledge_answer_options(t,(hit.value->>'id')::uuid);$old$,
   $new$options:=studio.studio_knowledge_answer_options(t,(hit.value->>'id')::uuid,(a->>'asOf')::date);$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing Ask AI search evidence filter'; END IF;
 def:=patched;
 patched:=replace(def,$old$'snippet',options#>>'{0,text}','rank',hit.ordinality$old$,
   $new$'snippet',options#>>'{0,text}','revision',options#>'{0,revision}','asOf',options#>'{0,asOf}','rank',hit.ordinality$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing Ask AI search revision'; END IF;
 EXECUTE patched;

 def:=pg_get_functiondef('studio.studio_complete_knowledge_agent_before_source_intake(studio.studio_jobs,studio.studio_knowledge_agent_intakes,jsonb)'::regprocedure);
 patched:=replace(def,$old$  FOR claim IN SELECT value FROM jsonb_array_elements(proposal->'claims') LOOP
    IF NOT EXISTS (SELECT FROM jsonb_array_elements(
        studio.studio_knowledge_answer_options(t,(claim->>'statementId')::uuid)) supported WHERE supported.value=claim) THEN$old$,
   $new$  FOR claim IN SELECT value FROM jsonb_array_elements(proposal->'claims') LOOP
    IF claim ? 'asOf' THEN PERFORM studio.studio_knowledge_evidence_date(claim->'asOf'); END IF;
    IF NOT EXISTS (SELECT FROM jsonb_array_elements(
        studio.studio_knowledge_answer_options(t,(claim->>'statementId')::uuid,(claim->>'asOf')::date)) supported WHERE supported.value=claim) THEN$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing Ask AI completion guard'; END IF;
 EXECUTE patched;
END $migration$;

GRANT EXECUTE ON FUNCTION studio.studio_knowledge_is_decision_maker(text,text,text) TO service_role;

DO $migration$
DECLARE def text; patched text;
BEGIN
 def:=pg_get_functiondef('studio.studio_knowledge_answer_disputes(studio.studio_knowledge_answer_turns,jsonb)'::regprocedure);
 patched:=replace(def,$old$AND ch.receipt#>'{input,baseVersions}'->st.id::text=claim->'revision')$old$,
   $new$AND ch.receipt#>'{input,baseVersions}'->st.id::text=claim->'revision'
          AND (NOT claim ? 'asOf' OR ch.receipt#>>'{input,effectiveDate}' IS NOT NULL
            AND (ch.receipt#>>'{input,effectiveDate}')::date<=(claim->>'asOf')::date
            AND (ch.receipt#>>'{input,effectiveUntil}' IS NULL
              OR (ch.receipt#>>'{input,effectiveUntil}')::date>(claim->>'asOf')::date)))$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing dated dispute check'; END IF;
 EXECUTE patched;
END $migration$;

-- Background synthesis reads and fences the revision applicable now. A scheduled or expired draft
-- must not enter a current overview through the head or through a child's old snapshot.
CREATE VIEW studio.studio_knowledge_current_facts AS
SELECT s.location_id,s.id,s.topic_id,s.status,s.superseded_by,s.lens,s.payload,coalesce(m.claim_authority,s.authority) AS authority,
  r.full_text AS statement,r.revision_no AS version,
  coalesce(m.effective_from::timestamp AT TIME ZONE 'UTC',s.valid_from) AS valid_from
FROM studio.studio_knowledge_statements s
JOIN studio.studio_knowledge_statement_revisions r
  ON (r.location_id,r.statement_id,r.revision_no)=(s.location_id,s.id,studio.studio_knowledge_effective_revision(s))
CROSS JOIN LATERAL studio.studio_knowledge_revision_effect(s.location_id,s.id,r.revision_no) m;
REVOKE ALL ON studio.studio_knowledge_current_facts FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_overview_children(p_location text,p_topic uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object(
   'statements',coalesce((SELECT jsonb_object_agg(id::text,version) FROM studio.studio_knowledge_current_facts
     WHERE (location_id,topic_id)=(p_location,p_topic)),'{}'),
   'topics',coalesce((SELECT jsonb_object_agg(t.id::text,coalesce((SELECT max(generation)
     FROM studio.studio_knowledge_overview_stamps o WHERE (o.location_id,o.topic_id)=(t.location_id,t.id)),0))
     FROM studio.studio_knowledge_topics t WHERE t.location_id=p_location AND t.parent_id=p_topic AND t.merged_into IS NULL),'{}'))
$$;

DO $migration$
DECLARE def text; patched text;
BEGIN
 def:=pg_get_functiondef('studio.studio_knowledge_synthesis_snapshot_before_grounding(text,uuid)'::regprocedure);
 patched:=replace(def,'studio.studio_knowledge_statement_heads i','studio.studio_knowledge_current_facts i');
 IF patched=def THEN RAISE EXCEPTION 'Missing current facts in overview snapshot'; END IF;
 EXECUTE patched;
END $migration$;

-- Phase 6.4 can send changed dependencies through the same affected-overview path.
-- Comparing stamps also finds a scheduled fact that became current without a write.
CREATE FUNCTION studio.studio_knowledge_due_effective_overviews(p_location text,p_app text,p_user text,p_subject uuid,p_limit integer DEFAULT 40)
RETURNS TABLE(topic_id uuid) LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
 RETURN QUERY SELECT t.id FROM studio.studio_knowledge_topics t
 JOIN studio.studio_knowledge_briefs b ON (b.location_id,b.topic_id)=(t.location_id,t.id)
 CROSS JOIN LATERAL (
   SELECT o.children FROM studio.studio_knowledge_overview_stamps o
   WHERE (o.location_id,o.topic_id)=(t.location_id,t.id) ORDER BY o.generation DESC LIMIT 1
 ) stamp
 WHERE (t.location_id,t.subject_id)=(p_location,p_subject) AND t.merged_into IS NULL
   AND NOT b.stale AND NOT studio.studio_knowledge_brief_pinned(b)
   AND stamp.children->'statements' IS DISTINCT FROM studio.studio_knowledge_overview_children(p_location,t.id)->'statements'
 ORDER BY t.depth DESC,t.id LIMIT least(greatest(coalesce(p_limit,40),1),100);
END $$;
REVOKE ALL ON FUNCTION studio.studio_knowledge_due_effective_overviews(text,text,text,uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_knowledge_due_effective_overviews(text,text,text,uuid,integer) TO service_role;

DO $migration$
DECLARE def text; patched text;
BEGIN
 def:=pg_get_functiondef('studio.studio_record_owner_statement(studio.studio_knowledge_answer_turns,jsonb)'::regprocedure);
 patched:=replace(def,$old$d-ARRAY['quote','text','levels','target','conflict']<>'{}'$old$,
   $new$d-ARRAY['quote','text','levels','target','conflict','claimScope','effectiveDate','effectiveUntil','refreshClass']<>'{}'$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing owner decision applicability fields'; END IF;
 def:=patched;
 patched:=replace(def,$old$  evidence:=studio.studio_knowledge_attributed_evidence(t.location_id,t.subject_id,receipt,'owner_decision'$old$,
   $new$  input:=input||(d-ARRAY['quote','text','levels','target','conflict']);
  PERFORM studio.studio_check_knowledge_applicability(t.location_id,input);
  evidence:=studio.studio_knowledge_attributed_evidence(t.location_id,t.subject_id,receipt,'owner_decision'$new$);
 IF patched=def THEN RAISE EXCEPTION 'Missing dated owner decision receipt'; END IF;
 EXECUTE patched;
END $migration$;
