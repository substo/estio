#!/usr/bin/env bash
set -euo pipefail
db=(env -u PGSERVICE -u PGHOSTADDR -u PGOPTIONS psql --no-psqlrc --host="$1" --port=55439 --username=studio_test --dbname=knowledge_erasure_storage --set=ON_ERROR_STOP=1 -At)
"${db[@]}" >"$2/budget-crm.log" <<'SQL' &
BEGIN;
SELECT studio.studio_reserve_crm_ai_spend('kb-paid-budget','openai_key','knowledge_synthesis',10000,
  jsonb_build_object('dispatchKey',synthesis_job,'workerId','budget-synthesis','leaseToken',synthesis_lease))
FROM public.test_budget_jobs;
SELECT pg_sleep(0.5);
COMMIT;
SQL
crm=$!
"${db[@]}" >"$2/budget-studio.log" <<'SQL' &
BEGIN;
SELECT studio.studio_begin_text_run_attempt('kb-paid-budget',studio_review,studio_job,'budget-studio',studio_lease)
FROM public.test_budget_jobs;
SELECT pg_sleep(0.5);
COMMIT;
SQL
studio=$!
wait "$crm"
wait "$studio"
"${db[@]}" <<'SQL'
DO $$
DECLARE row studio.studio_ai_usage; jobs public.test_budget_jobs;
BEGIN
  SELECT * INTO STRICT row FROM studio.studio_ai_usage WHERE location_id='kb-paid-budget' AND status='reserved';
  SELECT * INTO STRICT jobs FROM public.test_budget_jobs;
  IF row.operation='crm.knowledge_synthesis' THEN
    PERFORM studio.studio_settle_crm_ai_spend(row.location_id,row.id,0,'fixture',0,0,'{}');
    PERFORM studio.studio_settle_crm_ai_spend(row.location_id,row.id,0,'fixture',0,0,'{}');
    BEGIN
      PERFORM studio.studio_reserve_crm_ai_spend(row.location_id,'openai_key','knowledge_synthesis',10000,
        jsonb_build_object('dispatchKey',jobs.synthesis_job,'workerId','budget-synthesis','leaseToken',jobs.synthesis_lease));
      RAISE EXCEPTION 'Lost response permitted a second dispatch';
    EXCEPTION WHEN SQLSTATE 'P2034' THEN NULL; END;
    ASSERT (SELECT cost_micros=0 AND input_tokens=0 FROM studio.studio_ai_usage WHERE id=row.id);
  ELSE
    ASSERT (studio.studio_begin_text_run_attempt(row.location_id,jobs.studio_review,jobs.studio_job,'budget-studio',jobs.studio_lease)->>'outcome')='uncertain';
  END IF;
END $$;
SQL
