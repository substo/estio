ALTER TABLE studio.studio_location_ai_settings
  ADD COLUMN daily_budget_micros bigint CHECK (daily_budget_micros BETWEEN 0 AND 100000000000),
  ADD COLUMN openai_monthly_budget_micros bigint CHECK (openai_monthly_budget_micros BETWEEN 0 AND 100000000000),
  ADD COLUMN gemini_monthly_budget_micros bigint CHECK (gemini_monthly_budget_micros BETWEEN 0 AND 100000000000),
  ADD COLUMN paid_fallback_enabled boolean NOT NULL DEFAULT false;

ALTER TABLE studio.studio_ai_usage ADD COLUMN dispatch_key uuid;
CREATE INDEX studio_ai_usage_outstanding_location ON studio.studio_ai_usage(location_id) WHERE status='reserved';
CREATE UNIQUE INDEX studio_ai_usage_active_dispatch
  ON studio.studio_ai_usage(location_id, operation, dispatch_key)
  WHERE dispatch_key IS NOT NULL AND status IN ('reserved', 'settled');

CREATE FUNCTION studio.studio_set_ai_limits(
  p_location_id text, p_actor_app text, p_clerk_user_id text, p_monthly_budget_micros bigint,
  p_daily_budget_micros bigint, p_openai_monthly_budget_micros bigint,
  p_gemini_monthly_budget_micros bigint, p_paid_fallback_enabled boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
  result := studio.studio_set_ai_budget(p_location_id,p_actor_app,p_clerk_user_id,p_monthly_budget_micros);
  UPDATE studio.studio_location_ai_settings SET daily_budget_micros=p_daily_budget_micros,
    openai_monthly_budget_micros=p_openai_monthly_budget_micros,
    gemini_monthly_budget_micros=p_gemini_monthly_budget_micros, paid_fallback_enabled=p_paid_fallback_enabled
  WHERE location_id=p_location_id;
  RETURN result;
END $$;

-- Pending calls can settle later. Include every outstanding hold even when UTC rolls over.
-- Assign settled costs to the dispatch period. Use the same timestamp for the check and ledger entry.
CREATE FUNCTION studio.studio_ai_limit_reason(
  p_settings studio.studio_location_ai_settings, p_provider text, p_estimate bigint, p_now timestamptz
) RETURNS text LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT CASE
    WHEN coalesce(p_settings.monthly_budget_micros,0)=0 THEN 'No monthly Location cap is set'
    WHEN p_estimate + coalesce(sum(amount) FILTER (WHERE pending OR usage_month=month_start),0) > p_settings.monthly_budget_micros
      THEN 'Monthly Location cap reached'
    WHEN p_estimate + coalesce(sum(amount) FILTER (WHERE pending OR dispatch_day=day_start),0) > p_settings.daily_budget_micros
      THEN 'Daily Location cap reached'
    WHEN p_estimate + coalesce(sum(amount) FILTER (WHERE provider=p_provider AND (pending OR usage_month=month_start)),0)
        > CASE p_provider WHEN 'openai' THEN p_settings.openai_monthly_budget_micros ELSE p_settings.gemini_monthly_budget_micros END
      THEN 'Monthly provider cap reached'
  END
  FROM (
    SELECT provider,usage_month,(reserved_at AT TIME ZONE 'UTC')::date AS dispatch_day,
      (p_now AT TIME ZONE 'UTC')::date AS day_start,date_trunc('month',p_now AT TIME ZONE 'UTC')::date AS month_start,
      status='reserved' AS pending,coalesce(cost_micros,reserved_micros) AS amount
    FROM studio.studio_ai_usage WHERE location_id=p_settings.location_id
      AND (status='reserved' OR status='settled' AND usage_month=date_trunc('month',p_now AT TIME ZONE 'UTC')::date)
  ) AS ledger
$$;

CREATE FUNCTION studio.studio_reserve_location_ai_spend(
  p_location text, p_provider text, p_operation text, p_estimate bigint,
  p_fallback_kind text, p_route jsonb, p_dispatch uuid
) RETURNS uuid LANGUAGE plpgsql SET search_path='' AS $$
DECLARE limits studio.studio_location_ai_settings; admitted_at timestamptz; reservation uuid;
BEGIN
  IF p_estimate IS NULL OR p_estimate<=0 THEN RETURN NULL; END IF;
  -- Match the lock order of Studio's routed dispatch fence.
  IF p_fallback_kind IS NOT NULL THEN
    PERFORM 1 FROM public.settings_documents WHERE scope_type::text='LOCATION' AND scope_id=p_location AND domain='location.ai' FOR SHARE;
  END IF;
  SELECT * INTO limits FROM studio.studio_location_ai_settings WHERE location_id=p_location FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF p_dispatch IS NOT NULL AND EXISTS (SELECT 1 FROM studio.studio_ai_usage
    WHERE location_id=p_location AND operation=p_operation AND dispatch_key=p_dispatch AND status IN ('reserved','settled')) THEN
    RAISE EXCEPTION 'This paid dispatch already has an outcome or an outstanding hold' USING ERRCODE='P2034';
  END IF;
  IF p_fallback_kind IS NOT NULL AND (NOT limits.paid_fallback_enabled
    OR NOT (p_fallback_kind=ANY(studio.studio_location_ai_chain(p_location)))) THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.settings_secrets WHERE scope_type::text='LOCATION' AND scope_id=p_location AND domain='location.ai'
    AND secret_key=CASE p_provider WHEN 'openai' THEN 'openai_api_key' ELSE 'google_ai_api_key' END FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  admitted_at := clock_timestamp();
  IF studio.studio_ai_limit_reason(limits,p_provider,p_estimate,admitted_at) IS NOT NULL THEN RETURN NULL; END IF;
  INSERT INTO studio.studio_ai_usage(location_id,provider,operation,status,reserved_micros,usage_month,reserved_at,route,dispatch_key)
    VALUES(p_location,p_provider,p_operation,'reserved',p_estimate,date_trunc('month',admitted_at AT TIME ZONE 'UTC')::date,
      admitted_at,p_route,p_dispatch) RETURNING id INTO reservation;
  RETURN reservation;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_reserve_ai_spend(p_location_id text,p_provider text,p_operation text,p_estimated_micros bigint)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF p_provider IS DISTINCT FROM 'openai' OR NOT EXISTS (
    SELECT 1 FROM public.settings_secrets WHERE scope_type::text='LOCATION' AND scope_id=p_location_id
      AND domain='location.ai' AND secret_key='openai_api_key'
  ) THEN RETURN NULL; END IF;
  RETURN studio.studio_reserve_location_ai_spend(p_location_id,p_provider,p_operation,p_estimated_micros,NULL,NULL,NULL);
END $$;

CREATE OR REPLACE FUNCTION studio.studio_reserve_crm_ai_spend(
  p_location_id text,p_kind text,p_operation text,p_estimated_micros bigint,p_route jsonb
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE dispatch uuid := (p_route->>'dispatchKey')::uuid;
BEGIN
  IF coalesce(p_kind,'') NOT IN ('openai_key','gemini_key') OR coalesce(p_operation,'') NOT IN
    ('crm_text','crm_translation','crm_extraction','crm_summary','onboarding_answer','onboarding_research','knowledge_synthesis')
    OR coalesce(p_estimated_micros,0)<=0 THEN
    RAISE EXCEPTION 'Invalid CRM AI reservation' USING ERRCODE='22023';
  END IF;
  IF p_operation='knowledge_synthesis' THEN
    IF p_kind<>'openai_key' OR p_estimated_micros>50000 OR dispatch IS NULL THEN RETURN NULL; END IF;
    PERFORM 1 FROM studio.studio_jobs WHERE location_id=p_location_id AND id=dispatch AND kind='studio.knowledge_synthesize'
      AND status='running' AND execution_target='hosted' AND lease_owner=p_route->>'workerId'
      AND lease_token=(p_route->>'leaseToken')::uuid AND lease_expires_at>clock_timestamp()
      AND route->'candidates' @> '[{"kind":"openai_key"}]'::jsonb FOR UPDATE;
    IF NOT FOUND THEN RETURN NULL; END IF;
  END IF;
  RETURN studio.studio_reserve_location_ai_spend(p_location_id,
    CASE p_kind WHEN 'openai_key' THEN 'openai' ELSE 'google_gemini' END,
    'crm.'||p_operation,p_estimated_micros,p_kind,p_route-ARRAY['dispatchKey','workerId','leaseToken'],dispatch);
END $$;

CREATE OR REPLACE FUNCTION studio.studio_settle_crm_ai_spend(
  p_location_id text,p_usage_id uuid,p_cost_micros bigint,p_model text,p_input_tokens bigint,p_output_tokens bigint,p_route jsonb
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE receipt studio.studio_ai_usage;
BEGIN
  PERFORM 1 FROM studio.studio_location_ai_settings WHERE location_id=p_location_id FOR UPDATE;
  SELECT * INTO receipt FROM studio.studio_ai_usage WHERE id=p_usage_id AND location_id=p_location_id
    AND operation LIKE 'crm.%' AND status IN ('reserved','settled') FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown CRM AI reservation' USING ERRCODE='22023'; END IF;
  IF receipt.status='settled' THEN
    IF (receipt.cost_micros,receipt.model,receipt.input_tokens,receipt.output_tokens)
      IS DISTINCT FROM (p_cost_micros,p_model,p_input_tokens,p_output_tokens) THEN
      RAISE EXCEPTION 'CRM usage already settled differently' USING ERRCODE='23505';
    END IF;
    RETURN;
  END IF;
  IF p_cost_micros IS NULL THEN
    UPDATE studio.studio_ai_usage SET model=p_model,input_tokens=p_input_tokens,output_tokens=p_output_tokens,route=p_route
    WHERE id=p_usage_id AND location_id=p_location_id;
    RETURN;
  END IF;
  PERFORM studio.studio_settle_ai_spend(p_location_id,p_usage_id,p_cost_micros,p_model,p_input_tokens,p_output_tokens,NULL);
  UPDATE studio.studio_ai_usage SET route=p_route WHERE id=p_usage_id AND location_id=p_location_id;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_openai_route_reason(p_location text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE limits studio.studio_location_ai_settings; reason text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.settings_secrets WHERE scope_type::text='LOCATION' AND scope_id=p_location
    AND domain='location.ai' AND secret_key='openai_api_key') THEN RETURN 'OpenAI API is not connected'; END IF;
  SELECT * INTO limits FROM studio.studio_location_ai_settings WHERE location_id=p_location;
  IF NOT coalesce(limits.paid_fallback_enabled,false) THEN RETURN 'OpenAI API: paid fallback permission is off'; END IF;
  reason := studio.studio_ai_limit_reason(limits,'openai',10000,statement_timestamp());
  RETURN 'OpenAI API: '||reason;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_begin_text_run_attempt(
  p_location_id text,p_review_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j studio.studio_jobs; reason text;
BEGIN
  SELECT * INTO j FROM studio.studio_jobs WHERE location_id=p_location_id AND id=p_job_id;
  IF j.route ? 'candidates' THEN
    PERFORM 1 FROM public.settings_documents WHERE scope_type::text='LOCATION' AND scope_id=p_location_id AND domain='location.ai' FOR SHARE;
    j := studio.studio_lock_text_run_lease(p_location_id,p_review_id,p_job_id,p_worker_id,p_lease_token);
    -- Reconcile prior attempts even when permission or budget changed afterwards.
    IF NOT EXISTS (SELECT 1 FROM studio.studio_ai_attempts WHERE location_id=p_location_id
      AND idea_review_id=p_review_id AND status<>'rejected' AND NOT replacement_authorized) THEN
      PERFORM 1 FROM studio.studio_location_ai_settings WHERE location_id=p_location_id FOR UPDATE;
      IF NOT ('openai_key'=ANY(studio.studio_location_ai_chain(p_location_id))) THEN
        RETURN jsonb_build_object('outcome','route_unavailable','reason','OpenAI API was removed from the Location order.');
      END IF;
      reason := studio.studio_openai_route_reason(p_location_id);
      IF reason IS NOT NULL THEN RETURN jsonb_build_object('outcome','route_unavailable','reason',reason); END IF;
    END IF;
  END IF;
  RETURN studio.studio_begin_text_run_attempt_before_route(p_location_id,p_review_id,p_job_id,p_worker_id,p_lease_token);
END $$;

REVOKE ALL ON FUNCTION studio.studio_set_ai_limits(text,text,text,bigint,bigint,bigint,bigint,boolean),
  studio.studio_ai_limit_reason(studio.studio_location_ai_settings,text,bigint,timestamptz),
  studio.studio_reserve_location_ai_spend(text,text,text,bigint,text,jsonb,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.studio_set_ai_limits(text,text,text,bigint,bigint,bigint,bigint,boolean) TO service_role;
