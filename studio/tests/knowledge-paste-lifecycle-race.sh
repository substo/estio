#!/usr/bin/env bash
# Two psql sessions contend on the real device and deletion commands. A bounded
# lock timeout proves overlap. Pipes order commits and retries without polling.
set -euo pipefail
paste_socket=$1
paste_logs=$2
mode=${3:-ordinary}
paste_location=fixture-paste-race
pair_code=KBPASTER
paste_token=$(printf '%064d' 7)
if [[ "$mode" == privacy ]]; then
  paste_location=fixture-erasure-race
  paste_logs="$paste_logs/erasure-race"
  mkdir "$paste_logs"
  paste_token=$(printf '%064d' 7654)
  pair_code=KBERASER
fi
case "$paste_socket" in */estio-studio-test.*/socket) ;; *) exit 2 ;; esac
paste_psql=(env -u PGSERVICE -u PGHOSTADDR -u PGOPTIONS psql -X -h "$paste_socket" -p 55439 -U studio_test -d knowledge_batch_b -v ON_ERROR_STOP=1 -qAt)
paste_id=3bdd3925-49e9-4ad0-91a7-055427584728
paste_setup=$("${paste_psql[@]}" -F ' ' --set=paste="$paste_id" --set=token="$paste_token" --set=location="$paste_location" --set=pair_code="$pair_code" --file=studio/tests/knowledge-paste-race-fixture.sql)
read -r paste_subject paste_job paste_lease paste_part paste_stamp <<<"$paste_setup"
[[ "$paste_stamp" =~ ^[0-9a-f]{64}$ ]]
paste_checkpoint="studio.studio_priority_device_command('$paste_token','substo','knowledge_agent_tool',
  jsonb_build_object('workerId','paste-race','jobId','$paste_job','leaseToken','$paste_lease','capability','$paste_lease',
    'tool','complete_intake','input',jsonb_build_object('processedPartIds',jsonb_build_array('$paste_part'),'proposalIds','[]'::jsonb,
    'skipReason','Fixture coverage.')))"
paste_complete="studio.studio_priority_device_command('$paste_token','substo','complete',
  jsonb_build_object('workerId','paste-race','jobId','$paste_job','leaseToken','$paste_lease',
    'result',jsonb_build_object('capability','$paste_lease','checkpointOnly',true)))"
if [[ "$mode" == privacy ]]; then
  paste_preview="studio.studio_preview_knowledge_erasure('$paste_location','substo','fixture-paste-race-owner','paste','$paste_id')"
  paste_change="studio.studio_request_knowledge_erasure('$paste_location','substo','fixture-paste-race-owner',
    'eb80171c-7745-4db4-b6dc-e5fff69a5ade','paste','$paste_id',1,STAMP)"
  applied_outcome=accepted
  paste_stamp=$("${paste_psql[@]}" -c "SELECT $paste_preview->>'stamp'")
else
  paste_preview="studio.studio_knowledge_paste_preview('$paste_location','substo','fixture-paste-race-owner','$paste_subject','$paste_id')"
  paste_change="studio.studio_change_knowledge_paste('$paste_location','substo','fixture-paste-race-owner','$paste_subject','$paste_id',
    'forever',STAMP,'eb80171c-7745-4db4-b6dc-e5fff69a5ade',true)"
  applied_outcome=ok
fi
worker_log="$paste_logs/paste-worker.log"
delete_log="$paste_logs/paste-delete.log"
mkfifo "$paste_logs/paste-ready" "$paste_logs/paste-release" "$paste_logs/paste-commit"
exec 3<>"$paste_logs/paste-ready" 4<>"$paste_logs/paste-release" 5<>"$paste_logs/paste-commit"

# The worker checkpoints first. Deletion waits for its transaction, then must refresh its preview.
"${paste_psql[@]}" >"$worker_log" 2>&1 <<SQL &
BEGIN;
DO \$\$ BEGIN
  ASSERT $paste_checkpoint->>'completeRequested'='true';
END \$\$;
\! printf 'ready\n' >&3
\! bash -c 'read -r -t 20 signal <&4'
COMMIT;
\! printf 'committed\n' >&5
SQL
worker_pid=$!
read -r -t 20 signal <&3 || { cat "$worker_log"; exit 1; }
"${paste_psql[@]}" >"$delete_log" 2>&1 <<SQL &
SET lock_timeout='200ms';
DO \$\$ BEGIN
  BEGIN
    PERFORM ${paste_change/STAMP/'$paste_stamp'};
    RAISE EXCEPTION 'Deletion did not contend with the in-flight worker';
  EXCEPTION WHEN lock_not_available THEN NULL;
  END;
END \$\$;
\! printf 'try commit\n' >&4
\! bash -c 'read -r -t 20 signal <&5'
SET lock_timeout='3s';
DO \$\$ BEGIN
  ASSERT ${paste_change/STAMP/'$paste_stamp'}->>'outcome'='stale';
  ASSERT EXISTS (SELECT FROM studio.studio_knowledge_paste_sections ps JOIN studio.studio_knowledge_paste_runs r
    ON (r.location_id,r.version_id)=(ps.location_id,ps.version_id) WHERE r.job_id='$paste_job');
END \$\$;
SQL
delete_pid=$!
wait "$delete_pid" || { cat "$delete_log"; exit 1; }
wait "$worker_pid" || { cat "$worker_log"; exit 1; }

# Deletion gets the lock first. The same still-running lease cannot complete after deletion commits.
"${paste_psql[@]}" >"$delete_log" 2>&1 <<SQL &
BEGIN;
DO \$\$ DECLARE stamp text:=$paste_preview->>'stamp'; BEGIN
  ASSERT ${paste_change/STAMP/stamp}->>'outcome'='$applied_outcome';
END \$\$;
\! printf 'ready\n' >&3
\! bash -c 'read -r -t 20 signal <&4'
COMMIT;
\! printf 'committed\n' >&5
SQL
delete_pid=$!
read -r -t 20 signal <&3 || { cat "$delete_log"; exit 1; }
"${paste_psql[@]}" >"$worker_log" 2>&1 <<SQL &
SET lock_timeout='200ms';
DO \$\$ BEGIN
  BEGIN
    PERFORM $paste_complete;
    RAISE EXCEPTION 'Worker did not contend with the in-flight deletion';
  EXCEPTION WHEN lock_not_available THEN NULL;
  END;
END \$\$;
\! printf 'try commit\n' >&4
\! bash -c 'read -r -t 20 signal <&5'
SET lock_timeout='3s';
DO \$\$ BEGIN
  ASSERT $paste_complete='false';
  BEGIN
    PERFORM $paste_checkpoint;
    RAISE EXCEPTION 'A stale worker checkpoint was accepted';
  EXCEPTION WHEN SQLSTATE 'KA008' THEN NULL;
  END;
  ASSERT EXISTS (SELECT FROM studio.studio_jobs WHERE id='$paste_job' AND status='cancelled' AND lease_token IS NULL);
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_paste_sections ps JOIN studio.studio_knowledge_paste_runs r
    ON (r.location_id,r.version_id)=(ps.location_id,ps.version_id) WHERE r.job_id='$paste_job');
END \$\$;
SQL
worker_pid=$!
wait "$worker_pid" || { cat "$worker_log"; exit 1; }
wait "$delete_pid" || { cat "$delete_log"; exit 1; }
echo "Paste $mode and in-flight companion race passed in both orders."
