-- Run after the legacy fixture and migrations through 282000, on the same disposable database.
BEGIN;
\ir knowledge-phase4-source-fixture.sql

CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$ SELECT true $$;

CREATE FUNCTION pg_temp.allowance_claim(p_token text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT studio.studio_priority_device_command(p_token,'substo','claim',
    '{"workerId":"phase4-fixture","limit":1,"leaseSeconds":90,"knowledgeAgentReady":true,
    "knowledgeProjectAccessVersion":1,"knowledgeLibrarySectionsVersion":1}');
$$;

CREATE FUNCTION pg_temp.allowance_complete(p_body jsonb,p_read jsonb,p_proposal uuid DEFAULT NULL,p_usage jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE sql AS $$
  SELECT p_body||jsonb_build_object('result',jsonb_build_object('capability',p_body->'capability','provider','codex',
    'model','native-default','knowledgeAgent',true,'usage',coalesce(p_usage,'{"input":1100,"cached":0,"output":125}'),
    'wallMs',5,'sourceCheckpoint',jsonb_build_object('processedPartIds',jsonb_build_array(p_read#>'{parts,0,partId}'),
      'proposalIds',CASE WHEN p_proposal IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(p_proposal) END,
      'skipReason','No further facts for this subject goal.')));
$$;

DO $$
DECLARE loc text:='video-allowance-fixture'; actor text:='video-allowance-owner';
  seed public.test_video_allowance_seed; binding studio.studio_knowledge_imports; sibling uuid:=gen_random_uuid();
  record studio.studio_records; body uuid; slides uuid;
  grant_id uuid:=gen_random_uuid(); second_grant uuid:=gen_random_uuid(); slide_grant uuid:=gen_random_uuid();
  version text; state jsonb; choice jsonb; j studio.studio_jobs; page jsonb; claim jsonb; result jsonb;
  edit jsonb; speech jsonb; rev uuid; approved uuid; facts integer; leases integer; cursor_before integer; spent integer;
  base_jobs jsonb; live_lease uuid; current_quote text:='Seed trays have a brass plate.';
  first_part uuid; stale_claim jsonb; lead jsonb; full_statement jsonb;
BEGIN
  SELECT * INTO STRICT seed FROM public.test_video_allowance_seed;
  SELECT jsonb_agg(to_jsonb(u) ORDER BY u.started_at) INTO base_jobs FROM studio.studio_knowledge_run_usage u
    WHERE u.location_id=loc;
  UPDATE studio.studio_devices SET seen_at=statement_timestamp(),report=report||'{"knowledgeLibrarySectionsVersion":1}'
    WHERE id=seed.device_id;
  ASSERT studio.studio_request_import_knowledge(loc,'substo',actor,seed.record_id,seed.capture_id,seed.subject_id)->>'state'='library_only';
  choice:=jsonb_build_object('kind','existing','id',seed.topic_id,'expectedPath',
    (SELECT path FROM studio.studio_knowledge_destination_paths(loc) WHERE id=seed.topic_id));
  result:=studio.studio_confirm_video_destination(loc,'substo',actor,seed.record_id,gen_random_uuid(),choice,'auto',seed.capture_id,NULL);
  SELECT * INTO STRICT binding FROM studio.studio_knowledge_imports WHERE id=(result->>'bindingId')::uuid;
  ASSERT binding.body_job_id NOT IN (seed.first_job,seed.retry_job);
  -- The historical retry is visible even before the compatible device tries to claim.
  SELECT * INTO STRICT j FROM studio.studio_jobs WHERE id=binding.body_job_id;
  ASSERT studio.studio_video_job_allowance_status(j,'substo',actor)->>'version' IS NOT NULL;
  ASSERT pg_temp.allowance_claim(seed.token)='[]';
  ASSERT (SELECT last_error_code='knowledge_budget_exhausted' AND attempts=0
    FROM studio.studio_jobs WHERE id=binding.body_job_id);
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_run_usage WHERE job_id=binding.body_job_id);
  BEGIN
    PERFORM studio.studio_member_job_action(loc,'substo',actor,binding.body_job_id,'retry');
    RAISE EXCEPTION 'Retry bypassed the exhausted allowance';
  EXCEPTION WHEN SQLSTATE 'KA012' THEN NULL;
  END;
  version:=studio.studio_video_allowance_status(binding,actor)->>'version';
  ASSERT version IS NOT NULL;

  -- A saved correction changes the work version and pointer, never the allowance.
  SELECT * INTO STRICT record FROM studio.studio_records WHERE (location_id,id)=(loc,seed.record_id);
  SELECT jsonb_agg(s.value||jsonb_build_object('chunkIndex',c.chunk_index,'segment',s.ord) ORDER BY c.chunk_index,s.ord)
    INTO speech FROM studio.studio_video_transcript_chunks c
    CROSS JOIN LATERAL jsonb_array_elements(c.segments) WITH ORDINALITY s(value,ord)
    WHERE (c.location_id,c.transcription_id)=(loc,seed.capture_id);
  edit:='[{"id":"fixture-correction","chunkIndex":0,"segment":1,"from":18,"through":24,"original":"serial","replacement":"brass"}]';
  INSERT INTO studio.studio_transcript_correction_revisions(location_id,record_id,capture_id,source_capture_id,
    original_hash,changes,transcript,actor_id)
  VALUES(loc,seed.record_id,seed.capture_id,seed.capture_id,md5(record.payload->>'transcript'),edit,
    studio.studio_render_transcript_correction(speech,edit),actor) RETURNING id INTO rev;
  SELECT * INTO STRICT binding FROM studio.studio_knowledge_imports WHERE id=binding.id;
  body:=binding.body_job_id;
  ASSERT body<>j.id;
  ASSERT pg_temp.allowance_claim(seed.token)='[]';
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_run_usage WHERE job_id=body);
  BEGIN
    PERFORM studio.studio_authorize_video_allowance(loc,'substo',actor,seed.record_id,binding.id,version,grant_id);
    RAISE EXCEPTION 'A stale version survived a correction';
  EXCEPTION WHEN SQLSTATE 'KA012' THEN NULL;
  END;

  -- A second binding still inherits historical exhaustion. An authorization for
  -- the chosen nested topic must leave the other destination and account alone.
  result:=studio.studio_confirm_video_destination(loc,'substo',actor,seed.record_id,sibling,
    jsonb_build_object('kind','existing','id',seed.subject_id,'expectedPath',
      (SELECT path FROM studio.studio_knowledge_destination_paths(loc) WHERE id=seed.subject_id)), 'auto',seed.capture_id,NULL);
  ASSERT result->>'bindingId'=sibling::text;
  ASSERT pg_temp.allowance_claim(seed.token)='[]';
  state:=studio.studio_video_allowance_status(binding,actor);
  version:=state->>'version';
  INSERT INTO studio.studio_location_members(location_id,location_app,clerk_user_id,role)
  VALUES(loc,'substo','unrelated-account','admin');
  ASSERT studio.studio_video_allowance_status(binding,'unrelated-account')->>'version' IS NULL;
  BEGIN
    PERFORM studio.studio_authorize_video_allowance(loc,'substo','unrelated-account',seed.record_id,binding.id,version,grant_id);
    RAISE EXCEPTION 'Unrelated account authorized a video allowance';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  ASSERT NOT has_function_privilege('anon','studio.studio_authorize_video_allowance(text,text,text,uuid,uuid,text,uuid)','EXECUTE');
  ASSERT NOT has_function_privilege('authenticated','studio.studio_authorize_video_allowance(text,text,text,uuid,uuid,text,uuid)','EXECUTE');

  PERFORM studio.studio_set_knowledge_ai_limits(loc,'substo',actor,0,0,0,0,false,500000,600,0);
  BEGIN
    PERFORM studio.studio_authorize_video_allowance(loc,'substo',actor,seed.record_id,binding.id,version,grant_id);
    RAISE EXCEPTION 'A stale version survived a settings change';
  EXCEPTION WHEN SQLSTATE 'KA012' THEN NULL;
  END;
  version:=studio.studio_video_allowance_status(binding,actor)->>'version';
  result:=studio.studio_authorize_video_allowance(loc,'substo',actor,seed.record_id,binding.id,version,grant_id);
  ASSERT result->>'jobId'=body::text AND result->>'paidMicros'='0';
  ASSERT studio.studio_authorize_video_allowance(loc,'substo',actor,seed.record_id,binding.id,version,grant_id)=result;
  BEGIN
    PERFORM studio.studio_authorize_video_allowance(loc,'substo',actor,seed.record_id,binding.id,version,gen_random_uuid());
    RAISE EXCEPTION 'A duplicate renewal created a second allowance';
  EXCEPTION WHEN SQLSTATE 'KA012' THEN NULL;
  END;
  ASSERT (SELECT count(*)=1 FROM studio.studio_video_allowance_grants WHERE location_id=loc);
  ASSERT (SELECT studio.studio_video_allowance_status(v,'video-allowance-owner')->>'version' IS NOT NULL
    FROM studio.studio_knowledge_imports v WHERE v.id=sibling);
  PERFORM studio.studio_revoke_video_destination(loc,'substo',actor,seed.record_id,sibling);

  -- Over-limit native completion cannot publish, even if it submitted proposals.
  claim:=pg_temp.phase4_claim(seed.token,body);
  page:=pg_temp.phase4_tool(seed.token,claim,'read_thread','{}');
  ASSERT page#>>'{parts,0,positions,0,correctionRevisionId}'=rev::text;
  approved:=(pg_temp.phase4_tool(seed.token,claim,'propose_change',jsonb_build_object(
    'requestKey','fact','operation','insert','targetTopicId',seed.topic_id,'baseVersions','{}'::jsonb,
    'text',current_quote,'reason','The fixture source states this fact.',
    'evidenceRefs',jsonb_build_array(jsonb_build_object('chunkId',page#>'{parts,0,partId}','quote',current_quote))))->>'proposalId')::uuid;
  ASSERT approved IS NOT NULL;
  BEGIN
    PERFORM pg_temp.phase4_complete(seed.token,pg_temp.allowance_complete(claim,page,approved,'{"input":123148,"output":434}'));
    RAISE EXCEPTION 'An oversized turn completed';
  EXCEPTION WHEN SQLSTATE 'KA010' THEN NULL;
  END;
  BEGIN
    result:=pg_temp.allowance_complete(claim,page,approved) #- '{result,usage}';
    PERFORM pg_temp.phase4_complete(seed.token,jsonb_set(result,'{result,checkpointOnly}','true'));
    RAISE EXCEPTION 'A video result bypassed the meter as a zero-token checkpoint';
  EXCEPTION WHEN SQLSTATE 'KA007' THEN NULL;
  END;
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_statement_evidence WHERE location_id=loc AND source_id=seed.record_id);
  ASSERT studio.studio_priority_device_command(seed.token,'substo','fail',claim||
    '{"failure":{"code":"knowledge_token_limit","message":"Synthetic measured lease overage.","retryable":false,
    "knowledgeUsage":{"provider":"codex","actualModel":"native-default","usage":{"input":123148,"output":434}}}}')='"retry_scheduled"';
  ASSERT (SELECT failed_token_debit=123582 AND token_allowance=96000 AND continuation_key='import:'||seed.record_id||':renewal:'||grant_id
    FROM studio.studio_knowledge_run_usage WHERE job_id=body AND lease_token=(claim->>'leaseToken')::uuid);
  ASSERT NOT pg_temp.phase4_complete(seed.token,pg_temp.allowance_complete(claim,page,approved));
  ASSERT (SELECT source_section_cursor=0 FROM studio.studio_knowledge_agent_intakes WHERE job_id=body);

  -- Match the failed single-segment lease and resume the existing binding.
  LOOP
    claim:=pg_temp.phase4_claim(seed.token,body);
    page:=pg_temp.phase4_tool(seed.token,claim,'read_thread','{}');
    EXIT WHEN jsonb_array_length(page#>'{parts,0,positions}')=1;
    ASSERT studio.studio_priority_device_command(seed.token,'substo','fail',claim||
      '{"failure":{"code":"knowledge_context_limit","message":"Synthetic smaller interval.","retryable":false,
      "knowledgeUsage":{"provider":"codex","actualModel":"native-default","usage":{"input":500,"output":1}}}}')='"retry_scheduled"';
  END LOOP;
  first_part:=(page#>>'{parts,0,partId}')::uuid;
  stale_claim:=pg_temp.allowance_complete(claim,page);
  ASSERT studio.studio_priority_device_command(seed.token,'substo','fail',claim||
    '{"failure":{"code":"knowledge_token_limit","message":"Synthetic single-segment overage.","retryable":false,
    "knowledgeUsage":{"provider":"codex","actualModel":"native-default","usage":{"input":108199,"cached":91343,"output":290}}}}')='"failed"';
  ASSERT (SELECT source_section_cursor=0 FROM studio.studio_knowledge_agent_intakes WHERE job_id=body);
  ASSERT (SELECT failed_token_debit=108489 AND token_allowance=96000 FROM studio.studio_knowledge_run_usage
    WHERE job_id=body AND lease_token=(claim->>'leaseToken')::uuid);
  ASSERT (studio.studio_member_job_action(loc,'substo',actor,body,'retry')).status='queued';
  ASSERT (SELECT body_job_id=body FROM studio.studio_knowledge_imports WHERE id=binding.id);
  ASSERT NOT pg_temp.phase4_complete(seed.token,stale_claim);
  LOOP
    claim:=pg_temp.phase4_claim(seed.token,body);
    page:=pg_temp.phase4_tool(seed.token,claim,'read_thread','{}');
    IF first_part IS NOT NULL THEN
      ASSERT page#>>'{parts,0,partId}'=first_part::text AND page->>'section'='1';
      first_part:=NULL;
    END IF;
    approved:=NULL;
    IF page#>>'{parts,0,text}' LIKE '%'||current_quote||'%' THEN
      approved:=(pg_temp.phase4_tool(seed.token,claim,'propose_change',jsonb_build_object(
        'requestKey','fact','operation','insert','targetTopicId',seed.topic_id,'baseVersions','{}'::jsonb,
        'text',current_quote,'reason','The fixture source states this fact.',
        'evidenceRefs',jsonb_build_array(jsonb_build_object('chunkId',page#>'{parts,0,partId}','quote',current_quote))))->>'proposalId')::uuid;
      ASSERT approved IS NOT NULL;
    END IF;
    ASSERT pg_temp.phase4_complete(seed.token,pg_temp.allowance_complete(claim,page,approved));
    ASSERT pg_temp.phase4_complete(seed.token,pg_temp.allowance_complete(claim,page,approved));
    IF approved IS NOT NULL THEN
      SELECT source_section_cursor INTO cursor_before FROM studio.studio_knowledge_agent_intakes WHERE job_id=body;
      ASSERT cursor_before=1;
      SELECT sum(coalesce(failed_token_debit,input_tokens::bigint+output_tokens,token_allowance)) INTO spent
      FROM studio.studio_knowledge_run_usage WHERE continuation_key='import:'||seed.record_id||':renewal:'||grant_id;
      PERFORM studio.studio_set_knowledge_ai_limits(loc,'substo',actor,0,0,0,0,false,spent,600,0);
      ASSERT pg_temp.allowance_claim(seed.token)='[]';
      ASSERT (SELECT last_error_code='knowledge_budget_exhausted' FROM studio.studio_jobs WHERE id=body);
      version:=studio.studio_video_allowance_status(binding,actor)->>'version';
      ASSERT studio.studio_authorize_video_allowance(loc,'substo',actor,seed.record_id,binding.id,version,second_grant)->>'jobId'=body::text;
      ASSERT (SELECT source_section_cursor=cursor_before FROM studio.studio_knowledge_agent_intakes WHERE job_id=body);
    END IF;
    EXIT WHEN (SELECT status='succeeded' FROM studio.studio_jobs WHERE id=body);
  END LOOP;
  ASSERT EXISTS (SELECT FROM studio.studio_knowledge_statement_evidence WHERE location_id=loc
    AND source_id=seed.record_id AND payload->>'correctionRevisionId'=rev::text);
  SELECT * INTO STRICT binding FROM studio.studio_knowledge_imports WHERE id=binding.id;
  slides:=binding.slides_job_id;
  claim:=pg_temp.phase4_claim(seed.token,slides);
  page:=pg_temp.phase4_tool(seed.token,claim,'read_thread','{}');
  lead:=pg_temp.phase4_tool(seed.token,claim,'search_knowledge','{"query":"brass plate","limit":1}')#>'{items,0}';
  ASSERT lead ? 'id' AND lead ? 'revision';
  full_statement:=pg_temp.phase4_tool(seed.token,claim,'read_section',jsonb_build_object('id',lead->'id','revision',lead->'revision'));
  ASSERT full_statement->'revision'=lead->'revision' AND full_statement->>'text'=current_quote
    AND jsonb_array_length(full_statement->'evidenceRefs')>0;
  ASSERT page#>>'{parts,0,text}' LIKE '%Display panel spacing is four millimeters.%';
  ASSERT (SELECT continuation_key='import:'||seed.record_id||':renewal:'||second_grant
    FROM studio.studio_knowledge_run_usage WHERE job_id=slides AND lease_token=(claim->>'leaseToken')::uuid);
  approved:=(pg_temp.phase4_tool(seed.token,claim,'propose_change',jsonb_build_object(
    'requestKey','fact','operation','insert','targetTopicId',seed.topic_id,'baseVersions','{}'::jsonb,
    'text','Display panel spacing is four millimeters.','reason','The fixture slide states this fact.',
    'evidenceRefs',jsonb_build_array(jsonb_build_object('chunkId',page#>'{parts,0,partId}',
      'quote','Display panel spacing is four millimeters.'))))->>'proposalId')::uuid;
  ASSERT approved IS NOT NULL;
  ASSERT pg_temp.phase4_complete(seed.token,pg_temp.allowance_complete(claim,page,approved));
  SELECT source_section_cursor INTO cursor_before FROM studio.studio_knowledge_agent_intakes WHERE job_id=slides;
  ASSERT cursor_before=1;

  claim:=pg_temp.phase4_claim(seed.token,slides);
  page:=pg_temp.phase4_tool(seed.token,claim,'read_thread','{}');
  ASSERT jsonb_array_length(page#>'{parts,0,positions}')=1;
  ASSERT studio.studio_priority_device_command(seed.token,'substo','fail',claim||
    '{"failure":{"code":"knowledge_context_limit","message":"Synthetic single frame exceeds context.","retryable":false,
    "knowledgeUsage":{"provider":"codex","actualModel":"native-default","usage":{"input":300,"output":1}}}}')='"failed"';
  ASSERT (SELECT last_error_code='knowledge_context_limit' FROM studio.studio_jobs WHERE id=slides);
  ASSERT studio.studio_video_allowance_status(binding,actor) IS NULL;
  ASSERT studio.studio_confirm_video_destination(loc,'substo',actor,seed.record_id,gen_random_uuid(),choice,'auto',seed.capture_id,NULL)->>'state'='started';
  ASSERT (SELECT slides_job_id=slides FROM studio.studio_knowledge_imports WHERE id=binding.id);
  ASSERT (SELECT count(*)=2 FROM studio.studio_video_allowance_grants WHERE location_id=loc);

  claim:=pg_temp.phase4_claim(seed.token,slides);
  live_lease:=(claim->>'leaseToken')::uuid;
  SELECT sum(coalesce(failed_token_debit,input_tokens::bigint+output_tokens,token_allowance)) INTO spent
  FROM studio.studio_knowledge_run_usage WHERE continuation_key='import:'||seed.record_id||':renewal:'||second_grant
    AND elapsed_ms IS NOT NULL;
  PERFORM studio.studio_set_knowledge_ai_limits(loc,'substo',actor,0,0,0,0,false,spent,600,0);
  BEGIN
    PERFORM studio.studio_authorize_video_allowance(loc,'substo',actor,seed.record_id,binding.id,repeat('a',64),slide_grant);
    RAISE EXCEPTION 'Renewal bypassed an active lease';
  EXCEPTION WHEN SQLSTATE 'KA012' THEN NULL;
  END;
  ASSERT studio.studio_priority_device_command(seed.token,'substo','fail',claim||
    '{"failure":{"code":"knowledge_context_limit","message":"Synthetic missing usage.","retryable":false}}')='"failed"';
  ASSERT (SELECT last_error_code='knowledge_budget_exhausted' FROM studio.studio_jobs WHERE id=slides);
  ASSERT (SELECT input_tokens IS NULL AND output_tokens IS NULL AND token_allowance>0
    FROM studio.studio_knowledge_run_usage WHERE job_id=slides AND lease_token=live_lease);
  ASSERT pg_temp.allowance_claim(seed.token)='[]';
  version:=studio.studio_video_allowance_status(binding,actor)->>'version';
  ASSERT studio.studio_authorize_video_allowance(loc,'substo',actor,seed.record_id,binding.id,version,slide_grant)->>'jobId'=slides::text;
  ASSERT (SELECT source_section_cursor=cursor_before FROM studio.studio_knowledge_agent_intakes WHERE job_id=slides);
  LOOP
    claim:=pg_temp.phase4_claim(seed.token,slides);
    page:=pg_temp.phase4_tool(seed.token,claim,'read_thread','{}');
    ASSERT (page->>'section')::integer=cursor_before+1;
    ASSERT pg_temp.phase4_complete(seed.token,pg_temp.allowance_complete(claim,page));
    cursor_before:=cursor_before+1;
    EXIT WHEN (SELECT status='succeeded' FROM studio.studio_jobs WHERE id=slides);
  END LOOP;
  SELECT count(*) INTO facts FROM studio.studio_knowledge_statement_evidence WHERE location_id=loc AND source_id=seed.record_id;
  SELECT count(*) INTO leases FROM studio.studio_knowledge_run_usage WHERE location_id=loc;
  PERFORM studio.studio_release_video_intake(loc,seed.record_id,true);
  ASSERT studio.studio_confirm_video_destination(loc,'substo',actor,seed.record_id,gen_random_uuid(),choice,'auto',seed.capture_id,NULL)->>'state'='started';
  ASSERT pg_temp.allowance_claim(seed.token)='[]';
  ASSERT (SELECT count(*)=leases FROM studio.studio_knowledge_run_usage WHERE location_id=loc);
  ASSERT (SELECT count(*)=facts FROM studio.studio_knowledge_statement_evidence WHERE location_id=loc AND source_id=seed.record_id);
  ASSERT (SELECT jsonb_agg(to_jsonb(u) ORDER BY u.started_at)=base_jobs FROM studio.studio_knowledge_run_usage u
    WHERE u.location_id=loc AND u.job_id IN (seed.first_job,seed.retry_job));
  ASSERT facts=2;
  PERFORM studio.studio_revoke_video_destination(loc,'substo',actor,seed.record_id,binding.id);
  BEGIN
    PERFORM studio.studio_authorize_video_allowance(loc,'substo',actor,seed.record_id,binding.id,version,slide_grant);
    RAISE EXCEPTION 'A replay bypassed revoked consent';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  ASSERT (SELECT count(*)=3 FROM studio.studio_video_allowance_grants WHERE location_id=loc);
  ASSERT NOT EXISTS (SELECT FROM studio.studio_ai_attempts WHERE location_id=loc);
  ASSERT NOT EXISTS (SELECT FROM studio.studio_ai_usage WHERE location_id=loc);
  RAISE NOTICE 'Renewed the confirmed destination only. Verified corrected speech, slides, overage debit, saved history and unchanged replay.';
END $$;
ROLLBACK;
