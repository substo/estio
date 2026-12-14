#!/usr/bin/env bash
set -euo pipefail
db=(env -u PGSERVICE -u PGHOSTADDR -u PGOPTIONS psql --no-psqlrc --host="$1" --port=55439 --username=studio_test --dbname=knowledge_erasure_storage --set=ON_ERROR_STOP=1 -At)
# Renew the synthetic job after the run-metering migration.
"${db[@]}" <<'SQL'
WITH claimed AS (
  UPDATE studio.studio_jobs j SET lease_token=gen_random_uuid(),lease_expires_at=clock_timestamp()+interval '60 seconds'
  FROM public.test_budget_jobs f WHERE j.id=f.synthesis_job RETURNING j.id,j.lease_token
)
UPDATE public.test_budget_jobs f SET synthesis_lease=c.lease_token FROM claimed c WHERE f.synthesis_job=c.id;
SQL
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


# Two managers attest different outcomes at the same expected version.
# The resulting receipt can replay exactly, and the losing amount cannot replace it.
"${db[@]}" <<'SQL'
CREATE TABLE public.test_synthesis_review(usage_id uuid NOT NULL);
DO $$
DECLARE loc text:='kb-review-race'; j studio.studio_jobs; held uuid;
BEGIN
  PERFORM studio.studio_create_substo_location(loc,'Synthetic review race','race-a');
  PERFORM public.test_member(loc,'race-b','admin');
  INSERT INTO public.settings_documents(scope_type,scope_id,domain,payload) VALUES
    ('LOCATION',loc,'location.ai','{"aiRouting":{"chain":[{"kind":"openai_key"}]}}');
  INSERT INTO public.settings_secrets VALUES ('LOCATION',loc,'location.ai','openai_api_key');
  PERFORM studio.studio_set_ai_limits(loc,'substo','race-a',50000,NULL,NULL,NULL,true);
  j:=studio.studio_enqueue_job(loc,'studio.knowledge_synthesize','{}','review-race','race-a');
  UPDATE studio.studio_jobs SET status='running',route='{"candidates":[{"kind":"openai_key"}]}',
    lease_owner='review-race',attempts=1,lease_token=gen_random_uuid(),lease_expires_at=clock_timestamp()+interval '60 seconds'
  WHERE id=j.id RETURNING * INTO j;
  held:=studio.studio_reserve_crm_ai_spend(loc,'openai_key','knowledge_synthesis',10000,
    jsonb_build_object('dispatchKey',j.id,'workerId','review-race','leaseToken',j.lease_token));
  INSERT INTO public.test_synthesis_review VALUES(held);
  UPDATE studio.studio_jobs SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=j.id;
END $$;
SQL
for manager in a b; do
  "${db[@]}" -v actor="race-$manager" >"$2/synthesis-review-$manager.log" <<'SQL' &
BEGIN;
SELECT set_config('studio.test_review_actor',:'actor',true);
DO $$
DECLARE actor text:=current_setting('studio.test_review_actor');
BEGIN
  PERFORM studio.studio_review_synthesis_charge('kb-review-race','substo',actor,usage_id,gen_random_uuid(),1,
    'billed','Synthetic provider charge reference for concurrent review.',CASE actor WHEN 'race-a' THEN 500 ELSE 600 END,false)
  FROM public.test_synthesis_review;
EXCEPTION WHEN serialization_failure THEN NULL;
END $$;
SELECT pg_sleep(0.3);
COMMIT;
SQL
  if [[ "$manager" == a ]]; then first=$!; else second=$!; fi
done
wait "$first"
wait "$second"
"${db[@]}" <<'SQL'
DO $$
DECLARE reviewed studio.studio_ai_usage; audit studio.studio_knowledge_commands;
BEGIN
  SELECT u.* INTO STRICT reviewed FROM studio.studio_ai_usage u JOIN public.test_synthesis_review t ON u.id=t.usage_id;
  SELECT * INTO STRICT audit FROM studio.studio_knowledge_commands WHERE location_id=reviewed.location_id;
  ASSERT reviewed.status='settled' AND reviewed.synthesis_review_version=2
    AND reviewed.cost_micros=(audit.request->>'costMicros')::bigint;
  ASSERT studio.studio_review_synthesis_charge(reviewed.location_id,'substo',audit.request->>'actor',reviewed.id,
    audit.request_id,1,'billed',audit.request->>'evidence',reviewed.cost_micros,false)=audit.result;
END $$;
SQL
