-- Keep routing, current Statement selection and input budgets from the existing snapshot.
ALTER FUNCTION studio.studio_knowledge_synthesis_snapshot(text,uuid)
  RENAME TO studio_knowledge_synthesis_snapshot_before_grounding;

CREATE FUNCTION studio.studio_knowledge_synthesis_snapshot(p_location text,p_topic uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 WITH RECURSIVE base AS MATERIALIZED (
   SELECT studio.studio_knowledge_synthesis_snapshot_before_grounding(p_location,p_topic) AS snapshot
 ), branches AS MATERIALIZED (
   SELECT t.id,child.item,
     j.payload->>'promptVersion' IS NOT DISTINCT FROM 'studio.knowledge-synthesize.v2' AS grounded
   FROM base CROSS JOIN LATERAL jsonb_array_elements(snapshot->'children') child(item)
   JOIN studio.studio_knowledge_topics t ON (t.location_id,t.id)=(p_location,(child.item->>'id')::uuid)
   JOIN studio.studio_knowledge_briefs b ON (b.location_id,b.topic_id)=(t.location_id,t.id)
   LEFT JOIN studio.studio_jobs j ON (j.location_id,j.id)=(b.location_id,b.generated_by_job_id)
 ), members AS (
   SELECT id AS branch,id AS topic,item,grounded,0 AS depth FROM branches
   UNION ALL
   -- Before v2 an intermediate brief could mix unrelated citations. Recover evidence
   -- from the originating current briefs, within the immediate child's existing ID cap.
   SELECT m.branch,t.id,m.item,false,m.depth+1
   FROM members m JOIN studio.studio_knowledge_topics t ON t.location_id=p_location AND t.parent_id=m.topic
   WHERE NOT m.grounded
 ), selected AS (
   SELECT m.branch,m.depth,m.topic,lines.ord,lines.line,refs.ids
   FROM members m
   JOIN studio.studio_knowledge_briefs b ON (b.location_id,b.topic_id)=(p_location,m.topic)
   JOIN studio.studio_jobs j ON (j.location_id,j.id)=(b.location_id,b.generated_by_job_id)
   CROSS JOIN LATERAL unnest(string_to_array(b.brief,E'\n')) WITH ORDINALITY AS lines(line,ord)
   CROSS JOIN LATERAL (
     SELECT array_agg(DISTINCT r[1]) AS ids
     FROM regexp_matches(lines.line,'\[t:([0-9a-f-]{36})\]','g') r
   ) refs
   WHERE NOT b.stale AND NOT studio.studio_knowledge_brief_pinned(b)
     AND j.payload->>'promptVersion' IN ('studio.knowledge-synthesize.v1','studio.knowledge-synthesize.v2')
     AND j.payload->'overviewChildren'=studio.studio_knowledge_overview_children(p_location,m.topic)
     AND left(lines.line,2)='- ' AND octet_length(lines.line)<=1500
     AND refs.ids IS NOT NULL AND m.item->'citedInsightIds' @> to_jsonb(refs.ids)
     AND (j.payload->>'promptVersion'='studio.knowledge-synthesize.v2'
       OR j.payload#>'{overviewChildren,statements}' ?& refs.ids)
 ), unique_lines AS (
   SELECT DISTINCT ON (branch,line) branch,depth,topic,ord,line,ids
   FROM selected ORDER BY branch,line,depth,topic,ord
 ), bounded_lines AS (
   SELECT * FROM (
     SELECT *,row_number() OVER w AS rank,sum(octet_length(to_jsonb(line)::text)+2) OVER w AS bytes
     FROM unique_lines WINDOW w AS (PARTITION BY branch ORDER BY depth,topic,ord)
   ) candidates WHERE rank<=16 AND bytes<=9500
 ), children AS (
   SELECT b.id,jsonb_build_object('id',b.id,'name',b.item->'name','claims',
     (SELECT jsonb_agg(line ORDER BY depth,topic,ord) FROM bounded_lines l WHERE l.branch=b.id)) AS item
   FROM branches b WHERE EXISTS (SELECT FROM bounded_lines l WHERE l.branch=b.id)
 ), bounded_children AS (
   SELECT id,item FROM (
     SELECT *,sum(octet_length(item::text)+2) OVER (ORDER BY id) AS bytes FROM children
   ) candidates WHERE bytes<=10000
 )
 SELECT jsonb_set(snapshot,'{children}',coalesce((SELECT jsonb_agg(item ORDER BY id) FROM bounded_children),'[]'))
   || jsonb_build_object('groundingVersion',2,'coverage',(snapshot->'coverage')||jsonb_build_object(
     'includedChildren',(SELECT count(*) FROM bounded_children),
     'omittedChildCitations',(snapshot#>>'{coverage,omittedChildCitations}')::bigint+(
       SELECT coalesce(sum(jsonb_array_length(b.item->'citedInsightIds')-(
         SELECT count(DISTINCT id) FROM bounded_lines l CROSS JOIN LATERAL unnest(l.ids) AS ref(id)
         WHERE l.branch=b.id AND EXISTS (SELECT FROM bounded_children c WHERE c.id=b.id))),0) FROM branches b)))
 FROM base
$$;

REVOKE ALL ON FUNCTION studio.studio_knowledge_synthesis_snapshot(text,uuid),
 studio.studio_knowledge_synthesis_snapshot_before_grounding(text,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_synthesis_has_evidence(p_snapshot jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT jsonb_array_length(p_snapshot->'takeaways')>0 OR EXISTS (
   SELECT FROM jsonb_array_elements(p_snapshot->'children') c
   WHERE jsonb_array_length(coalesce(c->'claims',c->'citedInsightIds'))>0)
$$;

DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_enqueue_knowledge_synthesis_job(text,uuid,text,text,jsonb,boolean)'::regprocedure);
  patched:=replace(def,'studio.knowledge-synthesize.v1','studio.knowledge-synthesize.v2');
  IF patched=def THEN RAISE EXCEPTION 'Missing synthesis prompt version'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_complete_job_before_reading_levels(uuid,text,uuid,jsonb)'::regprocedure);
  patched:=replace(def,$old$payload->>'promptVersion'='studio.knowledge-synthesize.v1'$old$,
    $new$payload->>'promptVersion' IN ('studio.knowledge-synthesize.v1','studio.knowledge-synthesize.v2')$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing synthesis completion dispatch'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_pick_text_device_before_consumers(text,text,text,text,jsonb,jsonb,text,uuid)'::regprocedure);
  patched:=replace(def,$old$d.report->>'knowledgeSynthesisVersion' IS DISTINCT FROM '1'$old$,
    $new$(CASE WHEN p_snapshot->>'groundingVersion'='2'
       THEN d.report->>'knowledgeSynthesisVersion' IS DISTINCT FROM '2'
       ELSE coalesce(d.report->>'knowledgeSynthesisVersion','') NOT IN ('1','2') END)$new$);
  IF patched=def THEN RAISE EXCEPTION 'Missing synthesis companion admission'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_validate_knowledge_synthesis(jsonb,jsonb)'::regprocedure);
  patched:=replace(def,' used text[]; listed text[];',' used text[]; listed text[]; line_ids text[];');
  patched:=replace(patched,$old$   bullet:=true;$old$,$new$   IF p_snapshot->>'groundingVersion'='2' THEN
     SELECT array_agg(m[1]) INTO line_ids FROM regexp_matches(line,marker,'g') m;
     IF cardinality(line_ids)<>(SELECT count(DISTINCT id) FROM unnest(line_ids) id)
       OR (NOT EXISTS (SELECT FROM jsonb_array_elements(p_snapshot->'children') c WHERE c->'claims' ? line)
         AND EXISTS (SELECT id FROM unnest(line_ids) id EXCEPT
           SELECT t->>'id' FROM jsonb_array_elements(p_snapshot->'takeaways') t)) THEN
       RAISE EXCEPTION 'Knowledge synthesis bullet exceeds its supplied evidence' USING ERRCODE='22023';
     END IF;
   END IF;
   bullet:=true;$new$);
  patched:=replace(patched,'OR used IS DISTINCT FROM listed OR EXISTS (',
    'OR used IS DISTINCT FROM listed OR (p_snapshot->>''groundingVersion'' IS DISTINCT FROM ''2'' AND EXISTS (');
  patched:=replace(patched,') THEN RAISE EXCEPTION ''Invalid Knowledge synthesis citations''', ')) THEN RAISE EXCEPTION ''Invalid Knowledge synthesis citations''');
  IF position('bullet exceeds its supplied evidence' IN patched)=0 THEN RAISE EXCEPTION 'Missing synthesis bullet validator'; END IF;
  EXECUTE patched;

  def:=pg_get_functiondef('studio.studio_save_knowledge_synthesis(studio.studio_jobs,jsonb,text)'::regprocedure);
  patched:=replace(def,'parent uuid; ids uuid[];', 'parent uuid; ids uuid[]; stamp jsonb;');
  patched:=replace(patched,$old$ IF coalesce(studio.studio_knowledge_record_overview_stamp(j.location_id,topic,
   j.payload->'overviewChildren')->>'outcome','stale')='stale' THEN RETURN false; END IF;$old$,$new$ IF j.payload->>'promptVersion'='studio.knowledge-synthesize.v1' AND EXISTS (
   SELECT FROM jsonb_array_elements(j.payload#>'{snapshot,children}') c WHERE jsonb_array_length(c->'citedInsightIds')>0
 ) THEN
   PERFORM studio.studio_mark_knowledge_briefs_stale(j.location_id,ARRAY[topic]);
   RETURN false;
 END IF;
 IF j.payload->>'promptVersion'='studio.knowledge-synthesize.v2'
   AND j.payload#>'{snapshot,children}' IS DISTINCT FROM
     studio.studio_knowledge_synthesis_snapshot(j.location_id,topic)->'children' THEN
   PERFORM studio.studio_mark_knowledge_briefs_stale(j.location_id,ARRAY[topic]);
   RETURN false;
 END IF;
 stamp:=studio.studio_knowledge_record_overview_stamp(j.location_id,topic,j.payload->'overviewChildren');
 IF coalesce(stamp->>'outcome','stale')='stale' THEN RETURN false; END IF;
 -- A refresh can change what parents inherit even with the same input stamps.
 IF stamp->>'outcome'='unchanged' AND b.brief IS DISTINCT FROM p_output->>'brief' THEN
   INSERT INTO studio.studio_knowledge_overview_stamps(location_id,topic_id,generation,children)
   VALUES (j.location_id,topic,(stamp->>'generation')::bigint+1,j.payload->'overviewChildren');
 END IF;$new$);
  patched:=replace(patched,$old$(b.headline,b.summary,b.cited_insight_ids) IS DISTINCT FROM (p_output->>'headline',p_output->>'summary',ids)$old$,
    $new$(b.headline,b.summary,b.brief,b.cited_insight_ids) IS DISTINCT FROM (p_output->>'headline',p_output->>'summary',p_output->>'brief',ids)$new$);
  IF position('stamp:=studio.studio_knowledge_record_overview_stamp' IN patched)=0 THEN
    RAISE EXCEPTION 'Missing synthesis publication fence';
  END IF;
  EXECUTE patched;
END $migration$;

-- Apply the visibility downgrade after both evidence types have been resolved.
DO $migration$
DECLARE def text; patched text;
BEGIN
  def:=pg_get_functiondef('studio.studio_present_knowledge_answer(studio.studio_knowledge_answer_turns,text)'::regprocedure);
  patched:=replace(def,$old$IF hidden THEN outcome:=CASE WHEN claims='[]' THEN 'unknown' ELSE 'uncertain' END; END IF;$old$,
    $new$IF t.discussion_id IS NULL AND hidden THEN outcome:=CASE WHEN claims='[]' THEN 'unknown' ELSE 'uncertain' END; END IF;$new$);
  patched:=replace(patched,$old$    END LOOP;
  END IF;
  RETURN jsonb_build_object('id',t.request_id,$old$,$new$    END LOOP;
    IF hidden OR quotes IS DISTINCT FROM coalesce(t.answer->'discussionQuotes','[]'::jsonb) THEN
      outcome:=CASE WHEN claims='[]' AND quotes='[]' THEN 'unknown' ELSE 'uncertain' END;
    END IF;
  END IF;
  RETURN jsonb_build_object('id',t.request_id,$new$);
  IF position('quotes IS DISTINCT FROM coalesce' IN patched)=0 THEN RAISE EXCEPTION 'Missing Discuss readback fence'; END IF;
  EXECUTE patched;
END $migration$;
