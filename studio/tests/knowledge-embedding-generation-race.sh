#!/usr/bin/env bash
# Exercise atomic promotion of two shadow generations on the disposable harness socket.
set -euo pipefail
test_socket=$1
test_logs=$2
test_psql=(env -u PGSERVICE -u PGHOSTADDR -u PGOPTIONS psql -X -h "$test_socket" -p 55439 -U studio_test -d postgres -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -q)
first_log="$test_logs/embedding-promotion-first.log"
second_log="$test_logs/embedding-promotion-second.log"

"${test_psql[@]}" >"$first_log" 2>&1 <<'SQL' &
BEGIN;
SET LOCAL statement_timeout='10s';
UPDATE studio.studio_knowledge_embedding_generations SET state='retired'
WHERE location_id='kb-phase2-eval' AND id=md5('embedding-active')::uuid AND state='active';
UPDATE studio.studio_knowledge_embedding_generations SET state='active'
WHERE location_id='kb-phase2-eval' AND id=md5('embedding-next')::uuid;
\echo PROMOTION_LOCKED
DO $$
BEGIN
  FOR attempt IN 1..250 LOOP
    PERFORM pg_stat_clear_snapshot();
    IF EXISTS (SELECT FROM pg_stat_activity WHERE application_name='kb-embedding-promotion-second' AND wait_event_type='Lock') THEN
      RETURN;
    END IF;
    PERFORM pg_sleep(0.02);
  END LOOP;
  RAISE EXCEPTION 'The second promotion did not wait for the first';
END $$;
COMMIT;
SQL
first_pid=$!
for attempt in {1..100}; do
  if grep -q '^PROMOTION_LOCKED$' "$first_log"; then break; fi
  sleep 0.04
done
if ! grep -q '^PROMOTION_LOCKED$' "$first_log"; then
  wait "$first_pid" || true
  cat "$first_log"
  exit 1
fi

"${test_psql[@]}" <<'SQL'
DO $$
BEGIN
  ASSERT (SELECT id FROM studio.studio_knowledge_embedding_generations WHERE location_id='kb-phase2-eval' AND state='active')
    =md5('embedding-active')::uuid;
END $$;
SQL

if PGAPPNAME=kb-embedding-promotion-second "${test_psql[@]}" >"$second_log" 2>&1 <<'SQL'
BEGIN;
SET LOCAL statement_timeout='10s';
UPDATE studio.studio_knowledge_embedding_generations SET state='retired'
WHERE location_id='kb-phase2-eval' AND id=md5('embedding-active')::uuid AND state='active';
UPDATE studio.studio_knowledge_embedding_generations SET state='active'
WHERE location_id='kb-phase2-eval' AND id=md5('embedding-other')::uuid;
COMMIT;
SQL
then
  echo 'Both competing promotions committed.'
  exit 1
fi
wait "$first_pid" || { cat "$first_log"; exit 1; }
grep -q '23505:.*studio_knowledge_one_active_embedding_generation' "$second_log" || { cat "$second_log"; exit 1; }
"${test_psql[@]}" <<'SQL'
DO $$
BEGIN
  ASSERT (SELECT id FROM studio.studio_knowledge_embedding_generations WHERE location_id='kb-phase2-eval' AND state='active')
    =md5('embedding-next')::uuid;
  ASSERT (SELECT state FROM studio.studio_knowledge_embedding_generations
    WHERE location_id='kb-phase2-eval' AND id=md5('embedding-active')::uuid)='retired';
END $$;
SQL
echo 'Knowledge embedding generation race passed.'
