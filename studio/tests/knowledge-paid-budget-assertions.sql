-- Committed fixtures in the disposable cluster, also used by the two-session test.
CREATE TABLE public.test_budget_jobs(studio_job uuid, studio_review uuid, studio_lease uuid, synthesis_job uuid, synthesis_lease uuid);
DO $$
DECLARE loc text:='kb-paid-budget'; actor text:='kb-paid-owner'; idea uuid:=gen_random_uuid();
  studio_run jsonb; j studio.studio_jobs; synth studio.studio_jobs;
BEGIN
  PERFORM studio.studio_create_substo_location(loc,'Paid limits fixture',actor);
  INSERT INTO public.settings_documents(scope_type,scope_id,domain,payload) VALUES('LOCATION',loc,'location.ai',
    '{"aiRouting":{"chain":[{"kind":"openai_key"},{"kind":"gemini_key"}]}}');
  INSERT INTO public.settings_secrets VALUES ('LOCATION',loc,'location.ai','openai_api_key'), ('LOCATION',loc,'location.ai','google_ai_api_key');
  ASSERT studio.studio_reserve_crm_ai_spend(loc,'openai_key','crm_text',10000,'{}') IS NULL;
  PERFORM studio.studio_set_ai_budget(loc,'substo',actor,50000);
  ASSERT studio.studio_reserve_crm_ai_spend(loc,'openai_key','crm_text',10000,'{}') IS NULL, 'Monthly cap alone enabled fallback';
  INSERT INTO studio.studio_location_members(location_id,location_app,clerk_user_id,role)
    VALUES(loc,'substo','budget-member','member');
  BEGIN
    PERFORM studio.studio_set_ai_limits(loc,'substo','budget-member',50000,15000,15000,0,true);
    RAISE EXCEPTION 'A member enabled paid fallback';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM studio.studio_set_ai_limits(loc,'substo',actor,50000,15000,15000,0,true);
  INSERT INTO studio.studio_records(location_id,id,kind,title,payload)
    VALUES(loc,idea,'content','Idea','{"stage":"idea","notes":"Saved notes"}');
  studio_run:=studio.studio_enqueue_routed_text_run(loc,'substo',actor,'idea_review',
    jsonb_build_object('requestId',gen_random_uuid(),'ideas',jsonb_build_array(jsonb_build_object('id',idea,'version',1)),
      'focus','','route','{"candidates":[{"kind":"openai_key"}]}'::jsonb));
  -- Give each job a distinct synthetic worker lease with the same Location and limits.
  SELECT * INTO j FROM studio.studio_jobs WHERE id=(studio_run->>'jobId')::uuid;
  UPDATE studio.studio_jobs SET status='running',lease_token=gen_random_uuid(),lease_owner='budget-studio',attempts=1,
    lease_expires_at=clock_timestamp()+interval '10 minutes' WHERE id=j.id RETURNING * INTO j;
  synth:=studio.studio_enqueue_job(loc,'studio.knowledge_synthesize','{}','budget-synthesis',actor);
  UPDATE studio.studio_jobs SET status='running',lease_token=gen_random_uuid(),lease_owner='budget-synthesis',attempts=1,
    route='{"candidates":[{"kind":"openai_key"}]}',
    lease_expires_at=clock_timestamp()+interval '10 minutes' WHERE id=synth.id RETURNING * INTO synth;
  INSERT INTO public.test_budget_jobs VALUES(j.id,(studio_run->>'reviewId')::uuid,j.lease_token,synth.id,synth.lease_token);
  ASSERT studio.studio_reserve_crm_ai_spend(loc,'gemini_key','crm_text',10000,'{}') IS NULL, 'Provider cap was ignored';
  ASSERT studio.studio_reserve_crm_ai_spend(loc,'openai_key','knowledge_synthesis',10000,
    jsonb_build_object('dispatchKey',synth.id,'workerId','budget-synthesis','leaseToken',gen_random_uuid())) IS NULL;
  ASSERT studio.studio_reserve_crm_ai_spend(loc,'openai_key','knowledge_synthesis',50001,
    jsonb_build_object('dispatchKey',synth.id,'workerId','budget-synthesis','leaseToken',synth.lease_token)) IS NULL;

  -- Old holds keep consuming capacity. Settling them leaves the current periods free.
  INSERT INTO studio.studio_ai_usage(location_id,provider,operation,status,reserved_micros,usage_month,reserved_at)
    VALUES(loc,'openai','crm.crm_text','reserved',10000,'2026-01-01','2026-01-31 23:59:59Z');
  ASSERT studio.studio_reserve_crm_ai_spend(loc,'openai_key','crm_text',10000,'{}') IS NULL, 'Rollover dropped an active hold';
  PERFORM studio.studio_settle_crm_ai_spend(loc,u.id,10000,'fixture',10,10,'{}')
    FROM studio.studio_ai_usage u WHERE u.location_id=loc;
  ASSERT studio.studio_ai_limit_reason(s,'openai',10000,'2026-02-01 00:00:00Z') IS NULL
    FROM studio.studio_location_ai_settings s WHERE s.location_id=loc;
  ASSERT studio.studio_ai_limit_reason(s,'openai',10000,'2026-01-31 23:59:59Z')='Daily Location cap reached'
    FROM studio.studio_location_ai_settings s WHERE s.location_id=loc;

  PERFORM studio.studio_set_ai_limits(loc,'substo',actor,50000,15000,15000,0,false);
  ASSERT (studio.studio_begin_text_run_attempt(loc,(studio_run->>'reviewId')::uuid,j.id,'budget-studio',j.lease_token)->>'outcome')='route_unavailable';
  ASSERT studio.studio_reserve_crm_ai_spend(loc,'openai_key','knowledge_synthesis',10000,
    jsonb_build_object('dispatchKey',synth.id,'workerId','budget-synthesis','leaseToken',synth.lease_token)) IS NULL;
  PERFORM studio.studio_set_ai_limits(loc,'substo',actor,50000,15000,15000,0,true);
END $$;

BEGIN;
DO $$
DECLARE loc text:='kb-paid-budget'; jobs public.test_budget_jobs; usage uuid; route jsonb;
BEGIN
  SELECT * INTO STRICT jobs FROM public.test_budget_jobs;
  route:=jsonb_build_object('dispatchKey',jobs.synthesis_job,'workerId','budget-synthesis','leaseToken',jobs.synthesis_lease);
  usage:=studio.studio_reserve_crm_ai_spend(loc,'openai_key','knowledge_synthesis',10000,route);
  ASSERT usage IS NOT NULL;
  PERFORM studio.studio_settle_crm_ai_spend(loc,usage,NULL,'fixture',NULL,NULL,'{}');
  ASSERT (SELECT status='reserved' AND cost_micros IS NULL AND input_tokens IS NULL FROM studio.studio_ai_usage WHERE id=usage);
  PERFORM studio.studio_settle_crm_ai_spend(loc,usage,0,'fixture',0,0,'{}');
  PERFORM studio.studio_settle_crm_ai_spend(loc,usage,0,'fixture',0,0,'{}');
  ASSERT (SELECT status='settled' AND cost_micros=0 AND input_tokens=0 FROM studio.studio_ai_usage WHERE id=usage);
  BEGIN
    PERFORM studio.studio_reserve_crm_ai_spend(loc,'openai_key','knowledge_synthesis',10000,route);
    RAISE EXCEPTION 'A lost response allowed a second synthesis charge';
  EXCEPTION WHEN SQLSTATE 'P2034' THEN NULL; END;
  BEGIN
    PERFORM studio.studio_settle_crm_ai_spend('foreign-location',usage,0,'fixture',0,0,'{}');
    RAISE EXCEPTION 'A different Location settled this hold';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END $$;
ROLLBACK;
