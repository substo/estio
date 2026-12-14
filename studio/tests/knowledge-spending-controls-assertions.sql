BEGIN;
DO $$
DECLARE loc text:='kb-spending-controls'; owner_id text:='spending-owner'; member_id text:='spending-member';
  topic uuid; statement_id uuid:=gen_random_uuid(); output jsonb; j studio.studio_jobs; other studio.studio_jobs; usage uuid; rq uuid:=gen_random_uuid(); response jsonb;
  routed jsonb:='{"candidates":[{"kind":"openai_key","model":"fixture"}]}';
  evidence text:='Synthetic provider billing record shows no charge.';
  dispatch jsonb; worker text:='spending-worker'; cap jsonb;
BEGIN
  PERFORM studio.studio_create_substo_location(loc,'Spending controls',owner_id);
  INSERT INTO studio.studio_location_members(location_id,location_app,clerk_user_id,role)
    VALUES(loc,'substo',member_id,'member');
  INSERT INTO public.settings_documents(scope_type,scope_id,domain,payload) VALUES('LOCATION',loc,'location.ai',
    '{"aiRouting":{"chain":[{"kind":"openai_key"}]}}');
  INSERT INTO public.settings_secrets VALUES ('LOCATION',loc,'location.ai','openai_api_key');
  topic:=(studio.studio_create_knowledge_subject(loc,'substo',owner_id,gen_random_uuid(),'Spending fixture','product',ARRAY['feature'])->>'topicId')::uuid;
  INSERT INTO studio.studio_knowledge_statements(location_id,id,subject_id,topic_id,status,authority,payload,head_revision)
    VALUES(loc,statement_id,topic,topic,'approved','internal','{}',1);
  INSERT INTO studio.studio_knowledge_statement_revisions(location_id,statement_id,revision_no,full_text,level_state,
    reason,original_status,actor_clerk_user_id,actor_app)
    VALUES(loc,statement_id,1,'The orchard exports dates.','missing','Synthetic fixture','approved',owner_id,'substo');
  PERFORM set_config('studio.knowledge_synthesis_quiet','0 seconds',true);
  PERFORM studio.studio_set_knowledge_ai_limits(loc,'substo',owner_id,50000,NULL,NULL,NULL,true,1000,30,0);
  PERFORM studio.studio_set_ai_limits(loc,'substo',owner_id,50000,NULL,NULL,NULL,true);
  ASSERT (SELECT (knowledge_run_tokens,knowledge_run_seconds,knowledge_run_paid_micros)=(1000,30,0)
    FROM studio.studio_location_ai_settings WHERE location_id=loc), 'Old Settings payload erased the custom limits';

  j:=studio.studio_enqueue_job(loc,'studio.knowledge_synthesize',jsonb_build_object('topicId',topic),'synthesis-device-only',owner_id);
  UPDATE studio.studio_jobs SET status='running',route=routed,lease_owner=worker,attempts=1,
    lease_token=gen_random_uuid(),lease_expires_at=clock_timestamp()+interval '60 seconds'
  WHERE id=j.id RETURNING * INTO j;
  cap:=studio.studio_hosted_knowledge_allowance(loc,j.id,worker,j.lease_token);
  ASSERT cap->>'tokens'='1000' AND cap->>'paidMicros'='0' AND j.payload#>>'{runBudget,unitMs}'='30000';
  dispatch:=jsonb_build_object('dispatchKey',j.id,'workerId',worker,'leaseToken',j.lease_token,'budgetTokens',900);
  ASSERT studio.studio_reserve_crm_ai_spend(loc,'openai_key','knowledge_synthesis',10000,dispatch) IS NULL;
  PERFORM studio.studio_fail_job(j.id,worker,j.lease_token,'fixture_done','Synthetic stopped lease.',false,NULL);

  PERFORM studio.studio_set_knowledge_ai_limits(loc,'substo',owner_id,50000,NULL,NULL,NULL,true,1000,30,20000);
  j:=studio.studio_enqueue_job(loc,'studio.knowledge_synthesize',jsonb_build_object('topicId',topic),'synthesis-hold',owner_id);
  UPDATE studio.studio_jobs SET status='running',route=routed,lease_owner=worker,attempts=1,
    lease_token=gen_random_uuid(),lease_expires_at=clock_timestamp()+interval '60 seconds'
  WHERE id=j.id RETURNING * INTO j;
  dispatch:=jsonb_build_object('dispatchKey',j.id,'workerId',worker,'leaseToken',j.lease_token,'budgetTokens',900);
  PERFORM studio.studio_set_knowledge_ai_limits(loc,'substo',owner_id,50000,NULL,NULL,NULL,true,850,12,10000);
  ASSERT studio.studio_reserve_crm_ai_spend(loc,'openai_key','knowledge_synthesis',10000,dispatch) IS NULL, 'New token cap ignored';
  dispatch:=jsonb_set(dispatch,'{budgetTokens}','850');
  ASSERT studio.studio_reserve_crm_ai_spend(loc,'openai_key','knowledge_synthesis',10001,dispatch) IS NULL, 'New cost cap ignored';
  ASSERT (studio.studio_hosted_knowledge_allowance(loc,j.id,worker,j.lease_token)->>'deadline')::timestamptz <
    clock_timestamp()+interval '13 seconds', 'New time cap ignored';
  usage:=studio.studio_reserve_crm_ai_spend(loc,'openai_key','knowledge_synthesis',10000,dispatch);
  ASSERT usage IS NOT NULL;
  PERFORM studio.studio_settle_crm_ai_spend(loc,usage,NULL,'fixture',NULL,NULL,'{}');
  ASSERT (SELECT status='reserved' AND input_tokens IS NULL AND synthesis_lease_token=j.lease_token
    FROM studio.studio_ai_usage WHERE id=usage);
  BEGIN
    PERFORM studio.studio_review_synthesis_charge(loc,'substo',owner_id,usage,rq,1,'no_charge',evidence,0,false);
    RAISE EXCEPTION 'Active lease could be reviewed';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
  UPDATE studio.studio_jobs SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=j.id;
  ASSERT NOT studio.studio_release_crm_ai_spend(loc,usage);
  BEGIN
    PERFORM studio.studio_settle_crm_ai_spend(loc,usage,566,'fixture',2,3,'{}');
    RAISE EXCEPTION 'Late worker settled an expired lease';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
  BEGIN
    PERFORM studio.studio_review_synthesis_charge(loc,'substo',member_id,usage,rq,1,'no_charge',evidence,0,false);
    RAISE EXCEPTION 'Member reconciled a charge';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM studio.studio_review_synthesis_charge(loc,'estio',owner_id,usage,rq,1,'no_charge',evidence,0,false);
    RAISE EXCEPTION 'Wrong realm reconciled a charge';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM studio.studio_create_substo_location('other-spending-loc','Other spending Location',owner_id);
  BEGIN
    PERFORM studio.studio_review_synthesis_charge('other-spending-loc','substo',owner_id,usage,rq,1,'no_charge',evidence,0,false);
    RAISE EXCEPTION 'Another Location reconciled a charge';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM studio.studio_review_synthesis_charge(loc,'substo',owner_id,usage,rq,1,'authorize_replacement',evidence,NULL,true);
    RAISE EXCEPTION 'Unknown billing allowed replacement';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
  response:=studio.studio_review_synthesis_charge(loc,'substo',owner_id,usage,rq,1,'no_charge',evidence,0,false);
  ASSERT response->>'version'='2';
  ASSERT studio.studio_review_synthesis_charge(loc,'substo',owner_id,usage,rq,1,'no_charge',evidence,0,false)=response;
  PERFORM public.test_member(loc,owner_id,'member');
  BEGIN
    PERFORM studio.studio_review_synthesis_charge(loc,'substo',owner_id,usage,rq,1,'no_charge',evidence,0,false);
    RAISE EXCEPTION 'A demoted manager replayed a receipt';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM public.test_member(loc,owner_id,'admin');
  ASSERT (SELECT status='settled' AND cost_micros=0 AND NOT synthesis_replacement_authorized
    FROM studio.studio_ai_usage WHERE id=usage);
  ASSERT (SELECT status='failed' AND lease_owner IS NULL FROM studio.studio_jobs WHERE id=j.id);
  BEGIN
    PERFORM studio.studio_review_synthesis_charge(loc,'substo',owner_id,usage,rq,1,'billed',evidence,77,false);
    RAISE EXCEPTION 'A changed request replayed';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  BEGIN
    PERFORM studio.studio_review_synthesis_charge(loc,'substo',owner_id,usage,gen_random_uuid(),1,'billed',evidence,77,false);
    RAISE EXCEPTION 'Stale review changed the outcome';
  EXCEPTION WHEN serialization_failure THEN NULL; END;
  BEGIN
    PERFORM studio.studio_member_job_action(loc,'substo',owner_id,j.id,'retry');
    RAISE EXCEPTION 'Normal retry authorized paid work';
  EXCEPTION WHEN SQLSTATE 'P2034' THEN NULL; END;
  ASSERT studio.studio_request_knowledge_synthesis(loc,'substo',owner_id,gen_random_uuid(),topic,routed)->>'outcome'='paid_outcome_review';
  ASSERT studio.studio_enqueue_knowledge_synthesis_job(loc,topic,'substo',owner_id,routed,false)->>'outcome'='paid_outcome_review';
  ASSERT NOT EXISTS (SELECT FROM studio.studio_due_knowledge_synthesis(loc) WHERE topic_id=topic);


  -- Even an already queued job with the same topic cannot reserve a second charge.
  other:=studio.studio_enqueue_job(loc,'studio.knowledge_synthesize',jsonb_build_object('topicId',topic),'synthesis-racing-job',owner_id);
  UPDATE studio.studio_jobs SET status='running',route=routed,lease_owner=worker,attempts=1,
    lease_token=gen_random_uuid(),lease_expires_at=clock_timestamp()+interval '60 seconds'
  WHERE id=other.id RETURNING * INTO other;
  ASSERT studio.studio_reserve_crm_ai_spend(loc,'openai_key','knowledge_synthesis',10000,
    jsonb_build_object('dispatchKey',other.id,'workerId',worker,'leaseToken',other.lease_token,'budgetTokens',850)) IS NULL;
  response:=studio.studio_review_synthesis_charge(loc,'substo',owner_id,usage,gen_random_uuid(),2,'authorize_replacement',
    'Rebuild this missing summary under the current limits.',NULL,true);
  ASSERT response->>'version'='3' AND NOT studio.studio_synthesis_needs_review(loc,topic::text);
  ASSERT (SELECT count(*)=1 FROM studio.studio_ai_usage WHERE location_id=loc), 'Billing review dispatched a replacement';
  ASSERT (SELECT count(*)=2 FROM studio.studio_knowledge_commands WHERE location_id=loc AND request->>'action'='reviewSynthesisCharge');

  response:=studio.studio_request_knowledge_synthesis(loc,'substo',owner_id,gen_random_uuid(),topic,routed);
  ASSERT response->>'outcome'='queued',response::text;
  UPDATE studio.studio_jobs SET status='running',lease_owner=worker,attempts=1,
    lease_token=gen_random_uuid(),lease_expires_at=clock_timestamp()+interval '60 seconds'
  WHERE id=(response->>'jobId')::uuid RETURNING * INTO j;
  usage:=studio.studio_reserve_crm_ai_spend(loc,'openai_key','knowledge_synthesis',10000,
    jsonb_build_object('dispatchKey',j.id,'workerId',worker,'leaseToken',j.lease_token,'budgetTokens',850));
  ASSERT usage IS NOT NULL;
  output:=jsonb_build_object('headline','Orchard exports','summary','The orchard exports dates.',
    'brief','## feature'||E'\n'||'- The orchard exports dates [t:'||statement_id||'].','cited_insight_ids',jsonb_build_array(statement_id));
  PERFORM studio.studio_settle_crm_ai_spend(loc,usage,11000,'fixture',300,50,'{}');
  BEGIN
    PERFORM studio.studio_complete_job(j.id,worker,j.lease_token,jsonb_build_object('output',output,'model','fixture',
      'budgetUsage','{"input":300,"output":50,"cached":0}'::jsonb));
    RAISE EXCEPTION 'Synthesis published after exceeding its paid cost allowance';
  EXCEPTION WHEN SQLSTATE 'KA013' THEN NULL; END;
  ASSERT (SELECT status='settled' AND cost_micros=11000 FROM studio.studio_ai_usage WHERE id=usage),
    'Publication rejection discarded the actual charge';
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_briefs WHERE location_id=loc AND generated_by_job_id=j.id);

  -- A reported amount above a lowered token cap also refuses publication.
  PERFORM studio.studio_set_knowledge_ai_limits(loc,'substo',owner_id,50000,NULL,NULL,NULL,true,300,12,10000);
  BEGIN
    PERFORM studio.studio_complete_job(j.id,worker,j.lease_token,jsonb_build_object('output',output,'model','fixture',
      'budgetUsage','{"input":300,"output":50,"cached":0}'::jsonb));
    RAISE EXCEPTION 'Synthesis published after exceeding its token allowance';
  EXCEPTION WHEN SQLSTATE 'KA010' THEN NULL; END;
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_briefs WHERE location_id=loc AND generated_by_job_id=j.id);
END $$;
ROLLBACK;
