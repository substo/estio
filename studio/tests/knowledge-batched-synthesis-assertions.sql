-- Slice 2.3b. Overviews regenerate in batches: children first, each dirty target once after its inputs settle,
-- and a late or obsolete result never replaces a newer one. Everything runs in one rolled-back transaction.
BEGIN;

CREATE TEMP TABLE kb_bs_state(k text PRIMARY KEY, v jsonb NOT NULL);
CREATE FUNCTION pg_temp.put(k text, v jsonb) RETURNS void LANGUAGE sql AS $$
  INSERT INTO kb_bs_state VALUES (k,v) ON CONFLICT (k) DO UPDATE SET v=excluded.v $$;
CREATE FUNCTION pg_temp.uid(k text) RETURNS uuid LANGUAGE sql AS $$ SELECT (v#>>'{}')::uuid FROM kb_bs_state WHERE kb_bs_state.k=uid.k $$;
CREATE FUNCTION pg_temp.loc() RETURNS text LANGUAGE sql AS $$ SELECT 'kb-batched-synthesis' $$;
CREATE FUNCTION pg_temp.route() RETURNS jsonb LANGUAGE sql AS $$
  SELECT '{"requested":{"kind":"chatgpt_subscription","model":"test-summary-model"},"candidates":[{"kind":"chatgpt_subscription","model":"test-summary-model"}]}'::jsonb $$;
CREATE FUNCTION pg_temp.name_of(topic uuid) RETURNS text LANGUAGE sql AS $$
  SELECT CASE WHEN topic=pg_temp.uid('S') THEN 'S' ELSE payload->>'name' END FROM studio.studio_knowledge_topics
  WHERE location_id=pg_temp.loc() AND id=topic $$;
CREATE FUNCTION pg_temp.jobs_of(name text) RETURNS integer LANGUAGE sql AS $$
  SELECT count(*)::int FROM studio.studio_jobs WHERE location_id=pg_temp.loc() AND kind='studio.knowledge_synthesize'
    AND idempotency_key LIKE 'knowledge-synthesis:'||pg_temp.uid(name)||':%' $$;

-- A model reply built from the job's own snapshot: it cites up to three Statements the snapshot allows.
CREATE FUNCTION pg_temp.output(job uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE snap jsonb; lines text; ids jsonb;
BEGIN
  SELECT payload->'snapshot' INTO snap FROM studio.studio_jobs WHERE id=job;
  SELECT string_agg(line,E'\n') INTO lines FROM (
    SELECT '- '||rtrim(t->>'statement','.')||' [t:'||(t->>'id')||'].' AS line
      FROM jsonb_array_elements(snap->'takeaways') t
    UNION ALL SELECT x FROM jsonb_array_elements(snap->'children') c,jsonb_array_elements_text(c->'claims') x
    LIMIT 3) selected;
  IF lines IS NULL THEN RETURN '{"headline":"","summary":"","brief":"","cited_insight_ids":[]}'; END IF;
  SELECT jsonb_agg(DISTINCT r[1]) INTO ids FROM regexp_matches(lines,'\[t:([0-9a-f-]{36})\]','g') r;
  RETURN jsonb_build_object('headline','Overview','summary','Generated overview','brief',
    '## overview'||E'\n'||lines,'cited_insight_ids',ids);
END $$;

-- One worker sweep: claim ready overviews, run them as a worker would, repeat until nothing is ready.
-- Returns the topic names in completion order.
CREATE FUNCTION pg_temp.sweep() RETURNS text[] LANGUAGE plpgsql AS $$
DECLARE r jsonb; o jsonb; done text[] := '{}'; lease uuid; round integer; claimed integer;
BEGIN
  FOR round IN 1..12 LOOP
    r := studio.studio_claim_knowledge_synthesis(pg_temp.loc(),10,pg_temp.route());
    claimed := 0;
    FOR o IN SELECT value FROM jsonb_array_elements(r) WHERE value->>'outcome'='queued' LOOP
      claimed := claimed+1;
    END LOOP;
    EXIT WHEN claimed=0;
    PERFORM studio.studio_claim_jobs('synthesis-worker',50,60);
    FOR o IN SELECT value FROM jsonb_array_elements(r) WHERE value->>'outcome'='queued' ORDER BY value->>'topicId' LOOP
      SELECT lease_token INTO lease FROM studio.studio_jobs WHERE id=(o->>'jobId')::uuid;
      ASSERT studio.studio_complete_job((o->>'jobId')::uuid,'synthesis-worker',lease,jsonb_build_object(
        'output',pg_temp.output((o->>'jobId')::uuid),'model','test-summary-model'));
      done := done||pg_temp.name_of((o->>'topicId')::uuid);
    END LOOP;
  END LOOP;
  RETURN done;
END $$;

-- A revision of a Statement, then the dirty marking a mutation performs in its own transaction.
CREATE FUNCTION pg_temp.revise(stm uuid, body text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE rev bigint;
BEGIN
  rev := studio.studio_knowledge_append_revision(pg_temp.loc(),stm,body,NULL,'missing','Fixture edit','approved','substo','kb-bs-owner');
  UPDATE studio.studio_knowledge_statements SET head_revision=rev WHERE location_id=pg_temp.loc() AND id=stm;
  PERFORM studio.studio_knowledge_mark_affected(pg_temp.loc(),ARRAY[stm]);
END $$;
CREATE FUNCTION pg_temp.add_statement(topic text, n integer, subject uuid DEFAULT pg_temp.uid('S')) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE stm uuid := gen_random_uuid();
BEGIN
  INSERT INTO studio.studio_knowledge_statements(location_id,id,subject_id,topic_id,status,authority,valid_from,payload,head_revision)
  VALUES (pg_temp.loc(),stm,subject,pg_temp.uid(topic),'approved','internal',clock_timestamp(),'{"kind":"claim"}',1);
  INSERT INTO studio.studio_knowledge_statement_revisions
    (location_id,statement_id,revision_no,full_text,level_state,reason,original_status,actor_clerk_user_id,actor_app,created_at)
  VALUES (pg_temp.loc(),stm,1,'Fixture '||topic||' statement '||n||'.','missing','fixture','approved','kb-bs-owner','substo',clock_timestamp());
  RETURN stm;
END $$;

-- Setup: S{A{A1,A2},B{B1},C{C1}} with 105 approved Statements. No briefs exist yet.
DO $$
DECLARE
  loc text := pg_temp.loc(); actor text := 'kb-bs-owner'; subject uuid; k text; n integer;
  names text[] := ARRAY['A','A1','A2','B','B1','C','C1'];
  parents text[] := ARRAY['S','A','A','S','B','S','C'];
  counts integer[] := ARRAY[0,50,30,0,20,0,5];
  i integer;
BEGIN
  PERFORM studio.studio_create_substo_location(loc,'Batched synthesis',actor);
  subject := (studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Platform','product',ARRAY['feature'])->>'topicId')::uuid;
  PERFORM pg_temp.put('S',to_jsonb(subject));
  FOR i IN 1..array_length(names,1) LOOP
    PERFORM pg_temp.put(names[i],to_jsonb((studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,
      pg_temp.uid(parents[i]),names[i])->>'topicId')::uuid));
    FOR n IN 1..counts[i] LOOP PERFORM pg_temp.add_statement(names[i],n); END LOOP;
  END LOOP;
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_statements WHERE location_id=loc)=105;
  ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_briefs WHERE location_id=loc);
END $$;

-- First generation: every topic once, children before parents, the subject last.
DO $$
DECLARE done text[]; stamps integer; cited uuid[]; bad integer;
BEGIN
  SET LOCAL studio.knowledge_synthesis_quiet = '0 seconds';
  done := pg_temp.sweep();
  ASSERT cardinality(done)=8, done::text;
  ASSERT (SELECT count(DISTINCT x) FROM unnest(done) x)=8, 'each overview regenerated once: '||done::text;
  ASSERT array_position(done,'A1')<array_position(done,'A') AND array_position(done,'A2')<array_position(done,'A')
    AND array_position(done,'B1')<array_position(done,'B') AND array_position(done,'C1')<array_position(done,'C'), done::text;
  ASSERT array_position(done,'A')<array_position(done,'S') AND array_position(done,'B')<array_position(done,'S')
    AND array_position(done,'C')<array_position(done,'S'), done::text;
  ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_briefs WHERE location_id=pg_temp.loc() AND stale);
  ASSERT pg_temp.jobs_of('A1')=1 AND pg_temp.jobs_of('S')=1;
  -- The subject cites only current approved Statements that sit below it.
  SELECT cited_insight_ids INTO cited FROM studio.studio_knowledge_briefs WHERE location_id=pg_temp.loc() AND topic_id=pg_temp.uid('S');
  ASSERT cardinality(cited)>0;
  SELECT count(*) INTO bad FROM unnest(cited) c WHERE NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_statement_heads h
    WHERE h.location_id=pg_temp.loc() AND h.id=c AND h.status='approved' AND h.superseded_by IS NULL AND h.topic_id<>pg_temp.uid('S'));
  ASSERT bad=0;
  SELECT count(*) INTO stamps FROM studio.studio_knowledge_overview_stamps WHERE location_id=pg_temp.loc() AND topic_id=pg_temp.uid('A1');
  ASSERT stamps=1;
END $$;

-- A 100-Statement batch (A1, A2 and B1) and a new brief-less topic D. Nothing runs while the inputs are still changing.
DO $$
DECLARE stm record; d uuid; before_jobs integer; done text[]; n integer := 0;
BEGIN
  SET LOCAL studio.knowledge_synthesis_quiet = '0 seconds';
  d := (studio.studio_create_knowledge_topic(pg_temp.loc(),'substo','kb-bs-owner',gen_random_uuid(),pg_temp.uid('S'),pg_temp.uid('S'),'D')->>'topicId')::uuid;
  PERFORM pg_temp.put('D',to_jsonb(d));
  PERFORM pg_temp.add_statement('D',1);
  INSERT INTO studio.studio_knowledge_changes(location_id,idempotency_key,request_id,kind,status,subject_id,mode,actor_app,
    actor_clerk_user_id,decided_at)
  VALUES (pg_temp.loc(),'batch-marker',gen_random_uuid(),'add','applied',pg_temp.uid('S'),'auto','substo','kb-bs-owner',clock_timestamp());
  PERFORM studio.studio_knowledge_mark_affected(pg_temp.loc(),'{}',ARRAY[d]);
  FOR stm IN SELECT s.id FROM studio.studio_knowledge_statements s JOIN studio.studio_knowledge_topics t ON t.id=s.topic_id AND t.location_id=s.location_id
    WHERE s.location_id=pg_temp.loc() AND t.payload->>'name' IN ('A1','A2','B1') ORDER BY s.id LOOP
    n := n+1;
    PERFORM pg_temp.revise(stm.id,'Revised fixture statement '||n||'.');
  END LOOP;
  ASSERT n=100, n::text;
  -- Still inside the quiet window: the batch waits.
  SET LOCAL studio.knowledge_synthesis_quiet = '45 seconds';
  before_jobs := (SELECT count(*) FROM studio.studio_jobs WHERE location_id=pg_temp.loc());
  ASSERT pg_temp.sweep()='{}';
  ASSERT (SELECT count(*) FROM studio.studio_jobs WHERE location_id=pg_temp.loc())=before_jobs;
  ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_due_knowledge_synthesis(pg_temp.loc()));
  -- Once settled each affected overview regenerates exactly once. The unrelated branch does no work.
  SET LOCAL studio.knowledge_synthesis_quiet = '0 seconds';
  done := pg_temp.sweep();
  ASSERT (SELECT array_agg(x ORDER BY x) FROM unnest(done) x)=ARRAY['A','A1','A2','B','B1','D','S'], done::text;
  ASSERT pg_temp.jobs_of('A1')=2 AND pg_temp.jobs_of('A2')=2 AND pg_temp.jobs_of('A')=2 AND pg_temp.jobs_of('B1')=2
    AND pg_temp.jobs_of('B')=2 AND pg_temp.jobs_of('S')=2 AND pg_temp.jobs_of('D')=1;
  ASSERT pg_temp.jobs_of('C')=1 AND pg_temp.jobs_of('C1')=1;
  ASSERT array_position(done,'A1')<array_position(done,'A') AND array_position(done,'D')<array_position(done,'S')
    AND array_position(done,'A')<array_position(done,'S'), done::text;
  ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_briefs WHERE location_id=pg_temp.loc() AND stale);
  ASSERT pg_temp.sweep()='{}';
END $$;

-- Races: a result built on older inputs, a second worker, a retried completion and a late save.
DO $$
DECLARE
  a1 uuid := pg_temp.uid('A1'); stm uuid; r jsonb; j1 uuid; j2 uuid; lease uuid; before_b studio.studio_knowledge_briefs;
  j1row studio.studio_jobs; stamps_before integer; c uuid; version_now bigint; updated_now timestamptz; children jsonb;
BEGIN
  SET LOCAL studio.knowledge_synthesis_quiet = '0 seconds';
  SELECT id INTO stm FROM studio.studio_knowledge_statements WHERE location_id=pg_temp.loc() AND topic_id=a1 ORDER BY id LIMIT 1;
  PERFORM pg_temp.revise(stm,'A first correction.');
  r := studio.studio_claim_knowledge_synthesis(pg_temp.loc(),10,pg_temp.route());
  SELECT (v->>'jobId')::uuid INTO j1 FROM jsonb_array_elements(r) v WHERE v->>'topicId'=a1::text AND v->>'outcome'='queued';
  ASSERT j1 IS NOT NULL, r::text;
  -- Worker one runs it. A second worker finds nothing to claim and the topic cannot be queued twice.
  PERFORM studio.studio_claim_jobs('worker-one',50,60);
  ASSERT (SELECT lease_owner FROM studio.studio_jobs WHERE id=j1)='worker-one';
  ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_claim_jobs('worker-two',50,60) c WHERE c.id=j1);
  ASSERT (SELECT lease_owner FROM studio.studio_jobs WHERE id=j1)='worker-one';
  ASSERT studio.studio_claim_knowledge_synthesis(pg_temp.loc(),10,pg_temp.route())='[]';
  -- The input moves while worker one is busy.
  PERFORM pg_temp.revise(stm,'A second correction.');
  SELECT * INTO j1row FROM studio.studio_jobs WHERE id=j1;
  SELECT * INTO before_b FROM studio.studio_knowledge_briefs WHERE location_id=pg_temp.loc() AND topic_id=a1;
  SELECT count(*) INTO stamps_before FROM studio.studio_knowledge_overview_stamps WHERE location_id=pg_temp.loc() AND topic_id=a1;
  -- The worker would skip it before spending a call.
  ASSERT NOT studio.studio_knowledge_synthesis_current(pg_temp.loc(),a1,(j1row.payload->>'briefVersion')::bigint,
    (j1row.payload->>'briefUpdatedAt')::timestamptz,j1row.payload->'overviewChildren');
  SELECT lease_token INTO lease FROM studio.studio_jobs WHERE id=j1;
  ASSERT studio.studio_complete_job(j1,'worker-one',lease,jsonb_build_object('output',pg_temp.output(j1),'model','test-summary-model'));
  ASSERT (SELECT result->>'staleAtCompletion'='true' FROM studio.studio_jobs WHERE id=j1);
  ASSERT (SELECT stale AND generated_by_job_id IS NOT DISTINCT FROM before_b.generated_by_job_id AND brief=before_b.brief
    FROM studio.studio_knowledge_briefs WHERE location_id=pg_temp.loc() AND topic_id=a1), 'the obsolete result was published';
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_overview_stamps WHERE location_id=pg_temp.loc() AND topic_id=a1)=stamps_before;

  -- The newest dirty request survives and runs next. Its parents follow.
  r := studio.studio_claim_knowledge_synthesis(pg_temp.loc(),10,pg_temp.route());
  SELECT (v->>'jobId')::uuid INTO j2 FROM jsonb_array_elements(r) v WHERE v->>'topicId'=a1::text AND v->>'outcome'='queued';
  ASSERT j2 IS NOT NULL AND j2<>j1, r::text;
  PERFORM studio.studio_claim_jobs('worker-two',50,60);
  SELECT lease_token INTO lease FROM studio.studio_jobs WHERE id=j2;
  ASSERT studio.studio_complete_job(j2,'worker-two',lease,jsonb_build_object('output',pg_temp.output(j2),'model','test-summary-model'));
  ASSERT (SELECT NOT stale AND generated_by_job_id=j2 FROM studio.studio_knowledge_briefs WHERE location_id=pg_temp.loc() AND topic_id=a1);
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_overview_stamps WHERE location_id=pg_temp.loc() AND topic_id=a1)=stamps_before+1;
  SELECT * INTO before_b FROM studio.studio_knowledge_briefs WHERE location_id=pg_temp.loc() AND topic_id=a1;

  -- A retried completion and the first worker's late save change nothing.
  ASSERT NOT studio.studio_complete_job(j2,'worker-two',lease,jsonb_build_object('output',pg_temp.output(j2),'model','test-summary-model'));
  ASSERT NOT studio.studio_save_knowledge_synthesis(j1row,pg_temp.output(j1),'test-summary-model');
  ASSERT NOT studio.studio_save_knowledge_synthesis((SELECT j FROM studio.studio_jobs j WHERE id=j2),pg_temp.output(j2),'test-summary-model');
  ASSERT (SELECT generated_by_job_id=j2 AND version=before_b.version AND brief=before_b.brief FROM studio.studio_knowledge_briefs
    WHERE location_id=pg_temp.loc() AND topic_id=a1);
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_overview_stamps WHERE location_id=pg_temp.loc() AND topic_id=a1)=stamps_before+1;

  -- Parents then regenerate once from the settled child; the unrelated branch still has one job each.
  PERFORM pg_temp.sweep();
  ASSERT pg_temp.jobs_of('A1')=4 AND pg_temp.jobs_of('A')=3 AND pg_temp.jobs_of('S')=3, pg_temp.jobs_of('A1')||'/'||pg_temp.jobs_of('A')||'/'||pg_temp.jobs_of('S');
  ASSERT pg_temp.jobs_of('C')=1 AND pg_temp.jobs_of('C1')=1 AND pg_temp.jobs_of('B')=2;
  ASSERT NOT EXISTS (SELECT 1 FROM studio.studio_knowledge_briefs WHERE location_id=pg_temp.loc() AND stale);

  -- The current-input check accepts exactly the live stamp and refuses a pinned brief.
  SELECT version,updated_at INTO version_now,updated_now FROM studio.studio_knowledge_briefs WHERE location_id=pg_temp.loc() AND topic_id=a1;
  children := studio.studio_knowledge_overview_children(pg_temp.loc(),a1);
  ASSERT studio.studio_knowledge_synthesis_current(pg_temp.loc(),a1,version_now,updated_now,children);
  ASSERT studio.studio_knowledge_synthesis_current(pg_temp.loc(),a1,version_now,updated_now,NULL);
  ASSERT NOT studio.studio_knowledge_synthesis_current(pg_temp.loc(),a1,version_now,updated_now,'{"statements":{},"topics":{}}');
  ASSERT NOT studio.studio_knowledge_synthesis_current(pg_temp.loc(),a1,version_now-1,updated_now,children);
  UPDATE studio.studio_knowledge_briefs SET model=':owner-pinned' WHERE location_id=pg_temp.loc() AND topic_id=a1;
  ASSERT NOT studio.studio_knowledge_synthesis_current(pg_temp.loc(),a1,version_now,updated_now,children);
  ASSERT NOT has_function_privilege('anon','studio.studio_knowledge_synthesis_current(text,uuid,bigint,timestamptz,jsonb)','EXECUTE');
  ASSERT has_function_privilege('service_role','studio.studio_knowledge_synthesis_current(text,uuid,bigint,timestamptz,jsonb)','EXECUTE');
  ASSERT NOT has_function_privilege('service_role','studio.studio_knowledge_synthesis_settled(text,uuid)','EXECUTE');
END $$;

-- The scheduled path is capped at five offers. Unavailable routes at the front
-- must yield across sweeps, while a blocked subtree still waits on its children.
DO $$
DECLARE
  loc text:=pg_temp.loc(); actor text:='kb-bs-owner'; blocked_actor text:='kb-bs-blocked-owner';
  blocked uuid; parent uuid; branch uuid; leaf uuid; stm uuid; attempt record; run jsonb;
  j uuid; device uuid; round integer; n integer; old_c bigint;
  done text[]:='{}'; skipped integer; offers integer; published jsonb; route jsonb; lease jsonb;
  token text:=repeat('5c',32);
BEGIN
  -- A separate Location member owns the blocked root. Route admission is still
  -- checked against the subject creation command and current membership.
  INSERT INTO studio.studio_location_members(location_id,location_app,clerk_user_id,role)
    VALUES(loc,'substo',blocked_actor,'admin');
  blocked:=(studio.studio_create_knowledge_subject(loc,'substo',blocked_actor,gen_random_uuid(),'Blocked','product',ARRAY['feature'])->>'topicId')::uuid;
  device:=public.test_knowledge_agent_pair(loc,actor,'BATSYNTH',token);
  UPDATE studio.studio_devices SET report=report||'{"knowledgeSynthesisVersion":2,"textRouteVersion":1}' WHERE id=device;
  route:=jsonb_build_object('candidates',jsonb_build_array(jsonb_build_object(
    'kind','device_codex','model','test-summary-model','deviceId',device)));
  parent:=(studio.studio_create_knowledge_topic(loc,'substo',blocked_actor,gen_random_uuid(),blocked,blocked,'Blocked branch')->>'topicId')::uuid;
  branch:=(studio.studio_create_knowledge_topic(loc,'substo',blocked_actor,gen_random_uuid(),blocked,parent,'Blocked subtopics')->>'topicId')::uuid;
  FOR n IN 1..6 LOOP
    leaf:=(studio.studio_create_knowledge_topic(loc,'substo',blocked_actor,gen_random_uuid(),blocked,branch,'Blocked '||n)->>'topicId')::uuid;
    stm:=gen_random_uuid();
    INSERT INTO studio.studio_knowledge_statements(location_id,id,subject_id,topic_id,status,authority,payload,head_revision)
      VALUES(loc,stm,blocked,leaf,'approved','internal','{}',1);
    INSERT INTO studio.studio_knowledge_statement_revisions(location_id,statement_id,revision_no,full_text,level_state,reason,
      original_status,actor_clerk_user_id,actor_app,created_at)
      VALUES(loc,stm,1,'Blocked fact.','missing','fixture','approved',blocked_actor,'substo',clock_timestamp());
  END LOOP;
  SELECT max(generation) INTO old_c FROM studio.studio_knowledge_overview_stamps WHERE location_id=loc AND topic_id=pg_temp.uid('C');
  SELECT id INTO stm FROM studio.studio_knowledge_statements WHERE location_id=loc AND topic_id=pg_temp.uid('B1') ORDER BY id LIMIT 1;
  PERFORM pg_temp.revise(stm,'A scheduled correction.');
  SET LOCAL studio.knowledge_synthesis_quiet='45 seconds';
  ASSERT NOT EXISTS (SELECT FROM studio.studio_due_knowledge_synthesis(loc) WHERE topic_id=pg_temp.uid('B1'));
  SET LOCAL studio.knowledge_synthesis_quiet='0 seconds';
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_synthesis_candidates(loc) WHERE ready)=7;
  UPDATE studio.studio_devices SET report=report||'{"knowledgeSynthesisVersion":1}' WHERE id=device;
  ASSERT studio.studio_claim_topic_knowledge_synthesis(loc,pg_temp.uid('B1'),'substo',actor,route)->>'outcome'='route_unavailable';
  UPDATE studio.studio_devices SET report=report||'{"knowledgeSynthesisVersion":2}' WHERE id=device;
  ASSERT EXISTS (SELECT FROM studio.studio_knowledge_synthesis_locations(25) WHERE location_id=loc);
  FOR round IN 1..6 LOOP
    skipped:=0;
    offers:=0;
    FOR attempt IN SELECT * FROM studio.studio_offer_due_knowledge_synthesis(loc) LOOP
      offers:=offers+1;
      ASSERT attempt.app='substo';
      IF attempt.actor=blocked_actor THEN
        run:=studio.studio_claim_topic_knowledge_synthesis(loc,attempt.topic_id,attempt.app,attempt.actor,'{"candidates":[]}');
        ASSERT run->>'outcome'='route_unavailable';
        skipped:=skipped+1;
        CONTINUE;
      END IF;
      ASSERT attempt.actor=actor;
      run:=studio.studio_claim_topic_knowledge_synthesis(loc,attempt.topic_id,attempt.app,attempt.actor,route);
      ASSERT run->>'outcome'='queued';
      j:=(run->>'jobId')::uuid;
      lease:=studio.studio_text_device_command(token,'substo','claim',
        '{"workerId":"scheduled-synthesis-worker","limit":1,"leaseSeconds":60,"textReady":true}')->0;
      ASSERT lease->>'id'=j::text AND lease->>'kind'='studio.text_run';
      ASSERT studio.studio_text_device_command(token,'substo','complete',jsonb_build_object(
        'workerId','scheduled-synthesis-worker','jobId',j,'leaseToken',lease->>'lease_token','result',
        jsonb_build_object('output',pg_temp.output(j),'model','test-summary-model','provider','codex')))='true';
      ASSERT (SELECT result->>'staleAtCompletion'='false' FROM studio.studio_jobs WHERE id=j);
      done:=done||pg_temp.name_of(attempt.topic_id);
    END LOOP;
    ASSERT offers<=5;
    IF round=1 THEN ASSERT skipped=5 AND done='{}'; END IF;
    EXIT WHEN done=ARRAY['B1','B','S'];
  END LOOP;
  ASSERT done=ARRAY['B1','B','S'];
  SELECT payload->'overviewChildren' INTO published FROM studio.studio_jobs
    WHERE id=(SELECT generated_by_job_id FROM studio.studio_knowledge_briefs WHERE location_id=loc AND topic_id=pg_temp.uid('B1'));
  ASSERT published#>>ARRAY['statements',stm::text]='3';
  ASSERT (SELECT max(generation) FROM studio.studio_knowledge_overview_stamps WHERE location_id=loc AND topic_id=pg_temp.uid('C'))=old_c;
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_overview_stamps WHERE location_id=loc AND topic_id IN (blocked,parent,branch));
  ASSERT NOT has_function_privilege('authenticated','studio.studio_offer_due_knowledge_synthesis(text)','EXECUTE');
  ASSERT has_function_privilege('service_role','studio.studio_offer_due_knowledge_synthesis(text)','EXECUTE');
END $$;

-- One child has three distinct claims. Only the third has joint support.
-- The same evidence lines must survive a parent and a subject publication.
DO $$
DECLARE
  loc text:=pg_temp.loc(); actor text:='kb-bs-owner'; root uuid; parent uuid; leaf uuid; target uuid;
  a uuid; b uuid; c uuid; d uuid; branch_name text;
  ids jsonb; lines text[]; expected jsonb; grouped jsonb;
  result jsonb; job uuid; lease uuid; snap jsonb; prior_generation bigint;
BEGIN
  SET LOCAL studio.knowledge_synthesis_quiet='0 seconds';
  root:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Ceramics','product',ARRAY['feature'])->>'topicId')::uuid;
  parent:=(studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),root,root,'Workshop')->>'topicId')::uuid;
  leaf:=(studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),root,parent,'Kiln')->>'topicId')::uuid;
  branch_name:='test-kiln';
  PERFORM pg_temp.put(branch_name,to_jsonb(leaf));
  a:=pg_temp.add_statement(branch_name,1,root); b:=pg_temp.add_statement(branch_name,2,root);
  c:=pg_temp.add_statement(branch_name,3,root); d:=pg_temp.add_statement(branch_name,4,root);
  PERFORM pg_temp.revise(a,'The kiln has a ceramic shelf.');
  PERFORM pg_temp.revise(b,'The glaze contains iron.');
  PERFORM pg_temp.revise(c,'The front gauge reads twelve hundred degrees.');
  PERFORM pg_temp.revise(d,'The rear gauge reads twelve hundred degrees.');
  lines:=ARRAY['- The kiln has a ceramic shelf [t:'||a||'].',
    '- The glaze contains iron [t:'||b||'].',
    '- Two gauges read twelve hundred degrees [t:'||c||'] [t:'||d||'].'];
  ids:=jsonb_build_array(a,b,c,d);
  expected:=jsonb_build_object('headline','Workshop facts','summary','Materials and temperature.',
    'brief','## overview'||E'\n'||array_to_string(lines,E'\n'),'cited_insight_ids',ids);
  grouped:=jsonb_set(expected,'{brief}',to_jsonb(replace(expected->>'brief',lines[1],
    '- The kiln has a ceramic shelf [t:'||a||'] [t:'||b||'] [t:'||c||'] [t:'||d||'].')));
  FOREACH target IN ARRAY ARRAY[leaf,parent,root] LOOP
    result:=studio.studio_request_knowledge_synthesis(loc,'substo',actor,gen_random_uuid(),target,pg_temp.route());
    ASSERT result->>'outcome'='queued',result::text;
    job:=(result->>'jobId')::uuid;
    PERFORM studio.studio_claim_jobs('evidence-precision',50,60);
    SELECT lease_token,payload->'snapshot' INTO STRICT lease,snap FROM studio.studio_jobs WHERE id=job;
    ASSERT snap->>'groundingVersion'='2';
    IF target IN (parent,root) THEN
      ASSERT (snap#>'{children,0,claims}') @> to_jsonb(lines) AND jsonb_array_length(snap#>'{children,0,claims}')=3;
      ASSERT NOT (snap#>'{children,0}' ? 'citedInsightIds');
      BEGIN
        PERFORM studio.studio_complete_job(job,'evidence-precision',lease,
          jsonb_build_object('output',grouped,'model','test-summary-model'));
        RAISE EXCEPTION 'A child citation bundle published';
      EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
      BEGIN
        PERFORM studio.studio_complete_job(job,'evidence-precision',lease,jsonb_build_object('output',
          jsonb_set(expected,'{brief}',to_jsonb(replace(expected->>'brief','ceramic shelf','steel shelf'))),'model','test-summary-model'));
        RAISE EXCEPTION 'An altered inherited claim published';
      EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    END IF;
    ASSERT studio.studio_complete_job(job,'evidence-precision',lease,jsonb_build_object('output',expected,'model','test-summary-model'));
    ASSERT (SELECT brief=expected->>'brief' AND NOT stale FROM studio.studio_knowledge_briefs WHERE (location_id,topic_id)=(loc,target));
  END LOOP;
  SELECT max(o.generation) INTO prior_generation FROM studio.studio_knowledge_overview_stamps o WHERE (location_id,topic_id)=(loc,parent);

  -- Simulate a saved v1 ancestor with a bundled citation line. The refreshed
  -- subject can still reuse the independently cited origin, and the old brief stays readable.
  UPDATE studio.studio_jobs SET payload=jsonb_set(payload,'{promptVersion}','"studio.knowledge-synthesize.v1"')
    WHERE id IN (SELECT generated_by_job_id FROM studio.studio_knowledge_briefs WHERE location_id=loc AND topic_id IN (parent,leaf));
  UPDATE studio.studio_knowledge_briefs SET brief=grouped->>'brief' WHERE (location_id,topic_id)=(loc,parent);
  snap:=studio.studio_knowledge_synthesis_snapshot(loc,root);
  ASSERT (snap#>'{children,0,claims}') @> to_jsonb(lines) AND jsonb_array_length(snap#>'{children,0,claims}')=3;

  -- Refresh can reorder inherited text with the same input stamp. The next reader must
  -- see a new child generation, even when the headline, summary and citation set match.
  result:=studio.studio_request_knowledge_synthesis(loc,'substo',actor,gen_random_uuid(),parent,pg_temp.route());
  ASSERT result->>'outcome'='queued';
  job:=(result->>'jobId')::uuid;
  PERFORM studio.studio_claim_jobs('evidence-precision',50,60);
  SELECT lease_token INTO STRICT lease FROM studio.studio_jobs WHERE id=job;
  ASSERT studio.studio_complete_job(job,'evidence-precision',lease,jsonb_build_object('output',
    jsonb_set(expected,'{brief}',to_jsonb('## overview'||E'\n'||array_to_string(ARRAY[lines[2],lines[1],lines[3]],E'\n'))),
    'model','test-summary-model'));
  ASSERT (SELECT max(o.generation)=prior_generation+1 FROM studio.studio_knowledge_overview_stamps o WHERE (location_id,topic_id)=(loc,parent));
  ASSERT (SELECT stale FROM studio.studio_knowledge_briefs WHERE (location_id,topic_id)=(loc,root));
END $$;

ROLLBACK;
