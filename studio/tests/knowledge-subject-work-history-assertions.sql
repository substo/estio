BEGIN;
\ir knowledge-phase6-paste-fixture.sql

CREATE FUNCTION pg_temp.bin_fact(loc text,actor text,token text,subject uuid,topic uuid,fact text)
RETURNS jsonb LANGUAGE sql AS $$
  SELECT pg_temp.stage(loc,actor,token,subject,topic,fact,jsonb_build_object('reads','[]'::jsonb,
    'changes',jsonb_build_array(jsonb_build_object('key','fact','op','add','quote',fact,'text',fact,'base','{}'::jsonb))))
$$;

DO $$
DECLARE
  loc text:='fixture-subject-work-history'; actor text:='fixture-work-owner'; token text:=encode(sha256(convert_to(loc,'UTF8')),'hex');
  subject uuid; sibling uuid; topic uuid; device uuid; watch uuid; library uuid:=gen_random_uuid();
  setup_id uuid; setup_lease jsonb; setup_note jsonb; setup_proposal uuid; start jsonb; state jsonb;
  capture jsonb; original uuid; edited uuid; pending uuid; decision uuid:=gen_random_uuid(); fact uuid; evidence uuid;
  summary_route jsonb:='{"requested":{"kind":"device_codex"},"candidates":[{"kind":"device_codex"}]}';
  summary_output jsonb; job uuid; successful uuid; stale_job uuid; failed_job uuid; review uuid; claim jsonb; lease jsonb;
  other_job uuid; other_review uuid; answer uuid; preview jsonb; saved jsonb; before_history jsonb;
  expected_commands jsonb; expected_jobs jsonb; expected_reviews jsonb; structure_id uuid:=gen_random_uuid(); change jsonb; confirmation uuid:=gen_random_uuid();
BEGIN
  ASSERT current_setting('server_version_num')::integer / 10000=17;
  ASSERT EXISTS (SELECT FROM pg_extension WHERE extname='vector');
  PERFORM studio.studio_create_substo_location(loc,'Synthetic Reading Room',actor);
  INSERT INTO studio.studio_knowledge_agent_locations VALUES(loc);
  device:=public.test_knowledge_agent_pair(loc,actor,'KBWRKDXA',token);
  UPDATE studio.studio_devices SET seen_at=statement_timestamp(),report=report||'{"knowledgeAgentVersion":1,"knowledgeAgentPasteVersion":2,
    "knowledgeAgentSetupOutlineVersion":1,"knowledgeAgentBudgetVersion":1,"knowledgeAgentAnswerVersion":2,
    "knowledgeProjectAccessVersion":1,"knowledgeProjectTopicVersion":1,"knowledgeProjectOverviewVersion":1,"knowledgeProjectContinuationVersion":1,
    "knowledgeAgentProviders":["codex"],"deviceAiRouteVersion":1,"textRouteVersion":1,"knowledgeSynthesisVersion":2,
    "handlers":["studio.text_run","studio.knowledge_agent"]}' WHERE id=device;
  subject:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Reading Room','blank','{}')->>'topicId')::uuid;
  sibling:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Community Garden','blank','{}')->>'topicId')::uuid;
  INSERT INTO studio.studio_records(location_id,id,kind,title,payload) VALUES(loc,library,'reference','Shared timetable','{}');
  INSERT INTO studio.studio_knowledge_subject_sources(location_id,subject_id,kind,name,library_record_id)
    VALUES(loc,subject,'library_item','Shared timetable',library),(loc,sibling,'library_item','Shared timetable',library);

  start:=studio.studio_start_knowledge_setup(loc,'substo',actor,gen_random_uuid(),subject,'Collect hours and lending rules.');
  setup_id:=(start->>'jobId')::uuid;
  claim:=studio.studio_priority_device_command(token,'substo','claim',
    '{"workerId":"work-setup","limit":1,"leaseSeconds":90,"knowledgeAgentReady":true,"knowledgeAgentBudgetVersion":1,
      "knowledgeProjectAccessVersion":1,"knowledgeProjectTopicVersion":1,"knowledgeProjectOverviewVersion":1,"knowledgeProjectContinuationVersion":1}')->0;
  ASSERT claim->>'id'=setup_id::text,coalesce(claim::text,'Setup lease missing');
  setup_lease:=jsonb_build_object('workerId','work-setup','jobId',setup_id,'leaseToken',claim->'lease_token',
    'capability',claim#>'{payload,capability}');
  setup_note:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',setup_lease||jsonb_build_object(
    'tool','read_source_chunk','input',jsonb_build_object('sourceRevisionId',claim#>'{payload,sourceRevisionId}')));
  state:=studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',setup_lease||
    '{"tool":"propose_setup","input":{"goal":"Collect reading room rules.","lenses":["how_to"],
      "reason":"The reader needs opening and lending rules.","outline":[{"name":"Opening hours"},{"name":"Lending"}]}}');
  setup_proposal:=(state->>'proposalId')::uuid;
  PERFORM studio.studio_knowledge_agent_device_command(token,'substo','knowledge_agent_tool',setup_lease||jsonb_build_object(
    'tool','complete_intake','input',jsonb_build_object('processedPartIds',jsonb_build_array(setup_note->'partId'),
      'proposalIds','[]'::jsonb,'skipReason','Submitted the outline.')));
  ASSERT studio.studio_knowledge_agent_device_command(token,'substo','complete',setup_lease||jsonb_build_object('result',
    jsonb_build_object('capability',setup_lease->'capability','provider','codex','model','native-default',
      'knowledgeAgent',true,'usage','{"input":0,"cached":0,"output":0}'::jsonb,'wallMs',0,'reply','The outline is ready.')))='true';
  state:=studio.studio_decide_knowledge_setup(loc,'substo',actor,gen_random_uuid(),subject,setup_proposal,'keep');
  topic:=(state#>>'{outline,0,id}')::uuid;
  ASSERT topic IS NOT NULL;
  change:=jsonb_build_object('operation','rename','topicId',topic,'name','Visiting hours');
  state:=studio.studio_preview_knowledge_structure(loc,'substo',actor,subject,change);
  ASSERT studio.studio_apply_knowledge_structure(loc,'substo',actor,structure_id,subject,change,state->>'token')->>'topicId'=topic::text;
  ASSERT studio.studio_apply_knowledge_structure(loc,'substo',actor,gen_random_uuid(),subject,
    jsonb_build_object('operation','undo','historyId',structure_id),NULL)->>'topicId'=topic::text;

  PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,NULL,'auto');
  capture:=pg_temp.bin_fact(loc,actor,token,subject,topic,'The reading room opens from noon on Saturday.');
  SELECT submission_id INTO STRICT original FROM studio.studio_knowledge_paste_versions WHERE id=(capture->>'version')::uuid;
  SELECT id INTO STRICT fact FROM studio.studio_knowledge_statement_heads
    WHERE location_id=loc AND statement='The reading room opens from noon on Saturday.';
  SELECT evidence_id INTO STRICT evidence FROM studio.studio_knowledge_statement_evidence WHERE (location_id,statement_id)=(loc,fact);
  PERFORM pg_temp.bin_fact(loc,actor,token,subject,topic,'Visitors leave their umbrellas by the front door.');
  PERFORM studio.studio_set_knowledge_learning_mode(loc,'substo',actor,subject,NULL,'ask');
  capture:=pg_temp.bin_fact(loc,actor,token,subject,topic,'Visitors may request large print editions at the desk.');
  edited:=pg_temp.receipt(loc,capture,'fact');
  ASSERT studio.studio_apply_knowledge_update(loc,'substo',actor,decision,edited,'owner',
    '{"text":"Ask the desk about large print editions."}')->>'outcome'='applied';
  ASSERT studio.studio_undo_knowledge_update(loc,'substo',actor,gen_random_uuid(),edited)->>'outcome'='undone';
  capture:=pg_temp.bin_fact(loc,actor,token,subject,topic,'The east hall can open during exhibition week.');
  pending:=pg_temp.receipt(loc,capture,'fact');
  ASSERT EXISTS (SELECT FROM studio.studio_knowledge_changes WHERE idempotency_key=pending::text AND status='pending');

  state:=studio.studio_knowledge_paste_preview(loc,'substo',actor,subject,original);
  ASSERT studio.studio_change_knowledge_paste(loc,'substo',actor,subject,original,'bin',state->>'stamp',gen_random_uuid(),true)->>'outcome'='ok';
  state:=studio.studio_knowledge_paste_preview(loc,'substo',actor,subject,original);
  ASSERT studio.studio_change_knowledge_paste(loc,'substo',actor,subject,original,'forever',state->>'stamp',gen_random_uuid(),true)->>'outcome'='ok';
  ASSERT studio.studio_knowledge_resolve_evidence(loc,'substo',actor,fact,1,evidence) @>
    '{"quote":"The reading room opens from noon on Saturday.","fromSnapshot":true,"source":{"removed":true,"originalSaved":false}}';

  watch:=(studio.studio_knowledge_watch_command(loc,'substo',actor,gen_random_uuid(),'create',
    '{"sourceType":"web_page","authority":"official","cadenceHours":24,"target":{"url":"https://example.test/reading-room"}}'::jsonb||
    jsonb_build_object('subjectId',subject))->>'id')::uuid;
  PERFORM studio.studio_knowledge_watch_command(loc,'substo',actor,gen_random_uuid(),'approval',
    jsonb_build_object('id',watch,'subjectId',subject,'trustAutoApply',true));
  state:=studio.studio_knowledge_watch_impact(loc,'substo',actor,subject,watch);
  ASSERT studio.studio_change_knowledge_watch_registration(loc,'substo',actor,subject,watch,gen_random_uuid(),'off',
    state->>'stamp')->>'outcome'='ok';
  answer:=(studio.studio_ask_knowledge(loc,'substo',actor,gen_random_uuid(),subject,topic,'When does the reading room open?',
    'topic',NULL,2)->>'jobId')::uuid;
  ASSERT answer IS NOT NULL;
  SELECT to_jsonb(ch) INTO STRICT before_history FROM studio.studio_knowledge_changes ch
    WHERE (location_id,idempotency_key)=(loc,edited::text);

  summary_output:=jsonb_build_object('headline','Reading room hours','summary','The room opens at noon on Saturday.',
    'brief','## Overview'||E'\n'||'- The room opens at noon on Saturday [t:'||fact||'].','cited_insight_ids',jsonb_build_array(fact));
  FOR run IN 1..4 LOOP
    state:=studio.studio_request_knowledge_synthesis(loc,'substo',actor,gen_random_uuid(),topic,summary_route);
    ASSERT state->>'outcome'='queued',state::text;
    job:=(state->>'jobId')::uuid;
    claim:=studio.studio_text_device_command(token,'substo','claim',
      '{"workerId":"work-summary","limit":1,"leaseSeconds":90,"textReady":true}')->0;
    ASSERT claim->>'id'=job::text,coalesce(claim::text,'Summary lease missing');
    lease:=jsonb_build_object('workerId','work-summary','jobId',job,'leaseToken',claim->'lease_token');
    IF run=1 THEN
      successful:=job;
      ASSERT studio.studio_preview_knowledge_subject_bin(loc,'substo',actor,subject,'bin')->'blockers' ? 'jobs';
    ELSIF run=2 THEN
      stale_job:=job;
      PERFORM studio.studio_mark_knowledge_briefs_stale(loc,ARRAY[topic]);
    ELSIF run=3 THEN
      failed_job:=job;
      ASSERT studio.studio_fail_job(job,'work-summary',(claim->>'lease_token')::uuid,
        'fixture_failed','Synthetic stopped summary.',false,NULL)='failed';
      CONTINUE;
    END IF;
    ASSERT studio.studio_text_device_command(token,'substo','complete',lease||jsonb_build_object('result',
      jsonb_build_object('output',summary_output,'provider','codex','model','native-default')))='true';
    ASSERT (SELECT (result->>'staleAtCompletion')::boolean=(run=2) FROM studio.studio_jobs WHERE id=job);
  END LOOP;
  SELECT id INTO STRICT review FROM studio.studio_idea_reviews WHERE job_id=successful;
  ASSERT (SELECT kind='studio.text_run' AND status='succeeded' AND NOT payload ? 'subjectId'
    FROM studio.studio_jobs WHERE id=successful);
  ASSERT (SELECT workflow='brand_profile' AND snapshot->>'mode'='knowledge_synthesis' AND NOT stale_at_completion
    FROM studio.studio_idea_reviews WHERE id=review);
  ASSERT NOT EXISTS (SELECT FROM studio.studio_ai_attempts WHERE job_id IN (successful,stale_job,failed_job));

  -- An unrelated brand profile can share the same workflow slot.
  INSERT INTO studio.studio_jobs(location_id,kind,status,payload,finished_at)
    VALUES(loc,'studio.text_run','succeeded','{"workflow":"brand_profile"}',now()) RETURNING id INTO other_job;
  INSERT INTO studio.studio_idea_reviews(location_id,request_id,created_by_clerk_user_id,actor_app,
    request,snapshot,job_id,workflow) VALUES(loc,gen_random_uuid(),actor,'substo','{}','{"mode":"brand_profile"}',other_job,'brand_profile')
    RETURNING id INTO other_review;

  BEGIN
    UPDATE studio.studio_jobs SET payload=payload||jsonb_build_object('topicId',topic) WHERE id=other_job;
    preview:=studio.studio_preview_knowledge_subject_bin(loc,'substo',actor,subject,'bin');
    ASSERT preview->'blockers' ? 'jobs';
    ASSERT studio.studio_change_knowledge_subject_bin(loc,'substo',actor,subject,'bin',preview->>'stamp')->>'outcome'='blocked';
    RAISE EXCEPTION USING ERRCODE='PT001';
  EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL; END;
  BEGIN
    -- The only reference in this unrelated job is a typed citation in text.
    UPDATE studio.studio_jobs SET result=jsonb_build_object('content',repeat('Unrelated text. ',400)
      ||'[t:invalid] [t:'||fact||'] [t:invalid]') WHERE id=other_job;
    ASSERT studio.studio_preview_knowledge_subject_bin(loc,'substo',actor,subject,'bin')->'blockers' ? 'jobs';
    RAISE EXCEPTION USING ERRCODE='PT001';
  EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL; END;
  BEGIN
    -- The FK targets an alternate composite key. Its table has no Location
    -- column, so the structured scan alone cannot find it.
    CREATE TABLE public.subject_bin_fixture_job_dependency (
      owner_location text NOT NULL,
      dedupe_key text NOT NULL,
      FOREIGN KEY (owner_location,dedupe_key)
        REFERENCES studio.studio_jobs(location_id,idempotency_key) ON DELETE CASCADE
    );
    UPDATE studio.studio_jobs SET idempotency_key='subject-bin-fixture-dependency' WHERE id=successful;
    INSERT INTO public.subject_bin_fixture_job_dependency VALUES(loc,'subject-bin-fixture-dependency');
    preview:=studio.studio_preview_knowledge_subject_bin(loc,'substo',actor,subject,'bin');
    ASSERT preview->'blockers' ? 'dependencies',preview::text;
    ASSERT studio.studio_change_knowledge_subject_bin(loc,'substo',actor,subject,'bin',preview->>'stamp')->>'outcome'='blocked';
    ASSERT EXISTS (SELECT FROM public.subject_bin_fixture_job_dependency);
    ALTER TABLE public.subject_bin_fixture_job_dependency ADD COLUMN location_id uuid DEFAULT gen_random_uuid();
    ASSERT studio.studio_preview_knowledge_subject_bin(loc,'substo',actor,subject,'bin')->'blockers' ? 'dependencies';
    RAISE EXCEPTION USING ERRCODE='PT001';
  EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL; END;
  BEGIN
    CREATE TABLE studio.studio_knowledge_bin_fixture_reference (location_id text, document jsonb, note text, legacy json);
    INSERT INTO studio.studio_knowledge_bin_fixture_reference(location_id,document)
      VALUES(loc,jsonb_build_object('text','Unstructured prose with '||fact||' inside it.'));
    ASSERT studio.studio_preview_knowledge_subject_bin(loc,'substo',actor,subject,'bin')->'blockers'='[]';

    UPDATE studio.studio_knowledge_bin_fixture_reference SET document=jsonb_build_array(jsonb_build_object('nested',
      jsonb_build_array(jsonb_build_object(fact::text,0))));
    ASSERT studio.studio_preview_knowledge_subject_bin(loc,'substo',actor,subject,'bin')->'blockers' ? 'dependencies';

    UPDATE studio.studio_knowledge_bin_fixture_reference SET document=jsonb_build_array(jsonb_build_object('nested',
      jsonb_build_array(jsonb_build_object('source','f:'||fact))));
    ASSERT studio.studio_preview_knowledge_subject_bin(loc,'substo',actor,subject,'bin')->'blockers' ? 'dependencies';

    UPDATE studio.studio_knowledge_bin_fixture_reference SET document=jsonb_build_array(jsonb_build_object('nested',
      jsonb_build_array(fact)));
    ASSERT studio.studio_preview_knowledge_subject_bin(loc,'substo',actor,subject,'bin')->'blockers' ? 'dependencies';

    UPDATE studio.studio_knowledge_bin_fixture_reference SET document=NULL,note=repeat('Fictional text. ',400)||'[t:'||fact||']';
    ASSERT studio.studio_preview_knowledge_subject_bin(loc,'substo',actor,subject,'bin')->'blockers' ? 'dependencies';

    -- A legacy json value can escape a UUID hyphen. JSONB normalizes that
    -- escape before the suffix filter.
    UPDATE studio.studio_knowledge_bin_fixture_reference
      SET note=NULL,legacy=replace(to_json(fact)::text,'-',chr(92)||'u002d')::json;
    ASSERT studio.studio_preview_knowledge_subject_bin(loc,'substo',actor,subject,'bin')->'blockers' ? 'dependencies';
    RAISE EXCEPTION USING ERRCODE='PT001';
  EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL; END;
  BEGIN
    -- A recoverable archive can contain a dependency only in a nested map key.
    INSERT INTO studio.studio_knowledge_subject_bin(location_id,subject_id,name,archive)
      VALUES(loc,gen_random_uuid(),'Hidden synthetic dependency',jsonb_build_object('stamps',
        jsonb_build_array(jsonb_build_object('f:'||fact,0))));
    ASSERT studio.studio_preview_knowledge_subject_bin(loc,'substo',actor,subject,'bin')->'blockers' ? 'dependencies';
    RAISE EXCEPTION USING ERRCODE='PT001';
  EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL; END;
  BEGIN
    PERFORM studio.studio_ask_knowledge(loc,'substo',actor,gen_random_uuid(),subject,NULL,'Compare all subjects.', 'all',NULL,2);
    ASSERT studio.studio_preview_knowledge_subject_bin(loc,'substo',actor,subject,'bin')->'blockers' ?& ARRAY['dependencies','jobs','material'];
    RAISE EXCEPTION USING ERRCODE='PT001';
  EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL; END;
  BEGIN
    UPDATE studio.studio_jobs SET payload=payload||jsonb_build_object('overviewChildren',
      jsonb_build_object('topics',jsonb_build_object(sibling,0))) WHERE id=successful;
    ASSERT studio.studio_preview_knowledge_subject_bin(loc,'substo',actor,subject,'bin')->'blockers' ? 'jobs';
    RAISE EXCEPTION USING ERRCODE='PT001';
  EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL; END;
  BEGIN
    INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result)
      VALUES(loc,gen_random_uuid(),jsonb_build_object('action','refreshBrief','topicId',topic),
        jsonb_build_object('topicId',sibling,'jobId',successful));
    ASSERT studio.studio_preview_knowledge_subject_bin(loc,'substo',actor,subject,'bin')->'blockers' ? 'dependencies';
    RAISE EXCEPTION USING ERRCODE='PT001';
  EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL; END;
  BEGIN
    INSERT INTO studio.studio_ai_usage(location_id,provider,operation,status,reserved_micros,usage_month,reserved_at,dispatch_key)
      VALUES(loc,'openai','crm.knowledge_synthesis','reserved',100,current_date,clock_timestamp(),successful);
    ASSERT studio.studio_preview_knowledge_subject_bin(loc,'substo',actor,subject,'bin')->'blockers' ? 'jobs';
    RAISE EXCEPTION USING ERRCODE='PT001';
  EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL; END;

  preview:=studio.studio_preview_knowledge_subject_bin(loc,'substo',actor,subject,'bin');
  ASSERT preview->'blockers'='[]',preview::text;
  PERFORM studio.studio_edit_knowledge_brief(loc,'substo',actor,confirmation,topic,NULL);
  ASSERT studio.studio_change_knowledge_subject_bin(loc,'substo',actor,subject,'bin',preview->>'stamp')->>'outcome'='stale';
  saved:=studio.studio_knowledge_subject_bin_archive(loc,subject);
  expected_commands:=saved->'studio.studio_knowledge_commands';
  expected_jobs:=saved->'studio.studio_jobs';
  expected_reviews:=saved->'studio.studio_idea_reviews';
  ASSERT jsonb_array_length(expected_reviews)=4;
  ASSERT jsonb_array_length(saved->'studio.studio_knowledge_editorial_observations')=2;
  ASSERT (SELECT array_agg(DISTINCT value#>>'{request,action}' ORDER BY value#>>'{request,action}')
    FROM jsonb_array_elements(expected_commands)) @> ARRAY['create_subject','editBrief','knowledge.answer','knowledge.setup',
      'paste.bin','paste.forever','refreshBrief','review.edit','setup.decide','topic_structure','watch.approval','watch.create','watch.registration.off'];
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_commands WHERE location_id=loc)=jsonb_array_length(expected_commands)+1;
  preview:=studio.studio_preview_knowledge_subject_bin(loc,'substo',actor,subject,'bin');
  ASSERT studio.studio_change_knowledge_subject_bin(loc,'substo',actor,subject,'bin',preview->>'stamp')->>'outcome'='ok';
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_commands c JOIN jsonb_array_elements(expected_commands) e
    ON c.request_id::text=e->>'request_id' WHERE c.location_id=loc);
  ASSERT NOT EXISTS (SELECT FROM studio.studio_idea_reviews r JOIN jsonb_array_elements(expected_reviews) e ON r.id::text=e->>'id');
  ASSERT EXISTS (SELECT FROM studio.studio_idea_reviews WHERE id=other_review);
  ASSERT EXISTS (SELECT FROM studio.studio_records WHERE id=library);
  BEGIN
    UPDATE studio.studio_jobs SET result=jsonb_build_object('note','Late result [t:'||fact||'].') WHERE id=other_job;
    RAISE EXCEPTION 'A late job result wrote a reference to a binned address';
  EXCEPTION WHEN SQLSTATE 'P0002' THEN NULL; END;
  BEGIN
    UPDATE studio.studio_jobs SET result=jsonb_build_object('nested',jsonb_build_object('f:'||fact,0)) WHERE id=other_job;
    RAISE EXCEPTION 'A late job result wrote a map key for a binned address';
  EXCEPTION WHEN SQLSTATE 'P0002' THEN NULL; END;
  ASSERT studio.studio_restore_knowledge_subject_bin(loc,'substo',actor,subject);
  SET CONSTRAINTS ALL IMMEDIATE;
  ASSERT (SELECT jsonb_agg(to_jsonb(c) ORDER BY to_jsonb(c)) FROM studio.studio_knowledge_commands c
    JOIN jsonb_array_elements(expected_commands) e ON c.request_id::text=e->>'request_id' WHERE c.location_id=loc)=expected_commands;
  ASSERT (SELECT jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)) FROM studio.studio_idea_reviews r
    JOIN jsonb_array_elements(expected_reviews) e ON r.id::text=e->>'id')=expected_reviews;
  ASSERT (SELECT status='cancelled' FROM studio.studio_jobs WHERE id=answer);
  ASSERT (SELECT jsonb_agg(to_jsonb(o) ORDER BY to_jsonb(o)) FROM studio.studio_knowledge_editorial_observations o
    WHERE (location_id,subject_id)=(loc,subject))=saved->'studio.studio_knowledge_editorial_observations';
  ASSERT (SELECT count(*) FROM studio.studio_jobs WHERE location_id=loc)=jsonb_array_length(expected_jobs)+1;
  ASSERT NOT EXISTS (SELECT FROM studio.studio_jobs WHERE location_id=loc AND status IN ('queued','running'));
  ASSERT (SELECT to_jsonb(ch)=before_history FROM studio.studio_knowledge_changes ch
    WHERE (location_id,idempotency_key)=(loc,edited::text));
  ASSERT EXISTS (SELECT FROM studio.studio_knowledge_changes WHERE idempotency_key=pending::text AND status='pending');
  ASSERT studio.studio_knowledge_resolve_evidence(loc,'substo',actor,fact,1,evidence) @>
    '{"quote":"The reading room opens from noon on Saturday.","fromSnapshot":true,"source":{"removed":true,"originalSaved":false}}';
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_paste_units u JOIN studio.studio_knowledge_paste_versions v
    ON (v.location_id,v.id)=(u.location_id,u.version_id) WHERE v.submission_id=original);

  SET CONSTRAINTS ALL DEFERRED;
  preview:=studio.studio_preview_knowledge_subject_bin(loc,'substo',actor,subject,'forever');
  ASSERT preview->'blockers'='[]',preview::text;
  ASSERT studio.studio_change_knowledge_subject_bin(loc,'substo',actor,subject,'forever',preview->>'stamp')->>'outcome'='ok';
  SET CONSTRAINTS ALL IMMEDIATE;
  ASSERT NOT studio.studio_restore_knowledge_subject_bin(loc,'substo',actor,subject);
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_subject_bin WHERE (location_id,subject_id)=(loc,subject));
  ASSERT NOT EXISTS (SELECT FROM studio.studio_idea_reviews r JOIN jsonb_array_elements(expected_reviews) e ON r.id::text=e->>'id');
  ASSERT NOT EXISTS (SELECT FROM studio.studio_jobs j JOIN jsonb_array_elements(expected_jobs) e ON j.id::text=e->>'id'
    WHERE NOT j.knowledge_subject_binned);
  ASSERT EXISTS (SELECT FROM studio.studio_jobs WHERE id=other_job);
  ASSERT EXISTS (SELECT FROM studio.studio_records WHERE id=library);
END $$;

ROLLBACK;
