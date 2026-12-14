#!/usr/bin/env bash
# The connection points only at the disposable routing suite's private socket.
set -euo pipefail
review_socket=$1
review_logs=$2
case "$review_socket" in */estio-studio-test.*/socket) ;; *) exit 2 ;; esac
read -r _ loc actor receipt < <(sed -n 's/^.*NOTICE:  \(EDIT_RACE .*\)/\1/p' "$review_logs/phase2-review.log")
review_psql=(env -u PGSERVICE -u PGHOSTADDR -u PGOPTIONS psql -X -h "$review_socket" -p 55439 -U studio_test -d knowledge_erasure_storage -v ON_ERROR_STOP=1 -qAt)
edit_log="$review_logs/review-edit.log"
keep_log="$review_logs/review-keep.log"
"${review_psql[@]}" >"$edit_log" 2>&1 <<SQL &
BEGIN;
SELECT studio.studio_apply_knowledge_update('$loc','substo','$actor',gen_random_uuid(),'$receipt','owner',
  '{"text":"The reading room uses overhead lights."}')->>'outcome';
\echo LOCKED
DO \$\$ BEGIN
  FOR attempt IN 1..250 LOOP
    PERFORM pg_stat_clear_snapshot();
    IF EXISTS (SELECT FROM pg_stat_activity WHERE application_name='studio-review-keep' AND wait_event='advisory') THEN RETURN; END IF;
    PERFORM pg_sleep(0.02);
  END LOOP;
  RAISE EXCEPTION 'Keep did not reach the Knowledge write lock';
END \$\$;
COMMIT;
SQL
edit_pid=$!
review_ready=false
for attempt in {1..100}; do
  if rg -q '^LOCKED$' "$edit_log"; then review_ready=true; break; fi
  sleep 0.05
done
if [[ "$review_ready" != true ]]; then wait "$edit_pid" || true; cat "$edit_log"; exit 1; fi
PGAPPNAME=studio-review-keep "${review_psql[@]}" >"$keep_log" 2>&1 <<SQL &
SELECT studio.studio_apply_knowledge_update('$loc','substo','$actor',gen_random_uuid(),'$receipt','owner','{}')->>'outcome';
SQL
keep_pid=$!
wait "$edit_pid" || { cat "$edit_log"; exit 1; }
wait "$keep_pid" || { cat "$keep_log"; exit 1; }
rg -q '^applied$' "$edit_log"
rg -q '^stale$' "$keep_log"
"${review_psql[@]}" <<SQL
DO \$\$ BEGIN
  ASSERT (SELECT count(*) FROM studio.studio_knowledge_change_effects e JOIN studio.studio_knowledge_changes c
    ON (c.location_id,c.id)=(e.location_id,e.change_id) WHERE c.location_id='$loc' AND c.idempotency_key='$receipt')=1;
  ASSERT EXISTS (SELECT FROM studio.studio_knowledge_statement_heads h
    WHERE location_id='$loc' AND statement='The reading room uses overhead lights.');
END \$\$;
SQL
echo 'Knowledge review Edit/Keep race passed.'
