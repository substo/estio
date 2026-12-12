-- Exercise the migrated readers with synthetic content through the leased paste tools.
BEGIN;
\ir knowledge-atomic-apply-fixture.sql

CREATE TEMP TABLE active_reader_fixture (
  location_id text, actor text, token text, subject_id uuid, topic_id uuid, confirm_id uuid
);

DO $$
DECLARE
  loc text := 'kb-active-readers'; actor text := 'kb-active-owner'; token text := repeat('a9',32);
  setup jsonb; source_id uuid; topic uuid; confirmed uuid := gen_random_uuid();
BEGIN
  setup := public.test_knowledge_agent_fixture(loc,actor,'codex',token,'KBRDRQTX');
  topic := (setup->>'alerts')::uuid;
  SELECT i.source_id INTO STRICT source_id FROM studio.studio_knowledge_insights i WHERE i.location_id=loc AND i.id=(setup->>'takeaway')::uuid;
  UPDATE studio.studio_devices SET report=report||'{"knowledgeAgentPasteVersion":2}' WHERE id=(setup->>'device')::uuid;
  INSERT INTO studio.studio_knowledge_insights(location_id,id,source_id,topic_id,status,statement,payload,authority)
  VALUES (loc,confirmed,source_id,topic,'approved','Estio editions share the same Location rules.','{}','internal');
  PERFORM public.test_copy_statement_baseline(loc);
  INSERT INTO studio.studio_knowledge_briefs(location_id,topic_id,headline,summary,brief,stale,stale_since)
  VALUES (loc,topic,'Brief','Summary','Body',false,NULL)
  ON CONFLICT (location_id,topic_id) DO UPDATE SET stale=false,stale_since=NULL;
  INSERT INTO active_reader_fixture VALUES (loc,actor,token,(setup->>'subject')::uuid,topic,confirmed);
END $$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$ SELECT true $$;

DO $$
DECLARE
  loc text; actor text; token text; subject uuid; topic uuid; confirmed uuid;
  phrase text := 'Zircon clockwork archives retain hourly copies.'; wait_phrase text := 'Tourmaline records keep daily snapshots.';
  staged_run jsonb; added_receipt uuid; waiting uuid; new_statement uuid; answer_job uuid;
  paste_job uuid; skip_job uuid; r jsonb; child_stamps jsonb; overview studio.studio_jobs%rowtype;
  output jsonb;
BEGIN
  SELECT * INTO STRICT loc,actor,token,subject,topic,confirmed FROM active_reader_fixture;
  PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,NULL,'auto');
  staged_run := pg_temp.stage(loc,actor,token,subject,topic,phrase,jsonb_build_object('changes',jsonb_build_array(
    jsonb_build_object('key','clockwork','op','add','quote',phrase,'text',phrase,'base','{}'::jsonb))));
  added_receipt := pg_temp.receipt(loc,staged_run,'clockwork');
  SELECT result INTO STRICT r FROM studio.studio_knowledge_changes WHERE location_id=loc AND idempotency_key=added_receipt::text;
  ASSERT r->>'outcome'='applied', r::text;
  new_statement := (r->>'statementId')::uuid;
  SELECT job_id INTO STRICT paste_job FROM studio.studio_knowledge_paste_runs WHERE location_id=loc AND version_id=(staged_run->>'version')::uuid;

  ASSERT EXISTS (SELECT 1 FROM studio.studio_knowledge_statement_heads h
    JOIN studio.studio_knowledge_statement_evidence e ON (e.location_id,e.statement_id,e.revision_no)=(h.location_id,h.id,h.version)
    WHERE h.location_id=loc AND h.subject_id=subject AND h.topic_id=topic AND h.status='approved'
      AND h.superseded_by IS NULL AND h.id=new_statement AND h.statement=phrase AND h.levels ? 'bullets' AND e.payload->>'quote'=phrase);
  r := studio.studio_knowledge_read(loc,subject,'search_knowledge','{"query":"zircon clockwork"}','owner');
  ASSERT r#>>'{items,0,id}'=new_statement::text AND r#>>'{items,0,snippet}'=phrase, r::text;
  r := studio.studio_search_knowledge(loc,'zircon clockwork',subject,NULL);
  ASSERT r#>>'{takeaways,0,id}'=new_statement::text AND r#>>'{takeaways,0,quote}'=phrase, r::text;
  r := studio.studio_knowledge_read(loc,subject,'read_section',jsonb_build_object('id',new_statement),'owner');
  ASSERT position(phrase IN r::text)>0 AND jsonb_array_length(r->'evidenceRefs')=1, r::text;

  INSERT INTO studio.studio_jobs(id,location_id,kind,idempotency_key,status,created_by_clerk_user_id,payload,result,finished_at)
  VALUES (gen_random_uuid(),loc,'studio.knowledge_agent','answer-clockwork','succeeded',actor,
    jsonb_build_object('subjectId',subject,'answerOnly',true),jsonb_build_object('reply','Learned from '||new_statement),clock_timestamp())
  RETURNING id INTO answer_job;
  r := studio.studio_read_knowledge_answer(loc,'substo',actor,answer_job);
  ASSERT r#>>'{citations,0,id}'=new_statement::text AND r#>>'{citations,0,text}'=phrase, r::text;

  ASSERT studio.studio_search_knowledge('different-location','zircon clockwork',subject,NULL)->'takeaways'='[]'::jsonb;
  BEGIN
    PERFORM studio.studio_knowledge_read('different-location',subject,'read_section',jsonb_build_object('id',new_statement),'owner');
    RAISE EXCEPTION 'A different Location read the Statement';
  EXCEPTION WHEN SQLSTATE 'KA001' THEN NULL; END;
  ASSERT studio.studio_knowledge_read(loc,subject,'search_knowledge','{"query":"zircon clockwork"}','public')->'items'='[]'::jsonb;
  ASSERT studio.studio_knowledge_read(loc,subject,'list_outline','{}','public')->'items'='[]'::jsonb;
  BEGIN
    PERFORM studio.studio_knowledge_read(loc,subject,'read_section',jsonb_build_object('id',new_statement),'public');
    RAISE EXCEPTION 'A public reader read a private Statement';
  EXCEPTION WHEN SQLSTATE 'KA001' THEN NULL; END;
  ASSERT NOT has_table_privilege('anon','studio.studio_knowledge_statement_heads','SELECT');
  ASSERT NOT has_table_privilege('authenticated','studio.studio_knowledge_statement_evidence','SELECT');

  ASSERT (SELECT added=1 AND updated=0 AND pending=0 AND receipt_id=added_receipt AND subject_id=subject AND app='substo'
    FROM studio.studio_knowledge_change_notices n WHERE n.location_id=loc AND n.job_id=paste_job);
  UPDATE studio.studio_jobs SET status='cancelled' WHERE id=paste_job;
  UPDATE studio.studio_jobs SET status='succeeded' WHERE id=paste_job;
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_change_notices n WHERE n.location_id=loc AND n.job_id=paste_job)=1;

  ASSERT EXISTS (SELECT 1 FROM studio.studio_knowledge_synthesis_candidates(loc) WHERE topic_id=topic AND ready);
  child_stamps := studio.studio_knowledge_overview_children(loc,topic);
  SELECT jsonb_build_object('topicId',topic,'briefVersion',b.version::text,'briefUpdatedAt',b.updated_at,
    'snapshot',studio.studio_knowledge_synthesis_snapshot(loc,topic),'overviewChildren',child_stamps)
  INTO overview.payload FROM studio.studio_knowledge_briefs b WHERE b.location_id=loc AND b.topic_id=topic;
  overview.location_id:=loc; overview.id:=paste_job;
  output:=jsonb_build_object('headline','Clockwork archives','summary',phrase,
    'brief',E'## Overview\n- '||rtrim(phrase,'.')||' [t:'||new_statement||'].','cited_insight_ids',jsonb_build_array(new_statement));
  ASSERT studio.studio_save_knowledge_synthesis(overview,output,'disposable-test');
  ASSERT EXISTS (SELECT 1 FROM studio.studio_knowledge_overview_stamps o WHERE (o.location_id,o.topic_id,o.children)=(loc,topic,child_stamps));

  ASSERT studio.studio_undo_knowledge_update(loc,'substo',actor,gen_random_uuid(),added_receipt)->>'outcome'='undone';
  ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_statement_heads h WHERE h.location_id=loc AND h.id=new_statement AND h.status='approved');
  ASSERT NOT (studio.studio_knowledge_read(loc,subject,'search_knowledge','{"query":"zircon clockwork"}','owner')->'items' @> jsonb_build_array(jsonb_build_object('id',new_statement)));
  ASSERT studio.studio_search_knowledge(loc,'zircon clockwork',subject,NULL)->'takeaways'='[]'::jsonb;
  ASSERT studio.studio_read_knowledge_answer(loc,'substo',actor,answer_job)->'citations'='[]'::jsonb;
  ASSERT EXISTS (SELECT 1 FROM studio.studio_knowledge_synthesis_candidates(loc) WHERE topic_id=topic AND ready);
  ASSERT studio.studio_knowledge_record_overview_stamp(loc,topic,child_stamps)->>'outcome'='stale';
  ASSERT NOT studio.studio_save_knowledge_synthesis(overview,output,'disposable-test');

  PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,NULL,'ask');
  staged_run := pg_temp.stage(loc,actor,token,subject,topic,wait_phrase,jsonb_build_object('changes',jsonb_build_array(
    jsonb_build_object('key','pending','op','add','quote',wait_phrase,'text',wait_phrase,'base','{}'::jsonb))));
  waiting := pg_temp.receipt(loc,staged_run,'pending');
  ASSERT (SELECT added=0 AND updated=0 AND pending=1 AND subject_id=subject FROM studio.studio_knowledge_change_notices WHERE receipt_id=waiting);
  staged_run := pg_temp.stage(loc,actor,token,subject,topic,'No durable change.','{"reads":[],"changes":[]}');
  SELECT job_id INTO STRICT skip_job FROM studio.studio_knowledge_paste_runs WHERE location_id=loc AND version_id=(staged_run->>'version')::uuid;
  ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_change_notices WHERE job_id=skip_job);
  staged_run := pg_temp.stage(loc,actor,token,subject,topic,'Estio editions share the same Location rules.',
    jsonb_build_object('reads',jsonb_build_array(confirmed),'changes',jsonb_build_array(
      jsonb_build_object('key','confirm','op','confirm','quote','Estio editions share the same Location rules.',
        'targets',jsonb_build_array(confirmed),'base',jsonb_build_object(confirmed,1)))));
  SELECT job_id INTO STRICT skip_job FROM studio.studio_knowledge_paste_runs WHERE location_id=loc AND version_id=(staged_run->>'version')::uuid;
  ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_change_notices WHERE job_id=skip_job);

  -- Leave a live automatic change for the application's own outline query.
  PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,NULL,'auto');
  PERFORM pg_temp.stage(loc,actor,token,subject,topic,'Obsidian archives keep quarterly snapshots.',
    '{"changes":[{"key":"outline-test","op":"add","quote":"Obsidian archives keep quarterly snapshots.","text":"Obsidian archives keep quarterly snapshots.","base":{}}]}');
END $$;

COMMIT;
